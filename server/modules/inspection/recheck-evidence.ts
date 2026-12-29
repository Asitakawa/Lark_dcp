import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import type { PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { checkResult, issue, scan, sourceRecord } from '@server/database/schema';
import type { RecheckEvidence } from '@shared/api.interface';
import { currentScan, inMode } from './runtime-scope';

type Finding = Pick<typeof issue.$inferSelect, 'id' | 'ruleCode' | 'ruleEngine' | 'recordId' | 'sourceTableId' | 'status' | 'lastScanId'>;
type Latest = {
  scanId: string; checkedAt: string; ruleVersion: string; ruleEngine: string; snapshot: string | null;
};
interface Snapshot {
  ruleEngine?: string;
  checked?: string[];
  skipped?: string[];
  inactiveCodes?: string[];
  scoped?: boolean;
  delegatedTo?: Record<string,string>;
  hits?: { ruleCode: string }[];
}

export function explainRecheck(finding: Finding, latest: Latest): RecheckEvidence | undefined {
  if (finding.lastScanId === latest.scanId || !['pending_fix','pending_fill','pending_confirm'].includes(finding.status))
    return;
  const { scanId, checkedAt, ruleVersion, ruleEngine } = latest;
  const base = {scanId, checkedAt, ruleVersion};
  if (finding.ruleEngine !== ruleEngine) {
    return { ...base, kind:'replaced', title:'规则引擎已切换',
      note:'该问题由另一套规则引擎产生，最近批次不用于判断它的整改，旧问题保留。' };
  }
  const fallback: RecheckEvidence = { ...base, kind:'no_evidence', title:'修正证据不足',
    note:'最近检查未再次命中本项，尚不能证明源字段已修正。旧问题保留，暂不催办。' };
  const code = finding.ruleCode;
  let data: Snapshot | null;
  try { data = JSON.parse(latest.snapshot ?? 'null'); } catch { return fallback; }
  if (data?.ruleEngine && data.ruleEngine !== finding.ruleEngine) return fallback;
  if (!data || !Array.isArray(data.checked) || !Array.isArray(data.skipped) || !Array.isArray(data.hits) ||
      !data.checked.every(v => typeof v === 'string') || !data.skipped.every(v => typeof v === 'string') ||
      !data.hits.every(hit => typeof hit?.ruleCode === 'string') ||
      (data.inactiveCodes != null && !Array.isArray(data.inactiveCodes)) ||
      (data.scoped != null && typeof data.scoped !== 'boolean'))
    return { ...fallback, note:'最近一批缺少完整的逐规则证据，保留旧问题。' };
  if (data.hits.some(hit => hit?.ruleCode === code)) return { ...fallback, note:'批次与台账信息不一致，请重新加载。' };
  if (data.inactiveCodes?.includes(code)) return { ...base, kind:'disabled', title:'规则未启用',
    note:'最近一批未启用该规则，无法据此确认整改。' };
  const next = data.delegatedTo?.[code];
  if (code === 'CD-01' && next === 'CD-07' && data.skipped.includes(code) && data.checked.includes(next) &&
      !data.checked.includes(code) && !data.skipped.includes(next) && !data.inactiveCodes?.includes(next)) {
    const nextHit = data.hits.some(hit => hit.ruleCode === next);
    return { ...base, kind:'replaced', title:'由 CD-07 接管', nextRule:next, nextHit,
      note:'代理商品的编码由 CD-07 检查。' + (nextHit ? '本次仍有对应问题。' : '本次未命中 CD-07。') +
        'CD-01 保留原记录，不计为已修正。' };
  }
  if (data.skipped.includes(code)) return { ...base, kind:'skipped', title:'本轮跳过',
    note:'最近一批跳过了这项检查，原问题仍需核实。' };
  if (data.scoped) return { ...base, kind:'scoped', title:'仅做局部点检',
    note:'最近一批限定了部门或申请日期，局部点检不自动结案。' };
  if (!data.checked.includes(code)) return { ...base, kind:'skipped', title:'本轮未执行',
    note:'最近一批没有执行该规则，保留原记录。' };
  return fallback;
}

// 按页合并查询，复用最新成功批次保存的原始证据，避免用今天的规则解释历史判断。
export async function recheckEvidence(db: Pick<PostgresJsDatabase,'select'>, findings: Finding[], departments: string[]) {
  const pending = findings.filter(r => ['pending_fix','pending_fill','pending_confirm'].includes(r.status));
  const result = new Map<string,RecheckEvidence>();
  if (!pending.length) return result;
  const ids = Array.from(new Set(pending.map(r => r.recordId)));
  const tables = Array.from(new Set(pending.map(r => r.sourceTableId)));
  const rows = await db.select({
    recordId:sourceRecord.recordId, tableId:sourceRecord.sourceTableId, scanId:scan.id,
    checkedAt:scan.finishedAt, ruleVersion:scan.ruleVersion, ruleEngine:scan.ruleEngine,
    snapshot:checkResult.inspectionSnapshot, lastScanId:sourceRecord.lastScanId,updatedAt:sourceRecord.updatedAt,
  }).from(sourceRecord)
    .leftJoin(scan, eq(scan.id,sourceRecord.lastScanId))
    .leftJoin(checkResult, and(eq(checkResult.scanId,scan.id), eq(checkResult.recordId,sourceRecord.recordId),
      eq(checkResult.sourceTableId,sourceRecord.sourceTableId)))
    .where(and(inMode(sourceRecord.recordId),
      or(isNull(sourceRecord.lastScanId),and(currentScan,eq(scan.status,'success'),
        departments.length ? inArray(checkResult.department,departments) : undefined)),
      inArray(sourceRecord.sourceTableId,tables), inArray(sourceRecord.recordId,ids),
      departments.length ? inArray(sourceRecord.department,departments) : undefined,
    ));
  const index = new Map<string, Latest | null>();
  const missing = new Map<string, string>();
  for (const row of rows) {
    const key = JSON.stringify([row.tableId,row.recordId]);
    if (!row.lastScanId) missing.set(key,row.updatedAt.toISOString());
    index.set(key, index.has(key) || !row.checkedAt || !row.scanId || !row.ruleVersion ? null :
      { scanId:row.scanId, snapshot:row.snapshot, ruleVersion:row.ruleVersion,
        ruleEngine:row.ruleEngine === 'v2' ? 'v2' : 'legacy', checkedAt:row.checkedAt.toISOString() });
  }
  for (const finding of pending) {
    const key = JSON.stringify([finding.sourceTableId,finding.recordId]);
    const latest = index.get(key);
    const absent = missing.get(key);
    if (absent) result.set(finding.id, {kind:'not_read',title:'未读到有效记录',checkedAt:absent,
      note:'最近一次完整点检未读到这条有效记录。请核对视图、原记录和读取范围。原问题保留，暂停催办。'});
    if (!latest) continue;
    const item = explainRecheck(finding,latest);
    if (item) result.set(finding.id,item);
  }
  return result;
}

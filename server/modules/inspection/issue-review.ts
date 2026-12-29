import { createHash, randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import type { PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { and, asc, desc, eq, inArray, like, ne, notExists, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { appSetting, checkResult, issue, rule, scan, sourceRecord } from '@server/database/schema';
import {
  INSPECTION_FIELDS, ISSUE_STATUSES, LEGACY_INSPECTION_FIELDS, OUT_OF_SCOPE_MESSAGE,
  type AccessScope, type IssueStatus,
} from '@shared/api.interface';
import { readSnapshot, type Finding } from '@shared/inspection-report';
import { actionsForStatus, type FindingReview, type ReviewEntry, type ReviewRequest } from '@shared/issue-review';
import { loadRuleEngine, loadV2RuleConfig } from '../inspection-v2/v2-config';
import { isScopeEmpty, scopeDepartments } from './access.service';
import { lockOperator } from './operation-lock';
import { formatRule } from './rule-engine';
import { parseRuntime, RUNTIME_KEY } from './runtime-policy';
import { currentIssue, currentScan } from './runtime-scope';
import type { RuleService } from './rule.service';

type Item = typeof issue.$inferSelect;
type Reader = Pick<PostgresJsDatabase, 'select'>;
type StoredReview = ReviewEntry & { department: string | null; actorId: string };
const prefix = (id: string) => 'review.' + id + '.';
const stale = () => new ConflictException('所选问题或点检批次已变化，请刷新后重试');
export const hasNoReviewScope = (scope?: AccessScope) =>
  isScopeEmpty(scope) || (scope?.kind === 'dept' && scopeDepartments(scope).length === 0);
export const latestSuccessfulScan = (db: Reader) => db.select({ id: scan.id }).from(scan)
  .where(and(currentScan, eq(scan.status, 'success'))).orderBy(desc(scan.startedAt), desc(scan.id)).limit(1);

const versionOf = (values: unknown[]) => createHash('sha256').update(JSON.stringify(values)).digest('hex');
export const reviewVersion = (r: Item) => versionOf([
  r.id, r.lastScanId, r.sourceTableId, r.recordId, r.department, r.ruleEngine, r.ruleCode, r.fieldName,
  r.judgeClass, r.status, r.updatedAt, r.confirmBy,
]);

async function activeRules(db: Reader) {
  const engine = await loadRuleEngine(db);
  if (engine === 'v2') {
    const { rules } = await loadV2RuleConfig(db);
    return { engine, fields: new Map(rules.filter(r => r.enabled).map(r => [r.code, r.fieldName])) };
  }
  const rows = await db.select({code: rule.code, field: rule.fieldName, skip: rule.skipReason})
    .from(rule).where(and(eq(rule.enabled, true),inArray(rule.fieldName, LEGACY_INSPECTION_FIELDS)));
  const fields = new Map(rows.filter(row => !row.skip).map(row => [row.code, row.field]));
  // 旧版在编码格式规则因申请时间缺失而跳过时生成的疑似项。
  if ([...fields.keys()].some(formatRule)) {
    fields.set('DATE-01', '内部产品编码');
  }
  return { engine, fields };
}

type SnapshotHit = Finding & { judgeClass?: string; ruleEngine?: string; outcome?: string };

// 读与写复用相同的关联条件。工作台额外绑定最新成功批次，台账可处理局部点检范围外仍有效的问题。
async function reviewEvidence(db: Reader, filter: SQL, departments: string[], workbench: boolean) {
  const { engine, fields } = await activeRules(db);
  // 即使重复的快照不在当前页，同批同表同记录也必须能唯一定位。
  const other = alias(checkResult, 'other_result');
  const duplicate = db.select({ id: other.id }).from(other).where(and(
    eq(other.scanId, checkResult.scanId), eq(other.sourceTableId, checkResult.sourceTableId),
    eq(other.recordId, checkResult.recordId), ne(other.id, checkResult.id),
  ));
  const rows = await db.select({
    item: issue, resultId: checkResult.id, snapshot: checkResult.inspectionSnapshot,
    ruleVersion: scan.ruleVersion, runtime: appSetting.settingValue,
  }).from(issue)
    .innerJoin(sourceRecord, and(
      eq(sourceRecord.sourceTableId, issue.sourceTableId), eq(sourceRecord.recordId, issue.recordId),
      eq(sourceRecord.lastScanId, issue.lastScanId), eq(sourceRecord.ruleEngine, issue.ruleEngine),
      sql`${sourceRecord.department} is not distinct from ${issue.department}`,
    ))
    .innerJoin(checkResult, and(
      eq(checkResult.scanId, issue.lastScanId), eq(checkResult.sourceTableId, issue.sourceTableId),
      eq(checkResult.recordId, issue.recordId), sql`${checkResult.department} is not distinct from ${issue.department}`,
    ))
    .innerJoin(scan, and(eq(scan.id, issue.lastScanId), eq(scan.ruleEngine, issue.ruleEngine)))
    .innerJoin(appSetting, eq(appSetting.settingKey, RUNTIME_KEY))
    .where(and(
      currentIssue, currentScan, filter, eq(scan.status, 'success'), eq(issue.ruleEngine, engine),
      inArray(issue.fieldName, INSPECTION_FIELDS), notExists(duplicate),
      departments.length ? inArray(issue.department, departments) : undefined,
      workbench ? and(eq(scan.id, latestSuccessfulScan(db)), eq(issue.judgeClass, 'suspect')) : undefined,
    ));
  const evidence = new Map<string, { resultId: string; code: string; review: FindingReview }>();
  for (const { item, snapshot, resultId, ruleVersion, runtime } of rows) {
    if (fields.get(item.ruleCode) !== item.fieldName || parseRuntime(runtime).mode === 'stopped' ||
        !(ISSUE_STATUSES as readonly string[]).includes(item.status)) continue;
    const data = readSnapshot(snapshot, null);
    if (data.legacy || data.ruleEngine !== engine || (engine === 'v2' && data.ruleVersion !== ruleVersion)) continue;
    const matches: SnapshotHit[] = data.hits.filter(hit => hit.ruleCode === item.ruleCode);
    const hit = matches[0];
    if (matches.length !== 1 || hit.fieldName !== item.fieldName || hit.judgeClass !== item.judgeClass ||
        (hit.ruleEngine && hit.ruleEngine !== engine) ||
        (item.status === 'pending_confirm' && item.judgeClass !== 'suspect') ||
        (item.judgeClass === 'suspect' && (hit.status !== 'pending_confirm' ||
          (hit.outcome !== undefined && hit.outcome !== 'suspect')))) continue;
    const version = versionOf([reviewVersion(item), runtime, resultId, ruleVersion, snapshot]);
    evidence.set(item.id, {
      resultId, code: item.ruleCode, review: { id: item.id, version, status: item.status as IssueStatus },
    });
  }
  return evidence;
}

export async function resultReviews(db: Reader, resultIds: string[], departments: string[]) {
  const result = new Map<string, Map<string, FindingReview>>();
  if (!resultIds.length) return result;
  const evidence = await reviewEvidence(db, inArray(checkResult.id, resultIds), departments, true);
  for (const { resultId, code, review } of evidence.values()) {
    const hits = result.get(resultId) ?? new Map<string, FindingReview>();
    hits.set(code, review);
    result.set(resultId, hits);
  }
  return result;
}

/** 台账保留历史记录，但只有仍有有效证据的问题可以处理。 */
export async function unavailableReviews(db: Reader, rows: Item[], departments: string[]) {
  const ids = [...new Set(rows.filter(row => row.status !== 'fixed').map(row => row.id))];
  const reasons = new Map<string, string>();
  if (!ids.length) return reasons;
  const live = await reviewEvidence(db, inArray(issue.id, ids), departments, false);
  for (const id of ids) {
    if (!live.has(id)) reasons.set(id, '原规则已暂停或点检依据已变化，暂不可复核。请查看最新点检结果。');
  }
  return reasons;
}

export async function reviewHistory(db: Pick<PostgresJsDatabase,'select'>, id: string, departments: string[]) {
  const rows = await db.select({value:appSetting.settingValue}).from(appSetting)
    .where(like(appSetting.settingKey, prefix(id) + '%')).orderBy(desc(appSetting.createdAt),desc(appSetting.settingKey));
  const visible: ReviewEntry[] = [];
  for (const row of rows) {
    if (!row.value) continue;
    const data = JSON.parse(row.value) as StoredReview;
    if (departments.length && (!data.department || !departments.includes(data.department))) continue;
    const {action,actor,at,reason,scanId,from,to} = data;
    visible.push({action,actor,at,reason,scanId,from,to});
  }
  return visible;
}

// 所选集合在同一事务中复核并留痕，投递只通过独立的通知操作发起。
export async function reviewIssues(db: PostgresJsDatabase, rules: RuleService, ids: string[],
  request: ReviewRequest, revision?: string, scope?: AccessScope) {
  const { action, versions } = request;
  if (!Array.isArray(ids) || !ids.length || ids.length > 100 || new Set(ids).size !== ids.length ||
      !Array.isArray(versions) || versions.length !== ids.length || action === 'notify') throw stale();
  const expected = new Map(ids.map((id,i) => [id,versions[i]]));
  if (hasNoReviewScope(scope)) throw new ForbiddenException(OUT_OF_SCOPE_MESSAGE);
  const departments = scopeDepartments(scope);
  const reason = typeof request.reason === 'string' ? request.reason.trim() : '';
  if (action === 'false_positive' && (!reason || reason.length > 500))
    throw new BadRequestException('请填写误报理由，最多 500 字');
  return db.transaction(async tx => {
    const {state,member} = await lockOperator(tx,revision);
    const rows = await tx.select().from(issue).where(and(currentIssue,inArray(issue.id,ids),
      inArray(issue.fieldName,INSPECTION_FIELDS),departments.length ? inArray(issue.department,departments) : undefined))
      .orderBy(asc(issue.id)).for('update');
    if (rows.length !== ids.length) throw stale();
    const workbench = rows.some(row => expected.get(row.id) !== reviewVersion(row));
    if (workbench && (action !== 'confirm' && action !== 'false_positive')) throw stale();
    const evidence = action === 'close' ? undefined :
      await reviewEvidence(tx, inArray(issue.id, ids), departments, workbench);
    const events: {settingKey:string;settingValue:string}[] = [];
    const now = new Date();
    for (const row of rows) {
      const from = row.status as IssueStatus;
      const live = evidence?.get(row.id)?.review;
      if (!actionsForStatus(from).includes(action) || (action !== 'close' && !live) ||
          (workbench && (from !== 'pending_confirm' || expected.get(row.id) !== live?.version))) throw stale();
      const to: IssueStatus = action === 'confirm' ? 'pending_fix' : action === 'false_positive' ? 'false_positive' :
        action === 'mark_fixed' ? 'fixed' : action === 'close' ? 'closed' :
        row.judgeClass === 'suspect' ? 'pending_confirm' : 'pending_fix';
      const feedback = action === 'confirm' || action === 'false_positive';
      await tx.update(issue).set({
        status:to, updatedAt:sql`clock_timestamp()`,
        ...(feedback && {confirmBy:member.name}),
        ...(action === 'mark_fixed' && {resolvedAt:now}),
        ...(action === 'close' && {closedAt:now}),
        ...(action === 'reopen' && {resolvedAt:null,closedAt:null,confirmBy:null,notifiedAt:null}),
      }).where(eq(issue.id,row.id));
      // rule 只存旧版配置，不能把 V2 同号规则的复核计到旧版。
      if (feedback && row.ruleEngine === 'legacy') await rules.recordFeedback(row.ruleCode,action === 'false_positive',tx);
      const event: StoredReview = {
        from,to,action,at:now.toISOString(),actor:member.name,actorId:member.miaodaUserId,
        reason:action === 'false_positive' ? reason : undefined,scanId:row.lastScanId,department:row.department,
      };
      events.push({settingKey:prefix(row.id)+randomBytes(10).toString('hex'),settingValue:JSON.stringify(event)});
    }
    await tx.insert(appSetting).values(events);
    return {state, rows};
  });
}

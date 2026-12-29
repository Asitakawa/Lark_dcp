import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BadRequestException, ConflictException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { PG_DATABASE, type PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { DrizzleQueryError, sql } from 'drizzle-orm';
import { appSetting, dictCode, dictIp, dictRegion } from '@server/database/schema';
import { lockDictionaryChange } from './operation-lock';
import { DICT_PLUGIN } from './source-config';
import { normalizeCode, type DictionaryBundle } from './rule-engine';
import { SourceReaderService, asText } from './source-reader.service';

interface DictFieldSpec {
  key: string;
  fieldId: string;
  label: string;
}

const DICT_FIELD_SPECS: Record<keyof typeof DICT_PLUGIN, DictFieldSpec[]> = {
  ip: [
    {key:'code', fieldId:'fldPublicIp1', label:'IP三位缩写（内部用）'},
    {key:'chineseName', fieldId:'fldPublicIp2', label:'中文描述'},
    {key:'level', fieldId:'fldPublicIp3', label:'IP级别（公司内部评估）'},
    {key:'regions', fieldId:'fldPublicIp4', label:'授权地区'},
  ],
  region: [
    {key:'code', fieldId:'fldPublicRegion1', label:'地区缩写（内部用）'},
    {key:'chineseName', fieldId:'fldPublicRegion2', label:'中文描述'},
  ],
  code: [
    {key:'projectCode', fieldId:'fldPublicProduct1', label:'项目编码'},
    {key:'internalCode', fieldId:'fldPublicProduct2', label:'内部产品编码'},
    {key:'ipName', fieldId:'fldPublicProduct3', label:'IP名称'},
  ],
};

export interface CapabilityFieldLike {
  id?: unknown;
  name?: unknown;
  readable?: unknown;
}

export function resolveDictFieldNames(
  instanceId: string,
  specs: DictFieldSpec[],
  fields: CapabilityFieldLike[],
): Record<string, string> {
  const names: Record<string, string> = {};
  for (const spec of specs) {
    const field = fields.find(item => item?.id === spec.fieldId);
    if (!field || typeof field.name !== 'string' || !field.name.trim()) {
      throw new ConflictException(`字典插件 ${instanceId} 缺少字段 ${spec.label}（字段ID ${spec.fieldId}），请检查插件配置`);
    }
    if (field.readable === false) {
      throw new ConflictException(`字典插件 ${instanceId} 字段 ${spec.label}（字段ID ${spec.fieldId}）不可读，请检查插件配置`);
    }
    names[spec.key] = field.name;
  }
  return names;
}

type SkippedCounts = Record<keyof typeof DICT_PLUGIN, number>;

type Snapshot = {
  ip: Pick<typeof dictIp.$inferSelect, 'code' | 'chineseName' | 'level' | 'regions'>[];
  region: Pick<typeof dictRegion.$inferSelect, 'code' | 'chineseName'>[];
  code: Pick<typeof dictCode.$inferSelect, 'projectCode' | 'internalCode' | 'ipName'>[];
};

interface CandidateSnapshot extends Snapshot {
  skipped: SkippedCounts;
}

// Preserve multiplicity (including shared codes), independent of page order and database metadata.
function canonical(rows: Snapshot) {
  return {
    ip: rows.ip.map(r => JSON.stringify([r.chineseName, r.code, r.level, r.regions])).sort(),
    region: rows.region.map(r => JSON.stringify([r.code, r.chineseName])).sort(),
    code: rows.code.map(r => JSON.stringify([[r.projectCode, r.internalCode], r.ipName])).sort(),
  };
}

function fingerprint(rows: ReturnType<typeof canonical>) {
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}

function diff(before: string[], after: string[]) {
  const balance = new Map<string, number>();
  for (const item of before) balance.set(item, (balance.get(item) ?? 0) - 1);
  for (const item of after) balance.set(item, (balance.get(item) ?? 0) + 1);
  const groups = new Map<string, {added:number; removed:number}>();
  for (const [item, delta] of balance) {
    if (!delta) continue;
    const key = JSON.stringify(JSON.parse(item)[0]);
    const group = groups.get(key) ?? {added:0, removed:0};
    if (delta > 0) group.added += delta;
    else group.removed -= delta;
    groups.set(key, group);
  }
  const result = {added:0, removed:0, changed:0};
  for (const {added, removed} of groups.values()) {
    const changed = Math.min(added, removed);
    result.changed += changed;
    result.added += added - changed;
    result.removed += removed - changed;
  }
  return result;
}

function counts(rows: Snapshot) {
  return { ip: rows.ip.length, region: rows.region.length, code: rows.code.length };
}

async function readSnapshot(tx: Pick<PostgresJsDatabase, 'select'>) {
  const ip = await tx.select({code:dictIp.code, chineseName:dictIp.chineseName, level:dictIp.level,
    regions:dictIp.regions, syncedAt:dictIp.syncedAt}).from(dictIp);
  const region = await tx.select({code:dictRegion.code, chineseName:dictRegion.chineseName,
    syncedAt:dictRegion.syncedAt}).from(dictRegion);
  const code = await tx.select({projectCode:dictCode.projectCode, internalCode:dictCode.internalCode,
    ipName:dictCode.ipName, syncedAt:dictCode.syncedAt}).from(dictCode);
  return {ip, region, code};
}

// 读取和采用遵守相同的字典表顺序，即使空表也不会读到新旧混合的三份数据。
async function lockedSnapshot(tx: Pick<PostgresJsDatabase, 'select' | 'execute'>) {
  await tx.execute(sql`LOCK TABLE ${dictIp}, ${dictRegion}, ${dictCode} IN SHARE MODE`);
  return readSnapshot(tx);
}

function addUnique<T>(table: Map<string,T>, key: string, row: T) {
  if (table.has(key) && JSON.stringify(table.get(key)) !== JSON.stringify(row)) {
    throw new ConflictException('同一字典键存在冲突内容，请检查源表');
  }
  table.set(key, row);
}

@Injectable()
export class DictService {
  constructor(
    @Inject(PG_DATABASE) private readonly db: PostgresJsDatabase,
    private readonly reader: SourceReaderService,
  ) {}

  private async current() {
    try {
      return await this.db.transaction(lockedSnapshot);
    } catch (error) {
      if (!(error instanceof DrizzleQueryError)) throw error;
      const code = (error.cause as { code?: unknown } | undefined)?.code;
      const state = typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? code : 'unknown';
      Logger.error('字典读取失败 SQLSTATE=' + state, DictService.name);
      throw new ServiceUnavailableException('暂时无法读取点检字典，请稍后重试。');
    }
  }

  private async candidate(): Promise<CandidateSnapshot> {
    const ip = new Map<string, Snapshot['ip'][number]>();
    const region = new Map<string, Snapshot['region'][number]>();
    const code: Snapshot['code'] = [];
    const skipped: SkippedCounts = { ip: 0, region: 0, code: 0 };
    const fieldNames = (key: keyof typeof DICT_PLUGIN): Record<string, string> => {
      const instanceId = DICT_PLUGIN[key];
      const configPath = join(__dirname, '../../capabilities', `${instanceId}.json`);
      let parsed: unknown;
      try {
        parsed = JSON.parse(readFileSync(configPath, 'utf8'));
      } catch {
        throw new ServiceUnavailableException(`无法读取字典插件配置：${instanceId}`);
      }
      const formValue = parsed && typeof parsed === 'object'
        ? (parsed as Record<string, unknown>).formValue
        : null;
      const fields = formValue && typeof formValue === 'object'
        ? (formValue as Record<string, unknown>).fields
        : null;
      if (!Array.isArray(fields)) throw new ConflictException(`字典插件配置缺少字段列表：${instanceId}`);
      return resolveDictFieldNames(instanceId, DICT_FIELD_SPECS[key], fields as CapabilityFieldLike[]);
    };
    const read = async (
      key: keyof typeof DICT_PLUGIN,
      names: Record<string, string>,
      accept: (fields: Record<string, unknown>, meta: {recordId: string; rowNumber: number}) => void,
    ) => {
      const ids = new Set<string>();
      const requested = DICT_FIELD_SPECS[key].map(spec => names[spec.key]);
      let rowNumber = 0;
      const total = await this.reader.readAll(DICT_PLUGIN[key], requested, async records => {
        for (const record of records) {
          if (!record.recordId || ids.has(record.recordId)) throw new ConflictException('字典分页记录标识缺失或重复');
          ids.add(record.recordId);
          rowNumber += 1;
          accept(record.values, {recordId: record.recordId, rowNumber});
        }
      });
      if (!total || total !== ids.size) throw new ConflictException('字典为空或未读全');
    };
    const ipFields = fieldNames('ip');
    const regionFields = fieldNames('region');
    const codeFields = fieldNames('code');
    await read('ip', ipFields, (fields, meta) => {
      const codeValue = asText(fields[ipFields.code]);
      const chineseName = asText(fields[ipFields.chineseName]);
      const level = asText(fields[ipFields.level]);
      const regions = asText(fields[ipFields.regions]);
      if (!codeValue && !chineseName && !level && !regions) {
        skipped.ip += 1;
        return;
      }
      if (!chineseName) {
        throw new ConflictException(`IP 字典第 ${meta.rowNumber} 条记录（${meta.recordId}）缺少「${ipFields.chineseName}」`);
      }
      addUnique(ip, chineseName, {
        chineseName, code: codeValue || null, level: level || null, regions: regions || null,
      });
    });
    if (ip.size === 0) throw new ConflictException('IP 字典为空或全部为空白占位行');
    await read('region', regionFields, (fields, meta) => {
      const key = asText(fields[regionFields.code]);
      const chineseName = asText(fields[regionFields.chineseName]);
      if (!key && !chineseName) {
        skipped.region += 1;
        return;
      }
      if (!key || !chineseName) {
        const missing = [
          !key ? `「${regionFields.code}」` : null,
          !chineseName ? `「${regionFields.chineseName}」` : null,
        ].filter(Boolean).join('、');
        throw new ConflictException(`地区字典第 ${meta.rowNumber} 条记录（${meta.recordId}）缺少${missing}`);
      }
      addUnique(region, key, {code:key, chineseName});
    });
    if (region.size === 0) throw new ConflictException('地区字典为空或全部为空白占位行');
    await read('code', codeFields, fields => {
      const projectCode = asText(fields[codeFields.projectCode]) || null;
      const internalCode = asText(fields[codeFields.internalCode]) || null;
      const ipName = asText(fields[codeFields.ipName]) || null;
      if (!projectCode && !internalCode) {
        skipped.code += 1;
        return;
      }
      code.push({projectCode, internalCode, ipName});
    });
    if (!code.some(row=>row.internalCode && normalizeCode(row.internalCode))) {
      throw new ConflictException('赋码字典无可用内部产品编码');
    }
    return {ip:[...ip.values()], region:[...region.values()], code, skipped};
  }

  async preview() {
    const candidate = await this.candidate();
    const current = await this.current();
    const before = canonical(current);
    const after = canonical(candidate);
    const currentHash = fingerprint(before);
    const candidateHash = fingerprint(after);
    return {
      currentHash, candidateHash, changed: currentHash !== candidateHash,
      current: counts(current), candidate: counts(candidate), skipped: candidate.skipped,
      diff: {ip:diff(before.ip, after.ip), region:diff(before.region, after.region), code:diff(before.code, after.code)},
    };
  }

  async adopt(candidateHash: string, currentHash: string, revision: string | undefined) {
    if (![candidateHash, currentHash].every(h => typeof h === 'string' && /^[a-f0-9]{64}$/.test(h))) {
      throw new BadRequestException('请先预览并核对字典版本');
    }
    const rows = await this.candidate();
    if (fingerprint(canonical(rows)) !== candidateHash) throw new ConflictException('候选字典已变化，请重新预览');
    return this.db.transaction(async tx => {
      await lockDictionaryChange(tx,revision);
      // Lock before reading the base version, including when all three tables are empty.
      await tx.execute(sql`LOCK TABLE ${dictIp}, ${dictRegion}, ${dictCode} IN SHARE ROW EXCLUSIVE MODE`);
      const current = await readSnapshot(tx);
      if (fingerprint(canonical(current)) !== currentHash) throw new ConflictException('当前字典已变化，请重新预览');
      if (candidateHash === currentHash) throw new ConflictException('字典内容未变化，无需采用');
      const syncedAt = new Date();
      await tx.delete(dictIp);
      await tx.delete(dictRegion);
      await tx.delete(dictCode);
      for(let i=0; i<rows.ip.length; i+=400) await tx.insert(dictIp).values(rows.ip.slice(i,i+400).map(r=>({...r,syncedAt})));
      for(let i=0; i<rows.region.length; i+=400) await tx.insert(dictRegion).values(rows.region.slice(i,i+400).map(r=>({...r,syncedAt})));
      for(let i=0; i<rows.code.length; i+=400) await tx.insert(dictCode).values(rows.code.slice(i,i+400).map(r=>({...r,syncedAt})));
      if (fingerprint(canonical(await readSnapshot(tx))) !== candidateHash) throw new ConflictException('字典写入校验失败');
      const settingValue = syncedAt.toISOString();
      await tx.insert(appSetting).values({settingKey:'last_dict_sync_at',settingValue}).onConflictDoUpdate({
        target:appSetting.settingKey, set:{settingValue,updatedAt:syncedAt},
      });
      return {...counts(rows), syncedAt:settingValue, hash:candidateHash};
    });
  }

  public async lockedHash(tx: Pick<PostgresJsDatabase, 'select' | 'execute'>): Promise<string> {
    return fingerprint(canonical(await lockedSnapshot(tx)));
  }

  async loadBundle() {
    return this.bundle(await this.current());
  }

  async comparisonBundles(currentHash: string, candidateHash: string) {
    const current = await this.loadBundle();
    if (current.hash !== currentHash) throw new ConflictException('当前字典已变化，请重新预览');
    const candidate = this.bundle(await this.candidate());
    if (candidate.hash !== candidateHash) throw new ConflictException('候选字典已变化，请重新预览');
    return { current, candidate };
  }

  private bundle(rows: Snapshot): DictionaryBundle & {hash:string} {
    const internalCodes = new Set<string>();
    const codeOwners = new Map<string, Set<string>>();
    rows.code.forEach(row => {
      if (!row.internalCode) return;
      const code = normalizeCode(row.internalCode);
      internalCodes.add(code);
      if (!row.projectCode) return;
      const owners = codeOwners.get(code) ?? new Set<string>();
      owners.add(row.projectCode);
      codeOwners.set(code, owners);
    });
    return {
      ipNames:rows.ip.map(row=>row.chineseName),
      regions:rows.region.map(row=>row.code).filter(Boolean),
      internalCodes, codeOwners, hash:fingerprint(canonical(rows)),
    };
  }

  async status() {
    const rows = await this.current();
    const hash = fingerprint(canonical(rows));
    const item = (key:keyof Snapshot, name:string, source:string) => ({
      key, name, source, hash, count:rows[key].length, syncedAt:rows[key][0]?.syncedAt?.toISOString() ?? null,
    });
    return [
      item('ip','IP 名称字典','IP编码表 → IP编码表'),
      item('region','地区枚举','IP编码表 → 地区编码表-非大陆'),
      item('code','赋码记录','自研项目产品信息中台 → 汇总-产品信息中台'),
    ];
  }
}

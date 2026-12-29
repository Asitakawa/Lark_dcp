import { BadRequestException, ConflictException } from '@nestjs/common';
import type { PostgresJsDatabase } from '@lark-apaas/fullstack-nestjs-core';
import { and, eq, inArray, sql, type SQLWrapper } from 'drizzle-orm';
import { appSetting, checkResult, scan } from '@server/database/schema';
import { APPLICATION_PERIODS, classifyPeriod, classifyRows, validMinute, type PeriodQuery } from '@shared/application-period';
import { currentScan, inMode } from './runtime-scope';
import { parseRuntime, RUNTIME_KEY } from './runtime-policy';
import { snapshotFields, trainingKey } from './training';
import { batchHitCodes } from './batch-findings';

type Reader = Pick<PostgresJsDatabase, 'select'>;
type Selection = Required<PeriodQuery>;

/** 同一次查询读取环境和培训设置，避免切换环境时取到其他环境的时间。 */
export async function readTrainingTime(reader: Reader): Promise<string | null> {
  const settings = await reader.select({ key: appSetting.settingKey, value: appSetting.settingValue })
    .from(appSetting).where(inArray(appSetting.settingKey, [
      RUNTIME_KEY, trainingKey('gray'), trainingKey('trial'), trainingKey('prod'),
    ]));
  const state = parseRuntime(settings.find(row => row.key === RUNTIME_KEY)?.value);
  if (state.revision === 'invalid') return null;
  const value = settings.find(row => row.key === trainingKey(state.mode))?.value;
  return validMinute(value) ? value : null;
}

/** 只有未指定分界的全量查询允许省略参数。过期的正式分界不能降级为临时分界。 */
export async function resolvePeriod(reader: Reader, query: PeriodQuery): Promise<Selection | null> {
  const { period = 'all', cutoff, cutoffSource } = query;
  if (period === 'all' && cutoff === undefined && cutoffSource === undefined) return null;
  if (!APPLICATION_PERIODS.includes(period) || !validMinute(cutoff) ||
      (cutoffSource !== 'temporary' && cutoffSource !== 'training')) {
    throw new BadRequestException('请选择有效的申请分组、分界来源和北京时间');
  }
  if (cutoffSource === 'training' && await readTrainingTime(reader) !== cutoff) {
    throw new ConflictException('培训时间已变化，请刷新后重新选择申请分组');
  }
  return { period, cutoff, cutoffSource };
}

// 仅返回分期证据，避免读取整批商品和规则明细。SQL NULL 是旧记录，损坏的快照必须单列。
const snapshot = checkResult.inspectionSnapshot;
export const timeProjection = sql<string | null>`case
  when ${snapshot} is null then null
  when pg_input_is_valid(${snapshot}, 'jsonb') then (
    select case when jsonb_typeof(s) = 'object' then
      jsonb_build_object('appliedAt', s->'appliedAt', 'scoped', s->'scoped', 'invalidTime', s->'invalidTime')::text
      else '{"invalidTime":true}' end from (select ${snapshot}::jsonb as s) as evidence
  ) else '{"invalidTime":true}' end`;

const timeFields = {
  id: checkResult.id, sourceTableId: checkResult.sourceTableId, recordId: checkResult.recordId,
  applyDate: checkResult.applyDate, inspectionSnapshot: timeProjection,
  issueCount: checkResult.issueCount, verdict: checkResult.verdict,
};

export function periodBatchWhere(scanId: string, departments: string[]) {
  return and(currentScan, eq(scan.status, 'success'), eq(scan.id, scanId), inMode(checkResult.recordId),
    departments.length ? inArray(checkResult.department, departments) : undefined);
}

export function classifyEvidence<T extends {
  inspectionSnapshot: string | null; sourceTableId: string; recordId: string;
  applyDate: string | null; issueCount: number; verdict: string;
}>(rows: T[], cutoff: string) {
  return classifyRows(rows.map(row => ({ ...row, ...snapshotFields(row.inspectionSnapshot) })), cutoff);
}

export async function periodRows(reader: Reader, scanId: string, departments: string[], cutoff: string) {
  const rows = await reader.select({
    ...timeFields, department: checkResult.department, contactPerson: checkResult.contactPerson,
    blockItems: checkResult.blockItems, suspectItems: checkResult.suspectItems,
    remindItems: checkResult.remindItems, undeterminedItems: checkResult.undeterminedItems,
    hits: sql<string>`array_to_json(${batchHitCodes})::text`,
  }).from(checkResult).innerJoin(scan, eq(scan.id, checkResult.scanId))
    .where(periodBatchWhere(scanId, departments)).orderBy(checkResult.id);
  return classifyEvidence(rows, cutoff);
}

/** 单参数传递 ID 列表，空组不产生无约束查询。 */
export function selectedIds(column: SQLWrapper, ids: string[]) {
  return ids.length
    ? sql`${column} in (select value::uuid from jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))`
    : sql`false`;
}

/** 仅解释已由共享分类器选中的待核实记录，避免把时间证据不足解释成商品违规。 */
export function timeNote(query: PeriodQuery, applyDate: string | null, snapshot?: string | null) {
  if (query.period !== 'unknown' || !query.cutoff) return;
  const evidence = {applyDate, ...snapshotFields(snapshot)};
  if (evidence.invalidTime) return '历史时间记录损坏';
  if (classifyPeriod(evidence, query.cutoff) !== 'unknown') return '同批重复记录不一致';
  if (evidence.appliedAt == null) return applyDate ? '分界当天仅有日期' : '未记录申请时间';
  if (classifyPeriod({...evidence, applyDate:null}, query.cutoff) !== 'unknown') return '申请日期与时间不一致';
  return '申请时间格式无效';
}

export async function periodResultFilter(reader: Reader, scanId: string, departments: string[], selection: Selection) {
  const rows = await reader.select(timeFields).from(checkResult).innerJoin(scan, eq(scan.id, checkResult.scanId))
    .where(periodBatchWhere(scanId, departments)).orderBy(checkResult.id);
  const ids = classifyEvidence(rows, selection.cutoff)
    .filter(item => selection.period === 'all' || item.period === selection.period)
    .map(item => item.row.id);
  return selectedIds(checkResult.id, ids);
}

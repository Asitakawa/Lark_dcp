import type { TrainingSummary } from '@shared/training';
import type { Mode } from '@shared/runtime';
import { classifyRows, validMinute } from '../../../shared/application-period';

export { validMinute };
export const trainingKey = (mode: Mode) => 'inspection.training.' + (mode === 'stopped' ? 'gray' : mode);

export interface SnapshotFields {
  appliedAt?: unknown;
  invalidTime?: boolean;
  scoped?: unknown;
}

interface Result extends SnapshotFields {
  sourceTableId: string;
  recordId: string;
  applyDate: string | null;
  inspectionSnapshot?: string | null;
  verdict: string;
  issueCount: number;
}

/** 可传原始快照文本或只投影了 appliedAt、invalidTime、scoped 的对象。 */
export function snapshotFields(value: unknown): SnapshotFields {
  if (value == null) return {};
  try {
    const data: unknown = typeof value === 'string' ? JSON.parse(value) : value;
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      const { appliedAt, scoped, invalidTime } = data as Record<string, unknown>;
      return { appliedAt, scoped, ...(invalidTime === true && { invalidTime:true }) };
    }
  } catch {
    // 损坏的快照不能退回日期推算，亦不能推断是否全量点检。
  }
  return { invalidTime: true };
}

export function trainingSummary(
  value: string | null, scanId: string | null, rows: Result[] = [],
): TrainingSummary {
  const trainingAt = validMinute(value) ? value : null;
  const summary: TrainingSummary = { trainingAt, scanId, afterRows: 0, noncompliantRows: 0, issueItems: 0, unknownRows: 0 };
  if (!trainingAt || !scanId) return summary;
  let fullRows = 0;
  let scopedRows = 0;
  const inputs = rows.map(({ inspectionSnapshot, ...row }) => {
    const { appliedAt, invalidTime, scoped } = snapshotFields(inspectionSnapshot === undefined ? row : inspectionSnapshot);
    if (scoped === true) scopedRows += 1;
    else if (scoped === false) fullRows += 1;
    return { ...row, appliedAt, invalidTime };
  });
  for (const { row, period } of classifyRows(inputs, trainingAt)) {
    if (period === 'unknown') summary.unknownRows++;
    if (period !== 'after') continue;
    summary.afterRows++;
    if (row.verdict === 'block' || row.verdict === 'remind' || row.verdict === 'suspect') {
      summary.noncompliantRows++;
    }
    summary.issueItems += row.issueCount;
  }
  if (scopedRows > 0 && fullRows === 0) summary.scopeType = 'scoped';
  else if (fullRows > 0 && scopedRows === 0) summary.scopeType = 'full';
  return summary;
}

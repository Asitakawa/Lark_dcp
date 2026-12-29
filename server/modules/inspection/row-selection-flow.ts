import { createHash } from 'node:crypto';
import type { ScanTriggerRequest } from '@shared/api.interface';
import type { RowRangeSummary, RowSelectionProof } from '@shared/row-selection';

export interface RowSelectionProofSource {
  tableKey: string;
  tableName: string;
  viewId: string | null;
  expression: string;
  normalized: string;
  totalRows: number;
  selectedRows: number;
  rowNumbers: number[];
  recordIds: string[];
  recordOrderHash: string;
}

export const hashRowSelectionData = (data: unknown): string =>
  createHash('sha256').update(JSON.stringify(data)).digest('hex');

export const buildRowSelectionScopeHash = (
  payload: ScanTriggerRequest,
  tableKey: string,
  viewId: string | null,
): string =>
  hashRowSelectionData({
    tableKeys: payload.tableKeys ?? [],
    department: payload.department?.trim() || null,
    fromDate: payload.fromDate?.trim() || null,
    toDate: payload.toDate?.trim() || null,
    tableKey,
    viewId,
    rowSelection: {
      mode: payload.rowSelection?.mode ?? 'all',
      expression: payload.rowSelection?.expression?.trim() || null,
    },
  });

export const createRowSelectionProof = (
  source: RowSelectionProofSource,
  scopeHash: string,
  ruleVersion: string,
  dictVersion: string,
): RowSelectionProof => ({
  ...source,
  scopeHash,
  ruleVersion,
  dictVersion,
  previewMode: 'selected',
});

const sameStringArray = (left: string[], right: string[]): boolean =>
  left.length === right.length && left.every((value, index) => value === right[index]);

const sameNumberArray = (left: number[], right: number[]): boolean =>
  left.length === right.length && left.every((value, index) => value === right[index]);

export const rowSelectionProofMismatch = (
  expected: RowSelectionProof | undefined,
  current: RowSelectionProof,
): string | null => {
  if (!expected || typeof expected !== 'object') return '指定行号必须先完成完整只读预览，再开始点检';
  if (
    expected.previewMode !== 'selected' ||
    !Array.isArray(expected.rowNumbers) ||
    !Array.isArray(expected.recordIds) ||
    expected.rowNumbers.some((value) => typeof value !== 'number') ||
    expected.recordIds.some((value) => typeof value !== 'string')
  ) {
    return '指定行号预览证明无效，请重新完整预览后再执行点检';
  }
  const checks: Array<[boolean, string]> = [
    [expected.tableKey === current.tableKey && expected.viewId === current.viewId, '数据表或来源视图已变化'],
    [expected.expression === current.expression && expected.normalized === current.normalized, '行号范围已变化'],
    [expected.totalRows === current.totalRows, '源表总行数已变化'],
    [expected.selectedRows === current.selectedRows && sameNumberArray(expected.rowNumbers, current.rowNumbers), '选中行号或顺序已变化'],
    [expected.recordOrderHash === current.recordOrderHash && sameStringArray(expected.recordIds, current.recordIds), '选中的原表记录ID或顺序已变化'],
    [expected.scopeHash === current.scopeHash, '部门、日期或表范围已变化'],
    [expected.ruleVersion === current.ruleVersion && expected.dictVersion === current.dictVersion, '规则或字典版本已变化'],
  ];
  const failed = checks.find(([ok]) => !ok);
  return failed ? `${failed[1]}，请重新完整预览后再执行点检` : null;
};

export const withRowSelectionSnapshot = (
  snapshot: string,
  summary: RowRangeSummary,
): string => {
  try {
    const parsed: unknown = JSON.parse(snapshot);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return snapshot;
    return JSON.stringify({ ...(parsed as Record<string, unknown>), rowSelection: summary });
  } catch {
    return snapshot;
  }
};

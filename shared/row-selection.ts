export const ROW_SELECTION_MODES = ['all', 'rows'] as const;
export type RowSelectionMode = (typeof ROW_SELECTION_MODES)[number];

export const MAX_ROW_SELECTION_INPUT = 2000;
export const MAX_ROW_SELECTION_TOKENS = 500;
export const MAX_ROW_NUMBER = 1_000_000;
export const MAX_SELECTED_ROWS = 50_000;

export interface RowSelection {
  mode: RowSelectionMode;
  expression?: string;
}

export interface RowRangeSummary {
  mode: RowSelectionMode;
  expression?: string;
  normalized?: string;
  tableKey?: string;
  tableName?: string;
  viewId?: string | null;
  totalRows?: number;
  selectedRows?: number;
  validRows?: number;
  includedRows?: number;
  excludedBlank?: number;
  excludedFilter?: number;
}

export interface RowSelectionPreviewRow {
  rowNumber: number;
  recordId: string;
  productName: string | null;
  included: boolean;
  exclusion?: 'blank' | 'department' | 'date' | 'scope';
}

export interface ResolvedRowSelection extends RowRangeSummary {
  sourceOrderLabel: string;
  rows: RowSelectionPreviewRow[];
}

export interface RowSelectionProof {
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
  scopeHash: string;
  ruleVersion: string;
  dictVersion: string;
  previewMode: 'selected';
}

export interface RowSelectionInterval {
  start: number;
  end: number | null;
}

export type RowSelectionParseResult =
  | { ok: true; input: string; intervals: RowSelectionInterval[]; normalized: string }
  | { ok: false; message: string };

export type RowSelectionResolveResult =
  | { ok: true; rowNumbers: number[]; normalized: string }
  | { ok: false; message: string };

const fail = (message: string): { ok: false; message: string } => ({ ok: false, message });

const tooLargeNumber = (raw: string): boolean =>
  /^\d+$/u.test(raw) && (!Number.isSafeInteger(Number(raw)) || Number(raw) > MAX_ROW_NUMBER);

const parsePositive = (raw: string): number | null => {
  if (!/^\d+$/u.test(raw)) return null;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_ROW_NUMBER) return null;
  return value;
};

const normalizeIntervals = (intervals: RowSelectionInterval[]): RowSelectionInterval[] => {
  const sorted = [...intervals].sort((left, right) => {
    if (left.start !== right.start) return left.start - right.start;
    const leftEnd = left.end === null ? Number.POSITIVE_INFINITY : left.end;
    const rightEnd = right.end === null ? Number.POSITIVE_INFINITY : right.end;
    return leftEnd - rightEnd;
  });
  const merged: RowSelectionInterval[] = [];
  for (const current of sorted) {
    const last = merged[merged.length - 1];
    if (!last) {
      merged.push(current);
      continue;
    }
    if (last.end === null) continue;
    const currentEnd = current.end === null ? Number.POSITIVE_INFINITY : current.end;
    if (current.start <= last.end + 1) {
      if (currentEnd > last.end) last.end = current.end;
    } else {
      merged.push(current);
    }
  }
  return merged;
};

const formatIntervals = (intervals: RowSelectionInterval[]): string =>
  intervals
    .map((interval) => {
      if (interval.end === null) return `${interval.start}-`;
      if (interval.start === interval.end) return `${interval.start}`;
      return `${interval.start}-${interval.end}`;
    })
    .join(',');

export function parseRowSelection(expression: string): RowSelectionParseResult {
  const input = expression.trim();
  if (!input) return fail('请输入行号，例如 1,9,11 或 20-25');
  if (input.length > MAX_ROW_SELECTION_INPUT) {
    return fail(`行号输入过长，请控制在 ${MAX_ROW_SELECTION_INPUT} 个字符以内`);
  }

  const prefix = /^前\s*(\d+)\s*行$/u.exec(input);
  if (prefix) {
    if (tooLargeNumber(prefix[1])) return fail(`行号过大，最多 ${MAX_ROW_NUMBER}`);
    const count = parsePositive(prefix[1]);
    if (!count) return fail('行号必须从 1 开始且不超过 1000000');
    const intervals = [{ start: 1, end: count }];
    return { ok: true, input, intervals, normalized: formatIntervals(intervals) };
  }

  const before = /^第\s*(\d+)\s*行\s*之前$/u.exec(input);
  if (before) {
    if (tooLargeNumber(before[1])) return fail(`行号过大，最多 ${MAX_ROW_NUMBER}`);
    const end = parsePositive(before[1]);
    if (!end) return fail('行号必须从 1 开始且不超过 1000000');
    if (end <= 1) return fail('第 1 行之前没有可点检的行');
    const intervals = [{ start: 1, end: end - 1 }];
    return { ok: true, input, intervals, normalized: formatIntervals(intervals) };
  }

  const tokens = input.split(/[,，、]/u);
  if (tokens.length > MAX_ROW_SELECTION_TOKENS) {
    return fail(`行号段过多，请控制在 ${MAX_ROW_SELECTION_TOKENS} 段以内`);
  }
  const intervals: RowSelectionInterval[] = [];
  for (const rawToken of tokens) {
    const token = rawToken.trim();
    if (!token) return fail('行号中存在空白段，请检查逗号或顿号');
    if (/^-\d+/u.test(token)) return fail('行号不能为负数');
    if (token === '-') return fail('请填写完整的行号范围');

    const single = /^(\d+)$/u.exec(token);
    if (single) {
      if (tooLargeNumber(single[1])) return fail(`行号过大，最多 ${MAX_ROW_NUMBER}`);
      const value = parsePositive(single[1]);
      if (!value) return fail('行号从 1 开始，不能为 0 或负数');
      intervals.push({ start: value, end: value });
      continue;
    }

    const dashRange = /^(\d+)\s*-\s*(\d*)$/u.exec(token);
    const toRange = /^(\d+)\s*至\s*(\d+)$/u.exec(token);
    const range = dashRange ?? toRange;
    if (!range) return fail(`无法识别行号段「${token}」，请使用 2-7、1,9,11 或 50-`);
    if (tooLargeNumber(range[1])) return fail(`行号过大，最多 ${MAX_ROW_NUMBER}`);
    const start = parsePositive(range[1]);
    if (!start) return fail('行号从 1 开始，不能为 0 或负数');
    const endRaw = range[2];
    if (dashRange && endRaw === '') {
      intervals.push({ start, end: null });
      continue;
    }
    if (tooLargeNumber(endRaw)) return fail(`行号过大，最多 ${MAX_ROW_NUMBER}`);
    const end = parsePositive(endRaw);
    if (!end) return fail('行号从 1 开始，不能为 0 或负数');
    if (end < start) return fail(`行号范围倒序：${start}-${end}，起始行不能大于结束行`);
    intervals.push({ start, end });
  }
  const merged = normalizeIntervals(intervals);
  return { ok: true, input, intervals: merged, normalized: formatIntervals(merged) };
}

export function resolveRowNumbers(
  parsed: Extract<RowSelectionParseResult, { ok: true }>,
  totalRows: number,
): RowSelectionResolveResult {
  if (!Number.isSafeInteger(totalRows) || totalRows < 0) return fail('源表行数无效，请重新读取');
  if (totalRows === 0) return fail('源表没有可点检的行');
  const rowNumbers: number[] = [];
  for (const interval of parsed.intervals) {
    if (interval.start > totalRows) {
      return fail(`第 ${interval.start} 行超出源表总行数 ${totalRows}`);
    }
    const end = interval.end === null ? totalRows : interval.end;
    if (end > totalRows) {
      return fail(`行号范围 ${interval.start}-${end} 超出源表总行数 ${totalRows}`);
    }
    for (let row = interval.start; row <= end; row += 1) {
      if (rowNumbers.length >= MAX_SELECTED_ROWS) {
        return fail(`选中行数超过 ${MAX_SELECTED_ROWS} 行，请缩小行号范围`);
      }
      rowNumbers.push(row);
    }
  }
  return { ok: true, rowNumbers, normalized: formatIntervals(parsed.intervals) };
}

export function normalizeRowSelection(value: RowSelection | null | undefined): RowSelection | undefined {
  if (!value || value.mode === 'all') return value?.mode === 'all' ? { mode: 'all' } : undefined;
  if (value.mode !== 'rows') return undefined;
  const parsed = parseRowSelection(value.expression ?? '');
  if (!parsed.ok) return { mode: 'rows', expression: (value.expression ?? '').trim() };
  return {
    mode: 'rows',
    expression: parsed.input,
  };
}

export function isScopedScanRequest(payload: {
  department?: string;
  fromDate?: string;
  toDate?: string;
  rowSelection?: RowSelection | null;
}): boolean {
  return Boolean(
    payload.department?.trim() ||
      payload.fromDate?.trim() ||
      payload.toDate?.trim() ||
      payload.rowSelection?.mode === 'rows',
  );
}

export function rowSelectionDisplay(selection?: Pick<RowSelection, 'mode' | 'expression'> | RowRangeSummary | null): string {
  if (!selection || selection.mode === 'all') return '全部行';
  const expression = 'expression' in selection ? selection.expression?.trim() : '';
  const normalized = 'normalized' in selection ? selection.normalized : undefined;
  if (expression && normalized && normalized !== expression) return `指定行：${expression}（${normalized}）`;
  return `指定行：${expression || normalized || '未填写'}`;
}

export function extractRowRangeSummary(snapshotText: string | null | undefined): RowRangeSummary | undefined {
  if (!snapshotText) return undefined;
  try {
    const parsed: unknown = JSON.parse(snapshotText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    const candidate = (parsed as Record<string, unknown>).rowSelection;
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return undefined;
    const data = candidate as Record<string, unknown>;
    const mode = data.mode === 'rows' ? 'rows' : data.mode === 'all' ? 'all' : null;
    if (!mode) return undefined;
    return {
      mode,
      expression: typeof data.expression === 'string' ? data.expression : undefined,
      normalized: typeof data.normalized === 'string' ? data.normalized : undefined,
      tableKey: typeof data.tableKey === 'string' ? data.tableKey : undefined,
      tableName: typeof data.tableName === 'string' ? data.tableName : undefined,
      viewId: typeof data.viewId === 'string' ? data.viewId : data.viewId === null ? null : undefined,
      totalRows: typeof data.totalRows === 'number' ? data.totalRows : undefined,
      selectedRows: typeof data.selectedRows === 'number' ? data.selectedRows : undefined,
      validRows: typeof data.validRows === 'number' ? data.validRows : undefined,
      includedRows: typeof data.includedRows === 'number' ? data.includedRows : undefined,
      excludedBlank: typeof data.excludedBlank === 'number' ? data.excludedBlank : undefined,
      excludedFilter: typeof data.excludedFilter === 'number' ? data.excludedFilter : undefined,
    };
  } catch {
    return undefined;
  }
}

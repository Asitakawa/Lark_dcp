import type { RowRangeSummary } from './row-selection';
import { PERIOD_LABELS, validMinute, type PeriodQuery } from './application-period';
import {
  ISSUE_STATUS_LABELS,
  RULE_LEVEL_LABELS,
  type IssueQuery,
  type IssueStatus,
  type RuleLevel,
} from './api.interface';

export interface Batch {
  id: string;
  startedAt: string;
  triggerType: string;
  ruleVersion: string;
  ruleEngine?: 'v2' | 'legacy';
  rowSelection?: RowRangeSummary;
}
export interface Finding {
  ruleCode: string;
  outcome?: import('./v2-trial').V2Outcome;
  ruleName?: string;
  fieldName?: string;
  level?: RuleLevel;
  status?: IssueStatus;
  originValue?: string | null;
  expectedValue?: string | null;
  message?: string;
}
export interface Snapshot {
  legacy?: boolean;
  hits: Finding[];
  undetermined?: Finding[];
  rowSelection?: RowRangeSummary & { rowNumber?: number | null };
  ruleEngine?: 'v2' | 'legacy';
  ruleVersion?: string | null;
  appliedAt?: string | null;
  applyTimeField?: string | null;
  createdAt?: string | null;
  secondaryCategory?: string | null;
  productCode?: string | null;
  barcode?: string | null;
  productCodeMapped?: boolean;
}
export interface ReportRow extends Snapshot {
  timeNote?: string;
  sourceTableId: string;
  sourceTableName: string;
  recordId: string;
  productName: string | null;
  internalCode: string | null;
  ipRaw: string | null;
  categoryRaw?: string | null;
  projectCode?: string | null;
  department: string | null;
  applicant: string | null;
  contactPerson: string | null;
  baseRecordUrl: string | null;
  legacy: boolean;
  applyDate: string | null;
  issueCount: number;
  undeterminedItems: number;
  /** 筛选会改变展示数量，保留原记录缺少明细的标记。 */
  incompleteHits?: boolean;
}
export function readSnapshot(value: string | null, codes: string | null): Snapshot {
  if (value) {
    try {
      const data = JSON.parse(value) as Snapshot;
      if (Array.isArray(data?.hits) && data.hits.every(hit=>typeof hit?.ruleCode === 'string')) {
        // 早期无法判定项曾带有 pending_fix 字样。它们从未形成台账待办，读取时不沿用该状态。
        if (data.undetermined !== undefined) {
          data.undetermined = Array.isArray(data.undetermined)
            ? data.undetermined.filter(item => typeof item?.ruleCode === 'string')
              .map(item => ({ ...item, status: undefined }))
            : [];
        }
        return data;
      }
    } catch {
      // 旧版快照损坏时只展示历史规则编号，不推断问题状态和原值。
    }
  }
  return {
    legacy: true,
    undetermined: [],
    hits: (codes || '')
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean)
      .map((ruleCode) => ({ ruleCode })),
  };
}
export interface ReportFilters extends IssueQuery {
  undetermined?: 'contains' | 'only';
}

/** 旧混合索引可能同时包含无法判定的规则，不能凭规则编号还原命中。 */
export function reportHits(row: ReportRow): Finding[] {
  if (!row.issueCount || (row.legacy && row.undeterminedItems > 0)) return [];
  return row.hits.filter(hit =>
    hit.ruleCode.trim() &&
    (!hit.outcome || hit.outcome === 'block' || hit.outcome === 'remind' || hit.outcome === 'suspect'),
  );
}

export function reportSelection(rows: ReportRow[], q: ReportFilters, batchEngine?: Batch['ruleEngine']) {
  const term = q.keyword?.trim().toLowerCase();
  const byHit = Boolean(q.ruleCode || q.status || q.level);
  const selected: ReportRow[] = [];
  let issueCount = 0, undeterminedItems = 0;
  let incompleteHits = false, incompleteUndetermined = false;
  for (const row of rows) {
    if (q.sourceTableId && row.sourceTableId !== q.sourceTableId) continue;
    if (q.department && (row.department || '未分配') !== q.department) continue;
    if (q.ruleEngine && q.ruleEngine !== 'all' && (row.ruleEngine ?? batchEngine) !== q.ruleEngine) continue;
    if (
      term &&
      ![row.productCode, row.barcode, row.productName, row.internalCode, row.ipRaw, row.applicant].some((v) =>
        v?.toLowerCase().includes(term),
      )
    )
      continue;
    const unknown = row.undeterminedItems ?? row.undetermined?.length ?? 0;
    if (q.undetermined && (!unknown || (q.undetermined === 'only' && row.issueCount > 0))) continue;

    const saved = reportHits(row);
    // 缺失的明细不能用来判断是否符合筛选，也不能因筛选而清除缺失告警。
    const missing = Boolean(row.incompleteHits || saved.length !== row.issueCount);
    incompleteHits ||= missing;
    const hits = byHit ? saved.filter(h =>
      (!q.ruleCode || h.ruleCode === q.ruleCode) &&
      (!q.level || h.level === q.level) &&
      (!q.status || h.status === q.status),
    ) : saved;
    if (byHit && !hits.length) continue;
    const result = {
      ...row,
      hits,
      issueCount: byHit ? hits.length : row.issueCount,
      undetermined: byHit ? [] : row.undetermined,
      undeterminedItems: byHit ? 0 : unknown,
      ...(missing && { incompleteHits: true }),
    };
    selected.push(result);
    issueCount += result.issueCount;
    undeterminedItems += result.undeterminedItems;
    incompleteUndetermined ||= result.undeterminedItems !== (result.undetermined?.length ?? 0);
  }
  return {
    rows: selected, issueCount, undeterminedItems, incompleteHits, incompleteUndetermined,
    canExportDetails: issueCount > 0 && !incompleteHits,
  };
}

export function filterReport(rows: ReportRow[], q: ReportFilters) {
  return reportSelection(rows, q).rows;
}
export function beijing(value?: string | null) {
  if (!value) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? new Date(time + 28800000).toISOString().slice(0, 19).replace('T', ' ') : '';
}

// 只展示该批次实际保存的时间。日期级数据不补时分秒，旧批次不推断来源。
export function applicationTimeText(row: Pick<ReportRow, 'appliedAt' | 'applyDate'>): string {
  return beijing(row.appliedAt) || row.applyDate || '';
}

export function applicationTimeSource(row: Pick<Snapshot, 'applyTimeField'>): string {
  if (row.applyTimeField === undefined) return '历史批次未记录来源';
  return row.applyTimeField ? `取自「${row.applyTimeField}」` : '未映射申请时间';
}

export function csvLine(values: unknown[]) {
  return values
    .map((v) => {
      const s = String(v ?? '');
      const safe = /^\s*[=+@-]|^[\t\r\n]/.test(s) ? "'" + s : s;
      return '"' + safe.replace(/"/g, '""') + '"';
    })
    .join(',');
}
export function fragment(
  hit: Pick<Finding, 'fieldName' | 'originValue'>,
  row: Pick<ReportRow, 'internalCode' | 'ipRaw' | 'productName' | 'categoryRaw' | 'secondaryCategory' | 'projectCode' | 'createdAt'>,
) {
  const full =
    hit.fieldName === '内部产品编码'
      ? row.internalCode
      : hit.fieldName === '商品名称'
        ? row.productName
        : hit.fieldName === '一级分类'
          ? row.categoryRaw
          : hit.fieldName === '二级分类'
            ? row.secondaryCategory
            : hit.fieldName === '项目编码'
              ? row.projectCode
              : hit.fieldName === '创建时间'
                ? row.createdAt
                : row.ipRaw;
  return hit.originValue && hit.originValue !== '(空)' && hit.originValue !== full ? hit.originValue : '';
}
/** 分界值已经是北京时间，导出时不按浏览器的时区二次换算。 */
export function periodCsvColumns(selection?: PeriodQuery): { headers: string[]; values: string[] } {
  if (!selection || !validMinute(selection.cutoff)) return { headers: [], values: [] };
  return {
    headers: ['筛选范围', '分界时间（北京）', '分界来源'],
    values: [
      PERIOD_LABELS[selection.period ?? 'all'],
      selection.cutoff.replace('T', ' '),
      selection.cutoffSource === 'temporary' ? '临时分界' : '培训时间',
    ],
  };
}

export function reportCsv(batch: Batch, rows: ReportRow[], detail: boolean, selection?: PeriodQuery) {
  const period = periodCsvColumns(selection);
  const lines = [
    csvLine([
      '点检批次',
      '点检时间（北京）',
      '规则版本',
      '建档申请时间（北京）',
      '商品代码',
      '条码',
      '商品名称',
      '内部产品编码',
      'IP名称',
      '部门',
      '建档申请人',
      '对接人',
      '问题数量',
      '规则编号',
      '命中规则',
      '字段',
      '级别',
      '点检时状态',
      '问题描述',
      '异常片段',
      '标准要求',
      '来源数据表',
      '数据表ID',
      '记录ID',
      '原始记录链接',
      '备注',
      ...(detail ? [] : ['无法判定数', '无法判定规则编号', '无法判定原因']),
      ...period.headers,
    ]),
  ];
  for (const row of rows) {
    const saved = reportHits(row);
    const groups = detail ? saved.map((h) => [h]) : [saved];
    const unknown = row.undetermined ?? [];
    const unknownCount = row.undeterminedItems ?? unknown.length;
    const notes = [
      row.legacy && '历史快照，日期为原映射值，未保存字段不可还原',
      row.timeNote,
      row.productCodeMapped === false && '商品代码未映射',
      (row.incompleteHits || saved.length !== row.issueCount) && '命中明细不完整',
      !detail && unknownCount !== unknown.length && '无法判定明细不完整',
      period.headers.length > 0 && '按所选时间回看，未修改历史报告',
    ].filter(Boolean).join('，');
    for (const hits of groups) {
      const join = (get: (hit: Finding) => string | null | undefined) =>
        hits.map((h) => get(h) || '—').join(' ｜ ');
      lines.push(
        csvLine([
          batch.id,
          beijing(batch.startedAt),
          batch.ruleVersion,
          applicationTimeText(row),
          row.productCode,
          row.barcode,
          row.productName,
          row.internalCode,
          row.ipRaw,
          row.department,
          row.applicant,
          row.contactPerson,
          detail ? 1 : row.issueCount,
          join((h) => h.ruleCode),
          join((h) => h.ruleName),
          join((h) => h.fieldName),
          join((h) => h.level && RULE_LEVEL_LABELS[h.level]),
          join((h) => h.status && ISSUE_STATUS_LABELS[h.status]),
          join((h) => h.message),
          join((h) => fragment(h, row)),
          join((h) => h.expectedValue),
          row.sourceTableName,
          row.sourceTableId,
          row.recordId.replace(/^[pt]:/, ''),
          row.baseRecordUrl,
          notes,
          ...(detail ? [] : [
            unknownCount,
            unknown.map(h => h.ruleCode).join(' ｜ '),
            unknown.map(h => h.message || '未记录原因').join(' ｜ ') || (unknownCount ? '未记录原因' : ''),
          ]),
          ...period.values,
        ]),
      );
    }
  }
  return lines.join('\r\n');
}

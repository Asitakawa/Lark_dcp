import type {
  V2FieldMissingCounts,
  V2PrefixComparison,
  V2RecordInput,
  V2RecordResult,
  V2Summary,
  V2TrialScope,
  V2Verdict,
} from '../../../shared/v2-trial';
import { V2_VERDICTS } from '../../../shared/v2-trial';
import { evaluateV2Records, type V2Dictionary, type V2EvalOptions } from './v2-rules';

export const V2_DETAIL_LIMIT = 30;
export const V2_SAMPLE_LIMIT_PER_VERDICT = 3;
export const V2_PREFIX_ROWS = 30;

const FIELD_KEYS: Array<keyof V2FieldMissingCounts> = [
  'productName',
  'ipName',
  'category1',
  'category2',
  'internalCode',
  'projectCode',
  'createdAt',
];

const emptyFieldMissingCounts = (): V2FieldMissingCounts => ({
  productName: 0,
  ipName: 0,
  category1: 0,
  category2: 0,
  internalCode: 0,
  projectCode: 0,
  createdAt: 0,
});

const isBlankValue = (value: string | null | undefined): boolean =>
  value === null || value === undefined || value.trim().length === 0;

export const countV2FieldMissing = (rows: V2RecordInput[]): V2FieldMissingCounts => {
  const counts = emptyFieldMissingCounts();
  rows.forEach((row) => {
    FIELD_KEYS.forEach((key) => {
      if (isBlankValue(row[key])) counts[key] += 1;
    });
  });
  return counts;
};

export interface V2TrialReportConfig {
  scope: V2TrialScope;
  sourceRows: number;
  filteredBlankRows: number;
  totalRows: number;
  detailLimit?: number;
  sampleLimitPerVerdict?: number;
}

export interface V2TrialReport {
  summary: V2Summary;
  prefix30: V2PrefixComparison;
  fieldMissingCounts: V2FieldMissingCounts;
  evaluatedRows: number;
  truncated: boolean;
  detailLimit: number;
  returnedRecords: number;
  sampleLimitPerVerdict: number;
  records: V2RecordResult[];
  samplesByVerdict: Record<V2Verdict, V2RecordResult[]>;
}

const emptySamples = (): Record<V2Verdict, V2RecordResult[]> => ({
  pass: [],
  violation: [],
  remind: [],
  suspect: [],
  undetermined: [],
});

export const buildV2TrialReport = (
  rows: V2RecordInput[],
  dict: V2Dictionary,
  options: V2EvalOptions,
  config: V2TrialReportConfig,
): V2TrialReport => {
  const detailLimit = Math.max(0, Math.floor(config.detailLimit ?? V2_DETAIL_LIMIT));
  const sampleLimitPerVerdict = Math.max(
    0,
    Math.floor(config.sampleLimitPerVerdict ?? V2_SAMPLE_LIMIT_PER_VERDICT),
  );
  const { records, summary } = evaluateV2Records(rows, dict, options);
  const prefixRows = rows.slice(0, V2_PREFIX_ROWS);
  const prefix = evaluateV2Records(prefixRows, dict, options);
  const samplesByVerdict = emptySamples();
  V2_VERDICTS.forEach((verdict) => {
    samplesByVerdict[verdict] = records
      .filter((record) => record.verdict === verdict)
      .slice(0, sampleLimitPerVerdict);
  });
  const limitedRecords = detailLimit === 0 ? [] : records.slice(0, detailLimit);
  return {
    summary,
    prefix30: {
      rows: prefixRows.length,
      summary: prefix.summary,
      fieldMissingCounts: countV2FieldMissing(prefixRows),
    },
    fieldMissingCounts: countV2FieldMissing(rows),
    evaluatedRows: rows.length,
    truncated: config.scope === 'prefix' && config.totalRows > rows.length,
    detailLimit,
    returnedRecords: limitedRecords.length,
    sampleLimitPerVerdict,
    records: limitedRecords,
    samplesByVerdict,
  };
};

export const V2_OUTCOMES = ['pass', 'block', 'remind', 'suspect', 'undetermined', 'not_applicable'] as const;
export type V2Outcome = (typeof V2_OUTCOMES)[number];

export const V2_OUTCOME_LABELS: Record<V2Outcome, string> = {
  pass: '通过',
  block: '违规',
  remind: '提醒',
  suspect: '疑似',
  undetermined: '无法判定',
  not_applicable: '不适用',
};

export const V2_VERDICTS = ['violation', 'remind', 'suspect', 'undetermined', 'pass'] as const;
export type V2Verdict = (typeof V2_VERDICTS)[number];

export const V2_VERDICT_LABELS: Record<V2Verdict, string> = {
  violation: '违规',
  remind: '提醒',
  suspect: '疑似',
  undetermined: '无法判定',
  pass: '通过',
};

export interface V2RecordInput {
  recordId?: string | null;
  productName: string | null;
  ipName: string | null;
  category1: string | null;
  category2: string | null;
  internalCode: string | null;
  projectCode: string | null;
  createdAt: string | null;
  missingFields?: string[];
}

export interface V2IpEntry {
  name: string;
  aliases: string[];
  categories: string[];
  source: string | null;
  advice: string | null;
  note: string | null;
}

export interface V2CenterEntry {
  internalCode: string | null;
  projectCode: string | null;
  productName: string | null;
  ipName: string | null;
}

export interface V2DictionaryInfo {
  label: 'real' | 'demo';
  labelText: string;
  ipCount: number;
  centerCount: number;
  syncedAt: string | null;
  source: string;
  hash?: string;
}

export const V2_NOTIFY_POLICIES = ['notify', 'record_only'] as const;
export type V2NotifyPolicy = (typeof V2_NOTIFY_POLICIES)[number];

// 仅包含直接检查商品名称的规则。IP-05、CL-09 仅以品名辅助判断 IP 名称。
export const V2_PRODUCT_NAME_RULE_CODES: readonly string[] = [
  'IP-06', 'CD-05', 'CL-04', 'CL-05', 'CL-06', 'CL-07',
];
export const isV2ProductNameRule = (code: string): boolean => V2_PRODUCT_NAME_RULE_CODES.includes(code);

export const V2_DEFAULT_KEYWORDS: Record<string, string[]> = {
  'CL-04': ['备品', '样品', '宣推样', '留样', '测试样'],
  'CL-05': ['赠品', '福袋', '随赠', '买赠', '活动卡', '满赠'],
  'CL-06': ['物料', '展示架', '展示盒', '展示台', '展陈', '橱窗', '货柜', '边墙', '柜贴', '中岛', '流水台', '卡纸', '立牌', '海报', '地贴'],
  'CL-07': ['包装袋', '纸箱', '胶带', '气泡膜', '珍珠棉', '缠绕膜', '托盒'],
};

export const RULE_TERM_LIMIT = 50;
export const RULE_TERM_LENGTH = 80;
export const isKeywordRule = (code: string) => Object.prototype.hasOwnProperty.call(V2_DEFAULT_KEYWORDS, code);
export interface V2RuleTuning {
  keywordsAdd?: string[];
  keywordsRemove?: string[];
  excludedTerms?: string[];
}

export function effectiveKeywords(code: string, tuning?: V2RuleTuning): string[] {
  const removed = new Set(tuning?.keywordsRemove ?? []);
  return [...new Set([...(V2_DEFAULT_KEYWORDS[code] ?? []), ...(tuning?.keywordsAdd ?? [])])]
    .filter(word => !removed.has(word));
}

export function termListError(words: unknown): string {
  if (!Array.isArray(words) || words.length > RULE_TERM_LIMIT) return `最多可配置 ${RULE_TERM_LIMIT} 个词`;
  if (words.some(w => typeof w !== 'string' || !w.trim() || w.trim().length > RULE_TERM_LENGTH || /[\p{Cc}]/u.test(w))) {
    return `每个词需为 1 至 ${RULE_TERM_LENGTH} 字的单行文字`;
  }
  return '';
}

// 每批编译一次，词项按字面匹配。相同起点优先长词，避免再次删除拼接出来的新词。
export const nameFilter = (terms: string[]) => {
  if (!terms.length) return (value: string) => value;
  const literals = [...terms].sort((a, b) => b.length - a.length)
    .map(word => word.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'));
  const pattern = new RegExp(literals.join('|'), 'gu');
  return (value: string) => value.replace(pattern, '');
};

export const validName = (original: string, compared: string) =>
  !!compared.trim() && (compared === original || /[\p{L}\p{N}]/u.test(compared));

export interface V2RuleSetting extends V2RuleTuning {
  code: string;
  name: string;
  fieldName: string;
  level: 'block' | 'remind';
  clause: string;
  explanation: string;
  /** 本批实际执行状态，已经过规则组开关过滤。 */
  enabled: boolean;
  configuredEnabled: boolean;
  pausedByGroup: boolean;
  notifyPolicy: V2NotifyPolicy;
  defaultEnabled: boolean;
  defaultNotifyPolicy: V2NotifyPolicy;
}

// 暂停的商品名称检查不通过手动规则绕过。只对已映射的文本字段开放。
export const V2_CUSTOM_FIELDS = [
  'internalCode', 'ipName', 'projectCode', 'category1', 'category2',
] as const;
export type V2CustomField = (typeof V2_CUSTOM_FIELDS)[number];
export const V2_CUSTOM_OPERATORS = [
  'required', 'equals', 'contains', 'not_contains', 'starts_with', 'ends_with', 'allowed_values', 'format',
] as const;
export type V2CustomOperator = (typeof V2_CUSTOM_OPERATORS)[number];
export const V2_CUSTOM_OUTCOMES = ['block', 'remind', 'suspect'] as const;
export type V2CustomOutcome = (typeof V2_CUSTOM_OUTCOMES)[number];

export interface V2Condition {
  field: V2CustomField;
  operator: 'equals' | 'contains' | 'empty' | 'filled';
  value: string;
}

export interface V2CustomRule extends V2CustomRuleRequest {
  code: string;
  enabled: boolean;
  notifyPolicy: V2NotifyPolicy;
}

export interface V2RuleConfigPayload {
  ruleVersion: string;
  standardRevision: string;
  productNamePaused: boolean;
  rules: V2RuleSetting[];
  customRules: V2CustomRule[];
}

/** 开关和通知只通过独立的 updateRule 接口修改，保存判据时不得覆盖。 */
export interface V2CustomRuleRequest {
  name: string;
  field: V2CustomField;
  operator: V2CustomOperator;
  values: string[];
  onFail: V2CustomOutcome;
  description: string;
  conditions: V2Condition[];
  match: 'all' | 'any';
}

export interface V2CustomSave {
  code?: string;
  ruleVersion: string;
  rule: V2CustomRuleRequest;
}

export interface V2RuleConfigUpdate extends V2RuleTuning {
  enabled?: boolean;
  notifyPolicy?: V2NotifyPolicy;
  ruleVersion?: string;
}

export interface V2ProductNameUpdate {
  productNamePaused: boolean;
  ruleVersion: string;
}

export interface V2EngineConfig extends V2RuleConfigPayload {
  engine: 'v2' | 'legacy';
  ruleVersionLabel: string;
  dictionary: V2DictionaryInfo;
}

export interface V2EngineUpdate {
  engine: 'v2' | 'legacy';
  ruleVersion?: string;
}

export interface V2RuleResult {
  code: string;
  /** 展示检查要求，避免把格式、禁用词等要求当作推荐候选值。 */
  expectedValue?: string;
  name: string;
  level: 'block' | 'remind';
  outcome: V2Outcome;
  message: string;
  basis: string;
  missingFields: string[];
  similarity: number | null;
  distance: number | null;
  candidates: string[];
  missing: string[];
  extra: string[];
  explanation: string;
  originalOutcome?: V2Outcome | null;
  enhancement?: string | null;
}

export interface V2RecordResult {
  index: number;
  recordId: string | null;
  input: V2RecordInput;
  verdict: V2Verdict;
  counts: Record<V2Outcome, number>;
  results: V2RuleResult[];
}

export interface V2RuleStat {
  code: string;
  name: string;
  level: 'block' | 'remind';
  pass: number;
  block: number;
  remind: number;
  suspect: number;
  undetermined: number;
  notApplicable: number;
}

export interface V2Summary {
  total: number;
  pass: number;
  violation: number;
  remind: number;
  suspect: number;
  undetermined: number;
  rules: V2RuleStat[];
}

export const V2_TRIAL_SCOPES = ['prefix', 'full'] as const;
export type V2TrialScope = (typeof V2_TRIAL_SCOPES)[number];

export interface V2FieldMissingCounts {
  productName: number;
  ipName: number;
  category1: number;
  category2: number;
  internalCode: number;
  projectCode: number;
  createdAt: number;
}

export interface V2PrefixComparison {
  rows: number;
  summary: V2Summary;
  fieldMissingCounts: V2FieldMissingCounts;
}

export interface V2TrialRequest {
  mode: 'real' | 'demo';
  tableKey?: string;
  rows?: V2RecordInput[];
  scope?: V2TrialScope;
  limit?: number;
  includeDetails?: boolean;
}

export interface V2TrialResponse {
  mode: 'real' | 'demo';
  scope: V2TrialScope;
  ruleEngine: 'v2';
  ruleVersion: string;
  standardRevision: string;
  dictionary: V2DictionaryInfo;
  generatedAt: string;
  tableName: string | null;
  tableKey: string | null;
  sourceRows: number;
  filteredBlankRows: number;
  totalRows: number;
  evaluatedRows: number;
  truncated: boolean;
  detailLimit: number;
  returnedRecords: number;
  sampleLimitPerVerdict: number;
  missingFields: string[];
  fieldMissingCounts: V2FieldMissingCounts;
  prefix30: V2PrefixComparison;
  summary: V2Summary;
  records: V2RecordResult[];
  samplesByVerdict: Record<V2Verdict, V2RecordResult[]>;
}

export interface V2SourceOption {
  key: string;
  name: string;
  tableId: string;
  fields: Record<string, string | null>;
  missingFields: string[];
  error: string | null;
}

export interface V2RealSummaryResponse {
  scanId: string;
  ruleVersion: string;
  ruleEngine: 'v2';
  dictHash: string | null;
  tableKey: string | null;
  tableName: string | null;
  rowsChecked: number;
  pass: number;
  violation: number;
  remind: number;
  suspect: number;
  undetermined: number;
}

export interface V2MetaResponse extends V2EngineConfig {
  realDictionaryReady: boolean;
  sourceTables: V2SourceOption[];
  demoRecords: V2RecordInput[];
  demoDictionary: { ip: V2IpEntry[]; center: V2CenterEntry[] };
  demoDictionaryInfo: V2DictionaryInfo;
  fieldLabels: Record<string, string>;
  ruleCatalog: Array<{ code: string; name: string; level: 'block' | 'remind'; explanation: string }>;
  today: string;
}

import type { JudgeClass, NotifyPolicy, RuleLevel, ScanTriggerRequest } from './api.interface';

export type InspectionScope = ScanTriggerRequest & { tableKeys: string[] };
export interface TrialSource {
  key: string;
  name: string;
  tableId: string;
  viewId: string | null;
  read: number;
  valid: number;
  checked: number;
  unassigned: number;
  undated: number;
  selectedRows?: number;
  excludedBlank?: number;
  excludedFilter?: number;
}
export interface TrialRule {
  code: string;
  name: string;
  checked: number;
  skipped: number;
  hits: number;
  notifyPolicy: NotifyPolicy;
}
export interface TrialSample {
  tableId: string;
  recordId: string;
  productName: string | null;
  department: string | null;
  applyDate: string | null;
  fieldName: string;
  ruleCode: string;
  ruleName: string;
  level: RuleLevel;
  judgeClass: JudgeClass;
  originValue: string | null;
  expectedValue: string | null;
  message: string;
}
export interface SilentTrial {
  scope: InspectionScope;
  sources: TrialSource[];
  rules: TrialRule[];
  ruleVersion: string;
  dictVersion: string;
  evaluatedAt: string;
  checked: number;
  passed: number;
  blocked: number;
  reminded: number;
  suspects: number;
  definiteItems: number;
  suspectItems: number;
  samples: TrialSample[];
  warnings: string[];
}

export type DictionaryKey = 'ip' | 'region' | 'code';
export type DictionaryCounts = Record<DictionaryKey, number>;
export interface DictionaryPreview {
  currentHash: string;
  candidateHash: string;
  current: DictionaryCounts;
  candidate: DictionaryCounts;
  skipped: DictionaryCounts;
  diff: Record<DictionaryKey, { added: number; removed: number; changed: number }>;
  changed: boolean;
}
export type DictionaryApproval = Pick<DictionaryPreview, 'candidateHash' | 'currentHash'>;
export type DictionaryAdoption = DictionaryCounts & { syncedAt: string; hash: string };

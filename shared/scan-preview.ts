import type { JudgeClass, NotifyPolicy, RuleEngine, RuleLevel, Verdict } from './api.interface';
import type { InspectionScope, TrialSource } from './inspection-trial';
import type { ResolvedRowSelection, RowSelectionProof } from './row-selection';
import type { V2FieldMissingCounts, V2Outcome } from './v2-trial';

export type PreviewMode = 'prefix' | 'full' | 'selected';

export interface ScanPreviewRequest extends InspectionScope {
  previewMode: PreviewMode;
  limit?: number;
}

export interface PreviewFinding {
  ruleCode: string;
  ruleName: string;
  fieldName: string;
  level: RuleLevel;
  judgeClass: JudgeClass;
  outcome: V2Outcome | 'hit';
  originValue: string | null;
  expectedValue: string | null;
  message: string;
  basis?: string;
  candidates?: string[];
  missing?: string[];
  extra?: string[];
  enhancement?: string | null;
}

export interface PreviewRecord {
  recordId: string;
  sourceRowNumber?: number | null;
  sourceTableId: string;
  sourceTableName: string;
  productName: string | null;
  ipName: string | null;
  category1: string | null;
  category2: string | null;
  internalCode: string | null;
  projectCode: string | null;
  createdAt: string | null;
  applyDate: string | null;
  appliedAt?: string | null;
  applyTimeField?: string | null;
  department: string | null;
  applicant: string | null;
  verdict: Verdict;
  findings: PreviewFinding[];
  ruleOutcomes: Record<string, string>;
}

export interface PreviewRuleStat {
  code: string;
  name: string;
  fieldName: string;
  level: RuleLevel;
  enabled: boolean;
  notifyPolicy: NotifyPolicy;
  checked: number;
  hits: number;
  skipped: number;
  block: number;
  remind: number;
  suspect: number;
  undetermined: number;
}

export interface InspectionPreview {
  engine: RuleEngine;
  previewMode: PreviewMode;
  scope: InspectionScope;
  sources: TrialSource[];
  rowSelection?: ResolvedRowSelection;
  selectionProof?: RowSelectionProof;
  ruleVersion: string;
  dictVersion: string;
  dictHash: string | null;
  standardRevision: string | null;
  evaluatedAt: string;
  sourceRows: number;
  filteredBlankRows: number;
  totalRows: number;
  evaluatedRows: number;
  truncated: boolean;
  returnedRecords: number;
  passed: number;
  blocked: number;
  reminded: number;
  suspects: number;
  undetermined: number;
  definiteItems: number;
  suspectItems: number;
  undeterminedItems: number;
  rules: PreviewRuleStat[];
  records: PreviewRecord[];
  ruleSamples: Record<string, PreviewRecord[]>;
  warnings: string[];
  missingFields: string[];
  fieldMissingCounts?: V2FieldMissingCounts;
}

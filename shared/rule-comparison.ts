import type { JudgeClass, RuleLevel } from './api.interface';

export interface ComparisonCounts {
  beforeHits: number;
  afterHits: number;
  beforeSuspect: number;
  afterSuspect: number;
  beforeNotify: number;
  afterNotify: number;
  beforeChecked: number;
  afterChecked: number;
  beforeSkipped: number;
  afterSkipped: number;
  added: number;
  disappeared: number;
  unverified: number;
  changed: number;
  executionChanged: number;
  differences: number;
}

export interface ComparisonEvidence {
  state: 'absent' | 'disabled' | 'skipped' | 'checked';
  notifyPolicy: 'notify' | 'record_only' | null;
  hits: Array<{
    fieldName: string;
    originValue: string | null;
    expectedValue: string | null;
    message: string;
    level: RuleLevel;
    judgeClass: JudgeClass;
    notify: boolean;
  }>;
}

export interface RuleComparison {
  rows: number;
  changedRows: number;
  totals: ComparisonCounts;
  rules: Array<ComparisonCounts & {ruleCode:string; ruleName:string}>;
  samples: Array<{
    sourceTableId: string;
    sourceTableName: string;
    recordId: string;
    ruleCode: string;
    kind: 'added' | 'disappeared' | 'unverified' | 'changed' | 'executionChanged';
    before: ComparisonEvidence;
    after: ComparisonEvidence;
  }>;
}

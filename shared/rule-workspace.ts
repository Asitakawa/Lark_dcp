import type { RuleRow, RuleUpdateRequest } from './api.interface';
import type { RuleComparison } from './rule-comparison';

export type RuleDefinition = Pick<RuleRow, 'code' | 'name' | 'fieldName' | 'level' | 'judgeType' |
  'judgeClass' | 'appliesFrom' | 'params' | 'docRef' | 'skipReason' | 'enabled' | 'notifyPolicy' | 'origin'>;

export type RuleBatch = Pick<RuleUpdateRequest, 'enabled' | 'level' | 'notifyPolicy' | 'judgeClass' | 'appliesFrom'> & {
  codes: string[];
};

export interface RuleVersion {
  id: string;
  hash: string;
  executionId: string;
  at: string;
  actor: string;
  note: string;
  changedCodes: string[];
  restoredFrom?: string;
  evidence?: {
    tableName: string;
    rows: number;
    changedRows: number;
    beforeHits: number;
    afterHits: number;
    evaluatedAt: string;
    dictionaryHash: string;
  };
}

export interface RuleWorkspace {
  version: string;
  activeHash: string;
  executionId: string;
  active: RuleRow[];
  draft: null | {
    rules: RuleRow[];
    hash: string;
    actor: string;
    at: string;
    stale: boolean;
    restoredFrom?: string;
    changedCodes: string[];
  };
  history: RuleVersion[];
}

export interface RuleImpact {
  comparison: RuleComparison;
  tableName: string;
  version: string;
  dictionaryHash: string;
  evaluatedAt: string;
  proof: string;
}

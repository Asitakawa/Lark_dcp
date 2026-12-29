import type { IssueAction, IssueStatus } from './api.interface';

/** 当前台账的复核状态，独立于批次保存的点检结论。 */
export interface FindingReview {
  id: string;
  version: string;
  status: IssueStatus;
}

export interface ReviewEntry {
  action: IssueAction;
  actor: string;
  at: string;
  reason?: string;
  scanId: string | null;
  from: IssueStatus;
  to: IssueStatus;
}

export interface ReviewRequest {
  action: IssueAction;
  versions: string[];
  reason?: string;
}

const choices: Record<IssueStatus, IssueAction[]> = {
  pending_confirm: ['confirm','false_positive'],
  pending_fix: ['notify','mark_fixed','false_positive'],
  pending_fill: ['mark_fixed','false_positive'],
  fixed: ['close'],
  closed: ['reopen'],
  false_positive: ['reopen'],
};

export function actionsForStatus(status: IssueStatus, outdated = false): IssueAction[] {
  return outdated ? [] : choices[status] ?? [];
}

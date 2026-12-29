import { cn } from '@client/src/lib/utils';
import {
  ISSUE_STATUS_LABELS,
  VERDICT_LABELS,
  RULE_LEVEL_LABELS,
  type IssueStatus,
  type RuleLevel,
  type Verdict,
} from '@shared/api.interface';

const ISSUE_STATUS_STYLE: Record<IssueStatus, string> = {
  pending_confirm: 'border-status-suspect/35 bg-status-suspect/10 text-status-suspect',
  pending_fix: 'border-status-block/35 bg-status-block/10 text-status-block',
  pending_fill: 'border-status-missing/35 bg-status-missing/10 text-status-missing',
  fixed: 'border-status-pass/35 bg-status-pass/10 text-status-pass',
  closed: 'border-status-closed/35 bg-status-closed/10 text-status-closed',
  false_positive: 'border-border bg-muted text-muted-foreground',
};

const VERDICT_STYLE: Record<Verdict, string> = {
  block: 'border-status-block/35 bg-status-block/10 text-status-block',
  remind: 'border-status-warn/35 bg-status-warn/10 text-status-warn',
  suspect: 'border-status-suspect/35 bg-status-suspect/10 text-status-suspect',
  undetermined: 'border-status-missing/40 bg-status-missing/10 text-status-missing',
  pass: 'border-status-pass/30 bg-status-pass/8 text-status-pass',
};

const LEVEL_STYLE: Record<RuleLevel, string> = {
  block: 'border-status-block/35 bg-status-block/10 text-status-block',
  remind: 'border-status-warn/35 bg-status-warn/10 text-status-warn',
};

const base = 'inline-flex items-center gap-1 rounded-sm border px-1.5 py-px text-[11px] leading-4 whitespace-nowrap';

export const IssueStatusBadge = ({ status, className }: { status: IssueStatus; className?: string }) => (
  <span className={cn(base, ISSUE_STATUS_STYLE[status], className)}>{ISSUE_STATUS_LABELS[status]}</span>
);

export const VerdictTag = ({ verdict, className }: { verdict: Verdict; className?: string }) => (
  <span className={cn(base, VERDICT_STYLE[verdict], className)}>{VERDICT_LABELS[verdict]}</span>
);

export const LevelTag = ({ level, className }: { level: RuleLevel; className?: string }) => (
  <span className={cn(base, LEVEL_STYLE[level], className)}>{RULE_LEVEL_LABELS[level]}</span>
);

export const RuleStamp = ({ code, className }: { code: string; className?: string }) => (
  <span className={cn('stamp', className)}>{code}</span>
);

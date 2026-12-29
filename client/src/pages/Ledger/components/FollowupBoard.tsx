import DepartmentContact from './DepartmentContact';
import { AlertTriangle, ListChecks } from 'lucide-react';

import EmptyBlock from '@client/src/components/biz/EmptyBlock';
import { Button } from '@client/src/components/ui/button';
import { Skeleton } from '@client/src/components/ui/skeleton';
import { getApiErrorMessage } from '@client/src/lib/api-error';
import { cn } from '@client/src/lib/utils';
import { formatCount, formatDateTime } from '@client/src/utils/format';
import {
  FOLLOWUP_COPY,
  type DeptFollowup,
  type FollowupSummary,
} from '@shared/api.interface';

interface FollowupBoardProps {
  summary: FollowupSummary | undefined;
  loading: boolean;
  error: unknown;
  reminding: boolean;
  onRetry: () => void;
  onRemind: (departments?: string[]) => void;
}

const BoardSkeleton = () => (
  <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
    {Array.from({ length: 3 }).map((_, index) => (
      <div key={index} className="space-y-2 rounded-md border border-border bg-card p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1 space-y-1.5">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-3 w-40" />
          </div>
          <Skeleton className="h-7 w-14" />
        </div>
        <div className="grid grid-cols-3 gap-2">
          {Array.from({ length: 3 }).map((__, cellIndex) => (
            <Skeleton key={cellIndex} className="h-10 w-full" />
          ))}
        </div>
      </div>
    ))}
  </div>
);

const Metric = ({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: string;
}) => (
  <div className="rounded-md border border-border/70 bg-muted/40 px-2 py-1.5">
    <p className="text-[11px] leading-4 text-muted-foreground">{label}</p>
    <p className={cn('tnum text-[14px] leading-5 font-semibold text-foreground', tone)}>
      {formatCount(value)}
    </p>
  </div>
);

const DeptCard = ({
  dept,
  reminding,
  onRemind,
}: {
  dept: DeptFollowup;
  reminding: boolean;
  onRemind: () => void;
}) => {
  return (
    <article className="rounded-md border border-border bg-card p-3 transition-colors duration-150 hover:border-primary/45 hover:bg-accent/30">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-[13px] leading-5 font-medium text-foreground">
            {dept.department}
          </p>
          <DepartmentContact dept={dept}/>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={reminding}
          aria-label={`${FOLLOWUP_COPY.remindOne} ${dept.department}`}
          onClick={onRemind}
        >
          {FOLLOWUP_COPY.remindOne}
        </Button>
      </div>

      <div className="mt-2 grid grid-cols-3 gap-2">
        <Metric label={FOLLOWUP_COPY.pendingFix} value={dept.pendingFix} />
        <Metric
          label={FOLLOWUP_COPY.pendingConfirm}
          value={dept.pendingConfirm}
          tone="text-status-suspect"
        />
        <Metric
          label={FOLLOWUP_COPY.overdue}
          value={dept.overdue}
          tone={dept.overdue > 0 ? 'text-status-block' : undefined}
        />
      </div>

      <p className="mt-2 text-[11px] leading-4 text-muted-foreground">
        {FOLLOWUP_COPY.lastRemindPrefix}{' '}
        <span className="tnum">
          {dept.lastRemindAt ? formatDateTime(dept.lastRemindAt) : FOLLOWUP_COPY.neverReminded}
        </span>
      </p>
    </article>
  );
};

const FollowupBoard = ({
  summary,
  loading,
  error,
  reminding,
  onRetry,
  onRemind,
}: FollowupBoardProps) => {
  const departments = summary?.departments ?? [];
  const total = summary?.totals.total ?? 0;
  const overdue = summary?.totals.overdue ?? 0;
  const empty = departments.length === 0;

  return (
    <details className="rounded-lg border border-border bg-card">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-[12px]">
        <span className="font-medium text-foreground">{FOLLOWUP_COPY.boardTitle}</span>
        {loading ? (
          <span className="text-muted-foreground">读取中…</span>
        ) : error ? (
          <span className="text-status-block">加载失败</span>
        ) : (
          <span className="text-muted-foreground">
            共 <b className="tnum text-foreground">{formatCount(total)}</b> 条待整改 · 超期{' '}
            <b className={cn('tnum', overdue > 0 ? 'text-status-block' : 'text-foreground')}>
              {formatCount(overdue)}
            </b>{' '}
            条
          </span>
        )}
        <span className="ml-auto text-primary">展开</span>
      </summary>
      <div className="border-t border-border p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[12px] text-muted-foreground">{FOLLOWUP_COPY.boardDescription}</p>
            {!loading && !error && !empty && (
              <p className="mt-1 text-[11px] text-muted-foreground">
                超期口径 <span className="tnum">{formatCount(summary?.followupDays ?? 0)}</span> 天
              </p>
            )}
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={reminding || loading || empty}
            onClick={() => onRemind()}
          >
            {reminding ? FOLLOWUP_COPY.remindPending : FOLLOWUP_COPY.remindAll}
          </Button>
        </div>
        <div className="mt-3">
          {loading ? (
            <BoardSkeleton />
          ) : error ? (
            <EmptyBlock
              compact
              icon={AlertTriangle}
              title="整改看板加载失败"
              description={getApiErrorMessage(error, '请检查网络后重试。')}
              action={
                <Button type="button" variant="outline" size="sm" onClick={onRetry}>
                  重试
                </Button>
              }
            />
          ) : empty ? (
            <EmptyBlock
              compact
              icon={ListChecks}
              title={FOLLOWUP_COPY.emptyTitle}
              description={FOLLOWUP_COPY.emptyDescription}
            />
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {departments.map((dept) => (
                <DeptCard
                  key={dept.department}
                  dept={dept}
                  reminding={reminding}
                  onRemind={() => onRemind([dept.department])}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </details>
  );
};

export default FollowupBoard;

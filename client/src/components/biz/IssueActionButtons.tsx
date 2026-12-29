import { useState } from 'react';
import { toast } from 'sonner';

import { useRuntime } from '@client/src/components/Runtime';
import { Button } from '@client/src/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@client/src/components/ui/dropdown-menu';
import { useIssueAction } from '@client/src/hooks/useInspection';
import { getApiErrorMessage } from '@client/src/lib/api-error';
import { cn } from '@client/src/lib/utils';
import { ISSUE_ACTION_LABELS, type IssueAction, type IssueRow } from '@shared/api.interface';
import { actionsForStatus } from '@shared/issue-review';
import { ReviewDialog, type ReviewTarget } from './ReviewDialog';

interface Props {
  issue: ReviewTarget & Pick<IssueRow, 'recheck' | 'reviewUnavailableReason'>;
  /** 批次结果只提供待确认复核，后续处理留在累计台账。 */
  reviewOnly?: boolean;
  maxInline?: number;
  className?: string;
}

const IssueActionButtons = ({ issue, reviewOnly, maxInline, className }: Props) => {
  const { admin, mode } = useRuntime();
  const mutation = useIssueAction();
  const [reviewing, setReviewing] = useState<ReviewTarget | null>(null);

  if (!admin || mode === 'stopped') return null;
  const available = Boolean(issue.id && issue.reviewVersion && !issue.recheck && !issue.reviewUnavailableReason);
  const reviewable = available && issue.status === 'pending_confirm';
  const actions = reviewOnly || reviewable ? [] : actionsForStatus(issue.status, !available);
  if (!reviewing && !reviewable && !actions.length) return null;
  const inlineActions = actions.slice(0, maxInline);
  const overflowActions = maxInline === undefined ? [] : actions.slice(maxInline);

  const run = (action: IssueAction): void => {
    if (action === 'false_positive' || action === 'confirm') {
      setReviewing(issue);
      return;
    }
    mutation.mutate(
      { id: issue.id, action, versions: [issue.reviewVersion] },
      {
        onSuccess: detail => {
          if (action === 'notify') {
            if (detail.notificationResult === 'sent') {
              toast.success(mode === 'prod' ? '已通知对接人' : '已向你的账号发送测试消息');
            } else {
              toast.info('未确认送达，请检查通知记录');
            }
          } else {
            toast.success(`${ISSUE_ACTION_LABELS[action]}已处理`);
          }
        },
        onError: error => toast.error(getApiErrorMessage(error, `${ISSUE_ACTION_LABELS[action]}失败`)),
      },
    );
  };

  return (
    <div className={cn('flex flex-wrap items-center gap-1', className)} onClick={event => event.stopPropagation()}>
      {reviewing && (
        <ReviewDialog
          targets={[reviewing]}
          stale={!available || issue.id !== reviewing.id || issue.reviewVersion !== reviewing.reviewVersion || issue.status !== reviewing.status}
          onClose={() => setReviewing(null)}
        />
      )}
      {reviewable && (
        <Button type="button" size="sm" aria-haspopup="dialog" onClick={() => setReviewing(issue)}>
          复核
        </Button>
      )}
      {inlineActions.map(action => (
        <Button
          key={action}
          type="button"
          variant="ghost"
          size="sm"
          disabled={mutation.isPending}
          onClick={() => run(action)}
        >
          {mutation.isPending && mutation.variables.action === action ? '处理中…' : ISSUE_ACTION_LABELS[action]}
        </Button>
      ))}
      {overflowActions.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="sm" disabled={mutation.isPending}>
              更多
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" onClick={event => event.stopPropagation()}>
            {overflowActions.map(action => (
              <DropdownMenuItem key={action} disabled={mutation.isPending} onSelect={() => run(action)}>
                {ISSUE_ACTION_LABELS[action]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
};

export default IssueActionButtons;

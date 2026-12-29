import { useEffect, useState, type ReactNode } from 'react';
import { AlertTriangle, Copy } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';

import { Button } from '@client/src/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@client/src/components/ui/sheet';
import { Skeleton } from '@client/src/components/ui/skeleton';
import EmptyBlock from '@client/src/components/biz/EmptyBlock';
import BaseRecordLink from '@client/src/components/biz/BaseRecordLink';
import { IssueStatusBadge, LevelTag, RuleStamp } from '@client/src/components/biz/Badges';
import { useIssueDetail } from '@client/src/hooks/useInspection';
import { getApiErrorMessage } from '@client/src/lib/api-error';
import { cn } from '@client/src/lib/utils';
import { formatDateTime } from '@client/src/utils/format';
import { applicationTimeSource, applicationTimeText } from '@shared/inspection-report';
import {
  ISSUE_ACTION_LABELS,
  ISSUE_STATUS_LABELS,
  JUDGE_CLASS_LABELS,
  NOTIFICATION_STATUS_LABELS,
  type IssueDetail,
} from '@shared/api.interface';

import IssueActionButtons from '@client/src/components/biz/IssueActionButtons';

interface IssueDetailDrawerProps {
  issueId: string | null;
  onClose: () => void;
  onViewRelated?: (id: string) => void;
}

const Field = ({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) => (
  <div className={cn('min-w-0', className)}>
    <dt className="text-[11px] leading-4 text-muted-foreground">{label}</dt>
    <dd className="mt-0.5 text-[13px] leading-5 text-foreground">{children}</dd>
  </div>
);

const SectionTitle = ({ title, hint }: { title: string; hint?: string }) => (
  <div className="flex items-center justify-between gap-2">
    <h3 className="text-[12px] leading-4 font-medium text-muted-foreground">{title}</h3>
    {hint ? <span className="tnum text-[11px] leading-4 text-muted-foreground">{hint}</span> : null}
  </div>
);

const Timeline = ({ detail }: { detail: IssueDetail }) => {
  const { issue } = detail;
  const points = [
    { label: '首次发现', at: issue.firstFoundAt },
    { label: '最近检查', at: issue.lastCheckedAt },
    { label: '已通知', at: issue.notifiedAt },
    { label: '已修正', at: issue.resolvedAt },
    { label: '已关闭', at: issue.closedAt },
  ].filter((point): point is { label: string; at: string } => Boolean(point.at));

  return (
    <ol className="space-y-1.5">
      {points.map((point) => (
        <li key={point.label} className="flex items-baseline justify-between gap-2">
          <span className="flex items-center gap-2 text-[12px] leading-5 text-foreground">
            <span className="size-1.5 shrink-0 rounded-full bg-primary/60" />
            {point.label}
          </span>
          <span className="tnum text-[12px] leading-5 text-muted-foreground">
            {formatDateTime(point.at)}
          </span>
        </li>
      ))}
    </ol>
  );
};

const NotificationList = ({ detail }: { detail: IssueDetail }) => {
  if (detail.notifications.length === 0) {
    return <p className="text-[12px] leading-5 text-muted-foreground">还没有发出通知。</p>;
  }
  return (
    <ul className="space-y-2">
      {detail.notifications.map((notification) => (
        <li key={notification.id} className="rounded-md border border-border bg-card p-2.5">
          <div className="flex items-baseline justify-between gap-2">
            <span className="truncate text-[12px] leading-5 font-medium text-foreground">
              {notification.title?.trim() || '飞书通知'}
            </span>
            <span
              className={cn(
                'shrink-0 text-[11px] leading-4',
                notification.status === 'failed'
                  ? 'text-status-block'
                  : notification.status === 'sent'
                    ? 'text-status-pass'
                    : 'text-status-warn',
              )}
            >
              {NOTIFICATION_STATUS_LABELS[notification.status]}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] leading-4 text-muted-foreground">
            <span>
              {notification.targetType === 'contact' ? '对接人' : '负责人'}：
              {notification.targetName ?? '—'}
            </span>
            <span className="tnum">{formatDateTime(notification.sentAt ?? notification.createdAt)}</span>
          </div>
          {notification.errorMessage ? (
            <p className="mt-1 text-[11px] leading-4 text-status-block">{notification.errorMessage}</p>
          ) : null}
        </li>
      ))}
    </ul>
  );
};

const SiblingList = ({ detail }: { detail: IssueDetail }) => {
  if (detail.siblings.length === 0) {
    return <p className="text-[12px] leading-5 text-muted-foreground">同记录没有其它问题。</p>;
  }
  return (
    <ul className="space-y-1.5">
      {detail.siblings.map((sibling) => (
        <li key={sibling.id} className="flex flex-wrap items-center gap-2">
          <RuleStamp code={sibling.ruleCode} />
          <span className="text-[12px] leading-5 text-foreground">{sibling.fieldName}</span>
          <LevelTag level={sibling.level} />
          {sibling.message ? (
            <span className="min-w-0 flex-1 truncate text-[11px] leading-4 text-muted-foreground" title={sibling.message}>
              {sibling.message}
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
};

const CopyFieldName = ({ fieldName }: { fieldName: string }) => {
  const handleCopy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(fieldName);
      toast.success('已复制字段名');
    } catch {
      toast.error('复制失败，请手动选中字段名');
    }
  };

  return (
    <Button type="button" variant="ghost" size="sm" onClick={() => void handleCopy()}>
      <Copy />
      复制字段名
    </Button>
  );
};

const DetailBody = ({ issueId, onViewRelated }: { issueId: string; onViewRelated?: (id: string) => void }) => {
  const detailQuery = useIssueDetail(issueId);

  if (detailQuery.isLoading) {
    return (
      <div className="space-y-4 p-5">
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-4 w-1/3" />
        <div className="grid grid-cols-2 gap-3">
          {Array.from({ length: 8 }).map((_, index) => (
            <Skeleton key={index} className="h-10 w-full" />
          ))}
        </div>
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  if (detailQuery.isError || !detailQuery.data) {
    return (
      <div className="p-5">
        <EmptyBlock
          icon={AlertTriangle}
          title="问题详情加载失败"
          description={getApiErrorMessage(detailQuery.error, '请检查网络后重试。')}
          action={
            <Button type="button" variant="outline" size="sm" onClick={() => void detailQuery.refetch()}>
              重试
            </Button>
          }
        />
      </div>
    );
  }

  const detail: IssueDetail = detailQuery.data;
  const { issue, recordSummary } = detail;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto">
      <SheetHeader className="border-b border-border px-5 py-4 pr-12">
        <div className="flex flex-wrap items-center gap-2">
          <RuleStamp code={issue.ruleCode} />
          <SheetTitle className="text-[16px] leading-6">{issue.fieldName}</SheetTitle>
          <IssueStatusBadge status={issue.status} />
          <LevelTag level={issue.level} />
        </div>
        <SheetDescription className="text-[12px] leading-5">
          {recordSummary.productName?.trim() || '未命名商品'} · {issue.sourceTableName} ·{' '}
          {ISSUE_STATUS_LABELS[issue.status]}
        </SheetDescription>
        {issue.reviewUnavailableReason && (
          <div className="mt-2 rounded-md border border-border bg-muted/60 px-3 py-2 text-xs leading-5">
            <strong className="font-medium">暂不可复核</strong>
            <p className="break-all text-muted-foreground">{issue.reviewUnavailableReason}</p>
          </div>
        )}
        {issue.recheck && <div className="mt-2 space-y-1 rounded-lg bg-amber-50 p-3 text-xs leading-5 text-amber-950">
          <strong>{issue.recheck.title}</strong>
          <p>{issue.recheck.note}</p>
          <p>{formatDateTime(issue.recheck.checkedAt)}{issue.recheck.ruleVersion && ' · ' + issue.recheck.ruleVersion}</p>
          {issue.recheck.nextIssueId && onViewRelated && <Button size="sm" variant="outline"
            onClick={() => onViewRelated(issue.recheck!.nextIssueId!)}>查看 {issue.recheck.nextRule} 对应问题</Button>}
        </div>}
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <IssueActionButtons issue={issue} maxInline={3} />
          <BaseRecordLink url={issue.baseRecordUrl} fieldName={issue.fieldName} variant="button" />
        </div>
        {issue.baseRecordUrl ? (
          <p className="mt-1.5 text-[11px] leading-4 text-muted-foreground">
            打开后请查看「{issue.fieldName}」列
            <CopyFieldName fieldName={issue.fieldName} />
          </p>
        ) : (
          <p className="mt-1.5 text-[11px] leading-4 text-muted-foreground">
            未配置多维表格链接，可在
            <Link to="/settings" className="mx-0.5 text-primary underline-offset-2 hover:underline">
              数据源设置
            </Link>
            中粘贴一次链接
          </p>
        )}
      </SheetHeader>

      <div className="flex-1 space-y-5 px-5 py-4">
        <section className="space-y-2">
          <SectionTitle title="问题详情" />
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
            <Field label="字段">{issue.fieldName}</Field>
            <Field label="判定类型">{JUDGE_CLASS_LABELS[issue.judgeClass]}</Field>
            <Field label="原始值">
              <span
                className={cn(
                  'rule-mono break-all',
                  issue.level === 'block' ? 'text-status-block' : 'text-status-warn',
                )}
              >
                {issue.originValue?.trim() || '空'}
              </span>
            </Field>
            <Field label="期望值">
              <span className="rule-mono break-all text-status-pass">
                {issue.expectedValue?.trim() || '—'}
              </span>
            </Field>
            <Field label="规则">
              <span className="flex flex-wrap items-center gap-1.5">
                <RuleStamp code={issue.ruleCode} />
                <span className="truncate text-[12px] text-muted-foreground">{issue.ruleName ?? '—'}</span>
              </span>
            </Field>
            <Field label="级别">
              <LevelTag level={issue.level} />
            </Field>
            <Field label="商品">{recordSummary.productName?.trim() || '—'}</Field>
            <Field label="部门">{recordSummary.department?.trim() || '未匹配'}</Field>
            <Field label="对接人">{recordSummary.contactPerson?.trim() || '未匹配'}</Field>
            <Field label="申请人">{recordSummary.applicant?.trim() || '未匹配'}</Field>
            <Field label="申请时间（北京时间）">
              <span className="tnum">{applicationTimeText(recordSummary) || '—'}</span>
              <span className="mt-0.5 block break-all text-[11px] leading-4 text-muted-foreground">{applicationTimeSource(recordSummary)}</span>
            </Field>
            <Field label="修复尝试次数">
              <span className="tnum">{issue.fixAttempts}</span>
            </Field>
            <Field label="IP 原值" className="col-span-2">
              <span className="rule-mono break-all">{recordSummary.ipRaw?.trim() || '—'}</span>
            </Field>
            <Field label="内部产品编码" className="col-span-2">
              <span className="rule-mono break-all">
                {recordSummary.internalCode?.trim() || recordSummary.projectCode?.trim() || '—'}
              </span>
            </Field>
            {issue.message ? (
              <Field label="错误说明" className="col-span-2">
                <span className="text-[12px] leading-5 text-muted-foreground">{issue.message}</span>
              </Field>
            ) : null}
          </dl>
        </section>

        <section className="space-y-2">
          <SectionTitle title="状态时间线" />
          <Timeline detail={detail} />
        </section>

        <section className="space-y-2">
          <SectionTitle title="人工复核记录" />
          {detail.reviews?.length ? detail.reviews.map((entry,index) => (
            <div key={index} className="space-y-1 rounded-lg border bg-muted/30 p-3 text-xs leading-5">
              <p className="break-words font-medium">
                {entry.actor} · {entry.action === 'confirm' ? '确认错误' : entry.action === 'false_positive' ? '确认无误（误报）' : ISSUE_ACTION_LABELS[entry.action]}
              </p>
              <p className="text-muted-foreground">{formatDateTime(entry.at)} · {ISSUE_STATUS_LABELS[entry.from]} → {ISSUE_STATUS_LABELS[entry.to]}</p>
              {entry.reason && <p className="whitespace-pre-wrap break-all">{entry.reason}</p>}
              {entry.scanId && <p className="break-all text-muted-foreground">关联批次 {entry.scanId}</p>}
            </div>
          )) : <p className="text-xs text-muted-foreground">{issue.confirmBy ? '历史处理人或原因 · ' + issue.confirmBy : '暂无人工复核记录'}</p>}
        </section>

        <section className="space-y-2">
          <SectionTitle title="同记录其它问题" hint={`${detail.siblings.length} 条`} />
          <SiblingList detail={detail} />
        </section>

        <section className="space-y-2">
          <SectionTitle title="通知记录" hint={`${detail.notifications.length} 条`} />
          <NotificationList detail={detail} />
        </section>
      </div>
    </div>
  );
};

const IssueDetailDrawer = ({ issueId, onClose, onViewRelated }: IssueDetailDrawerProps) => {
  const [activeId, setActiveId] = useState<string | null>(issueId);

  useEffect(() => {
    if (issueId) setActiveId(issueId);
  }, [issueId]);

  const currentId = issueId ?? activeId;

  return (
    <Sheet
      open={Boolean(issueId)}
      onOpenChange={(open: boolean) => {
        if (!open) onClose();
      }}
    >
      <SheetContent
        side="right"
        className="w-full max-w-[560px] gap-0 p-0 duration-200 data-[state=closed]:duration-200 data-[state=open]:duration-200 sm:max-w-[560px]"
      >
        {currentId ? <DetailBody issueId={currentId} onViewRelated={onViewRelated} /> : null}
      </SheetContent>
    </Sheet>
  );
};

export default IssueDetailDrawer;

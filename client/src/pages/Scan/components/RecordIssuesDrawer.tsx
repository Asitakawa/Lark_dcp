import { useEffect, useState } from 'react';
import { ClipboardCheck } from 'lucide-react';

import BaseRecordLink from '@client/src/components/biz/BaseRecordLink';
import { IssueStatusBadge, LevelTag, RuleStamp, VerdictTag } from '@client/src/components/biz/Badges';
import IssueActionButtons from '@client/src/components/biz/IssueActionButtons';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@client/src/components/ui/sheet';
import { cn } from '@client/src/lib/utils';
import type { CheckResultRow } from '@shared/api.interface';
import { applicationTimeSource, applicationTimeText } from '@shared/inspection-report';

interface RecordIssuesDrawerProps {
  record: CheckResultRow | null;
  onOpenChange: (open: boolean) => void;
}

type Hit = NonNullable<CheckResultRow['batchFindings']>['hits'][number];

export function findingReview(record: CheckResultRow, hit: Hit) {
  const { review } = hit;
  return record.scanId && hit.status === 'pending_confirm' && review?.id && review.version
    ? review
    : undefined;
}

const SummaryItem = ({
  label,
  value,
  mono,
}: {
  label: string;
  value: string | null;
  mono?: boolean;
}) => {
  const text = value?.trim();
  return (
    <div className="min-w-0">
      <dt className="text-[11px] leading-4 text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          'mt-0.5 truncate text-[13px] leading-5',
          mono && 'rule-mono',
          !text && 'text-muted-foreground',
        )}
        title={text || undefined}
      >
        {text || '—'}
      </dd>
    </div>
  );
};

const FindingItem = ({
  finding,
  undetermined,
  record,
}: {
  finding: Hit;
  undetermined?: boolean;
  record: CheckResultRow;
}) => {
  const suspect = !undetermined && finding.status === 'pending_confirm';
  const review = !undetermined && findingReview(record, finding);
  return (
    <li className="space-y-2 break-all rounded-md border border-border bg-card p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <RuleStamp code={finding.ruleCode} />
          <span className="text-[13px] font-medium text-foreground">
            {finding.ruleName || finding.fieldName}
          </span>
        </div>
        {undetermined ? <VerdictTag verdict="undetermined" /> : finding.status === 'pending_confirm'
          ? <VerdictTag verdict="suspect" />
          : finding.level && <LevelTag level={finding.level} />}
      </div>
      {finding.fieldName && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <span>{finding.fieldName}</span>
          <BaseRecordLink url={record.baseRecordUrl} fieldName={finding.fieldName} />
        </div>
      )}
      {(finding.originValue !== undefined || finding.expectedValue != null) && (
        <dl className="grid gap-1.5 border-t border-border/70 pt-2 text-xs">
          {finding.originValue !== undefined && (
            <div className="flex items-baseline gap-2">
              <dt className="shrink-0 text-muted-foreground">原始值</dt>
              <dd className="rule-mono whitespace-pre-wrap break-all">
                {finding.originValue
                  ? <span className="rounded bg-muted px-1">{finding.originValue.trim() ? finding.originValue : '仅空白字符'}</span>
                  : '空'}
              </dd>
            </div>
          )}
          {finding.expectedValue != null && finding.expectedValue !== '' && (
            <div className="flex items-baseline gap-2">
              <dt className="shrink-0 text-muted-foreground">期望值</dt>
              <dd className="rule-mono whitespace-pre-wrap break-all">{finding.expectedValue}</dd>
            </div>
          )}
        </dl>
      )}
      {finding.message && <p className="text-xs leading-5 text-muted-foreground">{finding.message}</p>}
      {suspect && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2">
          {review ? (
            <>
              <span className="flex items-center gap-2 text-xs text-muted-foreground" aria-live="polite">
                当前台账 <IssueStatusBadge status={review.status} />
              </span>
              <IssueActionButtons
                reviewOnly
                issue={{
                  ...finding,
                  id: review.id,
                  reviewVersion: review.version,
                  status: review.status,
                  sourceTableName: record.sourceTableName,
                  productName: record.productName,
                  recordId: record.recordId,
                  baseRecordUrl: record.baseRecordUrl,
                }}
              />
            </>
          ) : (
            <span className="text-xs text-muted-foreground">仅展示点检时的结果，当前无可复核的关联问题。</span>
          )}
        </div>
      )}
    </li>
  );
};

const RecordIssues = ({ record }: { record: CheckResultRow }) => {
  const { hits = [], undetermined = [] } = record.batchFindings ?? {};
  const unknownCount = record.undeterminedItems ?? 0;
  const missingDetails = hits.length < record.issueCount || undetermined.length < unknownCount;

  if (!hits.length && !undetermined.length && !missingDetails) {
    return (
      <p className="flex items-center gap-2 rounded-md border border-border bg-muted px-3 py-3 text-sm text-muted-foreground">
        <ClipboardCheck size={16} aria-hidden="true" /> 本批次没有字段级问题
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {missingDetails && (
        <p className="rounded-md border border-border bg-muted px-3 py-2 text-xs leading-5 text-muted-foreground">
          本批次缺少部分字段明细。{record.ruleCodes && `已记录规则 ${record.ruleCodes}。`}
        </p>
      )}
      <ul className="space-y-2">
        {hits.map((finding, index) => (
          <FindingItem key={`hit-${finding.ruleCode}-${index}`} finding={finding} record={record} />
        ))}
        {undetermined.map((finding, index) => (
          <FindingItem key={`undetermined-${finding.ruleCode}-${index}`} finding={finding} undetermined record={record} />
        ))}
      </ul>
    </div>
  );
};

const RecordBody = ({ record }: { record: CheckResultRow }) => (
  <div className="flex h-full min-h-0 min-w-0 flex-col">
    <SheetHeader className="border-b border-border px-5 py-4 pr-12 text-left">
      <SheetTitle className="truncate text-[16px] leading-6">
        {record.productName?.trim() || '未命名商品'}
      </SheetTitle>
      <SheetDescription className="break-all text-[12px] leading-5">
        {record.sourceTableName} · 记录 {record.recordId}
      </SheetDescription>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">点检时结论</span>
        <VerdictTag verdict={record.verdict} />
        <BaseRecordLink url={record.baseRecordUrl} variant="button" />
      </div>
    </SheetHeader>

    <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
      <section className="space-y-2">
        <h3 className="text-[12px] leading-4 font-medium text-muted-foreground">记录概要</h3>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
          <SummaryItem label="商品名称" value={record.productName} />
          <SummaryItem label="部门" value={record.department?.trim() || '未匹配'} />
          <SummaryItem label="建档申请人" value={record.applicant?.trim() || '未匹配'} />
          <SummaryItem label="对接人" value={record.contactPerson?.trim() || '未匹配'} />
          <SummaryItem label="IP 名称" value={record.ipRaw} mono />
          <SummaryItem label="内部产品编码" value={record.internalCode} mono />
          <div className="col-span-2">
            <dt className="text-[11px] leading-4 text-muted-foreground">申请时间（北京时间）</dt>
            <dd className="tnum mt-0.5 text-[13px] leading-5">{applicationTimeText(record) || '—'}</dd>
            <dd className="mt-0.5 break-all text-[11px] leading-4 text-muted-foreground">{applicationTimeSource(record)}</dd>
          </div>
        </dl>
      </section>

      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[12px] leading-4 font-medium text-muted-foreground">本批字段级问题</h3>
          <span className="tnum text-[11px] leading-4 text-muted-foreground">
            {record.issueCount} 条命中
            {record.undeterminedItems > 0 && ` · ${record.undeterminedItems} 条无法判定`}
          </span>
        </div>
        <RecordIssues record={record} />
      </section>
    </div>
  </div>
);

const RecordIssuesDrawer = ({ record, onOpenChange }: RecordIssuesDrawerProps) => {
  const [snapshot, setSnapshot] = useState<CheckResultRow | null>(record);

  useEffect(() => {
    if (record) setSnapshot(record);
  }, [record]);

  const current = record ?? snapshot;

  return (
    <Sheet open={Boolean(record)} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full max-w-[560px] gap-0 p-0 duration-200 data-[state=closed]:duration-200 data-[state=open]:duration-200 sm:max-w-[560px]"
      >
        {current ? <RecordBody record={current} /> : null}
      </SheetContent>
    </Sheet>
  );
};

export default RecordIssuesDrawer;

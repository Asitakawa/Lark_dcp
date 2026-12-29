import { useId, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import { useRuntime } from '@client/src/components/Runtime';
import { Button } from '@client/src/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@client/src/components/ui/dialog';
import { Textarea } from '@client/src/components/ui/textarea';
import { useBatchIssueAction, useIssueAction } from '@client/src/hooks/useInspection';
import { getApiErrorMessage } from '@client/src/lib/api-error';
import { cn } from '@client/src/lib/utils';
import type { IssueRow } from '@shared/api.interface';
import { IssueStatusBadge, RuleStamp } from './Badges';
import BaseRecordLink from './BaseRecordLink';

type Decision = 'confirm' | 'false_positive';

export type ReviewTarget = Pick<IssueRow,
  'id' | 'reviewVersion' | 'status' | 'ruleCode' | 'productName' | 'sourceTableName' |
  'recordId' | 'baseRecordUrl'
> & Partial<Pick<IssueRow, 'ruleName' | 'fieldName' | 'originValue' | 'expectedValue' | 'message'>>;

interface Props {
  targets: ReviewTarget[];
  batch?: boolean;
  stale: boolean;
  onClose: () => void;
  onClearSelection?: () => void;
}

const choices = [
  { action: 'false_positive', label: '确认无误', hint: '标记为误报' },
  { action: 'confirm', label: '确认错误', hint: '转为待修正' },
] as const;

function ReviewEvidence({ target }: { target: ReviewTarget }) {
  const { originValue: original, expectedValue: expected } = target;
  return (
    <section className="min-w-0 space-y-2 [overflow-wrap:anywhere] py-3 text-[13px] leading-5 first:pt-0 last:pb-0">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">{target.productName?.trim() || '未命名商品'}</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">{target.sourceTableName} · 记录 {target.recordId}</p>
        </div>
        {target.baseRecordUrl && <BaseRecordLink url={target.baseRecordUrl} fieldName={target.fieldName} />}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <RuleStamp code={target.ruleCode} />
        <span className="font-medium">{target.fieldName || '未记录字段'}</span>
        {target.ruleName && <span className="text-xs text-muted-foreground">{target.ruleName}</span>}
        <IssueStatusBadge status={target.status} />
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 rounded-md bg-muted/60 p-3">
        <dt className="text-muted-foreground">原始值</dt>
        <dd className="rule-mono whitespace-pre-wrap">
          {original === undefined ? '未记录' : !original ? '空' : original.trim() ? original : '仅空白字符'}
        </dd>
        <dt className="text-muted-foreground">期望值</dt>
        <dd className="rule-mono whitespace-pre-wrap">{expected || '未指定'}</dd>
        <dt className="text-muted-foreground">命中原因</dt>
        <dd className="whitespace-pre-wrap">{target.message || '未记录原因'}</dd>
      </dl>
    </section>
  );
}

export function ReviewDialog({ targets, batch, stale, onClose, onClearSelection }: Props) {
  const { admin, mode } = useRuntime();
  const client = useQueryClient();
  const singleAction = useIssueAction();
  const batchAction = useBatchIssueAction();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const reasonId = useId();
  // 对话框展示和提交同一份证据，后台刷新后不替换用户正在核对的内容或版本。
  const [items] = useState(targets);
  const pending = items.every(item => item.status === 'pending_confirm');
  const [decision, setDecision] = useState<Decision | null>(pending ? null : 'false_positive');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const error = singleAction.error ?? batchAction.error;
  const status = (error as { response?: { status?: number } } | null)?.response?.status;
  const changed = !submitting && (stale || !admin || mode === 'stopped' || status === 409 || status === 403 || status === 404);
  const needsReason = decision === 'false_positive';
  const disabled = submitting || !decision || !items.length || (needsReason && !reason.trim());

  function close() {
    if (submitting) return;
    if (changed) {
      void client.invalidateQueries({ queryKey: ['inspection'] });
      if (status === 403 || status === 409) void client.invalidateQueries({ queryKey: ['runtime'] });
      onClearSelection?.();
    }
    onClose();
  }

  async function save() {
    if (disabled || changed || !decision) return;
    setSubmitting(true);
    const review = {
      action: decision,
      versions: items.map(item => item.reviewVersion),
      ...(needsReason && { reason: reason.trim() }),
    };
    try {
      let count = 1;
      if (batch) {
        const result = await batchAction.mutateAsync({ ...review, ids: items.map(item => item.id) });
        count = result.updated;
      } else {
        await singleAction.mutateAsync({ ...review, id: items[0].id });
      }
      toast.success(needsReason ? `已标记 ${count} 条误报` : `已确认 ${count} 条错误，已转待修正`, {
        description: '已保存复核记录，未发送消息，未修改源表。',
      });
      onClearSelection?.();
      onClose();
    } catch {
      // 请求错误显示在窗口内，保留已填写的理由。
      setSubmitting(false);
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <DialogContent
        className="flex max-h-[90dvh] min-w-0 flex-col gap-0 overflow-hidden bg-card p-0 sm:max-w-[540px]"
        showCloseButton={!submitting}
        onClick={event => event.stopPropagation()}
        onOpenAutoFocus={event => { event.preventDefault(); titleRef.current?.focus(); }}
      >
        <DialogHeader className="shrink-0 gap-1 border-b px-4 py-3.5 pr-10 text-left sm:px-5 sm:pr-10">
          <DialogTitle ref={titleRef} tabIndex={-1} className="font-display text-[16px] leading-6 outline-none">
            {pending ? (batch ? `批量复核 ${items.length} 条待确认问题` : '复核待确认问题') : `标记 ${items.length} 条误报`}
          </DialogTitle>
          <DialogDescription className="text-xs leading-5">
            只更新台账并保存复核记录，不发送消息，不修改源表。
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
          <div className="divide-y divide-border">
            {items.map(item => <ReviewEvidence key={item.id} target={item} />)}
          </div>
          {pending && (
            <fieldset disabled={submitting || changed} className="min-w-0">
              <legend className="mb-2 text-[13px] font-medium">
                复核结论{items.length > 1 && ` · 适用于以上 ${items.length} 条`}
              </legend>
              <div className="grid gap-2 min-[380px]:grid-cols-2">
                {choices.map(({ action, label, hint }) => (
                  <label
                    key={action}
                    className={cn(
                      'flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-3 transition-colors focus-within:ring-2 focus-within:ring-ring sm:px-3',
                      decision === action
                        ? 'border-primary bg-accent'
                        : 'border-border hover:border-primary/50 hover:bg-muted/50',
                    )}
                  >
                    <input type="radio" name="review-decision" aria-label={label} value={action}
                      className="mt-0.5 size-4 shrink-0 accent-primary"
                      checked={decision === action} onChange={() => setDecision(action)} />
                    <span>
                      <span className="block text-sm font-medium">{label}</span>
                      <span className="mt-1 block text-xs leading-5 text-muted-foreground">{hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {needsReason && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[13px]">
                <label htmlFor={reasonId} className="font-medium">{pending ? '复核理由' : '误报理由'}</label>
                <span className="tnum text-xs text-muted-foreground">必填 · {reason.length}/500</span>
              </div>
              <Textarea
                id={reasonId} required rows={3} value={reason} maxLength={500}
                className="max-h-36 resize-y"
                disabled={submitting || changed} onChange={event => setReason(event.target.value)}
                placeholder="请写明核对依据或适用的业务例外"
              />
            </div>
          )}
        </div>
        <div className="shrink-0 space-y-2 border-t px-4 py-3 sm:px-5">
          {(changed || error) && (
            <p role="alert" className="break-all text-[13px] leading-5 text-destructive">
              {changed ? getApiErrorMessage(error, '问题或权限已变化，请刷新后重新核对。')
                : getApiErrorMessage(error, '复核未能完成，请检查网络后重试。')}
            </p>
          )}
          <DialogFooter className="flex-row justify-end">
            <Button type="button" variant="outline" disabled={submitting} onClick={close}>取消</Button>
            {changed ? (
              <Button type="button" disabled={submitting} onClick={close}>刷新结果</Button>
            ) : (
              <Button type="button" disabled={disabled} onClick={() => void save()}>
                {submitting ? '正在保存…' : pending ? '提交复核' : '保存误报理由'}
              </Button>
            )}
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}

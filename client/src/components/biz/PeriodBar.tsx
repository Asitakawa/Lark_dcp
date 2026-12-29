import { useId, useState } from 'react';
import { CalendarClock, RotateCcw } from 'lucide-react';
import {
  APPLICATION_PERIODS,
  PERIOD_LABELS,
  validMinute,
  type ApplicationPeriod,
  type PeriodQuery,
} from '@shared/application-period';
import { Button } from '@client/src/components/ui/button';
import { Input } from '@client/src/components/ui/input';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@client/src/components/ui/dialog';
import { formatCount } from '@client/src/utils/format';
import { cn } from '@client/src/lib/utils';

interface PeriodBarProps {
  selection: PeriodQuery;
  onChange: (next: PeriodQuery) => void;
  trainingAt: string | null;
  counts?: Record<ApplicationPeriod, number>;
  onConfigure?: () => void;
}

const descriptions: Record<ApplicationPeriod, string> = {
  all: '查看所有申请',
  after: '申请时间晚于分界',
  before: '申请时间早于或等于分界',
  unknown: '时间缺失、记录冲突，或分界当天只有日期',
};

export function PeriodBar({ selection, onChange, trainingAt, counts, onConfigure }: PeriodBarProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const inputId = useId();
  const cutoff = validMinute(selection.cutoff) ? selection.cutoff : null;
  const temporary = selection.cutoffSource === 'temporary';
  const period = selection.period ?? 'all';

  function restore() {
    onChange(validMinute(trainingAt)
      ? { period: 'after', cutoff: trainingAt, cutoffSource: 'training' }
      : { period: 'all' });
  }

  return (
    <section aria-label="按建档申请时间分组" className="rounded-xl border border-border bg-card p-2.5 sm:p-3">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <div
          role="group"
          aria-label="建档申请分组"
          className="grid w-full min-w-0 grid-cols-[1fr_1fr_1fr_1.45fr] gap-1 rounded-lg bg-muted/80 p-1 sm:flex sm:w-auto"
        >
          {APPLICATION_PERIODS.map(key => {
            const disabled = key !== 'all' && !cutoff;
            return (
              <button
                key={key}
                type="button"
                aria-label={PERIOD_LABELS[key]}
                aria-describedby={counts ? inputId + '-' + key : undefined}
                aria-pressed={period === key}
                title={disabled ? '先设置培训时间或选择临时分界' : descriptions[key]}
                disabled={disabled}
                onClick={() => onChange({ ...selection, period: key })}
                className={cn(
                  'flex min-h-9 min-w-0 flex-col items-center justify-center gap-0.5 rounded-md border border-transparent px-1 py-1.5 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 sm:flex-row sm:gap-2 sm:px-3 sm:text-[13px]',
                  period === key
                    ? 'bg-primary font-medium text-primary-foreground'
                    : 'text-muted-foreground enabled:hover:border-border enabled:hover:bg-card enabled:hover:text-foreground',
                )}
              >
                <span>{PERIOD_LABELS[key]}</span>
                {counts && (
                  <span id={inputId + '-' + key} className="tnum text-[11px] leading-4 sm:text-xs">
                    {formatCount(counts[key])}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <div className="flex min-w-0 flex-1 basis-80 flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs sm:justify-end">
          <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 leading-5 text-muted-foreground">
            <CalendarClock className="size-3.5 shrink-0" aria-hidden="true" />
            {cutoff ? (
              <>
                <span>{temporary ? '临时分界' : '培训时间'}</span>
                <time className="tnum font-medium text-foreground" dateTime={cutoff + ':00+08:00'}>
                  {cutoff.replace('T', ' ')}
                </time>
                <span>北京时间</span>
              </>
            ) : '未设置培训时间'}
          </span>
          <div className="flex flex-wrap items-center gap-x-3">
            <button
              type="button" aria-haspopup="dialog"
              className="min-h-8 font-medium text-primary underline-offset-4 hover:underline"
              onClick={() => setDraft(cutoff ?? '')}
            >
              {temporary ? '调整分界' : '临时分界'}
            </button>
            {temporary && (
              <button
                type="button" className="inline-flex min-h-8 items-center gap-1 text-primary underline-offset-4 hover:underline"
                onClick={restore}
              >
                <RotateCcw className="size-3" aria-hidden="true" />还原默认
              </button>
            )}
            {onConfigure && (
              <button
                type="button" aria-haspopup="dialog"
                className="min-h-8 text-muted-foreground underline-offset-4 hover:text-primary hover:underline"
                onClick={onConfigure}
              >
                {trainingAt ? '修改培训时间' : '设置培训时间'}
              </button>
            )}
          </div>
        </div>
      </div>
      {period === 'unknown' && (
        <p className="mt-1 px-1 text-xs leading-5 text-muted-foreground">
          {descriptions.unknown}，暂时无法区分新增和存量。
        </p>
      )}
      <Dialog open={draft !== null} onOpenChange={open => { if (!open) setDraft(null); }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto bg-card p-5 sm:max-w-[420px]">
          <DialogHeader className="pr-5 text-left">
            <DialogTitle className="text-[16px] leading-6">临时分界</DialogTitle>
            <DialogDescription className="text-[13px] leading-5">
              只改变你的查看范围，不修改培训时间或点检结果。
            </DialogDescription>
          </DialogHeader>
          <form
            className="min-w-0 space-y-4"
            onSubmit={event => {
              event.preventDefault();
              if (!validMinute(draft)) return;
              onChange({ cutoff: draft, cutoffSource: 'temporary', period: cutoff ? period : 'after' });
              setDraft(null);
            }}
          >
            <div className="min-w-0 space-y-2">
              <label htmlFor={inputId} className="text-[13px] font-medium">临时分界（北京时间）</label>
              <Input
                id={inputId} type="datetime-local" required step={60} className="tnum max-w-full"
                value={draft ?? ''} onChange={event => setDraft(event.target.value)}
              />
              <p className="text-xs leading-5 text-muted-foreground">
                晚于分界的申请归入新增，早于或等于分界的归入存量。
              </p>
            </div>
            <DialogFooter className="flex-row justify-end">
              <Button type="button" variant="outline" onClick={() => setDraft(null)}>取消</Button>
              <Button type="submit" disabled={!validMinute(draft)}>应用分界</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}

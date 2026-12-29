import { CircleAlert } from 'lucide-react';

import { Button } from '@client/src/components/ui/button';
import { formatCount, formatDateTime, formatDuration } from '@client/src/utils/format';
import { TRIGGER_TYPE_LABELS, type ScanSummary } from '@shared/api.interface';

import ScanStatusTag from './ScanStatusTag';

interface ScanStatusBarProps {
  scan: ScanSummary | null;
  lastScanAt: string | null;
  busy: boolean;
  onRetry: () => void;
}

interface StatusFact {
  label: string;
  value: string;
}

const buildFacts = (scan: ScanSummary | null): StatusFact[] => {
  if (!scan) {
    return [
      { label: '触发方式', value: '—' },
      { label: '应检行数', value: '—' },
      { label: '违规行', value: '—' },
      { label: '耗时', value: '—' },
      { label: '规则版本', value: '—' },
    ];
  }
  return [
    { label: '触发方式', value: TRIGGER_TYPE_LABELS[scan.triggerType] ?? '—' },
    { label: '应检行数', value: formatCount(scan.rowsChecked) },
    { label: '违规行', value: formatCount(scan.errorRows) },
    { label: '耗时', value: formatDuration(scan.durationMs) },
    { label: '规则版本', value: scan.ruleVersion || '—' },
  ];
};

const ScanStatusBar = ({ scan, lastScanAt, busy, onRetry }: ScanStatusBarProps) => {
  const facts = buildFacts(scan);
  const failed = scan?.status === 'failed';

  return (
    <section className="rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[12px] leading-4 text-muted-foreground">上次点检</span>
          <span className="tnum text-[14px] leading-5 text-foreground">
            {formatDateTime(lastScanAt ?? scan?.startedAt ?? null)}
          </span>
          {scan ? <ScanStatusTag status={scan.status} /> : null}
          {scan?.status === 'running' ? (
            <span className="text-[11px] leading-4 text-muted-foreground">每 3 秒自动刷新</span>
          ) : null}
        </div>
        {failed ? (
          <Button size="sm" variant="outline" onClick={onRetry} disabled={busy}>
            {busy ? '重试中…' : '重试点检'}
          </Button>
        ) : null}
      </div>

      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 border-t border-border/70 pt-3 sm:grid-cols-3 lg:grid-cols-5">
        {facts.map((fact) => (
          <div key={fact.label} className="min-w-0">
            <p className="text-[11px] leading-4 text-muted-foreground">{fact.label}</p>
            <p className="tnum truncate text-[13px] leading-5 text-foreground">{fact.value}</p>
          </div>
        ))}
      </div>

      {failed && scan?.errorMessage ? (
        <p className="mt-2 flex items-start gap-1.5 text-[12px] leading-5 break-words text-status-block">
          <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
          失败原因：{scan.errorMessage}
        </p>
      ) : null}
    </section>
  );
};

export default ScanStatusBar;

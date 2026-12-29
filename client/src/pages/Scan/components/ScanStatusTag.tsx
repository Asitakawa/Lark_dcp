import { cn } from '@client/src/lib/utils';
import { SCAN_STATUS_LABELS, type ScanStatus } from '@shared/api.interface';

const STATUS_STYLE: Record<ScanStatus, string> = {
  running: 'border-status-warn/35 bg-status-warn/10 text-status-warn',
  success: 'border-status-pass/35 bg-status-pass/10 text-status-pass',
  failed: 'border-status-block/35 bg-status-block/10 text-status-block',
};

interface ScanStatusTagProps {
  status: ScanStatus;
  className?: string;
}

const ScanStatusTag = ({ status, className }: ScanStatusTagProps) => (
  <span
    className={cn(
      'inline-flex items-center gap-1 rounded-sm border px-1.5 py-px',
      'text-[11px] leading-4 whitespace-nowrap',
      STATUS_STYLE[status],
      className,
    )}
  >
    {status === 'running' ? (
      <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-current" />
    ) : null}
    {SCAN_STATUS_LABELS[status]}
  </span>
);

export default ScanStatusTag;

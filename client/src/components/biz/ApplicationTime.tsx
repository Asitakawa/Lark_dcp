import { applicationTimeSource, applicationTimeText, type ReportRow } from '@shared/inspection-report';

type Evidence = Pick<ReportRow, 'applyDate' | 'appliedAt' | 'applyTimeField' | 'timeNote'>;

export function ApplicationTime({ row, label }: { row: Evidence; label?: string }) {
  return (
    <span className="block text-xs leading-5 text-muted-foreground" title={applicationTimeSource(row)}>
      {label && <span className="mr-1">{label}</span>}
      <span className="tnum">{applicationTimeText(row) || '—'}</span>
      {row.timeNote && <span className="block whitespace-normal text-status-warn">{row.timeNote}</span>}
    </span>
  );
}

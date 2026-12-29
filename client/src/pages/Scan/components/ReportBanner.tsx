import { formatCount, formatPercent } from '../../../utils/format';
import type { ScanKpi } from '@shared/api.interface';

const ReportBanner = ({ kpi }: { kpi: ScanKpi }) => {
  const segments = [
    { name: '通过', count: kpi.passRows, color: 'bg-report-pass' },
    { name: '未通过', count: kpi.errorRows, color: 'bg-report-fail' },
    { name: '无法判定', count: kpi.undeterminedRows, color: 'bg-report-undetermined' },
  ];
  return (
    <section className="grid min-w-0 grid-cols-[auto_1fr] items-center gap-x-5 gap-y-3 rounded-xl border border-border bg-card px-5 py-4">
      <div className="col-span-2 flex flex-wrap items-center justify-between gap-2 sm:col-span-1 sm:block">
        <h2 className="text-xs text-muted-foreground">本批通过率</h2>
        <p className="tnum mt-1 text-[30px] leading-tight font-semibold tracking-tight text-primary">{formatPercent(kpi.complianceRate)}</p>
        <p className="mt-1 text-xs text-muted-foreground">已检查 {formatCount(kpi.rowsChecked)} 行</p>
      </div>
      <div className="col-span-2 min-w-0 sm:col-span-1 sm:border-l sm:pl-6">
        <dl className="grid grid-cols-3 gap-2">
          {segments.map(({ name, count, color }) =>
            <div key={name} className="min-w-0">
              <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span className={'size-2 rounded-full '+color}/>{name}
              </dt>
              <dd className="tnum mt-1 break-all text-[18px] font-semibold">{formatCount(count)}</dd>
            </div>)}
        </dl>
        <div className="mt-3 flex h-1.5 gap-px overflow-hidden rounded-full bg-report-track" aria-hidden="true">
          {segments.filter(({ count }) => count > 0).map(({ name, count, color }) =>
            <span key={name} className={color} style={{ width: (100 * count / kpi.rowsChecked) + '%' }} />)}
        </div>
      </div>
    </section>
  );
};

export default ReportBanner;

import { formatCount, formatPercent } from '../../../utils/format';
import type { ScanKpi } from '@shared/api.interface';
import ScanBoxIllustration from './ScanBoxIllustration';

const ReportBanner = ({ kpi }: { kpi: ScanKpi }) => {
  const segments = [
    { name: '通过', count: kpi.passRows, color: 'bg-report-pass' },
    { name: '未通过', count: kpi.errorRows, color: 'bg-report-fail' },
    { name: '无法判定', count: kpi.undeterminedRows, color: 'bg-report-undetermined' },
  ];
  return (
    <section className="relative isolate overflow-hidden rounded-2xl border border-report-mint/20 bg-linear-to-br from-report-banner to-report-banner-deep p-5 text-primary-foreground sm:p-6">
      <div className="relative z-10 max-w-[36rem]">
        <div className="flex items-center gap-2 text-[13px] font-medium text-primary-foreground/85">
          <span className="size-1.5 rounded-full bg-report-pass" />
          <span>本批通过率</span>
        </div>
        <p className="mt-2 font-sans text-[48px] leading-none font-semibold tracking-[-0.055em] tabular-nums sm:text-[62px]">
          {formatPercent(kpi.complianceRate)}
        </p>
        <p className="mt-2 text-[13px] text-primary-foreground/80">
          已检查 <b className="tnum font-semibold text-primary-foreground">{formatCount(kpi.rowsChecked)}</b> 行
        </p>
        <div className="mt-5 md:max-w-[82%]">
          <div className="flex h-2 gap-px overflow-hidden rounded-full bg-report-track" aria-hidden="true">
            {segments.filter(({ count }) => count > 0).map(({ name, count, color }) => (
              <span key={name} className={color} style={{ width: `${100 * count / kpi.rowsChecked}%` }} />
            ))}
          </div>
          <dl className="mt-3 grid grid-cols-3 gap-2 sm:gap-4">
            {segments.map(({ name, count, color }) => (
              <div key={name} className="min-w-0">
                <dt className="flex items-center gap-1.5 text-[11px] text-primary-foreground/85 sm:text-[12px]">
                  <span className={`size-1.5 shrink-0 rounded-full ${color}`} aria-hidden="true" />
                  {name}
                </dt>
                <dd className="tnum mt-1 text-[14px] font-medium sm:text-[16px]">{formatCount(count)}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
      <div className="pointer-events-none absolute inset-y-0 right-0 hidden w-[36%] items-center justify-center bg-linear-to-l from-report-mint/10 to-transparent lg:flex">
        <ScanBoxIllustration />
      </div>
    </section>
  );
};

export default ReportBanner;

import { KpiCard } from '@client/src/components/biz/Cards';
import { formatCount, formatPercent } from '@client/src/utils/format';
import type { ScanKpi } from '@shared/api.interface';

interface ScanKpiGridProps {
  kpi: ScanKpi;
}

const complianceTone = (rate: number): 'block' | 'warn' | 'pass' => {
  if (rate < 60) return 'block';
  if (rate < 85) return 'warn';
  return 'pass';
};

const passShare = (kpi: ScanKpi): string => {
  if (kpi.rowsChecked <= 0) return '应检行数为 0';
  return `占应检 ${formatPercent((kpi.passRows / kpi.rowsChecked) * 100)}`;
};

const ScanKpiGrid = ({ kpi }: ScanKpiGridProps) => (
  <div
    className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-8"
    data-ai-section-type="card-stat"
  >
    <div className="sm:col-span-2">
      <KpiCard
        label="合规率"
        value={formatPercent(kpi.complianceRate)}
        hint={`通过 ${formatCount(kpi.passRows)} 行 / 应检 ${formatCount(kpi.rowsChecked)} 行`}
        tone={complianceTone(kpi.complianceRate)}
      />
    </div>
    <KpiCard
      label="应检行数"
      value={formatCount(kpi.rowsChecked)}
      hint="最近一次点检"
    />
    <KpiCard
      label="通过行数"
      value={formatCount(kpi.passRows)}
      hint={passShare(kpi)}
      tone="pass"
    />
    <KpiCard
      label="违规行"
      value={formatCount(kpi.errorRows)}
      hint={`阻塞 ${formatCount(kpi.blockItems)} 项`}
      tone="block"
    />
    <KpiCard
      label="违规明细"
      value={formatCount(kpi.totalIssues)}
      hint={`提醒 ${formatCount(kpi.remindItems)} · 疑似 ${formatCount(kpi.suspectItems)}`}
      tone="warn"
    />
    <KpiCard
      label="待确认"
      value={formatCount(kpi.pendingConfirm)}
      hint="疑似项待裁决"
      tone="suspect"
    />
    <KpiCard
      label="待修正"
      value={formatCount(kpi.pendingFix)}
      hint={`已关闭 ${formatCount(kpi.closedCount)} 项`}
    />
  </div>
);

export default ScanKpiGrid;

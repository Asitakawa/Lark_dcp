import { useRuntime } from '@client/src/components/Runtime';
import { Download, FileWarning } from 'lucide-react';
import { toast } from 'sonner';

import { KpiCard, SectionCard } from '@client/src/components/biz/Cards';
import EmptyBlock from '@client/src/components/biz/EmptyBlock';
import { Button } from '@client/src/components/ui/button';
import { Skeleton } from '@client/src/components/ui/skeleton';
import { useCodeGapSummary, useExportCodeGap } from '@client/src/hooks/useInspection';
import { getApiErrorMessage } from '@client/src/lib/api-error';
import { formatCount, formatPercent } from '@client/src/utils/format';
import { CODE_GAP_COPY, type CodeGapSummary } from '@shared/api.interface';

const todayStamp = (): string => {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}${month}${day}`;
};

const CodeGapPanelSkeleton = () => (
  <div aria-hidden className="space-y-3">
    <div className="grid grid-cols-1 gap-4 md:grid-cols-3" data-ai-section-type="card-stat">
      {Array.from({ length: 3 }).map((_, index) => (
        <div key={index} className="rounded-lg border border-border bg-card p-4">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="mt-2 h-8 w-20" />
          <Skeleton className="mt-2 h-3 w-32" />
        </div>
      ))}
    </div>
    <Skeleton className="h-10 w-full" />
  </div>
);

const departmentHint = (summary: CodeGapSummary): string => {
  const total = summary.affectedDepartments.length;
  if (total === 0) return '本批无编码规则命中';
  const top = summary.affectedDepartments
    .slice(0, 3)
    .map((item) => `${item.department} ${item.count}`)
    .join('、');
  return `涉及 ${total} 个部门：${top}`;
};

const CodeGapPanel = () => {
  const {admin}=useRuntime();
  const { data, isLoading, isError, error, refetch } = useCodeGapSummary();
  const exportMutation = useExportCodeGap();

  const handleExport = (): void => {
    exportMutation.mutate(undefined, {
      onSuccess: (result) => {
        const blob = new Blob([`\uFEFF${result.csv}`], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `编码整改清单-${todayStamp()}.csv`;
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        URL.revokeObjectURL(url);
        toast.success('已导出整改清单');
      },
      onError: (mutationError: unknown) =>
        toast.error(getApiErrorMessage(mutationError, '导出失败，请稍后重试')),
    });
  };

  const renderBody = () => {
    if (isLoading) return <CodeGapPanelSkeleton />;
    if (isError || !data) {
      return (
        <EmptyBlock
          icon={FileWarning}
          title="差距数据加载失败"
          description={getApiErrorMessage(error, '暂时无法读取编码差距数据，请稍后重试。')}
          compact
          action={
            <Button variant="outline" size="sm" onClick={() => void refetch()}>
              重新加载
            </Button>
          }
        />
      );
    }
    return (
      <div className="space-y-3">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3" data-ai-section-type="card-stat">
          <KpiCard
            label={CODE_GAP_COPY.dictLabel}
            value={formatCount(data.dictHyphenCount)}
            hint={`字典共 ${formatCount(data.dictTotal)} 条 · 可解析项目编码 ${formatCount(
              data.resolvableCount,
            )} 条`}
            tone="block"
          />
          <KpiCard
            label={CODE_GAP_COPY.affectedLabel}
            value={formatCount(data.affectedRows)}
            hint={departmentHint(data)}
            tone="warn"
          />
          <KpiCard
            label={CODE_GAP_COPY.rateLabel}
            value={formatPercent(data.complianceRate)}
            hint={`通过 ${formatCount(data.passRows)} / 应检 ${formatCount(data.passTotal)}`}
            tone="pass"
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-status-block/25 bg-status-block/5 px-3 py-2">
          <p className="max-w-[760px] text-[13px] leading-5 text-foreground">{data.conclusion}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleExport}
            disabled={!admin || exportMutation.isPending}
            data-ai-section-type="button"
          >
            <Download className="size-4" />
            {exportMutation.isPending ? CODE_GAP_COPY.exporting : CODE_GAP_COPY.exportAction}
          </Button>
        </div>
      </div>
    );
  };

  return (
    <SectionCard title={CODE_GAP_COPY.title} description={CODE_GAP_COPY.description}>
      {renderBody()}
    </SectionCard>
  );
};

export default CodeGapPanel;

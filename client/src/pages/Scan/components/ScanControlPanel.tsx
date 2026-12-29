import { RefreshCw, ScanLine, Bot } from 'lucide-react';

import { useRuntime } from '@client/src/components/Runtime';
import { Button } from '@client/src/components/ui/button';
import { useSourceTables } from '@client/src/hooks/useInspection';
import type { InspectionScope } from '@shared/inspection-trial';
import type { ScanSummary } from '@shared/api.interface';
import type { Mode } from '@shared/runtime';
import { rowSelectionDisplay } from '@shared/row-selection';

interface ScanControlPanelProps {
  busy: boolean;
  mode: Mode;
  latestScan: ScanSummary | null;
  selectedScope: InspectionScope | null;
  selectedTables: string[];
  onOpenScan: () => void;
  onOpenSettings: () => void;
}

const ScanControlPanel = ({
  busy,
  mode,
  latestScan,
  selectedScope,
  selectedTables,
  onOpenScan,
  onOpenSettings,
}: ScanControlPanelProps) => {
  const { notifications } = useRuntime();
  const { data: sources } = useSourceTables();
  const readyNames = (sources ?? [])
    .filter((source) => source.enabled && source.status === 'ready')
    .map((source) => source.name);
  const tableNames = selectedTables.length > 0
    ? selectedTables
    : latestScan?.rowSelection?.tableName
      ? [latestScan.rowSelection.tableName]
      : readyNames;
  const tableLabel = tableNames.length > 0 ? tableNames.join('、') : '尚未选择数据表';
  const rowRange = selectedScope?.rowSelection?.mode === 'rows'
    ? rowSelectionDisplay(selectedScope.rowSelection)
    : '';
  const sourceLabel = selectedTables.length > 0 ? '当前选择' : latestScan?.rowSelection?.tableName ? '最近检查' : '可用数据表';

  return (
    <header className="flex flex-wrap items-end justify-between gap-x-5 gap-y-2">
      <div className="min-w-0 flex-1 basis-52">
        <h1 className="font-display text-[26px] font-semibold tracking-tight text-foreground sm:text-[34px]">点检工作台</h1>
        <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[13px]">
          <span className="shrink-0 text-muted-foreground">{sourceLabel}</span>
          <span title={tableLabel} className="min-w-0 max-w-[min(49vw,40rem)] truncate font-medium text-foreground">{tableLabel}</span>
          {rowRange && <span className="tnum break-all text-muted-foreground">{rowRange}</span>}
        </div>
      </div>
      <div className="flex w-full items-center justify-end gap-2 sm:w-auto">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="机器人设置"
          onClick={onOpenSettings}
          className="h-10 rounded-lg border border-border bg-card px-3 text-muted-foreground hover:border-primary/25 hover:bg-accent hover:text-primary"
          title={notifications ? '通知已开启' : '通知已关闭'}
        >
          <Bot />
          <span>机器人设置</span>
        </Button>
        <Button
          type="button"
          className="h-10 flex-1 rounded-lg px-5 text-[14px] font-semibold shadow-none sm:flex-none"
          onClick={onOpenScan}
          disabled={busy || mode === 'stopped'}
        >
          {busy ? <RefreshCw className="animate-spin" /> : <ScanLine />}
          {mode === 'stopped' ? '已暂停' : busy ? '点检执行中…' : '开始点检'}
        </Button>
      </div>
    </header>
  );
};

export default ScanControlPanel;

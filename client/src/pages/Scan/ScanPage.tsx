import { useRuntime } from '../../components/Runtime';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CircleAlert, LoaderCircle, ScanLine } from 'lucide-react';
import { toast } from 'sonner';
import { Link, useSearchParams } from 'react-router-dom';

import EmptyBlock from '@client/src/components/biz/EmptyBlock';
import PageHeader from '@client/src/components/biz/PageHeader';
import ScopeBadge from '@client/src/components/biz/ScopeBadge';
import { SectionCard } from '@client/src/components/biz/Cards';
import { Button } from '@client/src/components/ui/button';
import { useLatestScan } from '@client/src/hooks/useInspection';
import { useMeScope, useOverview, useTriggerScan } from '@client/src/hooks/useInspection';
import { getApiErrorMessage } from '@client/src/lib/api-error';

import { DeliveryPanel } from '@client/src/components/DeliveryPanel';
import { deliveryStatus, retryDelivery } from '@client/src/api/inspection';
import type { InspectionScope } from '@shared/inspection-trial';
import type { ScanStatus } from '@shared/api.interface';

import Report from './components/Report';
import ScanSkeleton from './components/ScanSkeleton';
import ScanControlPanel from './components/ScanControlPanel';

import ScanScopeDialog from '@client/src/components/biz/ScanScopeDialog';
import SettingsSheet from './components/SettingsSheet';
const ScanPage = () => {
  const {mode,admin} = useRuntime();
  const { data, isLoading, isError, error, refetch } = useOverview();
  const { mutate: startScan, isPending } = useTriggerScan();
  const scopeQuery = useMeScope();
  const scope = scopeQuery.data ?? null;

  const [awaitingResult, setAwaitingResult] = useState<boolean>(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const [scopeOpen, setScopeOpen] = useState(false);
  const [selectedScope, setSelectedScope] = useState<InspectionScope | null>(null);
  const [selectedTables, setSelectedTables] = useState<string[]>([]);
  const fromBot = searchParams.get('openScan') === '1';
  const updateScopeOpen = useCallback((open: boolean): void => {
    setScopeOpen(open);
    if (!open && fromBot) {
      const next = new URLSearchParams(searchParams);
      next.delete('openScan');
      setSearchParams(next, { replace: true });
    }
  }, [fromBot, searchParams, setSearchParams]);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const baselineScanId = useRef<string | null>(null);

  const latestScan = data?.latestScan ?? null;
  const latestScanId = latestScan?.id ?? null;
  const latestStatus: ScanStatus | null = latestScan?.status ?? null;
  const running = latestStatus === 'running';
  const polling = running || awaitingResult;
  const busy = isPending || running || awaitingResult;

  useEffect(() => {
    if (!polling) return;
    let attempts = 0;
    const timer = window.setInterval(() => {
      attempts += 1;
      // 兜底：后端未生成新的批次时最多轮询 5 分钟
      if (attempts > 100 && !running) {
        setAwaitingResult(false);
        return;
      }
      void refetch();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [polling, running, refetch]);

  useEffect(() => {
    if (!awaitingResult || !latestScan) return;
    if (latestScan.status === 'running') return;
    if (latestScan.id === baselineScanId.current) return;
    setAwaitingResult(false);
    if (latestScan.status === 'success') {
      toast.success('点检完成');
    } else {
      toast.error('点检失败，请查看失败原因');
    }
  }, [awaitingResult, latestScan]);

  const handleScan = useCallback((payload: InspectionScope): void => {
    baselineScanId.current = latestScanId;
    setAwaitingResult(true);
    startScan(
      payload,
      {
        onSuccess: (result) => {
          updateScopeOpen(false);
          toast.success((result.alreadyRunning ? '已有点检正在进行' : '已开始点检') + (result.scanId ? ' · ' + result.scanId.slice(0, 8) : ''));
          if (result.alreadyRunning) setAwaitingResult(false);
        },
        onError: (mutationError: unknown) => {
          setAwaitingResult(false);
          toast.error(getApiErrorMessage(mutationError, '点检启动失败，请稍后重试'));
        },
      },
    );
  }, [latestScanId, startScan, updateScopeOpen]);

  const isEmpty = !latestScan;
  const latest = useLatestScan().data;
  const changed = latest && (latest.id !== latestScanId || latest.status !== latestStatus);
  useEffect(() => {
    if (changed && !isLoading) void refetch();
  }, [changed, isLoading, refetch, latest?.id, latest?.status]);

  const handleSelectionChange = useCallback((nextScope: InspectionScope, labels: string[]): void => {
    setSelectedScope(nextScope);
    setSelectedTables(labels);
  }, []);

  if (scope?.kind === 'none') {
    return (
      <div className="mx-auto w-full max-w-[1440px] space-y-4 p-4 sm:p-6">
        <PageHeader
          title="点检工作台"
          description="最近一次点检结果与待处理问题"
        />
        <ScopeBadge scope={scope} />
        <EmptyBlock
          icon={CircleAlert}
          title="数据范围未匹配到部门"
          description={scope.warning ?? '请联系管理员完善人员映射后刷新页面。'}
        />
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-5 px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
      {!admin && <PageHeader title="点检工作台" />}
      {admin && (
        <ScanControlPanel
          busy={busy}
          mode={mode}
          latestScan={latestScan}
          selectedScope={selectedScope}
          selectedTables={selectedTables}
          onOpenScan={() => setScopeOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      )}
      {scope?.kind !== 'all' && <ScopeBadge scope={scope} />}
      {mode === 'stopped' && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-status-block/30 bg-status-block/8 px-4 py-2.5 text-[12px] text-status-block">
          <CircleAlert className="size-4 shrink-0" />
          <span className="font-medium">点检与通知已暂停。</span>
          <Link to="/runtime" className="underline underline-offset-2">前往运行环境恢复</Link>
        </div>
      )}
      {isLoading ? (
        <ScanSkeleton />
      ) : isError || !data ? (
        <SectionCard>
          <EmptyBlock
            icon={CircleAlert}
            title="点检数据加载失败"
            description={getApiErrorMessage(error, '点检数据加载失败，请稍后重试')}
            compact
            action={
              <Button variant="outline" size="sm" onClick={() => void refetch()}>
                重试
              </Button>
            }
          />
        </SectionCard>
      ) : (
        <div className="rise space-y-4">
          {isEmpty && busy ? (
            <div role="status" className="flex items-center gap-3 rounded-2xl border border-border bg-card p-5 text-[13px] text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin text-primary" />正在点检，完成后将显示本批结果。
            </div>
          ) : isEmpty ? (
            <EmptyBlock
              icon={ScanLine}
              title="还没有点检记录"
              description={admin ? '点击「开始点检」选择数据表和范围，可先只读预览。' : '点检完成后将在这里显示结果。'}
            />
          ) : (
            <Report data={data} busy={busy} />
          )}
          {admin && latestStatus === 'success' && data.kpi.rowsChecked > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs text-muted-foreground">送达记录按整批结果展示。</p>
              <DeliveryPanel scanId={latestScanId} load={deliveryStatus} retry={retryDelivery} />
            </div>
          )}
        </div>
      )}

      {admin && <ScanScopeDialog open={scopeOpen || (fromBot && !busy)}
        onOpenChange={open => updateScopeOpen(open)} pending={isPending}
        initialScope={selectedScope} onSelectionChange={handleSelectionChange}
        onConfirm={handleScan} onConfigure={() => { updateScopeOpen(false); setSettingsOpen(true); }} />}
      <SettingsSheet open={settingsOpen} onOpenChange={setSettingsOpen} />
    </div>
  );
};

export default ScanPage;

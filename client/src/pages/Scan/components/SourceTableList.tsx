import { useRuntime } from '@client/src/components/Runtime';
import { useState } from 'react';
import { Ban, Copy, Database, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { copyFieldNames, isMappingCopy } from '@shared/source-copy';
import { toast } from 'sonner';

import EmptyBlock from '@client/src/components/biz/EmptyBlock';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@client/src/components/ui/alert-dialog';
import { Button } from '@client/src/components/ui/button';
import { Switch } from '@client/src/components/ui/switch';
import {
  useCreateSourceTable,
  useRemoveSourceTable,
  useReplaceSourceTable,
  useRetireSourceTable,
  useUpdateSourceTable,
} from '@client/src/hooks/useInspection';
import { getApiErrorMessage } from '@client/src/lib/api-error';
import { cn } from '@client/src/lib/utils';
import { formatCount, formatDateTime } from '@client/src/utils/format';
import {
  SOURCE_TABLE_STATUS_LABELS,
  type SourceTableReplaceRequest,
  type SourceTableRow,
} from '@shared/api.interface';

import SourceCheck from './SourceCheck';
import AddSourceTableDialog from './AddSourceTableDialog';

interface SourceTableListProps {
  sources: SourceTableRow[];
}

const statusStyle: Record<SourceTableRow['status'], string> = {
  ready: 'border-status-pass/35 bg-status-pass/10 text-status-pass',
  pending: 'border-status-warn/35 bg-status-warn/10 text-status-warn',
  removed: 'border-border bg-muted text-muted-foreground',
};

function InspectionStatus({ source }: { source: SourceTableRow }) {
  const latest = source.lastInspection;
  const success = latest?.lastSuccess;
  return (
    <div className="space-y-1 text-[11px] leading-4 text-muted-foreground">
      {latest ? (
        <p title={latest.scanId}>
          {latest.scoped ? '范围点检' : '全表点检'} · 任务 {latest.scanId.slice(0, 8)} · {formatDateTime(latest.startedAt)} 启动
          {latest.status === 'failed' ? <span className="text-status-block"> · 失败，{latest.errorMessage}</span>
            : latest.status === 'running' ? ' · 点检中' : ' · 已完成'}
        </p>
      ) : <p>{source.recordCount || source.syncedAt ? '仅有历史缓存，无法核实最近点检范围' : '当前环境尚无该表点检记录'}</p>}
      {success && <p title={success.scanId}>
        {latest?.status === 'success' ? '本次' : '上次成功'}{success.scoped ? '范围点检' : '全表点检'} · 读取 {formatCount(success.rowsRead)} 行 ·
        已查 <span className="tnum font-medium text-foreground">{formatCount(success.rowsChecked)}</span> 行 · {formatDateTime(success.finishedAt)} 完成
      </p>}
      <p>当前环境累计缓存 {formatCount(source.recordCount)} 条{source.syncedAt ? ' · 最近更新 ' + formatDateTime(source.syncedAt) : ''}</p>
    </div>
  );
}

const SourceTableList = ({ sources }: SourceTableListProps) => {
  const {admin, mode, revision}=useRuntime();
  const createMutation = useCreateSourceTable();
  const updateMutation = useUpdateSourceTable();
  const removeMutation = useRemoveSourceTable();
  const replaceMutation = useReplaceSourceTable();
  const retireMutation = useRetireSourceTable();
  const [dialogOpen, setDialogOpen] = useState<boolean>(false);
  const [template, setTemplate] = useState<ReturnType<typeof copyFieldNames> | null>(null);
  const [removing, setRemoving] = useState<SourceTableRow | null>(null);
  const [replacing, setReplacing] = useState<SourceTableRow | null>(null);
  const [retiring, setRetiring] = useState<SourceTableRow | null>(null);

  const handleToggle = (source: SourceTableRow, enabled: boolean): void => {
    updateMutation.mutate(
      { id: source.id, payload: { enabled } },
      {
        onSuccess: () =>
          toast.success(!enabled ? '已停用，下次点检不再扫描' : isMappingCopy(source.key)
            ? '已启用，仅可在灰度手动选择，禁止推送' : '已启用，下次点检生效'),
        onError: (error) => toast.error(getApiErrorMessage(error, '保存失败，请稍后重试')),
      },
    );
  };

  const handleRemove = (): void => {
    if (!removing) return;
    removeMutation.mutate(removing.id, {
      onSuccess: () => {
        toast.success('已删除');
        setRemoving(null);
      },
      onError: (error) => toast.error(getApiErrorMessage(error, '删除失败，请稍后重试')),
    });
  };

  const handleReplace = (payload: SourceTableReplaceRequest): void => {
    if (!replacing) return;
    const target = replacing;
    const remapped = Boolean(payload.tableId) && payload.tableId === target.tableId;
    replaceMutation.mutate(
      { id: target.id, payload },
      {
        onSuccess: (result) => {
          if (remapped) {
            toast.success('已重新映射字段，问题与快照保持不变');
          } else {
            toast.success(
              result.scanId
                ? `已替换，旧表 ${result.closedIssues} 条未结问题已关闭，正在首扫`
                : `已替换，旧表 ${result.closedIssues} 条未结问题已关闭`,
            );
          }
          setReplacing(null);
        },
        onError: (error) => toast.error(getApiErrorMessage(error, '替换失败，请稍后重试')),
      },
    );
  };

  const handleRetire = (): void => {
    if (!retiring) return;
    retireMutation.mutate(retiring.id, {
      onSuccess: (result) => {
        toast.success(`已下线，${result.closedIssues} 条未结问题已关闭`);
        setRetiring(null);
      },
      onError: (error) => toast.error(getApiErrorMessage(error, '下线失败，请稍后重试')),
    });
  };

  const saving =
    !admin || createMutation.isPending ||
    updateMutation.isPending ||
    replaceMutation.isPending ||
    retireMutation.isPending;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] leading-4 text-muted-foreground">
          可同时保存多张表。每次点检前选择要检查的表；停用会保留历史。
        </p>
        <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => { setTemplate(null); setDialogOpen(true); }}>
          <Plus />
          新增表格
        </Button>
      </div>

      {sources.length === 0 ? (
        <EmptyBlock
          compact
          icon={Database}
          title="尚未接入点检表格"
          description="粘贴一个多维表格链接即可接入货品建档申请表。"
        />
      ) : (
        <ul className="divide-y divide-border/60">
          {sources.map((source) => (
            <li key={source.id} className="space-y-1 py-3 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-[13px] leading-5 font-medium text-foreground">
                      {source.name}
                    </p>
                    <span
                      className={cn(
                        'inline-flex items-center rounded-sm border px-1.5 py-px text-[11px] leading-4',
                        statusStyle[source.status],
                      )}
                    >
                      {SOURCE_TABLE_STATUS_LABELS[source.status]}
                    </span>
                  </div>
                  <p className="rule-mono text-[11px] leading-4 text-muted-foreground">
                    {source.tableId}
                  </p>
                  <p className="break-words text-[12px] leading-4 text-muted-foreground">
                    字段映射：{source.fieldMapping}
                  </p>
                  {isMappingCopy(source.key) && source.status === 'ready' && (
                    <p className="text-xs text-muted-foreground">
                      独立配置 · {source.enabled ? '已启用' : '已停用，可先只读核验'} · 仅灰度手动点检，不发送通知
                    </p>
                  )}
                  <InspectionStatus source={source} />
                </div>
                <div className="flex flex-wrap items-center justify-end gap-1.5">
                  {admin && mode === 'gray' && source.status === 'ready' && (
                    <Button type="button" variant="outline" size="sm" disabled={saving}
                      onClick={() => { setTemplate(copyFieldNames(source)); setDialogOpen(true); }}>
                      <Copy />复制字段映射
                    </Button>
                  )}
                  {source.status === 'ready' || source.status === 'removed' ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={saving || (isMappingCopy(source.key) && mode !== 'gray')}
                      onClick={() => setReplacing(source)}
                    >
                      <RefreshCw />
                      编辑映射
                    </Button>
                  ) : null}
                  {source.status === 'ready' ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={saving || (isMappingCopy(source.key) && mode !== 'gray')}
                      onClick={() => setRetiring(source)}
                    >
                      <Ban />
                      下线
                    </Button>
                  ) : null}
                  <Switch
                    checked={source.enabled && source.status === 'ready'}
                    onCheckedChange={(next: boolean) => handleToggle(source, next)}
                    disabled={saving || source.status !== 'ready' || (isMappingCopy(source.key) && mode !== 'gray')}
                    aria-label={`启用 ${source.name}`}
                  />
                  {source.status === 'pending' ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`删除 ${source.name}`}
                      disabled={!admin} onClick={() => setRemoving(source)}
                    >
                      <Trash2 />
                    </Button>
                  ) : null}
                </div>
              </div>
              {admin && <SourceCheck key={JSON.stringify([revision, source])} source={source}
                disabled={saving || mode==='stopped' || (source.scope==='unavailable' &&
                  !(isMappingCopy(source.key) && mode==='gray' && source.status==='ready' && !source.enabled)) ||
                  (mode!=='gray' && source.scope!=='formal')} />}
            </li>
          ))}
        </ul>
      )}

      {dialogOpen && <AddSourceTableDialog
        open={dialogOpen}
        template={template}
        configuredTables={sources.map(item => item.tableId)}
        pending={createMutation.isPending}
        onOpenChange={open => { setDialogOpen(open); if (!open) setTemplate(null); }}
        onCreate={(payload) =>
          createMutation.mutate(payload, {
            onSuccess: () => {
              toast.success(payload.copyMapping ? '已保存独立配置，当前停用。请先只读核验，再手动启用。' : '已接入，下次点检生效');
              setTemplate(null);
              setDialogOpen(false);
            },
            onError: (error) => toast.error(getApiErrorMessage(error, '保存失败，请稍后重试')),
          })
        }
      />}

      <AddSourceTableDialog
        open={Boolean(replacing)}
        mode="replace"
        source={replacing}
        pending={replaceMutation.isPending}
        onOpenChange={(open: boolean) => {
          if (!open) setReplacing(null);
        }}
        onReplace={handleReplace}
      />

      <AlertDialog
        open={Boolean(retiring)}
        onOpenChange={(open: boolean) => (open ? undefined : setRetiring(null))}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>下线「{retiring?.name ?? ''}」</AlertDialogTitle>
            <AlertDialogDescription>
              下线后该表不再参与点检，其未结问题将自动关闭，历史记录保留可查；接入信息会保留，后续可用「编辑映射」重新接入。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={handleRetire} disabled={retireMutation.isPending}>
              下线
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={Boolean(removing)}
        onOpenChange={(open: boolean) => (open ? undefined : setRemoving(null))}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除表格配置</AlertDialogTitle>
            <AlertDialogDescription>
              将删除「{removing?.name ?? ''}」的接入配置，不影响源表数据。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={handleRemove} disabled={removeMutation.isPending}>
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default SourceTableList;

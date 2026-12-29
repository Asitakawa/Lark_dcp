import { useEffect, useState } from 'react';
import { RotateCcw, Save } from 'lucide-react';
import { toast } from 'sonner';

import { SectionCard } from '@client/src/components/biz/Cards';
import { useRuntime } from '@client/src/components/Runtime';
import { Button } from '@client/src/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from '@client/src/components/ui/select';
import { Skeleton } from '@client/src/components/ui/skeleton';
import { useGrayBotSource, useUpdateGrayBotSource } from '@client/src/hooks/useInspection';
import { getApiErrorMessage } from '@client/src/lib/api-error';
import { cn } from '@client/src/lib/utils';
import { SOURCE_TABLE_STATUS_LABELS } from '@shared/api.interface';

const GrayBotSourceCard = () => {
  const { mode } = useRuntime();
  const query = useGrayBotSource();
  const update = useUpdateGrayBotSource();
  const [draft, setDraft] = useState<string>('');
  const data = query.data;

  useEffect(() => {
    setDraft(data?.selectedKey ?? '');
  }, [data?.selectedKey]);

  if (query.isLoading) {
    return (
      <SectionCard title="灰度机器人默认表" description="用于菜单「开始点检」和私聊「点检」">
        <div className="space-y-3">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-8 w-full max-w-sm" />
          <Skeleton className="h-4 w-3/4" />
        </div>
      </SectionCard>
    );
  }

  if (query.isError || !data) {
    return (
      <SectionCard title="灰度机器人默认表" description="用于菜单「开始点检」和私聊「点检」">
        <p role="alert" className="text-[13px] leading-5 text-destructive">
          {getApiErrorMessage(query.error, '无法读取灰度机器人默认表设置。')}
        </p>
        <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => void query.refetch()}>
          重试
        </Button>
      </SectionCard>
    );
  }

  const selectedOption = data.options.find((option) => option.key === draft);
  const saving = update.isPending;
  const disabled = saving || mode === 'stopped';
  const statusLabel = data.effectiveReason && data.effectiveStatus === 'ready' && data.effectiveEnabled ? '不可用' : data.effectiveStatus === 'missing'
    ? '未接入'
    : data.effectiveStatus === 'ready' && data.effectiveEnabled && !data.effectiveReason
      ? SOURCE_TABLE_STATUS_LABELS.ready
      : data.effectiveStatus === 'removed'
        ? SOURCE_TABLE_STATUS_LABELS.removed
        : data.effectiveStatus === 'pending'
          ? SOURCE_TABLE_STATUS_LABELS.pending
          : !data.effectiveEnabled ? '已停用' : SOURCE_TABLE_STATUS_LABELS[data.effectiveStatus];
  const statusTone = data.effectiveStatus === 'ready' && data.effectiveEnabled && !data.effectiveReason
    ? 'border-status-pass/35 bg-status-pass/10 text-status-pass'
    : 'border-status-warn/35 bg-status-warn/10 text-status-warn';

  const handleSave = (): void => {
    if (!selectedOption) {
      toast.error('请选择已启用且已就绪的测试表或正式表');
      return;
    }
    update.mutate(
      { tableKey: selectedOption.key },
      {
        onSuccess: () => toast.success('已保存灰度机器人默认表'),
        onError: (error) => toast.error(getApiErrorMessage(error, '保存失败，请稍后重试')),
      },
    );
  };

  const handleReset = (): void => {
    update.mutate(
      { tableKey: null },
      {
        onSuccess: () => {
          setDraft('');
          toast.success('已恢复默认：灰度机器人使用测试表');
        },
        onError: (error) => toast.error(getApiErrorMessage(error, '恢复默认失败，请稍后重试')),
      },
    );
  };

  return (
    <SectionCard
      title="灰度机器人默认表"
      description="用于菜单「开始点检」和私聊「点检」"
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-border bg-muted/30 px-3 py-2.5">
          <div className="min-w-0">
            <p className="text-[11px] leading-4 text-muted-foreground">当前有效表</p>
            <p className="break-words text-[13px] leading-5 font-medium text-foreground">
              {data.effectiveName}
            </p>
          </div>
          <span className={cn('inline-flex items-center rounded-sm border px-1.5 py-px text-[11px] leading-4', statusTone)}>
            {statusLabel}
          </span>
          {data.effectiveReason && (
            <p role="status" className="w-full text-[11px] leading-4 text-status-warn">
              当前状态：{data.effectiveReason}
            </p>
          )}
        </div>

        <div className="flex w-full flex-wrap items-end gap-2">
          <div className="w-full min-w-0 space-y-1 sm:w-auto max-w-full sm:flex-1">
            <label htmlFor="gray-bot-source" className="block text-[12px] leading-4 text-muted-foreground">
              选择默认表
            </label>
            <Select
              value={selectedOption ? draft : ''}
              disabled={disabled || data.options.length === 0}
              onValueChange={setDraft}
            >
              <SelectTrigger id="gray-bot-source" size="sm" className="w-full min-w-0 sm:w-96 max-w-full sm:!w-full" aria-label="灰度机器人默认表">
                <span className="truncate text-[13px]">
                  {selectedOption ? selectedOption.name : data.options.length ? '选择要使用的数据表' : '当前没有可选表'}
                </span>
              </SelectTrigger>
              <SelectContent>
                {data.options.map((option) => (
                  <SelectItem key={option.key} value={option.key}>
                    {option.name}（{option.key} · {option.scope === 'formal' ? '正式表' : '测试表'}只读）
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button
            type="button"
            size="sm"
            disabled={disabled || !selectedOption || draft === (data.selectedKey ?? '')}
            onClick={handleSave}
          >
            <Save />
            保存
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || !data.selectedKey}
            onClick={handleReset}
          >
            <RotateCcw />
            恢复默认
          </Button>
        </div>

        {update.isError && (
          <p role="alert" className="text-[12px] leading-4 text-destructive">
            {getApiErrorMessage(update.error, '保存失败，请稍后重试')}
          </p>
        )}

        <p className="text-[11px] leading-5 text-muted-foreground">
          未指定时使用测试表。目标表失效会停止点检，不影响定时任务和其他环境。
        </p>
      </div>
    </SectionCard>
  );
};

export default GrayBotSourceCard;

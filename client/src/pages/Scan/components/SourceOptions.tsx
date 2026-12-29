import { useMutation } from '@tanstack/react-query';
import { previewDicts } from '@client/src/api/inspection';
import { DictionaryComparison } from './DictionaryComparison';
import { useRuntime } from '../../../components/Runtime';
import { useEffect, useState } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';

import { SectionCard } from '@client/src/components/biz/Cards';
import { Button } from '@client/src/components/ui/button';
import { Input } from '@client/src/components/ui/input';
import { Skeleton } from '@client/src/components/ui/skeleton';
import { useSettings, useSyncDicts, useUpdateSettings } from '@client/src/hooks/useInspection';
import { getApiErrorMessage } from '@client/src/lib/api-error';
import { formatCount, formatDateTime } from '@client/src/utils/format';
import type { SettingsUpdateRequest } from '@shared/api.interface';

export default function SourceOptions({panel}: {panel: 'dictionary' | 'link'}) {
  const {mode, admin, role} = useRuntime();
  const settingsQuery = useSettings();
  const updateSettings = useUpdateSettings();
  const syncDicts = useSyncDicts();
  const dictPreview = useMutation({ mutationFn: previewDicts, retry: false });
  const candidate = dictPreview.data;
  const [originDraft, setOriginDraft] = useState('');
  const settings = settingsQuery.data;

  useEffect(() => {
    setOriginDraft(settings?.baseWebOrigin ?? '');
  }, [settings?.baseWebOrigin]);

  if (settingsQuery.isLoading) {
    return (
      <div className="space-y-3 px-5 py-4">
        {Array.from({ length: 3 }).map((_, index) => (
          <div key={index} className="space-y-2 rounded-lg border border-border bg-card p-4">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        ))}
      </div>
    );
  }

  if (settingsQuery.isError || !settings) {
    return (
      <div className="flex flex-col items-center gap-2 px-5 py-14 text-center">
        <AlertCircle className="size-5 text-status-block" />
        <p className="text-[14px] leading-5 font-medium text-foreground">数据源设置加载失败</p>
        <p className="max-w-sm text-[13px] leading-5 text-muted-foreground">
          {getApiErrorMessage(settingsQuery.error, '请稍后重试。')}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-1"
          onClick={() => void settingsQuery.refetch()}
        >
          重试
        </Button>
      </div>
    );
  }

  if (!admin) return null;
  const saving = updateSettings.isPending;

  const handleUpdate = (payload: SettingsUpdateRequest): void => {
    updateSettings.mutate(payload, {
      onSuccess: () => toast.success('已保存'),
      onError: (error) => toast.error(getApiErrorMessage(error, '保存失败，请稍后重试')),
    });
  };

  const handleSyncDicts = (): void => {
    if (!candidate?.changed) return;
    syncDicts.mutate({ currentHash: candidate.currentHash, candidateHash: candidate.candidateHash }, {
      onSettled: () => dictPreview.reset(),
      onSuccess: (result) =>
        toast.success(
          `已采用新版字典，未发起点检。IP ${result.ip} 条 / 地区 ${result.region} 条 / 赋码 ${result.code} 条`,
        ),
      onError: (error) => toast.error(getApiErrorMessage(error, '同步字典失败，请稍后重试')),
    });
  };

  return (
    <div className="min-w-0">
      {panel === 'dictionary' ? (
      <SectionCard
        title="字典"
        description="校验所用的三份字典与版本"
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={syncDicts.isPending || dictPreview.isPending || mode === 'stopped'}
            onClick={() => dictPreview.mutate()}
          >
            <RefreshCw className={dictPreview.isPending ? 'animate-spin' : undefined} />
            {dictPreview.isPending ? '读取中…' : '预览字典变更'}
          </Button>
        }
      >
        {dictPreview.isError && <p role="alert" className="mb-3 text-xs text-destructive">{getApiErrorMessage(dictPreview.error, '读取失败，原字典未变。')}</p>}
        {candidate && <section className="mb-3 space-y-2 rounded-lg border bg-muted/30 p-3 text-xs leading-5">
          <b>{candidate.changed ? '核对候选字典' : '字典内容一致，无需更新'}</b>
          <p className="break-all text-muted-foreground">{candidate.currentHash.slice(0, 12)} → {candidate.candidateHash.slice(0, 12)}</p>
          {(['ip', 'region', 'code'] as const).map(key => <p key={key}>
            {{ ip: 'IP', region: '地区', code: '赋码' }[key]}　{candidate.current[key]} → {candidate.candidate[key]} 条，新增 {candidate.diff[key].added}，删除 {candidate.diff[key].removed}，变更 {candidate.diff[key].changed}
            {(candidate.skipped?.[key] ?? 0) > 0 ? `，忽略${{ ip: '完全空白占位行', region: '完全空白占位行', code: '无编码记录' }[key]} ${candidate.skipped[key]} 条` : ''}
          </p>)}
          {candidate.changed && mode !== 'stopped' && <DictionaryComparison currentHash={candidate.currentHash} candidateHash={candidate.candidateHash} />}
          <p>采用后，各环境下次点检使用新字典。既有报告保持原样。</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={syncDicts.isPending} onClick={() => dictPreview.reset()}>关闭预览</Button>
            {candidate.changed && role === 'super' && <Button size="sm" disabled={syncDicts.isPending || mode === 'stopped'} onClick={handleSyncDicts}>
              {syncDicts.isPending ? '正在复核…' : '确认采用新版字典'}
            </Button>}
            {candidate.changed && role !== 'super' && <p>由超级管理员确认采用。</p>}
          </div>
        </section>}
        {settings.dicts.length === 0 ? (
          <p className="py-4 text-center text-[12px] leading-4 text-muted-foreground">
            暂无字典状态
          </p>
        ) : (
          <ul className="divide-y divide-border/60">
            {settings.dicts.map((dict) => (
              <li
                key={dict.key}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5 first:pt-0 last:pb-0"
              >
                <span className="text-[13px] leading-5 text-foreground">{dict.name}</span>
                <span className="flex items-center gap-3">
                  <span className="tnum text-[13px] leading-5 text-foreground">
                    {formatCount(dict.count)} 条
                  </span>
                  <span className="tnum text-[11px] leading-4 text-muted-foreground">
                    {formatDateTime(dict.syncedAt)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 border-t border-border/60 pt-2 text-[11px] leading-4 text-muted-foreground">
          上次同步 <span className="tnum">{formatDateTime(settings.lastDictSyncAt)}</span>
          {' · '}版本 {settings.dicts[0]?.hash?.slice(0, 12) || '未获取'}。字典更新不会启动点检或发送消息。
        </p>
      </SectionCard>
      ) : (
      <SectionCard
        title="多维表格跳转"
        description="粘贴一次 Base 链接，违规记录可一键打开源表记录"
        actions={
          settings.baseWebOrigin ? (
            <span className="rule-mono text-[11px] leading-4 text-muted-foreground">
              {settings.baseWebOrigin}
            </span>
          ) : null
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={originDraft}
            onChange={(event) => setOriginDraft(event.target.value)}
            placeholder="粘贴任一多维表格链接，如 https://xxx.feishu.cn/base/..."
            className="h-9 w-full text-[13px] sm:max-w-[320px]"
            aria-label="多维表格链接"
          />
          <Button
            type="button"
            size="sm"
            disabled={saving}
            onClick={() => handleUpdate({ baseWebOrigin: originDraft.trim() })}
          >
            {saving ? '保存中…' : '保存'}
          </Button>
          {settings.baseWebOrigin ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={saving}
              onClick={() => handleUpdate({ baseWebOrigin: '' })}
            >
              清除
            </Button>
          ) : null}
        </div>
        <p className="mt-2 text-[11px] leading-4 text-muted-foreground">
          未配置时各页面的跳转入口为置灰状态；飞书不支持链接定位到列，打开后请按提示的字段名查看。
        </p>
      </SectionCard>
      )}

    </div>
  );
};

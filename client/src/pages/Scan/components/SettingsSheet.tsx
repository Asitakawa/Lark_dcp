import { useMutation } from '@tanstack/react-query';
import { previewDicts } from '@client/src/api/inspection';
import { DictionaryComparison } from './DictionaryComparison';
import { useRuntime } from '../../../components/Runtime';
import { useEffect, useState, type ReactNode } from 'react';
import { AlertCircle, RefreshCw, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';

import { SectionCard } from '@client/src/components/biz/Cards';
import { Button } from '@client/src/components/ui/button';
import { Input } from '@client/src/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@client/src/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@client/src/components/ui/sheet';
import { Skeleton } from '@client/src/components/ui/skeleton';
import { Switch } from '@client/src/components/ui/switch';
import { useBotTest, useSettings, useSyncDicts, useUpdateSettings } from '@client/src/hooks/useInspection';
import { getApiErrorMessage } from '@client/src/lib/api-error';
import { formatCount, formatDateTime } from '@client/src/utils/format';
import type { SettingsUpdateRequest } from '@shared/api.interface';

import ResultRecipients from '../../../components/ResultRecipients';
import SourceTableList from './SourceTableList';

interface SettingsSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const TIME_OPTIONS = ['08:00', '08:30', '09:00', '18:00'];
const FOLLOWUP_TIME_OPTIONS = ['08:30', '09:00', '09:30', '10:00', '14:00', '18:00'];

const SettingRow = ({
  title,
  hint,
  control,
}: {
  title: string;
  hint?: string;
  control: ReactNode;
}) => (
  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border/60 py-2.5 first:pt-0 last:border-0 last:pb-0">
    <div className="min-w-0">
      <p className="text-[13px] leading-5 font-medium text-foreground">{title}</p>
      {hint ? <p className="text-[11px] leading-4 text-muted-foreground">{hint}</p> : null}
    </div>
    <div className="shrink-0">{control}</div>
  </div>
);

const SettingsBody = () => {
  const {mode,admin,role} = useRuntime();
  const settingsQuery = useSettings();
  const updateSettings = useUpdateSettings();
  const syncDicts = useSyncDicts();
  const dictPreview = useMutation({ mutationFn: previewDicts, retry: false });
  const candidate = dictPreview.data;
  const botTest = useBotTest();
  const [originDraft, setOriginDraft] = useState<string>('');
  const [daysDraft, setDaysDraft] = useState<string>('');

  const settings = settingsQuery.data;
  const followupDays = settings?.followupDays;

  useEffect(() => {
    setOriginDraft(settings?.baseWebOrigin ?? '');
  }, [settings?.baseWebOrigin]);

  useEffect(() => {
    if (followupDays === undefined) return;
    setDaysDraft(String(followupDays));
  }, [followupDays]);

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
        <p className="text-[14px] leading-5 font-medium text-foreground">点检设置加载失败</p>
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

  if (!admin) return <div className="space-y-5 overflow-y-auto p-5 text-sm leading-7">
    <SectionCard title="点检设置 · 只读">
      <p>定时点检　{settings.scheduleEnabled?settings.scheduleTime:'已关闭'}</p>
      <p>自动催办　{settings.followupEnabled?settings.followupTime:'已关闭'} · {settings.followupDays} 天超期</p>
      <p>机器人推送　{settings.feishuNotifyEnabled && settings.bot.enabled?'已开启':'已关闭'}</p>
      <p>{mode==='prod'?'生产由管理员发起，按负责人分发':mode==='stopped'?'当前已暂停':'个人点检只通知发起人'}</p>
    </SectionCard>
    <SectionCard title="点检表格">{settings.dataSources.map(s=><p key={s.id}>{s.name} · {s.enabled?'已开启':'未开启'}</p>)}</SectionCard>
    <SectionCard title="字典与标准">{settings.dicts.map(d=><p key={d.key}>{d.name} · {d.count} 条</p>)}<p>{settings.standardVersion}</p></SectionCard>
  </div>;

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

  const followupTimeOptions = FOLLOWUP_TIME_OPTIONS.includes(settings.followupTime)
    ? FOLLOWUP_TIME_OPTIONS
    : [...FOLLOWUP_TIME_OPTIONS, settings.followupTime].sort();

  const commitFollowupDays = (): void => {
    const parsed = Number.parseInt(daysDraft, 10);
    if (Number.isNaN(parsed) || parsed < 1 || parsed > 365) {
      setDaysDraft(String(settings.followupDays));
      toast.error('超期天数需为 1–365 之间的整数');
      return;
    }
    if (parsed === settings.followupDays) return;
    handleUpdate({ followupDays: parsed });
  };
  return (
    <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
      <SectionCard title="定时与推送" description="改动即保存，下次点检按此配置执行">
        <SettingRow
          title="定时点检"
          hint="灰度定时仍只查测试表，手动点检可另选表；机器人默认表在数据源管理配置"
          control={
            <Switch
              checked={settings.scheduleEnabled}
              disabled={saving || mode==='stopped'}
              aria-label="定时点检"
              onCheckedChange={(checked: boolean) => handleUpdate({ scheduleEnabled: checked })}
            />
          }
        />
        {settings.scheduleInfo && (
          <div className="space-y-1 rounded-md border bg-muted/30 p-3 text-xs leading-5">
            <div className="flex items-center justify-between">
              <strong>自动点检 · {settings.scheduleInfo.status}</strong>
              <button type="button" className="text-primary" onClick={()=>void settingsQuery.refetch()}>刷新状态</button>
            </div>
            <p>下次计划（北京时间）　{settings.scheduleInfo.next}</p>
            <p>最近调度　{settings.scheduleInfo.tick}</p>
            {settings.scheduleInfo.detail && <p className="text-amber-700">{settings.scheduleInfo.detail}</p>}
            <p className="text-muted-foreground">妙搭每半小时检查一次。失败或任务冲突时，当天后续调度会自动补检。</p>
          </div>
        )}
        <SettingRow
          title="执行时刻"
          hint="北京时间"
          control={
            <Select
              value={settings.scheduleTime}
              disabled={saving}
              onValueChange={(value: string) => handleUpdate({ scheduleTime: value })}
            >
              <SelectTrigger size="sm" className="tnum w-28" aria-label="定时点检执行时刻">
                <SelectValue placeholder="选择时刻" />
              </SelectTrigger>
              <SelectContent>
                {TIME_OPTIONS.map((time) => (
                  <SelectItem key={time} value={time} className="tnum">
                    {time}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        />
        <SettingRow
          title="飞书推送"
          hint="关闭后仍生成通知记录，但不实际发送"
          control={
            <Switch
              checked={settings.feishuNotifyEnabled}
              disabled={saving || mode==='stopped'}
              aria-label="飞书推送"
              onCheckedChange={(checked: boolean) =>
                handleUpdate({ feishuNotifyEnabled: checked })
              }
            />
          }
        />
      </SectionCard>

      <ResultRecipients />
      <SectionCard
        title="整改催办"
        description="按部门汇总未结问题，超期后每日推送，也可在台账一键催办"
      >
        <SettingRow
          title="超期天数"
          hint="首次发现超过该天数的未结问题计为超期（1–365 天）"
          control={
            <Input
              value={daysDraft}
              disabled={saving}
              inputMode="numeric"
              aria-label="超期天数"
              className="tnum h-8 w-20 text-center"
              onChange={(event) => setDaysDraft(event.target.value)}
              onBlur={commitFollowupDays}
              onKeyDown={(event) => {
                if (event.key === 'Enter') commitFollowupDays();
              }}
            />
          }
        />
        <SettingRow
          title="自动提醒时刻"
          hint="每日点检后到点向负责人推送部门超期整改卡片（北京时间）"
          control={
            <Select
              value={settings.followupTime}
              disabled={saving}
              onValueChange={(value: string) => handleUpdate({ followupTime: value })}
            >
              <SelectTrigger size="sm" className="tnum w-28" aria-label="整改催办时刻">
                <SelectValue placeholder="选择时刻" />
              </SelectTrigger>
              <SelectContent>
                {followupTimeOptions.map((time) => (
                  <SelectItem key={time} value={time} className="tnum">
                    {time}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          }
        />
        <SettingRow
          title="整改催办"
          hint="关闭后不自动推送超期卡片，手动催办仍可用"
          control={
            <Switch
              checked={settings.followupEnabled}
              disabled={saving || mode!=='prod'}
              aria-label="整改催办"
              onCheckedChange={(checked: boolean) =>
                handleUpdate({ followupEnabled: checked })
              }
            />
          }
        />
      </SectionCard>

      <SectionCard title="机器人测试" description="验证当前账号的私聊接收能力"
        actions={<Button type="button" variant="outline" size="sm" disabled={botTest.isPending}
          onClick={() => botTest.mutate(undefined, {
            onSuccess: (result) => result.success ? toast.success('已向当前账号发送测试消息')
              : toast.error(result.errorMessage ?? '测试发送未成功，请核对发送记录后再试'),
            onError: (error) => toast.error(getApiErrorMessage(error, '发送结果未知，请核对记录后再试')),
          })}>
          {botTest.isPending ? '发送中…' : '发送本人测试通知'}
        </Button>}>
        <div className="flex items-start gap-2 rounded-md border border-status-warn/35 bg-status-warn/10 px-3 py-2">
          <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-status-warn" />
          <p className="text-[13px] leading-5 text-foreground">
            测试消息仅发给当前账号，不会发送给结果通知人。
          </p>
        </div>
      </SectionCard>

      <SectionCard title="点检表格" description="启停参与点检的表格，字段映射按源表字段只读取值">
        <SourceTableList sources={settings.dataSources} />
      </SectionCard>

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

    </div>
  );
};

const SettingsSheet = ({ open, onOpenChange }: SettingsSheetProps) => (
  <Sheet open={open} onOpenChange={onOpenChange}>
    <SheetContent
      side="right"
      className="w-full max-w-[600px] gap-0 p-0 duration-200 data-[state=closed]:duration-200 data-[state=open]:duration-200 sm:max-w-[600px]"
    >
      <SheetHeader className="border-b border-border px-5 py-4 pr-12">
        <SheetTitle className="text-[16px] leading-6">点检设置</SheetTitle>
        <SheetDescription className="text-[12px] leading-5">
          点检表格、定时与推送、字典与多维表格跳转域名
        </SheetDescription>
      </SheetHeader>
      <SettingsBody />
    </SheetContent>
  </Sheet>
);

export default SettingsSheet;

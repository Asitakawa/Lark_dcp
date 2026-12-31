import { useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Bot, CalendarClock, PanelsTopLeft, Check, ChevronRight, CircleAlert, MessageSquare, RefreshCw, Send } from 'lucide-react';
import { toast } from 'sonner';
import { modes } from '@shared/runtime';
import type { BotEventStatus, SettingsPayload, SettingsUpdateRequest } from '@shared/api.interface';
import { useRuntime } from '../../components/Runtime';
import ResultRecipients from '../../components/ResultRecipients';
import PageHeader from '../../components/biz/PageHeader';
import { SectionCard } from '../../components/biz/Cards';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '../../components/ui/dialog';
import { Button } from '../../components/ui/button';
import { Switch } from '../../components/ui/switch';
import { useBotTest, useSettings, useUpdateSettings } from '../../hooks/useInspection';
import { getApiErrorMessage } from '../../lib/api-error';
import { formatDateTime } from '../../utils/format';
import { checkBotPreferences, type BotPreferences } from '@shared/bot-preferences';
import CardDesigner from './CardDesigner';
import GrayBotSourceCard from '../Scan/components/GrayBotSourceCard';

const tabs = [
  ['commands', '机器人点检', Bot], ['cards', '卡片定制', PanelsTopLeft], ['notifications', '结果通知', MessageSquare], ['schedule', '定时与催办', CalendarClock],
] as const;
const slots = Array.from({ length: 48 }, (_, i) => String(Math.floor(i / 2)).padStart(2, '0') + (i % 2 ? ':30' : ':00'));
type Change = { title: string; note: string; patch: SettingsUpdateRequest };
type Flag = 'botCommandsEnabled' | 'botEnabled' | 'botPushOnManual' | 'feishuNotifyEnabled' | 'scheduleEnabled' | 'followupEnabled';

function Row({ label, note, children }: {label: string; note?: string; children: ReactNode}) {
  return <div className="flex min-w-0 items-center justify-between gap-4 border-b border-border/80 py-3 first:pt-0 last:border-b-0 last:pb-0">
    <div className="min-w-0">
      <div className="text-[13px] font-medium">{label}</div>
      {note && <p className="mt-1 text-xs leading-5 text-muted-foreground">{note}</p>}
    </div>
    <div className="shrink-0">{children}</div>
  </div>;
}

function Signal({label, event}: {label: string; event?: BotEventStatus | null}) {
  return <Row label={label} note={event ? formatDateTime(event.at) : undefined}>
    <span className={'text-xs ' + (event?.warning ? 'text-status-warn' : event ? 'text-status-pass' : 'text-muted-foreground')}>
      {event?.label ?? '暂无记录'}
    </span>
  </Row>;
}

function TimeSelect({label, value, disabled, change}: {label: string; value: string; disabled: boolean; change: (value: string) => void}) {
  return <select aria-label={label} value={value} disabled={disabled} onChange={e=>change(e.target.value)}
    className="tnum h-9 rounded-md border border-input bg-card px-2 text-sm disabled:opacity-60">
    {[...new Set([...slots,value])].sort().map(t=><option key={t} value={t}>{t}</option>)}
  </select>;
}

function Days({value, disabled, save}: {value: number; disabled: boolean; save: (value: number) => void}) {
  const [draft, setDraft] = useState(String(value));
  const valid = /^\d{1,3}$/.test(draft) && Number(draft)>=1 && Number(draft)<=365;
  return <form className="flex items-center gap-1" onSubmit={e=>{ e.preventDefault(); if (valid) save(Number(draft)); }}>
    <input type="text" aria-label="超期天数" inputMode="numeric" className="h-9 w-16 rounded-md border border-input px-2 text-sm"
      aria-invalid={!valid} value={draft} disabled={disabled} maxLength={3} onChange={e=>setDraft(e.target.value)} />
    {draft !== String(value) && <Button type="submit" size="sm" aria-label="保存天数" disabled={!valid || disabled}><Check /></Button>}
  </form>;
}

export default function BotPage() {
  const query = useSettings();
  const cache = useQueryClient();
  const refresh = () => {
    void query.refetch();
    for (const queryKey of [['inspection','gray-bot-source'], ['runtime'], ['result-recipients']]) {
      void cache.invalidateQueries({ queryKey });
    }
  };
  const [params, setParams] = useSearchParams();
  const tab = tabs.find(([key])=>key===params.get('tab'))?.[0] ?? 'commands';
  return <div className="bot-page mx-auto w-full max-w-[1250px] space-y-4">
    <PageHeader title="机器人设置" actions={<Button variant="outline" size="sm" disabled={query.isFetching}
      onClick={refresh}><RefreshCw className={query.isFetching ? 'animate-spin' : ''} />刷新状态</Button>} />
    <nav aria-label="机器人功能" className="desk-tabs">
      {tabs.map(([key,label,Icon])=><button key={key} aria-pressed={tab===key}
        onClick={()=>setParams(key==='commands' ? {} : {tab:key})}><Icon size={16}/>{label}</button>)}
    </nav>
    {query.isError ? <p role="alert" className="text-sm text-status-block">{getApiErrorMessage(query.error, '读取设置失败，请刷新状态。')}</p> :
      query.data ? <Config settings={query.data} tab={tab} /> : <p role="status">正在读取设置…</p>}
  </div>;
}

function Config({settings:s, tab}: {settings: SettingsPayload; tab: typeof tabs[number][0]}) {
  const {mode, admin, recipientCount} = useRuntime();
  const update = useUpdateSettings();
  const test = useBotTest();
  const [change, setChange] = useState<Change | null>(null);
  const [scopeCard, setScopeCard] = useState(true);
  const grid = 'grid items-start gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]';
  const paused = mode==='stopped';
  const pending = update.isPending || test.isPending;
  const locked = !admin || paused || pending;
  const push = !paused && s.feishuNotifyEnabled && s.bot.enabled;
  const summaryRoute = !push ? '推送已关闭' : recipientCount ? '指定名单 · '+recipientCount+' 人'
    : s.bot.pushOnManual ? '私聊发起人' : '手动汇总已关闭';
  const ready = (scope:'test'|'formal') => s.dataSources.find(t=>t.scope===scope && t.enabled && t.status==='ready');
  const scheduledTable = mode==='gray' ? ready('test') : ready('formal');
  const save = (patch:SettingsUpdateRequest) => update.mutate(patch,{
    onSuccess:()=>{setChange(null);toast.success('设置已保存');},
    onError:error=>{setChange(null);toast.error(getApiErrorMessage(error,'保存失败，请刷新后重试'));},
  });
  const flag = (key:Flag, label:string, checked:boolean, note:string, disabled=false) =>
    <Row label={label} note={note}>
      <Switch aria-label={label} checked={checked} disabled={locked || disabled} onCheckedChange={value=>
        setChange({title:(value?'开启':'关闭')+'「'+label+'」',note,patch:{[key]:value}})} />
    </Row>;
  const prefs = s.botPreferences;
  const entrance = (key: 'chat'|'menu', label:string, note:string) => {
    if (!prefs) return null;
    const value = !prefs[key];
    const next = { ...prefs, [key]: value };
    const error = checkBotPreferences(next);
    return <Row label={label} note={error && s.botCommandsEnabled ? error : note}>
      <Switch aria-label={label} checked={prefs[key]} disabled={locked || !s.botCommandsEnabled || !!error}
        onCheckedChange={()=>setChange({title:(value?'开启':'关闭')+'「'+label+'」',
          note:note + ' 所有环境共用，旧范围卡失效，需重新打开。',patch:{botPreferences:next}})}/>
    </Row>;
  };
  const examples = [['点检','打开范围卡片'],
    ...(prefs?.customRows === false ? prefs.shortcuts.map(x=>['点检 '+x,'快捷范围']) :
      [['点检 2-8','直接检查连续行'],['点检 1,9,11','直接检查指定行']]),
    ...(prefs?.allowAll === false ? [] : [['点检全表','检查全部行']])];
  const runTest = () => test.mutate(undefined, {
    onSuccess:r=>r.success ? toast.success('已发送本人测试通知') : toast.error(r.errorMessage || '发送未成功'),
    onError:e=>toast.error(getApiErrorMessage(e,'发送结果未知，请先核对私聊记录')),
  });
  const notice = paused ? '当前环境已暂停，恢复后可调整设置。' :
    !push ? '飞书推送或机器人通道已关闭，无法收到范围卡片、回执和结果。明确指定范围的命令仍可能启动任务。' : '';
  return <>
    {notice && <div role="status" className="flex items-start gap-2 rounded-lg border border-status-warn/25 bg-status-warn/5 p-3 text-xs leading-5 text-status-warn">
      <CircleAlert className="mt-0.5 size-4 shrink-0"/><span>{notice} {paused && <Link to="/runtime" className="underline">运行环境</Link>}
      {!paused && tab!=='notifications' && <Link to="/bot?tab=notifications" className="underline">检查通知设置</Link>}</span>
    </div>}
    <div className={tab==='cards' ? grid : 'hidden'}>
      {prefs ? <CardDesigner key={prefs.version} prefs={prefs} locked={locked} mode={modes[mode]} scope={scopeCard} setScope={setScopeCard}
        onSave={next=>setChange({ title:'保存卡片设置', note:'范围选择卡和结果汇总卡将按当前配置生成。所有环境共用，旧范围卡需重新打开。不会触发点检或发送通知。',
          patch:{botPreferences:next} })}/> : <p role="alert" className="text-sm text-status-warn">当前服务端还不支持卡片定制，请核对版本后刷新。</p>}
    </div>
    {tab!=='cards' && <div className={grid}>
      {tab==='commands' ? <>
        <div className="min-w-0 space-y-4">
          <SectionCard title="点检工具机器人" actions={<Link className="inline-flex items-center gap-1 text-xs text-primary" to="/runtime">{modes[mode]}<ChevronRight size={13}/></Link>}>
            {typeof s.botCommandsEnabled==='boolean' ? flag('botCommandsEnabled','允许机器人点检',s.botCommandsEnabled,
              '所有环境共用。关闭后忽略菜单、私聊及旧卡片指令。后台和定时任务不受影响。')
              : <p role="alert" className="text-xs text-status-warn">服务端尚不支持指令开关，请刷新或核对版本。</p>}
            {entrance('menu','菜单入口','点击飞书机器人菜单「开始点检」打开范围选择卡。')}
            {entrance('chat','私聊指令','接受管理员的点检指令。群聊消息始终忽略。')}
            {prefs && <Link to="/bot?tab=cards" className="my-3 flex items-center gap-2 rounded-lg border border-primary/15 bg-accent/60 p-3 text-[13px] text-primary hover:bg-accent">
              <PanelsTopLeft size={16}/><strong>定制点检卡片</strong><span className="ml-auto text-xs">{prefs.shortcuts.length} 个快捷范围</span><ChevronRight size={14}/>
            </Link>}
            <div className="mt-1 grid grid-cols-2 gap-2">
              <Link to="/bot?tab=notifications" className="rounded-lg bg-muted p-3 hover:bg-accent">
                <span className="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground"><MessageSquare size={14}/>结果通知</span>
                <span className="text-[13px] font-medium">{summaryRoute}</span>
              </Link>
              <Link to="/bot?tab=schedule" className="rounded-lg bg-muted p-3 hover:bg-accent">
                <span className="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground"><CalendarClock size={14}/>定时点检</span>
                <span className="tnum text-[13px] font-medium">{s.scheduleEnabled ? '每天 '+s.scheduleTime : '未开启'}</span>
              </Link>
            </div>
          </SectionCard>
          {mode==='gray' ? <GrayBotSourceCard/> : <SectionCard title="机器人目标表">
            {paused ? <p className="text-sm">点检已暂停</p> : <>
            <p className="break-all text-sm font-medium">{scheduledTable?.name ?? '没有已就绪的正式表'}</p>
            <p className="mt-2 text-xs text-muted-foreground">试运行和正式生产固定读取已核验的正式表。灰度默认表不在此生效。</p></>}
            <Link className="mt-3 inline-block text-xs text-primary" to="/sources">管理数据源 →</Link>
          </SectionCard>}
        </div>
        <div className="min-w-0 space-y-4">
          <SectionCard title="最近事件" description="以下为上次上报的状态。">
            <Signal label="事件连接" event={s.botEvents?.connection}/>
            <Signal label="菜单处理" event={s.botEvents?.menu}/>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" disabled={locked || !push} onClick={runTest}><Send/>{test.isPending?'发送中…':'发送本人测试通知'}</Button>
              <span className="text-xs text-muted-foreground">仅私聊当前账号，不启动点检</span>
            </div>
          </SectionCard>
          <SectionCard title="飞书私聊指令" description="仅管理员可用。行号按源表读取顺序计算。">
            {prefs?.chat === false || !s.botCommandsEnabled || paused ? <p className="text-xs text-muted-foreground">当前不响应私聊点检指令。</p> : examples.map(([cmd,note])=>
              <div key={cmd} className="flex items-center justify-between gap-2 py-1.5 text-xs">
                <code className="min-w-0 break-all rounded bg-accent px-2 py-1 text-primary">{cmd}</code><span className="shrink-0 text-muted-foreground">{note}</span>
              </div>)}
          </SectionCard>
        </div>
      </> : tab==='notifications' ? <>
        <SectionCard title="消息发送" description="通道设置共用。机器人只通过绑定的飞书应用发送。">
          {flag('feishuNotifyEnabled','飞书推送',s.feishuNotifyEnabled,'飞书消息总开关。关闭后仍可保存点检结果。')}
          {flag('botEnabled','机器人推送',s.bot.enabled,'影响范围卡片、操作回执、结果汇总和本人测试。')}
          {flag('botPushOnManual','手动点检汇总',s.bot.pushOnManual,
            recipientCount ? '已指定名单，汇总发给名单中的同事。恢复默认后此开关生效。' : '控制机器人点检、后台勾选通知后的个人汇总。仅保存结果不发送。', Boolean(recipientCount))}
        </SectionCard>
        <ResultRecipients manual={s.bot.pushOnManual}/>
      </> : <>
        <SectionCard title="定时点检" description="北京时间，每半小时检查一次。切换环境后需重新开启。">
          {flag('scheduleEnabled','每日点检',s.scheduleEnabled,'定时任务独立执行。未指定通知人时，结果发给开启定时的管理员。')}
          <Row label="执行时刻" note={paused ? '当前已暂停' : scheduledTable?.name ?? '目标表未就绪，请检查数据源'}>
            <TimeSelect label="定时点检执行时刻" value={s.scheduleTime} disabled={locked} change={scheduleTime=>save({scheduleTime})}/>
          </Row>
          {s.scheduleInfo && <div className="space-y-1 rounded-lg bg-muted p-3 text-xs leading-5">
            <strong>{s.scheduleInfo.status}</strong><p>下次计划　{s.scheduleInfo.next}</p><p>最近调度　{s.scheduleInfo.tick}</p>
            {s.scheduleInfo.detail && <p className="break-all text-status-warn">{s.scheduleInfo.detail}</p>}
          </div>}
        </SectionCard>
        <SectionCard title="整改催办" description="仅正式生产可开启。当天定时点检成功后，按部门提醒负责人。">
          {flag('followupEnabled','自动催办',s.followupEnabled,'向负责人发送超期整改卡片。关闭不影响手动催办。',mode!=='prod')}
          <Row label="超期天数" note="1 至 365 天"><Days key={s.followupDays} value={s.followupDays} disabled={locked || mode!=='prod'} save={followupDays=>save({followupDays})}/></Row>
          <Row label="提醒时刻"><TimeSelect label="整改催办时刻" value={s.followupTime} disabled={locked || mode!=='prod'} change={followupTime=>save({followupTime})}/></Row>
          {s.followupEnabled && !s.scheduleEnabled && <p className="text-xs text-status-warn">需先开启每日点检，自动催办才会执行。</p>}
        </SectionCard>
      </>}
    </div>}
    <Dialog open={!!change} onOpenChange={open=>{if(!open && !pending) setChange(null);}}>
      <DialogContent className="max-w-md">
        <DialogTitle>{change?.title}</DialogTitle><DialogDescription>{change?.note}</DialogDescription>
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={()=>setChange(null)}>取消</Button>
          <Button disabled={locked} onClick={()=>change && save(change.patch)}>{pending?'保存中…':'确认修改'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}

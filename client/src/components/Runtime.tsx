import AdminPanel from './AdminPanel';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { CircleStop, ShieldCheck, Users, FlaskConical, ClipboardCheck, Radio } from 'lucide-react';
import { roleLabels, modes, type Mode, type Session } from '@shared/runtime';
import { runtimeApi, bindRevision } from '../api/inspection';
import { formatDateTime } from '../utils/format';
import { getApiErrorMessage } from '../lib/api-error';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog';
import PageHeader from './biz/PageHeader';

const SessionContext = createContext<Session|null>(null);
export const useRuntime = () => useContext(SessionContext)!;
const routeLabel = (mode:Mode) => mode==='prod'?'正式表 · 按负责人分发':mode==='stopped'?'已暂停点检与通知':
  (mode==='gray'?'手动选表，定时查测试表，机器人默认表可配置':'正式表')+' · 按通知设置私聊';

export function RuntimeGate({children}:{children:ReactNode}) {
  const query = useQuery({queryKey:['runtime'],queryFn:runtimeApi.session,retry:1,
    refetchInterval:30000});
  const [initial,setInitial] = useState('');
  const info = query.data;
  if ((query.error as {response?:{status?:number}}|null)?.response?.status===403)
    return <div className="grid h-dvh place-content-center gap-4 p-6 text-center"><h1 className="text-xl font-semibold">尚未获得点检权限</h1>
      <p className="text-sm text-muted-foreground">仅已任命的管理员和超级管理员可以进入，请联系超级管理员分配角色。</p>
      <Button onClick={()=>location.reload()}>重新验证</Button></div>;
  if (!info) return <div className="grid h-dvh place-content-center">{query.isError?
    <Button onClick={()=>void query.refetch()}>无法验证应用身份，重新加载</Button>:'正在核验运行环境…'}</div>;
  const token = info.revision+':'+info.role+':'+info.name;
  if (!initial) setInitial(token);
  if (initial && initial!==token) return <div className="grid h-dvh place-content-center"><Button onClick={()=>location.reload()}>运行环境或权限已变更，刷新页面</Button></div>;
  bindRevision(info.revision);
  return <SessionContext.Provider value={info}>{children}</SessionContext.Provider>;
}

export function EnvironmentPage() {
  const session = useRuntime();
  const [phrase,setPhrase] = useState('');
  const [open,setOpen] = useState(false);
  const history = useQuery({queryKey:['runtime-history'],queryFn:runtimeApi.history});
  const preview = useMutation({mutationFn:runtimeApi.preview,onSuccess:()=>setOpen(true)});
  const report = preview.data;
  const change = useMutation({mutationFn:()=>runtimeApi.change(report!.mode,phrase,report!.proof,session.revision),
    onSuccess:()=>location.reload()});
  const stop = useMutation({mutationFn:runtimeApi.stop,onSuccess:()=>location.reload()});
  const busy = change.isPending || preview.isPending || stop.isPending;
  const options = [
    {mode:'gray',icon:FlaskConical,note:'可手动选表。机器人按默认表点检，定时任务只查测试表。结果写入灰度台账。'},
    {mode:'trial',icon:ClipboardCheck,note:'用正式表验证规则和数据质量。汇总按试运行通知设置私聊。'},
    {mode:'prod',icon:Users,note:'管理员发起点检后，按部门和负责人汇总待修正项。疑似项留待确认。'},
  ] as const;
  return <div className="mx-auto max-w-[1160px] space-y-5 p-4 sm:p-7">
    <PageHeader title="运行环境" description="切换对所有账号生效。各环境的批次与台账独立，共用数据源配置和规则。"
      actions={session.admin && <Button variant="destructive" disabled={stop.isPending||session.mode==='stopped'} onClick={()=>stop.mutate()}><CircleStop/>紧急停止通知</Button>}/>
    <div role="status" className="inspect-panel flex flex-wrap items-center gap-3 p-5">
      <ShieldCheck className="text-primary"/><b>{modes[session.mode]}</b>
      <span className="text-sm">{routeLabel(session.mode)}</span>
      <span className="text-xs text-muted-foreground">{roleLabels[session.role]} · {session.name}　飞书推送{session.notifications?'已开启':'已关闭'}</span>
    </div>
    {session.role==='super' && <details className="inspect-panel p-4">
      <summary className="cursor-pointer text-sm font-medium">管理员与权限</summary>
      <div className="mt-3"><AdminPanel/></div>
    </details>}
    <div className="grid gap-4 xl:grid-cols-3">
      {options.map(({mode,icon:Icon,note})=><section key={mode} className={'inspect-panel flex flex-col gap-3 p-5 '+(mode===session.mode?'ring-2 ring-primary':'')}>
        <Icon className={mode==='prod'?'text-orange-600':'text-primary'} size={23}/>
        <h2>{modes[mode]}</h2><p className="text-sm">{routeLabel(mode)}</p>
        <p className="flex-1 text-xs leading-5 text-muted-foreground">{note}</p>
        <Button variant={mode===session.mode?'secondary':'outline'} disabled={!session.admin||busy||mode===session.mode||(session.mode==='stopped'&&mode!=='gray')}
          onClick={()=>{setPhrase('');change.reset();preview.mutate(mode);}}>
          {preview.isPending&&preview.variables===mode?'正在只读预检…':mode===session.mode?'当前环境':!session.admin?'管理员可切换':mode==='gray'?'切回灰度':'预检并切换'}
        </Button>
      </section>)}
    </div>
    <p className="text-xs leading-5 text-muted-foreground">切换不会发消息，定时点检和自动催办会重置为关闭。紧急停止会立即退回灰度并拦截后续发送，已提交飞书的消息无法撤回。恢复时请选择「切回灰度」。</p>
    {(preview.isError || stop.isError) && <p role="alert">{getApiErrorMessage(preview.error || stop.error,'操作失败，请刷新后重试')}</p>}
    <details className="inspect-panel space-y-4 p-4"><summary className="cursor-pointer text-sm font-medium">环境切换记录</summary>
      {history.isError?'加载记录失败':history.isLoading?'正在加载…':!history.data?.length?<p className="text-sm text-muted-foreground">暂无切换记录</p>:
        history.data.map((item,i)=><div className="flex flex-wrap gap-4 border-t pt-3 text-sm" key={i}>
          <span>{formatDateTime(item.at)}</span><span>{item.actor}</span><b>{modes[item.from]} → {modes[item.to]}</b></div>)}
    </details>
    <Dialog open={open} onOpenChange={setOpen}><DialogContent className="max-h-[88dvh] overflow-y-auto">
      <DialogTitle>切换至{report && modes[report.mode]}</DialogTitle>
      <DialogDescription>仅在确认后切换。预检使用当前配置重新计算，不写入业务表。</DialogDescription>
      {report && <>
        <p className="text-sm">{report.source} · {report.rules} 条规则 · {report.ruleVersion}</p>
        {report.mode!=='gray' && <p className="text-sm">预检读取 {report.rows.toLocaleString()} 行 · {routeLabel(report.mode)}</p>}
        {report.mode==='prod' && <div className="space-y-2 rounded-lg bg-orange-50 p-4 text-sm text-orange-900">
          <b>预计通知 {report.recipients.length} 人，{report.messages} 条负责人消息</b>
          <p>未匹配 {report.unmatched} 行 · 不含管理员回执及汇总</p>
          <p>{report.recipients.join('、')}</p>
          <p>仅向本次核验的负责人分发。新增负责人须重新预检上线。</p>
          {!report.errors.length && <input className="w-full rounded-md border bg-white p-2" aria-label="确认正式上线" placeholder="输入「确认正式上线」" value={phrase} onChange={e=>setPhrase(e.target.value)}/>}
        </div>}
        {report.errors.map(err=><p role="alert" className="text-sm text-destructive" key={err}>{err}</p>)}
        {change.isError && <p role="alert">{getApiErrorMessage(change.error,'切换失败，请重新预检')}</p>}
        <div className="flex justify-end gap-2"><Button variant="outline" onClick={()=>setOpen(false)}>取消</Button>
          <Button disabled={busy||!!report.errors.length||(report.mode==='prod'&&phrase!=='确认正式上线')} onClick={()=>change.mutate()}>
            {change.isPending?'正在核验…':'确认切换'}</Button></div>
      </>}
    </DialogContent></Dialog>
  </div>;
}

export function EnvironmentLabel() {
  const {mode,recipientCount} = useRuntime();
  return <span className="flex flex-wrap items-center gap-2"><Radio size={16}/>{modes[mode]} · {mode==='prod'?'负责人分发':mode==='stopped'?'已停止':recipientCount?'结果通知 '+recipientCount+' 人':'默认通知'}</span>;
}

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Search, X, Check } from 'lucide-react';
import { toast } from 'sonner';
import { modes, type ResultList } from '@shared/runtime';
import { runtimeApi } from '../api/inspection';
import { findEmployees } from '../lib/employees';
import { getApiErrorMessage } from '../lib/api-error';
import { useRuntime } from './Runtime';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { SectionCard } from './biz/Cards';

export default function ResultRecipients({manual = true}: {manual?: boolean}) {
  const {mode,revision,notifications}=useRuntime();
  const cache=useQueryClient();
  const key=['result-recipients',revision];
  const list=useQuery({queryKey:key,queryFn:runtimeApi.resultRecipients,retry:false});
  const [draft,setDraft]=useState<ResultList>();
  const [text,setText]=useState('');
  const [query,setQuery]=useState('');
  const [confirm,setConfirm]=useState(false);
  useEffect(()=>{
    const timer=setTimeout(()=>setQuery(text.trim()),300);
    return ()=>clearTimeout(timer);
  },[text]);
  const search=useQuery({queryKey:['directory',query],queryFn:()=>findEmployees(query),
    enabled:!!draft && !!query && query===text.trim(),gcTime:0,retry:false});
  const close=()=>{setDraft(undefined);setConfirm(false);setText('');};
  const save=useMutation({mutationFn:runtimeApi.saveResultRecipients,onSuccess:data=>{
    cache.setQueryData(key,data);
    void cache.invalidateQueries({queryKey:['runtime']});
    toast.success(data.people.length?'已保存结果通知人':'已恢复默认通知');
    close();
  },onError:error=>{toast.error(getApiErrorMessage(error,'未能保存通知人'));void list.refetch();}});
  const selected=draft??list.data;
  const people=selected?.people??[];
  const stale=draft && draft.version!==list.data?.version;
  return <SectionCard bodyClassName="space-y-3" title="点检结果通知人" description={modes[mode]+' · 手动与定时点检共用，机器人逐人私聊'}>
    {list.isError?<Button variant="outline" onClick={()=>void list.refetch()}>名单加载失败，点击重试</Button>:
      !selected?<p className="text-sm">正在加载名单…</p>:<>
      <p className="text-sm font-medium">{people.length?'指定名单 · '+people.length+' 人':'默认通知'}</p>
      {people.length?<div className="flex flex-wrap gap-2">
        {people.map(p=><span key={p.id} className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-sm">
          {p.name}<span className="text-xs text-muted-foreground">· {p.id.slice(-5)}</span>
          {draft && !confirm && <button type="button" aria-label={'移除'+p.name} className="p-1"
            onClick={()=>setDraft({...draft,people:people.filter(row=>row.id!==p.id)})}><X size={14}/></button>}
        </span>)}
      </div>:<p className="text-xs text-muted-foreground">{manual ? '手动选择通知后私聊发起人。' : '手动结果汇总已关闭。'}定时结果发送给开启定时的管理员。</p>}
      {!notifications && <p className="text-xs text-amber-700">当前推送已关闭，保存名单不会开启推送。</p>}
      {draft?<div className="space-y-3">
        {confirm?<p className="rounded-md bg-muted p-3 text-sm">{people.length?
          '保存后，本环境的手动通知和定时结果只发给以上同事。':'保存后，取消本环境的指定名单，恢复默认通知。'}保存不会立即发消息。</p>:<>
          <div className="relative">
            <Search size={15} className="absolute top-3 left-3 text-muted-foreground"/>
            <Input className="pl-9" placeholder="搜索飞书同事姓名" aria-label="搜索飞书同事姓名"
              value={text} onChange={e=>setText(e.target.value)}/>
          </div>
          {text.trim() && <div className="max-h-52 overflow-y-auto rounded-md border p-1 text-sm">
            {query!==text.trim()||search.isFetching?'搜索中…':search.isError?'通讯录查询失败，请重试':
              !search.data?.length?'未找到匹配的同事':search.data.map(p=>{
                const added=people.some(row=>row.id===p.id);
                return <button type="button" key={p.id} aria-pressed={added}
                  className="flex w-full items-center justify-between rounded px-2 py-2 text-left hover:bg-muted"
                  onClick={()=>setDraft({...draft,people:added?people.filter(row=>row.id!==p.id):[...people,{id:p.id,name:p.name}]})}>
                  <span>{p.name} · {p.id.slice(-5)}<span className="block text-xs text-muted-foreground">{p.department}</span></span>
                  {added?<Check className="text-primary" size={16}/>:<span className="text-xs text-primary">添加</span>}
                </button>;
              })}
          </div>}
        </>}
        {stale && <p className="text-sm text-amber-700">名单已更新，请取消后重新编辑。</p>}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={save.isPending||!!stale||revision!==draft.revision}
            onClick={()=>confirm?save.mutate(draft):setConfirm(true)}>{save.isPending?'保存中…':confirm?'确认保存':'核对名单'}</Button>
          <Button size="sm" variant="outline" disabled={save.isPending} onClick={()=>confirm?setConfirm(false):close()}>{confirm?'返回编辑':'取消'}</Button>
          {!confirm && !!people.length && <Button variant="ghost" size="sm" onClick={()=>setDraft({...draft,people:[]})}>恢复默认</Button>}
        </div>
      </div>:<Button size="sm" variant="outline" disabled={mode==='stopped'||selected.revision!==revision}
        onClick={()=>setDraft(selected)}>{people.length?'编辑通知人':'指定通知人'}</Button>}
      <p className="text-xs leading-5 text-muted-foreground">只发送结果汇总，不授予后台访问权。启动、失败和测试回执只发给操作者。{mode==='prod'?'负责人整改通知按原配置分发。':''}</p>
    </>}
  </SectionCard>;
}

import { roleLabels,type AdminRole } from '@shared/runtime';
import { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { UserPlus, ShieldCheck, Check } from 'lucide-react';
import { toast } from 'sonner';
import { runtimeApi } from '../api/inspection';
import { findEmployees, type Employee } from '../lib/employees';
import { getApiErrorMessage } from '../lib/api-error';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog';

export default function AdminPanel() {
  const cache=useQueryClient();
  const key=['inspection','admins'];
  const list=useQuery({queryKey:key,queryFn:runtimeApi.admins,retry:false});
  const [action,setAction]=useState<'add'|'remove'|'change'>();
  const [role,setRole]=useState<AdminRole>('admin');
  const [selected,setSelected]=useState<Employee>();
  const [input,setInput]=useState('');
  const [query,setQuery]=useState('');
  const [version,setVersion]=useState('');
  useEffect(()=>{
    const timer=setTimeout(()=>setQuery(input.trim()),300);
    return ()=>clearTimeout(timer);
  },[input]);
  const search=useQuery({queryKey:['directory',query],queryFn:()=>findEmployees(query),
    enabled:action==='add' && !!query && query===input.trim(),gcTime:0,retry:false});
  const save=useMutation({mutationFn:runtimeApi.manageAdmin,onSuccess:data=>{
    cache.setQueryData(key,data);
    toast.success(action==='remove'?'已移除权限':'已保存角色');
    void cache.invalidateQueries({queryKey:['runtime']});
    setAction(undefined);
  }});
  function open(operation:'add'|'remove'|'change',person?:Employee,desired:AdminRole='admin') {
    setRole(desired);
    setSelected(person);
    setInput('');
    setQuery('');
    setVersion(list.data?.version??'');
    save.reset();
    setAction(operation);
  }
  return <section className="inspect-panel space-y-3 p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2>角色管理</h2>
      <Button disabled={!list.data} onClick={()=>open('add')}><UserPlus size={16}/>添加管理员</Button>
    </div>
    <p className="text-xs leading-5 text-muted-foreground">超级管理员拥有全部权限。管理员可管理数据源、台账、通知和生产环境，可查看规则。只有超级管理员能分配角色和制定规则。未任命账号不能进入点检工具。</p>
    {list.isError?<Button variant="outline" onClick={()=>void list.refetch()}>名单加载失败，重试</Button>:list.data?.admins.map(person=>
      <div key={person.miaodaUserId} className="flex flex-wrap items-center gap-3 border-t pt-3 text-sm">
        <ShieldCheck className="size-4 text-primary"/>
        <span className="flex-1">{person.name} <small className="text-muted-foreground">· 账号尾号 {person.miaodaUserId.slice(-5)}</small></span>
        <strong className="text-primary">{roleLabels[person.role]}</strong>
        {(person.role!=='super'||list.data.admins.filter(a=>a.role==='super').length>1)&&<>
        <Button variant="outline" size="sm" onClick={()=>open('change',{name:person.name,id:person.miaodaUserId,department:''},person.role==='super'?'admin':'super')}>变更角色</Button>
        <Button variant="outline" size="sm" onClick={()=>open('remove',{name:person.name,id:person.miaodaUserId,department:''},person.role)}>移除权限</Button></>}
      </div>)}
    <Dialog open={!!action} onOpenChange={value=>{if(!value&&!save.isPending)setAction(undefined);}}>
      <DialogContent className="max-h-[90dvh] overflow-auto sm:max-w-md">
        <DialogTitle>{action==='add'?'添加管理员':action==='change'?'变更角色':'移除管理员权限'}</DialogTitle>
        <DialogDescription>{action==='add'?'请选择已有应用访问权的飞书同事。授权后可切换生产环境并向负责人分发通知。':action==='change'?'请确认目标角色，保存后立即生效。':'移除后将无法进入点检工具或从机器人发起任务。'}</DialogDescription>
        {action!=='remove' && <div className="space-y-2">
          {action==='add' && <div className="flex gap-2">{(['admin','super'] as const).map(r=>
            <Button key={r} disabled={save.isPending} aria-pressed={r===role} variant={r===role?'default':'outline'} onClick={()=>setRole(r)}>{roleLabels[r]}</Button>)}</div>}
          <p className="text-sm">{role==='super'?'超级管理员可变更所有角色并制定规则，拥有全部操作权限。':'管理员可执行点检及生产操作，不能管理角色或修改规则。'}</p>
        </div>}
        {action==='add' && <>
          <Input autoFocus aria-label="搜索管理员" placeholder="搜索飞书同事姓名" disabled={save.isPending} value={input} maxLength={80}
            onChange={e=>{setInput(e.target.value);setSelected(undefined);save.reset();}}/>
          {input.trim() && <div className="max-h-56 overflow-auto text-sm" aria-live="polite">
            {input.trim()!==query||search.isFetching?'正在搜索…':search.isError?<Button variant="outline" onClick={()=>void search.refetch()}>重试搜索</Button>:
              !search.data?.length?'未找到员工，请核对姓名和可见范围。':search.data.map(person=>{
                const exists=list.data?.admins.some(a=>a.miaodaUserId===person.id);
                return <button key={person.id} type="button" disabled={exists||save.isPending}
                  className="flex w-full items-center gap-2 rounded-md p-3 text-left hover:bg-muted aria-pressed:bg-primary/10"
                  aria-pressed={selected?.id===person.id} onClick={()=>setSelected(person)}>
                  <span className="flex-1">{person.name}<span className="block text-xs text-muted-foreground">{person.department} · 账号尾号 {person.id.slice(-5)}</span></span>
                  {exists?'已是管理员':selected?.id===person.id?<Check className="size-4"/>:null}
                </button>;
              })}
          </div>}
        </>}
        {selected && <p className="text-sm">{action==='remove'?'即将移除':'即将任命为'+roleLabels[role]} · {selected.name} · 账号尾号 {selected.id.slice(-5)}</p>}
        {save.isError && <p role="alert" className="text-destructive">{getApiErrorMessage(save.error,'操作失败，请刷新后重试')}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={save.isPending} onClick={()=>setAction(undefined)}>取消</Button>
          <Button variant={action==='add'?'default':'destructive'} disabled={!selected||save.isPending}
            onClick={()=>{if(selected&&action)save.mutate({action,role,userId:selected.id,name:selected.name,version});}}>
            {save.isPending?'正在保存…':action==='add'?'确认添加':action==='change'?'确认变更':'确认移除'}</Button>
        </div>
      </DialogContent>
    </Dialog>
  </section>;
}

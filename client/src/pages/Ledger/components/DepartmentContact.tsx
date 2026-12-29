import { findEmployees, type Employee } from '@client/src/lib/employees';
import { useRuntime } from '@client/src/components/Runtime';
import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, PencilLine, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { saveDepartmentContact } from '@client/src/api/inspection';
import { Button } from '@client/src/components/ui/button';
import { Input } from '@client/src/components/ui/input';
import { Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription } from '@client/src/components/ui/dialog';
import { getApiErrorMessage } from '@client/src/lib/api-error';
import type { DeptFollowup } from '@shared/api.interface';

function Editor({dept,close}:{dept:DeptFollowup;close:()=>void}) {
  const cache=useQueryClient();
  const [input,setInput]=useState('');
  const [query,setQuery]=useState('');
  const [selected,select]=useState<Employee>();
  const [remove,setRemove]=useState(false);
  useEffect(()=>{
    const timer=setTimeout(()=>setQuery(input.trim()),320);
    return ()=>clearTimeout(timer);
  },[input]);
  const results=useQuery({queryKey:['directory',query],queryFn:()=>findEmployees(query),
    enabled:!!query && query===input.trim() && !remove,retry:false,gcTime:0});
  const save=useMutation({mutationFn:(userId:string|null)=>saveDepartmentContact({
    department:dept.department,version:dept.contactVersion,userId,
  }),onSuccess:async result=>{
    toast.success(result.name?'对接人已更新为 '+result.name:'已移除部门对接人');
    await cache.invalidateQueries({queryKey:['inspection']});
    close();
  }});
  return <Dialog open onOpenChange={open=>{if(!open && !save.isPending) close();}}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
      <DialogHeader>
        <DialogTitle>{remove?'确认移除对接人？':'部门对接人'}</DialogTitle>
        <DialogDescription>{dept.department}</DialogDescription>
      </DialogHeader>
      <div className="rounded-lg bg-muted p-3 text-sm">当前对接人　<strong>{dept.contactPerson || '未配置'}</strong>
        {dept.contactPerson && !dept.contactFeishuReady && ' · 未关联飞书'}
      </div>
      {!remove && <>
        <Input autoFocus aria-label="搜索飞书联系人" placeholder="输入姓名搜索飞书同事" maxLength={80} value={input}
          disabled={save.isPending} onChange={e=>{setInput(e.target.value);select(undefined);save.reset();}}/>
        {input.trim() && <div aria-live="polite" className="max-h-52 overflow-y-auto text-sm">
          {query!==input.trim() || results.isFetching ? '正在搜索飞书通讯录…' : results.isError ?
            <Button variant="outline" onClick={()=>void results.refetch()}>通讯录查询失败，点击重试</Button> :
            !results.data?.length ? '没有找到可选员工，请核对姓名和通讯录可见范围。' :
            results.data.map(person=><button type="button" key={person.id} aria-pressed={selected?.id===person.id}
              disabled={save.isPending} onClick={()=>select(person)}
              className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-muted aria-pressed:bg-primary/10">
              <span className="min-w-0 flex-1"><strong>{person.name}</strong>
                <span className="block text-xs text-muted-foreground">{person.department || '部门未显示'} · 账号尾号 {person.id.slice(-5)}</span>
              </span>{selected?.id===person.id && <Check className="size-4 text-primary"/>}
            </button>)}
        </div>}
        {selected && <p className="text-sm text-primary">已选择 {selected.name} · {selected.department || selected.id.slice(-5)}</p>}
      </>}
      <div className="text-xs leading-5 text-muted-foreground">
        {remove?'移除后该部门将没有对接人，飞书员工账号不受影响。':'每个部门可绑定一名飞书员工。'}
        配置适用于各环境的待修正、待确认问题和后续点检。保存不会发送消息，正式分发前须重新预检。
        {dept.department==='未分配部门' && '未分配部门仅登记跟进人，不自动分发。'}
      </div>
      {save.isError && <p role="alert" className="text-sm text-destructive">{getApiErrorMessage(save.error,'保存失败，请刷新后重试')}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        {dept.contactPerson && !remove && <Button className="mr-auto text-destructive" variant="ghost" disabled={save.isPending} onClick={()=>{save.reset();setRemove(true);}}>移除</Button>}
        <Button variant="outline" disabled={save.isPending} onClick={close}>取消</Button>
        <Button variant={remove?'destructive':'default'} disabled={save.isPending || (!remove && !selected)}
          onClick={()=>{if(remove) save.mutate(null);else if(selected) save.mutate(selected.id);}}>
          {save.isPending?'保存中…':remove?'确认移除':dept.contactPerson?'保存更换':'添加对接人'}
        </Button>
      </div>
    </DialogContent>
  </Dialog>;
}

export default function DepartmentContact({dept}:{dept:DeptFollowup}) {
  const {admin}=useRuntime();
  const [editing,setEditing]=useState<DeptFollowup>();
  const Icon=dept.contactPerson?PencilLine:UserPlus;
  return <>
    <button type="button" className="flex min-h-7 max-w-full items-center gap-1 text-xs text-primary hover:underline"
      disabled={!admin} aria-label={dept.department+' · 管理对接人 '+(dept.contactPerson??'未配置')} onClick={()=>setEditing(dept)}>
      <span className="truncate">{dept.contactPerson?'对接人 '+dept.contactPerson+(!dept.contactFeishuReady?' · 未关联飞书':''):admin?'添加对接人':'未配置对接人'}</span>
      {admin && <Icon className="size-3.5 shrink-0"/>}
    </button>
    {editing && <Editor dept={editing} close={()=>setEditing(undefined)}/>}
  </>;
}

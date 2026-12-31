import { useState } from 'react';
import { Bot, Check, Layers, ListFilter, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { checkBotPreferences, defaultBotPreferences, rangeHint, rangeLabel, type BotPreferences } from '@shared/bot-preferences';
import { SectionCard } from '../../components/biz/Cards';
import { Button } from '../../components/ui/button';
import { Switch } from '../../components/ui/switch';

const examples = ['IP-02  IP 名称枚举', 'CL-05  赠品分类', 'CD-05  品名一致性', 'IP-07  IP 分类', 'IP-04  连接符'];
const limits = [0, 1, 3, 5] as const;
type Props = { scope: boolean; setScope: (value:boolean) => void; prefs: BotPreferences; locked: boolean; mode: string; onSave: (value: BotPreferences) => void };

function Preview({p, scope, mode}: {p: BotPreferences; scope: boolean; mode: string}) {
  return <div className="rounded-xl border bg-muted/60 p-4 sm:p-5" aria-label="卡片预览">
    <div className="mb-3 flex items-center gap-2 text-xs">
      <span className="grid size-7 place-items-center rounded-lg bg-primary text-primary-foreground"><Bot size={17}/></span>
      <strong className="text-[13px]">点检工具机器人</strong>
      <span className="ml-auto text-muted-foreground">示例预览 · 不发送</span>
    </div>
    <div className="overflow-hidden rounded-xl border bg-card text-[13px] leading-5 shadow-sm">
      <div className={'px-4 py-3 text-[15px] font-semibold ' + (scope ? 'bg-accent text-primary' : 'bg-status-warn/10 text-status-warn')}>
        {scope ? '选择点检范围' : '点检完成'}
      </div>
      {scope ? <div className="space-y-3 p-4">
        <p>目标数据表　<strong>示例建档申请表</strong></p>
        <p>请选择要检查的行数。指定行会先进行只读校验。</p>
        <div className="flex flex-wrap gap-2">
          {p.allowAll && <span className="rounded-md bg-primary px-3 py-1.5 text-primary-foreground">全表</span>}
          {p.shortcuts.map((x,i)=><span key={i} className="max-w-full break-all rounded-md border px-3 py-1.5">{rangeLabel(x) || '未填写'}</span>)}
        </div>
        <p className="break-words text-xs text-muted-foreground">{rangeHint(p)}</p>
      </div> : <div className="space-y-3 p-4">
        <p><strong>12月30日 · {p.showSource ? '示例建档申请表' : '本次所选数据表'}</strong><br/>检查项：V2 本批启用 21 条规则</p>
        <div className="grid grid-cols-2 gap-2">
          {['已检查 100 行','通过 92 行（92%）','待修正 6 条','待确认 2 条'].map(x=><span key={x}>{x}</span>)}
        </div>
        <strong className="block">发现 8 行问题</strong>
        <div className="flex flex-wrap gap-2 text-xs"><span className="rounded-md bg-primary px-2 py-2 text-primary-foreground">打开点检工作台</span>
          <span className="rounded-md border px-2 py-2">选择数据表并点检</span></div>
        {p.ruleLimit > 0 && <div className="border-t pt-3"><strong>主要命中规则</strong>
          {examples.slice(0,p.ruleLimit).map((x,i)=><p key={x} className="mt-1">• {x} · {[3,2,1,1,1][i]} 次命中</p>)}</div>}
        <p className="text-xs text-muted-foreground">{mode} · 点检汇总{p.showVersion && ' · 规则 V2-demo'}</p>
      </div>}
    </div>
  </div>;
}

export default function CardDesigner({ prefs, locked, mode, onSave, scope, setScope }: Props) {
  const [draft, setDraft] = useState(prefs);
  const patch = (v: Partial<BotPreferences>) => setDraft(old => ({ ...old, ...v }));
  const dirty = JSON.stringify(draft) !== JSON.stringify(prefs);
  const error = checkBotPreferences(draft);
  const toggle = (key: 'allowAll'|'customRows'|'showSource'|'showVersion', label: string, desc: string) =>
    <div className="flex items-center justify-between gap-4 py-3">
      <div><div className="text-[13px] font-medium">{label}</div><p className="mt-1 text-xs leading-5 text-muted-foreground">{desc}</p></div>
      <Switch aria-label={label} checked={draft[key]} disabled={locked} onCheckedChange={value=>patch({[key]:value})}/>
    </div>;
  const reset = () => {
    const d = defaultBotPreferences();
    if (scope) patch({allowAll:d.allowAll,customRows:d.customRows,shortcuts:d.shortcuts});
    else patch({ruleLimit:d.ruleLimit,showSource:d.showSource,showVersion:d.showVersion});
  };
  return <>
    <SectionCard title="卡片定制" description="选择要编辑的卡片，保存后所有环境共用。" actions={
      <Button variant="ghost" size="sm" disabled={locked} onClick={reset}><RotateCcw/>还原本卡</Button>}>
      <div className="mb-4 grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
        {['范围选择卡','结果汇总卡'].map((name,i) => {
          const Icon = i ? Layers : ListFilter;
          return <button key={name} type="button" aria-pressed={scope === (i===0)} onClick={()=>setScope(i===0)}
            className="inline-flex items-center justify-center gap-2 rounded-md py-2 text-[13px] font-medium text-muted-foreground aria-pressed:bg-card aria-pressed:text-primary aria-pressed:shadow-sm">
            <Icon size={15}/>{name}</button>;
        })}
      </div>
      {scope ? <>
        <div className="mb-2 flex items-center justify-between">
          <strong className="text-[13px]">快捷范围 <span className="ml-1 font-normal text-muted-foreground">{draft.shortcuts.length} / 4</span></strong>
          <Button size="sm" variant="outline" disabled={locked || draft.shortcuts.length >= 4}
            onClick={()=>patch({shortcuts:[...draft.shortcuts,'']})}><Plus/>添加范围</Button>
        </div>
        <div className="space-y-2">{draft.shortcuts.map((expr,i)=>
          <div key={i} className="flex items-center gap-2">
            <span className="tnum w-5 text-center text-xs text-muted-foreground">{i+1}</span>
            <input aria-label={'快捷范围 '+(i+1)} maxLength={24} value={expr} placeholder="例如 2-8" disabled={locked}
              className="h-9 min-w-0 flex-1 rounded-md border border-input bg-card px-3 text-sm focus-visible:outline-primary"
              onChange={e=>patch({shortcuts:draft.shortcuts.map((x,j)=>j===i ? e.target.value : x)})}/>
            <Button size="icon" variant="ghost" aria-label={'删除范围 '+(i+1)} disabled={locked || draft.shortcuts.length===1}
              onClick={()=>patch({shortcuts:draft.shortcuts.filter((_,j)=>i!==j)})}><Trash2/></Button>
          </div>)}</div>
        <p className="mb-3 mt-2 text-xs leading-5 text-muted-foreground">支持前 30 行、2-8、1,9,11 等写法。按源表读取顺序计数。</p>
        <div className="divide-y border-t">
          {toggle('allowAll','允许全表指令','控制全表按钮和私聊「点检全表」，不限制指定行号。')}
          {toggle('customRows','允许私聊自定义行号',draft.chat ? '关闭后，私聊指定行号只能使用上方快捷范围。' : '私聊入口已关闭，重新开启后生效。')}
        </div>
      </> : <>
        <strong className="text-[13px]">主要命中规则</strong>
        <p className="mb-3 mt-1 text-xs leading-5 text-muted-foreground">按本批命中次数从高到低排列，选择最多展示几条。</p>
        <div className="mb-4 grid grid-cols-4 gap-2">{limits.map(n=><button type="button" key={n}
          aria-pressed={draft.ruleLimit===n} disabled={locked} onClick={()=>patch({ruleLimit:n})}
          className="rounded-lg border py-2 text-[13px] aria-pressed:border-primary aria-pressed:bg-accent aria-pressed:text-primary disabled:opacity-50">
          {n ? n+' 条' : '隐藏'}</button>)}</div>
        <div className="divide-y border-t">
          {toggle('showSource','显示数据表名称','关闭后，汇总卡中改为「本次所选数据表」。')}
          {toggle('showVersion','显示规则版本','仅影响卡片底部。完整版本始终保留在批次报告中。')}
        </div>
      </>}
      {error && <p role="alert" className="my-2 text-xs text-status-block">{error}</p>}
      <div className="mt-2 flex flex-wrap items-center justify-end gap-2 border-t pt-4">
        <span className="mr-auto text-xs text-muted-foreground">{dirty ? '有未保存的调整' : '与已保存设置一致'}</span>
        {dirty && <Button variant="outline" size="sm" disabled={locked} onClick={()=>setDraft(prefs)}>撤销</Button>}
        <Button size="sm" disabled={locked || !dirty || !!error} onClick={()=>onSave(draft)}><Check/>保存卡片</Button>
      </div>
    </SectionCard>
    <Preview p={draft} scope={scope} mode={mode}/>
  </>;
}

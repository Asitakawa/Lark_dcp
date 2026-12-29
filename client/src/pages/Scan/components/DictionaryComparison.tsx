import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useRuntime } from '@client/src/components/Runtime';
import { Button } from '@client/src/components/ui/button';
import { useSourceTables } from '@client/src/hooks/useInspection';
import { compareDictionary } from '@client/src/api/dictionary-comparison';
import { getApiErrorMessage } from '@client/src/lib/api-error';
import { RuleComparisonPanel } from '../../Rules/components/RuleComparisonPanel';

type Props = { currentHash:string; candidateHash:string };

export function DictionaryComparison(props: Props) {
  const {revision} = useRuntime();
  const [open,setOpen] = useState(false);
  return <details onToggle={e=>setOpen(e.currentTarget.open)} className="space-y-2 border-y py-2">
    <summary className="cursor-pointer font-medium">可选 · 查看新字典对点检的影响</summary>
    {open && <ComparisonForm key={revision+props.currentHash+props.candidateHash} {...props} />}
  </details>;
}

function ComparisonForm(props: Props) {
  const {mode} = useRuntime();
  const sources = useSourceTables();
  const choices = (sources.data ?? []).filter(s=>s.enabled && s.status==='ready' &&
    s.scope!=='unavailable' && mode!=='stopped' && (mode==='gray' || s.scope==='formal'));
  const [tableKey,setTableKey] = useState('');
  const selected = choices.find(s=>s.key===tableKey);
  const comparison = useMutation({mutationFn:compareDictionary, retry:false});
  const data = comparison.data;
  return <div className="space-y-2">
    <p>只读一张表，用同一批记录和相同规则对照当前与候选字典。不会保存报告或采用字典。</p>
    {sources.isError ? <p role="alert">无法载入表格列表，请刷新后重试。</p> :
      <div className="flex flex-wrap items-center gap-2">
        <select className="w-full min-w-0 rounded-md border bg-background p-2 sm:w-auto sm:max-w-full"
          aria-label="选择字典对照表" value={tableKey} disabled={comparison.isPending || !choices.length}
          onChange={e=>{setTableKey(e.target.value); comparison.reset();}}>
          <option value="">{sources.isLoading ? '正在加载…' : choices.length ? '请选择一张表' : '当前环境没有可选表格'}</option>
          {choices.map(s=><option key={s.key} value={s.key}>{s.name} · {s.tableId}</option>)}
        </select>
        <Button type="button" size="sm" variant="outline" disabled={!selected || comparison.isPending}
          onClick={()=>comparison.mutate({...props,tableKey})}>
          {comparison.isPending ? '正在对照…' : '开始对照'}
        </Button>
      </div>}
    {comparison.isError && <p role="alert" className="text-destructive">{getApiErrorMessage(comparison.error,'对照失败，请重新预览字典。')}</p>}
    {data && selected?.tableId===data.tableId && <>
      <p className="break-all text-muted-foreground">{data.tableName} · {data.tableId} · 北京日期 {data.today}</p>
      <RuleComparisonPanel comparison={data.comparison} />
    </>}
  </div>;
}

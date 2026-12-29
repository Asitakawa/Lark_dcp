import { useState } from 'react';
import { toast } from 'sonner';
import { ruleVersions } from '@client/src/api/inspection';
import { Button } from '@client/src/components/ui/button';
import { Input } from '@client/src/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@client/src/components/ui/dialog';
import { useRuleChange } from '@client/src/hooks/useInspection';
import { getApiErrorMessage } from '@client/src/lib/api-error';
import type { RuleRow } from '@shared/api.interface';
import type { RuleBatch } from '@shared/rule-workspace';

const groups: [string, (rule: RuleRow) => boolean][] = [
  ['全部规则', () => true],
  ['IP 名称', r => r.fieldName === 'IP名称'],
  ['内部产品编码', r => r.fieldName === '内部产品编码'],
  ['编码格式四项', r => !!r.appliesFrom],
  ['自定义', r => r.origin === 'custom'],
];

const selectClass = 'block w-full min-w-0 rounded-md border bg-background px-2 py-2 text-sm';

export function BatchRuleEditor({rules,version,onClose}: {rules: RuleRow[]; version: string; onClose: () => void}) {
  const [openedVersion] = useState(version);
  const [codes, select] = useState<string[]>([]);
  const [status, setStatus] = useState('');
  const [level, setLevel] = useState('');
  const [policy, setPolicy] = useState('');
  const [verdict, setVerdict] = useState('');
  const [start, setStart] = useState('');
  const targets = rules.filter(rule => codes.includes(rule.code));
  const allowDate = targets.length > 0 && targets.every(rule => rule.appliesFrom);
  const allowVerdict = targets.every(rule => rule.judgeType !== 'duplicate');
  const change = useRuleChange((payload: RuleBatch) => ruleVersions.batch(openedVersion, payload));
  const invalid = version !== openedVersion;
  const patch: Omit<RuleBatch, 'codes'> = {
    ...(status && { enabled: status === 'on' }),
    ...(level && { level: level === 'block' ? 'block' : 'remind' }),
    ...(policy && { notifyPolicy: policy === 'notify' ? 'notify' : 'record_only' }),
    ...(allowVerdict && verdict && { judgeClass: verdict === 'suspect' ? 'suspect' : 'definite' }),
    ...(allowDate && start && { appliesFrom:start }),
  };
  const entries = Object.entries(patch) as [keyof typeof patch, string | boolean][];
  const changed = targets.filter(r => entries.some(([key, value]) => r[key] !== value));
  const choose = (next:string[]) => {
    select(next);
    if (!next.length || rules.some(r => next.includes(r.code) && !r.appliesFrom)) setStart('');
    if (rules.some(r => next.includes(r.code) && r.judgeType === 'duplicate')) setVerdict('');
    change.reset();
  };
  const save = () => change.mutate({codes, ...patch}, {onSuccess: result => {
    toast.success(result.draft ? '已批量保存草稿，当前生效规则保持不变' : '已撤销草稿中的全部改动');
    onClose();
  }});
  return <Dialog open onOpenChange={open => { if (!open && !change.isPending) onClose(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>批量调整规则</DialogTitle>
        <DialogDescription>先选规则，再设置要变更的项目。整组保存为一份草稿，未选择的配置保持原样。</DialogDescription>
      </DialogHeader>
      <fieldset className="min-w-0 space-y-3 text-sm" disabled={change.isPending || invalid}>
        <div className="flex flex-wrap gap-2">
          {groups.map(([label,predicate]) => {
            const subset = rules.filter(predicate);
            return <Button key={label} variant="outline" size="sm" disabled={!subset.length}
              onClick={() => choose(subset.map(r => r.code))}>{label}</Button>;
          })}
          <Button variant="ghost" size="sm" onClick={() => choose([])}>清空</Button>
        </div>
        <div className="grid max-h-52 grid-cols-1 gap-1 overflow-y-auto rounded-lg border p-2 sm:grid-cols-2">
          {rules.map(r => <label key={r.code} className="flex min-w-0 cursor-pointer items-start gap-2 rounded-md p-2 hover:bg-muted">
            <input type="checkbox" aria-label={'批量选择 '+r.code} className="mt-1 accent-primary" checked={codes.includes(r.code)}
              onChange={e => choose(e.target.checked ? [...codes,r.code] : codes.filter(code => code !== r.code))} />
            <span className="min-w-0 break-words"><b>{r.code}</b>　{r.name}{r.enabled ? '' : '（已停用）'}</span>
          </label>)}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label>启停状态
            <select className={selectClass} value={status} onChange={e => setStatus(e.target.value)}>
              <option value="">保持原样</option><option value="on">启用</option><option value="off">停用</option>
            </select>
          </label>
          <label>问题级别
            <select className={selectClass} value={level} onChange={e => setLevel(e.target.value)}>
              <option value="">保持原样</option><option value="block">阻塞</option><option value="remind">提醒</option>
            </select>
          </label>
          <label>通知策略
            <select className={selectClass} aria-label="批量通知策略" value={policy} onChange={e => setPolicy(e.target.value)}>
              <option value="">保持原样</option><option value="record_only">仅记录</option><option value="notify">允许通知</option>
            </select>
          </label>
          <label>判断结果
            <select className={selectClass} value={verdict} disabled={!allowVerdict} onChange={e => setVerdict(e.target.value)}>
              <option value="">保持原样</option><option value="definite">确定错误</option><option value="suspect">疑似</option>
            </select>
          </label>
        </div>
        {!allowVerdict && <p className="text-xs text-muted-foreground">CD-08 始终只提供复核线索。取消勾选后可批量修改判断结果。</p>}
        {allowDate ? <label className="block">申请起始日（含当天，北京时间）
          <Input type="date" value={start} onChange={e => setStart(e.target.value)} />
        </label> : <p className="text-xs text-muted-foreground">仅选 CD-03 至 CD-06 中的规则时，可统一调整申请起始日。</p>}
        <p role="status">已选 {targets.length} 条，实际变更 {changed.length} 条</p>
      </fieldset>
      {invalid ? <p role="alert">草稿已更新，请关闭后重新编辑。</p> :
        change.isError && <p role="alert" className="text-sm text-destructive">{getApiErrorMessage(change.error)}</p>}
      <DialogFooter>
        <Button variant="outline" disabled={change.isPending} onClick={onClose}>取消</Button>
        <Button disabled={change.isPending || invalid || !changed.length} onClick={save}>批量保存草稿</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

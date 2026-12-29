import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { GitCompareArrows, History } from 'lucide-react';
import { toast } from 'sonner';
import { ruleVersions } from '@client/src/api/inspection';
import { useRuntime } from '@client/src/components/Runtime';
import { Button } from '@client/src/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@client/src/components/ui/dialog';
import { Input } from '@client/src/components/ui/input';
import { useRuleChange, useSourceTables } from '@client/src/hooks/useInspection';
import { getApiErrorMessage } from '@client/src/lib/api-error';
import { formatDateTime } from '@client/src/utils/format';
import { RULE_LEVEL_LABELS, JUDGE_CLASS_LABELS, NOTIFY_POLICY_LABELS, type RuleRow } from '@shared/api.interface';
import type { RuleWorkspace } from '@shared/rule-workspace';
import { RuleComparisonPanel } from './RuleComparisonPanel';

function differences(old: RuleRow | undefined, next: RuleRow | undefined) {
  if (!next) return ['归档 · ' + old?.name + '，保留历史结果'];
  if (!old) return ['新增 · ' + next.name + ' · ' + next.fieldName + ' · ' +
    (next.judgeType === 'allowed_values' ? '允许值 ' + next.params?.split('\n').join('、') : '必填') +
    ' · ' + RULE_LEVEL_LABELS[next.level] + ' · ' + JUDGE_CLASS_LABELS[next.judgeClass] +
    ' · ' + NOTIFY_POLICY_LABELS[next.notifyPolicy] + (next.enabled ? '' : ' · 停用')];
  const fields: [string, (r: RuleRow) => string | null | undefined][] = [
    ['状态', r => r.enabled ? '启用' : '停用'], ['级别', r => RULE_LEVEL_LABELS[r.level]],
    ['判定', r => JUDGE_CLASS_LABELS[r.judgeClass]], ['通知', r => NOTIFY_POLICY_LABELS[r.notifyPolicy]],
    ['申请起始日', r => r.appliesFrom], ['名称', r => r.name], ['依据', r => r.docRef],
    ['允许值', r => r.params?.split('\n').join('、')],
  ];
  return fields.flatMap(([label, value]) => value(old) === value(next) ? [] :
    [label + '　' + (value(old) || '未设置') + ' → ' + (value(next) || '未设置')]);
}

function DraftChanges({ workspace }: {workspace: RuleWorkspace}) {
  const { draft, active } = workspace;
  if (!draft) return null;
  return <div className="max-h-52 divide-y overflow-y-auto rounded-lg border bg-background px-3 text-sm">
    {draft.changedCodes.map(code => <div key={code} className="grid gap-1 py-2 sm:grid-cols-[6rem_1fr]">
      <strong className="font-mono text-primary">{code}</strong>
      <div className="min-w-0 break-words">{differences(active.find(r => r.code === code), draft.rules.find(r => r.code === code))
        .map(line => <p key={line}>{line}</p>)}</div>
    </div>)}
  </div>;
}

type Action = { kind: 'discard' } | { kind: 'restore'; id: string } | { kind: 'adopt'; proof: string; note: string };

function Impact({ workspace, busy, onAdopt }: { workspace: RuleWorkspace; busy: boolean; onAdopt: (action: Action) => void }) {
  const { mode } = useRuntime();
  const [tableKey, setKey] = useState('');
  const [note, setNote] = useState('');
  const [open, setOpen] = useState(false);
  const sources = useSourceTables();
  const choices = (sources.data ?? []).filter(s => s.enabled && s.status === 'ready' &&
    s.scope !== 'unavailable' && mode !== 'stopped' && (mode === 'gray' || s.scope === 'formal'));
  const chosen = choices.find(s => s.key === tableKey);
  const compare = useMutation({
    mutationFn: () => ruleVersions.compare(workspace.version, tableKey), retry: false,
  });
  const report = chosen && compare.data?.version === workspace.version ? compare.data : null;
  const disabled = busy || compare.isPending;
  return <div className="space-y-3">
    <p className="text-sm">选一张表只读对照，查看相同记录在生效版与草稿下的差异。不会写入台账或发送通知。</p>
    <div className="flex flex-wrap gap-2">
      <select className="min-w-0 max-w-full flex-1 truncate rounded-md border bg-background px-3 py-2 text-sm"
        aria-label="选择规则对照表" value={tableKey} disabled={disabled || !choices.length}
        onChange={e => { setKey(e.target.value); compare.reset(); }}>
        <option value="">{sources.isError ? '表格加载失败' : sources.isLoading ? '正在加载表格…' :
          choices.length ? '请选择对照表' : '暂无可选表，请先核验并启用数据表'}</option>
        {choices.map(s => <option key={s.key} value={s.key}>{s.name} · {s.tableId}</option>)}
      </select>
      <Button variant="outline" disabled={disabled || !chosen} onClick={() => compare.mutate()}>
        <GitCompareArrows />{compare.isPending ? '正在对照…' : '同批对照'}
      </Button>
    </div>
    {compare.isError && <p role="alert" className="text-sm text-destructive">{getApiErrorMessage(compare.error)}</p>}
    {report && <div className="space-y-3 rounded-xl border bg-card p-3 sm:p-4">
      <p className="break-all text-xs text-muted-foreground">{report.tableName} · {formatDateTime(report.evaluatedAt)} · 字典 {report.dictionaryHash.slice(0,12)}</p>
      <RuleComparisonPanel comparison={report.comparison} />
      {report.proof && <div className="flex flex-wrap items-center gap-2 border-t pt-3">
        <Input className="min-w-40 flex-1" maxLength={160} aria-label="版本说明" placeholder="版本说明（选填）" value={note}
          onChange={e => setNote(e.target.value)} />
        <Button disabled={disabled} onClick={() => setOpen(true)}>采用草稿</Button>
        <p className="w-full text-xs text-muted-foreground">对照在 1 小时内且北京当日有效。修改草稿、字典或表格映射后需要重新对照。</p>
      </div>}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[88dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>确认采用这版规则？</DialogTitle>
            <DialogDescription>各环境共用这套规则，采用后从下一批点检生效。不会自动点检、发消息或改写历史批次。</DialogDescription>
          </DialogHeader>
          <DraftChanges workspace={workspace} />
          <p className="break-words text-sm">{report.tableName} · {report.comparison.rows} 条记录中 {report.comparison.changedRows} 条有变化</p>
          <p className="text-sm">符合通知策略的明确命中　{report.comparison.totals.beforeNotify} → {report.comparison.totals.afterNotify}</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>取消</Button>
            <Button disabled={disabled || !report.proof} onClick={() => {
              setOpen(false); onAdopt({kind:'adopt', proof:report.proof, note:note.trim()});
            }}>确认采用规则</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>}
  </div>;
}

export function RuleVersions({workspace}: {workspace: RuleWorkspace}) {
  const { version, activeHash, draft, history } = workspace;
  const { mode } = useRuntime();
  const [discard, setDiscard] = useState(false);
  const action = useRuleChange((input: Action) => {
    if (input.kind === 'restore') return ruleVersions.restore(version, input.id);
    if (input.kind === 'discard') return ruleVersions.discard(version);
    return ruleVersions.adopt(version, input.proof, input.note);
  });
  const act = (input: Action) => action.mutate(input, { onSuccess: () =>
    toast.success(input.kind === 'restore' ? '已恢复为草稿，请对照后再采用' :
      input.kind === 'discard' ? '已放弃草稿' : '规则已采用，将用于下一批点检') });
  const busy = action.isPending || mode === 'stopped';
  return <section aria-label="规则版本" className="inspect-panel min-w-0 space-y-4 p-4 text-sm sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-base font-semibold">{draft ? '待采用草稿 · ' + draft.changedCodes.length + ' 条变更' : '当前生效版'}</h2>
      <span className="break-all text-xs text-muted-foreground">生效配置 {activeHash.slice(0, 12)}　点检版本 {workspace.executionId}</span>
    </div>
    {mode === 'stopped' && <p role="status">已紧急停止，暂时只能查看规则。</p>}
    {draft ? <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-muted-foreground">{draft.restoredFrom ? '从历史版本恢复 · ' : ''}{draft.actor} · {formatDateTime(draft.at)} · 尚未生效</span>
        <Button variant="outline" size="sm" onClick={() => setDiscard(true)} disabled={busy}>放弃草稿</Button>
      </div>
      <DraftChanges workspace={workspace} />
      {draft.stale ? <p role="alert" className="text-destructive">生效配置发生变化。请核对上面的改动，放弃旧草稿后重新编辑。</p> :
        mode !== 'stopped' && <Impact workspace={workspace} busy={busy} onAdopt={act} />}
      <Dialog open={discard} onOpenChange={setDiscard}>
        <DialogContent>
          <DialogTitle>放弃这份共享草稿？</DialogTitle>
          <DialogDescription>将删除尚未采用的 {draft.changedCodes.length} 条变更。当前生效规则和历史版本保留。</DialogDescription>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDiscard(false)}>取消</Button>
            <Button variant="destructive" disabled={busy} onClick={() => { setDiscard(false); act({kind:'discard'}); }}>确认放弃</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </> : <p className="text-muted-foreground">编辑、启停和新增会保存到同一份共享草稿。核对影响后再采用，历史批次保留原口径。</p>}
    {action.isError && <p role="alert" className="text-destructive">{getApiErrorMessage(action.error)}</p>}
    <details className="border-t pt-3">
      <summary className="cursor-pointer font-medium"><History className="mr-2 inline size-4" />历史版本 · {history.length}</summary>
      <div className="mt-2 max-h-80 divide-y overflow-y-auto">
        {!history.length && <p className="text-muted-foreground">首次采用时会一并保留原有配置。</p>}
        {history.map(item => <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="min-w-0 flex-1 basis-56 space-y-1 break-words">
            <p className="font-medium">{item.hash.slice(0,12)} · {item.note || '调整规则'}{item.hash === activeHash ? ' · 与生效配置相同' : ''}</p>
            <p className="text-xs text-muted-foreground">{formatDateTime(item.at)} · {item.actor} · 点检版本 {item.executionId}</p>
            {!!item.changedCodes.length && <p className="text-xs">变更　{item.changedCodes.join('、')}</p>}
            {item.evidence && <p className="text-xs text-muted-foreground">{item.evidence.tableName} · 对照 {item.evidence.rows} 行 · 命中 {item.evidence.beforeHits} → {item.evidence.afterHits} · 字典 {item.evidence.dictionaryHash.slice(0,12)}</p>}
          </div>
          {item.hash !== activeHash && <Button variant="outline" size="sm" disabled={busy || !!draft} onClick={() => act({ kind:'restore', id:item.id })}>恢复为草稿</Button>}
        </div>)}
      </div>
      {!!draft && !!history.length && <p className="text-xs text-muted-foreground">采用或放弃现有草稿后，才可恢复历史版本。</p>}
    </details>
  </section>;
}

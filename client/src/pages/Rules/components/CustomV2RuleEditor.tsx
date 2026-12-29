import { useState, type FormEvent } from 'react';
import { FlaskConical, Plus, X } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@client/src/components/ui/button';
import { Input } from '@client/src/components/ui/input';
import { Textarea } from '@client/src/components/ui/textarea';
import { NativeSelect } from '@client/src/components/ui/native-select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@client/src/components/ui/dialog';
import { getApiErrorMessage } from '@client/src/lib/api-error';
import { useV2CustomSave } from '@client/src/hooks/useV2Trial';
import {
  V2_OUTCOME_LABELS, type V2Condition, type V2CustomField, type V2CustomRule, type V2CustomRuleRequest,
} from '@shared/v2-trial';
import {
  CONDITION_LIMIT, FIELD_LABEL, FAILURE, REQUIREMENT, WHEN, customError, customText, customDefinition,
  evaluateCustom, needsValue,
} from '@shared/v2-custom';

const empty: V2CustomRuleRequest = {
  name: '', field: 'internalCode', operator: 'required', values: [], onFail: 'remind',
  description: '', conditions: [], match: 'all',
};

function PickValue<T extends string>({ label, value, labels, change, disabled }: {
  label: string; value: T; labels: Record<T, string>; change: (value: T) => void; disabled?: boolean;
}) {
  return <NativeSelect aria-label={label} disabled={disabled} value={value} onChange={e => change(e.target.value as T)}>
    {(Object.keys(labels) as T[]).map(key => <option key={key} value={key}>{labels[key]}</option>)}
  </NativeSelect>;
}

function SampleCheck({ draft }: { draft: V2CustomRuleRequest }) {
  const [sample, setSample] = useState<Partial<Record<V2CustomField, string>>>({});
  const fields = [...new Set([...draft.conditions.map(c => c.field), draft.field])];
  const error = customError({ ...draft, name: '样例' });
  const result = error ? null : evaluateCustom(
    { ...draft, code: 'sample', enabled: true, notifyPolicy: 'record_only' }, sample, new Set(),
  );
  return <aside className="min-w-0 space-y-4 rounded-lg bg-muted/60 p-4 text-[13px]">
    <div>
      <h3 className="font-medium">规则预览</h3>
      <p className="mt-1 whitespace-pre-wrap break-words leading-6 text-muted-foreground [overflow-wrap:anywhere]">
        {error || customText(draft)}
      </p>
    </div>
    <div className="space-y-3 border-t border-border pt-4">
      <h3 className="flex items-center gap-2 font-medium"><FlaskConical className="size-4 text-primary" />试填一行</h3>
      {fields.map(f => <label key={f} className="block space-y-1">
        <span>{FIELD_LABEL[f]}</span>
        <Input aria-label={'样例' + FIELD_LABEL[f]} className="bg-card" maxLength={240} value={sample[f] ?? ''}
          placeholder="留空按空值判断" onChange={e => setSample({ ...sample, [f]: e.target.value })} />
      </label>)}
      <div role="status" className="break-words rounded-md border border-border bg-card p-3 leading-5 [overflow-wrap:anywhere]">
        {result ? <>
          <strong className={result.outcome === 'pass' ? 'text-status-pass' : result.outcome === 'block' ? 'text-status-block'
            : result.outcome === 'suspect' ? 'text-status-suspect' : result.outcome === 'remind' ? 'text-status-warn' : 'text-muted-foreground'}>
            {result.outcome === 'suspect' ? '待确认' : V2_OUTCOME_LABELS[result.outcome]}
          </strong>
          <p className="mt-1 whitespace-pre-wrap text-xs text-muted-foreground">{result.message}</p>
        </> : '填完检查要求后，自动显示结果'}
      </div>
      <p className="text-xs leading-5 text-muted-foreground">只试算这一条规则，不保存样例、不发通知。完整点检还会检查其他已启用规则。</p>
      {fields.some(f => f === 'category1' || f === 'category2') &&
        <p className="text-xs leading-5 text-muted-foreground">分类忽略首尾空格，编码与 IP 名称按原文比较。</p>}
    </div>
  </aside>;
}

export function CustomV2RuleEditor({ rule, template, version, onClose, onSaved }: {
  rule?: V2CustomRule; template?: V2CustomRule; version: string; onClose: () => void; onSaved: (code?: string) => void;
}) {
  const [opened] = useState(version);
  const [draft, setDraft] = useState(() => rule ? customDefinition(rule) :
    template ? { ...customDefinition(template), name: '' } : empty);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const save = useV2CustomSave();
  const pending = save.isPending;
  const stale = opened !== version;
  const update = (patch: Partial<V2CustomRuleRequest>) => {
    setDraft({ ...draft, ...patch });
    setError('');
    setConfirm(false);
  };
  const condition = (i: number, patch: Partial<V2Condition>) =>
    update({ conditions: draft.conditions.map((c, j) => i === j ? { ...c, ...patch } : c) });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending || stale) return;
    const invalid = customError(draft);
    if (invalid) { setError(invalid); return; }
    if (rule?.enabled && !confirm) { setConfirm(true); return; }
    save.mutate({ ruleVersion: opened, code: rule?.code, rule: customDefinition(draft) }, {
      onSuccess: config => {
        toast.success(rule ? '已保存，启用状态和通知设置保持不变' : '已保存为停用规则，启用后参与点检');
        onSaved(rule?.code ?? config.customRules.find(r => r.name === draft.name.trim())?.code);
      },
      onError: e => setError(getApiErrorMessage(e, '保存失败，请重新核对规则')),
    });
  };

  return <Dialog open onOpenChange={open => { if (!open && !pending) onClose(); }}>
    <DialogContent className="flex max-h-[92dvh] max-w-[860px] flex-col gap-0 overflow-hidden bg-card p-0">
      <DialogHeader className="border-b border-border px-5 py-4 text-left">
        <DialogTitle>{rule ? '编辑规则 · ' + rule.code : template ? '复制规则 · ' + template.code : '新建自定义规则'}</DialogTitle>
        <DialogDescription>{rule ? '保留原编号和通知设置。需更换检查字段时，可复制为新规则。' : '新规则默认停用、仅记录。启用后适用于所有使用 V2 的点检表。'}</DialogDescription>
      </DialogHeader>
      <form className="flex min-h-0 flex-col" onSubmit={submit}>
        <div className="grid min-h-0 gap-5 overflow-y-auto p-5 md:grid-cols-[minmax(0,1fr)_280px]">
          <fieldset disabled={pending} className="min-w-0 space-y-4 text-[13px] [&_[data-slot=native-select-wrapper]]:w-full">
            <label className="block space-y-1.5">规则名称
              <Input aria-label="规则名称" maxLength={60} value={draft.name} placeholder="例如 自研商品的编码格式"
                onChange={e => update({ name: e.target.value })} />
            </label>
            <section className="space-y-2 border-y border-border py-3">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-medium">适用条件</h3>
                {!draft.conditions.length && <span className="text-xs text-muted-foreground">全部应检行</span>}
                <Button className="ml-auto" type="button" variant="outline" size="sm" disabled={draft.conditions.length >= CONDITION_LIMIT}
                  onClick={() => update({ conditions: [...draft.conditions, { field: 'category1', operator: 'equals', value: '' }] })}>
                  <Plus />添加条件
                </Button>
              </div>
              {draft.conditions.length > 1 && <PickValue label="条件组合" value={draft.match}
                labels={{ all: '同时满足以下条件', any: '满足任一条件' }} change={match => update({ match })} />}
              {draft.conditions.map((c, i) => <div key={i}
                className="grid grid-cols-[1fr_1fr_32px] items-center gap-1.5 sm:grid-cols-[1.2fr_1fr_1fr_32px]">
                <PickValue label={'条件字段' + (i + 1)} value={c.field} labels={FIELD_LABEL} change={field => condition(i, { field })} />
                <PickValue label={'条件判断' + (i + 1)} value={c.operator} labels={WHEN}
                  change={operator => condition(i, { operator, value: '' })} />
                {needsValue(c.operator) && <Input className="max-sm:col-span-3 max-sm:row-start-2" aria-label={'条件值' + (i + 1)}
                  value={c.value} maxLength={120} placeholder="比较值" onChange={e => condition(i, { value: e.target.value })} />}
                <Button type="button" aria-label={'移除条件' + (i + 1)} variant="ghost" size="icon" className="col-start-3 row-start-1 size-8 sm:col-start-4"
                  onClick={() => update({ conditions: draft.conditions.filter((_, j) => j !== i) })}><X /></Button>
              </div>)}
            </section>
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1.5">检查字段
                <PickValue label="检查字段" disabled={!!rule} value={draft.field} labels={FIELD_LABEL} change={field => update({ field })} />
              </label>
              <label className="space-y-1.5">检查要求
                <PickValue label="检查要求" value={draft.operator} labels={REQUIREMENT}
                  change={operator => update({ operator, values: [] })} />
              </label>
            </div>
            {draft.operator !== 'required' && <label className="block space-y-1.5">目标值
              {draft.operator === 'allowed_values'
                ? <Textarea aria-label="目标值" rows={3} maxLength={3630} placeholder="每行一个，最多 30 个"
                    value={draft.values.join('\n')} onChange={e => update({ values: e.target.value.split('\n') })} />
                : <Input aria-label="目标值" maxLength={120} value={draft.values[0] ?? ''}
                    placeholder={draft.operator === 'format' ? '@@@&#####' : '请输入比较值'}
                    onChange={e => update({ values: [e.target.value] })} />}
              <span className="block text-xs leading-5 text-muted-foreground">{draft.operator === 'format'
                ? '每个 @ 代表一位大写英文字母，# 代表一位数字。其他字符原样匹配，例如 @@@&##### 可匹配 ABC&12345。'
                : draft.field === 'category1' || draft.field === 'category2' ? '分类两端的空格会被忽略。'
                  : '按原文比较，区分大小写、空格和全半角。'}</span>
            </label>}
            <div className="grid gap-3 sm:grid-cols-2"><label className="space-y-1.5">不符合时
              <PickValue label="不符合时" value={draft.onFail} labels={FAILURE} change={onFail => update({ onFail })} />
            </label>
            <div className="space-y-1.5">
              <span>通知策略</span>
              <div className="flex h-9 items-center text-muted-foreground">
                {rule?.notifyPolicy === 'notify' ? '允许通知' : '仅记录'} · 在规则详情调整
              </div>
            </div></div>
            <label className="block space-y-1.5">处理建议（选填）
              <Input aria-label="处理建议" maxLength={160} value={draft.description} placeholder="写给处理问题的同事"
                onChange={e => update({ description: e.target.value })} />
            </label>
          </fieldset>
          <SampleCheck draft={draft} />
        </div>
        <DialogFooter className="flex-wrap border-t border-border px-5 py-3 sm:items-center">
          {(stale || error || confirm) && <p role="alert" className="mr-auto text-xs text-status-block">
            {stale ? '规则已变化，请关闭后重新核对' : error || '该规则正在启用，确认后将用于后续点检。'}
          </p>}
          <Button type="button" variant="outline" disabled={pending} onClick={onClose}>取消</Button>
          <Button type="submit" disabled={pending || stale}>{pending ? '保存中…' : confirm ? '确认修改' : rule ? '保存修改' : '保存为停用'}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

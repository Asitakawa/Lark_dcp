import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';

import { Button } from '@client/src/components/ui/button';
import { Input } from '@client/src/components/ui/input';
import { Textarea } from '@client/src/components/ui/textarea';
import { NativeSelect, NativeSelectOption } from '@client/src/components/ui/native-select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader,
  DialogTitle } from '@client/src/components/ui/dialog';
import { getApiErrorMessage } from '@client/src/lib/api-error';
import { useCreateRule, useUpdateRule } from '@client/src/hooks/useInspection';
import { CUSTOM_VALUE_FIELDS, JUDGE_CLASS_LABELS, RULE_LEVEL_LABELS,
  type JudgeClass, type NotifyPolicy, type RuleLevel, type RuleRow } from '@shared/api.interface';

export const RuleEditor = ({ rule, version, onClose }: { rule?: RuleRow; version: string; onClose: () => void }) => {
  const [openedVersion] = useState(version);
  const create = useCreateRule(openedVersion);
  const update = useUpdateRule(openedVersion);
  const [notifyPolicy, setPolicy] = useState<NotifyPolicy>(rule?.notifyPolicy ?? 'record_only');
  const [name, setName] = useState(rule?.name ?? '');
  const [reference, setReference] = useState(rule?.docRef ?? '');
  const [field, setField] = useState(rule?.fieldName ?? 'IP名称');
  const [method, setMethod] = useState(rule?.judgeType ?? 'required_value');
  const [level, setLevel] = useState<RuleLevel>(rule?.level ?? 'remind');
  const [verdict, setVerdict] = useState<JudgeClass>(rule?.judgeClass ?? 'definite');
  const [values, setValues] = useState(rule?.params ?? '');
  const [start,setStart]=useState(rule?.appliesFrom ?? '');
  const [error, setError] = useState('');
  const valueRule = !rule || rule.judgeType === 'required_value' || rule.judgeType === 'allowed_values';
  const pending = create.isPending || update.isPending;

  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!name.trim()) { setError('请输入规则名称。'); return; }
    const payload = { name: name.trim(), docRef: reference.trim(), level, judgeClass: verdict, notifyPolicy };
    const callbacks = {
      onSuccess: () => { toast.success('已保存至草稿，生效规则保持不变'); onClose(); },
      onError: (failure: unknown) => setError(getApiErrorMessage(failure, '规则保存失败')),
    };
    if (!valueRule && rule) {
      update.mutate({ code: rule.code, payload:rule.appliesFrom?{...payload,appliesFrom:start}:payload }, callbacks);
      return;
    }
    const selectedField = CUSTOM_VALUE_FIELDS.find((item) => item === field);
    if (!selectedField || (method !== 'required_value' && method !== 'allowed_values')) return;
    if (method === 'allowed_values' && !values.trim()) { setError('请填写允许值。'); return; }
    const configuration = {
      ...payload, fieldName: selectedField, judgeType: method,
      params: method === 'allowed_values' ? values.trim() : '',
    } as const;
    if (rule) update.mutate({ code: rule.code, payload: configuration }, callbacks);
    else create.mutate(configuration, callbacks);
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) onClose(); }}>
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{rule ? `编辑规则 ${rule.code}` : '新建自定义规则'}</DialogTitle>
          <DialogDescription>先保存到共享草稿。完成同批对照并确认采用后，下一批点检才会使用。</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-4 text-sm">
          <label className="block space-y-1">规则名称
            <Input value={name} maxLength={80} required onChange={(event) => setName(event.target.value)} />
          </label>
          {valueRule && <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">检查字段
              <NativeSelect value={field} onChange={(event) => setField(event.target.value)}>
                {CUSTOM_VALUE_FIELDS.map((item) => <NativeSelectOption key={item}>{item}</NativeSelectOption>)}
              </NativeSelect>
            </label>
            <label className="space-y-1">检查方式
              <NativeSelect value={method} onChange={(event) => setMethod(event.target.value)}>
                <NativeSelectOption value="required_value">必填</NativeSelectOption>
                <NativeSelectOption value="allowed_values">允许值</NativeSelectOption>
              </NativeSelect>
            </label>
          </div>}
          {valueRule && method === 'allowed_values' && <label className="block space-y-1">允许值（每行一个）
            <Textarea value={values} required maxLength={12100} onChange={(event) => setValues(event.target.value)} />
            <span className="text-xs text-muted-foreground">空白值由必填规则检查。</span>
          </label>}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">问题级别
              <NativeSelect value={level} onChange={(event) =>
                setLevel(event.target.value === 'block' ? 'block' : 'remind')}>
                <NativeSelectOption value="block">{RULE_LEVEL_LABELS.block}</NativeSelectOption>
                <NativeSelectOption value="remind">{RULE_LEVEL_LABELS.remind}</NativeSelectOption>
              </NativeSelect>
            </label>
            <label className="space-y-1">判断结果
              <NativeSelect value={verdict} onChange={(event) =>
                setVerdict(event.target.value === 'suspect' ? 'suspect' : 'definite')}>
                <NativeSelectOption value="definite">{JUDGE_CLASS_LABELS.definite}</NativeSelectOption>
                <NativeSelectOption value="suspect">{JUDGE_CLASS_LABELS.suspect}</NativeSelectOption>
              </NativeSelect>
            </label>
          </div>
          <label className="block space-y-1">通知策略
            <NativeSelect aria-label="通知策略" value={notifyPolicy} onChange={event =>
              setPolicy(event.target.value === 'notify' ? 'notify' : 'record_only')}>
              <NativeSelectOption value="record_only">仅记录</NativeSelectOption>
              <NativeSelectOption value="notify">允许通知</NativeSelectOption>
            </NativeSelect>
            <span className="text-xs text-muted-foreground">仅记录的规则不发整改消息。疑似项须人工复核。</span>
          </label>
          {rule?.origin === 'custom' && (field !== rule.fieldName || method !== rule.judgeType) &&
            <p className="text-sm text-amber-700">更换已生效的字段或检查方式会分配新编号，原编号和历史记录将保留。</p>}
          {rule?.code === 'CD-08' &&
            <p className="text-sm text-muted-foreground">跨项目同码只提供复核线索，此项始终按疑似处理。</p>}
          {rule?.appliesFrom && <label className="block space-y-1">建档申请时间起始日（含当天，北京时间）
            <Input required type="date" value={start} onChange={e=>setStart(e.target.value)} />
            <span className="text-xs text-muted-foreground">早于该日期跳过本规则，缺失申请时间列为待核实。仅影响后续批次。</span>
          </label>}
          <label className="block space-y-1">标准依据
            <Input value={reference} placeholder="例如 标准 §6.1" maxLength={120}
              onChange={(event) => setReference(event.target.value)} />
          </label>
          {version !== openedVersion && <p role="alert">草稿已更新，请关闭后重新编辑。</p>}
          {error && <p role="alert" className="text-status-block">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>取消</Button>
            <Button type="submit" disabled={pending || version !== openedVersion}>{pending ? '保存中…' : '保存草稿'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

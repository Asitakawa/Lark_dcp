import { useId, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@client/src/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@client/src/components/ui/dialog';
import { Input } from '@client/src/components/ui/input';
import { getApiErrorMessage } from '@client/src/lib/api-error';
import { validMinute } from '@shared/application-period';
import type { TrainingSummary } from '@shared/training';

interface Props {
  training: TrainingSummary;
  canEdit: boolean;
  editing: boolean;
  onEdit: (open: boolean) => void;
  onSave: (trainingAt: string | null) => Promise<unknown>;
}

function TrainingTimeDialog({ training, onEdit, onSave }: Pick<Props, 'training' | 'onEdit' | 'onSave'>) {
  const [initial] = useState(training.trainingAt);
  const [draft, setDraft] = useState(initial ?? '');
  const [clearing, setClearing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState('');
  const inputId = useId();
  const stale = initial !== training.trainingAt;
  const disabled = stale || saving || (clearing ? !initial : !validMinute(draft) || draft === initial);

  async function save() {
    if (disabled) return;
    setSaving(true);
    setFailure('');
    try {
      await onSave(clearing ? null : draft);
      toast.success(clearing ? '已清除培训完成时间' : '已保存培训完成时间');
      onEdit(false);
    } catch (error) {
      setFailure(getApiErrorMessage(error, '保存失败，请刷新后重试。'));
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!saving) onEdit(open); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto bg-card p-5 sm:max-w-[440px]" showCloseButton={!saving}>
        <DialogHeader className="pr-5 text-left">
          <DialogTitle className="text-[16px] leading-6">
            {clearing ? '清除培训时间' : initial ? '修改培训时间' : '设置培训时间'}
          </DialogTitle>
          <DialogDescription className="text-[13px] leading-5">
            {clearing
              ? '清除后，当前环境默认展示全部记录。已保存的点检结果不会改变。'
              : '保存后，当前环境的成员默认查看培训完成后新增的申请。只想临时查看时，请使用临时分界。'}
          </DialogDescription>
        </DialogHeader>
        <form className="min-w-0 space-y-4" onSubmit={event => { event.preventDefault(); void save(); }}>
          {clearing ? (
            <p className="tnum text-sm">原培训时间　{initial?.replace('T', ' ')}（北京时间）</p>
          ) : (
            <div className="min-w-0 space-y-2">
              <label htmlFor={inputId} className="text-[13px] font-medium">培训完成时间（北京时间）</label>
              <Input
                id={inputId} type="datetime-local" required step={60} value={draft}
                className="tnum max-w-full" disabled={saving || stale}
                onChange={event => { setDraft(event.target.value); setFailure(''); }}
              />
              <p className="text-xs leading-5 text-muted-foreground">晚于培训完成时间的申请为新增，其他时间明确的申请为存量。</p>
            </div>
          )}
          {(failure || (stale && !saving)) && (
            <p role="alert" className="text-xs leading-5 text-destructive">
              {stale ? '培训时间已变化，请关闭后重新核对。' : failure}
            </p>
          )}
          <DialogFooter className="flex-row flex-wrap justify-end">
            {initial && !clearing && (
              <Button
                type="button" size="sm" variant="ghost" className="mr-auto px-1 text-muted-foreground"
                disabled={saving || stale} onClick={() => { setClearing(true); setFailure(''); }}
              >
                清除时间
              </Button>
            )}
            <Button type="button" variant="outline" disabled={saving} onClick={() => onEdit(false)}>取消</Button>
            <Button type="submit" disabled={disabled}>{saving ? '保存中…' : clearing ? '确认清除' : '保存'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function TrainingBaseline({ training, canEdit, editing, onEdit, onSave }: Props) {
  const { trainingAt, scanId, afterRows, noncompliantRows, issueItems, unknownRows, scopeType } = training;
  const counts = [
    ['培训后新增（行）', afterRows], ['未通过（行）', noncompliantRows],
    ['命中（项）', issueItems], ['时间待核实（行）', unknownRows],
  ] as const;

  return (
    <>
      {trainingAt && (
        <details className="rounded-lg border border-border bg-card p-4">
          <summary className="cursor-pointer text-[13px] font-medium">
            培训后新增申请
            <span className="tnum ml-2 inline-block text-[11px] font-normal text-muted-foreground">
              默认培训时间 · {trainingAt.replace('T', ' ')}（北京时间）
            </span>
          </summary>
          {scanId ? (
            <>
              <dl className="mt-3 grid grid-cols-2 gap-3 border-t pt-3 sm:grid-cols-4">
                {counts.map(([label, count]) => (
                  <div key={label}>
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="tnum mt-1 text-lg font-semibold">{count.toLocaleString('zh-CN')}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-2 text-xs leading-5 text-muted-foreground">
                最近成功批次 {scanId.slice(0, 8)} · {scopeType === 'scoped' ? '限定范围' : scopeType === 'full' ? '全表' : '按批次范围'}。
                按默认培训时间统计，不随临时分界变化。时间待核实的记录单列。
              </p>
            </>
          ) : <p className="mt-2 text-xs text-muted-foreground">当前环境尚无成功的点检批次。</p>}
        </details>
      )}
      {canEdit && editing && <TrainingTimeDialog training={training} onEdit={onEdit} onSave={onSave} />}
    </>
  );
}

import { useState } from 'react';
import { Pencil, Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@client/src/components/ui/button';
import { Input } from '@client/src/components/ui/input';
import { Textarea } from '@client/src/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@client/src/components/ui/dialog';
import { useV2RuleUpdate } from '@client/src/hooks/useV2Trial';
import { getApiErrorMessage } from '@client/src/lib/api-error';
import {
  effectiveKeywords, nameFilter, validName, termListError, RULE_TERM_LIMIT, RULE_TERM_LENGTH,
  V2_DEFAULT_KEYWORDS, type V2RuleSetting,
} from '@shared/v2-trial';

type Props = { rule: V2RuleSetting; version: string; canEdit: boolean; busy: boolean };

export function RuleTerms({ rule, version, canEdit, busy }: Props) {
  const [open, setOpen] = useState(false);
  const exclude = rule.code === 'CD-05';
  const title = exclude ? '排除词' : '分类关键词';
  const words = exclude ? rule.excludedTerms ?? [] : effectiveKeywords(rule.code, rule);
  const supported = exclude ? Array.isArray(rule.excludedTerms) :
    Array.isArray(rule.keywordsAdd) && Array.isArray(rule.keywordsRemove);
  if (!supported) return <p className="mt-2 text-muted-foreground">当前服务版本暂不支持词表编辑。</p>;
  return <section className="mt-3 rounded-lg border border-border bg-card p-3">
    <div className="flex items-center justify-between gap-2">
      <h3 className="font-medium">{title} · {words.length}</h3>
      {canEdit && <Button size="sm" type="button" variant="outline" disabled={busy} onClick={() => setOpen(true)}>
        <Pencil />编辑{title}
      </Button>}
    </div>
    <p className="mt-2 break-words text-muted-foreground [overflow-wrap:anywhere]" aria-label={rule.code + ' 已保存词表'}>
      {words.join('、') || '未设置，按原始品名比较'}
    </p>
    {canEdit && open && <TermEditor rule={rule} version={version} words={words} title={title} close={() => setOpen(false)} />}
  </section>;
}

function TermEditor({ rule, version, words, title, close }: Pick<Props, 'rule' | 'version'> & {
  words: string[]; title: string; close: () => void;
}) {
  const [base] = useState({ version, words });
  const [draft, setDraft] = useState(words);
  const [input, setInput] = useState('');
  const [sample, setSample] = useState('');
  const [error, setError] = useState('');
  const mutation = useV2RuleUpdate();
  const pending = mutation.isPending;
  const stale = version !== base.version;
  const exclude = rule.code === 'CD-05';
  const defaults = V2_DEFAULT_KEYWORDS[rule.code] ?? [];
  const additions = input.split(/[\n,，、;；]+/u).map(word => word.trim()).filter(Boolean);
  const next = [...new Set([...draft, ...additions])];
  const added = next.filter(word => !base.words.includes(word));
  const removed = base.words.filter(word => !next.includes(word));
  const changed = !!(added.length || removed.length);
  const extra = next.filter(word => !defaults.includes(word));
  const invalid = termListError(extra) || (!exclude && !next.length ? '请至少保留一个关键词，或停用这条规则。' : '');
  const warning = stale ? '规则已被更新，请关闭窗口后重新核对。' : invalid || error;
  const update = (list: string[]) => { setDraft(list); setInput(''); setError(''); };
  const add = () => {
    if (!additions.length || invalid) return;
    if (next.length === draft.length) { setError('这些词已在清单中'); return; }
    update(next);
  };
  const save = () => {
    if (pending || stale || !changed || invalid) return;
    const terms = exclude ? { excludedTerms: next } :
      { keywordsAdd: extra, keywordsRemove: defaults.filter(word => !next.includes(word)) };
    mutation.mutate({ code: rule.code, payload: { ...terms, ruleVersion: base.version } }, {
      onSuccess: () => { toast.success(rule.code + ' ' + title + '已保存'); close(); },
      onError: e => setError(getApiErrorMessage(e, '保存失败，请重新核对词表')),
    });
  };
  const compared = exclude && !invalid ? nameFilter(next)(sample) : '';
  const hits = next.filter(word => sample.includes(word));
  return <Dialog open onOpenChange={show => { if (!show && !pending) close(); }}>
    <DialogContent className="flex max-h-[92dvh] max-w-[580px] flex-col gap-0 overflow-hidden bg-card p-0">
      <DialogHeader className="border-b border-border px-5 py-4 text-left">
        <DialogTitle>{rule.code} · 编辑{title}</DialogTitle>
        <DialogDescription>{exclude ? '比对前从申请和中台品名中同时移除这些词。原始品名保留，其他规则不受影响。'
          : '按品名是否包含任一关键词核对二级分类。点词旁的叉号移除，保存后只影响这条规则。'}</DialogDescription>
      </DialogHeader>
      <fieldset disabled={pending || stale} className="min-h-0 min-w-0 space-y-4 overflow-y-auto px-5 py-4 text-[13px]">
        <div>
          <div className="mb-2 flex items-center justify-between">
            <span className="font-medium">{title} · {draft.length}{next.length > draft.length && <span className="ml-2 text-xs text-muted-foreground">待添加 {next.length - draft.length} 个</span>}</span>
            <Button size="sm" variant="ghost" type="button" onClick={() => update(defaults)}>
              {exclude ? '清空排除词' : '恢复默认词'}
            </Button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {draft.map(word => <button type="button" key={word} aria-label={'移除' + word}
              onClick={() => { setDraft(draft.filter(w => w !== word)); setError(''); }}
              className="inline-flex max-w-full items-center gap-1 rounded-md bg-accent px-2.5 py-1.5 text-primary hover:bg-muted">
              <span className="break-all">{word}</span><X className="size-3.5 shrink-0" />
            </button>)}
            {!draft.length && !additions.length && <span className="text-muted-foreground">{exclude ? '暂不排除任何词' : '请添加关键词'}</span>}
          </div>
        </div>
        <div>
          <label className="block space-y-1.5">
            <span className="font-medium">添加{title}</span>
            <Textarea aria-label={'添加' + title} rows={2} maxLength={(RULE_TERM_LENGTH + 1) * RULE_TERM_LIMIT}
              value={input} placeholder={exclude ? '例如 京东定制、整盒' : '输入或粘贴多个词'}
              onChange={e => { setInput(e.target.value); setError(''); }} />
          </label>
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="text-xs leading-5 text-muted-foreground">顿号、逗号或换行分隔。保存时包含输入框里的词，最多{exclude ? '配置' : '新增'} {RULE_TERM_LIMIT} 个词。</span>
            <Button size="sm" variant="outline" type="button" onClick={add} disabled={!additions.length || !!invalid}><Plus />添加</Button>
          </div>
        </div>
        <div className="space-y-2 rounded-lg bg-muted/50 p-3">
          <label className="block space-y-1.5">
            <span className="font-medium">试填品名</span>
            <Input aria-label="试填品名" className="bg-card" value={sample} maxLength={240}
              placeholder="仅预览词表效果，不保存样例" onChange={e => setSample(e.target.value)} />
          </label>
          {!!sample && !invalid && <p role="status" className="break-all text-xs leading-5 text-primary">
            {exclude ? validName(sample, compared) ? '用于比较的品名为「' + compared + '」' : '没有有效品名，无法判定'
              : hits.length ? '命中「' + hits.join('、') + '」' : '未命中关键词'}
          </p>}
        </div>
      </fieldset>
      <DialogFooter className="flex-wrap border-t border-border p-4 sm:items-center">
        <p className="mr-auto text-xs text-muted-foreground">新增 {added.length} · 移除 {removed.length} · 保存后用于后续 V2 点检</p>
        {warning && <p role="alert" className="w-full text-xs text-status-block">{warning}</p>}
        <Button type="button" size="sm" variant="outline" disabled={pending} onClick={close}>取消</Button>
        <Button type="button" size="sm" disabled={pending || stale || !!invalid || !changed} onClick={save}>
          {pending ? '保存中…' : '保存' + title}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

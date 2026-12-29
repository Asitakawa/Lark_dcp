import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@client/src/components/ui/select';
import { Button } from '@client/src/components/ui/button';
import { Switch } from '@client/src/components/ui/switch';
import { TableCell, TableRow } from '@client/src/components/ui/table';
import { RuleStamp } from '@client/src/components/biz/Badges';
import { useUpdateRule } from '@client/src/hooks/useInspection';
import { getApiErrorMessage } from '@client/src/lib/api-error';
import { cn } from '@client/src/lib/utils';
import { formatCount } from '@client/src/utils/format';
import {
  JUDGE_CLASS_LABELS,
  RULE_LEVELS,
  RULE_LEVEL_LABELS,
  RULE_ORIGIN_LABELS,
  type RuleLevel,
  type RuleRow,
} from '@shared/api.interface';

import { RuleEditor } from './RuleEditor';
import { isRuleLevel, judgeTypeLabel } from './rule-meta';

interface RuleTableRowProps {
  rule: RuleRow;
  version: string;
}

const LEVEL_TEXT: Record<RuleLevel, string> = {
  block: 'text-status-block',
  remind: 'text-status-warn',
};

const cellText = 'px-3 py-2';

const RuleTableRow = ({ rule, version }: RuleTableRowProps) => {
  const [editing, setEditing] = useState(false);
  const updateRule = useUpdateRule(version);
  const [enabled, setEnabled] = useState<boolean>(rule.enabled);
  const [level, setLevel] = useState<RuleLevel>(rule.level);

  useEffect(() => {
    setEnabled(rule.enabled);
    setLevel(rule.level);
  }, [rule.enabled, rule.level]);

  const handleEnabled = (next: boolean): void => {
    setEnabled(next);
    updateRule.mutate(
      { code: rule.code, payload: { enabled: next } },
      {
        onSuccess: () => toast.success('已保存至草稿，生效规则保持不变'),
        onError: (error: unknown) => {
          toast.error(getApiErrorMessage(error));
          setEnabled(rule.enabled);
        },
      },
    );
  };

  const handleLevel = (value: string): void => {
    if (!isRuleLevel(value)) return;
    const previous: RuleLevel = level;
    setLevel(value);
    updateRule.mutate(
      { code: rule.code, payload: { level: value } },
      {
        onSuccess: () => toast.success('已保存至草稿，生效规则保持不变'),
        onError: (error: unknown) => {
          toast.error(getApiErrorMessage(error));
          setLevel(previous);
        },
      },
    );
  };

  return (
    <TableRow className={cn('transition-opacity', rule.enabled ? '' : 'opacity-55')}>
      <TableCell className={cn(cellText, 'w-[88px]')}>
        <RuleStamp code={rule.code} />
      </TableCell>

      <TableCell className={cn(cellText, 'min-w-[220px] max-w-[280px] whitespace-normal')}>
        <div className="flex items-center gap-1.5">
          <p className="text-[13px] leading-5 text-foreground">{rule.name}</p>
          {rule.appliesFrom && <p className="text-xs text-muted-foreground">申请日期 ≥ {rule.appliesFrom}</p>}
          <span className="shrink-0 rounded-sm border border-border px-1 text-[10px] leading-4 text-muted-foreground">
            {RULE_ORIGIN_LABELS[rule.origin]}
          </span>
        </div>
        <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>编辑规则</Button>
        {editing && <RuleEditor rule={rule} version={version} onClose={() => setEditing(false)} />}
        {rule.docRef ? (
          <p className="text-[11px] leading-4 text-muted-foreground">{rule.docRef}</p>
        ) : null}
        {rule.skipReason ? (
          <p className="text-[11px] leading-4 text-status-warn">停用原因：{rule.skipReason}</p>
        ) : null}
      </TableCell>

      <TableCell className={cn(cellText, 'whitespace-normal text-[12px] leading-4 text-muted-foreground')}>
        {rule.fieldName}
      </TableCell>

      <TableCell className={cn(cellText, 'w-[92px]')}>
        <Select disabled={updateRule.isPending} value={level} onValueChange={handleLevel}>
          <SelectTrigger
            size="sm"
            aria-label={`${rule.code} 级别`}
            className={cn('w-[78px] text-[12px]', LEVEL_TEXT[level])}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {RULE_LEVELS.map((value: RuleLevel) => (
              <SelectItem key={value} value={value}>
                {RULE_LEVEL_LABELS[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </TableCell>

      <TableCell className={cn(cellText, 'w-[150px] whitespace-normal')}>
        <span
          className={cn(
            'text-[12px] leading-4',
            rule.judgeClass === 'suspect' ? 'text-status-suspect' : 'text-foreground',
          )}
        >
          {judgeTypeLabel(rule.judgeType)} · {JUDGE_CLASS_LABELS[rule.judgeClass]}
        </span>
      </TableCell>

      <TableCell className={cn(cellText, 'w-[64px]')}>
        <Switch
          checked={enabled}
          onCheckedChange={handleEnabled}
          disabled={updateRule.isPending}
          aria-label={`启用规则 ${rule.code}`}
        />
      </TableCell>

      <TableCell className={cn(cellText, 'w-[220px] whitespace-normal')}>
        <span className="rule-mono line-clamp-2 break-all text-[11px] leading-4 text-muted-foreground">
          {rule.params ? rule.params : '—'}
        </span>
      </TableCell>

      <TableCell className={cn(cellText, 'w-[124px]')}>
        <div className="flex items-center gap-1.5" aria-label="命中 / 检查 / 跳过">
          <span
            className={cn(
              'tnum w-8 text-right text-[12px]',
              rule.hitCount > 0 ? 'font-medium text-status-block' : 'text-muted-foreground',
            )}
          >
            {formatCount(rule.hitCount)}
          </span>
          <span className="text-[11px] text-muted-foreground/50">/</span>
          <span className="tnum w-10 text-right text-[12px] text-foreground">
            {formatCount(rule.checkCount)}
          </span>
          <span className="text-[11px] text-muted-foreground/50">/</span>
          <span className="tnum w-8 text-right text-[12px] text-muted-foreground">
            {formatCount(rule.skipCount)}
          </span>
        </div>
      </TableCell>
    </TableRow>
  );
};

export default RuleTableRow;

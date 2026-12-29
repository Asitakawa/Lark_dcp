import { Search, SlidersHorizontal } from 'lucide-react';
import { Input } from '@client/src/components/ui/input';
import { Button } from '@client/src/components/ui/button';
import type { IssueStatus, RuleEngine, RuleLevel } from '@shared/api.interface';
import { ISSUE_STATUSES, ISSUE_STATUS_LABELS, RULE_ENGINE_LABELS, RULE_ENGINES, RULE_LEVELS, RULE_LEVEL_LABELS } from '@shared/api.interface';

import FilterSelect from '@client/src/components/biz/FilterSelect';

export interface LedgerFilterValues {
  sourceTableId?: string;
  status?: IssueStatus;
  department?: string;
  ruleCode?: string;
  ruleEngine?: RuleEngine | 'all';
  level?: RuleLevel;
  keyword?: string;
}

interface LedgerFiltersProps {
  value: LedgerFilterValues;
  keywordInput: string;
  batch?: boolean;
  sources: Array<{ id: string; name: string }>;
  departments: string[];
  rules: Array<{ code: string; name: string }>;
  onKeywordInputChange: (value: string) => void;
  onKeywordCommit: () => void;
  onChange: (patch: Partial<LedgerFilterValues>) => void;
}

const isIssueStatus = (value: string): value is IssueStatus =>
  (ISSUE_STATUSES as readonly string[]).includes(value);

const isRuleLevel = (value: string): value is RuleLevel => (RULE_LEVELS as readonly string[]).includes(value);

/** 待补齐（pending_fill）仅为历史值，不进入筛选项。 */
const STATUS_OPTIONS = ISSUE_STATUSES.filter((status: IssueStatus) => status !== 'pending_fill').map(
  (status: IssueStatus) => ({
    value: status,
    label: ISSUE_STATUS_LABELS[status],
  }),
);

const LEVEL_OPTIONS = RULE_LEVELS.map((level) => ({
  value: level,
  label: RULE_LEVEL_LABELS[level],
}));

const ENGINE_OPTIONS = [
  { value: 'all', label: '全部规则引擎' },
  ...RULE_ENGINES.map((engine) => ({ value: engine, label: RULE_ENGINE_LABELS[engine] })),
];

const QUICK_STATUSES: Array<{ value: IssueStatus | undefined; label: string }> = [
  { value: undefined, label: '全部' },
  { value: 'pending_confirm', label: '待确认' },
  { value: 'pending_fix', label: '待修正' },
];

const LedgerFilters = ({
  value,
  keywordInput,
  batch,
  sources,
  departments,
  rules,
  onKeywordInputChange,
  onKeywordCommit,
  onChange,
}: LedgerFiltersProps) => {
  const secondaryCount = [
    value.sourceTableId,
    value.department,
    value.ruleCode,
    value.level,
    value.status && value.status !== 'pending_confirm' && value.status !== 'pending_fix' ? value.status : undefined,
  ].filter(Boolean).length;

  return (
    <div className="space-y-3 rounded-lg border border-border bg-card p-3 sm:p-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <label className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={keywordInput}
            onChange={(event) => onKeywordInputChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') onKeywordCommit();
            }}
            placeholder="搜索商品名称、商品代码、内部产品编码"
            aria-label="关键词搜索"
            className="h-9 w-full pl-9 text-[13px]"
          />
        </label>
        <div className="flex flex-wrap items-center gap-1.5">
          {QUICK_STATUSES.map((item) => {
            const active = value.status === item.value;
            return (
              <Button
                key={item.label}
                type="button"
                size="sm"
                variant={active ? 'default' : 'outline'}
                aria-pressed={active}
                onClick={() => onChange({ status: item.value })}
              >
                {item.label}
              </Button>
            );
          })}
        </div>
      </div>

      <details>
        <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[12px] text-muted-foreground transition-colors hover:text-foreground">
          <SlidersHorizontal className="size-3.5" />
          更多筛选{secondaryCount > 0 ? ` (${secondaryCount})` : ''}
        </summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          <label className="grid gap-1 text-[11px] text-muted-foreground">
            数据来源
            <FilterSelect
              value={value.sourceTableId}
              placeholder="全部数据表"
              className="w-full"
              options={[...new Map(sources.map((s) => [s.id, { value: s.id, label: s.name }])).values()]}
              onChange={(sourceTableId) => onChange({ sourceTableId })}
            />
          </label>
          <label className="grid gap-1 text-[11px] text-muted-foreground">
            {batch ? '点检时状态' : '问题状态'}
            <FilterSelect
              value={value.status}
              placeholder="全部状态"
              options={
                batch
                  ? STATUS_OPTIONS.filter((o) => o.value === 'pending_fix' || o.value === 'pending_confirm')
                  : STATUS_OPTIONS
              }
              onChange={(next) => onChange({ status: next && isIssueStatus(next) ? next : undefined })}
              className="w-full"
            />
          </label>
          <label className="grid gap-1 text-[11px] text-muted-foreground">
            所属部门
            <FilterSelect
              value={value.department}
              placeholder="全部部门"
              options={departments.map((department) => ({ value: department, label: department }))}
              onChange={(next) => onChange({ department: next })}
              className="w-full"
            />
          </label>
          {!batch && <label className="grid gap-1 text-[11px] text-muted-foreground">
            规则引擎
            <FilterSelect
              value={value.ruleEngine ?? 'all'}
              placeholder="全部规则引擎"
              options={ENGINE_OPTIONS}
              onChange={(next) => onChange({ ruleEngine: next === 'v2' || next === 'legacy' ? next : 'all', ruleCode: undefined })}
              className="w-full"
            />
          </label>}
          <label className="grid gap-1 text-[11px] text-muted-foreground">
            检查规则
            <FilterSelect
              value={value.ruleCode}
              placeholder="全部规则"
              options={rules.map((rule) => ({ value: rule.code, label: `${rule.code} ${rule.name}` }))}
              onChange={(next) => onChange({ ruleCode: next })}
              className="w-full"
            />
          </label>
          <label className="grid gap-1 text-[11px] text-muted-foreground">
            问题级别
            <FilterSelect
              value={value.level}
              placeholder="全部级别"
              options={LEVEL_OPTIONS}
              onChange={(next) => onChange({ level: next && isRuleLevel(next) ? next : undefined })}
              className="w-full"
            />
          </label>
        </div>
      </details>
    </div>
  );
};

export default LedgerFilters;

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Copy, Pencil, Plus, RefreshCw, Search, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';

import { useRuntime } from '@client/src/components/Runtime';
import { RuleStamp } from '@client/src/components/biz/Badges';
import { Button } from '@client/src/components/ui/button';
import { Input } from '@client/src/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@client/src/components/ui/select';
import { Skeleton } from '@client/src/components/ui/skeleton';
import { Switch } from '@client/src/components/ui/switch';
import { useV2Config, useV2EngineUpdate, useV2ProductNameUpdate, useV2RuleUpdate } from '@client/src/hooks/useV2Trial';
import { getApiErrorMessage } from '@client/src/lib/api-error';
import type { RuleEngine } from '@shared/api.interface';
import { isV2ProductNameRule, effectiveKeywords, isKeywordRule, type V2RuleSetting, type V2CustomRule } from '@shared/v2-trial';
import { CUSTOM_LIMIT, FAILURE } from '@shared/v2-custom';
import { RuleTerms } from './RuleTerms';
import { CustomV2RuleEditor } from './CustomV2RuleEditor';

type RuleGroup = 'all' | 'IP' | 'CD' | 'CL' | 'productName';

const GROUPS: Array<{ key: RuleGroup; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'IP', label: 'IP' },
  { key: 'CD', label: '编码' },
  { key: 'CL', label: '分类' },
  { key: 'productName', label: '商品名称' },
];

const inRuleGroup = (rule: V2RuleSetting, group: RuleGroup): boolean =>
  group === 'productName' ? isV2ProductNameRule(rule.code) : group === 'all' || rule.code.startsWith(group);

const shortStandard = (explanation: string): string => {
  const first = explanation.split(/[。；]/)[0]?.trim();
  return first ? `${first}。` : explanation;
};

const V2RulePanel = () => {
  const { role, mode } = useRuntime();
  const canEdit = role === 'super' && mode !== 'stopped';
  const configQuery = useV2Config();
  const engineMutation = useV2EngineUpdate();
  const productNameMutation = useV2ProductNameUpdate();
  const ruleMutation = useV2RuleUpdate();
  const saving = engineMutation.isPending || productNameMutation.isPending || ruleMutation.isPending;
  const [group, setGroup] = useState<RuleGroup>('all');
  const [query, setQuery] = useState('');
  const [customOnly, setCustomOnly] = useState(false);
  const [editor, setEditor] = useState<{ rule?: V2CustomRule; template?: V2CustomRule } | null>(null);
  const [savedCode, setSavedCode] = useState<string>();
  const savedEntry = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const entry = savedEntry.current;
    if (!entry || !savedCode) return;
    entry.open = true;
    entry.scrollIntoView({ block: 'nearest' });
    setSavedCode(undefined);
  }, [savedCode]);
  const config = configQuery.data;

  const rules = useMemo(() => {
    if (!config) return [];
    const keyword = query.trim().toLowerCase();
    return config.rules.filter((rule) => {
      // “全部”与上方启用总数、搜索和刷新后的清单一致，自定义视图只做筛选。
      const inGroup = customOnly ? rule.code.startsWith('UD-') : inRuleGroup(rule, group);
      const haystack = [rule.code, rule.name, rule.fieldName, rule.clause, rule.explanation,
        ...(isKeywordRule(rule.code) ? effectiveKeywords(rule.code, rule) : rule.excludedTerms ?? [])].join(' ').toLowerCase();
      return inGroup && (!keyword || haystack.includes(keyword));
    });
  }, [config, group, query, customOnly]);

  const groupCount = (key: RuleGroup): number => {
    if (!config) return 0;
    return config.rules.filter((rule: V2RuleSetting) => inRuleGroup(rule, key)).length;
  };

  const switchEngine = (engine: RuleEngine): void => {
    if (!config || !canEdit || saving) return;
    engineMutation.mutate(
      { engine, ruleVersion: config.ruleVersion },
      {
        onSuccess: () => toast.success(engine === 'v2' ? '已启用 V2 修订稿规则' : '已切回旧版规则'),
        onError: (error) => toast.error(getApiErrorMessage(error, '切换规则引擎失败')),
      },
    );
  };

  const toggleProductName = (): void => {
    if (!config || !canEdit || saving) return;
    const productNamePaused = !config.productNamePaused;
    productNameMutation.mutate(
      { productNamePaused, ruleVersion: config.ruleVersion },
      {
        onSuccess: () => toast.success(productNamePaused ? '已暂停商品名称规则' : '商品名称规则已按原设置恢复'),
        onError: (error) => toast.error(getApiErrorMessage(error, '更新商品名称规则失败')),
      },
    );
  };

  if (configQuery.isLoading) {
    return (
      <div className="space-y-3 rounded-lg border border-border bg-card p-4">
        <Skeleton className="h-5 w-64" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
      </div>
    );
  }

  if (configQuery.isError || !config) {
    return (
      <p role="alert" className="rounded-lg border border-status-block/30 bg-status-block/8 px-4 py-3 text-[12px] text-status-block">
        {getApiErrorMessage(configQuery.error, 'V2 规则配置加载失败')}
      </p>
    );
  }

  const customRules = config.customRules ?? [];
  const enabledCount = config.rules.filter(rule => rule.enabled).length;
  const customEnabledCount = customRules.filter((rule) => rule.enabled).length;
  const full = customRules.length >= CUSTOM_LIMIT;
  const showCustom = (only: boolean) => {
    setCustomOnly(only);
    setQuery('');
    setGroup('all');
  };
  const nameRuleCount = config.rules.filter(
    (rule: V2RuleSetting) => isV2ProductNameRule(rule.code) && rule.configuredEnabled,
  ).length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-3 rounded-lg border border-border bg-card px-4 py-3">
        <div className="min-w-0 flex-1 basis-64">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-sm font-semibold">V2 点检规则</h2>
            <span className="tnum rounded-md bg-accent px-2 py-1 text-xs text-primary">已启用 {enabledCount} / {config.rules.length} 条</span>
            {customRules.length > 0 && <span className="tnum text-xs text-muted-foreground">含自定义 {customEnabledCount} 条</span>}
          </div>
          <p className="tnum mt-1 text-xs leading-5 text-muted-foreground">
            {config.engine === 'v2' ? '用于手动、定时和机器人点检' : '当前使用旧版引擎，以下 V2 规则暂不生效'}
            {' · '}{config.ruleVersion}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label="刷新规则"
          onClick={() => void configQuery.refetch()}
          disabled={saving || configQuery.isFetching}
        >
          <RefreshCw className={configQuery.isFetching ? 'animate-spin' : undefined} />
        </Button>
        <Button type="button" size="sm" variant={customOnly ? 'default' : 'outline'} onClick={() => showCustom(!customOnly)}>
          {customOnly ? '返回全部' : '自定义规则 ' + customRules.length}
        </Button>
        {canEdit && <Button type="button" size="sm" disabled={saving || full || !config.customRules}
          onClick={() => setEditor({})}><Plus />新建自定义规则</Button>}
      </div>

      {customOnly ? <p className="px-1 text-xs leading-5 text-muted-foreground">
        自定义规则与内置标准一起检查，适用于所有 V2 点检表。已配置 {customRules.length} / {CUSTOM_LIMIT} 条。
        {full && '已达上限，可编辑现有规则。'}
      </p> : <section className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card px-4 py-3">
        <div className="min-w-0 flex-1 basis-64">
          <h2 className="text-[13px] font-medium">
            商品名称规则 · {config.productNamePaused ? '已暂停' : '按单条设置执行'}
          </h2>
          <p className="tnum mt-1 text-[12px] leading-5 text-muted-foreground">
            IP-06、CD-05、CL-04 至 CL-07
            {config.productNamePaused
              ? ` 不参与点检，恢复后将按原设置启用 ${nameRuleCount} 条。`
              : ` 中已启用 ${nameRuleCount} 条。暂停会保留单条开关和通知策略。`}
            IP-05、CL-09 仅用商品名辅助判断 IP，仍按各自设置执行。
          </p>
        </div>
        {canEdit && (
          <Button type="button" size="sm" variant="outline" disabled={saving} onClick={toggleProductName}>
            {productNameMutation.isPending ? '保存中…' : config.productNamePaused ? '恢复商品名称规则' : '暂停商品名称规则'}
          </Button>
        )}
      </section>}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        {!customOnly && <div className="flex flex-wrap items-center gap-1.5">
          {GROUPS.map((item) => (
            <Button
              key={item.key}
              type="button"
              size="sm"
              className="gap-1 px-2 sm:gap-2 sm:px-3"
              variant={group === item.key ? 'default' : 'outline'}
              aria-pressed={group === item.key}
              onClick={() => setGroup(item.key)}
            >
              {item.label}
              <span className="tnum opacity-70">{groupCount(item.key)}</span>
            </Button>
          ))}
        </div>}
        <label className="relative min-w-0 flex-1 sm:ml-auto sm:max-w-[280px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索规则名称或编号"
            aria-label="搜索规则"
            className="h-9 w-full pl-9 text-[13px]"
          />
        </label>
      </div>

      <div key={group+':'+customOnly+':'+query} className="max-h-[min(62dvh,700px)] overflow-y-auto rounded-lg border border-border bg-card" aria-label="可滚动的规则清单" role="region" tabIndex={0}>
        {rules.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13px] text-muted-foreground">
            {customOnly && !customRules.length ? '尚无自定义规则。可按分类限定范围，再检查编码、IP 名称等字段。' : '没有符合条件的规则'}
          </p>
        ) : rules.map((rule) => {
          const custom = customRules.find(r => r.code === rule.code);
          const updating = ruleMutation.isPending && ruleMutation.variables.code === rule.code;
          return (
            <details key={rule.code} ref={rule.code === savedCode ? savedEntry : undefined}
              className="group scroll-mt-2 border-b border-border last:border-b-0">
              <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2.5 gap-y-1 px-3 py-2.5 transition-colors hover:bg-muted/40 sm:flex-nowrap sm:px-4">
                <RuleStamp code={rule.code} />
                <span className="min-w-0 break-words text-[13px] font-medium text-foreground [overflow-wrap:anywhere] sm:max-w-[35%]">{rule.name}</span>
                <span className="hidden min-w-0 flex-1 truncate text-[11px] leading-4 text-muted-foreground sm:block" title={rule.explanation}>
                  {shortStandard(rule.explanation)}
                </span>
                <span className={
                  'ml-auto inline-flex shrink-0 items-center rounded-sm border px-1.5 py-px text-[11px] leading-4 ' +
                  (rule.enabled
                    ? 'border-primary/30 bg-accent text-primary'
                    : 'border-border bg-muted text-muted-foreground')
                }>
                  {rule.pausedByGroup ? '已暂停' : rule.enabled ? '已启用' : '已停用'}
                </span>
                <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
                <span className="w-full truncate text-[11px] leading-4 text-muted-foreground sm:hidden" title={rule.explanation}>
                  {shortStandard(rule.explanation)}
                </span>
              </summary>
              <div className="border-t border-border/70 bg-muted/20 px-3 py-3 text-[12px] leading-5 sm:px-4">
                <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-2 lg:grid-cols-4">
                  <div><dt className="text-[11px] text-muted-foreground">规则编号</dt><dd className="rule-mono mt-0.5">{rule.code}</dd></div>
                  <div><dt className="text-[11px] text-muted-foreground">监控字段</dt><dd className="mt-0.5">{rule.fieldName}</dd></div>
                  <div><dt className="text-[11px] text-muted-foreground">标准条款</dt><dd className="mt-0.5">{rule.clause}</dd></div>
                  <div><dt className="text-[11px] text-muted-foreground">结果 / 通知</dt><dd className="mt-0.5">{custom ? FAILURE[custom.onFail] : rule.level === 'block' ? '阻塞' : '提醒'} · {rule.notifyPolicy === 'notify' ? '允许通知' : '仅记录'}</dd></div>
                </dl>
                <div className="mt-3">
                  <p className="text-[11px] text-muted-foreground">详细判据</p>
                  <p className="mt-0.5 whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">{rule.explanation}</p>
                </div>
                {(isKeywordRule(rule.code) || rule.code === 'CD-05') &&
                  <RuleTerms rule={rule} version={config.ruleVersion} canEdit={canEdit} busy={saving} />}
                <div className="mt-2">
                  <p className="text-[11px] text-muted-foreground">{rule.pausedByGroup ? '恢复设置' : '适用边界'}</p>
                  <p className="mt-0.5 break-words text-muted-foreground">
                    {custom ? '分类忽略首尾空格，编码与 IP 名称按原文比较。缺少必要列时标为无法判定。仅记录会保留批次汇总，不单独发送整改通知。' : rule.pausedByGroup
                      ? `商品名称规则已暂停。恢复后本条将${rule.configuredEnabled ? '启用' : '保持停用'}，通知策略不变。`
                      : '以原文与修订稿字典为准。缺失必要字段或字典缺项时，规则可能无法判定。'}
                  </p>
                </div>
                {canEdit && (
                  <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border/70 pt-3">
                    <label className="flex items-center gap-2">
                      {rule.pausedByGroup ? '恢复后启用' : '启用'}
                      <Switch
                        aria-label={`${rule.code} ${rule.pausedByGroup ? '恢复后启用' : '启用'}`}
                        checked={rule.configuredEnabled}
                        disabled={saving || rule.pausedByGroup}
                        onCheckedChange={(enabled) => {
                          ruleMutation.mutate(
                            { code: rule.code, payload: { enabled, ruleVersion: config.ruleVersion } },
                            {
                              onSuccess: () => toast.success(`${rule.code} 已${enabled ? '启用' : '停用'}`),
                              onError: (error) => toast.error(getApiErrorMessage(error, '更新规则开关失败')),
                            },
                          );
                        }}
                      />
                    </label>
                    <label className="flex items-center gap-2">
                      通知
                      <Select
                        value={rule.notifyPolicy}
                        disabled={saving || rule.pausedByGroup}
                        onValueChange={(value) => {
                          if (value !== 'notify' && value !== 'record_only') return;
                          ruleMutation.mutate(
                            { code: rule.code, payload: { notifyPolicy: value, ruleVersion: config.ruleVersion } },
                            {
                              onSuccess: () => toast.success(`${rule.code} 通知策略已更新`),
                              onError: (error) => toast.error(getApiErrorMessage(error, '更新通知策略失败')),
                            },
                          );
                        }}
                      >
                        <SelectTrigger size="sm" className="w-[96px]" aria-label={`${rule.code} 通知策略`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="notify">通知</SelectItem>
                          <SelectItem value="record_only">仅记录</SelectItem>
                        </SelectContent>
                      </Select>
                    </label>
                    {custom && <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => setEditor({ rule: custom })}>
                      <Pencil />编辑与试算
                    </Button>}
                    {custom && !full && <Button type="button" size="sm" variant="ghost" disabled={saving}
                      onClick={() => setEditor({ template: custom })}><Copy />复制为新规则</Button>}
                    {updating && <span className="text-[11px] text-muted-foreground">保存中…</span>}
                  </div>
                )}
              </div>
            </details>
          );
        })}
      </div>

      <details className="rounded-lg border border-border bg-card px-4 py-3">
        <summary className="flex cursor-pointer list-none items-center gap-1.5 text-[12px] text-muted-foreground transition-colors hover:text-foreground">
          <ShieldCheck className="size-3.5" />
          管理配置 · 引擎切换与规则版本
        </summary>
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <span className="tnum w-full text-xs text-muted-foreground">{config.ruleVersionLabel} · IP 字典 {config.dictionary.ipCount} 条 · 中台 {config.dictionary.centerCount} 条</span>
          <span className="text-[12px] text-muted-foreground">切换当前引擎</span>
          <Button
            type="button"
            size="sm"
            variant={config.engine === 'v2' ? 'default' : 'outline'}
            disabled={!canEdit || saving || config.engine === 'v2'}
            onClick={() => switchEngine('v2')}
          >
            启用 V2
          </Button>
          <Button
            type="button"
            size="sm"
            variant={config.engine === 'legacy' ? 'default' : 'outline'}
            disabled={!canEdit || saving || config.engine === 'legacy'}
            onClick={() => switchEngine('legacy')}
          >
            切回旧版
          </Button>
          {!canEdit && <span className="text-[11px] text-muted-foreground">仅超级管理员可切换引擎与规则开关</span>}
        </div>
      </details>
      {canEdit && editor && <CustomV2RuleEditor {...editor} version={config.ruleVersion}
        onClose={() => setEditor(null)} onSaved={code => { setEditor(null); showCustom(true); setSavedCode(code); }} />}
    </div>
  );
};

export default V2RulePanel;

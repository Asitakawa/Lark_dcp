import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, Eye, ListChecks, ScanLine, Search, Table2 } from 'lucide-react';

import { useRuntime } from '../Runtime';
import { Button } from '@client/src/components/ui/button';
import { Checkbox } from '@client/src/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@client/src/components/ui/dialog';
import { Skeleton } from '@client/src/components/ui/skeleton';
import { Input } from '@client/src/components/ui/input';
import { previewScan } from '@client/src/api/inspection';
import { getApiErrorMessage } from '@client/src/lib/api-error';
import { useSearchOptions, useSettings, useSourceTables } from '@client/src/hooks/useInspection';
import type { InspectionScope } from '@shared/inspection-trial';
import { parseRowSelection, rowSelectionDisplay, type RowSelection } from '@shared/row-selection';
import type { InspectionPreview, PreviewMode } from '@shared/scan-preview';
import type { SourceTableRow } from '@shared/api.interface';
import { isMappingCopy } from '@shared/source-copy';
import ScanPreviewResult from './ScanPreviewResult';

interface ScanScopeDialogProps {
  open: boolean;
  pending: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (scope: InspectionScope) => void;
  onConfigure: () => void;
  initialScope?: InspectionScope | null;
  onSelectionChange?: (scope: InspectionScope, labels: string[]) => void;
}

type DialogView = 'form' | 'result' | 'confirm';

const ScanScopeDialog = ({
  open,
  pending,
  onOpenChange,
  onConfirm,
  onConfigure,
  initialScope,
  onSelectionChange,
}: ScanScopeDialogProps) => {
  const { mode, recipientCount, notifications } = useRuntime();
  const { data: options } = useSearchOptions();
  const settingsQuery = useSettings();
  const [department, setDepartment] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [notify, setNotify] = useState(false);
  const [notifyConfirmed, setNotifyConfirmed] = useState(false);
  const [scopeConfirmed, setScopeConfirmed] = useState(false);
  const [previewMode, setPreviewMode] = useState<PreviewMode>('prefix');
  const [filterPreviewMode, setFilterPreviewMode] = useState<PreviewMode>('full');
  const [rowMode, setRowMode] = useState<'all' | 'rows'>('all');
  const [rowExpression, setRowExpression] = useState('');
  const [working, setWorking] = useState(false);
  const [preview, setPreview] = useState<InspectionPreview | null>(null);
  const [view, setView] = useState<DialogView>('form');
  const [problem, setProblem] = useState('');
  const active = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  const reversed = Boolean(fromDate && toDate && fromDate > toDate);
  const hasFilter = Boolean(department.trim() || fromDate || toDate);
  const effectivePreviewMode = hasFilter ? filterPreviewMode : previewMode;
  const { data, isLoading, isError, refetch } = useSourceTables();
  useEffect(() => { if (open) void refetch(); }, [open, refetch]);
  const sources = useMemo<SourceTableRow[]>(() => data ?? [], [data]);
  const selectable = useMemo<SourceTableRow[]>(
    () => sources.filter((source) => mode !== 'stopped' && source.enabled && source.status === 'ready' &&
      (source.scope === 'formal' || (mode === 'gray' && (source.scope === 'test' || source.scope === 'extra')))),
    [sources, mode],
  );
  const [search, setSearch] = useState('');
  const visible = selectable.filter((source) =>
    [source.name, source.tableId, source.appToken?.slice(-8)].join(' ').toLowerCase().includes(search.trim().toLowerCase()),
  );
  const [selected, setSelected] = useState<string[]>([]);
  const includesCopy = selected.some(isMappingCopy);
  const manualSummary = recipientCount > 0 || settingsQuery.data?.bot?.pushOnManual === true;
  const hasDelivery = manualSummary || mode === 'prod';
  const canNotify = notifications && hasDelivery && !includesCopy && selected.length > 0;
  const engine = settingsQuery.data?.ruleEngine ?? 'v2';
  const ruleVersionText = engine === 'v2'
    ? settingsQuery.data?.v2RuleVersionLabel ?? 'V2 修订稿规则'
    : '旧版规则（当前生效）';

  useEffect(() => {
    if (includesCopy || !notifications || !hasDelivery) setNotify(false);
    setNotifyConfirmed(false);
  }, [includesCopy, notifications, hasDelivery, manualSummary, recipientCount]);

  useEffect(() => {
    if (open && !wasOpen.current) {
      setSelected(initialScope?.tableKeys ?? []);
      setSearch('');
      setDepartment(initialScope?.department ?? '');
      setFromDate(initialScope?.fromDate ?? '');
      setToDate(initialScope?.toDate ?? '');
      setNotify(false);
      setNotifyConfirmed(false);
      setScopeConfirmed(false);
      setPreviewMode('prefix');
      setFilterPreviewMode('full');
      setRowMode(initialScope?.rowSelection?.mode === 'rows' ? 'rows' : 'all');
      setRowExpression(initialScope?.rowSelection?.mode === 'rows' ? initialScope.rowSelection.expression ?? '' : '');
      setPreview(null);
      setView('form');
      setWorking(false);
      setProblem('');
    }
    wasOpen.current = open;
    if (!open) {
      active.current?.abort();
      active.current = null;
      setWorking(false);
    }
  }, [open, initialScope]);

  useEffect(() => {
    if (view === 'result' && preview && scrollRef.current) {
      scrollRef.current.scrollTo({ top: 0 });
    }
  }, [view, preview]);

  useEffect(() => {
    if (!data) return;
    setSelected((previous) => previous.filter((key) => selectable.some((source) => source.key === key)));
  }, [selectable, data]);

  const parsedRowExpression = useMemo(
    () => (rowMode === 'rows' ? parseRowSelection(rowExpression) : null),
    [rowMode, rowExpression],
  );
  const rowSelection = useMemo<RowSelection | undefined>(
    () => (rowMode === 'rows' ? { mode: 'rows', expression: rowExpression.trim() } : undefined),
    [rowMode, rowExpression],
  );
  const rowSelectionError = rowMode !== 'rows'
    ? ''
    : selected.length !== 1
      ? '指定行号仅支持单张数据表，请只选 1 张表或改用全部行'
      : parsedRowExpression && parsedRowExpression.ok === false
        ? parsedRowExpression.message
        : '';
  const scope = useMemo<InspectionScope>(
    () => ({
      tableKeys: selected,
      department: department.trim() || undefined,
      fromDate: fromDate || undefined,
      toDate: toDate || undefined,
      ...(rowSelection ? { rowSelection } : {}),
    }),
    [selected, department, fromDate, toDate, rowSelection],
  );

  useEffect(() => {
    if (!open || !onSelectionChange) return;
    const labels = selectable.filter((source) => selected.includes(source.key)).map((source) => source.name);
    onSelectionChange(scope, labels);
  }, [open, scope, selectable, onSelectionChange]);

  const resetPreview = (): void => {
    setPreview(null);
    setView('form');
    setProblem('');
    setScopeConfirmed(false);
    setNotifyConfirmed(false);
  };

  const toggle = (key: string, checked: boolean): void => {
    setSelected((previous) =>
      checked ? [...new Set([...previous, key])] : previous.filter((item) => item !== key),
    );
    resetPreview();
  };

  const setSelection = (keys: string[]): void => {
    setSelected(keys);
    resetPreview();
  };

  const runPreview = async (): Promise<void> => {
    if (working || pending || !selected.length || reversed || active.current) return;
    if (rowMode === 'rows' && rowSelectionError) {
      setProblem(rowSelectionError);
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    setWorking(true);
    setProblem('');
    try {
      const report = await previewScan(
        {
          ...scope,
          previewMode: rowMode === 'rows' ? 'selected' : effectivePreviewMode,
          ...(effectivePreviewMode === 'prefix' && rowMode !== 'rows' ? { limit: 30 } : {}),
        },
        controller.signal,
      );
      if (!controller.signal.aborted) {
        setPreview(report);
        setView('result');
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setProblem(getApiErrorMessage(error, '只读预览未完成，请检查数据源与字典，稍后重试。'));
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setWorking(false);
      }
    }
  };

  const emptyRowPreview = rowMode === 'rows' && preview?.previewMode === 'selected' &&
    ((preview.rowSelection?.includedRows ?? preview.evaluatedRows) === 0);
  const emptyFilterPreview = Boolean(hasFilter && preview && preview.evaluatedRows === 0);

  const submitScan = (): void => {
    if (!selected.length || reversed || pending || working) return;
    if (!scopeConfirmed || (notify && (!canNotify || !notifyConfirmed))) return;
    if (emptyRowPreview) {
      setProblem('所选行号没有可点检的有效行（空行或部门/日期不符已排除），请返回调整行号或改用全部行。');
      return;
    }
    if (hasFilter && (!preview || emptyFilterPreview)) return;
    if (rowMode === 'rows' && (!preview || preview.previewMode !== 'selected' || !preview.selectionProof)) return;
    onConfirm({
      ...scope,
      sendNotifications: notify && canNotify,
      ...(preview ? { expectedRuleVersion: preview.ruleVersion, expectedDictVersion: preview.dictVersion } : {}),
      ...(rowMode === 'rows' && preview?.selectionProof ? { expectedRowSelection: preview.selectionProof } : {}),
    });
  };

  const changeRowMode = (next: 'all' | 'rows'): void => {
    setRowMode(next);
    setProblem('');
    setPreview(null);
    setView('form');
    setScopeConfirmed(false);
    setNotifyConfirmed(false);
  };

  const changeRowExpression = (next: string): void => {
    setRowExpression(next);
    setProblem('');
    setPreview(null);
    setView('form');
    setScopeConfirmed(false);
    setNotifyConfirmed(false);
  };

  const selectedSources = selectable.filter((source) => selected.includes(source.key));
  const dateLabel = selectedSources.length && selectedSources.every(source => source.scope === 'formal' || source.applyTimeField === '创建时间') ? '创建日期' : '申请日期';
  const previewSelection = preview?.rowSelection;
  const dialogTitle = view === 'confirm'
    ? rowMode === 'rows' ? '确认指定行号点检' : hasFilter ? '确认范围点检' : '确认全表点检'
    : view === 'result' ? '只读预览结果' : rowMode === 'rows' ? '开始指定行号点检' : '开始点检';
  const dialogDescription = view === 'form'
    ? rowMode === 'rows'
      ? '指定行号需先完整只读预览所选行。'
      : '选择数据表，按需限定检查范围。'
    : view === 'result'
      ? '本次预览不保存报告，也不发送通知。'
      : rowMode === 'rows'
        ? '确认行号与通知范围后保存受限报告。'
        : hasFilter ? '只检查符合筛选条件的记录。' : '确认范围与通知后保存报告并执行。';
  const rowExamples = ['2-7', '1,9,11', '前50行'];
  const otherRowExamples = ['1,9,11,20-25', '2至7', '第50行之前', '50-'];
  const submitDisabled = pending || working || !scopeConfirmed || emptyRowPreview || emptyFilterPreview || (hasFilter && !preview) ||
    (notify && (!canNotify || !notifyConfirmed)) || !selected.length || reversed ||
    (rowMode === 'rows' && (!preview || preview.previewMode !== 'selected' || !preview.selectionProof));
  const resultStartDisabled = pending || working || emptyRowPreview || emptyFilterPreview ||
    (rowMode === 'rows' && (!preview || preview.previewMode !== 'selected' || !preview.selectionProof));
  const step = view === 'form' ? 0 : view === 'result' ? 1 : 2;
  const setPreviewDepth = (next: PreviewMode): void => {
    if (hasFilter) setFilterPreviewMode(next);
    else setPreviewMode(next);
    setPreview(null);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100dvh-1rem)] flex-col gap-0 overflow-hidden rounded-2xl border-primary/15 bg-card p-0 shadow-2xl shadow-black/20 max-sm:max-w-[calc(100%-1rem)] sm:max-h-[92dvh] sm:max-w-[720px]">
        <DialogHeader className="shrink-0 gap-2.5 border-b bg-accent/55 px-4 pt-4 pb-3 text-left sm:px-7 sm:pt-5 sm:pb-4">
          <div aria-hidden="true" className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
            {['选择范围', '只读预览', '确认执行'].map((label, index) => (
              <span key={label} className="flex items-center gap-1.5">
                {index > 0 && <span className="h-px w-2 bg-border sm:w-4" />}
                <span className={index === step ? 'rounded-full bg-primary px-2.5 py-0.5 text-primary-foreground' : 'px-1'}>{label}</span>
              </span>
            ))}
          </div>
          <DialogTitle className="pr-7 text-[21px] leading-tight tracking-tight">
            {dialogTitle}
          </DialogTitle>
          <DialogDescription className="text-[12px] leading-5">
            {dialogDescription}
          </DialogDescription>
        </DialogHeader>

        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-7 sm:py-5">
        {view === 'result' && preview ? (
          <ScanPreviewResult preview={preview} />
        ) : view === 'confirm' ? (
          <div className="space-y-4 text-[13px] leading-relaxed">
            <div className="space-y-2 rounded-xl border border-primary/15 bg-accent/40 p-4">
              <p className="flex items-center gap-2 text-[12px] font-semibold text-primary">
                <ListChecks className="size-4" aria-hidden="true" />
                {rowMode === 'rows' ? '本次指定行号点检范围' : hasFilter ? '本次筛选范围' : '本次全表点检范围'}
              </p>
              <p className="break-words text-base font-semibold text-foreground">
                {selectedSources.map((source) => source.name).join('、') || '未选择'}
              </p>
              {rowMode === 'rows' ? (
                <>
                  <p className="text-muted-foreground">行号 {rowSelectionDisplay(previewSelection ?? scope.rowSelection)}</p>
                  {previewSelection && (
                    <p className="text-muted-foreground">
                      原表 {previewSelection.totalRows} 行 · 选中 {previewSelection.selectedRows} · 有效入选 {previewSelection.includedRows} · 空行排除 {previewSelection.excludedBlank} · 范围排除 {previewSelection.excludedFilter}
                    </p>
                  )}
                  <p className="text-muted-foreground">
                    读取顺序：{selectedSources[0]?.name ?? '所选表'} · {previewSelection?.viewId ? `来源视图 ${previewSelection.viewId}` : '默认读取顺序（非个人视图）'}；从 1 开始不含表头。
                  </p>
                  <p className="text-muted-foreground">
                    {scope.department || '全部部门'} · {dateLabel} {scope.fromDate || '不限'} 至 {scope.toDate || '不限'}（不影响行号）
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    范围外问题不会被关闭，范围外台账与源快照保持不变。
                  </p>
                </>
              ) : (
                <p className="text-muted-foreground">
                  {scope.department || '全部部门'} · {dateLabel} {scope.fromDate || '不限'} 至 {scope.toDate || '不限'}
                  {hasFilter ? '（限定范围不会自动结案）' : '（全表点检会执行复检结案）'}
                </p>
              )}
              <p className="border-t border-primary/10 pt-2 break-words text-[12px] text-muted-foreground">
                规则：{preview ? preview.ruleVersion : ruleVersionText}
                {preview ? ` · 字典 ${preview.dictVersion}（沿用预览版本）` : ''}
              </p>
            </div>

            {emptyRowPreview && (
              <p role="alert" className="rounded-md border border-status-block/30 bg-status-block/8 p-2.5 text-[11px] leading-4 text-status-block">
                所选行号没有可点检的有效行（空行或部门/日期不符已排除），不能启动点检；请返回调整行号或改用全部行。
              </p>
            )}

            <div className="rounded-xl border border-border p-4">
              <p className="font-semibold">通知范围</p>
              {!notifications ? (
                <p className="mt-1 text-muted-foreground">消息推送已关闭：本次仅保存报告，不发送通知。</p>
              ) : includesCopy ? (
                <p className="mt-1 text-muted-foreground">包含复制映射表：本次仅保存报告，不发送通知。</p>
              ) : !hasDelivery ? (
                <p className="mt-1 text-muted-foreground">本次仅保存结果。请在机器人设置中开启手动点检汇总，或指定结果通知人。</p>
              ) : (
                <>
                  <label className="mt-2 flex items-start gap-2">
                    <Checkbox
                      checked={notify && canNotify}
                      disabled={!canNotify || pending}
                      onCheckedChange={(checked) => {
                        setNotify(checked === true);
                        setNotifyConfirmed(false);
                        setScopeConfirmed(false);
                      }}
                      aria-label="保存后发送通知"
                    />
                    <span>
                      保存后发送通知
                      <span className="block text-[11px] text-muted-foreground">
                        {mode === 'prod' && '待修正项发给已核准的部门负责人。'}
                        {recipientCount > 0 ? '结果汇总发送给名单中的 ' + recipientCount + ' 人。'
                          : manualSummary ? '结果汇总仅发给你。' : '不发送手动结果汇总。'}
                      </span>
                    </span>
                  </label>
                  {notify && canNotify && (
                    <label className="mt-2 flex items-start gap-2 rounded-md border border-border/70 bg-card p-2.5">
                      <Checkbox
                        checked={notifyConfirmed}
                        onCheckedChange={(checked) => {
                          setNotifyConfirmed(checked === true);
                          setScopeConfirmed(false);
                        }}
                        aria-label="确认通知范围"
                      />
                      <span>
                        我已确认以上通知范围
                        <span className="block text-[11px] text-muted-foreground">
                          通知仅按上述范围发送；疑似与无法判定不推整改。
                        </span>
                      </span>
                    </label>
                  )}
                  {!notify && <p className="mt-1 text-[11px] text-muted-foreground">未勾选发送通知：本次仅保存报告，不发送消息。</p>}
                </>
              )}
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-primary/20 bg-accent/35 p-4">
              <Checkbox
                checked={scopeConfirmed}
                disabled={pending || working}
                onCheckedChange={(checked) => setScopeConfirmed(checked === true)}
                aria-label="确认选表范围与通知范围"
              />
              <span>
                我已确认选表、{rowMode === 'rows' ? '行号范围、' : ''}检查范围与通知范围
                <span className="block text-[11px] text-muted-foreground">
                  确认后才会写入报告与台账；{rowMode === 'rows' ? '范围外台账与源快照保持不变；' : ''}无法判定不计通过、不推整改。
                </span>
              </span>
            </label>
            {problem && <p role="alert" className="rounded-lg bg-destructive/5 p-3 text-sm text-destructive">{problem}</p>}
          </div>
        ) : (
          <fieldset disabled={working || pending} className="min-w-0 space-y-5">
            {isError ? (
              <Button variant="outline" onClick={() => void refetch()}>表格列表加载失败，点击重试</Button>
            ) : isLoading ? (
              <div className="space-y-2">
                {Array.from({ length: 3 }).map((_, index) => (
                  <Skeleton key={index} className="h-14 w-full" />
                ))}
              </div>
            ) : selectable.length === 0 ? (
              <div className="rounded-md border border-border bg-muted/40 px-3 py-6 text-center">
                <p className="text-[13px] leading-5 text-foreground">没有可点检的表格</p>
                <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
                  请先在数据源设置中启用已接入的表格。
                </p>
                <Button variant="outline" size="sm" className="mt-3" onClick={onConfigure}>
                  管理数据源
                </Button>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <h3 className="flex items-center gap-2 text-[14px] font-semibold">
                    <Table2 className="size-4 text-primary" aria-hidden="true" /> 点检数据表
                  </h3>
                  <span className="rounded-full bg-muted px-2.5 py-0.5 text-[11px] text-muted-foreground">{ruleVersionText}</span>
                </div>
                <div className="relative">
                  <Search className="pointer-events-none absolute top-3 left-3 size-4 text-muted-foreground" aria-hidden="true" />
                  <Input className="h-10 rounded-xl bg-card pl-9 text-base sm:text-sm" type="search" aria-label="搜索表格" placeholder="搜索表名、数据表 ID 或 Base 尾号" value={search} onChange={(event) => setSearch(event.target.value)} />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[12px] leading-4 text-muted-foreground">
                    已选 <span className="tnum font-semibold text-primary">{selected.length}</span> /{' '}
                    <span className="tnum">{selectable.length}</span> 张
                  </p>
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setSelection([...new Set([...selected, ...visible.map((source) => source.key)])])}
                    >
                      全选当前
                    </Button>
                    <Button type="button" variant="ghost" size="sm" onClick={() => setSelection([])}>
                      清空
                    </Button>
                  </div>
                </div>
                {!visible.length && <p className="py-4 text-center text-sm">没有匹配的表格</p>}
                {visible.map((source) => (
                  <div
                    key={source.id}
                    className={'flex items-start gap-3 rounded-xl border p-3 transition-colors ' + (selected.includes(source.key) ? 'border-primary/40 bg-accent' : 'border-border hover:border-primary/30')}
                  >
                    <Checkbox
                      id={`scan-scope-${source.key}`}
                      checked={selected.includes(source.key)}
                      onCheckedChange={(checked) => toggle(source.key, checked === true)}
                      aria-label={`选择 ${source.name}`}
                      className="mt-0.5"
                    />
                    <label htmlFor={`scan-scope-${source.key}`} className="min-w-0 flex-1 cursor-pointer">
                      <span className="block break-words text-[13px] leading-5 font-semibold text-foreground">
                        {source.name} {source.scope === 'formal' ? (mode === 'gray' ? ' · 正式表（只读）' : ' · 正式表') : source.scope === 'test' ? ' · 测试表（只读）' : ''}
                      </span>
                      <span className="rule-mono block text-[11px] leading-4 text-muted-foreground">
                        Base {source.appToken?.slice(-8) ?? '插件'} · {source.tableId}{isMappingCopy(source.key) && ' · 不发送通知'}
                      </span>
                    </label>
                  </div>
                ))}
              </div>
            )}

            {selectable.length > 0 && (
              <div className="space-y-3">
                <div className="space-y-3 rounded-xl border border-border bg-muted/30 p-3 sm:p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[14px] font-semibold">点检行范围</p>
                    <div className="flex flex-wrap gap-0.5 rounded-lg border border-border bg-muted p-0.5">
                      <Button
                        type="button"
                        size="sm"
                        variant={rowMode === 'all' ? 'default' : 'ghost'}
                        className="h-8 rounded-md"
                        aria-pressed={rowMode === 'all'}
                        onClick={() => changeRowMode('all')}
                      >
                        全部行
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={rowMode === 'rows' ? 'default' : 'ghost'}
                        className="h-8 rounded-md"
                        aria-pressed={rowMode === 'rows'}
                        onClick={() => changeRowMode('rows')}
                      >
                        指定行
                      </Button>
                    </div>
                  </div>
                  {rowMode === 'rows' ? (
                    <div className="space-y-2">
                      <Input
                        value={rowExpression}
                        onChange={(event) => changeRowExpression(event.target.value)}
                        aria-label="指定行号范围"
                        placeholder="例如 2-7、1,9,11、20-25、前50行"
                        className="h-11 rounded-lg bg-card text-base sm:text-sm"
                      />
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="mr-0.5 text-[11px] text-muted-foreground">快捷示例</span>
                        {rowExamples.map((example) => (
                          <Button
                            key={example}
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-7 rounded-full bg-accent px-2.5 text-[11px] text-primary"
                            onClick={() => changeRowExpression(example)}
                          >
                            {example}
                          </Button>
                        ))}
                      </div>
                      <details className="group">
                        <summary className="flex w-fit cursor-pointer list-none items-center gap-1 py-0.5 text-[11px] text-muted-foreground">
                          <ChevronDown className="size-3 -rotate-90 transition-transform group-open:rotate-0" aria-hidden="true" />
                          更多写法
                        </summary>
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {otherRowExamples.map((example) => (
                            <Button key={example} type="button" size="sm" variant="ghost" className="h-7 rounded-full bg-accent px-2.5 text-[11px] text-primary" onClick={() => changeRowExpression(example)}>
                              {example}
                            </Button>
                          ))}
                        </div>
                      </details>
                      <p className="text-[11px] leading-4 text-muted-foreground">
                        行号按读取顺序从 1 开始，不含表头、含空行；
                        {selectedSources.length === 1
                          ? selectedSources[0].viewId
                            ? `来源视图 ${selectedSources[0].viewId}`
                            : '默认读取顺序（非个人视图）'
                          : '选定 1 张表后显示来源'}。
                      </p>
                      {selected.length !== 1 ? (
                        <p role="alert" className="text-[11px] leading-4 text-destructive">
                          指定行号仅支持单张数据表，请只选 1 张表或改用全部行。
                        </p>
                      ) : parsedRowExpression && parsedRowExpression.ok === false ? (
                        <p role="alert" className="text-[11px] leading-4 text-destructive">{parsedRowExpression.message}</p>
                      ) : parsedRowExpression?.ok === true ? (
                        <p className="text-[11px] leading-4 text-primary">
                          范围有效：{parsedRowExpression.normalized} · 实际入选数以预览为准
                        </p>
                      ) : null}
                      {previewSelection && (
                        <p className="text-[11px] leading-4 text-foreground">
                          预览结果：原表 {previewSelection.totalRows} 行 · 选中 {previewSelection.selectedRows} 行 ·
                          有效入选 {previewSelection.includedRows} 行 · 空行排除 {previewSelection.excludedBlank} ·
                          部门/日期排除 {previewSelection.excludedFilter}
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="text-[11px] leading-4 text-muted-foreground">
                      {hasFilter ? '仅检查符合下方筛选条件的行。' : '按各表读取顺序检查全部行。'}
                    </p>
                  )}
                </div>
                <div className="grid gap-3 sm:grid-cols-[1fr_1.4fr]">
                  <label className="block min-w-0 space-y-1.5 text-[12px] font-medium">部门（选填）
                    <input
                      className="block h-10 w-full rounded-lg border bg-card px-3 text-base font-normal sm:text-sm"
                      list="scan-departments"
                      value={department}
                      onChange={(event) => {
                        setDepartment(event.target.value);
                        resetPreview();
                      }}
                      placeholder="全部部门，或填写部门全称"
                    />
                  </label>
                  <datalist id="scan-departments">
                    {options?.departments.map((name) => <option value={name} key={name} />)}
                  </datalist>
                  <div className="grid grid-cols-2 gap-2 text-[12px] font-medium">
                    <label className="min-w-0 space-y-1.5">{dateLabel}从
                      <input
                        type="date"
                        aria-label="申请开始日期"
                        className="block h-10 w-full min-w-0 rounded-lg border bg-card px-2 font-normal"
                        value={fromDate}
                        max={toDate || undefined}
                        onChange={(event) => {
                          setFromDate(event.target.value);
                          resetPreview();
                        }}
                      />
                    </label>
                    <label className="min-w-0 space-y-1.5">{dateLabel}至
                      <input
                        type="date"
                        aria-label="申请结束日期"
                        className="block h-10 w-full min-w-0 rounded-lg border bg-card px-2 font-normal"
                        value={toDate}
                        min={fromDate || undefined}
                        onChange={(event) => {
                          setToDate(event.target.value);
                          resetPreview();
                        }}
                      />
                    </label>
                  </div>
                </div>
                <p className="text-[11px] leading-4 text-muted-foreground">
                  按北京时间，含起止日。{(department.trim() || fromDate || toDate) && '限定范围不自动结案。'}
                </p>
                {reversed && <p role="alert" className="text-xs text-destructive">开始日期不能晚于结束日期</p>}
                {mode === 'gray' && selectable.some((source) => source.scope === 'formal' && selected.includes(source.key)) && (
                  <p className="rounded-md border border-status-warn/20 bg-status-warn/8 p-2.5 text-[11px] leading-4 text-status-warn">
                    已选正式表（只读）；预览仅当前窗口可见，结果保存在灰度台账，不向部门分发。
                  </p>
                )}
                {rowMode !== 'rows' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                    <p className="text-[12px] font-medium">只读预览范围</p>
                    <div className="flex flex-wrap gap-0.5 rounded-lg border border-border bg-muted p-0.5">
                      <Button
                        type="button"
                        size="sm"
                        variant={effectivePreviewMode === 'prefix' ? 'default' : 'ghost'}
                        className="h-8 rounded-md"
                        aria-pressed={effectivePreviewMode === 'prefix'}
                        onClick={() => setPreviewDepth('prefix')}
                      >
                        {hasFilter ? '范围内前 30 行' : '前 30 行'}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={effectivePreviewMode === 'full' ? 'default' : 'ghost'}
                        className="h-8 rounded-md"
                        aria-pressed={effectivePreviewMode === 'full'}
                        onClick={() => setPreviewDepth('full')}
                      >
                        {hasFilter ? '范围内全部' : '全表'}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
            {problem && <p role="alert" className="rounded-lg bg-destructive/5 p-3 text-sm text-destructive">{problem}</p>}
          </fieldset>
        )}
        </div>

        <DialogFooter className="flex shrink-0 flex-row flex-wrap justify-end gap-2 border-t border-border bg-card px-4 pt-3 pb-11 sm:px-7 sm:py-4 [&_button]:min-h-10">
          {view === 'result' && preview ? (
            <>
              <Button
                type="button"
                variant="outline"
                className="shrink-0 rounded-lg"
                disabled={pending || working}
                onClick={() => setView('form')}
                aria-label="返回调整（保留已选表与范围）"
              >
                <ArrowLeft className="size-4" aria-hidden="true" /> 返回调整
              </Button>
              <Button
                type="button"
                className="flex-1 rounded-lg sm:flex-none"
                disabled={resultStartDisabled}
                onClick={() => {
                  if (emptyRowPreview || emptyFilterPreview) return;
                  setScopeConfirmed(false);
                  setNotifyConfirmed(false);
                  setView('confirm');
                }}
              >
                {rowMode === 'rows' ? '用当前行号范围开始点检' : hasFilter ? '按筛选范围开始点检' : '用当前选择开始全表点检'}
              </Button>
            </>
          ) : view === 'confirm' ? (
            <>
              <Button
                type="button"
                variant="outline"
                className="shrink-0 rounded-lg"
                disabled={pending || working}
                onClick={() => setView(preview ? 'result' : 'form')}
              >
                返回
              </Button>
              <Button
                type="button"
                className="flex-1 rounded-lg sm:flex-none"
                disabled={submitDisabled}
                onClick={submitScan}
              >
                <ScanLine />
                {pending ? '提交中…' : notify && canNotify ? '确认通知范围并开始点检' : rowMode === 'rows' ? '确认并开始指定行号点检' : hasFilter ? '确认并开始范围点检' : '确认并开始全表点检'}
              </Button>
            </>
          ) : (
            <>
              <Button type="button" variant="ghost" className="shrink-0 rounded-lg" onClick={() => onOpenChange(false)}>
                {working ? '取消预览' : '取消'}
              </Button>
              {rowMode === 'rows' ? (
                <Button
                  type="button"
                  className="flex-1 rounded-lg sm:flex-none"
                  disabled={isError || pending || working || reversed || selected.length !== 1 || Boolean(rowSelectionError)}
                  onClick={() => void runPreview()}
                >
                  <Eye />
                  {working ? '正在完整预览所选行…' : '只读预览所选行'}
                </Button>
              ) : (
                <>
                  <Button
                    type="button"
                    variant={hasFilter ? 'default' : 'outline'}
                    className="flex-1 rounded-lg sm:flex-none"
                    disabled={isError || pending || working || reversed || selected.length === 0}
                    onClick={() => void runPreview()}
                  >
                    <Eye />
                    {working ? '正在只读预览…' : hasFilter
                      ? effectivePreviewMode === 'full' ? '只读预览范围内全部' : '只读预览范围内前 30 行'
                      : effectivePreviewMode === 'full' ? '只读预览全表' : '只读预览前 30 行'}
                  </Button>
                  {!hasFilter && <Button
                    type="button"
                    className="w-full rounded-lg sm:w-auto"
                    disabled={isError || pending || working || reversed || selected.length === 0}
                    onClick={() => {
                      setScopeConfirmed(false);
                      setNotifyConfirmed(false);
                      setProblem('');
                      setView('confirm');
                    }}
                  >
                    <ScanLine />
                    全表点检
                  </Button>}
                </>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default ScanScopeDialog;

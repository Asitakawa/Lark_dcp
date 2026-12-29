import { Fragment, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { ChevronDown, ChevronRight, Download, ExternalLink } from 'lucide-react';
import { fetchBatches, fetchReport } from '@client/src/api/inspection';
import { ApplicationTime } from '@client/src/components/biz/ApplicationTime';
import { useRuntime } from '@client/src/components/Runtime';
import { useIsMobile } from '@client/src/hooks/use-mobile';
import { Button } from '@client/src/components/ui/button';
import { getApiErrorMessage } from '@client/src/lib/api-error';
import { ISSUE_STATUS_LABELS, RULE_LEVEL_LABELS } from '@shared/api.interface';
import { rowSelectionDisplay } from '@shared/row-selection';
import {
  applicationTimeSource,
  applicationTimeText,
  beijing,
  fragment,
  reportCsv,
  reportHits,
  reportSelection,
  type Batch,
  type ReportFilters,
  type ReportRow,
} from '@shared/inspection-report';
import LedgerFilters from './components/LedgerFilters';
import { UniversalLink } from '@lark-apaas/client-toolkit/components/UniversalLink';

export default function BatchLedger() {
  const { revision, personal } = useRuntime();
  const [params, setParams] = useSearchParams();
  const selected = params.get('scanId') ?? '';
  const [filters, setFilters] = useState<ReportFilters>({});
  const batches = useQuery({ queryKey: ['inspection', 'batches', revision], queryFn: fetchBatches });
  const batch = selected ? batches.data?.find((b) => b.id === selected) : batches.data?.[0];
  return (
    <section className="space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">批次结果</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            展示本批命中问题或含无法判定项的记录。整改和催办请前往累计台账。
          </p>
        </div>
        <label className="grid max-w-full gap-1 text-xs text-muted-foreground">
          点检批次（北京时间）
          <select
            className="h-9 max-w-full rounded-md border bg-card px-2 text-sm text-foreground"
            value={batch?.id ?? ''}
            onChange={(e) => {
              const id = e.target.value;
              const next = batches.data?.find((item) => item.id === id);
              // 两套引擎可能共用规则编号，不能把同号规则当作相同的筛选条件。
              if (next?.ruleEngine !== batch?.ruleEngine) setFilters({ ...filters, ruleCode: undefined });
              setParams({ view: 'batch', scanId: id }, { replace: true });
            }}
          >
            {selected && !batch && <option value="" disabled>原批次不可用，请重新选择</option>}
            {batches.data?.map((b) => (
              <option key={b.id} value={b.id}>
                {beijing(b.startedAt)} ·{' '}
                {b.triggerType === 'scheduled'
                  ? '定时'
                  : b.triggerType === 'dict_update'
                    ? '字典更新'
                    : '手动'}{' '}
                · {b.id.slice(0, 6)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {personal?.summary && (
        <details className="rounded-md border bg-card p-3 text-sm">
          <summary className="cursor-pointer">我的旧版个人点检 · {beijing(personal.at)} · 仅有汇总</summary>
          <p className="pt-2">{personal.summary} 当时未保存逐条结果，无法导出明细。</p>
        </details>
      )}
      {batches.isError ? (
        <Button onClick={() => void batches.refetch()}>读取批次失败，重试</Button>
      ) : batch ? (
        <Results
          key={JSON.stringify([revision, batch.id])}
          batch={batch}
          filters={filters}
          setFilters={setFilters}
        />
      ) : batches.isLoading ? (
        '正在读取批次…'
      ) : selected ? (
        <p role="alert" className="text-sm">所选批次已不可用，请重新选择点检批次。</p>
      ) : (
        '当前环境暂无成功批次'
      )}
    </section>
  );
}

interface ResultsProps {
  batch: Batch;
  filters: ReportFilters;
  setFilters: (next: ReportFilters) => void;
}

function Results({ batch, filters, setFilters }: ResultsProps) {
  const mobile = useIsMobile();
  const { revision } = useRuntime();
  const [page, setPage] = useState(1);
  const [expanded, expand] = useState('');
  const report = useQuery({
    queryKey: ['inspection', 'batch', batch.id, revision],
    queryFn: async ({ signal }) => {
      return fetchReport(batch.id, signal);
    },
    retry: 2,
    staleTime: Infinity,
    gcTime: 60000,
  });
  const options = useMemo(() => {
    const departments = new Set<string>(),
      sources = new Map<string, string>(),
      rules = new Map<string, string>();
    for (const r of report.data ?? []) {
      departments.add(r.department || '未分配');
      sources.set(r.sourceTableId, r.sourceTableName);
      for (const h of reportHits(r)) rules.set(h.ruleCode, h.ruleName ?? '');
    }
    // 保留其他筛选，当前组中没有对应记录时也能看到正在使用的条件并手动取消。
    if (filters.department) departments.add(filters.department);
    if (filters.sourceTableId && !sources.has(filters.sourceTableId)) {
      sources.set(filters.sourceTableId, '所选数据表（当前范围无记录）');
    }
    if (filters.ruleCode && !rules.has(filters.ruleCode)) rules.set(filters.ruleCode, '当前范围无命中');
    return {
      departments: [...departments].sort(),
      sources: [...sources].map(([id, name]) => ({ id, name })),
      rules: [...rules].sort().map(([code, name]) => ({ code, name })),
    };
  }, [report.data, filters.department, filters.ruleCode, filters.sourceTableId]);
  const { rows, issueCount, undeterminedItems, incompleteHits, incompleteUndetermined, canExportDetails } =
    useMemo(() => reportSelection(report.data ?? [], filters, batch.ruleEngine), [report.data, filters, batch.ruleEngine]);
  const pages = Math.max(1, Math.ceil(rows.length / 20));
  const update = (patch: ReportFilters) => {
    const next = { ...filters, ...patch };
    if (patch.undetermined) {
      next.status = undefined;
      next.ruleCode = undefined;
      next.level = undefined;
    } else if ('status' in patch || patch.ruleCode || patch.level) {
      next.undetermined = undefined;
    }
    setFilters(next);
    setPage(1);
    expand('');
  };
  function download(detail: boolean) {
    if (!report.isSuccess || report.isFetching || !rows.length || (detail && !canExportDetails)) return;
    const url = URL.createObjectURL(
      new Blob(['\uFEFF', reportCsv(batch, rows, detail)], { type: 'text/csv;charset=utf-8' }),
    );
    const a = document.createElement('a');
    a.href = url;
    a.download =
      (detail ? '问题明细' : '商品汇总') +
      beijing(batch.startedAt).replace(/\D/g, '') +
      '-' +
      batch.id.slice(0, 6) +
      '.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }
  if (report.isError) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
        <span>{getApiErrorMessage(report.error, '批次读取未完成。')}</span>
        <Button variant="outline" size="sm" onClick={() => void report.refetch()}>重试</Button>
      </div>
    );
  }
  if (!report.data) return <div role="status">正在读取批次快照…</div>;
  const batchSelection = batch.rowSelection ?? report.data.find((row) => row.rowSelection)?.rowSelection;
  return (
    <>
      {batchSelection?.mode === 'rows' && (
        <div className="rounded-md border border-primary/25 bg-accent/50 px-3 py-2 text-[12px] leading-5 text-primary">
          <p className="font-medium">指定行号批次 · {rowSelectionDisplay(batchSelection)}</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            原表 {batchSelection.totalRows ?? '—'} 行 · 选中 {batchSelection.selectedRows ?? '—'} 行 · 有效入选 {batchSelection.includedRows ?? '—'} 行
            {batchSelection.excludedBlank !== undefined ? ` · 空行排除 ${batchSelection.excludedBlank} 行` : ''}
            {batchSelection.excludedFilter !== undefined ? ` · 部门/日期排除 ${batchSelection.excludedFilter} 行` : ''}
            {' · '}读取顺序：{batchSelection.viewId ? `来源视图 ${batchSelection.viewId}` : '默认读取顺序（非个人视图）'}；
            范围外台账与源快照保持不变。
          </p>
        </div>
      )}
      <LedgerFilters
        batch
        {...options}
        value={filters}
        keywordInput={filters.keyword ?? ''}
        onKeywordInputChange={(keyword) => update({ keyword })}
        onKeywordCommit={() => setPage(1)}
        onChange={update}
      />
      {report.data.some((r) => r.legacy) && (
        <p className="rounded-md bg-muted p-3 text-xs">
          历史批次仅保留规则编号和部分原值，日期沿用当时映射。未保存的规则说明、级别和状态显示为「—」，筛选时不推测缺失值。
        </p>
      )}
      {report.data.some((r) => r.productCodeMapped === false) && (
        <p className="text-xs text-muted-foreground">部分来源表没有商品代码，已单独保留条码。</p>
      )}
      {incompleteHits && (
        <p role="status" className="rounded-md border border-border bg-muted p-3 text-xs leading-5">
          部分记录缺少命中明细。按规则、状态或级别筛选只能匹配已保存的明细，当前范围仅可导出汇总。
        </p>
      )}
      {incompleteUndetermined && (
        <p className="text-xs leading-5 text-muted-foreground">
          部分无法判定项缺少明细，数量沿用本批保存值，未记录的原因无法还原。
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="判定范围"
          className="h-8 rounded-md border border-input bg-card px-2 text-xs"
          value={filters.undetermined ?? ''}
          onChange={event => update({ undetermined: (event.target.value || undefined) as ReportFilters['undetermined'] })}
        >
          <option value="">全部记录</option>
          <option value="contains">含无法判定项</option>
          <option value="only">仅无法判定</option>
        </select>
        <p className="mr-auto text-[12px] text-muted-foreground" aria-live="polite">
          <strong className="tnum text-foreground">{rows.length.toLocaleString()}</strong> 条原记录
          {' · '}命中 <strong className="tnum text-foreground">{issueCount.toLocaleString()}</strong> 项
          {' · '}无法判定 <strong className="tnum text-foreground">{undeterminedItems.toLocaleString()}</strong> 项
          <span className="ml-2 rule-mono text-[11px]">
            {batch.ruleVersion} · {batch.ruleEngine === 'v2' ? 'V2' : '旧版'}
          </span>
        </p>
        <details className="w-full sm:ml-auto sm:w-auto">
          <summary className="flex h-8 cursor-pointer list-none items-center justify-center rounded-md border border-input bg-card px-3 text-[12px] text-foreground transition-colors hover:bg-muted">
            导出 / 重置
          </summary>
          <p className="mt-2 text-xs leading-5 text-muted-foreground">
            汇总包含无法判定的规则编号和原因。问题明细 CSV 仅导出命中项。
          </p>
          <div className="mt-2 flex flex-wrap gap-2 sm:justify-end">
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                update({
                  sourceTableId: undefined,
                  status: undefined,
                  level: undefined,
                  department: undefined,
                  keyword: '',
                  ruleCode: undefined,
                  ruleEngine: undefined,
                  undetermined: undefined,
                })
              }
            >
              重置筛选
            </Button>
            <Button size="sm" disabled={!rows.length || report.isFetching} onClick={() => download(false)}>
              <Download className="size-4" />
              商品汇总 CSV
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!canExportDetails || report.isFetching}
              onClick={() => download(true)}
            >
              问题明细 CSV
            </Button>
          </div>
        </details>
      </div>
      {(filters.status || filters.level || filters.ruleCode) && (
        <p className="text-xs leading-5 text-muted-foreground">当前仅统计和导出符合规则、状态、级别筛选的命中项。选择「含无法判定项」可查看缺少判定依据的记录。</p>
      )}
      {filters.undetermined && (
        <p className="text-xs leading-5 text-muted-foreground">
          {filters.undetermined === 'only' ? '仅列出没有命中问题、但存在无法判定项的记录。' : '同时命中问题的记录也会列出，两类结果分别统计。'}
          无法判定项不生成整改任务。
        </p>
      )}
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full table-fixed text-left text-sm md:min-w-[980px] md:table-auto">
          <thead className="bg-muted/60 text-xs text-muted-foreground">
            <tr>
              <th className="p-3">商品名称</th>
              <th className="w-14 px-1 py-3 text-center md:w-auto">命中数</th>
              <th className="w-20 px-1 py-3 text-center md:w-auto">无法判定数</th>
              {['商品代码', '内部产品编码', 'IP 名称', '所属部门'].map(t => (
                <th className="hidden p-3 md:table-cell" key={t}>{t}</th>
              ))}
              <th className="w-14 p-2 text-center md:w-auto">操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice((page - 1) * 20, page * 20).map((r) => {
              const id = JSON.stringify([r.sourceTableId, r.recordId]);
              const open = expanded === id;
              return (
                <Fragment key={id}>
                  <tr className="border-t hover:bg-muted/30">
                    <td className="max-w-[300px] break-all p-3">
                      {r.productName || '—'}
                      <ApplicationTime row={r} label="申请" />
                    </td>
                    <td className="tnum px-1 py-3 text-center font-medium">{r.issueCount}</td>
                    <td className="tnum px-1 py-3 text-center font-medium">{r.undeterminedItems}</td>
                    <td className="hidden max-w-[160px] break-all p-3 font-mono text-xs md:table-cell">{r.productCode || '—'}</td>
                    <td className="hidden max-w-[200px] whitespace-pre-wrap break-all p-3 font-mono text-xs md:table-cell">
                      {r.internalCode || '—'}
                    </td>
                    <td className="hidden max-w-[180px] whitespace-pre-wrap break-all p-3 md:table-cell">{r.ipRaw || '—'}</td>
                    <td className="hidden max-w-[180px] break-all p-3 text-xs md:table-cell">{r.department || '未分配'}</td>
                    <td className="p-2 text-center">
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={open ? '收起' : '展开详情'}
                        aria-expanded={open}
                        onClick={() => expand(open ? '' : id)}
                      >
                        {open ? <ChevronDown /> : <ChevronRight />}
                        <span className="hidden md:inline">{open ? '收起' : '展开详情'}</span>
                      </Button>
                    </td>
                  </tr>
                  {open && (
                    <tr>
                      <td colSpan={mobile ? 4 : 8}>
                        <Details row={r} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
        {!rows.length && (
          <div className="p-8 text-center text-sm text-muted-foreground">
            {incompleteHits ? '已保存的明细中没有匹配项，请清空筛选查看批次数量。' : '当前条件下没有匹配的记录'}
          </div>
        )}
      </div>
      <div className="flex items-center justify-end gap-3 text-sm">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
          上一页
        </Button>
        {page} / {pages}
        <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
          下一页
        </Button>
      </div>
    </>
  );
}

function Details({ row }: { row: ReportRow }) {
  return (
    <div className="space-y-2 bg-muted/40 px-5 py-4 text-xs">
      {row.rowSelection?.rowNumber ? (
        <p className="tnum text-[11px] text-muted-foreground">原表第 {row.rowSelection.rowNumber} 行</p>
      ) : null}
      <div className="flex flex-wrap gap-x-4 gap-y-2 break-all text-muted-foreground">
        <span className="md:hidden">商品代码　{row.productCode || '—'}</span>
        <span className="md:hidden">内部产品编码　{row.internalCode || '—'}</span>
        <span className="md:hidden">IP 名称　{row.ipRaw || '—'}</span>
        <span className="md:hidden">所属部门　{row.department || '未分配'}</span>
        <span>{row.sourceTableName}</span>
        <span>申请时间　{applicationTimeText(row) || '—'} · {applicationTimeSource(row)}</span>
        <span>申请人　{row.applicant || '—'}</span>
        <span>条码　{row.barcode || '—'}</span>
        <span>二级分类　{row.secondaryCategory || '—'}</span>
        <span>项目编码　{row.projectCode || '—'}</span>
        {row.applyTimeField !== '创建时间' && row.createdAt && <span>创建时间　{beijing(row.createdAt) || '—'}</span>}
        {row.baseRecordUrl && (
          <UniversalLink
            to={row.baseRecordUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-primary"
          >
            打开原记录
            <ExternalLink className="size-3" />
          </UniversalLink>
        )}
      </div>
      {row.incompleteHits && (
        <p className="leading-5 text-muted-foreground">命中明细不完整，仅展示当前能核对的规则。</p>
      )}
      {row.hits.map((h, i) => (
        <div key={i} className="grid gap-2 break-all rounded border bg-card p-3 leading-5 md:grid-cols-[210px_1fr_1fr] md:gap-4">
          <div>
            <b>
              {h.ruleCode}　{h.ruleName}
            </b>
            <p>
              {h.level ? RULE_LEVEL_LABELS[h.level] : '—'} · {h.status ? ISSUE_STATUS_LABELS[h.status] : '—'}
            </p>
          </div>
          <div className="break-all">
            {h.message || '未保存问题描述'}
            {fragment(h, row) && <p>异常片段　{fragment(h, row)}</p>}
          </div>
          <div className="break-all">标准要求　{h.expectedValue || '—'}</div>
        </div>
      ))}
      {row.undeterminedItems > 0 && (
        <div className="space-y-2 rounded border border-dashed border-border bg-card p-3 leading-5">
          <p className="font-medium">无法判定 · 不计入通过，不生成整改项，不推送通知</p>
          {row.undeterminedItems !== (row.undetermined?.length ?? 0) && (
            <p className="text-muted-foreground">本批记录了 {row.undeterminedItems} 项无法判定，明细不完整。</p>
          )}
          {row.undetermined?.map((h, i) => (
            <div key={i} className="grid gap-2 break-all md:grid-cols-[210px_1fr] md:gap-4">
              <b>
                {h.ruleCode}　{h.ruleName}
              </b>
              <div className="break-all">
                {h.message || '未记录原因'}
                {h.originValue !== undefined && h.originValue !== null && h.originValue !== '' && (
                  <span className="ml-2 text-muted-foreground">原值　{h.originValue}</span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

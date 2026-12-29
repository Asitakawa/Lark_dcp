import { lazy, Suspense, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChartColumn, ArrowUpRight, Clock3, MailCheck, LoaderCircle, ScanLine, Search, SlidersHorizontal } from 'lucide-react';
import { formatCount as n, formatDateTime, formatDuration, formatPercent } from '../../../utils/format';
import { RULE_ENGINE_LABELS, TRIGGER_TYPE_LABELS, VERDICT_LABELS, VERDICTS, type OverviewPayload, type CheckResultQuery } from '@shared/api.interface';
import { rowSelectionDisplay } from '@shared/row-selection';
import { useSourceTables } from '../../../hooks/useInspection';
import { DeliveryPanel } from '../../../components/DeliveryPanel';
import { deliveryStatus, retryDelivery } from '../../../api/inspection';
import ReportBanner from './ReportBanner';
import ViolationTable from './ViolationTable';
import ScanStatusTag from './ScanStatusTag';

const Trend = lazy(() => import('./TrendChart'));
type Props = { data: OverviewPayload; busy: boolean };

function History({ data }: Pick<Props, 'data'>) {
  return <div className="rounded-lg border border-border bg-card p-4 sm:p-5">
    <h2 className="text-[14px] font-semibold text-foreground">合规率趋势</h2>
    <p className="mt-1 text-[11px] text-muted-foreground">最近 14 批有应检记录的全量成功批次。</p>
    {data.trend.length ? <Suspense fallback={<p className="py-6 text-[12px] text-muted-foreground">加载趋势…</p>}><Trend points={data.trend}/></Suspense> : <p className="py-6 text-[12px] text-muted-foreground">暂无可比较的批次</p>}
    <h2 className="mt-5 text-[14px] font-semibold text-foreground">最近批次</h2>
    <p className="mt-1 text-[11px] text-muted-foreground">各批次按当时点检范围展示。</p>
    <div className="overflow-x-auto"><table className="inspect-history"><thead><tr>
      {['开始时间','发起人 / 方式','状态','应检行','合规率','耗时','规则版本'].map(label => <th key={label}>{label}</th>)}
    </tr></thead><tbody>{data.recentScans.map(s => <tr key={s.id}>
      <td className="whitespace-nowrap">{formatDateTime(s.startedAt)}</td><td>{s.triggeredBy || TRIGGER_TYPE_LABELS[s.triggerType]}</td>
      <td><span className="inline-flex flex-wrap items-center gap-1">{s.status === 'success' && s.rowsChecked === 0 ? '无匹配记录' : <ScanStatusTag status={s.status}/>} {s.rowSelection?.mode === 'rows' && <span className="rounded-sm bg-accent px-1 py-0.5 text-[10px] text-primary">指定行</span>}</span></td><td className="tnum">{s.status === 'success' ? n(s.rowsChecked) : '—'}</td>
      <td className="tnum">{s.status === 'success' && s.rowsChecked ? formatPercent(100*s.passRows/s.rowsChecked) : '—'}</td>
      <td className="tnum">{formatDuration(s.durationMs)}</td><td className="rule-mono text-[11px]">{s.ruleVersion}</td>
    </tr>)}</tbody></table></div>
  </div>;
}

const issueItems = (data: OverviewPayload) => [
  { label: '阻塞', value: `${n(data.kpi.blockItems)} 项`, color: 'bg-status-block' },
  { label: '提醒', value: `${n(data.kpi.remindItems)} 项`, color: 'bg-status-warn' },
  { label: '疑似', value: `${n(data.kpi.suspectItems)} 项`, color: 'bg-status-suspect' },
  { label: '含无法判定项', value: `${n(data.kpi.rowsWithUndetermined ?? data.kpi.undeterminedRows)} 行 / ${n(data.kpi.undeterminedItems)} 项`, color: 'bg-status-missing' },
];

function LedgerQueue({ ledger }: Pick<OverviewPayload, 'ledger'>) {
  return <section className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card px-4 py-3 md:block md:px-5 md:py-4">
    <Link to="/ledger" className="flex items-center justify-between text-xs text-muted-foreground hover:text-primary">
      累计待处理 <ArrowUpRight size={15} />
    </Link>
    <div className="flex gap-3 md:mt-2 md:grid md:grid-cols-2 md:divide-x">
      {([['待确认',ledger.pendingConfirm,'pending_confirm'],['待修正',ledger.pendingFix,'pending_fix']] as const).map(([label,count,status])=>
        <Link key={status} to={'/ledger?status='+status} className="text-xs md:last:pl-5 hover:text-primary">
          {label}<b className="tnum ml-1 text-base font-semibold md:mt-1 md:ml-0 md:block md:text-xl">{n(count)}</b>
        </Link>)}
    </div>
  </section>;
}

type View = 'detail' | 'analysis' | 'delivery' | 'history';
function Results({ data, view, showDetail }: { data: OverviewPayload; view: View; showDetail: () => void }) {
  const {kpi: k, ledger} = data;
  const [filter, setFilter] = useState<CheckResultQuery>({});
  const [keyword, setKeyword] = useState('');
  const [department, setDepartment] = useState(false);
  const sources = useSourceTables().data ?? [];
  const rules = data.ruleStats.filter(r => r.hitCount > 0).sort((a,b) => b.hitCount-a.hitCount);
  const ranks = department ? data.deptStats.filter(d => d.errorRows).sort((a,b) => b.errorRows-a.errorRows).map(d => ({key:d.department, title:d.department, value:d.errorRows}))
    : rules.map(r => ({key:r.code, title:r.code+'  '+r.name, value:r.hitCount}));
  const change = (patch: CheckResultQuery) => setFilter(prev => ({...prev,...patch}));
  const reset = () => { setFilter({}); setKeyword(''); };
  const activeFilterCount = [filter.verdict || filter.hasUndetermined, filter.ruleCode, filter.sourceTableId, filter.department].filter(Boolean).length;
  const hasFilters = activeFilterCount > 0 || Boolean(filter.keyword || filter.suspectOnly);
  const scan = data.latestScan!;
  if (view==='delivery') return <DeliveryPanel scanId={scan.id} load={deliveryStatus} retry={retryDelivery}/>;
  return <div className="space-y-3">
    <div className="grid gap-3 md:grid-cols-[minmax(0,2.3fr)_minmax(14rem,1fr)]">
      <ReportBanner kpi={k} />
      <LedgerQueue ledger={ledger} />
    </div>
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      {view==='analysis' ? <div className="grid lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
        <section className="min-w-0 p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-[15px] font-semibold text-foreground">本批问题分布</h2>
            {(k.errorRows > 0 || k.undeterminedItems > 0) && (
              <Link to={`/ledger?view=batch&scanId=${encodeURIComponent(scan.id)}`}
                className="ml-auto inline-flex min-h-8 items-center gap-1 text-xs font-medium text-primary hover:underline">
                查看本批问题 <ArrowUpRight className="size-3.5" aria-hidden="true" />
              </Link>
            )}
          </div>
          <p className="mt-1 text-[12px] text-muted-foreground">同一行可能命中多条规则</p>
          <dl className="mt-4 grid grid-cols-2 gap-x-3 gap-y-3">
              {issueItems(data).map((item) => (
                <div key={item.label} className="min-w-0">
                  <dt className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
                    <span className={`size-1.5 rounded-full ${item.color}`} aria-hidden="true" />{item.label}
                  </dt>
                  <dd className="tnum mt-0.5 text-[14px] font-medium text-foreground">{item.value}</dd>
                </div>
              ))}
          </dl>
        </section>
        <section className="min-w-0 border-t border-border p-4 sm:p-5 lg:border-l lg:border-t-0">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[15px] font-semibold text-foreground">{department ? '部门问题行' : '高频规则'}</h2>
            <div className="inspect-switch">{['规则','部门'].map((label,i) =>
              <button key={label} aria-pressed={department === Boolean(i)} onClick={() => setDepartment(Boolean(i))}>{label}</button>)}</div>
          </div>
          <div className="inspect-ranking">
            {!ranks.length && <p className="py-5 text-[12px] text-muted-foreground">当前暂无问题记录</p>}
            {ranks.slice(0,4).map(item => <button key={item.key} title={'按此条件筛选明细 · '+item.title}
              aria-pressed={(department ? filter.department : filter.ruleCode) === item.key}
              onClick={() => {
                setKeyword('');
                setFilter(department ? {department:item.key} : {ruleCode:item.key});
                showDetail();
              }}>
              <span className="truncate">{item.title}</span><b>{n(item.value)} 行</b>
              <span className="inspect-track"><span style={{width: (100*item.value/ranks[0].value)+'%'}}/></span>
            </button>)}
          </div>
        </section>
      </div> : <section>
        <div className="p-4 pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="scroll-m-5 text-[15px] font-semibold text-foreground">本批点检明细</h2>
              {Boolean(k.errorRows || k.undeterminedItems) && <Link to={'/ledger?view=batch&scanId='+encodeURIComponent(scan.id)}
                className="inline-flex items-center gap-1 text-xs text-primary">查看本批问题 <ArrowUpRight size={14}/></Link>}
            </div>
            {filter.ruleCode && <button className="text-xs text-primary" onClick={()=>change({ruleCode:undefined})}>{filter.ruleCode} ×</button>}
            {hasFilters && <button className="text-[12px] text-primary hover:underline" onClick={reset}>清空筛选</button>}
          </div>
          <div className="mt-3 flex flex-wrap items-start gap-2">
            <form className="relative min-w-0 flex-1 basis-full sm:basis-auto" onSubmit={e => {e.preventDefault();change({keyword:keyword.trim() || undefined});}}>
              <input className="h-9 w-full rounded-md border border-input bg-card pl-3 pr-9 text-[13px] text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" type="search" aria-label="搜索点检明细" placeholder="搜索商品、编码、IP 或申请人" value={keyword}
                onChange={e => {setKeyword(e.target.value); if (!e.target.value) change({keyword:undefined});}}/>
              <button aria-label="搜索" className="absolute inset-y-0 right-0 px-3 text-muted-foreground hover:text-primary"><Search size={15}/></button>
            </form>
            <button
              type="button"
              aria-pressed={Boolean(filter.suspectOnly)}
              className="h-9 flex-1 rounded-md border border-input bg-card px-3 text-[12px] transition-colors hover:border-primary/40 hover:bg-muted aria-pressed:border-primary aria-pressed:bg-accent aria-pressed:font-medium aria-pressed:text-primary sm:flex-none"
              onClick={() => change({ suspectOnly: filter.suspectOnly ? undefined : true, verdict: undefined, hasUndetermined: undefined })}
            >
              含疑似项
            </button>
            <details className="min-w-0 flex-1 open:basis-full sm:flex-none">
              <summary className="flex h-9 cursor-pointer list-none items-center justify-center gap-1.5 rounded-md border border-input bg-card px-3 text-[12px] text-foreground transition-colors hover:bg-muted">
                <SlidersHorizontal className="size-3.5" />
                更多筛选{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
              </summary>
              <div className="mt-2 grid gap-2 rounded-lg border border-border bg-card p-3 sm:grid-cols-3">
                <select aria-label="结论" className="h-9 w-full min-w-0 rounded-md border border-input bg-card px-2 text-[12px]"
                  value={filter.hasUndetermined ? 'contains_unknown' : filter.verdict ?? ''}
                  onChange={event => {
                    const value = event.target.value;
                    change({
                      verdict: VERDICTS.find(v => v === value),
                      hasUndetermined: value === 'contains_unknown' || undefined,
                      suspectOnly: undefined,
                    });
                  }}>
                  <option value="">全部结论</option>
                  {VERDICTS.map(v=><option key={v} value={v}>{v === 'undetermined' ? '仅无法判定' : VERDICT_LABELS[v]}</option>)}
                  <option value="contains_unknown">含无法判定项</option>
                </select>
                <select aria-label="规则" className="h-9 w-full min-w-0 rounded-md border border-input bg-card px-2 text-[12px]" value={filter.ruleCode ?? ''} onChange={e=>change({ruleCode:e.target.value || undefined})}>
                  <option value="">全部命中规则</option>{rules.map(r=><option key={r.code} value={r.code}>{r.code} {r.name}</option>)}</select>
                <select aria-label="来源表" className="h-9 w-full min-w-0 rounded-md border border-input bg-card px-2 text-[12px]" value={filter.sourceTableId ?? ''} onChange={e=>change({sourceTableId:e.target.value || undefined})}>
                  <option value="">全部来源表</option>{sources.map(s=><option key={s.id} value={s.tableId}>{s.name}</option>)}</select>
              </div>
            </details>
          </div>
          {filter.suspectOnly && (
            <p className="mt-2 text-xs leading-5 text-muted-foreground">
              含本批点检时的疑似项，包括同时命中其他规则的记录。复核后保留原结论，当前台账状态见详情。
            </p>
          )}
          {filter.hasUndetermined && (
            <p className="mt-2 text-xs leading-5 text-muted-foreground">
              含至少一项无法判定的记录。这些项单独列出，不计入命中规则数。
            </p>
          )}
          {filter.department && <button className="mt-2 text-[12px] text-primary" onClick={()=>change({department:undefined})}>{filter.department} ×</button>}
        </div>
        <ViolationTable key={JSON.stringify(filter)} filter={filter} batchId={scan.id}/>
      </section>}
    </div>
  </div>;
}

export default function Report({ data, busy }: Props) {
  const [view, select] = useState<View>('detail');
  const scan = data.latestScan;
  if (!scan) return null;
  const emptyBatch = scan.status === 'success' && data.kpi.rowsChecked === 0;
  return <div id="latest-result" className="space-y-3">
    <nav className="desk-tabs" aria-label="点检报告">
      <button aria-pressed={view==='detail'} onClick={()=>select('detail')}><ScanLine size={15}/>本批结果</button>
      {scan.status==='success' && !emptyBatch && <>
        <button aria-pressed={view==='analysis'} onClick={()=>select('analysis')}><ChartColumn size={15}/>问题分析</button>
        <button aria-pressed={view==='delivery'} onClick={()=>select('delivery')}><MailCheck size={15}/>送达记录</button>
      </>}
      <button aria-pressed={view==='history'} onClick={()=>select('history')}><Clock3 size={15}/>历史趋势</button>
    </nav>
    {view==='history' ? <History data={data}/> : <>
      <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-muted-foreground">
        {emptyBatch
          ? <span className="rounded-sm border border-border bg-muted px-2 py-0.5 font-medium text-foreground">无匹配记录</span>
          : <ScanStatusTag status={scan.status}/>}
        <span className="tnum">{formatDateTime(scan.startedAt)}</span>
        {scan.rowSelection?.mode === 'rows' && (
          <span className="rounded-full border border-primary/20 bg-accent px-2 py-0.5 text-[11px] text-primary">
            指定行号批次 · {rowSelectionDisplay(scan.rowSelection)}
          </span>
        )}
        <details className="inline-block">
          <summary className="cursor-pointer text-primary">批次信息</summary>
          <span className="ml-2 inline-flex flex-wrap gap-x-3 gap-y-1">
            <span>整批范围</span>
            <span>{scan.triggeredBy || TRIGGER_TYPE_LABELS[scan.triggerType]}</span>
            <span className="tnum">耗时 {formatDuration(scan.durationMs)}</span>
            <span className="rule-mono">{scan.ruleVersion}</span>
            <span>{RULE_ENGINE_LABELS[scan.ruleEngine]}</span>
            {scan.rowSelection?.mode === 'rows' && (
              <span>
                原表 {scan.rowSelection.totalRows ?? '—'} 行 · 选中 {scan.rowSelection.selectedRows ?? '—'} 行 · 有效入选 {scan.rowSelection.includedRows ?? '—'} 行；读取顺序：{scan.rowSelection.viewId ? `来源视图 ${scan.rowSelection.viewId}` : '默认读取顺序（非个人视图）'}
              </span>
            )}
            {scan.undeterminedRows > 0 && <span>无法判定 {n(scan.undeterminedRows)} 行</span>}
          </span>
        </details>
      </div>
      {busy ? <div role="status" className="flex items-center gap-3 rounded-lg border border-border bg-card p-4 text-[13px] text-muted-foreground"><LoaderCircle className="size-4 animate-spin text-primary"/>正在点检，每 3 秒刷新结果…</div>
        : scan.status === 'failed' ? <div role="alert" className="space-y-2 rounded-lg border border-border bg-card p-4"><h2 className="text-[14px] font-semibold text-foreground">点检失败</h2>
          <p className="break-words text-[13px] text-status-block">{scan.errorMessage || '未生成有效结果，请检查数据源。'}</p>
          <p className="text-[12px] text-muted-foreground">检查数据源后，点击「开始点检」重试。</p></div>
        : emptyBatch ? (
          <section className="rounded-2xl border border-border bg-card p-6 sm:p-8">
            <div className="grid size-10 place-items-center rounded-lg bg-accent text-primary">
              <Search className="size-5" />
            </div>
            <h2 className="mt-3 text-[17px] font-semibold text-foreground">本批检查了 0 行</h2>
            <p className="mt-1 max-w-prose text-[13px] leading-relaxed text-muted-foreground">
              当前范围内没有可检查的记录。请核对所选数据表、部门和创建时间范围。指定行时也请确认行内有商品数据。
            </p>
          </section>
        )
        : <Results data={data} view={view} showDetail={()=>select('detail')} />}
    </>}
  </div>;
}

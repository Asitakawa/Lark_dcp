import { ReviewDialog } from '@client/src/components/biz/ReviewDialog';
import BatchLedger from './BatchLedger';
import { useRuntime } from '@client/src/components/Runtime';
import { useCallback, useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import { useSearchParams } from 'react-router-dom';
import { isAxiosError } from 'axios';
import { AlertTriangle, BookOpenCheck, Download } from 'lucide-react';
import { toast } from 'sonner';

import PageHeader from '@client/src/components/biz/PageHeader';
import ScopeBadge from '@client/src/components/biz/ScopeBadge';
import EmptyBlock from '@client/src/components/biz/EmptyBlock';
import { Button } from '@client/src/components/ui/button';
import TableSkeleton from '@client/src/components/biz/TableSkeleton';
import {
  useExportIssues,
  useFollowupSummary,
  useIssues,
  useMeScope,
  useNotifyIssueDigest,
  useRemindFollowups,
  useSearchOptions,
  useSettings,
} from '@client/src/hooks/useInspection';
import { getApiErrorMessage } from '@client/src/lib/api-error';
import {
  ISSUE_STATUSES,
  type IssueQuery,
  type IssueRow,
  type IssueStatus,
} from '@shared/api.interface';

import LedgerFilters, { type LedgerFilterValues } from './components/LedgerFilters';
import FollowupBoard from './components/FollowupBoard';
import LedgerBatchBar from './components/LedgerBatchBar';
import LedgerTable from './components/LedgerTable';
import IssueDetailDrawer from './components/IssueDetailDrawer';

const PAGE_SIZE = 20;

const LEDGER_HEADERS = [
  '商品名称',
  '申请时间（北京）',
  '字段',
  '原始值',
  '期望值',
  '部门',
  '规则编号',
  '级别',
  '状态',
  '操作',
];

/** 待补齐（pending_fill）只作为历史值存在，新数据不再产生，页面不作为可选项与筛选项。 */
const LEDGER_STATUSES: readonly string[] = ISSUE_STATUSES.filter(
  (status: IssueStatus) => status !== 'pending_fill',
);

const isIssueStatus = (value: string): value is IssueStatus => LEDGER_STATUSES.includes(value);

const todayStamp = (): string => {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}${month}${day}`;
};

interface PeriodLedgerProps {
  batchView: boolean;
}

function PeriodLedger({ batchView }: PeriodLedgerProps) {
  const [searchParams] = useSearchParams();
  const [filters, setFilters] = useState<LedgerFilterValues>(() => {
    const statusParam = searchParams.get('status');
    return { status: statusParam && isIssueStatus(statusParam) ? statusParam : undefined };
  });
  const [keywordInput, setKeywordInput] = useState<string>('');
  return (
    <>
      {batchView ? (
        <BatchLedger />
      ) : (
        <CumulativeLedger
          filters={filters}
          setFilters={setFilters}
          keywordInput={keywordInput}
          setKeywordInput={setKeywordInput}
        />
      )}
    </>
  );
}

interface CumulativeLedgerProps {
  filters: LedgerFilterValues;
  setFilters: Dispatch<SetStateAction<LedgerFilterValues>>;
  keywordInput: string;
  setKeywordInput: (value: string) => void;
}

const CumulativeLedger = ({
  filters, setFilters, keywordInput, setKeywordInput,
}: CumulativeLedgerProps) => {
  const { admin } = useRuntime();
  const [page, setPage] = useState<number>(1);
  const [selected, setSelected] = useState<Map<string,string>>(new Map());
  const selectedIds = [...selected.keys()];
  const [reviewing, setReviewing] = useState(false);
  const setSelectedIds = (ids: string[]) => {
    if (!ids.length) setReviewing(false);
    setSelected(new Map(ids.map(id => [id, selected.get(id) ?? rows.find(row=>row.id===id)?.reviewVersion ?? ''])));
  };
  const [detailId, setDetailId] = useState<string | null>(null);

  const optionsQuery = useSearchOptions();
  const settingsQuery = useSettings();
  const activeEngine = settingsQuery.data?.ruleEngine;
  useEffect(() => {
    if (!activeEngine) return;
    setFilters((prev) => (prev.ruleEngine === undefined ? { ...prev, ruleEngine: activeEngine } : prev));
  }, [activeEngine, setFilters]);
  const exportQuery = useMemo<IssueQuery>(
    () => ({
      ...filters,
      ruleEngine: filters.ruleEngine ?? activeEngine,
    }),
    [filters, activeEngine],
  );
  const query = { ...exportQuery, page, pageSize: PAGE_SIZE };

  // 等待默认引擎，避免首屏短暂混入另一引擎的旧问题。
  const issuesQuery = useIssues(query, Boolean(query.ruleEngine));
  const ruleOptions = useMemo(() => {
    const legacy = optionsQuery.data?.rules ?? [];
    const v2 = optionsQuery.data?.v2Rules ?? [];
    if (query.ruleEngine === 'legacy') return legacy;
    if (query.ruleEngine === 'v2') return v2;
    // 两套引擎可能共用编号，但业务含义不同。全部引擎下明确标出两套名称。
    const names = new Map(v2.map(r => [r.code, 'V2 · ' + r.name]));
    for (const r of legacy) {
      const first = names.get(r.code);
      names.set(r.code, (first ? first + ' / ' : '') + '旧版 · ' + r.name);
    }
    return [...names].map(([code, name]) => ({ code, name }));
  }, [optionsQuery.data, query.ruleEngine]);
  const exportMutation = useExportIssues();
  const digestMutation = useNotifyIssueDigest();

  const scopeQuery = useMeScope();
  const scope = scopeQuery.data ?? null;
  const scopeDepartments: string[] = scope?.kind === 'dept' ? (scope.departments ?? []) : [];
  const departmentOptions: string[] = (optionsQuery.data?.departments ?? []).filter(
    (department: string) =>
      scopeDepartments.length === 0 || scopeDepartments.includes(department),
  );

  const commitKeyword = useCallback((): void => {
    const keyword = keywordInput.trim() || undefined;
    setFilters((prev) => (prev.keyword === keyword ? prev : { ...prev, keyword }));
    setPage(1);
  }, [keywordInput, setFilters]);

  useEffect(() => {
    const nextKeyword = keywordInput.trim() || undefined;
    if (nextKeyword === filters.keyword) return;
    const timer = window.setTimeout(() => {
      setFilters((prev) => ({ ...prev, keyword: nextKeyword }));
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [keywordInput, filters.keyword, setFilters]);

  const applyFilters = (patch: Partial<LedgerFilterValues>): void => {
    setFilters((prev) => ({ ...prev, ...patch }));
    setPage(1);
    setSelectedIds([]);
  };

  const handlePageChange = (nextPage: number): void => {
    setPage(nextPage);
    setSelectedIds([]);
  };

  const handleExport = (): void => {
    exportMutation.mutate(exportQuery, {
      onSuccess: (data) => {
        const blob = new Blob([`\uFEFF${data.csv}`], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `点检台账-${todayStamp()}.csv`;
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        URL.revokeObjectURL(url);
        toast.success('已导出 CSV');
      },
      onError: (error: unknown) => {
        if (isAxiosError(error) && error.response?.status === 409) {
          setSelectedIds([]);
          setDetailId(null);
          toast.error(getApiErrorMessage(error, '导出失败，请刷新后重试'));
          return;
        }
        toast.error(getApiErrorMessage(error, '导出失败，请稍后重试'));
      },
    });
  };

  const rows: IssueRow[] = issuesQuery.isSuccess ? issuesQuery.data.items : [];
  const total = issuesQuery.data?.total ?? 0;
  const chosen = rows.filter(row=>selected.has(row.id));
  const stale = chosen.length !== selected.size || chosen.some(row =>
    !row.reviewVersion || row.recheck || row.reviewUnavailableReason || row.reviewVersion !== selected.get(row.id),
  );

  const handleDigest = (): void => {
    if (!selectedIds.length || stale || chosen.some(row => row.status !== 'pending_fix')) return;
    digestMutation.mutate({ ids: selectedIds, versions: [...selected.values()] }, {
      onSuccess: (result) => {
        const skippedHint =
          result.skipped.length > 0 ? `，跳过 ${result.skipped.length} 个` : '';
        if (result.sent.length === 0) {
          toast.error(`催办未发出${skippedHint}：${result.skipped[0]?.reason ?? '请检查通知设置'}`);
          return;
        }
        toast.success(`已催办 ${result.sent.length} 个部门${skippedHint}`);
        setSelectedIds([]);
      },
      onError: (error: unknown) => {
        if (isAxiosError(error) && error.response?.status === 409) {
          setSelectedIds([]);
          void issuesQuery.refetch();
        }
        toast.error(getApiErrorMessage(error, '所选催办失败'));
      },
    });
  };

  if (scope?.kind === 'none') {
    return (
      <div className="mx-auto w-full max-w-[1440px] space-y-4 p-4 sm:p-6">
        <PageHeader
          title="问题台账"
          description="优先处理待确认与待修正问题"
        />
        <ScopeBadge scope={scope} />
        <EmptyBlock
          icon={AlertTriangle}
          title="数据范围未匹配到部门"
          description={scope.warning ?? '请联系管理员完善人员映射后刷新页面。'}
        />
      </div>
    );
  }

  const emptyText = (
    <EmptyBlock
      compact
      icon={BookOpenCheck}
      title="台账里没有匹配的条目"
      description="当前筛选下没有记录，换个状态或部门看看。"
    />
  );

  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-4 p-4 sm:p-6">
      <PageHeader
        title="问题台账"
        description={issuesQuery.isSuccess
          ? `跨批次累计 · 当前筛选共 ${total.toLocaleString('zh-CN')} 项问题`
          : '跨批次累计，每条问题单独计数'}
        actions={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleExport}
            disabled={!admin || !query.ruleEngine || exportMutation.isPending || !issuesQuery.isSuccess ||
              issuesQuery.isFetching || (keywordInput.trim() || undefined) !== filters.keyword}
          >
            <Download className="size-4" />
            {exportMutation.isPending ? '导出中…' : '导出 CSV'}
          </Button>
        }
      />

      <ScopeBadge scope={scope} />

      <DepartmentFollowups />

      <LedgerFilters
        value={filters}
        keywordInput={keywordInput}
        sources={optionsQuery.data?.sourceTables??[]}
        departments={departmentOptions}
        rules={ruleOptions}
        onKeywordInputChange={next=>{setSelectedIds([]);setKeywordInput(next);}}
        onKeywordCommit={commitKeyword}
        onChange={applyFilters}
      />

      {reviewing && (
        <ReviewDialog
          targets={chosen}
          batch
          stale={stale}
          onClose={() => setReviewing(false)}
          onClearSelection={() => setSelectedIds([])}
        />
      )}
      {stale && <p role="alert" className="text-sm text-destructive">所选问题已变化，请取消选择后重新核对。</p>}
      {admin && selectedIds.length > 0 ? (
        <LedgerBatchBar
          count={selectedIds.length}
          canConfirm={chosen.every(row=>row.status==='pending_confirm')}
          canNotify={chosen.every(row=>row.status==='pending_fix')}
          pending={stale || issuesQuery.isFetching || digestMutation.isPending}
          digestPending={digestMutation.isPending}
          onReview={() => setReviewing(true)}
          onNotifyDigest={handleDigest}
          onClear={() => setSelectedIds([])}
        />
      ) : null}

      {!query.ruleEngine && !settingsQuery.isLoading ? (
        <EmptyBlock
          icon={AlertTriangle}
          title="未能读取当前规则引擎"
          description="请重试，或在更多筛选中选择规则引擎。"
          action={<Button type="button" variant="outline" size="sm" onClick={() => void settingsQuery.refetch()}>重试</Button>}
        />
      ) : !query.ruleEngine || issuesQuery.isLoading ? (
        <TableSkeleton headers={LEDGER_HEADERS} rows={8} />
      ) : issuesQuery.isError ? (
        <div className="rounded-lg border border-border bg-card p-4">
          <EmptyBlock
            icon={AlertTriangle}
            title="错误台账加载失败"
            description={getApiErrorMessage(issuesQuery.error, '请检查网络后重试。')}
            action={
              <Button type="button" variant="outline" size="sm" onClick={() => void issuesQuery.refetch()}>
                重试
              </Button>
            }
          />
        </div>
      ) : (
        <LedgerTable
          rows={rows}
          total={total}
          page={page}
          pageSize={PAGE_SIZE}
          selectedIds={selectedIds}
          loading={issuesQuery.isFetching}
          onPageChange={handlePageChange}
          onSelectionChange={setSelectedIds}
          onOpen={setDetailId}
          emptyText={emptyText}
        />
      )}

      {issuesQuery.isSuccess && (
        <IssueDetailDrawer issueId={detailId} onViewRelated={setDetailId} onClose={() => setDetailId(null)} />
      )}
    </div>
  );
};

function DepartmentFollowups() {
  const { admin } = useRuntime();
  const followupQuery = useFollowupSummary();
  const remindMutation = useRemindFollowups();
  const handleRemind = (departments?: string[]): void => {
    const payload = departments && departments.length > 0 ? { departments } : {};
    remindMutation.mutate(payload, {
      onSuccess: (result) => {
        if (result.sent.length === 0 && result.skipped.length === 0) {
          toast.error('没有需要催办的部门');
          return;
        }
        const skippedHint =
          result.skipped.length > 0 ? `，跳过 ${result.skipped.length} 个` : '';
        if (result.sent.length === 0) {
          toast.error(`催办未发出${skippedHint}：${result.skipped[0]?.reason ?? '请检查通知设置'}`);
          return;
        }
        toast.success(`已催办 ${result.sent.length} 个部门${skippedHint}`);
      },
      onError: (error: unknown) => toast.error(getApiErrorMessage(error, '催办失败，请稍后重试')),
    });
  };
  return (
    <FollowupBoard
      summary={followupQuery.data}
      loading={followupQuery.isLoading}
      error={followupQuery.isError ? followupQuery.error : null}
      reminding={!admin || remindMutation.isPending}
      onRetry={() => void followupQuery.refetch()}
      onRemind={handleRemind}
    />
  );
}

export default function LedgerPage(){
  const [params,setParams]=useSearchParams();
  const batchView=params.get('view')==='batch';
  return <div className="mx-auto w-full max-w-[1440px]">
    <div className="flex gap-4 border-b border-border px-4 pt-3 sm:px-6">
      <button
        type="button"
        aria-pressed={!batchView}
        className={'border-b-2 px-0.5 pb-2 text-[13px] transition-colors ' + (!batchView ? 'border-primary font-medium text-primary' : 'border-transparent text-muted-foreground hover:text-foreground')}
        onClick={()=>{if (batchView) setParams({});}}
      >
        累计台账
      </button>
      <button
        type="button"
        aria-pressed={batchView}
        className={'border-b-2 px-0.5 pb-2 text-[13px] transition-colors ' + (batchView ? 'border-primary font-medium text-primary' : 'border-transparent text-muted-foreground hover:text-foreground')}
        onClick={()=>{if (!batchView) setParams({view:'batch'});}}
      >
        批次结果
      </button>
    </div>
    <PeriodLedger batchView={batchView} />
  </div>;
}

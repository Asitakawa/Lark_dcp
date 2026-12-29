import { useState } from 'react';
import { ChevronLeft, ChevronRight, ShieldCheck } from 'lucide-react';
import {
  Table,
  type TableColumnsType,
} from '@lark-apaas/client-toolkit/antd-table';

import { VerdictTag } from '@client/src/components/biz/Badges';
import EmptyBlock from '@client/src/components/biz/EmptyBlock';
import { Button } from '@client/src/components/ui/button';
import { Skeleton } from '@client/src/components/ui/skeleton';
import { useCheckResults } from '@client/src/hooks/useInspection';
import { getApiErrorMessage } from '@client/src/lib/api-error';
import { cn } from '@client/src/lib/utils';
import { formatCount } from '@client/src/utils/format';
import { ApplicationTime } from '@client/src/components/biz/ApplicationTime';
import type { CheckResultRow, CheckResultQuery } from '@shared/api.interface';
import RecordIssuesDrawer, { findingReview } from './RecordIssuesDrawer';

const PAGE_SIZE = 20;

interface ViolationTableProps {
  filter: CheckResultQuery;
  batchId: string;
}

const TextCell = ({ value, mono }: { value: string | null; mono?: boolean }) => {
  const text = value?.trim();
  return (
    <span
      className={cn(
        'block truncate text-[13px]',
        mono && 'rule-mono',
        !text && 'text-muted-foreground',
      )}
      title={text || undefined}
    >
      {text || '—'}
    </span>
  );
};

const ResultVerdict = ({ row }: { row: CheckResultRow }) => {
  const pending = row.batchFindings?.hits.filter(hit => findingReview(row, hit)?.status === 'pending_confirm').length;
  return (
    <div className="flex shrink-0 flex-col items-end gap-1 md:items-start">
      <VerdictTag verdict={row.verdict} />
      {Boolean(pending) && <span className="tnum text-[11px] text-muted-foreground">待复核 {pending} 项</span>}
      {row.undeterminedItems > 0 && (
        <span className="tnum text-[11px] text-muted-foreground">无法判定 {row.undeterminedItems} 项</span>
      )}
    </div>
  );
};

const COLUMNS: TableColumnsType<CheckResultRow> = [
  {
    title: '商品名称',
    dataIndex: 'productName',
    key: 'productName',
    width: 240,

    ellipsis: true,
    render: (_value, record) => <TextCell value={record.productName} />,
  },
  {
    title: '部门',
    dataIndex: 'department',
    key: 'department',
    width: 140,
    ellipsis: true,
    render: (_value, record) => <TextCell value={record.department} />,
  },
  {
    title: '建档申请人',
    dataIndex: 'applicant',
    key: 'applicant',
    width: 110,
    ellipsis: true,
    render: (_value, record) => <TextCell value={record.applicant} />,
  },
  {
    title: 'IP 名称',
    dataIndex: 'ipRaw',
    key: 'ipRaw',
    width: 160,
    ellipsis: true,
    render: (_value, record) => <TextCell value={record.ipRaw} mono />,
  },
  {
    title: '内部产品编码',
    dataIndex: 'internalCode',
    key: 'internalCode',
    width: 150,
    ellipsis: true,
    render: (_value, record) => (
      <TextCell value={record.internalCode} mono />
    ),
  },
  {
    title: '申请时间',
    dataIndex: 'applyDate',
    key: 'applyDate',
    width: 152,
    render: (_value, record) => <ApplicationTime row={record} />,
  },
  {
    title: '结论',
    dataIndex: 'verdict',
    key: 'verdict',
    width: 108,
    render: (_value, record) => <ResultVerdict row={record} />,
  },
  {
    title: '命中规则数',
    dataIndex: 'issueCount',
    key: 'issueCount',
    width: 104,
    render: (_value, record) => (
      <span className="tnum text-[13px] text-foreground">{record.issueCount}</span>
    ),
  },
];

const ViolationTable = ({ filter, batchId }: ViolationTableProps) => {
  const [page, setPage] = useState<number>(1);
  const [activeId, setActiveId] = useState<string | null>(null);
  const resultsQuery = useCheckResults({ ...filter, page, pageSize: PAGE_SIZE }, batchId);

  const columns: TableColumnsType<CheckResultRow> = [
    ...['productName','verdict','internalCode','ipRaw','issueCount','department','applicant','applyDate']
      .map(key => COLUMNS.find(col => col.key === key)!),
    { title: '来源表', key: 'sourceTableName', width: 190, ellipsis: true,
      render: (_, record) => <TextCell value={record.sourceTableName}/> },
    {
      title: '操作',
      key: 'action',
      width: 96,
      fixed: 'right',
      render: (_value, record) => (
        <Button type="button" variant="ghost" className="text-primary" size="sm" onClick={() => setActiveId(record.id)}>
          查看详情
        </Button>
      ),
    },
  ];

  if (resultsQuery.isLoading) {
    return (
      <div className="space-y-2 px-3 py-2">
        {Array.from({ length: 6 }).map((_, index) => (
          <div key={index} className="flex items-center gap-3 border-b border-border/60 py-2">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-4 w-20" />
            <Skeleton className="ml-auto h-4 w-16" />
          </div>
        ))}
      </div>
    );
  }

  if (resultsQuery.isError) {
    return (
      <EmptyBlock
        compact
        icon={ShieldCheck}
        title="点检明细加载失败"
        description={getApiErrorMessage(resultsQuery.error, '请检查网络后重试。')}
        action={
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void resultsQuery.refetch()}
          >
            重试
          </Button>
        }
      />
    );
  }

  const rows = resultsQuery.data?.items ?? [];
  const total = resultsQuery.data?.total ?? 0;
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const empty = (
    <EmptyBlock
      compact
      icon={ShieldCheck}
      title="没有匹配的记录"
      description="请尝试清空筛选，或检查本批次的数据范围。"
    />
  );
  return (
    <>
      <RecordIssuesDrawer
        record={rows.find(row => row.id === activeId && (!row.scanId || row.scanId === batchId)) ?? null}
        onOpenChange={open => { if (!open) setActiveId(null); }}
      />
      <div className="md:hidden" aria-busy={resultsQuery.isFetching}>
        {rows.length === 0 ? empty : (
          <ul className="divide-y divide-border border-t border-border">
            {rows.map(row => (
              <li key={row.id} className="p-4">
                <div className="flex min-w-0 items-start justify-between gap-2">
                  <p className="min-w-0 break-words text-[14px] font-semibold leading-5">{row.productName?.trim() || '未填写商品名称'}</p>
                  <ResultVerdict row={row} />
                </div>
                <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1.5 text-[12px]">
                  <div className="min-w-0"><dt className="text-muted-foreground">内部编码</dt><dd className="break-all">{row.internalCode || '—'}</dd></div>
                  <div className="min-w-0"><dt className="text-muted-foreground">IP 名称</dt><dd className="break-all">{row.ipRaw || '—'}</dd></div>
                  <div className="min-w-0"><dt className="text-muted-foreground">部门</dt><dd className="break-words">{row.department || '未匹配'}</dd></div>
                  <div className="min-w-0"><dt className="text-muted-foreground">申请人</dt><dd className="break-words">{row.applicant || '未匹配'}</dd></div>
                  <div className="min-w-0"><dt className="text-muted-foreground">申请时间</dt><dd><ApplicationTime row={row} /></dd></div>
                  <div className="min-w-0"><dt className="text-muted-foreground">命中规则</dt><dd className="tnum">{formatCount(row.issueCount)} 条</dd></div>
                </dl>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-[12px] text-muted-foreground">{row.sourceTableName}</span>
                  <Button type="button" variant="ghost" className="h-10 shrink-0 text-primary" size="sm" onClick={() => setActiveId(row.id)}>
                    查看详情 <ChevronRight className="size-4" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {total > PAGE_SIZE && (
          <div className="flex items-center justify-between gap-3 border-t border-border px-4 py-3 text-[12px] text-muted-foreground">
            <span className="tnum">第 {page} / {lastPage} 页 · 共 {formatCount(total)} 条</span>
            <div className="flex gap-2">
              <Button type="button" variant="outline" size="icon" aria-label="上一页" onClick={() => setPage(page - 1)} disabled={page <= 1 || resultsQuery.isFetching}><ChevronLeft className="size-4" /></Button>
              <Button type="button" variant="outline" size="icon" aria-label="下一页" onClick={() => setPage(page + 1)} disabled={page >= lastPage || resultsQuery.isFetching}><ChevronRight className="size-4" /></Button>
            </div>
          </div>
        )}
      </div>
      <div className="hidden md:block">
        <Table<CheckResultRow>
          columns={columns}
          dataSource={rows}
          rowKey="id"
          size="small"
          loading={resultsQuery.isFetching}
          scroll={{ x: 1410, y: 520 }}
          locale={{ emptyText: empty }}
          pagination={{
            current: page,
            pageSize: PAGE_SIZE,
            total,
            showSizeChanger: false,
            showTotal: (count: number) => `共 ${count} 条记录`,
            onChange: (nextPage: number) => setPage(nextPage),
          }}
        />
      </div>
    </>
  );
};

export default ViolationTable;

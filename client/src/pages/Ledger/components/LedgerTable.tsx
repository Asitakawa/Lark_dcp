import { useRuntime } from '@client/src/components/Runtime';
import type { Key, MouseEvent, ReactNode } from 'react';
import { Table, type TableColumnsType } from '@lark-apaas/client-toolkit/antd-table';

import { IssueStatusBadge, LevelTag, RuleStamp } from '@client/src/components/biz/Badges';
import { ApplicationTime } from '@client/src/components/biz/ApplicationTime';
import BaseRecordLink from '@client/src/components/biz/BaseRecordLink';
import IssueActionButtons from '@client/src/components/biz/IssueActionButtons';
import { Button } from '@client/src/components/ui/button';
import { useIsMobile } from '@client/src/hooks/use-mobile';
import { cn } from '@client/src/lib/utils';
import type { IssueRow } from '@shared/api.interface';

interface LedgerTableProps {
  rows: IssueRow[];
  total: number;
  page: number;
  pageSize: number;
  selectedIds: string[];
  loading: boolean;
  onPageChange: (page: number) => void;
  onSelectionChange: (ids: string[]) => void;
  onOpen: (id: string) => void;
  emptyText: ReactNode;
}

const TextCell = ({ value }: { value: string | null }) => {
  const text = value?.trim();
  return (
    <span
      className={cn('block truncate text-[13px]', !text && 'text-muted-foreground')}
      title={text || undefined}
    >
      {text || '—'}
    </span>
  );
};

const ValueCell = ({ value, emptyLabel }: { value: string | null; emptyLabel: string }) => {
  const text = value?.trim();
  return (
    <span
      className={cn(
        'rule-mono block max-w-[180px] truncate text-[12px]',
        !text && 'text-muted-foreground',
      )}
      title={text || undefined}
    >
      {text || emptyLabel}
    </span>
  );
};

const isInteractiveTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest('button, a, input, .ant-checkbox-wrapper, .ant-checkbox, .ant-dropdown-trigger'),
  );
};

const ReviewNotice = ({ issue }: { issue: IssueRow }) => {
  const reason = issue.recheck?.note || issue.reviewUnavailableReason;
  return reason ? (
    <p className="whitespace-normal break-all text-xs text-status-warn" title={reason}>
      {issue.recheck?.title || '暂不可复核'}
    </p>
  ) : null;
};

const LedgerTable = ({
  rows,
  total,
  page,
  pageSize,
  selectedIds,
  loading,
  onPageChange,
  onSelectionChange,
  onOpen,
  emptyText,
}: LedgerTableProps) => {
  const { admin, mode } = useRuntime();
  const mobile = useIsMobile();
  const mobileColumns: TableColumnsType<IssueRow> = [{
    title: '问题与处理',
    key: 'issue',
    render: (_, record) => (
      <div className="min-w-0 space-y-2 py-1 text-[13px]">
        <div className="flex items-start justify-between gap-2">
          <span className="min-w-0 break-all text-sm font-semibold">
            {record.productName?.trim() || '未命名商品'}
          </span>
          <IssueStatusBadge status={record.status} className="shrink-0" />
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <RuleStamp code={record.ruleCode} />
          <span className="break-all">{record.fieldName}</span>
          <span className="text-muted-foreground">{record.ruleEngine === 'v2' ? 'V2' : '旧版'}</span>
          <LevelTag level={record.level} />
        </div>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
          <dt className="text-muted-foreground">申请时间</dt>
          <dd><ApplicationTime row={record} /></dd>
          <dt className="text-muted-foreground">原始值</dt>
          <dd className="rule-mono line-clamp-2 whitespace-pre-wrap break-all">{record.originValue || '空'}</dd>
          <dt className="text-muted-foreground">期望值</dt>
          <dd className="rule-mono line-clamp-2 whitespace-pre-wrap break-all">{record.expectedValue || '—'}</dd>
        </dl>
        <ReviewNotice issue={record} />
        <div className="flex flex-wrap items-center justify-between gap-1">
          <Button type="button" size="sm" variant="ghost" className="px-1 text-primary" onClick={() => onOpen(record.id)}>
            查看详情
          </Button>
          <IssueActionButtons issue={record} maxInline={1} />
        </div>
      </div>
    ),
  }];
  const columns: TableColumnsType<IssueRow> = [
    {
      title: '商品名称',
      dataIndex: 'productName',
      key: 'productName',
      width: 172,
      ellipsis: true,
      render: (_value, record) => <TextCell value={record.productName} />,
    },
    {
      title: '申请时间（北京）',
      key: 'applyDate',
      width: 148,
      render: (_, record) => <ApplicationTime row={record} />,
    },
    {
      title: '字段',
      dataIndex: 'fieldName',
      key: 'fieldName',
      width: 132,
      ellipsis: true,
      render: (_value, record) => (
        <div className="flex min-w-0 items-center gap-1">
          <TextCell value={record.fieldName} />
          <BaseRecordLink url={record.baseRecordUrl} fieldName={record.fieldName} />
        </div>
      ),
    },
    {
      title: '原始值',
      dataIndex: 'originValue',
      key: 'originValue',
      width: 128,
      render: (_value, record) => <ValueCell value={record.originValue} emptyLabel="空" />,
    },
    {
      title: '期望值',
      dataIndex: 'expectedValue',
      key: 'expectedValue',
      width: 136,
      render: (_value, record) => <ValueCell value={record.expectedValue} emptyLabel="—" />,
    },
    {
      title: '部门',
      dataIndex: 'department',
      key: 'department',
      width: 120,
      ellipsis: true,
      render: (_value, record) => <TextCell value={record.department} />,
    },
    {
      title: '规则编号',
      dataIndex: 'ruleCode',
      key: 'ruleCode',
      width: 122,
      render: (_value, record) => (
        <div className="flex min-w-0 flex-col gap-0.5">
          <div className="flex items-center gap-1">
            <RuleStamp code={record.ruleCode} className="self-start" />
            <span className="text-[10px] leading-4 text-muted-foreground">{record.ruleEngine === 'v2' ? 'V2' : '旧版'}</span>
          </div>
          {record.ruleName ? (
            <span className="truncate text-[11px] leading-4 text-muted-foreground" title={record.ruleName}>
              {record.ruleName}
            </span>
          ) : null}
        </div>
      ),
    },
    {
      title: '级别',
      dataIndex: 'level',
      key: 'level',
      width: 66,
      render: (_value, record) => <LevelTag level={record.level} />,
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 120,
      render: (_value, record) => <div className="space-y-1">
        <IssueStatusBadge status={record.status} />
        <ReviewNotice issue={record} />
      </div>,
    },
    {
      title: '操作',
      key: 'action',
      fixed: 'right',
      width: 156,
      render: (_value, record) => (
        <IssueActionButtons issue={record} maxInline={1} />
      ),
    },
  ];

  return (
    <div className="rounded-lg border border-border bg-card">
      <Table<IssueRow>
        columns={mobile ? mobileColumns : columns}
        dataSource={rows}
        rowKey="id"
        size="small"
        loading={loading}
        tableLayout="fixed"
        scroll={mobile ? undefined : { x: 1290, y: 520 }}
        locale={{ emptyText }}
        rowClassName="cursor-pointer"
        rowSelection={!admin || mode === 'stopped' ? undefined : {
          selectedRowKeys: selectedIds,
          getCheckboxProps: row => ({
            disabled: !row.reviewVersion || Boolean(row.recheck || row.reviewUnavailableReason) ||
              !['pending_fix', 'pending_confirm', 'pending_fill'].includes(row.status),
          }),
          fixed: !mobile,
          columnWidth: 38,
          onChange: (keys: Key[]) => onSelectionChange(keys.map((key) => String(key))),
        }}
        onRow={(record: IssueRow) => ({
          onClick: (event: MouseEvent<HTMLElement>) => {
            if (isInteractiveTarget(event.target)) return;
            onOpen(record.id);
          },
        })}
        pagination={{
          current: page,
          pageSize,
          total,
          simple: mobile,
          showSizeChanger: false,
          showTotal: (count: number) => `共 ${count} 条`,
          onChange: (nextPage: number) => onPageChange(nextPage),
        }}
      />
    </div>
  );
};

export default LedgerTable;

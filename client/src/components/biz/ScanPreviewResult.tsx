import { useState } from 'react';
import { ChevronDown, ChevronRight, Eye, ShieldAlert } from 'lucide-react';

import { LevelTag, RuleStamp, VerdictTag } from '@client/src/components/biz/Badges';
import { Button } from '@client/src/components/ui/button';
import { RULE_ENGINE_LABELS } from '@shared/api.interface';
import { applicationTimeSource, applicationTimeText, beijing } from '@shared/inspection-report';
import { rowSelectionDisplay } from '@shared/row-selection';
import type { InspectionPreview, PreviewRecord } from '@shared/scan-preview';
import { V2_OUTCOME_LABELS, type V2Outcome } from '@shared/v2-trial';

const displayRecordId = (recordId: string): string => recordId.replace(/^[pt]:/, '');

const outcomeLabel = (outcome: string): string => {
  if (outcome === 'hit') return '命中';
  return V2_OUTCOME_LABELS[outcome as V2Outcome] ?? outcome;
};

const PreviewRecordCard = ({ record }: { record: PreviewRecord }) => (
  <div className="rounded-xl border border-border/80 bg-card p-3 text-[12px] leading-5">
    <div className="flex items-start gap-3">
      {record.sourceRowNumber ? (
        <span className="tnum w-[58px] shrink-0 pt-0.5 text-[11px] text-muted-foreground">第 {record.sourceRowNumber} 行</span>
      ) : (
        <span className="w-[58px] shrink-0" />
      )}
      <span className="min-w-0 flex-1 break-words font-medium leading-5">{record.productName || '（商品名称为空）'}</span>
      <VerdictTag verdict={record.verdict} className="shrink-0" />
    </div>
    <dl className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-3 lg:grid-cols-4">
      <div className="sm:col-span-2 lg:col-span-2"><dt className="text-[11px] text-muted-foreground">记录ID</dt><dd className="rule-mono break-all text-[11px]">{displayRecordId(record.recordId)}</dd></div>
      <div><dt className="text-[11px] text-muted-foreground">IP名称</dt><dd className="break-all">{record.ipName || '（空）'}</dd></div>
      <div><dt className="text-[11px] text-muted-foreground">内部产品编码</dt><dd className="rule-mono break-all">{record.internalCode || '（空）'}</dd></div>
      <div><dt className="text-[11px] text-muted-foreground">一级分类</dt><dd>{record.category1 || '（空）'}</dd></div>
      <div><dt className="text-[11px] text-muted-foreground">二级分类</dt><dd>{record.category2 || '（空）'}</dd></div>
      <div><dt className="text-[11px] text-muted-foreground">项目编码</dt><dd className="rule-mono break-all">{record.projectCode || '（空）'}</dd></div>
      {record.applyTimeField !== '创建时间' && record.createdAt && (
        <div><dt className="text-[11px] text-muted-foreground">创建时间</dt><dd>{beijing(record.createdAt)}</dd></div>
      )}
      <div className="sm:col-span-2">
        <dt className="text-[11px] text-muted-foreground">申请时间 · {applicationTimeSource(record)}</dt>
        <dd>{applicationTimeText(record) || '无有效日期'}</dd>
      </div>
      <div><dt className="text-[11px] text-muted-foreground">部门</dt><dd>{record.department || '未归属'}</dd></div>
    </dl>
    {record.findings.length > 0 ? (
      <div className="mt-2 grid gap-1.5">
        {record.findings.map((finding, index) => (
          <div key={`${finding.ruleCode}-${index}`} className="rounded border border-border/60 bg-muted/20 px-2 py-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <RuleStamp code={finding.ruleCode} />
              <span className="font-medium">{finding.ruleName}</span>
              <LevelTag level={finding.level} />
              <span className="text-[11px] text-muted-foreground">{outcomeLabel(finding.outcome)}</span>
            </div>
            <p className="mt-1 break-words">{finding.message}</p>
            <p className="text-[11px] text-muted-foreground">
              {finding.fieldName} 原值：<span className="break-all">{finding.originValue || '（空）'}</span>
              {finding.expectedValue ? ` · 依据/候选：${finding.expectedValue}` : ''}
            </p>
            {finding.ruleCode === 'CD-05' && finding.basis?.includes('申请表用于比较=') && (
              <details className="mt-1 text-[11px] text-muted-foreground">
                <summary className="cursor-pointer">查看品名比对依据</summary>
                <p className="mt-1 break-all">{finding.basis}</p>
              </details>
            )}
          </div>
        ))}
      </div>
    ) : (
      <p className="mt-2 text-[11px] text-muted-foreground">本记录未发现需处理项。</p>
    )}
  </div>
);

const ScanPreviewResult = ({ preview }: { preview: InspectionPreview }) => {
  const [selectedRule, setSelectedRule] = useState<string>('');
  const [showDetails, setShowDetails] = useState(false);
  const ruleSamples = selectedRule ? preview.ruleSamples[selectedRule] ?? [] : [];
  const stats = [
    ['通过', preview.passed, 'text-status-pass'],
    ['违规', preview.blocked, 'text-status-block'],
    ['提醒', preview.reminded, 'text-status-warn'],
    ['疑似', preview.suspects, 'text-foreground'],
    ['无法判定', preview.undetermined, 'text-muted-foreground'],
  ] as const;
  const shownRecords = selectedRule ? ruleSamples : preview.records;
  const selectedMode = preview.previewMode === 'selected';
  const selection = preview.rowSelection;
  const hasFilter = Boolean(preview.scope.department || preview.scope.fromDate || preview.scope.toDate);
  const scopeLabel = selectedMode
    ? '指定行号完整预览'
    : preview.previewMode === 'full'
      ? hasFilter ? '范围内全部' : '全表预览'
      : hasFilter ? '范围内前 30 行' : '前 30 行预览';
  const noIncludedRows = selectedMode && (
    preview.evaluatedRows === 0 || (selection?.includedRows ?? preview.evaluatedRows) === 0
  );
  const visibleWarnings = noIncludedRows
    ? preview.warnings.filter((warning) => !warning.startsWith('所选行号未产生有效检查记录'))
    : preview.warnings;
  const exclusionLabel = (exclusion?: string): string => {
    if (exclusion === 'blank') return '空行，已跳过';
    if (exclusion === 'department') return '部门不符，已排除';
    if (exclusion === 'date') return '筛选日期不符，已排除';
    return '范围不符，已排除';
  };

  return (
    <section aria-label="只读预览结果" className="min-w-0 space-y-4 text-[12px] leading-5">
      <div className="overflow-hidden rounded-xl border border-primary/20 bg-card">
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 bg-primary px-4 pt-3 pb-4 text-primary-foreground">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-[11px] font-medium text-primary-foreground/75">
              <Eye className="size-3.5 shrink-0" aria-hidden="true" /> {scopeLabel}
            </p>
            <p className="mt-1 break-words text-sm font-semibold">
              {selectedMode && selection ? rowSelectionDisplay(selection) : hasFilter ? preview.scope.department || '全部部门' : '所选数据表'}
            </p>
            {hasFilter && (preview.scope.fromDate || preview.scope.toDate) && (
              <p className="mt-0.5 text-[11px] text-primary-foreground/85">
                筛选日期 {preview.scope.fromDate || '不限'} 至 {preview.scope.toDate || '不限'}
              </p>
            )}
            {preview.truncated && (
              <p className="mt-0.5 text-[11px] text-primary-foreground/85">
                {hasFilter ? '范围内' : '所选表'}共有 {preview.totalRows} 行符合条件
              </p>
            )}
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-[11px] text-primary-foreground/75">已检查</span>
            <strong className="tnum text-3xl leading-none">{preview.evaluatedRows}</strong>
            <span>行</span>
          </div>
        </div>
        <dl className="grid grid-cols-3 gap-y-2 px-3 py-2.5 sm:grid-cols-5 sm:py-3">
          {stats.map(([label, value, labelColor]) => (
            <div key={label} className="px-2.5 sm:border-l sm:first:border-l-0">
              <dt className={'text-[11px] ' + labelColor}>{label}</dt>
              <dd className="tnum text-xl leading-6 font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
      </div>

      {hasFilter && !selectedMode && preview.evaluatedRows === 0 && (
        <div role="alert" className="flex gap-2 rounded-lg border border-status-warn/30 bg-status-warn/10 px-3 py-2 text-status-warn">
          <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <p>范围内没有可点检的记录，请返回调整筛选条件。</p>
        </div>
      )}
      {noIncludedRows && (
        <div role="alert" className="flex gap-2 rounded-md border border-status-block/35 bg-status-block/8 p-2.5 text-[11px] leading-4 text-status-block">
          <ShieldAlert className="mt-0.5 size-3.5 shrink-0" />
          <p>
            所选行号没有可点检的有效行（空行 {selection?.excludedBlank ?? 0} 行、部门/日期不符 {selection?.excludedFilter ?? 0} 行）。
            请返回调整行号或范围，或改用全部行。
          </p>
        </div>
      )}

      {visibleWarnings.length > 0 && (
        <div role="status" className="flex gap-2 rounded-md border border-status-warn/35 bg-status-warn/10 p-2.5 text-[11px] leading-4 text-status-warn">
          <ShieldAlert className="mt-0.5 size-3.5 shrink-0" />
          <div className="space-y-1">
            {visibleWarnings.map((warning) => <p key={warning}>{warning}</p>)}
          </div>
        </div>
      )}

      {selection?.mode === 'rows' && (
        <div className="overflow-hidden rounded-xl border border-border/80 bg-card">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-3">
            <h3 className="text-[13px] font-semibold">原表行号对照</h3>
            <span className="tnum text-[11px] text-muted-foreground">
              选中 {selection.selectedRows} 行 · 有效入选 {selection.includedRows} 行
            </span>
          </div>
          <div className="max-h-[240px] overflow-auto overscroll-contain border-t border-border/70">
            <table className="w-full table-fixed text-left text-[12px] leading-4">
              <thead className="sticky top-0 bg-muted text-[11px] text-muted-foreground">
                <tr>
                  <th className="w-[78px] px-2.5 py-2 font-normal">原表行号</th>
                  <th className="px-2 py-2 font-normal">商品名称</th>
                  <th className="w-[112px] px-2.5 py-2 text-right font-normal">入选状态</th>
                </tr>
              </thead>
              <tbody>
                {selection.rows.map((row) => (
                  <tr key={`${row.rowNumber}-${row.recordId}`} className="border-t border-border/50">
                    <td className="tnum whitespace-nowrap px-2.5 py-2 text-muted-foreground">第 {row.rowNumber} 行</td>
                    <td className="break-words px-2 py-2.5">{row.productName || '（空行）'}</td>
                    <td className={'px-2.5 py-2 text-right ' + (row.included ? 'font-medium text-foreground' : 'text-muted-foreground')}>
                      {row.included ? '已入选' : exclusionLabel(row.exclusion)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="border-t border-border/70 px-3 py-2 text-[11px] leading-4 text-muted-foreground">
            行号按服务端读取顺序从 1 开始，不含表头、含空行，跨分页连续；{selection.sourceOrderLabel}。
          </p>
        </div>
      )}

      <div className="space-y-1.5">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-auto justify-start px-0 py-0 text-[11px] text-muted-foreground hover:text-foreground"
          aria-expanded={showDetails}
          onClick={() => setShowDetails((current) => !current)}
        >
          {showDetails ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          规则与来源明细
        </Button>
        {showDetails && (
          <div className="space-y-2 rounded-md border border-border/70 p-2.5 text-[11px] leading-4">
            <p className="break-words text-muted-foreground">
              {RULE_ENGINE_LABELS[preview.engine]} · 规则 {preview.ruleVersion} · 字典 {preview.dictVersion}
              {preview.standardRevision ? ` · 标准 ${preview.standardRevision}` : ''}
            </p>
            <p className="break-words text-muted-foreground">
              {preview.scope.department || '全部部门'} · 筛选日期 {preview.scope.fromDate || '不限'} 至 {preview.scope.toDate || '不限'} · {preview.scope.tableKeys.length} 张表
            </p>
            <div className="grid gap-1 border-t border-border/60 pt-2">
              {preview.sources.map((source) => (
                <p key={source.key} className="break-words">
                  <span className="font-medium">{source.name}</span>
                  <span className="text-muted-foreground">
                    {' '}· {source.viewId ? `来源视图 ${source.viewId}` : '默认读取顺序（非个人视图）'}
                    {' '}· 读取 {source.read} 行
                    {source.selectedRows !== undefined
                      ? ` · 选中 ${source.selectedRows} 行 · 有效入选 ${source.checked} 行 · 空行排除 ${source.excludedBlank ?? 0} 行 · 部门/日期排除 ${source.excludedFilter ?? 0} 行`
                      : `，有效 ${source.valid} 行，范围内 ${source.checked} 行`}
                    {source.undated > 0 ? `，缺创建时间 ${source.undated} 行` : ''}
                    {source.unassigned > 0 ? `，未归属部门 ${source.unassigned} 行` : ''}
                  </span>
                </p>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="rounded-xl border border-border/70">
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-3">
          <h3 className="text-[13px] font-semibold">规则命中统计</h3>
          <span className="text-[11px] text-muted-foreground">共 {preview.rules.length} 条生效规则 · 点击规则查看样例</span>
        </div>
        <div className="max-h-[260px] overflow-auto border-t border-border/70">
          <table className="w-full min-w-[640px] text-left text-[11px] leading-4">
            <thead className="sticky top-0 bg-muted/70 text-muted-foreground">
              <tr>
                <th className="px-2 py-1.5 font-normal">规则</th>
                <th className="px-2 py-1.5 font-normal">名称</th>
                <th className="px-2 py-1.5 font-normal">已查</th>
                <th className="px-2 py-1.5 font-normal">命中</th>
                <th className="px-2 py-1.5 font-normal">违规</th>
                <th className="px-2 py-1.5 font-normal">提醒</th>
                <th className="px-2 py-1.5 font-normal">疑似</th>
                <th className="px-2 py-1.5 font-normal">无法判定</th>
              </tr>
            </thead>
            <tbody>
              {preview.rules.map((rule) => (
                <tr key={rule.code} className={'border-t border-border/50 ' + (selectedRule === rule.code ? 'bg-accent' : '')}>
                  <td className="px-2 py-1.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-pressed={selectedRule === rule.code}
                      className="h-auto px-0 py-0"
                      onClick={() => setSelectedRule((current) => (current === rule.code ? '' : rule.code))}
                    >
                      <RuleStamp code={rule.code} />
                    </Button>
                  </td>
                  <td className="px-2 py-1.5">{rule.name}</td>
                  <td className="tnum px-2 py-1.5">{rule.checked}</td>
                  <td className="tnum px-2 py-1.5 font-medium">{rule.hits}</td>
                  <td className="tnum px-2 py-1.5">{rule.block}</td>
                  <td className="tnum px-2 py-1.5">{rule.remind}</td>
                  <td className="tnum px-2 py-1.5">{rule.suspect}</td>
                  <td className="tnum px-2 py-1.5">{rule.undetermined}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-medium">
            {selectedRule ? `规则 ${selectedRule} 的样例` : '逐条记录结果'}
          </p>
          <p className="text-[11px] text-muted-foreground">
            {selectedRule
              ? `样例 ${ruleSamples.length} 条`
              : selectedMode
                ? `已完整检查 ${preview.evaluatedRows} 条`
                : `展示 ${preview.records.length} / ${preview.evaluatedRows} 条`}
            {preview.returnedRecords < preview.evaluatedRows && !selectedRule && !selectedMode ? '（明细超过上限时仅展示前 60 条）' : ''}
          </p>
        </div>
        {selectedRule && ruleSamples.length === 0 && (
          <p className="rounded-md border border-border/70 p-3 text-[11px] text-muted-foreground">
            该规则在当前预览范围内没有命中样例。
          </p>
        )}
        <div className="max-h-[340px] space-y-2 overflow-y-auto pr-1">
          {shownRecords.map((record) => (
            <PreviewRecordCard key={record.recordId} record={record} />
          ))}
        </div>
      </div>
    </section>
  );
};

export default ScanPreviewResult;

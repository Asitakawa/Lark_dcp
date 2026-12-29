import type { SilentTrial } from '@shared/inspection-trial';

export function SilentTrialResult({ report }: { report: SilentTrial }) {
  const summary = [
    ['检查行数', report.checked], ['通过行数', report.passed],
    ['明确问题', report.definiteItems + ' 项'], ['疑似问题', report.suspectItems + ' 项'],
  ] as const;
  return (
    <section aria-label="静默试算结果" className="min-w-0 space-y-4 text-sm">
      <div className="rounded-lg border bg-muted/30 p-3">
        <p className="font-medium">试算完成 · 未保存，未发送消息</p>
        <p className="mt-1 text-xs text-muted-foreground">规则 {report.ruleVersion}　字典 {report.dictVersion.slice(0, 12)}</p>
        <p className="mt-1 text-xs text-muted-foreground">{report.scope.department ?? '全部部门'} · 申请日期 {report.scope.fromDate ?? '不限'} 至 {report.scope.toDate ?? '不限'}</p>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {summary.map(([name, value]) => <div className="rounded-lg border p-3" key={name}>
          <p className="text-xs text-muted-foreground">{name}</p><p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
        </div>)}
      </div>
      {report.sources.map(source => <div className="text-xs leading-5" key={source.key}>
        <p className="break-all font-medium">{source.name} · {source.viewId ? '视图 ' + source.viewId : '全表'}</p>
        <p className="text-muted-foreground">读取 {source.read} 行，剔除空行后 {source.valid} 行，范围内 {source.checked} 行</p>
        <p className="text-muted-foreground">筛选前未归属部门 {source.unassigned} 行，缺申请日期 {source.undated} 行</p>
      </div>)}
      {report.warnings.length > 0 && <div role="status" className="rounded-lg bg-amber-50 p-3 text-xs leading-5 text-amber-950">
        {report.warnings.map(warning => <p key={warning}>{warning}</p>)}
      </div>}
      <details className="rounded-lg border p-3">
        <summary className="cursor-pointer font-medium">逐条规则检查情况</summary>
        <table className="mt-2 w-full text-right text-xs leading-6">
          <thead><tr><th className="text-left">规则</th><th>已查</th><th>命中</th><th>跳过</th></tr></thead>
          <tbody>{report.rules.map(rule => <tr key={rule.code} className="border-t">
            <td className="py-1 text-left">{rule.code} · {rule.name}{rule.notifyPolicy === 'record_only' && '（仅记录）'}</td>
            <td>{rule.checked}</td><td>{rule.hits}</td><td>{rule.skipped}</td>
          </tr>)}</tbody>
        </table>
      </details>
      {report.samples.length > 0 && <div>
        <h3 className="font-medium">问题样例 · 显示 {report.samples.length} / {report.definiteItems + report.suspectItems} 项</h3>
        <div className="mt-2 max-h-[35vh] divide-y overflow-y-auto rounded-lg border px-3">
          {report.samples.map((hit, i) => <div className="space-y-1 py-3 text-xs leading-5 break-words" key={i}>
            <p className="font-medium">{hit.ruleCode} · {hit.ruleName} · {hit.judgeClass === 'suspect' ? '疑似' : hit.level === 'block' ? '阻塞' : '提醒'}</p>
            <p className="text-muted-foreground">{hit.productName || '未填写商品名'} · {hit.department || '未归属'} · {hit.applyDate || '无申请日期'}</p>
            <p>{hit.fieldName} <span className="whitespace-pre-wrap break-all">{hit.originValue || '（空）'}</span></p>
            <p>{hit.message}</p>
            {hit.expectedValue && <p className="text-muted-foreground">建议值或依据　{hit.expectedValue}</p>}
          </div>)}
        </div>
      </div>}
    </section>
  );
}

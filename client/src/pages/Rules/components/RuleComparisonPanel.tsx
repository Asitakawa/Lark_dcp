import { formatCount } from '@client/src/utils/format';
import { JUDGE_CLASS_LABELS, RULE_LEVEL_LABELS } from '@shared/api.interface';
import type { ComparisonCounts, ComparisonEvidence, RuleComparison } from '@shared/rule-comparison';

const states = { absent:'无此规则或未触发', disabled:'已停用', skipped:'已跳过', checked:'已执行' };
const kinds = {
  added:'新增命中', disappeared:'执行后不再命中', unverified:'原命中未复核',
  changed:'命中内容或策略变化', executionChanged:'执行状态变化',
};

function Metrics({counts}: {counts:ComparisonCounts}) {
  const metrics = [
    ['命中', counts.beforeHits, counts.afterHits],
    ['疑似', counts.beforeSuspect, counts.afterSuspect],
    ['可通知', counts.beforeNotify, counts.afterNotify],
    ['执行', counts.beforeChecked, counts.afterChecked],
    ['跳过或停用', counts.beforeSkipped, counts.afterSkipped],
  ] as const;
  return (
    <div className="space-y-2">
      <dl className="grid grid-cols-2 gap-2 rounded-md bg-muted/50 p-3 sm:grid-cols-3 lg:grid-cols-5">
        {metrics.map(([label, before, after]) => (
          <div key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="tnum text-sm font-medium">
              {formatCount(before)} <span className="text-muted-foreground">→</span> {formatCount(after)}
            </dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {(Object.keys(kinds) as (keyof typeof kinds)[]).map(kind => (
          <span key={kind} className={counts[kind] ? 'font-medium' : 'text-muted-foreground'}>
            {kinds[kind]} {formatCount(counts[kind])}
          </span>
        ))}
      </div>
    </div>
  );
}

function Evidence({title, data}: {title:string; data:ComparisonEvidence}) {
  const policy = data.notifyPolicy === 'notify' ? '允许通知' : data.notifyPolicy === 'record_only' ? '仅记录' : '无通知策略';
  return (
    <div className="min-w-0 space-y-2 rounded-md bg-muted/40 p-3">
      <p className="font-medium">{title} · {states[data.state]} · {policy}</p>
      {!data.hits.length && <p className="text-muted-foreground">
        {data.state === 'checked' ? '未命中' : '没有执行结果，无法确认是否通过'}
      </p>}
      {data.hits.map((hit,index) => (
        <div key={index} className="space-y-1 border-t pt-2">
          <p>{RULE_LEVEL_LABELS[hit.level]} · {JUDGE_CLASS_LABELS[hit.judgeClass]} · {hit.notify ? '可通知' : '不通知'}</p>
          <p className="whitespace-pre-wrap">{hit.fieldName}「{hit.originValue ?? '空'}」</p>
          <p>{hit.message}</p>
          {hit.expectedValue && <p className="text-muted-foreground">预期值或建议 · {hit.expectedValue}</p>}
        </div>
      ))}
    </div>
  );
}

export function RuleComparisonPanel({comparison}: {comparison:RuleComparison}) {
  const {rows, changedRows, totals, rules, samples} = comparison;
  const sorted = [...rules].sort((a,b) => b.differences - a.differences);
  return (
    <section aria-label="同批对照结果" className="min-w-0 space-y-3 break-words text-xs leading-5 text-foreground">
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <h3 className="text-sm font-semibold">同批 {formatCount(rows)} 条记录，{formatCount(changedRows)} 条有变化</h3>
        <span className="text-muted-foreground">对照前 → 对照后</span>
      </div>
      {rows === 0 ? <p>本批没有可比较的记录，无法评估变化。</p> : <>
        <Metrics counts={totals} />
        <p className="text-muted-foreground">
          共 {formatCount(totals.differences)} 项差异，按表、记录和规则逐项比较。命中、疑似和可通知按异常片段计数，执行和跳过按检查次数计数。
        </p>
        <div className="space-y-1 border-l-2 border-status-warn pl-3">
          {!!totals.unverified && <p className="font-medium">有 {formatCount(totals.unverified)} 项原命中缺少复核结果，请检查停用、跳过或移除的规则。</p>}
          <p>两次计算使用同一批数据。命中消失不能证明源记录已修正。可通知仅表示符合规则策略，本次对照不会发送消息。</p>
        </div>
        <details className="border-t pt-2">
          <summary className="cursor-pointer font-medium">逐规则统计 · {rules.length} 条规则，{rules.filter(r=>r.differences).length} 条有差异</summary>
          <div className="divide-y">
            {sorted.map(rule => (
              <details key={rule.ruleCode} className="py-2">
                <summary className="cursor-pointer">
                  {rule.ruleCode} · {rule.ruleName} · {formatCount(rule.differences)} 项差异
                </summary>
                <div className="pt-2"><Metrics counts={rule} /></div>
              </details>
            ))}
          </div>
        </details>
        {samples.length > 0 && <div className="border-t pt-2">
          <h4 className="font-medium">差异样例 · 展示 {samples.length} / {formatCount(totals.differences)} 项</h4>
          {samples.length < totals.differences && <p className="text-muted-foreground">最多展示 100 项，优先展示涉及命中的差异。统计包含全部记录。</p>}
          <div className="divide-y break-all">
            {samples.map(s => (
              <details key={JSON.stringify([s.sourceTableId,s.recordId,s.ruleCode])} className="py-2">
                <summary className="cursor-pointer">
                  <strong>{s.ruleCode} · {kinds[s.kind]}</strong> · {s.sourceTableName} · {s.recordId}
                </summary>
                <p className="py-1 text-muted-foreground">表 ID {s.sourceTableId}</p>
                <div className="grid gap-2 md:grid-cols-2">
                  <Evidence title="对照前" data={s.before} />
                  <Evidence title="对照后" data={s.after} />
                </div>
              </details>
            ))}
          </div>
        </div>}
      </>}
    </section>
  );
}

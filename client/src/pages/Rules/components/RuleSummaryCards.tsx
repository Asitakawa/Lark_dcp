import { useMemo } from 'react';

import { KpiCard } from '@client/src/components/biz/Cards';
import { formatCount, formatPercent } from '@client/src/utils/format';
import type { RuleRow } from '@shared/api.interface';

interface RuleSummaryCardsProps {
  rules: RuleRow[] | undefined;
}

interface RuleSummary {
  total: number;
  enabled: number;
  totalHit: number;
  passRate: number | null;
}

const summarize = (rules: RuleRow[]): RuleSummary => {
  const totalHit = rules.reduce((sum, rule) => sum + rule.hitCount, 0);
  const totalCheck = rules.reduce((sum, rule) => sum + rule.checkCount, 0);
  const totalPass = rules.reduce((sum, rule) => sum + rule.passCount, 0);
  return {
    total: rules.length,
    enabled: rules.filter((rule) => rule.enabled).length,
    totalHit,
    passRate: totalCheck > 0 ? (totalPass / totalCheck) * 100 : null,
  };
};

const RuleSummaryCards = ({ rules }: RuleSummaryCardsProps) => {
  const summary = useMemo<RuleSummary | null>(
    () => (rules ? summarize(rules) : null),
    [rules],
  );

  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-3" data-ai-section-type="card-stat">
      <KpiCard
        label="启用规则"
        value={summary ? formatCount(summary.enabled) : '—'}
        hint={summary ? `共 ${summary.total} 条规则` : '加载中'}
      />
      <KpiCard
        label="本批次命中"
        value={summary ? formatCount(summary.totalHit) : '—'}
        hint="全部规则累计命中次数"
        tone={summary && summary.totalHit > 0 ? 'block' : 'default'}
      />
      <KpiCard
        label="平均通过率"
        value={summary ? formatPercent(summary.passRate) : '—'}
        hint="通过次数 / 检查次数"
        tone="pass"
      />
    </div>
  );
};

export default RuleSummaryCards;

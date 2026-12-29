import { useMemo } from 'react';
import ReactECharts from 'echarts-for-react';
import type { EChartsOption } from 'echarts';

import { formatCount } from '@client/src/utils/format';
import { RULE_LEVEL_LABELS, type RuleStat } from '@shared/api.interface';

import { chartTooltip, readChartPalette, type TooltipParams } from './chartTheme';

interface RuleChartProps {
  stats: RuleStat[];
}

const RuleChart = ({ stats }: RuleChartProps) => {
  const option = useMemo<EChartsOption>(() => {
    const palette = readChartPalette();
    const top = stats
      .filter((rule) => rule.hitCount > 0)
      .sort((a, b) => b.hitCount - a.hitCount)
      .slice(0, 8);
    const rows = [...top].reverse();
    const byLabel = new Map(top.map((rule) => [`${rule.code} ${rule.name}`, rule]));

    return {
      animationDuration: 300,
      tooltip: {
        ...chartTooltip(palette),
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (params: TooltipParams) => {
          const list = Array.isArray(params) ? params : [params];
          return list
            .map((item) => {
              const rule = byLabel.get(item.name);
              const lines: string[] = [`${item.name}`];
              lines.push(`本批命中 ${formatCount(Number(item.value))} 行`);
              if (rule) {
                lines.push(`跳过 ${formatCount(rule.skipCount)} 项`);
                lines.push(`${RULE_LEVEL_LABELS[rule.level]}级 · ${rule.fieldName}`);
                if (!rule.enabled) lines.push('规则已停用');
              }
              return lines.join('<br/>');
            })
            .join('<br/>');
        },
      },
      grid: { left: 4, right: 28, top: 8, bottom: 4, containLabel: true },
      xAxis: {
        type: 'value',
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: palette.text, fontSize: 11 },
        splitLine: { lineStyle: { color: palette.split, type: 'dashed' } },
      },
      yAxis: {
        type: 'category',
        boundaryGap: true,
        data: rows.map((rule) => `${rule.code} ${rule.name}`),
        axisLine: { lineStyle: { color: palette.axis } },
        axisTick: { show: false },
        axisLabel: { color: palette.text, fontSize: 11, width: 116, overflow: 'truncate' },
      },
      series: [
        {
          type: 'bar',
          name: '本批命中行',
          data: rows.map((rule) => rule.hitCount),
          barMaxWidth: 14,
          itemStyle: { color: palette.series[0], borderRadius: [0, 3, 3, 0] },
          label: { show: true, position: 'right', fontSize: 11 },
        },
      ],
    };
  }, [stats]);

  return <ReactECharts option={option} opts={{ renderer: 'svg' }} className="h-[300px] w-full" />;
};

export default RuleChart;

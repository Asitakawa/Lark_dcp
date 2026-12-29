import { useMemo } from 'react';
import ReactECharts from 'echarts-for-react';
import type { EChartsOption } from 'echarts';

import { formatCount, formatPercent } from '@client/src/utils/format';
import type { DeptStat } from '@shared/api.interface';

import { chartTooltip, readChartPalette, type TooltipParams } from './chartTheme';

interface DeptChartProps {
  stats: DeptStat[];
}

const DeptChart = ({ stats }: DeptChartProps) => {
  const option = useMemo<EChartsOption>(() => {
    const palette = readChartPalette();
    const top = [...stats].sort((a, b) => b.errorRows - a.errorRows).slice(0, 8);
    const rows = [...top].reverse();
    const byDept = new Map(top.map((row) => [row.department, row]));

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
              const row = byDept.get(item.name);
              const lines: string[] = [`${item.name}`];
              lines.push(`违规行 ${formatCount(Number(item.value))}`);
              if (row) {
                lines.push(`应检行数 ${formatCount(row.rowsChecked)}`);
                lines.push(`合规率 ${formatPercent(row.complianceRate)}`);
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
        data: rows.map((row) => row.department),
        axisLine: { lineStyle: { color: palette.axis } },
        axisTick: { show: false },
        axisLabel: { color: palette.text, fontSize: 11, width: 92, overflow: 'truncate' },
      },
      series: [
        {
          type: 'bar',
          name: '违规行',
          data: rows.map((row) => row.errorRows),
          barMaxWidth: 14,
          itemStyle: { color: palette.series[1], borderRadius: [0, 3, 3, 0] },
          label: { show: true, position: 'right', fontSize: 11 },
        },
      ],
    };
  }, [stats]);

  return <ReactECharts option={option} opts={{ renderer: 'svg' }} className="h-[300px] w-full" />;
};

export default DeptChart;

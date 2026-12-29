import { useMemo } from 'react';
import ReactECharts from 'echarts-for-react';
import type { EChartsOption } from 'echarts';

import { formatCount, formatPercent } from '@client/src/utils/format';
import type { TrendPoint } from '@shared/api.interface';

import { chartTooltip, readChartPalette, type TooltipParams } from './chartTheme';

interface TrendChartProps {
  points: TrendPoint[];
}

const TrendChart = ({ points }: TrendChartProps) => {
  const option = useMemo<EChartsOption>(() => {
    const palette = readChartPalette();


    return {
      animationDuration: 300,
      tooltip: {
        ...chartTooltip(palette),
        trigger: 'axis',
        axisPointer: { type: 'line', lineStyle: { color: palette.axis } },
        formatter: (params: TooltipParams) => {
          const list = Array.isArray(params) ? params : [params];
          return list
            .map((item) => {
              const point = points[(item as { dataIndex?: number }).dataIndex ?? -1];
              const lines: string[] = [
                `${item.name}　合规率 ${formatPercent(Number(item.value))}`,
              ];
              if (point) {
                lines.push(
                  `应检 ${formatCount(point.rowsChecked)} 行 · 违规 ${formatCount(
                    point.errorRows,
                  )} 行`,
                );
              }
              return lines.join('<br/>');
            })
            .join('<br/>');
        },
      },
      grid: { left: 4, right: 16, top: 16, bottom: 4, containLabel: true },
      xAxis: {
        type: 'category',
        boundaryGap: false,
        data: points.map((point) => point.label),
        axisLine: { lineStyle: { color: palette.axis } },
        axisTick: { show: false },
        axisLabel: { color: palette.text, fontSize: 11, hideOverlap: true },
      },
      yAxis: {
        type: 'value',
        min: 0,
        max: 100,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: palette.text, fontSize: 11, formatter: '{value}%' },
        splitLine: { lineStyle: { color: palette.split, type: 'dashed' } },
      },
      series: [
        {
          type: 'line',
          name: '合规率',
          symbol: 'circle',
          symbolSize: 6,
          data: points.map((point) => Number(point.complianceRate.toFixed(1))),
          itemStyle: { color: palette.series[0] },
          lineStyle: { width: 2, color: palette.series[0] },
          areaStyle: { color: palette.series[0], opacity: 0.08 },
        },
      ],
    };
  }, [points]);

  return <ReactECharts option={option} opts={{ renderer: 'svg' }} className="h-[300px] w-full" />;
};

export default TrendChart;

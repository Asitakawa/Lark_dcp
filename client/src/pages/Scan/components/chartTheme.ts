/**
 * 图表取色统一走主题变量（--chart-1 ~ --chart-5 及语义 token），
 * 运行时把 hsl(H S% L%) 解析成 ECharts 可安全处理的 hex，
 * 避免在源码里写死色值，也避免 ECharts 对 hsl 字符串做透明度计算时出错。
 */
const HSL_SPACE = /hsl\(\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%\s*\)/i;

const hslToHex = (value: string): string | null => {
  const matched = HSL_SPACE.exec(value);
  if (!matched) return null;
  const hue = Number(matched[1]);
  const saturation = Number(matched[2]) / 100;
  const lightness = Number(matched[3]) / 100;
  const amplitude = saturation * Math.min(lightness, 1 - lightness);
  const channel = (offset: number): string => {
    const k = (offset + hue / 30) % 12;
    const ratio =
      lightness - amplitude * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)));
    return Math.round(255 * ratio)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
};

const readToken = (name: string, fallbackName: string): string => {
  if (typeof window === 'undefined') return '';
  const styles = window.getComputedStyle(document.documentElement);
  const raw =
    styles.getPropertyValue(name).trim() ||
    styles.getPropertyValue(fallbackName).trim();
  if (!raw) return '';
  return hslToHex(raw) ?? raw;
};

export interface ChartPalette {
  series: string[];
  text: string;
  axis: string;
  split: string;
  tooltipBg: string;
  tooltipBorder: string;
}

export const readChartPalette = (): ChartPalette => ({
  series: [1, 2, 3, 4, 5].map((index) => readToken(`--chart-${index}`, '--primary')),
  text: readToken('--muted-foreground', '--foreground'),
  axis: readToken('--border', '--foreground'),
  split: readToken('--border', '--foreground'),
  tooltipBg: readToken('--card', '--background'),
  tooltipBorder: readToken('--border', '--foreground'),
});

export interface TooltipItem {
  name: string;
  value?: unknown;
}

/** ECharts tooltip formatter 的入参：trigger 为 axis 时是数组，item 时是单个对象 */
export type TooltipParams = TooltipItem[] | TooltipItem;

export interface ChartTooltipStyle {
  backgroundColor: string;
  borderColor: string;
  borderWidth: number;
  padding: [number, number];
  textStyle: { color: string; fontSize: number };
  extraCssText: string;
}

export const chartTooltip = (palette: ChartPalette): ChartTooltipStyle => ({
  backgroundColor: palette.tooltipBg,
  borderColor: palette.tooltipBorder,
  borderWidth: 1,
  padding: [6, 10],
  textStyle: { color: palette.text, fontSize: 12 },
  extraCssText: 'border-radius: 6px; box-shadow: none;',
});

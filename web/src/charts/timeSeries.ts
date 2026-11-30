import { chartColors, PALETTE, type ChartColors } from '../echarts';
import { decimalsOf, formatDateMs, formatNumber, withUnit } from '../format';
import type { ChartType, Point, SeriesMeta } from '../types';
import {
  FONT,
  YEAR_MS,
  gridTop,
  legendOption,
  seriesStyle,
  tooltipBase,
  tooltipBox,
  tooltipRow,
  valueAxisLabel,
  type BuildContext,
} from './common';

export const RANGES = [
  { id: '1Y', years: 1 },
  { id: '3Y', years: 3 },
  { id: '5Y', years: 5 },
  { id: '10Y', years: 10 },
  { id: 'Max', years: Infinity },
] as const;
export type RangeId = (typeof RANGES)[number]['id'];

interface TooltipParam {
  seriesIndex: number;
  seriesName: string;
  color: string;
  value: Point;
  axisValue: number;
}

export function dataZoomOption(c: ChartColors, dark: boolean, mobile: boolean) {
  return [
    { type: 'inside', xAxisIndex: 0, filterMode: 'none' },
    {
      type: 'slider',
      show: !mobile,
      xAxisIndex: 0,
      height: 20,
      bottom: 8,
      filterMode: 'none',
      borderColor: c.axis,
      backgroundColor: 'transparent',
      fillerColor: dark ? 'rgba(96,165,250,0.15)' : 'rgba(37,99,235,0.10)',
      dataBackground: {
        lineStyle: { color: c.muted, opacity: 0.5 },
        areaStyle: { color: c.muted, opacity: 0.15 },
      },
      selectedDataBackground: {
        lineStyle: { color: PALETTE[0], opacity: 0.6 },
        areaStyle: { color: PALETTE[0], opacity: 0.15 },
      },
      moveHandleStyle: { color: c.axis },
      textStyle: { color: c.muted },
      labelFormatter: (v: number) => formatDateMs(v, 'short'),
    },
  ];
}

export function timeAxisOption(c: ChartColors, min: number | string, spanYears: number) {
  const labelStyle: 'year' | 'short' = spanYears > 3 ? 'year' : 'short';
  return {
    type: 'time',
    min,
    max: 'dataMax',
    axisLine: { lineStyle: { color: c.axis } },
    axisLabel: {
      color: c.muted,
      hideOverlap: true,
      formatter: (v: number) => formatDateMs(v, labelStyle),
    },
    splitLine: { show: false },
  };
}

export interface VisibleSeries {
  meta: SeriesMeta;
  /** Position in the chart definition, used for stable default colours. */
  index: number;
  pts: Point[];
}

/** Classic time-series chart (line / bar / area); a second y-axis is used when units differ. */
export function buildTimeSeriesOption(ctx: BuildContext, type: ChartType, range: RangeId) {
  const { series, data, dark, mobile, width } = ctx;
  const c = chartColors(dark);
  const units = [...new Set(series.map((m) => m.unit))];
  let end = -Infinity;
  for (const m of series) {
    const pts = data[m.id];
    if (pts?.length) end = Math.max(end, pts[pts.length - 1][0]);
  }
  const years = RANGES.find((r) => r.id === range)!.years;
  const start = Number.isFinite(years) ? end - years * YEAR_MS : -Infinity;

  let minX = Infinity;
  const visible: VisibleSeries[] = [];
  series.forEach((meta, index) => {
    const pts = data[meta.id];
    if (!pts?.length) return;
    let i = 0;
    if (Number.isFinite(start)) {
      // keep one point before the window so step-like series start at the left edge
      while (i < pts.length && pts[i][0] < start) i++;
      i = Math.max(0, i - 1);
    }
    const slice = i > 0 ? pts.slice(i) : pts;
    if (slice.length) minX = Math.min(minX, slice[0][0]);
    visible.push({ meta, index, pts: slice });
  });
  const spanYears = (end - Math.max(minX, start)) / YEAR_MS;
  const axisIndex = (unit: string) => (units.indexOf(unit) > 0 ? 1 : 0);
  const isBar = type === 'bar';
  const names = visible.map((v) => v.meta.title);
  const showLegend = visible.length > 1;

  return {
    color: PALETTE,
    textStyle: { fontFamily: FONT, color: c.text },
    animation: false,
    grid: { top: gridTop(names, width, showLegend), bottom: mobile ? 16 : 48, left: 8, right: 8, containLabel: true },
    legend: legendOption(names, showLegend, c),
    tooltip: {
      ...tooltipBase(c),
      trigger: 'axis',
      axisPointer: { type: isBar ? 'shadow' : 'line' },
      formatter: (raw: TooltipParam | TooltipParam[]) => {
        const params = Array.isArray(raw) ? raw : [raw];
        if (!params.length) return '';
        const head = formatDateMs(params[0].value?.[0] ?? params[0].axisValue, 'full');
        const rows = params
          .map((p) => {
            const m = visible[p.seriesIndex]?.meta;
            const v = Array.isArray(p.value) ? p.value[1] : null;
            const val = m ? withUnit(formatNumber(v, decimalsOf(m)), m.unit) : String(v);
            const date = Array.isArray(p.value) ? formatDateMs(p.value[0], 'full') : '';
            return tooltipRow(p.color, p.seriesName, val, date && date !== head ? date : undefined);
          })
          .join('');
        return tooltipBox(head, rows);
      },
    },
    xAxis: timeAxisOption(c, Number.isFinite(start) ? Math.max(start, minX) : 'dataMin', spanYears),
    yAxis: units.slice(0, 2).map((u, i) => ({
      type: 'value',
      position: i === 0 ? 'right' : 'left',
      scale: !isBar,
      name: units.length > 1 ? u : undefined,
      nameTextStyle: { color: c.muted },
      axisLabel: valueAxisLabel(c),
      splitLine: { show: i === 0, lineStyle: { color: c.grid } },
    })),
    dataZoom: dataZoomOption(c, dark, mobile),
    series: visible.map((v) => ({
      name: v.meta.title,
      type: isBar ? 'bar' : 'line',
      yAxisIndex: axisIndex(v.meta.unit),
      data: v.pts,
      showSymbol: v.pts.length < 40,
      symbolSize: 5,
      sampling: 'lttb',
      large: isBar && v.pts.length > 2000,
      ...seriesStyle(v.meta, v.index),
      areaStyle: type === 'area' ? { opacity: 0.18 } : undefined,
      connectNulls: true,
      emphasis: { focus: 'series' },
    })),
  };
}

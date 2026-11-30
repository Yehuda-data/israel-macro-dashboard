import { chartColors, PALETTE } from '../echarts';
import { formatDateMs, formatNumber } from '../format';
import type { Point } from '../types';
import {
  FONT,
  YEAR_MS,
  firstIndexAtOrAfter,
  gridTop,
  legendOption,
  seriesStyle,
  subtractYears,
  tooltipBase,
  tooltipBox,
  tooltipRow,
  valueAxisLabel,
  type BuildContext,
} from './common';
import { dataZoomOption, timeAxisOption } from './timeSeries';

export const START_PRESETS = [
  { id: 'ytd', label: 'מתחילת השנה', years: 0 },
  { id: '1Y', label: '1Y', years: 1 },
  { id: '3Y', label: '3Y', years: 3 },
  { id: '5Y', label: '5Y', years: 5 },
  { id: '10Y', label: '10Y', years: 10 },
] as const;
export type StartPresetId = (typeof START_PRESETS)[number]['id'];
export type StartSpec = { kind: 'preset'; id: StartPresetId } | { kind: 'custom'; date: number };

/** Latest observation timestamp and earliest first observation among loaded series. */
export function dataBounds(ctx: Pick<BuildContext, 'series' | 'data'>): { first: number; end: number } | null {
  let first = Infinity;
  let end = -Infinity;
  for (const m of ctx.series) {
    const pts = ctx.data[m.id];
    if (!pts?.length) continue;
    first = Math.min(first, pts[0][0]);
    end = Math.max(end, pts[pts.length - 1][0]);
  }
  return Number.isFinite(end) ? { first, end } : null;
}

export function resolveStart(spec: StartSpec, end: number): number {
  if (spec.kind === 'custom') return spec.date;
  if (spec.id === 'ytd') return Date.UTC(new Date(end).getUTCFullYear(), 0, 1);
  const preset = START_PRESETS.find((p) => p.id === spec.id)!;
  return subtractYears(end, preset.years);
}

interface RebasedTooltipParam {
  seriesName: string;
  color: string;
  value: Point;
  axisValue: number;
}

/** All series rebased to 100 at the first observation on/after `start`. */
export function buildRebasedOption(ctx: BuildContext, start: number) {
  const { series, data, dark, mobile, width } = ctx;
  const c = chartColors(dark);
  const bounds = dataBounds(ctx);
  const visible = series.flatMap((meta, index) => {
    const pts = data[meta.id];
    if (!pts?.length) return [];
    const i = firstIndexAtOrAfter(pts, start);
    if (i < 0 || !pts[i][1]) return [];
    const base = pts[i][1];
    return [{ meta, index, pts: pts.slice(i).map(([t, v]): Point => [t, (v / base) * 100]) }];
  });
  const names = visible.map((v) => v.meta.title);
  const showLegend = visible.length > 1;
  const spanYears = bounds ? (bounds.end - start) / YEAR_MS : 1;

  return {
    color: PALETTE,
    textStyle: { fontFamily: FONT, color: c.text },
    animation: false,
    grid: {
      top: gridTop(names, width, showLegend) + 18,
      bottom: mobile ? 16 : 48,
      left: 8,
      right: 8,
      containLabel: true,
    },
    legend: legendOption(names, showLegend, c),
    tooltip: {
      ...tooltipBase(c),
      trigger: 'axis',
      formatter: (raw: RebasedTooltipParam | RebasedTooltipParam[]) => {
        const params = Array.isArray(raw) ? raw : [raw];
        if (!params.length) return '';
        const head = formatDateMs(params[0].value?.[0] ?? params[0].axisValue, 'full');
        const rows = params
          .map((p) => {
            const date = formatDateMs(p.value[0], 'full');
            return tooltipRow(p.color, p.seriesName, formatNumber(p.value[1], 1), date !== head ? date : undefined);
          })
          .join('');
        return tooltipBox(head, rows);
      },
    },
    xAxis: timeAxisOption(c, start, spanYears),
    yAxis: {
      type: 'value',
      position: 'right',
      scale: true,
      name: `\u200E100 = ${formatDateMs(start, 'full')}\u200E`,
      nameLocation: 'end',
      nameTextStyle: { color: c.muted, align: 'right' },
      axisLabel: valueAxisLabel(c),
      splitLine: { lineStyle: { color: c.grid } },
    },
    dataZoom: dataZoomOption(c, dark, mobile),
    series: visible.map((v, i) => ({
      name: v.meta.title,
      type: 'line',
      data: v.pts,
      showSymbol: v.pts.length < 40,
      symbolSize: 5,
      sampling: 'lttb',
      ...seriesStyle(v.meta, v.index),
      connectNulls: true,
      emphasis: { focus: 'series' },
      markLine:
        i === 0
          ? {
              silent: true,
              symbol: 'none',
              label: { show: false },
              lineStyle: { color: c.muted, type: 'dashed', width: 1 },
              data: [{ yAxis: 100 }],
            }
          : undefined,
    })),
  };
}

interface ReturnRow {
  name: string;
  pct: number;
  from: number;
  to: number;
}

interface ReturnTooltipParam {
  dataIndex: number;
}

/** Horizontal bars of % change from the first observation on/after `start` to the latest observation. */
export function buildPeriodReturnOption(ctx: BuildContext, start: number) {
  const { series, data, dark } = ctx;
  const c = chartColors(dark);
  const pos = dark ? '#4ade80' : '#16a34a';
  const neg = dark ? '#f87171' : '#dc2626';
  const rows: ReturnRow[] = series.flatMap((meta) => {
    const pts = data[meta.id];
    if (!pts?.length) return [];
    const i = firstIndexAtOrAfter(pts, start);
    if (i < 0 || !pts[i][1]) return [];
    const last = pts[pts.length - 1];
    return [{ name: meta.short || meta.title, pct: (last[1] / pts[i][1] - 1) * 100, from: pts[i][0], to: last[0] }];
  });
  // LRM marks keep "+6.4%" in visual LTR order inside the RTL canvas
  const fmt = (v: number) => `\u200E${v > 0 ? '+' : ''}${formatNumber(v, 1)}%\u200E`;

  return {
    option: {
      textStyle: { fontFamily: FONT, color: c.text },
      animation: false,
      grid: { top: 8, bottom: 8, left: 8, right: 8, containLabel: true },
      tooltip: {
        ...tooltipBase(c),
        trigger: 'item',
        formatter: (p: ReturnTooltipParam) => {
          const r = rows[p.dataIndex];
          if (!r) return '';
          return tooltipBox(
            r.name,
            tooltipRow(r.pct >= 0 ? pos : neg, 'שינוי', fmt(r.pct), `${formatDateMs(r.from, 'full')} – ${formatDateMs(r.to, 'full')}`),
          );
        },
      },
      xAxis: {
        type: 'value',
        boundaryGap: ['18%', '18%'],
        axisLabel: valueAxisLabel(c, '%'),
        splitLine: { lineStyle: { color: c.grid } },
        axisLine: { show: false },
      },
      yAxis: {
        type: 'category',
        inverse: true,
        position: 'right',
        data: rows.map((r) => r.name),
        axisTick: { show: false },
        axisLine: { lineStyle: { color: c.axis } },
        axisLabel: { color: c.text, fontFamily: FONT },
      },
      series: [
        {
          type: 'bar',
          barMaxWidth: 22,
          data: rows.map((r) => ({
            value: Number(r.pct.toFixed(4)),
            itemStyle: { color: r.pct >= 0 ? pos : neg, borderRadius: 3 },
            label: {
              show: true,
              position: r.pct >= 0 ? 'right' : 'left',
              color: c.text,
              fontFamily: FONT,
              formatter: () => fmt(r.pct),
            },
          })),
        },
      ],
    },
    count: rows.length,
    lastDate: rows.length ? Math.max(...rows.map((r) => r.to)) : null,
  };
}

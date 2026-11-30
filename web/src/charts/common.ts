import type { ChartDef, Point, SeriesMeta } from '../types';
import { PALETTE, type ChartColors } from '../echarts';
import { formatNumber } from '../format';

export const FONT = '"Segoe UI", "Assistant", "Rubik", Arial, sans-serif';
export const YEAR_MS = 365.25 * 24 * 3600 * 1000;

const LEGEND_FONT = 12;
const LEGEND_ICON_W = 14;
const LEGEND_GAP = 10;
const LEGEND_PAD = 5;
const LEGEND_SIDE = 8;
// text height + vertical gap between wrapped legend rows
const LEGEND_LINE_H = LEGEND_FONT + 4 + LEGEND_GAP;

let measureCtx: CanvasRenderingContext2D | null = null;
function textWidth(s: string): number {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  if (!measureCtx) return s.length * LEGEND_FONT * 0.6;
  measureCtx.font = `${LEGEND_FONT}px ${FONT}`;
  return measureCtx.measureText(s).width;
}

/** Mirrors ECharts' horizontal box layout to predict how many rows a wrapping legend needs. */
function legendLineCount(names: string[], chartWidth: number): number {
  const avail = chartWidth - 2 * (LEGEND_SIDE + LEGEND_PAD);
  if (avail <= 0) return 1;
  let lines = 1;
  let x = 0;
  for (const n of names) {
    const w = LEGEND_ICON_W + 5 + textWidth(n);
    if (x > 0 && x + w > avail) {
      lines++;
      x = 0;
    }
    x += w + LEGEND_GAP;
  }
  return lines;
}

/** Grid top offset that leaves room for a (possibly wrapped) legend. */
export function gridTop(names: string[], width: number, show: boolean): number {
  return show ? legendLineCount(names, width) * LEGEND_LINE_H + 12 : 16;
}

export function legendOption(names: string[], show: boolean, c: ChartColors) {
  return {
    show,
    type: 'plain',
    top: 0,
    left: LEGEND_SIDE,
    right: LEGEND_SIDE,
    padding: LEGEND_PAD,
    icon: 'roundRect',
    itemWidth: LEGEND_ICON_W,
    itemHeight: 4,
    itemGap: LEGEND_GAP,
    textStyle: { color: c.text, fontFamily: FONT, fontSize: LEGEND_FONT },
    data: names,
  };
}

export function tooltipBase(c: ChartColors) {
  return {
    confine: true,
    backgroundColor: c.tooltipBg,
    borderColor: c.tooltipBorder,
    textStyle: { color: c.text, fontFamily: FONT },
  };
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

export function tooltipRow(color: string, name: string, value: string, note?: string): string {
  return `<div style="display:flex;gap:12px;justify-content:space-between;align-items:center">
    <span><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${color};margin-inline-end:6px"></span>${escapeHtml(name)}</span>
    <b dir="ltr">${escapeHtml(value)}</b></div>${note ? `<div style="font-size:11px;text-align:end;opacity:.6">(${escapeHtml(note)})</div>` : ''}`;
}

export function tooltipBox(head: string, rows: string): string {
  return `<div dir="rtl" style="min-width:160px"><div style="margin-bottom:4px;opacity:.75">${escapeHtml(head)}</div>${rows}</div>`;
}

export function seriesColor(meta: SeriesMeta | undefined, index: number): string {
  return meta?.color || PALETTE[index % PALETTE.length];
}

/** Per-series colour/line-style overrides from the catalog. */
export function seriesStyle(meta: SeriesMeta, index: number) {
  const color = seriesColor(meta, index);
  return {
    color,
    itemStyle: { color },
    lineStyle: { width: 2, color, type: meta.line_style ?? 'solid' },
  };
}

export function chartSeriesIds(chart: ChartDef): string[] {
  const ids = [...(chart.series ?? []), ...(chart.curves ?? []).flatMap((c) => c.series)];
  return [...new Set(ids)];
}

export function sourceText(meta: SeriesMeta): string {
  if (meta.primary_source && meta.primary_source !== meta.source_label) {
    return `${meta.primary_source} (דרך ${meta.source_label})`;
  }
  return meta.source_label;
}

export function subtractYears(ms: number, years: number): number {
  const d = new Date(ms);
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return d.getTime();
}

/** Index of the last point with t <= target, or -1. */
export function lastIndexAtOrBefore(pts: Point[], target: number): number {
  let lo = 0;
  let hi = pts.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (pts[mid][0] <= target) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

/** Index of the first point with t >= target, or -1. */
export function firstIndexAtOrAfter(pts: Point[], target: number): number {
  const i = lastIndexAtOrBefore(pts, target - 1) + 1;
  return i < pts.length ? i : -1;
}

export function valueAxisLabel(c: ChartColors, suffix = '') {
  return {
    color: c.muted,
    formatter: (v: number) => formatNumber(v, Math.abs(v) >= 100 || Number.isInteger(v) ? 0 : 1) + suffix,
  };
}

export interface BuildContext {
  series: SeriesMeta[];
  data: Record<string, Point[]>;
  dark: boolean;
  mobile: boolean;
  width: number;
}

import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import ReactEChartsCore from 'echarts-for-react/lib/core';
import type { ChartDef, Point, SeriesMeta } from '../types';
import { useSeries } from '../data';
import { echarts, chartColors, PALETTE } from '../echarts';
import { decimalsOf, formatDateMs, formatNumber, formatObsDate, withUnit } from '../format';

const RANGES = [
  { id: '1Y', years: 1 },
  { id: '3Y', years: 3 },
  { id: '5Y', years: 5 },
  { id: '10Y', years: 10 },
  { id: 'Max', years: Infinity },
] as const;
type RangeId = (typeof RANGES)[number]['id'];

const YEAR_MS = 365.25 * 24 * 3600 * 1000;
const FONT = '"Segoe UI", "Assistant", "Rubik", Arial, sans-serif';

interface Props {
  chart: ChartDef;
  metas: Record<string, SeriesMeta>;
  dark: boolean;
  mobile: boolean;
}

interface TooltipParam {
  seriesIndex: number;
  seriesName: string;
  color: string;
  value: Point;
  axisValue: number;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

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

function useElementWidth<T extends HTMLElement>(): [RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

export default function ChartCard({ chart, metas, dark, mobile }: Props) {
  const [range, setRange] = useState<RangeId>('5Y');
  const { data, errors, loading } = useSeries(chart.series);
  const [bodyRef, bodyWidth] = useElementWidth<HTMLDivElement>();
  const width = bodyWidth || 600;

  const series = useMemo(
    () => chart.series.map((id) => metas[id]).filter((m): m is SeriesMeta => Boolean(m)),
    [chart.series, metas],
  );

  const warnings = series.filter((m) => m.status !== 'ok' || m.outdated);
  const sources = [...new Set(series.map((m) => m.source_label).filter(Boolean))];
  const lastDate = series
    .map((m) => m.last_date)
    .filter((d): d is string => Boolean(d))
    .sort()
    .pop();
  const lastFreq = series.find((m) => m.last_date === lastDate)?.freq;

  const option = useMemo(() => {
    const c = chartColors(dark);
    const units = [...new Set(series.map((m) => m.unit))];
    const loaded = series.filter((m) => data[m.id]?.length);
    let end = -Infinity;
    for (const m of loaded) end = Math.max(end, data[m.id][data[m.id].length - 1][0]);
    const years = RANGES.find((r) => r.id === range)!.years;
    const start = Number.isFinite(years) ? end - years * YEAR_MS : -Infinity;

    let minX = Infinity;
    const visible = loaded.map((m) => {
      const pts = data[m.id];
      let i = 0;
      if (Number.isFinite(start)) {
        // keep one point before the window so step-like series start at the left edge
        while (i < pts.length && pts[i][0] < start) i++;
        i = Math.max(0, i - 1);
      }
      const slice = i > 0 ? pts.slice(i) : pts;
      if (slice.length) minX = Math.min(minX, slice[0][0]);
      return { meta: m, pts: slice };
    });
    const spanYears = (end - Math.max(minX, start)) / YEAR_MS;
    const labelStyle: 'year' | 'short' = spanYears > 3 ? 'year' : 'short';

    const axisIndex = (unit: string) => (units.indexOf(unit) > 0 ? 1 : 0);
    const isBar = chart.type === 'bar';
    const showLegend = visible.length > 1;

    return {
      color: PALETTE,
      textStyle: { fontFamily: FONT, color: c.text },
      animation: false,
      grid: {
        top: showLegend ? legendLineCount(visible.map((v) => v.meta.title), width) * LEGEND_LINE_H + 12 : 16,
        bottom: mobile ? 16 : 48,
        left: 8,
        right: 8,
        containLabel: true,
      },
      legend: {
        show: showLegend,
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
        data: visible.map((v) => v.meta.title),
      },
      tooltip: {
        trigger: 'axis',
        confine: true,
        backgroundColor: c.tooltipBg,
        borderColor: c.tooltipBorder,
        textStyle: { color: c.text, fontFamily: FONT },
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
              const dateNote = date && date !== head ? ` <span style="opacity:.6">(${date})</span>` : '';
              return `<div style="display:flex;gap:12px;justify-content:space-between;align-items:center">
                <span><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${p.color};margin-inline-end:6px"></span>${escapeHtml(p.seriesName)}</span>
                <b dir="ltr">${escapeHtml(val)}</b></div>${dateNote ? `<div style="font-size:11px;text-align:end">${dateNote}</div>` : ''}`;
            })
            .join('');
          return `<div dir="rtl" style="min-width:160px"><div style="margin-bottom:4px;opacity:.75">${head}</div>${rows}</div>`;
        },
      },
      xAxis: {
        type: 'time',
        min: Number.isFinite(start) ? Math.max(start, minX) : 'dataMin',
        max: 'dataMax',
        axisLine: { lineStyle: { color: c.axis } },
        axisLabel: {
          color: c.muted,
          hideOverlap: true,
          formatter: (v: number) => formatDateMs(v, labelStyle),
        },
        splitLine: { show: false },
      },
      yAxis: units.slice(0, 2).map((u, i) => ({
        type: 'value',
        position: i === 0 ? 'right' : 'left',
        scale: !isBar,
        name: units.length > 1 ? u : undefined,
        nameTextStyle: { color: c.muted },
        axisLabel: {
          color: c.muted,
          formatter: (v: number) => formatNumber(v, Math.abs(v) >= 100 || Number.isInteger(v) ? 0 : 1),
        },
        splitLine: { show: i === 0, lineStyle: { color: c.grid } },
      })),
      dataZoom: [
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
      ],
      series: visible.map((v) => ({
        name: v.meta.title,
        type: isBar ? 'bar' : 'line',
        yAxisIndex: axisIndex(v.meta.unit),
        data: v.pts,
        showSymbol: v.pts.length < 40,
        symbolSize: 5,
        sampling: 'lttb',
        large: isBar && v.pts.length > 2000,
        lineStyle: { width: 2 },
        areaStyle: chart.type === 'area' ? { opacity: 0.18 } : undefined,
        connectNulls: true,
        emphasis: { focus: 'series' },
      })),
    };
  }, [series, data, range, chart.type, dark, mobile, width]);

  const failed = Object.keys(errors);
  const hasData = series.some((m) => data[m.id]?.length);

  return (
    <article className="card chart-card">
      <header className="chart-head">
        <h3>
          {chart.title}
          {warnings.length > 0 && (
            <span
              className="badge warn"
              title={warnings
                .map((m) => `${m.title}: ${m.status !== 'ok' ? m.status : 'לא עדכני'}${m.error ? ` – ${m.error}` : ''}`)
                .join('\n')}
            >
              ⚠ {warnings.some((m) => m.status === 'error') ? 'שגיאה' : 'לא עדכני'}
            </span>
          )}
        </h3>
        <div className="range-buttons" role="group" aria-label="טווח זמן" dir="ltr">
          {RANGES.map((r) => (
            <button
              key={r.id}
              type="button"
              className={r.id === range ? 'active' : ''}
              onClick={() => setRange(r.id)}
            >
              {r.id}
            </button>
          ))}
        </div>
      </header>
      <div className="chart-body" ref={bodyRef}>
        {loading ? (
          <div className="skeleton chart-skeleton" />
        ) : hasData ? (
          <ReactEChartsCore
            echarts={echarts}
            option={option}
            notMerge
            lazyUpdate
            style={{ height: mobile ? 260 : 320, width: '100%' }}
          />
        ) : (
          <div className="chart-empty">אין נתונים זמינים</div>
        )}
      </div>
      <footer className="chart-foot">
        <span>מקור: {sources.join(', ') || '—'}</span>
        <span>תצפית אחרונה: {formatObsDate(lastDate, lastFreq)}</span>
        {failed.length > 0 && !loading && (
          <span className="err">לא נטענו: {failed.map((id) => metas[id]?.title ?? id).join(', ')}</span>
        )}
      </footer>
    </article>
  );
}

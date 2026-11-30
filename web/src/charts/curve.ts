import { chartColors, PALETTE } from '../echarts';
import { formatDateMs, formatNumber, parseDate } from '../format';
import type { CurveDef, Point, SeriesMeta } from '../types';
import {
  FONT,
  gridTop,
  lastIndexAtOrBefore,
  legendOption,
  subtractYears,
  tooltipBase,
  tooltipBox,
  tooltipRow,
  valueAxisLabel,
} from './common';

export function tenorLabel(t: number): string {
  if (t < 1) return `${Math.round(t * 12)}M`;
  return `${Number(t.toFixed(2))}Y`;
}

interface CurvePoint {
  value: number | null;
  obsDate?: number;
}

interface CurveTooltipParam {
  seriesName: string;
  color: string;
  dataIndex: number;
  data: CurvePoint | null;
}

export interface CurveBuildInput {
  curves: CurveDef[];
  metas: Record<string, SeriesMeta>;
  data: Record<string, Point[]>;
  compareYears?: number;
  dark: boolean;
  width: number;
}

function lastPoint(meta: SeriesMeta | undefined, pts: Point[] | undefined): Point | null {
  if (pts?.length) return pts[pts.length - 1];
  if (meta?.last_date && meta.last_value !== null && meta.last_value !== undefined) {
    return [parseDate(meta.last_date), meta.last_value];
  }
  return null;
}

/** Yield-curve snapshot: one line per curve through the latest value at each tenor. */
export function buildCurveOption({ curves, metas, data, compareYears, dark, width }: CurveBuildInput) {
  const c = chartColors(dark);
  const tenors = [...new Set(curves.flatMap((cv) => cv.tenors))].sort((a, b) => a - b);
  const labels = tenors.map(tenorLabel);
  const lines: { name: string; color: string; dashed: boolean; points: CurvePoint[] }[] = [];

  curves.forEach((cv, ci) => {
    const color = PALETTE[ci % PALETTE.length];
    const current = new Map<number, CurvePoint>();
    let latest = -Infinity;
    let latestFreq = 'D';
    cv.series.forEach((sid, i) => {
      const tenor = cv.tenors[i];
      if (tenor === undefined) return;
      const p = lastPoint(metas[sid], data[sid]);
      if (!p) return;
      current.set(tenor, { value: p[1], obsDate: p[0] });
      if (p[0] > latest) {
        latest = p[0];
        latestFreq = metas[sid]?.freq ?? 'D';
      }
    });
    if (!current.size) return;
    const dateLabel = formatDateMs(latest, latestFreq === 'D' ? 'short' : 'month');
    lines.push({
      name: `${cv.label} ${dateLabel}`,
      color,
      dashed: false,
      points: tenors.map((t) => current.get(t) ?? { value: null }),
    });

    if (compareYears && compareYears > 0) {
      const target = subtractYears(latest, compareYears);
      const past = new Map<number, CurvePoint>();
      cv.series.forEach((sid, i) => {
        const tenor = cv.tenors[i];
        const pts = data[sid];
        if (tenor === undefined || !pts?.length) return;
        const idx = lastIndexAtOrBefore(pts, target);
        if (idx >= 0) past.set(tenor, { value: pts[idx][1], obsDate: pts[idx][0] });
      });
      if (past.size) {
        lines.push({
          name: `${cv.label} ${compareYears === 1 ? 'לפני שנה' : `לפני ${compareYears} שנים`}`,
          color,
          dashed: true,
          points: tenors.map((t) => past.get(t) ?? { value: null }),
        });
      }
    }
  });

  const names = lines.map((l) => l.name);
  const showLegend = lines.length > 0;
  return {
    textStyle: { fontFamily: FONT, color: c.text },
    animation: false,
    grid: { top: gridTop(names, width, showLegend), bottom: 16, left: 8, right: 8, containLabel: true },
    legend: legendOption(names, showLegend, c),
    tooltip: {
      ...tooltipBase(c),
      trigger: 'axis',
      formatter: (raw: CurveTooltipParam | CurveTooltipParam[]) => {
        const params = (Array.isArray(raw) ? raw : [raw]).filter((p) => p.data?.value != null);
        if (!params.length) return '';
        const rows = params
          .map((p) =>
            tooltipRow(
              p.color,
              p.seriesName,
              `${formatNumber(p.data!.value, 2)}%`,
              p.data!.obsDate !== undefined ? formatDateMs(p.data!.obsDate, 'full') : undefined,
            ),
          )
          .join('');
        return tooltipBox(`תקופה: ${labels[params[0].dataIndex]}`, rows);
      },
    },
    xAxis: {
      type: 'category',
      data: labels,
      boundaryGap: false,
      axisLine: { lineStyle: { color: c.axis } },
      axisLabel: { color: c.muted },
      splitLine: { show: true, lineStyle: { color: c.grid } },
    },
    yAxis: {
      type: 'value',
      position: 'right',
      scale: true,
      axisLabel: valueAxisLabel(c, '%'),
      splitLine: { lineStyle: { color: c.grid } },
    },
    series: lines.map((l) => ({
      name: l.name,
      type: 'line',
      data: l.points,
      connectNulls: true,
      showSymbol: true,
      symbolSize: l.dashed ? 4 : 6,
      color: l.color,
      itemStyle: { color: l.color, opacity: l.dashed ? 0.7 : 1 },
      lineStyle: { width: 2, color: l.color, type: l.dashed ? 'dashed' : 'solid', opacity: l.dashed ? 0.7 : 1 },
      emphasis: { focus: 'series' },
    })),
  };
}

import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import ReactEChartsCore from 'echarts-for-react/lib/core';
import type { ChartDef, SeriesMeta } from '../types';
import { useSeries } from '../data';
import { echarts } from '../echarts';
import { formatDateMs, formatObsDate } from '../format';
import { chartSeriesIds, sourceText, type BuildContext } from '../charts/common';
import { buildTimeSeriesOption, RANGES, type RangeId } from '../charts/timeSeries';
import { buildCurveOption } from '../charts/curve';
import {
  buildPeriodReturnOption,
  buildRebasedOption,
  dataBounds,
  resolveStart,
  type StartSpec,
} from '../charts/rebased';
import StartPicker from './StartPicker';

interface Props {
  chart: ChartDef;
  metas: Record<string, SeriesMeta>;
  dark: boolean;
  mobile: boolean;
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
  const ids = useMemo(() => chartSeriesIds(chart), [chart]);
  const [range, setRange] = useState<RangeId>('5Y');
  const [startSpec, setStartSpec] = useState<StartSpec>(() => ({
    kind: 'preset',
    id: chart.type === 'period_return' ? 'ytd' : '1Y',
  }));
  const { data, errors, loading } = useSeries(ids);
  const [bodyRef, bodyWidth] = useElementWidth<HTMLDivElement>();
  const width = bodyWidth || 600;

  const series = useMemo(() => ids.map((id) => metas[id]).filter((m): m is SeriesMeta => Boolean(m)), [ids, metas]);

  const warnings = series.filter((m) => m.status !== 'ok' || m.outdated);
  const sources = [...new Set(series.map(sourceText).filter(Boolean))];
  const lastDate = series
    .map((m) => m.last_date)
    .filter((d): d is string => Boolean(d))
    .sort()
    .pop();
  const lastFreq = series.find((m) => m.last_date === lastDate)?.freq;

  const usesStart = chart.type === 'rebased' || chart.type === 'period_return';
  const bounds = useMemo(() => dataBounds({ series, data }), [series, data]);
  const start = bounds ? resolveStart(startSpec, bounds.end) : NaN;

  const built = useMemo((): { option: object; height?: number; caption?: string } => {
    const ctx: BuildContext = { series, data, dark, mobile, width };
    switch (chart.type) {
      case 'curve':
        return {
          option: buildCurveOption({
            curves: chart.curves ?? [],
            metas,
            data,
            compareYears: chart.compare_years_ago,
            dark,
            width,
          }),
        };
      case 'rebased':
        return { option: buildRebasedOption(ctx, start) };
      case 'period_return': {
        const r = buildPeriodReturnOption(ctx, start);
        return {
          option: r.option,
          height: Math.max(160, r.count * 34 + 40),
          caption: r.lastDate !== null ? `מ-${formatDateMs(start, 'full')} עד ${formatDateMs(r.lastDate, 'full')}` : undefined,
        };
      }
      default:
        return { option: buildTimeSeriesOption(ctx, chart.type, range, chart.right_axis) };
    }
  }, [chart, series, metas, data, dark, mobile, width, range, start]);

  const failed = Object.keys(errors);
  const hasData = series.some((m) => data[m.id]?.length);

  return (
    <article className="card chart-card">
      <header className="chart-head">
        <div className="chart-titles">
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
          {chart.subtitle && <p className="chart-subtitle">{chart.subtitle}</p>}
        </div>
        {usesStart ? (
          bounds && (
            <StartPicker spec={startSpec} start={start} min={bounds.first} max={bounds.end} onChange={setStartSpec} />
          )
        ) : chart.type !== 'curve' ? (
          <div className="range-buttons" role="group" aria-label="טווח זמן" dir="ltr">
            {RANGES.map((r) => (
              <button key={r.id} type="button" className={r.id === range ? 'active' : ''} onClick={() => setRange(r.id)}>
                {r.id}
              </button>
            ))}
          </div>
        ) : null}
      </header>
      <div className="chart-body" ref={bodyRef}>
        {loading ? (
          <div className="skeleton chart-skeleton" />
        ) : hasData ? (
          <>
            <ReactEChartsCore
              echarts={echarts}
              option={built.option}
              notMerge
              lazyUpdate
              style={{ height: built.height ?? (mobile ? 260 : 320), width: '100%' }}
            />
            {built.caption && <div className="chart-caption">{built.caption}</div>}
          </>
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

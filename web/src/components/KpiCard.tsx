import { useMemo } from 'react';
import type { Point, SeriesMeta } from '../types';
import { formatChange, formatObsDate, formatValue } from '../format';

interface Props {
  meta: SeriesMeta;
  points?: Point[];
  loading: boolean;
  categoryTitle?: string;
  onClick: () => void;
}

const YEAR_MS = 365.25 * 24 * 3600 * 1000;
const W = 120;
const H = 36;

function Sparkline({ points }: { points: Point[] }) {
  const path = useMemo(() => {
    if (points.length < 2) return null;
    const end = points[points.length - 1][0];
    let recent = points.filter((p) => p[0] >= end - YEAR_MS);
    if (recent.length < 2) recent = points.slice(-12);
    const step = Math.max(1, Math.floor(recent.length / 120));
    const pts = recent.filter((_, i) => i % step === 0 || i === recent.length - 1);
    const x0 = pts[0][0];
    const x1 = pts[pts.length - 1][0];
    let ymin = Infinity;
    let ymax = -Infinity;
    for (const p of pts) {
      if (p[1] < ymin) ymin = p[1];
      if (p[1] > ymax) ymax = p[1];
    }
    const dx = x1 - x0 || 1;
    const dy = ymax - ymin || 1;
    const coords = pts.map((p) => {
      const x = ((p[0] - x0) / dx) * (W - 4) + 2;
      const y = H - 2 - ((p[1] - ymin) / dy) * (H - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    return {
      line: `M${coords.join('L')}`,
      area: `M2,${H}L${coords.join('L')}L${W - 2},${H}Z`,
      up: pts[pts.length - 1][1] >= pts[0][1],
    };
  }, [points]);

  if (!path) return <div className="spark spark-empty" />;
  return (
    <svg className={`spark ${path.up ? 'up' : 'down'}`} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      <path d={path.area} className="spark-area" />
      <path d={path.line} className="spark-line" />
    </svg>
  );
}

export default function KpiCard({ meta, points, loading, categoryTitle, onClick }: Props) {
  const change = formatChange(meta);
  const warn = meta.status !== 'ok' || meta.outdated;
  return (
    <button type="button" className="kpi-card" onClick={onClick} title={categoryTitle ? `מעבר ל${categoryTitle}` : undefined}>
      <div className="kpi-head">
        <span className="kpi-title">{meta.short || meta.title}</span>
        {warn && (
          <span className="badge warn" title={meta.error || (meta.outdated ? 'הנתון אינו עדכני' : meta.status)}>
            !
          </span>
        )}
      </div>
      <div className="kpi-value">{formatValue(meta.last_value, meta)}</div>
      <div className="kpi-meta">
        {change && (
          <span className={`kpi-change ${change.sign > 0 ? 'pos' : change.sign < 0 ? 'neg' : 'flat'}`} dir="ltr">
            {change.text}
          </span>
        )}
        <span className="kpi-date">{formatObsDate(meta.last_date, meta.freq)}</span>
      </div>
      {loading ? <div className="spark skeleton" /> : <Sparkline points={points ?? []} />}
    </button>
  );
}

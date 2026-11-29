import type { SeriesMeta } from './types';

const nfCache = new Map<number, Intl.NumberFormat>();

export function formatNumber(v: number | null | undefined, decimals = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  let nf = nfCache.get(decimals);
  if (!nf) {
    nf = new Intl.NumberFormat('he-IL', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
    nfCache.set(decimals, nf);
  }
  return nf.format(v);
}

export function decimalsOf(meta: SeriesMeta | undefined): number {
  return meta?.decimals ?? 2;
}

/** Value with its unit, e.g. "3.25%", "3.293 ₪", "3,878.69 נק'". */
export function formatValue(v: number | null | undefined, meta: SeriesMeta | undefined): string {
  const n = formatNumber(v, decimalsOf(meta));
  if (n === '—' || !meta) return n;
  return withUnit(n, meta.unit);
}

export function withUnit(n: string, unit: string): string {
  if (unit === '%') return `${n}%`;
  if (unit === 'מדד') return n;
  return `${n} ${unit}`;
}

export interface Change {
  text: string;
  sign: -1 | 0 | 1;
}

/** Change vs previous value: percentage points for "%", basis points for "נ.ב.", otherwise % change. */
export function formatChange(meta: SeriesMeta): Change | null {
  const { last_value: last, prev_value: prev } = meta;
  if (last === null || last === undefined || prev === null || prev === undefined) return null;
  let delta: number;
  let suffix: string;
  let decimals: number;
  if (meta.unit === '%') {
    delta = last - prev;
    suffix = ' נ"א';
    decimals = Math.max(2, decimalsOf(meta));
  } else if (meta.unit === 'נ.ב.') {
    delta = last - prev;
    suffix = ' נ.ב.';
    decimals = decimalsOf(meta);
  } else {
    if (prev === 0) return null;
    delta = ((last - prev) / Math.abs(prev)) * 100;
    suffix = '%';
    decimals = 2;
  }
  const rounded = Number(delta.toFixed(decimals));
  const sign: -1 | 0 | 1 = rounded > 0 ? 1 : rounded < 0 ? -1 : 0;
  const body = formatNumber(Math.abs(rounded), decimals);
  return { text: `${sign > 0 ? '+' : sign < 0 ? '−' : ''}${body}${suffix}`, sign };
}

/** "YYYY-MM-DD" -> UTC ms. */
export function parseDate(s: string): number {
  const y = Number(s.slice(0, 4));
  const m = Number(s.slice(5, 7)) || 1;
  const d = Number(s.slice(8, 10)) || 1;
  return Date.UTC(y, m - 1, d);
}

const pad = (n: number) => String(n).padStart(2, '0');

export function formatDateMs(ms: number, style: 'full' | 'short' | 'month' | 'year' = 'full'): string {
  const dt = new Date(ms);
  const d = pad(dt.getUTCDate());
  const m = pad(dt.getUTCMonth() + 1);
  const y = dt.getUTCFullYear();
  switch (style) {
    case 'year':
      return String(y);
    case 'month':
      return `${m}/${y}`;
    case 'short':
      return `${d}/${m}/${String(y).slice(2)}`;
    default:
      return `${d}/${m}/${y}`;
  }
}

/** Display a series observation date according to its frequency. */
export function formatObsDate(s: string | null | undefined, freq?: string): string {
  if (!s) return '—';
  const ms = parseDate(s);
  if (freq === 'A') return formatDateMs(ms, 'year');
  if (freq === 'M') return formatDateMs(ms, 'month');
  if (freq === 'Q') {
    const dt = new Date(ms);
    return `Q${Math.floor(dt.getUTCMonth() / 3) + 1}/${dt.getUTCFullYear()}`;
  }
  return formatDateMs(ms, 'full');
}

const jerusalemFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jerusalem',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** ISO timestamp -> "dd/mm/yyyy HH:mm" in Asia/Jerusalem. */
export function formatDateTimeIL(iso: string | null | undefined): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  const parts = Object.fromEntries(jerusalemFmt.formatToParts(dt).map((p) => [p.type, p.value]));
  const hour = parts.hour === '24' ? '00' : parts.hour;
  return `${parts.day}/${parts.month}/${parts.year} ${hour}:${parts.minute}`;
}

export const FREQ_LABEL: Record<string, string> = {
  D: 'יומי',
  M: 'חודשי',
  Q: 'רבעוני',
  A: 'שנתי',
};

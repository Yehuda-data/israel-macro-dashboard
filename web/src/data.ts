import { useEffect, useState } from 'react';
import type { CalendarData, CalendarEvent, Catalog, Point, SeriesFile } from './types';
import { parseDate } from './format';

let catalogPromise: Promise<Catalog> | null = null;
const seriesCache = new Map<string, Promise<Point[]>>();

export function loadCatalog(): Promise<Catalog> {
  if (!catalogPromise) {
    catalogPromise = fetch('./data/catalog.json', { cache: 'no-cache' }).then((r) => {
      if (!r.ok) throw new Error(`catalog.json: HTTP ${r.status}`);
      return r.json() as Promise<Catalog>;
    });
    catalogPromise.catch(() => {
      catalogPromise = null;
    });
  }
  return catalogPromise;
}

export function loadSeries(id: string): Promise<Point[]> {
  let p = seriesCache.get(id);
  if (!p) {
    // Version series files by catalog generation time so browsers never mix fresh catalog with stale data.
    p = loadCatalog()
      .then((c) => fetch(`./data/series/${encodeURIComponent(id)}.json?v=${encodeURIComponent(c.generated_at)}`))
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<SeriesFile>;
      })
      .then((f) =>
        f.observations
          .filter((o) => o[1] !== null && Number.isFinite(o[1]))
          .map((o): Point => [parseDate(o[0]), o[1]]),
      );
    seriesCache.set(id, p);
    p.catch(() => seriesCache.delete(id));
  }
  return p;
}

export interface SeriesState {
  data: Record<string, Point[]>;
  errors: Record<string, string>;
  loading: boolean;
}

/** Loads (and caches) the given series; only called by mounted components, so loading is lazy per tab. */
export function useSeries(ids: string[]): SeriesState {
  const key = ids.join('|');
  const [state, setState] = useState<SeriesState>({ data: {}, errors: {}, loading: true });

  useEffect(() => {
    let cancelled = false;
    const list = key ? key.split('|') : [];
    setState((s) => ({ ...s, loading: true }));
    Promise.allSettled(list.map(loadSeries)).then((results) => {
      if (cancelled) return;
      const data: Record<string, Point[]> = {};
      const errors: Record<string, string> = {};
      results.forEach((r, i) => {
        if (r.status === 'fulfilled') data[list[i]] = r.value;
        else errors[list[i]] = String(r.reason instanceof Error ? r.reason.message : r.reason);
      });
      setState({ data, errors, loading: false });
    });
    return () => {
      cancelled = true;
    };
  }, [key]);

  return state;
}

const COUNTRIES = new Set(['IL', 'US', 'EA']);
const CATEGORIES = new Set(['rate_decision', 'inflation', 'employment', 'gdp', 'pce', 'other']);

function validEvent(e: unknown): e is CalendarEvent {
  if (!e || typeof e !== 'object') return false;
  const o = e as Record<string, unknown>;
  return (
    typeof o.date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(o.date) &&
    (o.time === undefined || o.time === null || (typeof o.time === 'string' && /^\d{1,2}:\d{2}$/.test(o.time))) &&
    typeof o.country === 'string' &&
    COUNTRIES.has(o.country) &&
    typeof o.title === 'string'
  );
}

let calendarPromise: Promise<CalendarData | null> | null = null;

/** Loads calendar.json; resolves to null when the file is missing or malformed. */
export function loadCalendar(): Promise<CalendarData | null> {
  if (!calendarPromise) {
    calendarPromise = loadCatalog()
      .then((c) => c.generated_at)
      .catch(() => String(Date.now()))
      .then((v) => fetch(`./data/calendar.json?v=${encodeURIComponent(v)}`))
      .then((r) => (r.ok ? r.json() : null))
      .then((raw: unknown): CalendarData | null => {
        if (!raw || typeof raw !== 'object' || !Array.isArray((raw as CalendarData).events)) return null;
        const d = raw as CalendarData;
        const events = d.events.filter(validEvent).map((e) => ({
          ...e,
          time: e.time ? e.time.padStart(5, '0') : undefined,
          category: CATEGORIES.has(e.category) ? e.category : 'other',
          source: typeof e.source === 'string' ? e.source : '',
        }));
        events.sort(
          (a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? '') || a.country.localeCompare(b.country),
        );
        return {
          generated_at: typeof d.generated_at === 'string' ? d.generated_at : '',
          events,
          sources: Array.isArray(d.sources) ? d.sources.filter((s) => s && typeof s.name === 'string') : [],
        };
      })
      .catch(() => null);
  }
  return calendarPromise;
}

export function useCalendar(): { data: CalendarData | null; loading: boolean } {
  const [state, setState] = useState<{ data: CalendarData | null; loading: boolean }>({ data: null, loading: true });
  useEffect(() => {
    let cancelled = false;
    loadCalendar().then((data) => {
      if (!cancelled) setState({ data, loading: false });
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return state;
}

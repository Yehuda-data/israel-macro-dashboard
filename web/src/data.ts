import { useEffect, useState } from 'react';
import type { Catalog, Point, SeriesFile } from './types';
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

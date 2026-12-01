import { useEffect, useMemo, useState } from 'react';
import type { CalendarCategory, CalendarCountry, CalendarEvent } from '../types';
import { useCalendar } from '../data';
import { formatDateTimeIL } from '../format';
import { CATEGORY_LABEL, COUNTRY_INFO, addDays, addMonths, dayLabel, relativeDay, todayIL } from '../calendar';

type CountryFilter = 'all' | CalendarCountry;
type RangeFilter = '60d' | '6m';

const SOURCE_LABELS: Record<string, string> = { CBS: 'הלמ"ס', BOI: 'בנק ישראל' };

interface Filters {
  country: CountryFilter;
  categories: CalendarCategory[];
  showPast: boolean;
  range: RangeFilter;
}

const STORAGE_KEY = 'calendarFilters';
const DEFAULT_FILTERS: Filters = { country: 'all', categories: [], showPast: false, range: '60d' };
const COUNTRIES = Object.keys(COUNTRY_INFO) as CalendarCountry[];
const CATEGORIES = Object.keys(CATEGORY_LABEL) as CalendarCategory[];

function loadFilters(): Filters {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<Filters> | null;
    if (!raw || typeof raw !== 'object') return DEFAULT_FILTERS;
    return {
      country: raw.country && (raw.country === 'all' || COUNTRIES.includes(raw.country)) ? raw.country : 'all',
      categories: Array.isArray(raw.categories) ? raw.categories.filter((c) => CATEGORIES.includes(c)) : [],
      showPast: raw.showPast === true,
      range: raw.range === '6m' ? '6m' : '60d',
    };
  } catch {
    return DEFAULT_FILTERS;
  }
}

export function CountryBadge({ country, compact }: { country: CalendarCountry; compact?: boolean }) {
  const c = COUNTRY_INFO[country];
  return (
    <span className="cal-country" title={c.label}>
      <span className="cal-flag" aria-hidden="true">
        {c.flag}
      </span>
      {!compact && <span>{c.label}</span>}
      {compact && <span className="sr-only">{c.label}</span>}
    </span>
  );
}

export function EventTitle({ e }: { e: CalendarEvent }) {
  return (
    <>
      {e.url ? (
        <a href={e.url} target="_blank" rel="noopener noreferrer">
          {e.title}
        </a>
      ) : (
        e.title
      )}
      {e.tentative && <span className="cal-tentative"> (משוער)</span>}
    </>
  );
}

function EventRow({ e, past }: { e: CalendarEvent; past: boolean }) {
  const cls = [
    'cal-row',
    `cat-${e.category}`,
    e.importance === 3 ? 'imp-3' : '',
    e.category === 'rate_decision' ? 'is-rate' : '',
    past ? 'past' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <li className={cls}>
      <span className="cal-time" dir="ltr">
        {e.time ?? ''}
      </span>
      <CountryBadge country={e.country} />
      <span className={`cal-cat cat-${e.category}`}>{CATEGORY_LABEL[e.category]}</span>
      <span className="cal-title">
        <EventTitle e={e} />
      </span>
      {e.source && <span className="cal-source">{SOURCE_LABELS[e.source] ?? e.source}</span>}
    </li>
  );
}

const SOURCE_STATUS: Record<string, { cls: string; label: string }> = {
  ok: { cls: 'ok', label: 'תקין' },
  error: { cls: 'error', label: 'שגיאה' },
  manual: { cls: 'stale', label: 'ידני' },
};

export default function CalendarView() {
  const { data, loading } = useCalendar();
  const [filters, setFilters] = useState<Filters>(loadFilters);
  const today = todayIL();

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(filters));
    } catch {
      /* ignore */
    }
  }, [filters]);

  const update = (patch: Partial<Filters>) => setFilters((f) => ({ ...f, ...patch }));
  const toggleCategory = (c: CalendarCategory) =>
    setFilters((f) => ({
      ...f,
      categories: f.categories.includes(c) ? f.categories.filter((x) => x !== c) : [...f.categories, c],
    }));

  const groups = useMemo(() => {
    if (!data) return [];
    const from = filters.showPast ? addDays(today, -30) : today;
    const to = filters.range === '6m' ? addMonths(today, 6) : addDays(today, 60);
    const map = new Map<string, CalendarEvent[]>();
    for (const e of data.events) {
      if (e.date < from || e.date > to) continue;
      if (filters.country !== 'all' && e.country !== filters.country) continue;
      if (filters.categories.length && !filters.categories.includes(e.category)) continue;
      const list = map.get(e.date);
      if (list) list.push(e);
      else map.set(e.date, [e]);
    }
    return [...map.entries()];
  }, [data, filters, today]);

  if (loading) return <div className="skeleton chart-skeleton" />;
  if (!data) {
    return (
      <section className="card cal-card">
        <p className="empty">לוח הפרסומים אינו זמין כרגע. נסו שוב מאוחר יותר.</p>
      </section>
    );
  }

  return (
    <section className="card cal-card">
      <div className="cal-filters">
        <div className="chips" role="group" aria-label="מדינה">
          <button type="button" className={`chip${filters.country === 'all' ? ' active' : ''}`} onClick={() => update({ country: 'all' })}>
            הכל
          </button>
          {COUNTRIES.map((c) => (
            <button
              key={c}
              type="button"
              className={`chip${filters.country === c ? ' active' : ''}`}
              onClick={() => update({ country: c })}
            >
              {COUNTRY_INFO[c].flag} {COUNTRY_INFO[c].chip}
            </button>
          ))}
        </div>
        <div className="chips" role="group" aria-label="סוג פרסום">
          <button
            type="button"
            className={`chip${filters.categories.length === 0 ? ' active' : ''}`}
            onClick={() => update({ categories: [] })}
          >
            כל הסוגים
          </button>
          {CATEGORIES.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={filters.categories.includes(c)}
              className={`chip cat-chip cat-${c}${filters.categories.includes(c) ? ' active' : ''}`}
              onClick={() => toggleCategory(c)}
            >
              {CATEGORY_LABEL[c]}
            </button>
          ))}
        </div>
        <div className="cal-options">
          <label className="cal-toggle">
            <input type="checkbox" checked={filters.showPast} onChange={(e) => update({ showPast: e.target.checked })} />
            הצג אירועים שעברו
          </label>
          <div className="range-buttons" role="group" aria-label="טווח">
            <button type="button" className={filters.range === '60d' ? 'active' : ''} onClick={() => update({ range: '60d' })}>
              60 ימים
            </button>
            <button type="button" className={filters.range === '6m' ? 'active' : ''} onClick={() => update({ range: '6m' })}>
              6 חודשים
            </button>
          </div>
        </div>
      </div>

      {groups.length === 0 ? (
        <p className="empty">אין פרסומים בטווח ובסינון שנבחרו.</p>
      ) : (
        <div className="cal-days">
          {groups.map(([date, events]) => {
            const rel = relativeDay(date, today);
            const past = date < today;
            return (
              <div key={date} className={`cal-day${past ? ' past' : ''}${date === today ? ' today' : ''}`}>
                <h3 className="cal-day-head">
                  {rel && <span className="cal-rel">{rel}</span>}
                  {dayLabel(date)}
                </h3>
                <ul className="cal-list">
                  {events.map((e, i) => (
                    <EventRow key={`${e.country}-${e.title}-${i}`} e={e} past={past} />
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      )}

      <footer className="cal-foot">
        {data.sources.length > 0 && (
          <div className="cal-sources">
            <span>מקורות:</span>
            {data.sources.map((s) => {
              const st = SOURCE_STATUS[s.status] ?? { cls: 'stale', label: s.status };
              return (
                <span key={s.name} className={`status ${st.cls}`} title={s.error ? `${st.label}: ${s.error}` : st.label}>
                  {s.name} · {s.count}
                  {s.status === 'error' ? ' ⚠' : ''}
                </span>
              );
            })}
          </div>
        )}
        {data.sources
          .filter((s) => s.status === 'error' && s.error)
          .map((s) => (
            <div key={s.name} className="cal-source-err">
              {s.name}: {s.error}
            </div>
          ))}
        <div>עודכן: {formatDateTimeIL(data.generated_at || null)}. שעות לפי שעון ישראל.</div>
      </footer>
    </section>
  );
}

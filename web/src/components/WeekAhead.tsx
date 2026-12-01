import { useMemo } from 'react';
import { useCalendar } from '../data';
import { addDays, relativeDay, shortDate, todayIL } from '../calendar';
import { CountryBadge, EventTitle } from './CalendarView';

const MAX_ROWS = 8;

/** Compact "next 7 days" card for the overview; hidden when calendar data is unavailable. */
export default function WeekAhead({ onOpen }: { onOpen: () => void }) {
  const { data } = useCalendar();
  const today = todayIL();
  const events = useMemo(() => {
    if (!data) return [];
    const to = addDays(today, 7);
    // events without importance are treated as medium importance
    return data.events.filter((e) => e.date >= today && e.date <= to && (e.importance ?? 2) >= 2).slice(0, MAX_ROWS);
  }, [data, today]);

  if (!data || !data.events.length) return null;
  return (
    <section className="card week-card">
      <div className="week-head">
        <h2 className="section-title">השבוע הקרוב</h2>
        <a
          className="week-link"
          href="#calendar"
          onClick={(e) => {
            e.preventDefault();
            onOpen();
          }}
        >
          ללוח הפרסומים ←
        </a>
      </div>
      {events.length === 0 ? (
        <p className="empty">אין פרסומים חשובים בשבוע הקרוב.</p>
      ) : (
        <ul className="week-list">
          {events.map((e, i) => (
            <li key={`${e.date}-${e.country}-${i}`} className={`week-row${e.category === 'rate_decision' ? ' is-rate' : ''}`}>
              <span className="week-date">{relativeDay(e.date, today) ?? shortDate(e.date)}</span>
              <span className="cal-time" dir="ltr">
                {e.time ?? ''}
              </span>
              <CountryBadge country={e.country} compact />
              <span className="cal-title">
                <EventTitle e={e} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

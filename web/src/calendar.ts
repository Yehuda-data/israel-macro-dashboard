import type { CalendarCategory, CalendarCountry } from './types';

export const COUNTRY_INFO: Record<CalendarCountry, { flag: string; label: string; chip: string }> = {
  IL: { flag: '🇮🇱', label: 'ישראל', chip: 'ישראל' },
  US: { flag: '🇺🇸', label: 'ארה"ב', chip: 'ארה"ב' },
  EA: { flag: '🇪🇺', label: 'גוש האירו', chip: 'אירופה' },
};

export const CATEGORY_LABEL: Record<CalendarCategory, string> = {
  rate_decision: 'החלטת ריבית',
  inflation: 'אינפלציה',
  employment: 'תעסוקה',
  gdp: 'תוצר',
  pce: 'PCE',
  other: 'אחר',
};

const ilDateFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jerusalem',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Today's date ("YYYY-MM-DD") in Asia/Jerusalem. */
export function todayIL(): string {
  return ilDateFmt.format(new Date());
}

function toUTC(d: string): Date {
  return new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10))));
}

const iso = (dt: Date) => dt.toISOString().slice(0, 10);

export function addDays(d: string, n: number): string {
  const dt = toUTC(d);
  dt.setUTCDate(dt.getUTCDate() + n);
  return iso(dt);
}

export function addMonths(d: string, n: number): string {
  const dt = toUTC(d);
  dt.setUTCMonth(dt.getUTCMonth() + n);
  return iso(dt);
}

const WEEKDAY = ["יום א'", "יום ב'", "יום ג'", "יום ד'", "יום ה'", "יום ו'", 'שבת'];

/** "יום ב', 15/12/2026" */
export function dayLabel(d: string): string {
  return `${WEEKDAY[toUTC(d).getUTCDay()]}, ${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
}

/** "היום" / "מחר" / "אתמול" relative to today, else null. */
export function relativeDay(d: string, today: string): string | null {
  if (d === today) return 'היום';
  if (d === addDays(today, 1)) return 'מחר';
  if (d === addDays(today, -1)) return 'אתמול';
  return null;
}

/** "15/12" */
export function shortDate(d: string): string {
  return `${d.slice(8, 10)}/${d.slice(5, 7)}`;
}

import { useMemo, useState } from 'react';
import type { Catalog, SeriesMeta } from '../types';
import { FREQ_LABEL, formatDateTimeIL, formatObsDate, formatValue } from '../format';

interface Props {
  catalog: Catalog;
}

const STATUS_LABEL: Record<string, string> = {
  ok: 'תקין',
  stale: 'ישן',
  error: 'שגיאה',
};

type SortKey = 'title' | 'status' | 'last_date';

export default function StatusTable({ catalog }: Props) {
  const [sort, setSort] = useState<SortKey>('status');
  const catTitle = useMemo(
    () => Object.fromEntries(catalog.categories.map((c) => [c.id, c.title])),
    [catalog.categories],
  );

  const rows = useMemo(() => {
    const list = Object.values(catalog.series);
    const rank = (m: SeriesMeta) => (m.status === 'error' ? 0 : m.status === 'stale' ? 1 : m.outdated ? 2 : 3);
    return list.sort((a, b) => {
      if (sort === 'status') return rank(a) - rank(b) || a.title.localeCompare(b.title, 'he');
      if (sort === 'last_date') return (a.last_date ?? '').localeCompare(b.last_date ?? '');
      return a.title.localeCompare(b.title, 'he');
    });
  }, [catalog.series, sort]);

  const counts = rows.reduce(
    (acc, m) => {
      acc[m.status] = (acc[m.status] ?? 0) + 1;
      if (m.outdated) acc.outdated += 1;
      return acc;
    },
    { ok: 0, stale: 0, error: 0, outdated: 0 } as Record<string, number>,
  );

  const th = (key: SortKey, label: string) => (
    <th>
      <button type="button" className={`sort${sort === key ? ' active' : ''}`} onClick={() => setSort(key)}>
        {label}
        {sort === key ? ' ▾' : ''}
      </button>
    </th>
  );

  return (
    <section className="card status-card">
      <div className="status-summary">
        <span>סה"כ {rows.length} סדרות</span>
        <span className="status ok">{counts.ok} תקינות</span>
        <span className="status stale">{counts.stale} ישנות</span>
        <span className="status error">{counts.error} שגיאות</span>
        <span className="status outdated">{counts.outdated} לא עדכניות</span>
      </div>
      <div className="table-wrap">
        <table className="status-table">
          <thead>
            <tr>
              {th('title', 'סדרה')}
              <th>קטגוריה</th>
              <th>מקור</th>
              <th>תדירות</th>
              {th('last_date', 'תצפית אחרונה')}
              <th>ערך אחרון</th>
              {th('status', 'סטטוס')}
              <th>לא עדכני</th>
              <th>עודכן</th>
              <th>שגיאה</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => (
              <tr key={m.id}>
                <td>
                  <div className="cell-title">{m.title}</div>
                  <div className="cell-id" dir="ltr">
                    {m.id}
                  </div>
                </td>
                <td>{catTitle[m.category] ?? m.category}</td>
                <td>{m.source_label}</td>
                <td>{FREQ_LABEL[m.freq] ?? m.freq}</td>
                <td className="nowrap">{formatObsDate(m.last_date)}</td>
                <td className="nowrap">
                  <span dir="ltr">{formatValue(m.last_value, m)}</span>
                </td>
                <td>
                  <span className={`status ${m.status}`}>{STATUS_LABEL[m.status] ?? m.status}</span>
                </td>
                <td>{m.outdated ? <span className="status outdated">כן</span> : 'לא'}</td>
                <td className="nowrap">{formatDateTimeIL(m.updated_at)}</td>
                <td className="cell-error">{m.error ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

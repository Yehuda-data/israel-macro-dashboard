import { useEffect, useMemo, useState } from 'react';
import type { Catalog, ChartDef } from './types';
import { loadCatalog, useSeries } from './data';
import { formatDateTimeIL } from './format';
import { useHashTab, useMediaQuery, useTheme } from './hooks';
import Tabs, { type TabItem } from './components/Tabs';
import KpiCard from './components/KpiCard';
import ChartCard from './components/ChartCard';
import StatusTable from './components/StatusTable';
import CalendarView from './components/CalendarView';
import WeekAhead from './components/WeekAhead';

const OVERVIEW = 'overview';
const STATUS = 'status';
const CALENDAR = 'calendar';

function Overview({ catalog, onNavigate }: { catalog: Catalog; onNavigate: (id: string) => void }) {
  const kpis = useMemo(() => Object.values(catalog.series).filter((s) => s.kpi), [catalog.series]);
  const { data, loading } = useSeries(kpis.map((k) => k.id));
  const catTitle = Object.fromEntries(catalog.categories.map((c) => [c.id, c.title]));
  const validCats = new Set(catalog.categories.map((c) => c.id));

  if (!kpis.length) return <p className="empty">לא הוגדרו מדדים מרכזיים.</p>;
  return (
    <section>
      <h2 className="section-title">מדדים מרכזיים</h2>
      <div className="kpi-grid">
        {kpis.map((m) => (
          <KpiCard
            key={m.id}
            meta={m}
            points={data[m.id]}
            loading={loading}
            categoryTitle={catTitle[m.category]}
            onClick={() => validCats.has(m.category) && onNavigate(m.category)}
          />
        ))}
      </div>
      <WeekAhead onOpen={() => onNavigate(CALENDAR)} />
    </section>
  );
}

function CategoryView({ catalog, categoryId, dark }: { catalog: Catalog; categoryId: string; dark: boolean }) {
  const mobile = useMediaQuery('(max-width: 640px)');
  const charts = catalog.charts.filter((c) => c.category === categoryId);
  const groups: { title: string; charts: ChartDef[] }[] = [
    { title: 'ישראל', charts: charts.filter((c) => c.region === 'IL') },
    { title: 'עולם', charts: charts.filter((c) => c.region !== 'IL') },
  ].filter((g) => g.charts.length > 0);

  if (!groups.length) return <p className="empty">אין גרפים בקטגוריה זו.</p>;
  return (
    <>
      {groups.map((g) => (
        <section key={g.title}>
          <h2 className="section-title">{g.title}</h2>
          <div className="chart-grid">
            {g.charts.map((c) => (
              <ChartCard key={c.id} chart={c} metas={catalog.series} dark={dark} mobile={mobile} />
            ))}
          </div>
        </section>
      ))}
    </>
  );
}

export default function App() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [theme, toggleTheme] = useTheme();

  useEffect(() => {
    loadCatalog()
      .then(setCatalog)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  const tabs: TabItem[] = useMemo(
    () => [
      { id: OVERVIEW, title: 'סקירה' },
      ...(catalog?.categories ?? []).map((c) => ({ id: c.id, title: c.title })),
      { id: CALENDAR, title: 'לוח פרסומים' },
      { id: STATUS, title: 'סטטוס נתונים' },
    ],
    [catalog],
  );
  const [tab, navigate] = useHashTab(
    tabs.map((t) => t.id),
    OVERVIEW,
  );

  const dark = theme === 'dark';

  return (
    <div className="app">
      <header className="app-header">
        <div className="header-row">
          <div>
            <h1>דשבורד מאקרו – ישראל ועולם</h1>
            <div className="updated">
              עודכן לאחרונה: {catalog ? formatDateTimeIL(catalog.generated_at) : '…'}
            </div>
          </div>
          <button
            type="button"
            className="theme-toggle"
            onClick={toggleTheme}
            aria-label={dark ? 'מעבר למצב בהיר' : 'מעבר למצב כהה'}
            title={dark ? 'מצב בהיר' : 'מצב כהה'}
          >
            {dark ? '☀️' : '🌙'}
          </button>
        </div>
        <Tabs tabs={tabs} active={tab} onSelect={navigate} />
      </header>

      <main className="content">
        {error ? (
          <div className="card error-box">שגיאה בטעינת הנתונים: {error}</div>
        ) : !catalog ? (
          <div className="kpi-grid">
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="skeleton kpi-skeleton" />
            ))}
          </div>
        ) : tab === OVERVIEW ? (
          <Overview catalog={catalog} onNavigate={navigate} />
        ) : tab === CALENDAR ? (
          <CalendarView />
        ) : tab === STATUS ? (
          <StatusTable catalog={catalog} />
        ) : (
          <CategoryView key={tab} catalog={catalog} categoryId={tab} dark={dark} />
        )}
      </main>

      <footer className="app-footer">
        מקורות:{' '}
        {catalog
          ? [...new Set(Object.values(catalog.series).filter((s) => s.source !== 'derived').map((s) => s.source_label).filter(Boolean))].join(', ')
          : '…'}
        . הנתונים מתעדכנים אוטומטית.
      </footer>
    </div>
  );
}

export type Region = 'IL' | 'US' | 'EA' | 'GB' | 'JP' | 'GLOBAL';
export type Unit = '%' | '₪' | '$' | "נק'" | 'מדד' | 'נ.ב.';
export type Freq = 'D' | 'M' | 'Q' | 'A';
export type SeriesStatus = 'ok' | 'stale' | 'error';
export type ChartType = 'line' | 'bar' | 'area' | 'curve' | 'rebased' | 'period_return';
export type LineStyleType = 'solid' | 'dashed' | 'dotted';

export interface Category {
  id: string;
  title: string;
}

export interface CurveDef {
  label: string;
  /** Series ids, aligned index-by-index with `tenors`. */
  series: string[];
  /** Tenor in years (e.g. 0.25 = 3M). */
  tenors: number[];
}

export interface ChartDef {
  id: string;
  title: string;
  subtitle?: string;
  category: string;
  region: Region;
  /** Absent for "curve" charts, which use `curves` instead. */
  series?: string[];
  type: ChartType;
  curves?: CurveDef[];
  compare_years_ago?: number;
  /** Series ids drawn on a secondary y-axis on the right; overrides the unit-based axis split. */
  right_axis?: string[];
}

export interface SeriesMeta {
  id: string;
  title: string;
  short?: string;
  category: string;
  region: Region;
  unit: Unit | string;
  freq: Freq;
  decimals?: number;
  kpi?: boolean;
  notes?: string;
  source: string;
  source_label: string;
  /** Original publisher when data is fetched via an aggregator (e.g. הלמ"ס via BOI). */
  primary_source?: string;
  /** CSS colour override used in every chart. */
  color?: string;
  line_style?: LineStyleType;
  status: SeriesStatus;
  error?: string;
  count: number;
  first_date: string | null;
  last_date: string | null;
  last_value: number | null;
  prev_value?: number | null;
  prev_date?: string | null;
  outdated: boolean;
  updated_at?: string | null;
}

export interface Catalog {
  generated_at: string;
  categories: Category[];
  charts: ChartDef[];
  series: Record<string, SeriesMeta>;
}

/** [ISO date "YYYY-MM-DD", value] */
export type Observation = [string, number];

export interface SeriesFile {
  id: string;
  observations: Observation[];
}

/** Observation with parsed UTC timestamp, used for charting. */
export type Point = [number, number];

export type CalendarCountry = 'IL' | 'US' | 'EA';
export type CalendarCategory = 'rate_decision' | 'inflation' | 'employment' | 'gdp' | 'pce' | 'other';

export interface CalendarEvent {
  /** "YYYY-MM-DD" */
  date: string;
  /** "HH:MM", Israel time */
  time?: string;
  country: CalendarCountry;
  category: CalendarCategory;
  title: string;
  source: string;
  url?: string;
  importance?: 1 | 2 | 3;
  tentative?: boolean;
}

export interface CalendarSource {
  name: string;
  status: 'ok' | 'error' | 'manual';
  count: number;
  error?: string;
}

export interface CalendarData {
  generated_at: string;
  events: CalendarEvent[];
  sources: CalendarSource[];
}

export type Region = 'IL' | 'US' | 'EA' | 'GB' | 'JP' | 'GLOBAL';
export type Unit = '%' | '₪' | '$' | "נק'" | 'מדד' | 'נ.ב.';
export type Freq = 'D' | 'M' | 'Q' | 'A';
export type SeriesStatus = 'ok' | 'stale' | 'error';
export type ChartType = 'line' | 'bar' | 'area';

export interface Category {
  id: string;
  title: string;
}

export interface ChartDef {
  id: string;
  title: string;
  category: string;
  region: Region;
  series: string[];
  type: ChartType;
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

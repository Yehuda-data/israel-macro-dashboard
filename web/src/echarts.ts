import * as echarts from 'echarts/core';
import { BarChart, LineChart } from 'echarts/charts';
import {
  DataZoomComponent,
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  TooltipComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';

echarts.use([
  LineChart,
  BarChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  MarkLineComponent,
  DataZoomComponent,
  CanvasRenderer,
]);

export { echarts };

export const PALETTE = ['#2563eb', '#e11d48', '#16a34a', '#d97706', '#7c3aed', '#0891b2', '#db2777'];

export interface ChartColors {
  text: string;
  muted: string;
  grid: string;
  axis: string;
  tooltipBg: string;
  tooltipBorder: string;
}

export function chartColors(dark: boolean): ChartColors {
  return dark
    ? {
        text: '#e5e7eb',
        muted: '#9ca3af',
        grid: '#2b3442',
        axis: '#4b5563',
        tooltipBg: '#1f2937',
        tooltipBorder: '#374151',
      }
    : {
        text: '#1f2937',
        muted: '#6b7280',
        grid: '#eef0f3',
        axis: '#d1d5db',
        tooltipBg: '#ffffff',
        tooltipBorder: '#e5e7eb',
      };
}

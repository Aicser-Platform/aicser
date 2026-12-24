/**
 * Shared ECharts host instance (`echarts/core`) provided to Core charts and Plug-in Visuals via `ctx.echarts`.
 *
 * Per ADR-0002, the host passes `ctx.echarts` rather than letting each visual bundle carry
 * a duplicate copy of ECharts, keeping visual bundles small (~2-5 KB) and theming/watermarks consistent.
 */

import * as echarts from 'echarts/core';
import {
  BarChart,
  BoxplotChart,
  CandlestickChart,
  CustomChart,
  EffectScatterChart,
  FunnelChart,
  GaugeChart,
  GraphChart,
  HeatmapChart,
  LineChart,
  MapChart,
  PieChart,
  RadarChart,
  SankeyChart,
  ScatterChart,
  SunburstChart,
  TreemapChart,
} from 'echarts/charts';
import {
  CalendarComponent,
  DatasetComponent,
  DataZoomComponent,
  GeoComponent,
  GraphicComponent,
  GridComponent,
  LegendComponent,
  MarkAreaComponent,
  MarkLineComponent,
  MarkPointComponent,
  PolarComponent,
  RadarComponent,
  SingleAxisComponent,
  TitleComponent,
  ToolboxComponent,
  TooltipComponent,
  TransformComponent,
  VisualMapComponent,
} from 'echarts/components';
import { CanvasRenderer, SVGRenderer } from 'echarts/renderers';
import { toEChartsLocale } from '@/utils/localeFormat';

const langID = {
  time: {
    month: [
      'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
      'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
    ],
    monthAbbr: [
      'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
      'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des',
    ],
    dayOfWeek: ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'],
    dayOfWeekAbbr: ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'],
  },
  legend: {
    selector: {
      all: 'Semua',
      inverse: 'Balik',
    },
  },
  toolbox: {
    brush: {
      title: {
        rect: 'Pilih Kotak',
        polygon: 'Pilih Laso',
        lineX: 'Pilih Horizontal',
        lineY: 'Pilih Vertikal',
        keep: 'Pertahankan Pilihan',
        clear: 'Hapus Pilihan',
      },
    },
    dataView: {
      title: 'Tampilan Data',
      lang: ['Tampilan Data', 'Tutup', 'Segarkan'],
    },
    dataZoom: {
      title: {
        zoom: 'Perbesar',
        back: 'Reset Perbesaran',
      },
    },
    magicType: {
      title: {
        line: 'Ubah ke Grafik Garis',
        bar: 'Ubah ke Grafik Batang',
        stack: 'Tumpuk',
        tiled: 'Ubin',
      },
    },
    restore: {
      title: 'Pulihkan',
    },
    saveAsImage: {
      title: 'Simpan sebagai Gambar',
      lang: ['Klik Kanan untuk Menyimpan Gambar'],
    },
  },
  series: {
    typeNames: {
      pie: 'Grafik pai',
      bar: 'Grafik batang',
      line: 'Grafik garis',
      scatter: 'Plot sebar',
      effectScatter: 'Plot sebar riak',
      radar: 'Grafik radar',
      tree: 'Pohon',
      treemap: 'Treemap',
      boxplot: 'Boxplot',
      candlestick: 'Candlestick',
      k: 'Grafik garis K',
      heatmap: 'Peta panas',
      map: 'Peta',
      parallel: 'Peta koordinat paralel',
      lines: 'Grafik garis',
      graph: 'Grafik relasi',
      sankey: 'Diagram Sankey',
      funnel: 'Grafik corong',
      gauge: 'Pengukur',
      pictorialBar: 'Batang piktorial',
      themeRiver: 'Peta Theme River',
      sunburst: 'Sunburst',
      custom: 'Grafik kustom',
      chart: 'Grafik',
    },
  },
  aria: {
    general: {
      withTitle: 'Ini adalah grafik tentang "{title}"',
      withoutTitle: 'Ini adalah grafik',
    },
    series: {
      single: {
        prefix: '',
        withName: ' dengan tipe {seriesType} bernama {seriesName}.',
        withoutName: ' dengan tipe {seriesType}.',
      },
      multiple: {
        prefix: '. Terdiri dari {seriesCount} seri.',
        withName: ' Seri {seriesId} adalah {seriesType} yang mewakili {seriesName}.',
        withoutName: ' Seri {seriesId} adalah {seriesType}.',
        separator: { middle: '', end: '' },
      },
    },
    data: {
      allData: 'Datanya adalah sebagai berikut: ',
      partialData: '{displayCnt} item pertama adalah: ',
      withName: 'data untuk {name} adalah {value}',
      withoutName: '{value}',
      separator: { middle: ', ', end: '. ' },
    },
  },
};

echarts.use([
  CanvasRenderer,
  SVGRenderer,
  BarChart,
  LineChart,
  PieChart,
  ScatterChart,
  RadarChart,
  CustomChart,
  FunnelChart,
  GaugeChart,
  HeatmapChart,
  SankeyChart,
  TreemapChart,
  BoxplotChart,
  CandlestickChart,
  EffectScatterChart,
  SunburstChart,
  GraphChart,
  TitleComponent,
  TooltipComponent,
  GridComponent,
  LegendComponent,
  DataZoomComponent,
  ToolboxComponent,
  GraphicComponent,
  VisualMapComponent,
  MarkLineComponent,
  MarkPointComponent,
  MarkAreaComponent,
  DatasetComponent,
  TransformComponent,
  RadarComponent,
  PolarComponent,
  SingleAxisComponent,
  CalendarComponent,
  MapChart,
  GeoComponent,
]);

echarts.registerLocale('ID', langID);

export function initEChart(
  dom: HTMLElement,
  theme?: string | object | null,
  opts?: Parameters<typeof echarts.init>[2],
) {
  return echarts.init(dom, theme, {
    locale: toEChartsLocale(),
    ...opts,
  });
}

export { echarts };
export default echarts;


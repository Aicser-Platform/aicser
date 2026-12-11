/**
 * Pure analytics overlays (moving average, linear forecast + 95% confidence band) for ECharts line/area/bar charts.
 */

export interface ForecastResult {
  futureLabels: string[];
  forecastValues: Array<number | null>;
  lowerBand: Array<number | null>;
  bandSpan: Array<number | null>;
}

export function computeMovingAverage(values: number[], windowSize = 3): Array<number | null> {
  const w = Math.max(2, Math.min(30, Math.round(windowSize || 3)));
  if (values.length < w) return values.map(() => null);
  return values.map((_, idx) => {
    if (idx < w - 1) return null;
    let sum = 0;
    for (let k = idx - w + 1; k <= idx; k++) sum += values[k];
    return Number((sum / w).toFixed(4));
  });
}

function advanceLabels(xLabels: string[], periods: number): string[] {
  const last = String(xLabels[xLabels.length - 1] ?? '').trim();
  const ym = last.match(/^(\d{4})-(\d{2})$/);
  if (ym) {
    let year = Number(ym[1]);
    let month = Number(ym[2]);
    return Array.from({ length: periods }, () => {
      month += 1;
      if (month > 12) {
        month = 1;
        year += 1;
      }
      return `${year}-${String(month).padStart(2, '0')}`;
    });
  }
  const ymd = last.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (ymd) {
    const dt = new Date(Date.UTC(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3])));
    return Array.from({ length: periods }, () => {
      dt.setUTCDate(dt.getUTCDate() + 1);
      return dt.toISOString().slice(0, 10);
    });
  }
  return Array.from({ length: periods }, (_, i) => `+${i + 1}`);
}

export function computeLinearForecast(
  values: number[],
  xLabels: string[],
  periods = 6,
): ForecastResult | null {
  const n = values.length;
  const k = Math.max(1, Math.min(24, Math.round(periods || 6)));
  if (n < 3) return null;

  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumX2 = 0;
  for (let i = 0; i < n; i++) {
    sumX += i;
    sumY += values[i];
    sumXY += i * values[i];
    sumX2 += i * i;
  }
  const denom = n * sumX2 - sumX * sumX || 1;
  const slope = (n * sumXY - sumX * sumY) / denom;
  const intercept = (sumY - slope * sumX) / n;

  let rss = 0;
  for (let i = 0; i < n; i++) {
    const pred = slope * i + intercept;
    rss += (values[i] - pred) ** 2;
  }
  const se = Math.sqrt(rss / Math.max(1, n - 2));

  const prefixNulls = new Array<number | null>(Math.max(0, n - 1)).fill(null);
  const forecastValues: Array<number | null> = [...prefixNulls, values[n - 1]];
  const lowerBand: Array<number | null> = [...prefixNulls, values[n - 1]];
  const bandSpan: Array<number | null> = [...prefixNulls, 0];

  for (let step = 1; step <= k; step++) {
    const idx = n - 1 + step;
    const hat = slope * idx + intercept;
    const margin = 1.96 * se * Math.sqrt(1 + step / n);
    forecastValues.push(Number(hat.toFixed(4)));
    lowerBand.push(Number((hat - margin).toFixed(4)));
    bandSpan.push(Number((2 * margin).toFixed(4)));
  }

  return {
    futureLabels: advanceLabels(xLabels, k),
    forecastValues,
    lowerBand,
    bandSpan,
  };
}

export function applyAnalyticsOverlays(
  baseOptions: Record<string, any>,
  values: number[],
  xLabels: string[],
  config: Record<string, any>,
): void {
  const series: any[] = Array.isArray(baseOptions.series) ? baseOptions.series : [];
  if (!series.length || values.length < 2) return;

  if (config.showMovingAverage) {
    const win = Math.max(2, Math.min(30, Number(config.movingAverageWindow) || 3));
    const ma = computeMovingAverage(values, win);
    series.push({
      name: `Moving Avg (${win})`,
      type: 'line',
      data: ma,
      smooth: true,
      showSymbol: false,
      lineStyle: { width: 2, type: 'dotted', color: '#f59e0b' },
      itemStyle: { color: '#f59e0b' },
      z: 4,
    });
  }

  if (config.showForecast) {
    const periods = Math.max(1, Math.min(24, Number(config.forecastPeriods) || 6));
    const fc = computeLinearForecast(values, xLabels, periods);
    if (fc) {
      const xAxisList = Array.isArray(baseOptions.xAxis) ? baseOptions.xAxis : [];
      if (xAxisList[0] && Array.isArray(xAxisList[0].data)) {
        xAxisList[0] = { ...xAxisList[0], data: [...xAxisList[0].data, ...fc.futureLabels] };
        baseOptions.xAxis = xAxisList;
      }
      // Pad existing series with nulls across forecast horizon so category indices stay aligned
      for (let i = 0; i < series.length; i++) {
        if (Array.isArray(series[i].data)) {
          series[i] = {
            ...series[i],
            data: [...series[i].data, ...new Array(periods).fill(null)],
          };
        }
      }
      if (config.forecastConfidence !== false) {
        series.push(
          {
            name: 'Forecast Low',
            type: 'line',
            data: fc.lowerBand,
            stack: 'confidence-band',
            symbol: 'none',
            lineStyle: { opacity: 0 },
            tooltip: { show: false },
            silent: true,
          },
          {
            name: 'Confidence Band',
            type: 'line',
            data: fc.bandSpan,
            stack: 'confidence-band',
            symbol: 'none',
            lineStyle: { opacity: 0 },
            areaStyle: { color: 'rgba(59, 130, 246, 0.14)' },
            tooltip: { show: false },
            silent: true,
          },
        );
      }
      series.push({
        name: 'Forecast',
        type: 'line',
        data: fc.forecastValues,
        showSymbol: false,
        lineStyle: { width: 2, type: 'dashed', color: '#3b82f6' },
        itemStyle: { color: '#3b82f6' },
        z: 5,
      });
    }
  }
}

// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { echarts } from '../echartsHost';

describe('echartsHost', () => {
  it('registers core renderers, charts, and components', () => {
    const el = document.createElement('div');
    Object.defineProperty(el, 'clientWidth', { value: 400 });
    Object.defineProperty(el, 'clientHeight', { value: 300 });
    document.body.appendChild(el);

    const chart = echarts.init(el, undefined, { renderer: 'svg', width: 400, height: 300 });
    try {
      expect(() =>
        chart.setOption({
          title: { text: 'Host check' },
          tooltip: {},
          legend: {},
          toolbox: { feature: { saveAsImage: {} } },
          dataZoom: [{ type: 'inside' }],
          grid: {},
          xAxis: { type: 'category', data: ['A', 'B'] },
          yAxis: { type: 'value' },
          series: [
            { type: 'bar', data: [1, 2] },
            { type: 'line', data: [2, 3] },
            { type: 'pie', data: [{ name: 'A', value: 1 }] },
          ],
        }),
      ).not.toThrow();

      expect(typeof echarts.graphic.LinearGradient).toBe('function');
      expect(typeof echarts.registerMap).toBe('function');
      expect(typeof echarts.registerLocale).toBe('function');
    } finally {
      chart.dispose();
      el.remove();
    }
  });
});

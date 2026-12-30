import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { refreshWidgetsBatchData } = vi.hoisted(() => ({ refreshWidgetsBatchData: vi.fn() }));
vi.mock('../../services/dashboardDataService', () => ({
  refreshWidgetsBatchData,
  studioFilterConfigs: () => [],
  fetchWidgetChartData: vi.fn(),
}));

import { useDashboardStore, type WidgetInstance } from '../useDashboardStore';

type Batch = { ids: string[]; answer: () => void };
let batches: Batch[] = [];

const widget = (n: number) =>
  ({ id: `w${n}`, chartId: `c${n}`, dataSourceId: 'ds', title: `${n}`, chartType: 'bar' }) as WidgetInstance;
const widgets = Array.from({ length: 30 }, (_, n) => widget(n));
// Stored bottom-first, so order on screen has to come from the layout.
const layout = widgets.map((w, n) => ({ i: w.id, x: 0, y: 30 - n, w: 4, h: 1 }));
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const shown = (id: string) => useDashboardStore.getState().widgets.find((w) => w.id === id);

describe('refreshAllChartData', () => {
  beforeEach(() => {
    batches = [];
    refreshWidgetsBatchData.mockReset();
    refreshWidgetsBatchData.mockImplementation(
      ({ widgets: asked }: { widgets: WidgetInstance[] }) =>
        new Promise((resolve) => {
          batches.push({
            ids: asked.map((w) => w.id),
            answer: () =>
              resolve({
                ok: asked.length,
                failed: 0,
                total: asked.length,
                results: asked.map((w) => ({
                  widget_id: w.id,
                  chart_id: w.chartId,
                  success: true,
                  data: { x: [1], y: [1] },
                })),
              }),
          });
        })
    );
    useDashboardStore.setState({
      activeDashboardId: 'd1',
      widgets,
      layout,
      dashboards: [{ id: 'd1', name: 'D', widgets, layout }],
    });
  });
  afterEach(async () => {
    for (let i = 0; i < 5; i += 1) {
      batches.forEach((b) => b.answer());
      await flush();
    }
  });

  it('shows the top widgets without waiting for the rest', async () => {
    const done = useDashboardStore.getState().refreshAllChartData();
    await flush();
    expect(batches).toHaveLength(2);
    expect(batches[0].ids[0]).toBe('w29');
    batches[0].answer();
    await flush();
    expect(shown('w29')?.chartData).toBeTruthy();
    expect(shown('w29')?.isLoading).toBe(false);
    expect(shown('w0')?.isLoading).toBe(true);
    batches[1].answer();
    batches[2].answer();
    await expect(done).resolves.toEqual({ ok: 30, failed: 0, total: 30 });
  });

  it('fills widgets reloaded in the middle of a refresh, without asking twice', async () => {
    const first = useDashboardStore.getState().refreshAllChartData();
    await flush();
    batches[0].answer();
    await flush();
    useDashboardStore.setState({ widgets });
    const second = useDashboardStore.getState().refreshAllChartData();
    await flush();
    batches.forEach((b) => b.answer());
    await Promise.all([first, second]);
    expect(refreshWidgetsBatchData).toHaveBeenCalledTimes(3);
    expect(useDashboardStore.getState().widgets.every((w) => w.chartData && !w.isLoading)).toBe(true);
  });

  it('stops asking for a dashboard that was left', async () => {
    const done = useDashboardStore.getState().refreshAllChartData();
    await flush();
    useDashboardStore.getState().closeProjectDashboards();
    batches.forEach((b) => b.answer());
    await done;
    expect(refreshWidgetsBatchData).toHaveBeenCalledTimes(2);
    expect(useDashboardStore.getState()).toMatchObject({
      widgets: [],
      activeDashboardId: null,
      dashboardsProjectKey: null,
    });
  });
});

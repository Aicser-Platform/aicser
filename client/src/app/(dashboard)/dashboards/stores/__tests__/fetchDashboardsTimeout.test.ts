import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../services/dashboardLibraryService', () => ({
  dashboardLibraryService: { list: vi.fn(() => new Promise(() => {})), touch: vi.fn() },
}));

import { DASHBOARD_LIST_LIMIT_MS, useDashboardStore } from '../useDashboardStore';

describe('fetchDashboards', () => {
  afterEach(() => vi.useRealTimers());

  it('leaves the loading screen for Retry when the list never answers', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const done = useDashboardStore.getState().fetchDashboards();
    await vi.advanceTimersByTimeAsync(DASHBOARD_LIST_LIMIT_MS + 10);
    await done;
    const s = useDashboardStore.getState();
    expect(s.isLoadingDashboards).toBe(false);
    expect(s.hasLoadedDashboards).toBe(true);
    expect(s.dashboardError).toBe('timeout');
    expect(console.warn).toHaveBeenCalledWith(
      'Dashboards list still pending',
      expect.objectContaining({ request: 'dashboards/library' })
    );
  });
});

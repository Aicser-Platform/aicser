// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import enMessages from '@/messages/en.json';
import {
  PluginVisual,
  clearVisualModuleCache,
  loadVisualModule,
  registerVisualModuleForTest,
} from '../PluginVisual';

function renderWithIntl(ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ plugins: enMessages.plugins }}>
      {ui}
    </NextIntlClientProvider>,
  );
}

describe('PluginVisual', () => {
  beforeEach(() => {
    clearVisualModuleCache();
    vi.restoreAllMocks();
  });

  it('mounts visual plug-in and invokes onChartReady', async () => {
    const mockChart = { id: 'chart-1' };
    const update = vi.fn();
    const destroy = vi.fn();
    const mount = vi.fn(() => ({
      update,
      destroy,
      getChart: () => mockChart,
    }));
    const onChartReady = vi.fn();

    registerVisualModuleForTest('/plugins/sankey/visual.js', { mount });

    renderWithIntl(
      <PluginVisual
        chartType="sankey"
        bundleUrl="/plugins/sankey/visual.js"
        data={{ x: ['A'], y: [10] }}
        onChartReady={onChartReady}
      />,
    );

    await waitFor(() => {
      expect(mount).toHaveBeenCalledTimes(1);
    });
    expect(onChartReady).toHaveBeenCalledWith(mockChart);
    expect(screen.getByRole('img', { name: /sankey visual chart/i })).toBeInTheDocument();
  });

  it('shows error boundary on failure and recovers on Retry', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    let shouldFail = true;
    const mount = vi.fn(() => {
      if (shouldFail) {
        throw new Error('Mount exploded');
      }
      return { update: vi.fn(), destroy: vi.fn() };
    });

    registerVisualModuleForTest('/plugins/sankey/retry.js', { mount });

    renderWithIntl(
      <PluginVisual
        chartType="sankey"
        bundleUrl="/plugins/sankey/retry.js"
        data={{ x: ['A'], y: [10] }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });
    expect(screen.getByText(/Mount exploded/i)).toBeInTheDocument();

    shouldFail = false;
    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));

    await waitFor(() => {
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
    expect(mount).toHaveBeenCalledTimes(2);
    consoleError.mockRestore();
  });

  it('evicts rejected module promises from moduleCache so retry can succeed', async () => {
    const badUrl = 'https://invalid.local/nonexistent-visual.js';
    await expect(loadVisualModule(badUrl)).rejects.toThrow();

    const mount = vi.fn(() => ({ update: vi.fn(), destroy: vi.fn() }));
    registerVisualModuleForTest(badUrl, { mount });
    const loaded = await loadVisualModule(badUrl);
    expect(loaded.mount).toBe(mount);
  });

  it('calls instance.update when data or config props change', async () => {
    const update = vi.fn();
    const destroy = vi.fn();
    const mount = vi.fn(() => ({ update, destroy }));

    registerVisualModuleForTest('/plugins/sankey/update.js', { mount });

    const { rerender } = renderWithIntl(
      <PluginVisual
        chartType="sankey"
        bundleUrl="/plugins/sankey/update.js"
        data={{ x: ['A'], y: [10] }}
        config={{ title: 'First' }}
      />,
    );

    await waitFor(() => {
      expect(mount).toHaveBeenCalledTimes(1);
    });

    rerender(
      <NextIntlClientProvider locale="en" messages={{ plugins: enMessages.plugins }}>
        <PluginVisual
          chartType="sankey"
          bundleUrl="/plugins/sankey/update.js"
          data={{ x: ['B'], y: [20] }}
          config={{ title: 'Second' }}
        />
      </NextIntlClientProvider>,
    );

    await waitFor(() => {
      expect(update).toHaveBeenCalled();
    });
    const lastCtx = update.mock.calls[update.mock.calls.length - 1][0];
    expect(lastCtx.options.title).toBe('Second');
    expect(lastCtx.data.rows[0].value).toBe(20);
  });
});

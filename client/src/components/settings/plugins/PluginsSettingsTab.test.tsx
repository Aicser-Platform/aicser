/** @vitest-environment jsdom */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PluginsSettingsTab } from './PluginsSettingsTab';

const plugin = (id: string, name: string, more: Record<string, unknown> = {}) => ({
  id, name, version: '1.0.0', enabled: true, active: true, entitled: true, contributions: [{ kind: 'visual', chart_type: id }], ...more,
});
const plugins = [
  plugin('sankey', 'Sankey'),
  plugin('oracle', 'Oracle', { enabled: false, active: false, contributions: [{ kind: 'connector', db_type: 'oracle' }] }),
  plugin('gold', 'Gold pack', { enabled: false, active: false, entitled: false }),
];
const toggle = vi.fn();
vi.mock('@/plugins/usePlugins', () => ({
  useAdminPlugins: () => ({ data: plugins, isLoading: false, error: null }),
  useTogglePlugin: () => ({ mutateAsync: toggle }),
}));

describe('PluginsSettingsTab', () => {
  beforeEach(() => toggle.mockReset().mockResolvedValue({}));

  it('turns a plug-in on at once, and asks before turning one off', async () => {
    render(<PluginsSettingsTab />);
    fireEvent.click(screen.getByRole('switch', { name: 'Oracle' }));
    await waitFor(() => expect(toggle).toHaveBeenCalledWith({ id: 'oracle', enabled: true }));

    fireEvent.click(screen.getByRole('switch', { name: 'Sankey' }));
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog', { name: 'Disable Sankey?' })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('confirm-disable-plugin-btn'));
    await waitFor(() => expect(toggle).toHaveBeenCalledWith({ id: 'sankey', enabled: false }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('locks what the plan does not include, and filters by kind and name', () => {
    render(<PluginsSettingsTab />);
    expect(screen.getByRole('switch', { name: 'Gold pack' })).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: 'Connectors' }));
    expect(screen.getByText('Oracle')).toBeInTheDocument();
    expect(screen.queryByText('Sankey')).toBeNull();
    fireEvent.change(screen.getByTestId('plugins-search-input'), { target: { value: 'nothing' } });
    expect(screen.getByText('No matching plug-ins found')).toBeInTheDocument();
  });
});

// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import enMessages from '@/messages/en.json';
import { PluginsSettingsTab } from '../PluginsSettingsTab';
import type { PluginStateItem } from '@/services/pluginService';

const mockMutateAsync = vi.fn();
const mockPlugins: PluginStateItem[] = [
  {
    id: 'sankey',
    name: 'Sankey Diagram',
    version: '1.0.0',
    api_version: '1.0',
    description: 'Flow visualization',
    author: 'Aicser',
    installed: true,
    entitled: true,
    default_enabled: true,
    enabled: true,
    active: true,
    contributions: [{ kind: 'visual', chart_type: 'sankey', label: 'Sankey' }],
  },
  {
    id: 'snowflake',
    name: 'Snowflake Connector',
    version: '1.0.0',
    api_version: '1.0',
    description: 'Snowflake warehouse',
    author: 'Aicser',
    installed: true,
    entitled: true,
    default_enabled: false,
    enabled: false,
    active: false,
    contributions: [{ kind: 'connector', db_type: 'snowflake', label: 'Snowflake' }],
  },
];

vi.mock('@/plugins/usePlugins', () => ({
  useAdminPlugins: () => ({ data: mockPlugins, isLoading: false, error: null }),
  useTogglePlugin: () => ({ mutateAsync: mockMutateAsync }),
}));

function renderTab() {
  return render(
    <NextIntlClientProvider locale="en" messages={{ plugins: enMessages.plugins }}>
      <PluginsSettingsTab />
    </NextIntlClientProvider>,
  );
}

describe('PluginsSettingsTab', () => {
  beforeEach(() => {
    mockMutateAsync.mockReset().mockResolvedValue({});
  });

  it('renders plug-in cards with accessible switch labels', () => {
    renderTab();
    expect(screen.getByText('Sankey Diagram')).toBeInTheDocument();
    expect(screen.getByText('Snowflake Connector')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: /Toggle Sankey Diagram plug-in/i })).toBeChecked();
    expect(screen.getByRole('switch', { name: /Toggle Snowflake Connector plug-in/i })).not.toBeChecked();
  });

  it('enables a disabled plug-in immediately without confirm modal', async () => {
    renderTab();
    const toggle = screen.getByRole('switch', { name: /Toggle Snowflake Connector plug-in/i });
    fireEvent.click(toggle);

    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledWith({ id: 'snowflake', enabled: true });
    });
  });

  it('opens confirm modal when disabling an active plug-in and calls mutateAsync on confirm', async () => {
    renderTab();
    const toggle = screen.getByRole('switch', { name: /Toggle Sankey Diagram plug-in/i });
    fireEvent.click(toggle);

    expect(await screen.findByText('Disable Sankey Diagram?')).toBeInTheDocument();
    expect(mockMutateAsync).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('confirm-disable-plugin-btn'));

    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledWith({ id: 'sankey', enabled: false });
    });
  });
});

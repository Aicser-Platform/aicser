import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const fetchApi = vi.fn();

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock('@/utils/api', () => ({
  fetchApi: (...args: unknown[]) => fetchApi(...args),
  API_BASE_URL: 'http://localhost:8000',
}));
vi.mock('@/lib/ui/notify', () => ({
  notify: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('@/components/LocaleFlagIcon/LocaleFlagIcon', () => ({
  LocaleFlagIcon: () => null,
}));

import { GeneralTab } from '../GeneralTab';
import { THEME_MODE_KEY } from '@/components/Providers/themeStorage';

describe('GeneralTab theme behavior', () => {
  beforeEach(() => {
    fetchApi.mockReset();
    const store = new Map<string, string>();
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, String(v)),
        removeItem: (k: string) => store.delete(k),
        clear: () => store.clear(),
      },
    });
  });

  it('does not write localStorage on mount and defaults to auto when unset', async () => {
    fetchApi.mockResolvedValueOnce({ settings: { language: 'en', timezone: 'UTC' } });

    render(<GeneralTab />);

    const select = (await screen.findByLabelText('theme')) as HTMLSelectElement;
    expect(select.value).toBe('auto');
    expect(window.localStorage.getItem(THEME_MODE_KEY)).toBeNull();
  });

  it('writes localStorage when user changes the theme select', async () => {
    fetchApi.mockResolvedValueOnce({ settings: { language: 'en', timezone: 'UTC' } });
    fetchApi.mockResolvedValueOnce({});

    render(<GeneralTab />);

    const select = (await screen.findByLabelText('theme')) as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'dark' } });

    await waitFor(() => {
      expect(window.localStorage.getItem(THEME_MODE_KEY)).toBe('dark');
    });
  });
});

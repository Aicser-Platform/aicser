import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/utils/api', () => ({
  fetchApi: vi.fn(),
  API_BASE_URL: 'http://localhost:8000',
}));
vi.mock('@/stores/useOrganizationStore', () => ({
  useOrganizationStore: { getState: () => ({ setCurrentOrganization: vi.fn() }) },
}));
vi.mock('@/stores/useProjectStore', () => ({
  useProjectStore: { getState: () => ({ clearProject: vi.fn() }) },
}));
vi.mock('@/stores/useConversationStore', () => ({
  useConversationStore: { getState: () => ({ reset: vi.fn(), setCurrentConversationId: vi.fn() }) },
}));
vi.mock('@/components/Providers/Providers', () => ({
  queryClient: { clear: vi.fn() },
}));

import { clearLocalStorageOnLogout } from '../resetWorkspaceScope';
import { BRAND_THEME_KEY, THEME_MODE_KEY } from '@/components/Providers/themeStorage';

describe('clearLocalStorageOnLogout', () => {
  beforeEach(() => {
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

  it('preserves auto theme mode, brand theme vars, and locale while clearing other keys', () => {
    window.localStorage.setItem(THEME_MODE_KEY, 'auto');
    window.localStorage.setItem(BRAND_THEME_KEY, '{"primary":"#00c2cb"}');
    window.localStorage.setItem('aiser_locale', 'id');
    window.localStorage.setItem('stale_workspace_key', 'should-be-removed');

    clearLocalStorageOnLogout();

    expect(window.localStorage.getItem(THEME_MODE_KEY)).toBe('auto');
    expect(window.localStorage.getItem(BRAND_THEME_KEY)).toBe('{"primary":"#00c2cb"}');
    expect(window.localStorage.getItem('aiser_locale')).toBe('id');
    expect(window.localStorage.getItem('stale_workspace_key')).toBeNull();
  });
});

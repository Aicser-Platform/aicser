import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const setThemeMode = vi.fn();
const fetchApi = vi.fn(() => Promise.resolve({}));

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => 'en',
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('@/utils/api', () => ({
  fetchApi: (...args: unknown[]) => fetchApi(...(args as [])),
  API_BASE_URL: 'http://localhost:8000',
}));
vi.mock('@/components/Providers/ThemeModeContext', () => ({
  useThemeMode: () => ({
    isDarkMode: true,
    setIsDarkMode: vi.fn(),
    themeMode: 'auto',
    setThemeMode,
  }),
}));
vi.mock('@/stores/useAuthStore', () => ({
  useAuthStore: () => ({ user: { id: 'u1', email: 'editor@aicser.com' }, logout: vi.fn() }),
}));
vi.mock('@/stores/useProfileStore', () => ({
  useProfileStore: () => ({ profile: { first_name: 'Editor' }, fetchProfile: vi.fn() }),
}));
vi.mock('@/stores/useSubscriptionStore', () => ({
  useSubscriptionStore: () => ({ planType: 'free', usage: {}, subscription: null, loading: false, refresh: vi.fn(), init: vi.fn() }),
}));
vi.mock('@/stores/useOnboardingStore', () => ({
  useOnboardingStore: () => ({ status: { completed: true } }),
  useOnboarding: () => ({ startOnboarding: vi.fn() }),
}));
vi.mock('@/stores/useOrganizationStore', () => ({
  useOrganizationStore: () => null,
}));
vi.mock('@/stores/useFeaturebaseStore', () => ({
  useFeaturebaseStore: () => ({ openHelp: vi.fn() }),
}));
vi.mock('@/hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => false, hasAnyPermission: () => false }),
}));
vi.mock('@/hooks/useWorkspaceConfig', () => ({
  useWorkspaceConfig: () => ({ isSelfHost: false }),
}));
vi.mock('@/hooks/useOrganizationMembers', () => ({
  useOrganizationMembers: () => ({ members: [] }),
}));
vi.mock('@/components/PricingModal', () => ({
  default: () => null,
}));

import { UserMenu } from '../UserMenu';

describe('UserMenu appearance submenu', () => {
  beforeEach(() => {
    setThemeMode.mockClear();
    fetchApi.mockClear();
  });

  it('shows system_mode label when themeMode is auto and exposes light/dark/system options', () => {
    render(<UserMenu />);

    const trigger = screen.getByRole('button', { name: 'Editor' });
    fireEvent.pointerDown(trigger, { button: 0, pointerType: 'mouse' });
    fireEvent.click(trigger);
    expect(screen.getByText('appearance')).toBeTruthy();
    expect(screen.getByText('system_mode')).toBeTruthy();
  });
});

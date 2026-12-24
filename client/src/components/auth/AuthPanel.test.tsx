/** @vitest-environment jsdom */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
const replace = vi.fn();
const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push }),
  useSearchParams: () => new URLSearchParams('next=/dashboards'),
}));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('@/components/auth/TelegramLoginButton', () => ({
  TelegramLoginButton: ({ next }: { next: string }) => <span data-testid="telegram-next">{next}</span>,
}));
vi.mock('@/components/auth/PasswordStrengthMeter', () => ({ PasswordStrengthMeter: () => null }));

const login = vi.fn(async () => undefined);
const state = {
  login,
  signup: vi.fn(),
  forgotPassword: vi.fn(),
  actionLoading: false,
  isAuthenticated: true, // a trial guest opening the modal is signed in already
  authLoading: false,
  loginError: null,
  clearLoginError: vi.fn(),
  init: vi.fn(),
  logout: vi.fn(),
};
vi.mock('@/stores/useAuthStore', () => {
  const hook = () => state;
  hook.getState = () => state;
  return { useAuthStore: hook };
});

vi.mock('@/utils/api', () => ({ fetchApi: vi.fn(), ApiError: class ApiError extends Error {} }));

import { AuthPanel, loginErrorKey } from './AuthPanel';

describe('AuthPanel as a modal', () => {
  const assign = vi.fn();
  beforeEach(() => {
    vi.stubGlobal('location', { ...window.location, assign, search: '', href: 'http://localhost/chat' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('stays open for a signed-in guest and lands on its own destination, not the page’s ?next=', async () => {
    render(<AuthPanel variant="modal" next="/keep-workspace" />);
    expect(replace).not.toHaveBeenCalled();
    expect(screen.getByTestId('telegram-next').textContent).toBe('/keep-workspace');
    fireEvent.change(screen.getByLabelText('email'), { target: { value: 'ana@example.org' } });
    fireEvent.change(screen.getByLabelText('password'), { target: { value: 'secret-pass' } });
    fireEvent.click(screen.getByRole('button', { name: 'sign_in' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/keep-workspace'));
    expect(login).toHaveBeenCalledWith('ana@example.org', 'secret-pass');
    expect(push).not.toHaveBeenCalled();
  });

  it('refuses a destination on another site', () => {
    render(<AuthPanel variant="modal" next="//evil.example/x" />);
    expect(screen.getByTestId('telegram-next').textContent).not.toContain('evil');
  });

  it('the page still leaves for ?next= once signed in', () => {
    render(<AuthPanel variant="page" />);
    expect(replace).toHaveBeenCalledWith('/dashboards');
  });

  it('a wrong password is not reported as a malformed email address', async () => {
    login.mockRejectedValueOnce(new Error('Invalid email or password'));
    render(<AuthPanel variant="modal" next="/chat" />);
    fireEvent.change(screen.getByLabelText('email'), { target: { value: 'ana@example.org' } });
    fireEvent.change(screen.getByLabelText('password'), { target: { value: 'wrong-pass' } });
    fireEvent.click(screen.getByRole('button', { name: 'sign_in' }));
    await waitFor(() => expect(login).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText('email_invalid')).toBeNull();
    expect(loginErrorKey('Invalid email or password', false)).toBe('login_wrong_credentials');
  });
});

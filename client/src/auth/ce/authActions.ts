import { raiseIfTwoFactor } from '@/auth/twoFactor';
import type { AuthActions, SignupResult } from '@/auth/types';
import { setCeBearerToken, clearCeBearerToken } from '@/auth/ce/bearerToken';
import { parseAuthResponseError } from '@/auth/parseAuthResponseError';
import { clearLocalStorageOnLogout } from '@/utils/resetWorkspaceScope';
import { takeHumanToken } from '@/lib/auth/humanCheck';

type AuthJson = {
  two_factor_required?: boolean;
  login_token?: string | null;
  detail?: string | { message?: string };
  message?: string;
  error?: string;
  details?: Array<{ loc?: (string | number)[]; msg?: string }>;
  access_token?: string;
  is_verified?: boolean;
};

async function readAuthJson(res: Response): Promise<AuthJson> {
  try {
    return (await res.json()) as AuthJson;
  } catch {
    return {};
  }
}

export const ceAuthActions: AuthActions = {
  async login(email: string, password: string): Promise<void> {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, captcha_token: takeHumanToken() }),
      credentials: 'include',
    });
    const data = await readAuthJson(res);
    if (!res.ok) {
      throw new Error(parseAuthResponseError(res.status, data));
    }
    raiseIfTwoFactor(data);
    if (data.access_token) setCeBearerToken(data.access_token);
  },

  async signup(email: string, username: string, password: string): Promise<SignupResult> {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, username, password, captcha_token: takeHumanToken() }),
      credentials: 'include',
    });
    const data = await readAuthJson(res);
    if (!res.ok) {
      throw new Error(parseAuthResponseError(res.status, data));
    }
    if (data.access_token) setCeBearerToken(data.access_token);
    
    const isVerified = data.is_verified ?? true;
    return { 
      success: true, 
      is_verified: isVerified, 
      message: isVerified 
        ? 'Account created successfully!'
        : 'Check your email to confirm your account.'
    };
  },

  async forgotPassword(email: string): Promise<string | undefined> {
    const res = await fetch('/api/auth/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ email, captcha_token: takeHumanToken() }),
    });
    const data = await readAuthJson(res);
    if (!res.ok) {
      throw new Error(parseAuthResponseError(res.status, data));
    }
    return data.message;
  },

  async logout(): Promise<void> {
    clearCeBearerToken();
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
    } finally {
      clearCeBearerToken();
      clearLocalStorageOnLogout();
    }
  },
};

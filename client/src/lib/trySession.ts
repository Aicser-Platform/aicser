import { getCeBearerToken } from '@/auth/ce/bearerToken';

/**
 * Whether this browser is already signed in to a real account (not a trial). Starting a trial would sign it in as a
 * guest instead, so such a person goes to their own workspace. Unknown (offline, server error): not signed in.
 */
export async function signedInAccount(): Promise<boolean> {
  try {
    const token = getCeBearerToken();
    const response = await fetch('/api/sandbox/status', {
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
    if (!response.ok) return false;
    const status = (await response.json().catch(() => ({}))) as { sandbox?: boolean };
    return status.sandbox === false;
  } catch {
    return false;
  }
}

/** Ways to sign in to this account, and bringing another account into it (server: authentication/account_links.py). */
import { ApiError, fetchApi } from '@/utils/api';

export type WayKind = 'password' | 'email_or_google' | 'organization' | 'linked' | 'telegram';

export type Way = {
  kind: WayKind;
  label: string;
  removable?: boolean;
  /** Linked accounts: their id and how they sign in. */
  id?: string;
  method?: 'password' | 'email_or_google' | 'organization' | 'telegram';
  /** Telegram waiting for an admin. */
  waiting?: boolean;
};

export type WaysIn = { ways: Way[]; passkeys: number; passkey_removable: boolean; count: number };

export type MergePreview =
  | { same_account: true }
  | {
      same_account?: false;
      keep: string;
      bring: string;
      workspaces: number;
      items: number;
      passkeys: number;
      telegram: 'moved' | 'released' | null;
      two_step: boolean;
      sign_in_again: boolean;
    };

export const MERGE_PATH = '/account-merge';

export async function waysIn(): Promise<WaysIn> {
  return fetchApi<WaysIn>('/api/auth/sign-in-methods');
}

export async function unlinkTelegram(): Promise<void> {
  await fetchApi('/api/auth/sign-in-methods/telegram', { method: 'DELETE' });
}

export async function unlinkAccount(id: string): Promise<void> {
  await fetchApi(`/api/auth/sign-in-methods/linked/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function startMerge(): Promise<string> {
  return (await fetchApi<{ ticket: string }>('/api/auth/merge/start', { method: 'POST' })).ticket;
}

export async function previewMerge(ticket: string): Promise<MergePreview> {
  return fetchApi<MergePreview>('/api/auth/merge/preview', { method: 'POST', body: JSON.stringify({ ticket }) });
}

export async function confirmMerge(ticket: string): Promise<{ keep: string; telegram: string | null }> {
  return fetchApi('/api/auth/merge/confirm', { method: 'POST', body: JSON.stringify({ ticket }) });
}

/** The server refused because this is the last way in. */
export function isLastWay(error: unknown): boolean {
  return error instanceof ApiError && error.status === 409;
}

import { fetchApi } from '@/utils/api';

export type ShareKind =
  | 'chart'
  | 'dashboard'
  | 'session'
  | 'doc'
  | 'slides'
  | 'video'
  | 'picture'
  | 'app'
  | 'skill';
export type ShareAccess = 'organization' | 'public';

export type ShareLink = {
  id: string;
  slug: string;
  kind: ShareKind;
  resource_id: string;
  title?: string | null;
  access: ShareAccess;
  status: 'active' | 'pending' | 'off';
  live_data: boolean;
  discoverable?: boolean;
  referral_code?: string | null;
  share_path?: string;
  embed_html?: string;
  cta?: { label: string; action: string } | null;
  expires_at?: string | null;
  has_password: boolean;
  allowed_domains: string[];
  view_count: number;
  last_viewed_at?: string | null;
  snapshot_at?: string | null;
  /** While waiting: whether this person can act, and who can. */
  review?: { can_approve: boolean; blocked_reason: 'own_work' | 'not_approver' | null; approvers: string[] } | null;
};

export type ShareLinkSettings = {
  access: ShareAccess;
  live_data: boolean;
  discoverable?: boolean;
  expires_in_days: number | null;
  password?: string;
  clear_password?: boolean;
  allowed_domains: string[];
  snapshot?: Record<string, unknown>;
};

export type DiscoverItem = {
  slug: string;
  kind: ShareKind;
  title?: string | null;
  view_count: number;
  referral_code?: string | null;
  share_path: string;
  cta?: { label: string; action: string } | null;
  updated_at?: string | null;
};

export type ReferralSummary = {
  referral_code: string;
  invite_path: string;
  signed_up: number;
  activated: number;
  reward_credits_earned: number;
  reward_per_activation: number;
};

const ROOT = '/api/share-links';
const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

export const getShareLink = (kind: ShareKind, resourceId: string) =>
  fetchApi<{ link: ShareLink | null }>(`${ROOT}?kind=${kind}&resource_id=${encodeURIComponent(resourceId)}`).then((r) => r.link);

export const saveShareLink = (kind: ShareKind, resourceId: string, title: string, settings: ShareLinkSettings) =>
  fetchApi<{ link: ShareLink }>(ROOT, json('PUT', { kind, resource_id: resourceId, title, ...settings })).then((r) => r.link);

export const turnShareLinkOff = (id: string) =>
  fetchApi<{ link: ShareLink }>(`${ROOT}/${id}/off`, json('POST', {})).then((r) => r.link);

export const turnShareLinkOn = (id: string) =>
  fetchApi<{ link: ShareLink }>(`${ROOT}/${id}/on`, json('POST', {})).then((r) => r.link);

export const approveShareLink = (id: string) => fetchApi(`${ROOT}/${id}/approve`, json('POST', {}));

export const declineShareLink = (id: string, note = '') => fetchApi(`${ROOT}/${id}/decline`, json('POST', { note }));

export const organizationShareLinks = () =>
  fetchApi<{ links: ShareLink[] }>(`${ROOT}/organization`).then((r) => r.links);

export const discoverShareLinks = (kind?: ShareKind, limit = 24) => {
  const qs = new URLSearchParams({ limit: String(limit), ...(kind ? { kind } : {}) }).toString();
  return fetchApi<{ items: DiscoverItem[] }>(`${ROOT}/discover?${qs}`).then((r) => r.items);
};

export const getMyReferral = () => fetchApi<ReferralSummary>(`${ROOT}/referral/me`);

export const claimReferral = (referralCode: string, sourceSlug?: string | null) =>
  fetchApi<{ attributed: boolean; already_recorded?: boolean; reason?: string }>(
    `${ROOT}/referral/claim`,
    json('POST', { referral_code: referralCode, ...(sourceSlug ? { source_slug: sourceSlug } : {}) }),
  );

export const shareUrl = (slug: string, referralCode?: string | null) => {
  const base = `${window.location.origin}/s/${slug}`;
  return referralCode ? `${base}?ref=${encodeURIComponent(referralCode)}` : base;
};

/** The iframe for a website: the same link, without the page's own header. */
export const shareEmbedCode = (slug: string, title: string) =>
  `<iframe src="${shareUrl(slug)}?embed=1" title="${title.replace(/"/g, '&quot;')}" width="100%" height="480" style="border:0" loading="lazy"></iframe>`;

/** Days left, so saving another option doesn't move the end date. */
export function daysLeft(expiresAt?: string | null): number | null {
  if (!expiresAt) return null;
  return Math.max(1, Math.ceil((Date.parse(expiresAt) - Date.now()) / 86_400_000));
}

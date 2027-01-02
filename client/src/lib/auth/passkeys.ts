/**
 * Passkeys (WebAuthn): sign in with a fingerprint, face or device PIN. The server sends options as JSON and checks
 * what the browser answers; here they are turned into and out of the browser's binary form.
 */

import { setCeBearerToken } from '@/auth/ce/bearerToken';
import { parseAuthResponseError } from '@/auth/parseAuthResponseError';
import { fetchApi } from '@/utils/api';

export type Passkey = { id: string; name: string; created_at: string; last_used_at: string | null; synced: boolean };
export type PasskeySignIn = { supabase?: { token_hash: string; email: string }; access_token?: string };

type Json = Record<string, unknown>;

function fromB64url(value: string): ArrayBuffer {
  const b64 = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out.buffer;
}

function toB64url(value: ArrayBuffer | null | undefined): string | undefined {
  if (!value) return undefined;
  const bytes = new Uint8Array(value);
  let raw = '';
  for (const b of bytes) raw += String.fromCharCode(b);
  return btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function passkeysSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.PublicKeyCredential === 'function' && window.isSecureContext;
}

function descriptors(list: unknown): PublicKeyCredentialDescriptor[] | undefined {
  if (!Array.isArray(list)) return undefined;
  return list.map((c: Json) => ({
    type: 'public-key' as const,
    id: fromB64url(String(c.id)),
    transports: c.transports as AuthenticatorTransport[] | undefined,
  }));
}

export function creationOptions(json: Json): PublicKeyCredentialCreationOptions {
  const user = json.user as Json;
  return {
    ...(json as unknown as PublicKeyCredentialCreationOptions),
    challenge: fromB64url(String(json.challenge)),
    user: { ...(user as unknown as PublicKeyCredentialUserEntity), id: fromB64url(String(user.id)) },
    excludeCredentials: descriptors(json.excludeCredentials),
  };
}

export function requestOptions(json: Json): PublicKeyCredentialRequestOptions {
  return {
    ...(json as unknown as PublicKeyCredentialRequestOptions),
    challenge: fromB64url(String(json.challenge)),
    allowCredentials: descriptors(json.allowCredentials),
  };
}

export function credentialJson(credential: PublicKeyCredential): Json {
  const response = credential.response as AuthenticatorAttestationResponse & AuthenticatorAssertionResponse;
  const body: Json = {
    clientDataJSON: toB64url(response.clientDataJSON),
    ...(response.attestationObject ? { attestationObject: toB64url(response.attestationObject) } : {}),
    ...(response.authenticatorData ? { authenticatorData: toB64url(response.authenticatorData) } : {}),
    ...(response.signature ? { signature: toB64url(response.signature) } : {}),
    ...(response.userHandle ? { userHandle: toB64url(response.userHandle) } : {}),
    ...(typeof response.getTransports === 'function' ? { transports: response.getTransports() } : {}),
  };
  return {
    id: credential.id,
    rawId: toB64url(credential.rawId),
    type: credential.type,
    response: body,
    clientExtensionResults: credential.getClientExtensionResults?.() ?? {},
    authenticatorAttachment: credential.authenticatorAttachment ?? undefined,
  };
}

/** Calls made before anyone is signed in. */
async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/auth/passkeys${path}`, {
    credentials: 'include',
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(parseAuthResponseError(res.status === 401 ? 400 : res.status, data));
  return data as T;
}

/** The person closed the browser's passkey prompt: no error to show. */
export function passkeyCancelled(error: unknown): boolean {
  return error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'AbortError');
}

export async function signInWithPasskey(): Promise<PasskeySignIn> {
  const { challenge_id, options } = await call<{ challenge_id: string; options: Json }>('/login/options', {
    method: 'POST',
  });
  const credential = (await navigator.credentials.get({ publicKey: requestOptions(options) })) as PublicKeyCredential;
  const result = await call<PasskeySignIn>('/login/verify', {
    method: 'POST',
    body: JSON.stringify({ challenge_id, credential: credentialJson(credential) }),
  });
  if (result.access_token) setCeBearerToken(result.access_token);
  return result;
}

export async function listPasskeys(): Promise<Passkey[]> {
  return ((await fetchApi('/api/auth/passkeys')) as { passkeys: Passkey[] }).passkeys;
}

export async function addPasskey(name?: string): Promise<{ id: string; name: string }> {
  const { challenge_id, options } = (await fetchApi('/api/auth/passkeys/register/options', {
    method: 'POST',
    body: '{}',
  })) as { challenge_id: string; options: Json };
  const credential = (await navigator.credentials.create({ publicKey: creationOptions(options) })) as PublicKeyCredential;
  return (await fetchApi('/api/auth/passkeys/register/verify', {
    method: 'POST',
    body: JSON.stringify({ challenge_id, credential: credentialJson(credential), name }),
  })) as { id: string; name: string };
}

export async function renamePasskey(id: string, name: string): Promise<void> {
  await fetchApi(`/api/auth/passkeys/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ name }) });
}

export async function removePasskey(id: string): Promise<void> {
  await fetchApi(`/api/auth/passkeys/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

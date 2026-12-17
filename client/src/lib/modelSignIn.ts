/**
 * Signing in to an AI provider instead of pasting a key (server: ai/services/provider_signin.py).
 * OpenRouter: its PKCE sign-in for apps. Google Cloud: Google sign-in for Vertex AI. Both return to
 * /settings/model-signin, which finishes the sign-in and goes back to Settings › AI setup.
 */
import { fetchApi } from '@/utils/api';

export const SIGNIN_KEY = 'aicser_model_signin';
export const VERTEX_PENDING_KEY = 'aicser_vertex_signin';
export const RETURN_PATH = '/settings/model-signin';

const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export async function startOpenRouterSignIn(): Promise<void> {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  sessionStorage.setItem(SIGNIN_KEY, JSON.stringify({ provider: 'openrouter', verifier }));
  const back = `${window.location.origin}${RETURN_PATH}`;
  window.location.assign(`https://openrouter.ai/auth?callback_url=${encodeURIComponent(back)}&code_challenge=${challenge}&code_challenge_method=S256`);
}

export async function startGoogleSignIn(): Promise<void> {
  const { url } = await fetchApi<{ url: string }>('ai/provider-signin/google');
  sessionStorage.setItem(SIGNIN_KEY, JSON.stringify({ provider: 'google' }));
  window.location.assign(url);
}

export interface VertexPending { signin: string; projects: { id: string; name: string }[] }

export function takeVertexPending(): VertexPending | null {
  try {
    const raw = sessionStorage.getItem(VERTEX_PENDING_KEY);
    return raw ? (JSON.parse(raw) as VertexPending) : null;
  } catch {
    return null;
  }
}

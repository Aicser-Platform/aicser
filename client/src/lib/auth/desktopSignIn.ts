/** What the desktop app sent to /desktop-sign-in: its loopback address and PKCE challenge, or null if malformed. */

const REDIRECT = /^http:\/\/127\.0\.0\.1:(\d{2,5})\/auth\/callback$/;
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;

export function desktopRequest(params: { get(name: string): string | null } | null): { redirect: string; challenge: string } | null {
  const redirect = params?.get('redirect_uri') ?? '';
  const challenge = params?.get('code_challenge') ?? '';
  const port = Number(REDIRECT.exec(redirect)?.[1] ?? 0);
  if (port < 1024 || port > 65535 || !CHALLENGE.test(challenge)) return null;
  return { redirect, challenge };
}

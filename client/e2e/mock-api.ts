import type { Page, Route } from '@playwright/test';

/**
 * A made-up organization for specs that check a page's behaviour, not the server: every API call the page makes is
 * answered here, in the browser. Nothing signs in, and no real organization's data is read or changed.
 */

const ORG = { id: 'org-e2e', name: 'Test organization', slug: 'test-organization', role: 'owner', plan_type: 'enterprise' };
const PROJECT = { id: 'prj-e2e', name: 'Test project', organization_id: ORG.id, is_default: true };

/** Any cookie passes the page guard (src/proxy.ts only checks that there is one); the server never sees it. */
export function mockSession(baseURL: string) {
  return {
    cookies: [
      { name: 'auth_token', value: 'e2e-mock', domain: new URL(baseURL).hostname, path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' as const },
    ],
    origins: [
      {
        origin: new URL(baseURL).origin,
        localStorage: [
          { name: 'organization-storage', value: JSON.stringify({ state: { currentOrganization: ORG }, version: 0 }) },
          { name: 'project-storage', value: JSON.stringify({ state: { currentProjectId: PROJECT.id, currentProject: PROJECT }, version: 0 }) },
        ],
      },
    ],
  };
}

type Answer = unknown | ((request: { url: URL; body: unknown }) => unknown);
/** "METHOD /path" (after /api, query left out) → the JSON to answer with. */
export type Answers = Record<string, Answer>;

const SHELL: Answers = {
  'GET /auth/me': { id: 1, user_id: 'user-e2e', email: 'e2e@example.com', username: 'e2e', first_name: 'Test' },
  'GET /organizations': { organizations: [ORG] },
  'GET /organizations/me': ORG,
  [`GET /projects/organization/${ORG.id}`]: { projects: [PROJECT] },
  'GET /pricing/features': { success: true, features: { lakehouse: true, catalog: true, platform_services: true, streaming: true } },
};

export type Calls = { key: string; body: unknown }[];

/** Answers the page's API calls; returns those that were made, newest last. Calls without an answer get a 404. */
export async function mockApi(page: Page, answers: Answers): Promise<Calls> {
  const calls: Calls = [];
  const all = { ...SHELL, ...answers };
  const handle = async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    // The interface texts: the same files for everyone.
    if (url.pathname.startsWith('/api/locales/')) return route.continue();
    const path = url.pathname.replace(/^\/api(\/v1)?(?=\/)/, '').replace(/\/$/, '');
    const key = `${request.method()} ${path}`;
    let body: unknown = null;
    try {
      body = request.postDataJSON();
    } catch {
      body = request.postData();
    }
    calls.push({ key, body });
    if (!(key in all)) return route.fulfill({ status: 404, json: { detail: 'Not mocked' } });
    const answer = all[key];
    return route.fulfill({ json: typeof answer === 'function' ? answer({ url, body }) : answer });
  };
  await page.route((url) => url.pathname.startsWith('/api/'), handle);
  await page.route((url) => url.pathname.startsWith('/socket.io'), (route) => route.abort());
  return calls;
}

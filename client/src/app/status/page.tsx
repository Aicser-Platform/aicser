/** The service's status: each part now, 90 days of daily uptime, and incidents. Public, rendered on the server and
 * refreshed every 30 seconds (server: src/shared/status_page.py). */
import type { Metadata } from 'next';
import { getBackendUrlForApi } from '@/utils/backendUrl';
import { pageWords, fill } from '@/lib/publicPagesApi';
import '../p/public-page.css';
import { UiText } from '@/lib/i18n/uiText';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: { absolute: 'Aicser status' }, robots: { index: true } };

type Status = {
  overall: 'up' | 'degraded' | 'down' | 'unknown'; checked_at?: string | null;
  components: { name: string; state: string; ms: number | null; uptime: number | null; days: { day: string; uptime: number | null }[] }[];
  incidents: { component: string; started_at: string; resolved_at: string | null; minutes: number }[];
};

const COLOR: Record<string, string> = { up: '#16a34a', degraded: '#d97706', down: '#dc2626', unknown: '#9ca3af' };

async function load(): Promise<Status | null> {
  try {
    const res = await fetch(`${getBackendUrlForApi()}/status`, { cache: 'no-store' });
    return res.ok ? ((await res.json()) as Status) : null;
  } catch {
    return null;
  }
}

function dayColor(u: number | null) {
  if (u == null) return COLOR.unknown;
  return u >= 99.9 ? COLOR.up : u >= 99 ? '#84cc16' : u >= 95 ? COLOR.degraded : COLOR.down;
}

export default async function StatusPage() {
  const [s, words] = await Promise.all([load(), pageWords()]);
  const overall = s?.overall ?? 'unknown';
  return (
    <div className="pp">
      <meta httpEquiv="refresh" content="30" />
      <header className="pp-top"><div className="pp-wrap pp-narrow"><span className="pp-site"><UiText s="Aicser" /></span>
        <span className="pp-meta">{s?.checked_at ? fill(words.status_checked, { time: new Date(s.checked_at).toUTCString().slice(17, 22) }) : ''}</span></div></header>
      <main className="pp-wrap pp-narrow" style={{ paddingTop: 32, paddingBottom: 48 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 20, borderRadius: 12, background: 'var(--pp-soft)' }}>
          <span aria-hidden style={{ width: 14, height: 14, borderRadius: 99, background: COLOR[overall] }} />
          <h1 style={{ margin: 0, fontSize: 22 }}>{words[`status_overall_${overall}`]}</h1>
        </div>
        <section style={{ marginTop: 32, display: 'flex', flexDirection: 'column', gap: 28 }}>
          {(s?.components ?? []).map((c) => (
            <div key={c.name}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
                <strong>{words[`status_component_${c.name}`] ?? c.name}</strong>
                <span className="pp-meta">
                  <span style={{ color: COLOR[c.state] ?? COLOR.unknown, fontWeight: 600 }}>{words[`status_state_${c.state}`] ?? c.state}</span>
                  {c.uptime != null ? <span>{fill(words.status_uptime, { pct: c.uptime.toFixed(2) })}</span> : null}
                </span>
              </div>
              <div role="img" aria-label={fill(words.status_uptime, { pct: c.uptime?.toFixed(2) ?? '–' })}
                style={{ display: 'flex', gap: 2, marginTop: 8, height: 28 }}>
                {Array.from({ length: 90 }, (_, i) => {
                  const day = new Date(Date.now() - (89 - i) * 86400000).toISOString().slice(0, 10);
                  const d = c.days.find((x) => x.day === day);
                  return <span key={day} title={`${day}: ${d?.uptime != null ? `${d.uptime}%` : '–'}`}
                    style={{ flex: 1, borderRadius: 2, background: dayColor(d?.uptime ?? null), opacity: d ? 1 : 0.35 }} />;
                })}
              </div>
            </div>
          ))}
        </section>
        <section style={{ marginTop: 40 }}>
          <h2 style={{ fontSize: 18 }}>{words.status_incidents}</h2>
          {(s?.incidents ?? []).length ? (
            <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
              {s!.incidents.map((i) => (
                <li key={`${i.component}-${i.started_at}`} className="pp-meta" style={{ display: 'block' }}>
                  <strong style={{ color: 'var(--pp-fg)' }}>{words[`status_component_${i.component}`] ?? i.component}</strong>{' · '}
                  {new Date(i.started_at).toUTCString().slice(5, 22)} <UiText s="UTC ·" /> {i.resolved_at
                    ? fill(words.status_resolved_after, { minutes: i.minutes }) : words.status_ongoing}
                </li>
              ))}
            </ul>
          ) : <p className="pp-meta">{words.status_no_incidents}</p>}
        </section>
      </main>
    </div>
  );
}

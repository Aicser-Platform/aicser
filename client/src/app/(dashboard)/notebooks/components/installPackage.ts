/**
 * `!pip install` in a notebook cell. Pyodide's own packages never get here. In Enterprise, others come from the
 * organisation's approved list, the same files for everyone and for scheduled runs; an admin running the cell is asked
 * whether to approve a new one, and anyone else is told to ask. Without such a list (Community) the browser gets it from PyPI.
 */
import { fetchApi, fetchApiBlob } from '@/utils/api';
import { confirm } from '@/components/aicser-ui/confirm';

type Approved = { name: string; version: string; file: string; requires?: string[] };
export type InstallText = { notApproved: (name: string) => string; title: (name: string) => string; body: string; approve: string };
export type Install = { pypi: true } | { wheels: { file: string; data: string }[]; carried: string[] };

const plain = (name: string) => name.toLowerCase().replace(/[-_.]+/g, '-');

async function base64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

export async function installPackage(spec: string, enterprise: boolean, text: InstallText): Promise<Install> {
  if (!enterprise) return { pypi: true };
  const name = spec.split(/[=<>~!]/)[0];
  const pinned = spec.match(/==([^,]+)$/)?.[1];
  const policy = await fetchApi<{ extra: Approved[]; can_manage?: boolean }>('/api/notebook-runs/packages');
  let extra = policy.extra;
  const approved = extra.some((p) => plain(p.name) === plain(name) && (!pinned || p.version === pinned));
  if (!approved) {
    if (!policy.can_manage) throw new Error(text.notApproved(name));
    const yes = await confirm({ title: text.title(spec), description: text.body, okText: text.approve });
    if (!yes) throw new Error(text.notApproved(name));
    await fetchApi('/api/notebook-runs/packages', { method: 'POST', body: JSON.stringify({ spec }) });
    extra = (await fetchApi<{ extra: Approved[] }>('/api/notebook-runs/packages')).extra;
  }
  // The package and what it needs, of what's approved; the rest of its needs are Pyodide's own.
  const byName = new Map(extra.map((p) => [plain(p.name), p]));
  const wanted: Approved[] = [];
  const carried: string[] = [];
  const add = (n: string) => {
    const p = byName.get(plain(n));
    if (!p) {
      carried.push(n);
      return;
    }
    if (wanted.includes(p)) return;
    wanted.push(p);
    for (const r of p.requires ?? []) add(r.split(/[\s=<>~!([;]/)[0]);
  };
  add(name);
  return {
    carried,
    wheels: await Promise.all(wanted.map(async (p) => ({
      file: p.file, data: await base64((await fetchApiBlob(`/api/notebook-runs/packages/files/${encodeURIComponent(p.file)}`)).blob),
    }))),
  };
}

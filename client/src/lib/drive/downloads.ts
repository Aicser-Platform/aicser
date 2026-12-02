import { documentToDocx } from '@/lib/docs/toDocx';
import { documentStore } from '@/lib/docs/model';
import { presentationStore } from '@/lib/slides/model';
import { presentationToPptx } from '@/lib/slides/toPptx';
import { useOrganizationStore } from '@/stores/useOrganizationStore';
import { fetchApi, fetchApiBlob } from '@/utils/api';
import type { DriveFile } from './api';

const enc = encodeURIComponent;

const MIME: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ipynb: 'application/x-ipynb+json',
  sql: 'application/sql',
  json: 'application/json',
  yaml: 'application/yaml',
  zip: 'application/zip',
};

/** A file name every operating system accepts. */
export function safeName(name: string, ext: string): string {
  const base = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '') || 'Untitled';
  return `${base.slice(0, 120)}.${ext}`;
}

export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const text = (body: string, ext: string) => new Blob([body], { type: MIME[ext] ?? 'text/plain' });
const json = (value: unknown) => text(`${JSON.stringify(value, null, 2)}\n`, 'json');

/** What a definition download leaves out: the server's bookkeeping and anything secret-looking. */
const DROP = new Set(['is_owner', 'role', 'usageCount', 'lastOpenedAt', 'isFavorite', 'access', 'channels']);
export function definition(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(definition);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([k]) => !DROP.has(k) && !/secret|token|password|credential/i.test(k))
        .map(([k, v]) => [k, definition(v)])
    );
  }
  return value;
}

async function savedQuerySql(file: DriveFile, projectId: string | null): Promise<string> {
  const qs = new URLSearchParams();
  const org = useOrganizationStore.getState().currentOrganization?.id;
  if (org) qs.set('organization_id', String(org));
  if (projectId) qs.set('project_id', projectId);
  const res = await fetchApi<{ items?: { id: string | number; name?: string; sql?: string }[] }>(
    `/api/queries/saved-queries?${qs.toString()}`
  );
  const row = (res.items ?? []).find((q) => String(q.id) === file.id);
  if (!row) throw new Error('That query is no longer there.');
  return `-- ${file.name}\n${(row.sql ?? '').trim()}\n`;
}

/** The file as a standard file: what Word, Excel, PowerPoint, Jupyter or any editor opens. */
async function build(file: DriveFile, projectId: string | null): Promise<{ blob: Blob; ext: string }> {
  const id = enc(file.id);
  switch (file.type) {
    case 'doc': {
      const { summary, body } = await documentStore.get(file.id);
      const bytes = await documentToDocx(summary.title, body.content, body.page);
      return { blob: new Blob([bytes as BlobPart], { type: MIME.docx }), ext: 'docx' };
    }
    case 'slides': {
      const { summary, body } = await presentationStore.get(file.id);
      const bytes = await presentationToPptx(summary.title, body);
      return { blob: new Blob([bytes as BlobPart], { type: MIME.pptx }), ext: 'pptx' };
    }
    case 'sheet':
      return { blob: (await fetchApiBlob(`/api/workbooks/${id}/export.xlsx`)).blob, ext: 'xlsx' };
    case 'notebook':
      return { blob: text(JSON.stringify(await fetchApi(`/api/notebooks/${id}/export`), null, 1), 'ipynb'), ext: 'ipynb' };
    case 'query':
      return { blob: text(await savedQuerySql(file, projectId), 'sql'), ext: 'sql' };
    case 'app':
      return { blob: (await fetchApiBlob(`/api/apps/${id}/export`)).blob, ext: 'zip' };
    case 'pipeline': {
      const res = await fetchApi<{ yaml?: string | null }>(`/api/pipelines/${id}/yaml`);
      if (!res.yaml) throw new Error('This pipeline has no saved definition yet.');
      return { blob: text(res.yaml, 'yaml'), ext: 'yaml' };
    }
    case 'chart':
      return { blob: json(definition(await fetchApi(`/api/chart/${id}`))), ext: 'json' };
    case 'dashboard':
      return { blob: json(definition(await fetchApi(`/api/dashboards/${id}`))), ext: 'json' };
    case 'recipe':
      return { blob: json(definition(await fetchApi(`/api/prep/recipes/${id}`))), ext: 'json' };
    case 'alert':
      return { blob: json(definition(await fetchApi(`/api/alerts/rules/${id}`))), ext: 'json' };
    case 'model':
      return { blob: json(definition(await fetchApi(`/api/models/${id}/card`))), ext: 'json' };
    case 'decision':
      return { blob: json(definition(await fetchApi(`/api/ai-decisions/definitions/${id}`))), ext: 'json' };
    case 'upload': {
      const qs = projectId ? `?project_id=${enc(projectId)}` : '';
      return { blob: (await fetchApiBlob(`/api/files/${id}/download${qs}`)).blob, ext: extOf(file.name) };
    }
    case 'recording': {
      const { blob } = await fetchApiBlob(`/api/recordings/${id}/download`);
      return { blob, ext: blob.type.includes('mp4') ? 'mp4' : 'webm' };
    }
    case 'knowledge':
      return { blob: (await fetchApiBlob(`/knowledge/documents/${id}/download`)).blob, ext: extOf(file.name) };
  }
}

/** An uploaded file keeps its own extension. */
const extOf = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : 'bin');

export async function downloadFile(file: DriveFile, projectId: string | null): Promise<void> {
  const { blob, ext } = await build(file, projectId);
  const own = file.type === 'upload' || file.type === 'knowledge';
  saveBlob(blob, own ? file.name : safeName(file.name, ext));
}

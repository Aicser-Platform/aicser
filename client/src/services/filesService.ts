import { fetchApi, fetchApiBlob } from '@/utils/api';

/** Uploaded files, extraction templates and readings (server: src/modules/files). */

export type FileLane = 'data' | 'document' | 'form' | 'other';
export type FileStatus = 'queued' | 'processing' | 'ready' | 'needs_review' | 'failed';

export interface WorkspaceFile {
  id: string;
  name: string;
  ext: string;
  mime: string | null;
  size: number;
  kind: FileLane | null;
  kind_chosen_by: 'triage' | 'person' | null;
  doc_type: string | null;
  status: FileStatus;
  detail: {
    reason?: string;
    pages?: number;
    title?: string;
    summary?: string;
    language?: string;
    ocr?: { engine?: string; confidence?: number };
    suggest_starter?: string | null;
    kept_out_of_search?: boolean;
    no_dataset?: boolean;
  };
  links: { data_source_id?: string; knowledge_document_id?: string; knowledge_source_id?: string; extraction_id?: string };
  template_id: string | null;
  error: string | null;
  folder_id: string | null;
  is_owner: boolean;
  created_at: string | null;
  updated_at: string | null;
  duplicate?: boolean;
  extraction?: { id: string; status: ExtractionStatus; confidence: number | null };
}

export type FieldType =
  | 'text' | 'long_text' | 'integer' | 'number' | 'money' | 'percent' | 'boolean' | 'date' | 'datetime' | 'choice'
  | 'email' | 'phone' | 'url';

export interface TemplateField {
  name: string;
  label?: string;
  type: FieldType;
  required?: boolean;
  hint?: string;
  choices?: string[];
}

export interface ExtractionTemplate {
  id: string;
  name: string;
  doc_type: string;
  description: string | null;
  instructions: string;
  fields: TemplateField[];
  line_items: { name?: string; label?: string; fields?: TemplateField[] };
  checks: { expr: string; message?: string }[];
  review_below: number;
  sensitive: boolean;
  starter: string | null;
  destination: { app_id?: string; entity?: string };
  version: number;
  waiting?: number;
  reviewed?: number;
  accuracy?: Record<string, number>;
}

export interface Starter {
  key: string;
  name: string;
  doc_type: string;
  description: string | null;
  sensitive: boolean;
  fields: string[];
}

export interface AssistantPackage {
  key: string;
  name: string;
  description: string;
  starter: string;
  template_id: string | null;
  app_id: string | null;
}

export type ExtractionStatus = 'queued' | 'running' | 'needs_review' | 'approved' | 'rejected' | 'failed';

export interface Extraction {
  id: string;
  status: ExtractionStatus;
  confidence: number | null;
  values: Record<string, unknown>;
  evidence: Record<string, { confidence: number; page: number | null; quote: string | null; grounded?: boolean; check_failed?: boolean }>;
  checks: { expr: string; message: string; ok: boolean | null; detail?: string }[];
  corrected: Record<string, unknown>;
  output: { app_id?: string; record_id?: string };
  error: string | null;
  masked: boolean;
  file: { id: string; name: string; ext: string; doc_type: string | null } | null;
  template: ExtractionTemplate | null;
  created_at: string | null;
}

const q = (projectId: string | null, extra: Record<string, string> = {}) => {
  const qs = new URLSearchParams(extra);
  if (projectId) qs.set('project_id', projectId);
  const s = qs.toString();
  return s ? `?${s}` : '';
};

/** An upload in the bin (deleted on the web, in Aicser Desktop or from a file manager). */
export type DeletedFile = { id: string; name: string; ext: string; size: number; folder_id: string | null; deleted_at: string | null; mine: boolean };

export const filesService = {
  upload(files: File[], projectId: string | null, folderId?: string | null, kind?: FileLane): Promise<{ items: (WorkspaceFile & { error?: string })[] }> {
    const form = new FormData();
    files.forEach((f) => form.append('files', f, f.name));
    if (projectId) form.append('project_id', projectId);
    if (folderId) form.append('folder_id', folderId);
    if (kind) form.append('kind', kind);
    return fetchApi('/api/files', { method: 'POST', body: form });
  },
  list: (projectId: string | null, filters: Record<string, string> = {}) =>
    fetchApi<{ items: WorkspaceFile[] }>(`/api/files${q(projectId, filters)}`),
  get: (id: string, projectId: string | null) => fetchApi<WorkspaceFile>(`/api/files/${encodeURIComponent(id)}${q(projectId)}`),
  update: (id: string, projectId: string | null, body: { name?: string; kind?: FileLane; doc_type?: string }) =>
    fetchApi<WorkspaceFile>(`/api/files/${encodeURIComponent(id)}${q(projectId)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  reprocess: (id: string, projectId: string | null) =>
    fetchApi<WorkspaceFile>(`/api/files/${encodeURIComponent(id)}/reprocess${q(projectId)}`, { method: 'POST' }),
  remove: (id: string, projectId: string | null) =>
    fetchApi(`/api/files/${encodeURIComponent(id)}${q(projectId)}`, { method: 'DELETE' }),
  /** Uploads in the bin, newest first. */
  bin: (projectId: string | null) =>
    fetchApi<{ items: DeletedFile[] }>(`/api/files/bin${q(projectId)}`),
  restore: (id: string, projectId: string | null) =>
    fetchApi(`/api/files/${encodeURIComponent(id)}/restore${q(projectId)}`, { method: 'POST' }),
  original: (id: string, projectId: string | null, inline = false) =>
    fetchApiBlob(`/api/files/${encodeURIComponent(id)}/download${q(projectId, inline ? { inline: 'true' } : {})}`),
  extract: (id: string, projectId: string | null, body: { template_id?: string; starter?: string }) =>
    fetchApi<{ extraction_id: string; template: ExtractionTemplate }>(
      `/api/files/${encodeURIComponent(id)}/extract${q(projectId)}`, { method: 'POST', body: JSON.stringify(body) }),
  starters: () => fetchApi<{ items: Starter[] }>('/api/files/templates/starters'),
  createTemplate: (projectId: string | null, body: { starter?: string; name?: string }) =>
    fetchApi<ExtractionTemplate>(`/api/files/templates${q(projectId)}`, { method: 'POST', body: JSON.stringify(body) }),
  templates: (projectId: string | null) => fetchApi<{ items: ExtractionTemplate[] }>(`/api/files/templates${q(projectId)}`),
  template: (id: string, projectId: string | null) =>
    fetchApi<ExtractionTemplate>(`/api/files/templates/${encodeURIComponent(id)}${q(projectId)}`),
  saveTemplate: (id: string, projectId: string | null, body: Partial<ExtractionTemplate>) =>
    fetchApi<ExtractionTemplate>(`/api/files/templates/${encodeURIComponent(id)}${q(projectId)}`, {
      method: 'PUT', body: JSON.stringify(body) }),
  inboxAddress: (projectId: string | null) =>
    fetchApi<{ address: string | null; configured: boolean }>(`/api/files/inbox-address${q(projectId)}`),
  packages: (projectId: string | null) =>
    fetchApi<{ items: AssistantPackage[] }>(`/api/files/packages${q(projectId)}`),
  setUpPackage: (key: string, projectId: string | null) =>
    fetchApi<{ template: ExtractionTemplate; app_id: string; already: boolean }>(
      `/api/files/packages/${encodeURIComponent(key)}${q(projectId)}`, { method: 'POST' }),
  extractions: (projectId: string | null, filters: Record<string, string> = {}) =>
    fetchApi<{ items: Extraction[] }>(`/api/files/extractions${q(projectId, filters)}`),
  extraction: (id: string, projectId: string | null) =>
    fetchApi<Extraction>(`/api/files/extractions/${encodeURIComponent(id)}${q(projectId)}`),
  review: (id: string, projectId: string | null, body: { decision: 'approve' | 'reject'; values: Record<string, unknown> }) =>
    fetchApi<{ status: ExtractionStatus; output?: { app_id?: string }; collect_error?: string }>(
      `/api/files/extractions/${encodeURIComponent(id)}/review${q(projectId)}`, { method: 'POST', body: JSON.stringify(body) }),
};

/** Office formats open in their editors; everything else goes through Files triage. */
export const opensInEditor = (name: string) => /\.(docx|pptx|xlsx)$/i.test(name);

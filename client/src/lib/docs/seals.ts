import { fetchApi } from '@/utils/api';

export type MarkKind = 'sign' | 'stamp' | 'thumb';

export interface DocumentSeal {
  id: string;
  mark: MarkKind;
  signer_name: string;
  created_at: string | null;
  version: number;
  hash_short: string;
  verified: boolean;
  matches_current: boolean;
  mark_image: string;
  /** The place in the document it was put in; null: on the document as a whole. */
  field_id: string | null;
}

export interface SealList {
  frozen: boolean;
  hash_short: string;
  seals: DocumentSeal[];
}

const BASE = '/api/office-files';

export async function loadSeals(fileId: string): Promise<SealList> {
  return fetchApi<SealList>(`${BASE}/${encodeURIComponent(fileId)}/seals`);
}

export async function applySeal(
  fileId: string, mark: MarkKind, markImage: string, statement: string, disclosure: string, fieldId: string | null, keep: boolean,
): Promise<SealList> {
  return fetchApi<SealList>(`${BASE}/${encodeURIComponent(fileId)}/seals`, {
    method: 'POST',
    body: JSON.stringify({ mark, mark_image: markImage, statement, disclosure, field_id: fieldId, keep }),
  });
}

/** This person's own kept marks. */
export async function loadMyMarks(): Promise<Partial<Record<MarkKind, string>>> {
  return (await fetchApi<{ marks: Partial<Record<MarkKind, string>> }>(`${BASE}/me/marks`)).marks;
}

export async function forgetMyMark(mark: MarkKind): Promise<void> {
  await fetchApi(`${BASE}/me/marks/${mark}`, { method: 'DELETE' });
}

export async function reviseDocument(fileId: string): Promise<void> {
  await fetchApi(`${BASE}/${encodeURIComponent(fileId)}/revise`, { method: 'POST' });
}

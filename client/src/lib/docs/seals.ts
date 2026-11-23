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
  fileId: string, mark: MarkKind, markImage: string, statement: string, disclosure: string,
): Promise<SealList> {
  return fetchApi<SealList>(`${BASE}/${encodeURIComponent(fileId)}/seals`, {
    method: 'POST',
    body: JSON.stringify({ mark, mark_image: markImage, statement, disclosure }),
  });
}

export async function reviseDocument(fileId: string): Promise<void> {
  await fetchApi(`${BASE}/${encodeURIComponent(fileId)}/revise`, { method: 'POST' });
}

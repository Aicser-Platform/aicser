import { fetchApi } from '@/utils/api';
import type { DocumentBody } from '@/lib/docs/model';
import type { DocumentSeal, MarkKind } from '@/lib/docs/seals';

export interface SigningParty {
  id: string;
  position: number;
  name: string;
  email: string;
  kind: 'member' | 'guest';
  mark: MarkKind;
  field_id: string | null;
  status: 'pending' | 'current' | 'signed' | 'declined';
  is_you: boolean;
  declined_reason: string;
  acted_at: string | null;
}

export interface SigningRequest {
  id: string;
  status: 'sent' | 'completed' | 'declined' | 'superseded';
  order: 'sequential' | 'parallel';
  version: number;
  hash_short: string;
  matches_current: boolean;
  sender_name: string;
  disclosure: string;
  sent_at: string | null;
  completed_at: string | null;
  parties: SigningParty[];
  you: { party_id: string; can_act: boolean; mark: MarkKind; field_id: string | null } | null;
}

export interface GuestView {
  title: string;
  text: string;
  body: DocumentBody;
  field_id: string | null;
  seals: Pick<DocumentSeal, 'id' | 'field_id' | 'mark' | 'mark_image' | 'signer_name' | 'created_at'>[];
  hash_short: string;
  status: string;
  your_status: string;
  mark: MarkKind;
  name: string;
  sender_name: string;
  disclosure: string;
  can_act: boolean;
  parties: { name: string; status: string; is_you: boolean }[];
}

const BASE = '/api/office-files';

export async function loadSigning(fileId: string): Promise<SigningRequest | null> {
  const data = await fetchApi<{ request: SigningRequest | null }>(`${BASE}/${encodeURIComponent(fileId)}/signing`);
  return data.request;
}

export async function sendSigning(
  fileId: string,
  parties: { name: string; email: string; mark: MarkKind; field_id: string | null }[],
  order: 'sequential' | 'parallel',
  disclosure: string,
): Promise<SigningRequest> {
  const data = await fetchApi<{ request: SigningRequest }>(`${BASE}/${encodeURIComponent(fileId)}/signing`, {
    method: 'POST',
    body: JSON.stringify({ parties, order, disclosure }),
  });
  return data.request;
}

export async function actSigning(
  fileId: string,
  body: {
    party_id: string;
    decline?: boolean;
    reason?: string;
    mark_image?: string;
    statement?: string;
    disclosure?: string;
    keep?: boolean;
  },
): Promise<SigningRequest> {
  const data = await fetchApi<{ request: SigningRequest }>(`${BASE}/${encodeURIComponent(fileId)}/signing/act`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  return data.request;
}

export async function guestView(token: string): Promise<GuestView> {
  return fetchApi<GuestView>(`${BASE}/signing-guest/${encodeURIComponent(token)}`);
}

export async function guestCode(token: string): Promise<{ sent: boolean; email: string }> {
  return fetchApi(`${BASE}/signing-guest/${encodeURIComponent(token)}/code`, { method: 'POST' });
}

export async function guestAct(
  token: string,
  body: { code: string; decline?: boolean; reason?: string; mark_image?: string; statement?: string; disclosure?: string },
): Promise<{ status: string; your_status: string }> {
  return fetchApi(`${BASE}/signing-guest/${encodeURIComponent(token)}`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

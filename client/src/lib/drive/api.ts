import { fetchApi } from '@/utils/api';
import type { DriveCategory, DriveKind } from './kinds';

/** One file in the Drive (server: src/modules/workspace). */
export interface DriveFile {
  type: DriveKind;
  category: DriveCategory;
  id: string;
  name: string;
  folder_id: string | null;
  updated_at: string | null;
  opened_at: string | null;
  /** true = theirs, false = shared with them, null = the module doesn't say. */
  mine: boolean | null;
  role: string | null;
  detail: string | null;
  open_url: string;
  /** asset_type for filing it in a folder; null = can't be filed (organization-wide). */
  folder_type: string | null;
}

export interface DriveListing {
  files: DriveFile[];
  total: number;
  counts: Partial<Record<DriveKind, number>>;
  /** Kinds this person can use here (the rest aren't on their plan or role). */
  types: DriveKind[];
}

export function listDriveFiles(projectId: string | null): Promise<DriveListing> {
  const qs = new URLSearchParams({ limit: '1000' });
  if (projectId) qs.set('project_id', projectId);
  return fetchApi<DriveListing>(`/api/workspace/files?${qs.toString()}`);
}

/** When it was last touched: opened or edited, whichever is later. */
export const touchedAt = (f: DriveFile): string => [f.opened_at, f.updated_at].filter(Boolean).sort().pop() ?? '';

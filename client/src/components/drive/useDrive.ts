'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { type DriveFile, type DriveListing, listDriveFiles } from '@/lib/drive/api';
import { type Folder, type FolderAsset, folderService } from '@/services/folderService';
import { useProjectStore } from '@/stores/useProjectStore';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The last listing per project, for an instant first paint while the fresh one loads (this tab only). */
const snapshotKey = (projectId: string | null) => `aicser:drive:${projectId ?? 'none'}`;
function readSnapshot(projectId: string | null): DriveListing | undefined {
  try {
    const raw = sessionStorage.getItem(snapshotKey(projectId));
    return raw ? (JSON.parse(raw) as DriveListing) : undefined;
  } catch {
    return undefined;
  }
}
function writeSnapshot(projectId: string | null, data: DriveListing) {
  try {
    sessionStorage.setItem(snapshotKey(projectId), JSON.stringify(data));
  } catch {
    /* storage full or blocked: the page still works */
  }
}

export function useProjectId(): string | null {
  const raw = useProjectStore((s) => s.currentProjectId);
  return raw === null || raw === undefined ? null : String(raw);
}

export function useDrive() {
  const projectId = useProjectId();
  const qc = useQueryClient();
  const filesKey = ['drive-files', projectId];
  const foldersKey = ['drive-folders', projectId];

  const files = useQuery({
    queryKey: filesKey,
    queryFn: async () => {
      const data = await listDriveFiles(projectId);
      writeSnapshot(projectId, data);
      return data;
    },
    initialData: () => readSnapshot(projectId),
    initialDataUpdatedAt: 0, // shown at once, then refreshed
    staleTime: 15_000,
    refetchOnWindowFocus: true,
  });
  const folders = useQuery({
    queryKey: foldersKey,
    queryFn: () => folderService.list(projectId),
    staleTime: 15_000,
  });

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['drive-files'] });
    void qc.invalidateQueries({ queryKey: ['drive-folders'] });
  };

  /** Puts files in a folder at once; puts them back if the server says no. */
  const move = useMutation({
    mutationFn: async ({ items, folderId }: { items: DriveFile[]; folderId: string | null }) => {
      await Promise.all(
        items.filter((f) => f.folder_type).map((f) => folderService.file(f.folder_type as FolderAsset, f.id, folderId, projectId))
      );
    },
    onMutate: async ({ items, folderId }) => {
      await qc.cancelQueries({ queryKey: filesKey });
      const before = qc.getQueryData<DriveListing>(filesKey);
      const ids = new Set(items.map((f) => `${f.type}:${f.id}`));
      if (before) {
        qc.setQueryData<DriveListing>(filesKey, {
          ...before,
          files: before.files.map((f) => (ids.has(`${f.type}:${f.id}`) ? { ...f, folder_id: folderId } : f)),
        });
      }
      return { before };
    },
    onError: (e, _v, ctx) => {
      if (ctx?.before) qc.setQueryData(filesKey, ctx.before);
      toast.error(`Couldn't move: ${message(e)}`);
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: filesKey }),
  });

  const createFolder = useMutation({
    mutationFn: ({ name, parentId }: { name: string; parentId: string | null }) => folderService.create(name, projectId, parentId),
    onSuccess: (f) => qc.setQueryData<Folder[]>(foldersKey, (old) => [...(old ?? []), f]),
    onError: (e) => toast.error(message(e)),
  });

  const renameFolder = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => folderService.rename(id, name, projectId),
    onMutate: ({ id, name }) => {
      const before = qc.getQueryData<Folder[]>(foldersKey);
      qc.setQueryData<Folder[]>(foldersKey, (old) => (old ?? []).map((f) => (f.id === id ? { ...f, name } : f)));
      return { before };
    },
    onError: (e, _v, ctx) => {
      if (ctx?.before) qc.setQueryData(foldersKey, ctx.before);
      toast.error(message(e));
    },
  });

  const moveFolder = useMutation({
    mutationFn: ({ id, parentId }: { id: string; parentId: string | null }) => folderService.move(id, parentId, projectId),
    onMutate: ({ id, parentId }) => {
      const before = qc.getQueryData<Folder[]>(foldersKey);
      qc.setQueryData<Folder[]>(foldersKey, (old) => (old ?? []).map((f) => (f.id === id ? { ...f, parent_id: parentId } : f)));
      return { before };
    },
    onError: (e, _v, ctx) => {
      if (ctx?.before) qc.setQueryData(foldersKey, ctx.before);
      toast.error(message(e));
    },
  });

  /** Deletes a folder (what was in it is kept, unfiled), with Undo that puts everything back. */
  const deleteFolder = useMutation({
    mutationFn: async (folder: Folder) => {
      const all = qc.getQueryData<Folder[]>(foldersKey) ?? [];
      const listing = qc.getQueryData<DriveListing>(filesKey);
      const inside = (listing?.files ?? []).filter((f) => f.folder_id === folder.id);
      const children = all.filter((f) => f.parent_id === folder.id);
      const out = await folderService.remove(folder.id, projectId);
      return { folder, inside, children, binId: out?.bin_id };
    },
    onSuccess: ({ folder, inside, children, binId }) => {
      refresh();
      toast(`Folder "${folder.name}" deleted. Its files are kept.`, {
        action: {
          label: 'Undo',
          onClick: () =>
            void (async () => {
              // The server's folder bin puts it back as it was; older servers: made again here.
              if (binId) {
                await folderService.restore(binId, projectId);
                refresh();
                return;
              }
              const again = await folderService.create(folder.name, projectId, folder.parent_id);
              await Promise.all([
                ...children.map((c) => folderService.move(c.id, again.id, projectId)),
                ...inside
                  .filter((f) => f.folder_type)
                  .map((f) => folderService.file(f.folder_type as FolderAsset, f.id, again.id, projectId)),
              ]);
              refresh();
            })().catch((e: unknown) => toast.error(message(e))),
        },
      });
    },
    onError: (e) => toast.error(message(e)),
  });

  return { projectId, files, folders, refresh, move, createFolder, renameFolder, moveFolder, deleteFolder };
}

'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchApi, fetchApiBlob } from '@/utils/api';
import type { usePythonRuntime, SessionFile } from './usePythonRuntime';

type Kept = { name: string; size: number };
export type NotebookFileRow = {
  name: string;
  size: number;
  /** Stored with the notebook. */
  kept: boolean;
  /** Made or changed by this session's Python, and not stored as it now is. */
  unsaved: boolean;
};

export type FileLoader = () => Promise<Array<{ name: string; data: ArrayBuffer }>>;

const base = (id: string) => `/api/notebooks/${encodeURIComponent(id)}/files`;

/** The kept files beside what's in Python's folder. ``stamps``: when each kept file was put there. */
export function mergeFiles(kept: Kept[], session: SessionFile[], stamps: ReadonlyMap<string, number>): NotebookFileRow[] {
  const rows = new Map<string, NotebookFileRow>();
  for (const k of kept) rows.set(k.name, { name: k.name, size: k.size, kept: true, unsaved: false });
  for (const s of session) {
    const same = rows.has(s.name) && stamps.get(s.name) === s.changed;
    if (!same) rows.set(s.name, { name: s.name, size: s.size, kept: rows.has(s.name), unsaved: true });
  }
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** The kept files' bytes, for a Python session that is starting. */
export async function keptFiles(notebookId: string): Promise<Array<{ name: string; data: ArrayBuffer }>> {
  const { files } = await fetchApi<{ files: Kept[] }>(base(notebookId));
  return Promise.all(files.map(async (f) => ({
    name: f.name, data: await (await fetchApiBlob(`${base(notebookId)}/${encodeURIComponent(f.name)}`)).blob.arrayBuffer(),
  })));
}

/** Files a notebook's Python opens by name: kept on the server with the notebook, plus what its code writes. */
export function useNotebookFiles(notebookId: string, py: ReturnType<typeof usePythonRuntime>, canEdit: boolean) {
  const [kept, setKept] = useState<Kept[]>([]);
  const [uploading, setUploading] = useState(false);
  const pyRef = useRef(py);
  pyRef.current = py;

  const reload = useCallback(async () => {
    try {
      setKept((await fetchApi<{ files: Kept[] }>(base(notebookId))).files);
    } catch {
      /* the list is a convenience; the notebook works without it */
    }
  }, [notebookId]);
  useEffect(() => { void reload(); }, [reload]);

  const files = useMemo(() => mergeFiles(kept, py.files, py.fileStamps), [kept, py.files, py.fileStamps]);

  const store = useCallback(async (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return fetchApi<Kept>(base(notebookId), { method: 'POST', body: form });
  }, [notebookId]);

  const upload = useCallback(async (list: File[]) => {
    setUploading(true);
    try {
      for (const file of list) {
        // Someone who can't edit the notebook still gets the file in their own session.
        const name = canEdit ? (await store(file)).name : file.name;
        if (!canEdit) await pyRef.current.start();
        if (!canEdit || pyRef.current.running) await pyRef.current.putFile(name, await file.arrayBuffer(), canEdit);
      }
    } finally {
      setUploading(false);
      await reload();
    }
  }, [canEdit, reload, store]);

  const bytes = useCallback(async (f: NotebookFileRow): Promise<Blob> => {
    if (f.unsaved) return new Blob([(await pyRef.current.readFile(f.name)) as BlobPart]);
    return (await fetchApiBlob(`${base(notebookId)}/${encodeURIComponent(f.name)}`)).blob;
  }, [notebookId]);

  const keep = useCallback(async (f: NotebookFileRow) => {
    const data = await bytes(f);
    const saved = await store(new File([data], f.name));
    await pyRef.current.putFile(saved.name, await data.arrayBuffer(), true);
    await reload();
  }, [bytes, reload, store]);

  const remove = useCallback(async (f: NotebookFileRow) => {
    if (f.kept) await fetchApi(`${base(notebookId)}/${encodeURIComponent(f.name)}`, { method: 'DELETE' });
    if (pyRef.current.running) await pyRef.current.deleteFile(f.name);
    await reload();
  }, [notebookId, reload]);

  return { files, uploading, upload, bytes, keep, remove };
}

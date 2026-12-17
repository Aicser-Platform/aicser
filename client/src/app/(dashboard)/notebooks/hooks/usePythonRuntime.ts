'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchApi, fetchApiBlob } from '@/utils/api';
import type { Control } from '../components/CellControls';
import type { FileLoader } from './useNotebookFiles';

/** Pyodide release served from jsDelivr by default; set NEXT_PUBLIC_PYODIDE_URL to self-host
 * it (for air-gapped installs) — the folder that holds pyodide.js, ending in a slash. */
const PYODIDE_URL = process.env.NEXT_PUBLIC_PYODIDE_URL || 'https://cdn.jsdelivr.net/pyodide/v0.28.3/full/';

export type Frame = { columns: string[]; rows: unknown[][]; row_count?: number };
export type FrameInfo = { name: string; rows: number; columns: string[] };
export type PythonRun = {
  stdout: string;
  result: ({ kind: 'table' } & Frame) | { kind: 'text'; text: string } | null;
  images: string[];
  /** What display() and rich objects (Plotly, Altair…) showed. */
  html?: string;
  duration_ms: number;
  frames: FrameInfo[];
  /** Controls (ipywidgets) the cell shows. */
  controls?: Control[];
};
export type Variable = { name: string; kind: string; about: string };
export type SessionFile = { name: string; size: number; changed: number };
/** What a name in the session is, for the editor's hints. */
export type About = { name: string; kind: string; call?: string; params?: string[]; value?: string; doc?: string };

type Pending = { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void; onText?: (text: string) => void };
export type SourceInfo = { id: string; name: string; type?: string };
/** Does one allowed thing for aicser.* on the viewer's behalf (a query, a model or decision
 * call) and returns a JSON-serialisable result. */
export type DataLoader = (kind: string, payload: Record<string, unknown>) => Promise<unknown>;

/**
 * One Python session per open notebook, running in a Web Worker in the viewer's browser.
 * It starts on the first Python cell (the first start downloads Python and pandas, ~15 MB,
 * cached by the browser afterwards) and can be restarted if code runs away.
 */
export function usePythonRuntime(notebookFiles?: FileLoader) {
  const workerRef = useRef<Worker | null>(null);
  const pending = useRef(new Map<number, Pending>());
  const seq = useRef(0);
  const [status, setStatus] = useState<'off' | 'starting' | 'ready' | 'busy' | 'failed'>('off');
  const [frames, setFrames] = useState<FrameInfo[]>([]);
  const [variables, setVariables] = useState<Variable[]>([]);
  const [files, setFiles] = useState<SessionFile[]>([]);
  /** When each of the notebook's kept files was put in Python's folder; a later change is the code's own. */
  const [fileStamps, setFileStamps] = useState<ReadonlyMap<string, number>>(new Map());
  /** The blob address the running code checks; taking it away stops the code (pyodide-worker.js). */
  const stopRef = useRef<string | null>(null);
  const notebookFilesRef = useRef(notebookFiles);
  notebookFilesRef.current = notebookFiles;
  const sentVersions = useRef(new Map<string, number>());
  const loaderRef = useRef<DataLoader | null>(null);

  const spawn = useCallback(() => {
    const worker = new Worker('/notebook/pyodide-worker.js');
    worker.onmessage = (event: MessageEvent) => {
      if (event.data?.op === 'data') {
        const { req, kind, payload } = event.data;
        const loader = loaderRef.current;
        let args: Record<string, unknown> = {};
        try {
          args = JSON.parse(String(payload || '{}'));
        } catch {
          /* answered below as an error */
        }
        (loader ? loader(String(kind), args) : Promise.reject(new Error('Data loading is not available here')))
          .then((result) => worker.postMessage({ op: 'data_reply', req, ok: true, json: JSON.stringify(result ?? null) }))
          .catch((e: unknown) => worker.postMessage({ op: 'data_reply', req, ok: false, error: e instanceof Error ? e.message : String(e) }));
        return;
      }
      if (event.data?.op === 'stdout') {
        pending.current.get(event.data.id)?.onText?.(String(event.data.text));
        return;
      }
      const { id, ok, error, ...rest } = event.data || {};
      if (rest.frames && rest.variables) setFrames(rest.frames);
      if (rest.variables) setVariables(rest.variables);
      if (rest.files) setFiles(rest.files);
      const p = pending.current.get(id);
      if (!p) return;
      pending.current.delete(id);
      if (ok) p.resolve(rest);
      else p.reject(new Error(String(error || 'Python failed')));
    };
    worker.onerror = () => setStatus('failed');
    workerRef.current = worker;
    sentVersions.current.clear();
    return worker;
  }, []);

  const call = useCallback(
    (op: string, payload: Record<string, unknown> = {}, onText?: (text: string) => void) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const worker = workerRef.current ?? spawn();
        seq.current += 1;
        const id = seq.current;
        pending.current.set(id, { resolve, reject, onText });
        worker.postMessage({ id, op, ...payload });
      }),
    [spawn],
  );

  /** The organisation's approved extra packages (Enterprise; none elsewhere), as bytes for the worker. */
  const approvedWheels = async (): Promise<Array<{ file: string; data: ArrayBuffer }>> => {
    try {
      const policy = await fetchApi<{ extra?: Array<{ file: string }> }>('/api/notebook-runs/packages');
      return await Promise.all((policy.extra ?? []).map(async (p) => ({
        file: p.file,
        data: await (await fetchApiBlob(`/api/notebook-runs/packages/files/${encodeURIComponent(p.file)}`)).blob.arrayBuffer(),
      })));
    } catch {
      return []; // no package list here (Community edition, or not signed in to Enterprise features)
    }
  };

  /** Put a file where Python opens it by name. ``kept``: it is the notebook's own stored copy. */
  const putFile = useCallback(async (name: string, data: ArrayBuffer, kept: boolean) => {
    const out = (await call('put_file', { name, data })) as { files: SessionFile[] };
    const at = out.files.find((f) => f.name === name)?.changed;
    if (kept && at !== undefined) setFileStamps((prev) => new Map(prev).set(name, at));
  }, [call]);
  const readFile = useCallback(async (name: string) => (await call('read_file', { name })).data as Uint8Array, [call]);
  const deleteFile = useCallback(async (name: string) => { await call('delete_file', { name }); }, [call]);

  /** Runs ``work`` with an address the worker watches for Stop. */
  const stoppable = useCallback(async <T,>(work: (stop: string) => Promise<T>): Promise<T> => {
    const stop = URL.createObjectURL(new Blob(['run']));
    stopRef.current = stop;
    try {
      return await work(stop);
    } finally {
      URL.revokeObjectURL(stop);
      if (stopRef.current === stop) stopRef.current = null;
    }
  }, []);
  /** Asks the running code to stop; its variables stay. False when no code is running yet. */
  const interrupt = useCallback((): boolean => {
    if (!stopRef.current) return false;
    URL.revokeObjectURL(stopRef.current);
    return true;
  }, []);

  const start = useCallback(async () => {
    if (status === 'ready' || status === 'busy') return;
    setStatus('starting');
    try {
      await call('init', { indexURL: PYODIDE_URL, wheels: await approvedWheels() });
      for (const f of await (notebookFilesRef.current?.() ?? Promise.resolve([])).catch(() => [])) await putFile(f.name, f.data, true);
      setStatus('ready');
    } catch (err) {
      setStatus('failed');
      throw err;
    }
  }, [call, putFile, status]);

  /** Run code; ``inputs`` are query results to (re)load as DataFrames, with a version so an
   * unchanged result isn't copied again. */
  const run = useCallback(
    async (
      code: string,
      inputs: Record<string, Frame & { version: number }>,
      data?: { sources: SourceInfo[]; load: DataLoader },
      /** What the code has printed so far, while it runs. */
      onText?: (text: string) => void,
    ): Promise<PythonRun> => {
      loaderRef.current = data?.load ?? null;
      if (status !== 'ready' && status !== 'busy') await start();
      const toSend: Record<string, Frame> = {};
      for (const [name, frame] of Object.entries(inputs)) {
        if (sentVersions.current.get(name) !== frame.version) toSend[name] = { columns: frame.columns, rows: frame.rows };
      }
      setStatus('busy');
      try {
        const out = (await stoppable((stop) => call('run', { code, frames: toSend, sources: data?.sources, stop }, onText))) as unknown as PythonRun;
        for (const [name, frame] of Object.entries(inputs)) sentVersions.current.set(name, frame.version);
        return out;
      } finally {
        setStatus('ready');
      }
    },
    [call, start, status, stoppable],
  );

  const getFrame = useCallback(
    async (name: string, limit = 5000): Promise<Frame> => {
      const out = await call('get', { name, limit });
      return out.frame as Frame;
    },
    [call],
  );

  /** A control under a cell moved: its Python runs. */
  const moveControl = useCallback(
    async (widget: string, value: unknown, roots: string[], load: DataLoader, onText?: (text: string) => void) => {
      loaderRef.current = load;
      return (await stoppable((stop) => call('widget', { widget, value: JSON.stringify(value ?? null), roots: JSON.stringify(roots), stop }, onText))) as unknown as PythonRun;
    },
    [call, stoppable],
  );

  const statusRef = useRef(status);
  statusRef.current = status;
  /** Nothing while Python is off or busy: a hint never waits for a cell, or starts Python. */
  const about = useCallback(async (name: string): Promise<About | null> =>
    (statusRef.current === 'ready' ? ((await call('about', { name })).about as About | null) : null), [call]);
  const members = useCallback(async (name: string): Promise<Array<[string, boolean]>> =>
    (statusRef.current === 'ready' ? ((await call('members', { name })).about as Array<[string, boolean]>) ?? [] : []), [call]);

  const restart = useCallback(() => {
    workerRef.current?.terminate();
    workerRef.current = null;
    pending.current.forEach((p) => p.reject(new Error('Python was restarted')));
    pending.current.clear();
    setFrames([]);
    setVariables([]);
    setFiles([]);
    setFileStamps(new Map());
    setStatus('off');
  }, []);

  useEffect(() => () => workerRef.current?.terminate(), []);

  return {
    status, running: status === 'ready' || status === 'busy', frames, variables, files, fileStamps,
    start, run, interrupt, moveControl, about, members, putFile, readFile, deleteFile, getFrame, restart,
  };
}

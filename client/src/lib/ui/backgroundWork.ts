// Work that runs on after a click (exports, sending, uploads): one quiet list in the header instead of a loading
// toast for each. A job is working (with progress when known), then done (kept a short while) or failed (one plain
// reason, and Try again when the caller can repeat it). Same shape as the desktop app's tray.
import { useSyncExternalStore } from 'react';

export type WorkState = 'working' | 'done' | 'failed';

export interface WorkItem {
  id: number;
  label: string;
  state: WorkState;
  /** 0–1 when the job knows how far it is. */
  progress?: number;
  /** Done: what came of it. Failed: the reason, in plain words. */
  note?: string;
  retry?: () => void;
  startedAt: number;
}

export interface WorkHandle {
  progress(fraction: number): void;
  done(note?: string): void;
  fail(reason: string, retry?: () => void): void;
  /** Ends without a trace (e.g. the person closed the save dialog). */
  cancel(): void;
}

/** How long a finished job stays in the list. Failed ones stay until dismissed. */
export const DONE_FOR_MS = 8000;
const MAX_ITEMS = 20;

const listeners = new Set<() => void>();
const EMPTY: readonly WorkItem[] = [];
let items: readonly WorkItem[] = EMPTY;
let nextId = 1;

function emit() {
  listeners.forEach((listener) => listener());
}

function update(id: number, change: Partial<WorkItem>) {
  if (!items.some((item) => item.id === id)) return;
  items = items.map((item) => (item.id === id ? { ...item, ...change } : item));
  emit();
}

export function dismissWork(id: number): void {
  const before = items.length;
  items = items.filter((item) => item.id !== id);
  if (items.length !== before) emit();
}

export function clearFinishedWork(): void {
  const before = items.length;
  items = items.filter((item) => item.state === 'working');
  if (items.length !== before) emit();
}

export function startWork(label: string): WorkHandle {
  const id = nextId++;
  const item: WorkItem = { id, label, state: 'working', startedAt: Date.now() };
  // Newest first; drop the oldest finished ones past the cap.
  const kept = items.filter((other) => other.state === 'working');
  const finished = items.filter((other) => other.state !== 'working');
  items = [item, ...kept, ...finished].slice(0, Math.max(MAX_ITEMS, kept.length + 1));
  emit();
  let ended = false;
  const end = (change: Partial<WorkItem>) => {
    if (ended) return;
    ended = true;
    update(id, change);
  };
  return {
    progress: (fraction) => {
      if (!ended) update(id, { progress: Math.min(1, Math.max(0, fraction)) });
    },
    done: (note) => {
      end({ state: 'done', note, progress: undefined });
      setTimeout(() => dismissWork(id), DONE_FOR_MS);
    },
    fail: (reason, retry) => end({ state: 'failed', note: reason, retry, progress: undefined }),
    cancel: () => {
      ended = true;
      dismissWork(id);
    },
  };
}

/**
 * Runs `job` as a listed job. The job returns what came of it (a short note), or `false` when nothing came of it
 * (cancelled). A thrown error lists the job as failed with `failure` and Try again.
 */
export async function trackWork(
  label: string,
  job: (handle: Pick<WorkHandle, 'progress'>) => Promise<string | false | void>,
  failure: string
): Promise<boolean> {
  const handle = startWork(label);
  try {
    const result = await job(handle);
    if (result === false) {
      handle.cancel();
      return false;
    }
    handle.done(result || undefined);
    return true;
  } catch {
    handle.fail(failure, () => void trackWork(label, job, failure));
    return false;
  }
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

export function useBackgroundWork(): readonly WorkItem[] {
  return useSyncExternalStore(subscribe, () => items, () => EMPTY);
}

/** Tests only. */
export function resetBackgroundWork(): void {
  items = [];
  emit();
}

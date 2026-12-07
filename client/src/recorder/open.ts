import { create } from 'zustand';

let wanted: RecordFor | null | false = false;

/** Where a recording goes when it is made for something (a message being written), instead of its own page. */
export interface RecordFor {
  /** Who asked: the composer's draft key. */
  key: string;
  /** The page to come back to, if the person moved around while recording. */
  back: string;
}

/** A recording made for someone, waiting to be picked up by them. */
export interface MadeFor {
  key: string;
  id: string;
  title: string;
}

interface Handoff {
  target: RecordFor | null;
  made: MadeFor | null;
  take: (key: string) => MadeFor | null;
}

/** What the recorder was opened for, and what it made: kept above every page, as a recording outlives the page. */
export const useRecordingHandoff = create<Handoff>((set, get) => ({
  target: null,
  made: null,
  take: (key) => {
    const made = get().made;
    if (!made || made.key !== key) return null;
    set({ made: null });
    return made;
  },
}));

/** Opens the recorder's dialog, also when the recorder itself is still loading. With `forWhat`, the finished
 * recording is handed back there (e.g. attached to the message being written) rather than opened on its own page. */
export function openRecorder(forWhat?: RecordFor): void {
  wanted = forWhat ?? null;
  window.dispatchEvent(new CustomEvent('open-recorder', { detail: forWhat ?? null }));
}

/** Whether it was asked for before it was ready (and for what). */
export function askedFor(): RecordFor | null | false {
  const was = wanted;
  wanted = false;
  return was;
}

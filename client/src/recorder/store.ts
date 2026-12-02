import { create } from 'zustand';
import { RecorderEngine } from './engine';
import { DEFAULT_OPTIONS, type Box, type Bubble, type Phase, type RecorderOptions, type RecordingDetail } from './types';

const KEY = 'aicser.recorder';

function remembered(): { options: RecorderOptions; bubble: Bubble } {
  const base = { options: DEFAULT_OPTIONS, bubble: { corner: 'bl', size: 'm', shape: 'circle' } as Bubble };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}') as Partial<typeof base>;
    return { options: { ...base.options, ...saved.options }, bubble: { ...base.bubble, ...saved.bubble } };
  } catch {
    return base;
  }
}

function remember(options: RecorderOptions, bubble: Bubble): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ options, bubble }));
  } catch {
    // only a convenience
  }
}

interface RecorderState {
  open: boolean;
  phase: Phase;
  countdown: number;
  steps: number;
  level: number;
  mic: boolean;
  cameraShown: boolean;
  options: RecorderOptions;
  bubble: Bubble;
  problem: 'upload' | 'too_long' | null;
  engine: RecorderEngine | null;
  /** The area chosen last time, offered again. */
  lastArea: Box | null;
  setLastArea: (area: Box | null) => void;
  setOpen: (open: boolean) => void;
  setOptions: (patch: Partial<RecorderOptions>) => void;
  setBubble: (patch: Partial<Bubble>) => void;
  start: (title: string, projectId: string | null, stepText: (kind: 'click' | 'fill', name: string) => string) => Promise<void>;
  toggleMic: () => void;
  toggleCamera: () => void;
  stop: () => Promise<RecordingDetail | null>;
  discard: () => Promise<void>;
  load: () => void;
}

const REST = { phase: 'idle' as Phase, countdown: 0, steps: 0, level: 0, mic: true, cameraShown: true, engine: null };

/** The recorder's state, above every page: a recording goes on while the person moves around Aicser. */
export const useRecorder = create<RecorderState>((set, get) => ({
  ...REST,
  open: false,
  problem: null,
  lastArea: null,
  setLastArea: (lastArea) => set({ lastArea }),
  options: DEFAULT_OPTIONS,
  bubble: { corner: 'bl', size: 'm', shape: 'circle' },
  load: () => set(remembered()),
  setOpen: (open) => set({ open }),
  setOptions: (patch) => {
    const options = { ...get().options, ...patch };
    set({ options });
    get().engine?.setOptions(options);
    remember(options, get().bubble);
  },
  setBubble: (patch) => {
    const bubble = { ...get().bubble, ...patch };
    set({ bubble });
    remember(get().options, bubble);
    get().engine?.setBubble(bubble, get().cameraShown);
  },
  start: async (title, projectId, stepText) => {
    if (get().engine) return;
    const engine = new RecorderEngine(get().options, get().bubble, {
      onPhase: (phase) => get().engine === engine && set({ phase, open: false }),
      onCountdown: (countdown) => set({ countdown }),
      onStep: (n) => set({ steps: get().steps + n }),
      onEnded: () => window.dispatchEvent(new CustomEvent('aicser:recorder-stop')),
      onLevel: (level) => set({ level }),
      onProblem: (problem) => {
        if (get().problem === problem) return;
        set({ problem });
        if (problem === 'too_long') window.dispatchEvent(new CustomEvent('aicser:recorder-stop'));
      },
      stepText,
    });
    set({ ...REST, problem: null, engine });
    try {
      await engine.start(title, projectId);
    } catch (error) {
      set({ ...REST });
      throw error;
    }
  },
  toggleMic: () => {
    const mic = !get().mic;
    get().engine?.setMic(mic);
    set({ mic });
  },
  toggleCamera: () => {
    const cameraShown = !get().cameraShown;
    get().engine?.setBubble(get().bubble, cameraShown);
    set({ cameraShown });
  },
  stop: async () => {
    const engine = get().engine;
    if (!engine || get().phase === 'saving') return null;
    set({ phase: 'saving' });
    try {
      return await engine.stop();
    } finally {
      set({ ...REST });
    }
  },
  discard: async () => {
    const engine = get().engine;
    set({ ...REST });
    await engine?.discard();
  },
}));

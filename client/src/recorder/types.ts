/** What a person chose before recording. Remembered (not the devices' labels) for the next time. */
export interface RecorderOptions {
  /** What is filmed. "tab" records this Aicser tab, where clicks can be noticed and shown. */
  source: 'screen' | 'tab' | 'camera';
  camera: boolean;
  cameraId: string | null;
  mic: boolean;
  micId: string | null;
  systemAudio: boolean;
  /** Lines of video; 0 is the screen's own. */
  height: 720 | 1080 | 0;
  fps: 15 | 30 | 60;
  countdown: boolean;
  /** What comes out: the video, a step-by-step guide made by itself when recording stops, or both. */
  outcome: Outcome;
  /** Behind the person in the camera: as it is, blurred, a paint's name, or 'picture' (their own, kept in this browser). */
  cameraBackground: string;
  /** Around the screen in the video: 'none' or a paint's name. */
  backdrop: string;
  /** Move in on each click, and out again. */
  zoomClicks: boolean;
  /** Let AI read the voice: transcript, summary, chapters. */
  transcript: boolean;
}

export type Outcome = 'video' | 'guide' | 'both';

export const DEFAULT_OPTIONS: RecorderOptions = {
  source: 'screen', camera: false, cameraId: null, mic: true, micId: null, systemAudio: true, height: 1080, fps: 30,
  countdown: true, outcome: 'both', cameraBackground: 'none', backdrop: 'none', zoomClicks: false, transcript: true,
};

export type Phase = 'idle' | 'starting' | 'area' | 'countdown' | 'recording' | 'paused' | 'saving';

export type CameraShape = 'circle' | 'rounded' | 'square' | 'wide' | 'tall';

export interface Bubble {
  corner: 'bl' | 'br' | 'tl' | 'tr';
  size: 's' | 'm' | 'l';
  shape: CameraShape;
}

/** A colour, or two for a gradient from the top left to the bottom right. */
export type Paint = [string] | [string, string];

/** The part of a step's picture that matters, as shares of it (0–1). */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Step {
  id: string;
  at_ms: number;
  kind: 'mark' | 'click' | 'screen';
  text: string;
  image?: string | null;
  box?: Box | null;
}

export interface RecordingInfo {
  id: string;
  title: string;
  status: 'recording' | 'ready';
  visibility: 'private' | 'project' | 'organization';
  source: 'person' | 'agent';
  mime: string;
  size: number;
  duration_ms: number;
  is_owner: boolean;
  project_id: string | null;
  poster: string | null;
  transcript_status: 'none' | 'waiting' | 'ready' | 'failed';
  steps_count: number;
  documents: { file_id: string; title: string }[];
  created_at: string | null;
}

export interface RecordingDetail extends RecordingInfo {
  steps: Step[];
  cuts: [number, number][];
  transcript: { status?: string; segments?: { at_ms: number; end_ms: number; text: string }[]; error?: string };
  ai: { summary?: string; chapters?: { at_ms: number; title: string }[] };
  ai_on: boolean;
}

/**
 * One recording: picks up the screen, camera and voice, keeps the video safe on the server while it is made, and notices
 * the steps. It knows nothing of React; the store (store.ts) shows its state and calls it.
 */
import { fetchApi } from '@/utils/api';
import { boxInPart, inPart } from './areas';
import type { ClickKind } from './clicks';
import { withBackground, type Camera } from './camera';
import { composite, steadyTimer, type Composite } from './composite';
import { paintOf } from './paints';
import { changedBox, grey, ScreenWatcher, SMALL_H, SMALL_W } from './screens';
import { filmedTab, watchTab, type TabClick } from './tabs';
import type { Box, Bubble, Phase, RecorderOptions, RecordingDetail, RecordingInfo } from './types';
import { PartUploader, putRaw } from './upload';
import { RATE, VoicePieces } from './voice';
import { withDuration } from './webm';

/** WebM first: its length can be written in afterwards. MP4 is for Safari, which records nothing else. */
const TYPES = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4'];
export const MAX_MS = 3 * 3600 * 1000;
const LOOK_EVERY_MS = 2000;
const PICTURE_WIDTH = 1280;
const BITS: Record<number, number> = { 720: 2_500_000, 1080: 5_000_000, 0: 8_000_000 };

export const recordingSupported = (): boolean =>
  typeof window !== 'undefined' && typeof MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);
export const screenSupported = (): boolean => recordingSupported() && 'getDisplayMedia' in navigator.mediaDevices;

export function pickType(supported: (t: string) => boolean): string | undefined {
  return TYPES.find((t) => {
    try {
      return supported(t);
    } catch {
      return false;
    }
  });
}

export interface EngineEvents {
  onPhase: (phase: Phase) => void;
  onCountdown: (left: number) => void;
  onStep: (count: number) => void;
  onEnded: () => void;
  onLevel: (level: number) => void;
  onProblem: (message: 'upload' | 'too_long') => void;
  stepText: (kind: ClickKind, name: string) => string;
}

export class RecorderEngine {
  id: string | null = null;
  private display: MediaStream | null = null;
  private user: MediaStream | null = null;
  private camera: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private uploader: PartUploader | null = null;
  private mixed: Composite | null = null;
  private audio: AudioContext | null = null;
  private voice: VoicePieces | null = null;
  private voiceSends: Promise<unknown>[] = [];
  private stepSends: Promise<unknown>[] = [];
  private watcher = new ScreenWatcher();
  private still: HTMLVideoElement | null = null;
  private stops: (() => void)[] = [];
  private startedAt = 0;
  private before = 0;
  private running = false;
  private steps = 0;
  private cancelled = false;
  private ai = false;
  private tab: string | null = null;
  private part: Box | null = null;
  private cameraView: Camera | null = null;
  private lastPlace: { x: number; y: number } | null = null;
  private zoomTimer = 0;
  private zoomKept = false;
  private press: Promise<HTMLCanvasElement | null> | null = null;
  private ready: { go: () => void; cancel: (why: Error) => void } | null = null;
  private offscreen = typeof document === 'undefined' ? null : document.createElement('canvas');

  setOptions(options: RecorderOptions): void {
    this.options = options;
  }

  constructor(private options: RecorderOptions, private bubble: Bubble, private events: EngineEvents) {}

  elapsed = (): number => this.before + (this.running ? performance.now() - this.startedAt : 0);

  get cameraStream(): MediaStream | null {
    return this.camera;
  }

  get hasMic(): boolean {
    return Boolean(this.user);
  }

  /** Must start from a click: browsers ask what to share only then. */
  async start(title: string, projectId: string | null): Promise<void> {
    const o = this.options;
    this.events.onPhase('starting');
    try {
      if (o.source !== 'camera') {
        this.display = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: o.fps }, ...(o.height ? { height: { ideal: o.height } } : {}) },
          audio: o.systemAudio,
          ...(o.source === 'tab' ? { preferCurrentTab: true, selfBrowserSurface: 'include' } : { surfaceSwitching: 'include', systemAudio: 'include', monitorTypeSurfaces: 'include' }),
        } as DisplayMediaStreamOptions);
      }
      if (o.mic) {
        this.user = await navigator.mediaDevices.getUserMedia({
          audio: { ...(o.micId ? { deviceId: { ideal: o.micId } } : {}), echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
      }
      if (o.camera || o.source === 'camera') {
        this.camera = await navigator.mediaDevices.getUserMedia({
          video: { ...(o.cameraId ? { deviceId: { ideal: o.cameraId } } : {}), width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
        });
      }
      if (this.camera && o.cameraBackground !== 'none') this.cameraView = await withBackground(this.camera.getVideoTracks()[0], o.cameraBackground);
      const screen = this.display?.getVideoTracks()[0];
      if (screen) {
        this.tab = o.source === 'tab' ? 'this' : filmedTab(screen);
        await this.chooseArea(screen);
        if (this.cancelled) return;
      }
      const mime = pickType((t) => MediaRecorder.isTypeSupported(t)) ?? '';
      const made = await fetchApi<RecordingInfo & { ai: boolean }>('recordings', {
        method: 'POST',
        body: JSON.stringify({ title, mime: mime.startsWith('video/mp4') ? 'video/mp4' : 'video/webm', project_id: projectId }),
      });
      this.id = made.id;
      this.ai = made.ai;
      if (o.countdown) await this.countdown();
      if (this.cancelled) return;
      // The count (and the box around the area) leave the page before the first picture.
      this.events.onPhase('starting');
      await new Promise((r) => setTimeout(r, 200));
      if (this.cancelled) return;
      this.begin(mime);
    } catch (error) {
      this.release();
      if (this.cancelled) return;
      if (this.id) void fetchApi(`recordings/${this.id}`, { method: 'DELETE' }).catch(() => undefined);
      throw error;
    }
  }

  /** What is shared is shown with a box around what will be recorded, until the person starts. */
  private chooseArea(screen: MediaStreamTrack): Promise<void> {
    return new Promise((go, cancel) => {
      this.ready = { go, cancel };
      screen.addEventListener('ended', () => cancel(new DOMException('', 'NotAllowedError')), { once: true });
      this.events.onPhase('area');
    });
  }

  /** Start recording this part of what is shared (null: all of it). */
  go(part: Box | null): void {
    this.part = part;
    // A part of the screen is kept as sharp as the screen is, not as the whole would be at that height.
    if (part) void this.display?.getVideoTracks()[0]?.applyConstraints({ width: { ideal: 3840 }, height: { ideal: 2160 }, frameRate: { ideal: this.options.fps } }).catch(() => undefined);
    this.ready?.go();
    this.ready = null;
  }

  get preview(): MediaStream | null {
    const screen = this.display?.getVideoTracks()[0];
    return screen ? new MediaStream([screen]) : null;
  }

  get area(): Box | null {
    return this.part;
  }

  /** Whether the controls on this page would be in the picture. */
  get filmsControls(): boolean {
    const surface = (this.display?.getVideoTracks()[0]?.getSettings() as { displaySurface?: string } | undefined)?.displaySurface;
    return this.tab === 'this' || surface === 'monitor';
  }

  /** A small window over everything else is in the picture only when the whole monitor is. */
  get filmsEverything(): boolean {
    return (this.display?.getVideoTracks()[0]?.getSettings() as { displaySurface?: string } | undefined)?.displaySurface === 'monitor';
  }

  private async countdown(): Promise<void> {
    this.events.onPhase('countdown');
    for (let left = 3; left > 0 && !this.cancelled; left -= 1) {
      this.events.onCountdown(left);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  private begin(mime: string): void {
    const o = this.options;
    const screen = this.display?.getVideoTracks()[0] ?? null;
    const cam = this.cameraView?.track ?? this.camera?.getVideoTracks()[0] ?? null;
    if (!screen && !cam) throw new Error('nothing to record');
    let video = (screen ?? cam) as MediaStreamTrack;
    // Where frames can be drawn even when this page is behind another window, the zoom is always at hand; elsewhere
    // the screen is recorded as it is unless something has to be drawn.
    if (screen && (cam || this.part || this.tab || o.backdrop !== 'none' || 'MediaStreamTrackGenerator' in globalThis)) {
      this.mixed = composite(screen, cam, this.bubble, o.fps, this.part, paintOf(o.backdrop));
      video = this.mixed.track;
    }
    const tracks: MediaStreamTrack[] = [video];
    const sound = this.mixAudio();
    if (sound) tracks.push(sound);
    this.uploader = new PartUploader((n, piece) => putRaw(`recordings/${this.id}/parts/${n}`, piece), mime.split(';')[0] || 'video/webm');
    this.recorder = new MediaRecorder(new MediaStream(tracks), { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: BITS[o.height], audioBitsPerSecond: 128_000 });
    this.recorder.ondataavailable = (e) => {
      this.uploader?.add(e.data);
      if (this.uploader?.failed) this.events.onProblem('upload');
      try {
        localStorage.setItem(`aicser_recording_${this.id}`, String(Math.round(this.elapsed())));
      } catch {
        // only used to recover a recording that stopped early
      }
      if (this.elapsed() > MAX_MS) this.events.onProblem('too_long');
    };
    // "Stop sharing" in the browser's own bar ends the recording, as people expect.
    screen?.addEventListener('ended', () => this.events.onEnded());
    this.recorder.start(2000);
    this.startedAt = performance.now();
    this.running = true;
    this.events.onPhase('recording');
    if (screen) this.watchSteps(screen);
    if (o.transcript && this.ai && sound) void this.readVoice(sound);
  }

  private mixAudio(): MediaStreamTrack | null {
    const sources = [this.user, this.display].filter((s): s is MediaStream => Boolean(s && s.getAudioTracks().length));
    if (!sources.length) return null;
    this.audio = new AudioContext();
    const out = this.audio.createMediaStreamDestination();
    for (const s of sources) this.audio.createMediaStreamSource(new MediaStream(s.getAudioTracks())).connect(out);
    if (this.user) {
      const meter = this.audio.createAnalyser();
      meter.fftSize = 512;
      this.audio.createMediaStreamSource(this.user).connect(meter);
      const samples = new Float32Array(meter.fftSize);
      this.stops.push(steadyTimer(200, () => {
        meter.getFloatTimeDomainData(samples);
        let peak = 0;
        for (const s of samples) peak = Math.max(peak, Math.abs(s));
        this.events.onLevel(Math.min(1, peak * 1.6));
      }));
    }
    return out.stream.getAudioTracks()[0];
  }

  private async readVoice(sound: MediaStreamTrack): Promise<void> {
    const id = this.id;
    try {
      this.voice = new VoicePieces(new AudioContext({ sampleRate: RATE }), this.elapsed, (n, atMs, piece) => {
        this.voiceSends.push(putRaw(`recordings/${id}/audio/${n}?at_ms=${Math.round(atMs)}`, piece).catch(() => undefined));
      });
      await this.voice.start(new MediaStream([sound]));
    } catch {
      this.voice = null; // the recording goes on without a transcript
    }
  }

  // ── steps ────────────────────────────────────────────────────────────────

  private watchSteps(screen: MediaStreamTrack): void {
    this.still = document.createElement('video');
    this.still.muted = true;
    this.still.playsInline = true;
    this.still.srcObject = new MediaStream([screen]);
    void this.still.play().catch(() => undefined);
    const steps = this.options.outcome !== 'video';
    this.stops.push(steadyTimer(LOOK_EVERY_MS, () => void this.look(steps)));
    if (this.tab === 'this') {
      const onMove = (e: PointerEvent) => {
        if (e.target instanceof Element && e.target.closest('[data-recorder]')) return;
        this.lastPlace = { x: e.clientX / window.innerWidth, y: e.clientY / window.innerHeight };
        if (this.zoomKept) this.mixed?.zoom(this.lastPlace);
      };
      document.addEventListener('pointermove', onMove);
      this.stops.push(() => document.removeEventListener('pointermove', onMove));
    }
    const click = (c: TabClick) => {
      const at = inPart(c, this.part);
      if (!this.running || (this.tab && !at)) return;
      if (this.tab) {
        this.mixed?.ring(c.x, c.y);
        this.lastPlace = { x: c.x, y: c.y };
        if (this.options.zoomClicks || this.zoomKept) this.moveIn(this.lastPlace);
      }
      const picture = this.press;
      this.press = null;
      // Pictures of that tab can show where; of another window, the place would be wrong.
      if (steps) void this.step('click', this.events.stepText(c.kind, c.name), this.tab ? at : null, this.tab ? boxInPart(c.around, this.part) : null, this.tab ? boxInPart(c.control, this.part) : null, picture);
    };
    // The picture is taken as the button goes down: a menu or page that opens isn't in it yet.
    const press = () => {
      if (this.running && steps) this.press = this.frame();
    };
    this.stops.push(watchTab(this.tab ?? 'this', press, click));
  }

  /** The recorded part of what is on the screen now. */
  private async frame(): Promise<HTMLCanvasElement | null> {
    const track = this.display?.getVideoTracks()[0];
    const Capture = (window as unknown as { ImageCapture?: new (t: MediaStreamTrack) => { grabFrame: () => Promise<ImageBitmap> } }).ImageCapture;
    let image: (CanvasImageSource & { width: number; height: number }) | null = null;
    if (track && Capture && track.readyState === 'live') {
      try {
        const late = new Promise<null>((r) => setTimeout(() => r(null), 400)); // a screen that stands still may send nothing
        image = await Promise.race([new Capture(track).grabFrame(), late]);
      } catch {
        // fall back to the video element
      }
    }
    const v = this.still;
    const w = image ? image.width : (v?.videoWidth ?? 0);
    const h = image ? image.height : (v?.videoHeight ?? 0);
    const from = image ?? v;
    if (!from || !w || !h) return null;
    const p = this.part ?? { x: 0, y: 0, w: 1, h: 1 };
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, PICTURE_WIDTH / (w * p.w));
    canvas.width = Math.max(1, Math.round(w * p.w * scale));
    canvas.height = Math.max(1, Math.round(h * p.h * scale));
    canvas.getContext('2d')?.drawImage(from, p.x * w, p.y * h, p.w * w, p.h * h, 0, 0, canvas.width, canvas.height);
    if (image instanceof ImageBitmap) image.close();
    return canvas;
  }

  private small(image: CanvasImageSource): Uint8Array | null {
    if (!this.offscreen) return null;
    this.offscreen.width = SMALL_W;
    this.offscreen.height = SMALL_H;
    const ctx = this.offscreen.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(image, 0, 0, SMALL_W, SMALL_H);
    return grey(ctx.getImageData(0, 0, SMALL_W, SMALL_H).data);
  }

  private async look(steps: boolean): Promise<void> {
    if (!this.running) return;
    const image = await this.frame();
    const now = image && this.small(image);
    const before = this.watcher.kept;
    if (!this.tab && now && before) {
      // In another window, where something changes is where the person works.
      const at = changedBox(before, now);
      if (at) this.lastPlace = this.wholePlace({ x: at.x + at.w / 2, y: at.y + at.h / 2 });
    }
    const fresh = now && this.watcher.look(now);
    if (steps && image && now && fresh) await this.send('screen', '', image, null, before ? changedBox(before, now) : null, null);
  }

  private async step(kind: 'mark' | 'click', text: string, at: { x: number; y: number } | null, box: Box | null, control: Box | null = null, taken: Promise<HTMLCanvasElement | null> | null = null): Promise<void> {
    const image = (await taken) ?? (await this.frame());
    const now = image && this.small(image);
    if (now) this.watcher.seen(now);
    await this.send(kind, text, image, at, box, control);
  }

  private wholePlace(p: { x: number; y: number }): { x: number; y: number } {
    const part = this.part ?? { x: 0, y: 0, w: 1, h: 1 };
    return { x: part.x + p.x * part.w, y: part.y + p.y * part.h };
  }

  /** Closer to a place; after a click, out again when nothing else is clicked for a while. */
  private moveIn(at: { x: number; y: number }): void {
    window.clearTimeout(this.zoomTimer);
    this.mixed?.zoom(at);
    if (!this.zoomKept) this.zoomTimer = window.setTimeout(() => this.mixed?.zoom(null), 2800);
  }

  get canZoom(): boolean {
    return Boolean(this.mixed);
  }

  get zoomedIn(): boolean {
    return this.zoomKept;
  }

  /** Closer to where the person works, until they choose out. */
  toggleZoom(): boolean {
    this.zoomKept = !this.zoomKept;
    window.clearTimeout(this.zoomTimer);
    if (this.zoomKept) this.moveIn(this.lastPlace ?? this.wholePlace({ x: 0.5, y: 0.5 }));
    else this.mixed?.zoom(null);
    return this.zoomKept;
  }

  /** A moment the person marks, with their own words (or none) and the part they drew (or all of it). */
  mark(text = '', box: Box | null = null): void {
    if (this.recorder && this.recorder.state !== 'inactive') void this.step('mark', text, null, boxInPart(box, this.part));
  }

  /** Whether a box drawn on this page is the same place in the picture. */
  get filmsThisTab(): boolean {
    return this.tab === 'this';
  }

  /** Whether clicks in what is recorded can be seen (an Aicser tab). */
  get seesClicks(): boolean {
    return this.tab !== null;
  }

  private async send(kind: 'mark' | 'click' | 'screen', text: string, image: HTMLCanvasElement | null, at: { x: number; y: number } | null, box: Box | null, control: Box | null): Promise<void> {
    if (this.steps >= 200 || !this.id) return;
    this.steps += 1;
    const form = new FormData();
    form.set('at_ms', String(Math.round(this.elapsed())));
    form.set('kind', kind);
    form.set('text', text);
    if (box) form.set('box', JSON.stringify(box));
    if (image) {
      const canvas = image;
      const ctx = canvas.getContext('2d');
      const line = Math.max(3, canvas.width * 0.004);
      const outlined = Boolean(control && control.w * control.h < 0.2);
      if (ctx && control && outlined) {
        // What was clicked, outlined with a little room.
        ctx.lineWidth = line;
        ctx.strokeStyle = '#e11d48';
        ctx.beginPath();
        ctx.roundRect(control.x * canvas.width - line * 2, control.y * canvas.height - line * 2, control.w * canvas.width + line * 4, control.h * canvas.height + line * 4, line * 2);
        ctx.stroke();
      }
      if (ctx && at && !outlined) {
        ctx.beginPath();
        ctx.arc(at.x * canvas.width, at.y * canvas.height, Math.max(10, canvas.width * 0.012), 0, Math.PI * 2);
        ctx.lineWidth = line;
        ctx.fillStyle = 'rgba(225,29,72,0.25)';
        ctx.fill();
        ctx.strokeStyle = '#e11d48';
        ctx.stroke();
      }
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.72));
      if (blob) form.set('picture', new File([blob], 'step.jpg', { type: 'image/jpeg' }));
    }
    this.stepSends.push(
      fetchApi(`recordings/${this.id}/steps`, { method: 'POST', body: form })
        .then(() => kind !== 'screen' && this.events.onStep(1))
        .catch(() => undefined),
    );
  }

  // ── controls ─────────────────────────────────────────────────────────────

  pause(): void {
    if (this.recorder?.state !== 'recording') return;
    this.recorder.pause();
    this.before = this.elapsed();
    this.running = false;
    if (this.voice) this.voice.paused = true;
    this.events.onPhase('paused');
  }

  resume(): void {
    if (this.recorder?.state !== 'paused') return;
    this.recorder.resume();
    this.startedAt = performance.now();
    this.running = true;
    if (this.voice) this.voice.paused = false;
    this.events.onPhase('recording');
  }

  setMic(on: boolean): void {
    this.user?.getAudioTracks().forEach((t) => { t.enabled = on; });
  }

  setBubble(bubble: Bubble, shown: boolean): void {
    this.bubble = bubble;
    this.mixed?.setBubble(shown ? bubble : null);
  }

  /** Stop and keep it. */
  async stop(): Promise<RecordingDetail> {
    this.events.onPhase('saving');
    const ms = Math.round(this.elapsed());
    this.running = false;
    await new Promise<void>((done) => {
      if (!this.recorder || this.recorder.state === 'inactive') return done();
      this.recorder.onstop = () => done();
      this.recorder.stop();
    });
    this.voice?.stop();
    this.voice = null;
    this.release();
    this.uploader?.flush();
    if (this.recorder?.mimeType.includes('webm')) {
      this.uploader?.replaceFirst(async (first) => new Blob([withDuration(new Uint8Array(await first.arrayBuffer()), ms)], { type: first.type }));
    }
    await this.uploader?.done();
    await Promise.all([...this.stepSends, ...this.voiceSends]);
    const out = await fetchApi<RecordingDetail>(`recordings/${this.id}/finish`, {
      method: 'POST',
      body: JSON.stringify({ duration_ms: ms, transcribe: this.options.transcript && this.ai }),
    });
    this.forget();
    return out;
  }

  /** Throw it away. */
  async discard(): Promise<void> {
    this.cancelled = true;
    this.running = false;
    this.ready?.cancel(new Error('cancelled'));
    this.ready = null;
    if (this.recorder && this.recorder.state !== 'inactive') {
      this.recorder.ondataavailable = null;
      this.recorder.stop();
    }
    this.voice?.stop();
    this.voice = null;
    this.release();
    if (this.uploader) this.uploader.failed ??= new Error('discarded');
    if (this.id) await fetchApi(`recordings/${this.id}`, { method: 'DELETE' }).catch(() => undefined);
    this.forget();
  }

  private forget(): void {
    try {
      localStorage.removeItem(`aicser_recording_${this.id}`);
    } catch {
      // nothing kept
    }
  }

  private release(): void {
    this.stops.forEach((s) => s());
    this.stops = [];
    window.clearTimeout(this.zoomTimer);
    this.mixed?.stop();
    this.mixed = null;
    this.cameraView?.stop();
    this.cameraView = null;
    for (const s of [this.display, this.user, this.camera]) s?.getTracks().forEach((t) => t.stop());
    this.display = null;
    this.user = null;
    this.camera = null;
    if (this.still) this.still.srcObject = null;
    void this.audio?.close().catch(() => undefined);
    this.audio = null;
  }
}

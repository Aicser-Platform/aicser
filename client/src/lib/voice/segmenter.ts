/**
 * Cuts speech into phrases at pauses, so live words send each phrase while it is spoken instead of the whole
 * recording every time (and never silence). A plain energy detector with a noise floor that follows the room:
 * no model to download, runs on 16 kHz mono frames from pcmCapture.ts.
 */

export const SEGMENT_RATE = 16_000;
const FRAME = 480; // 30 ms
const PAUSE_FRAMES = 20; // 0.6 s of quiet ends a phrase
const LEAD_FRAMES = 7; // ~0.2 s kept before speech starts, so the first sound isn't clipped
const MAX_FRAMES = 400; // 12 s: a phrase without a pause is cut here
const MIN_SPEECH_FRAMES = 5; // shorter bursts (a click, a cough) aren't phrases

export type Phrase = { index: number; samples: Float32Array; closed: boolean };

function rms(frame: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < frame.length; i += 1) sum += frame[i] * frame[i];
  return Math.sqrt(sum / frame.length);
}

function join(frames: Float32Array[]): Float32Array {
  const out = new Float32Array(frames.reduce((n, f) => n + f.length, 0));
  let at = 0;
  for (const f of frames) {
    out.set(f, at);
    at += f.length;
  }
  return out;
}

export class Segmenter {
  private pending = new Float32Array(0);
  private lead: Float32Array[] = [];
  private current: Float32Array[] | null = null;
  private speechFrames = 0;
  private quiet = 0;
  private floor = 0.004;
  private count = 0;
  private closedPhrases: Phrase[] = [];
  /** Frames in the open phrase when it was last taken: no new audio, nothing to send. */
  private taken = 0;

  /** Add audio (16 kHz mono, any length). */
  push(samples: Float32Array): void {
    const all = new Float32Array(this.pending.length + samples.length);
    all.set(this.pending);
    all.set(samples, this.pending.length);
    let at = 0;
    for (; at + FRAME <= all.length; at += FRAME) this.frame(all.slice(at, at + FRAME));
    this.pending = all.slice(at);
  }

  private frame(frame: Float32Array): void {
    const level = rms(frame);
    const speech = level > Math.max(0.01, this.floor * 3);
    if (!speech) this.floor = this.floor * 0.95 + level * 0.05; // the room's own noise, followed slowly
    if (!this.current) {
      this.lead.push(frame);
      if (this.lead.length > LEAD_FRAMES) this.lead.shift();
      if (speech) {
        this.current = [...this.lead];
        this.lead = [];
        this.speechFrames = 1;
        this.quiet = 0;
        this.taken = 0;
      }
      return;
    }
    this.current.push(frame);
    if (speech) {
      this.speechFrames += 1;
      this.quiet = 0;
    } else {
      this.quiet += 1;
    }
    if (this.quiet >= PAUSE_FRAMES || this.current.length >= MAX_FRAMES) this.close();
  }

  private close(): void {
    if (this.current && this.speechFrames >= MIN_SPEECH_FRAMES) {
      this.closedPhrases.push({ index: this.count, samples: join(this.current), closed: true });
      this.count += 1;
    }
    this.current = null;
    this.speechFrames = 0;
    this.quiet = 0;
    this.taken = 0;
  }

  /** The recording ended: whatever is still open becomes a finished phrase. */
  finish(): void {
    this.close();
  }

  /** The next thing worth sending: a finished phrase first (its words are kept), else the open one if it grew. */
  next(): Phrase | null {
    const done = this.closedPhrases.shift();
    if (done) return done;
    if (!this.current || this.speechFrames < MIN_SPEECH_FRAMES || this.current.length === this.taken) return null;
    this.taken = this.current.length;
    return { index: this.count, samples: join(this.current), closed: false };
  }
}

/** Phrase texts in order, the open phrase's latest guess last. */
export class PhraseText {
  private texts: string[] = [];

  set(index: number, text: string): string {
    this.texts[index] = text.trim();
    return this.texts.filter(Boolean).join(' ');
  }
}

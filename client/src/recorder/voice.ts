/** The voice in short WAV pieces (16 kHz mono), for the transcript. Only runs when the person asked for one. */
export const PIECE_MS = 15_000;
export const RATE = 16_000;

export function wav(samples: Float32Array): Blob {
  const data = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (at: number, value: string) => [...value].forEach((c, i) => data.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  data.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVEfmt ');
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, 1, true);
  data.setUint32(24, RATE, true);
  data.setUint32(28, RATE * 2, true);
  data.setUint16(32, 2, true);
  data.setUint16(34, 16, true);
  text(36, 'data');
  data.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => data.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true));
  return new Blob([data], { type: 'audio/wav' });
}

/** Whether a piece holds anything to read (silence isn't sent). */
export function hasSound(samples: Float32Array, floor = 0.01): boolean {
  let loud = 0;
  for (let i = 0; i < samples.length; i += 16) if (Math.abs(samples[i]) > floor) loud += 1;
  return loud > 40;
}

export class VoicePieces {
  private node: AudioWorkletNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private blocks: Float32Array[] = [];
  private count = 0;
  private n = 0;
  private startMs = 0;
  paused = false;

  constructor(
    private context: AudioContext, // made at RATE: the browser resamples what it is given
    private elapsed: () => number,
    private onPiece: (n: number, atMs: number, piece: Blob) => void,
  ) {}

  async start(stream: MediaStream): Promise<void> {
    await this.context.audioWorklet.addModule('/recorder/pcm-worklet.js');
    this.source = this.context.createMediaStreamSource(stream);
    this.node = new AudioWorkletNode(this.context, 'aicser-pcm', { numberOfOutputs: 0 });
    this.node.port.onmessage = (e: MessageEvent<Float32Array>) => this.take(e.data);
    this.source.connect(this.node);
    this.startMs = this.elapsed();
  }

  private take(block: Float32Array): void {
    if (this.paused) return;
    this.blocks.push(block);
    this.count += block.length;
    if (this.count >= (RATE * PIECE_MS) / 1000) this.cut();
  }

  private cut(): void {
    if (!this.count) return;
    const all = new Float32Array(this.count);
    let at = 0;
    for (const b of this.blocks) {
      all.set(b, at);
      at += b.length;
    }
    const startedAt = this.startMs;
    this.blocks = [];
    this.count = 0;
    this.startMs = this.elapsed();
    if (hasSound(all)) {
      this.onPiece(this.n, startedAt, wav(all));
      this.n += 1;
    }
  }

  stop(): void {
    this.cut();
    this.source?.disconnect();
    if (this.node) this.node.port.onmessage = null;
    this.node?.disconnect();
    void this.context.close();
  }
}

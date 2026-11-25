/**
 * Sends a recording to the server while it is made, in pieces of a few megabytes, so a crash loses seconds, not the
 * recording. Pieces that fail are sent again (the server replaces a piece sent twice); nothing is dropped.
 */
import { buildApiRequest } from '@/utils/api';

export const PART_BYTES = 4 * 1024 * 1024;

export async function putRaw(endpoint: string, body: Blob): Promise<void> {
  const { url, headers } = await buildApiRequest(endpoint, { method: 'PUT', body });
  const res = await fetch(url, {
    method: 'PUT', body, credentials: 'include', headers: { ...headers, 'Content-Type': 'application/octet-stream' },
  });
  if (!res.ok) {
    const body_ = (await res.json().catch(() => ({}))) as { detail?: unknown };
    const error = new Error(typeof body_.detail === 'string' ? body_.detail : `HTTP ${res.status}`) as Error & { status?: number };
    error.status = res.status;
    throw error;
  }
}

type Send = (n: number, piece: Blob) => Promise<void>;

export class PartUploader {
  private held: Blob[] = [];
  private heldBytes = 0;
  private next = 0;
  private queue: Promise<void> = Promise.resolve();
  private first: Blob | null = null;
  /** A piece that will never be taken (the recording is too large, or is gone). */
  failed: Error | null = null;
  sentBytes = 0;

  constructor(
    private send: Send,
    private type: string,
    private wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
    private tries = 8,
  ) {}

  add(chunk: Blob): void {
    if (!chunk.size) return;
    this.held.push(chunk);
    this.heldBytes += chunk.size;
    if (this.heldBytes >= PART_BYTES) this.flush();
  }

  flush(): void {
    if (!this.heldBytes) return;
    const piece = new Blob(this.held, { type: this.type });
    this.held = [];
    this.heldBytes = 0;
    const n = this.next;
    this.next += 1;
    if (n === 0) this.first = piece;
    this.enqueue(n, piece);
  }

  /** Send the first piece again, changed (its header, once the length is known). */
  replaceFirst(change: (first: Blob) => Promise<Blob>): void {
    const first = this.first;
    if (!first) return;
    this.queue = this.queue.then(async () => {
      if (this.failed) return;
      const changed = await change(first);
      if (changed !== first) await this.attempt(0, changed);
    });
  }

  async done(): Promise<void> {
    this.flush();
    await this.queue;
    if (this.failed) throw this.failed;
  }

  private enqueue(n: number, piece: Blob): void {
    this.queue = this.queue.then(() => this.attempt(n, piece));
  }

  private async attempt(n: number, piece: Blob): Promise<void> {
    for (let i = 0; i < this.tries && !this.failed; i += 1) {
      try {
        await this.send(n, piece);
        this.sentBytes += piece.size;
        return;
      } catch (error) {
        const status = (error as { status?: number }).status;
        if (status && status >= 400 && status < 500 && ![401, 408, 425, 429].includes(status)) {
          this.failed = error as Error;
          return;
        }
        await this.wait(Math.min(30_000, 1000 * 2 ** i));
      }
    }
    this.failed ??= new Error('offline');
  }
}

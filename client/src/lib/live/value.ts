import * as Y from 'yjs';
import type { LiveRoom } from './room';
import { readJson, reuse, writeJson, type Json, type LiveJsonOptions } from './json';

/** A file's JSON shared in a room: read it, change it, hear the others' changes. */
export class LiveValue<T extends object> {
  current: T;
  private map: Y.Map<unknown>;
  private listeners = new Set<(next: T, prev: T) => void>();

  /** `fill: false` when the room holds more than this value: whoever fills it writes all of it at once (`write`). */
  constructor(private room: LiveRoom, private options: LiveJsonOptions, private saved: T, { fill = true }: { fill?: boolean } = {}) {
    this.map = room.doc.getMap('value');
    if (fill) room.fill(() => this.write());
    this.current = this.map.size ? reuse(saved, readJson(this.map) as unknown as T) : saved;
    this.map.observeDeep(this.onDeep);
  }

  /** Writes the saved value into the room (inside `room.fill`). */
  write(): void {
    writeJson(this.map, this.saved as unknown as { [k: string]: Json }, this.options);
  }

  /** This person's change. */
  set(next: T): void {
    if (next === this.current) return;
    this.room.doc.transact(() => writeJson(this.map, next as unknown as { [k: string]: Json }, this.options), this);
    this.current = next;
  }

  onRemote(listener: (next: T, prev: T) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  stop(): void {
    this.map.unobserveDeep(this.onDeep);
    this.listeners.clear();
  }

  private onDeep = (_: unknown, transaction: Y.Transaction) => {
    if (transaction.origin === this) return;
    const prev = this.current;
    this.current = reuse(prev, readJson(this.map) as unknown as T);
    if (this.current !== prev) this.listeners.forEach((l) => l(this.current, prev));
  };
}

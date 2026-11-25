import * as Y from 'yjs';
import type { LiveRoom } from './room';
import { readJson, reuse, writeJson, type Json, type LiveJsonOptions } from './json';

/** A file's JSON shared in a room: read it, change it, hear the others' changes. */
export class LiveValue<T extends object> {
  current: T;
  private map: Y.Map<unknown>;
  private listeners = new Set<(next: T, prev: T) => void>();

  constructor(private room: LiveRoom, private options: LiveJsonOptions, saved: T) {
    this.map = room.doc.getMap('value');
    if (room.seed) room.fill(() => writeJson(this.map, saved as unknown as { [k: string]: Json }, options));
    this.current = this.map.size ? reuse(saved, readJson(this.map) as unknown as T) : saved;
    this.map.observeDeep(this.onDeep);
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

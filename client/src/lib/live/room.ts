import * as Y from 'yjs';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness';
import type { Socket } from 'socket.io-client';
import { acquireLiveSocket } from './socket';
import { useOrganizationStore } from '@/stores/useOrganizationStore';

export type LiveKind = 'document' | 'presentation' | 'notebook' | 'workbook';

export interface LivePeer {
  sid: string;
  client_id: number | null;
  user_id: string;
  name: string;
  color: string;
  role: 'edit' | 'view';
  /** Saves the file for the room. */
  saves: boolean;
}

export interface LiveSaved {
  version: number;
  /** The socket of the person in the room who saved; null or someone outside the room when it came from elsewhere. */
  session: string | null;
  actor: string;
}

type JoinReply =
  | { ok: true; role: 'edit' | 'view'; epoch: string; seed: boolean; updates: ArrayBuffer[]; sid: string; peers: LivePeer[] }
  | { ok: false; reason: string };

const SEND_MS = 60;
const AWARENESS_MS = 80;
const JOIN_TIMEOUT_MS = 6000;

const bytes = (b: ArrayBuffer | Uint8Array): Uint8Array => (b instanceof Uint8Array ? b : new Uint8Array(b));

/**
 * One file being edited together: a Yjs document kept in step with everyone else in the room through the server
 * (ee/modules/collaboration/live.py), who is there, and who saves. Opened with `openLiveRoom`.
 */
export class LiveRoom {
  readonly doc = new Y.Doc();
  readonly awareness = new Awareness(this.doc);
  role: 'edit' | 'view' = 'view';
  peers: LivePeer[] = [];
  sid = '';
  /** Nothing in the room yet: whoever holds the seed fills it from the saved file, each part of it once. */
  seed = false;
  private filledParts = new Set<string>();
  connected = false;
  private epoch = '';
  private queue: Uint8Array[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private awarenessTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<() => void>();
  private savedListeners = new Set<(saved: LiveSaved) => void>();
  private lostListeners = new Set<() => void>();
  private closed = false;

  constructor(readonly kind: LiveKind, readonly id: string, private socket: Socket, private release: () => void) {
    this.doc.on('update', this.onLocal);
    this.awareness.on('update', this.onAwareness);
    socket.on('live:update', this.onRemote);
    socket.on('live:awareness', this.onRemoteAwareness);
    socket.on('live:peers', this.onPeers);
    socket.on('live:saved', this.onSaved);
    socket.on('live:closed', this.onClosed);
    socket.on('connect', this.onConnect);
    socket.on('disconnect', this.onDisconnect);
  }

  /** People here besides this tab. */
  get others(): LivePeer[] {
    return this.peers.filter((p) => p.sid !== this.sid);
  }
  get saves(): boolean {
    return this.peers.some((p) => p.sid === this.sid && p.saves);
  }
  get empty(): boolean {
    return this.doc.store.clients.size === 0;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  onSavedElsewhere(listener: (saved: LiveSaved) => void): () => void {
    this.savedListeners.add(listener);
    return () => this.savedListeners.delete(listener);
  }
  /** The room went on without this tab (a long disconnection), or access ended: show the saved file again. */
  onLost(listener: () => void): () => void {
    this.lostListeners.add(listener);
    return () => this.lostListeners.delete(listener);
  }

  async join(): Promise<boolean> {
    const reply = await this.ask<JoinReply>('live:join', {
      kind: this.kind,
      id: this.id,
      client_id: this.doc.clientID,
      organization_id: useOrganizationStore.getState().currentOrganization?.id ?? null,
    });
    if (!reply?.ok) return false;
    const updates = reply.updates.map(bytes);
    if (this.epoch && this.epoch !== reply.epoch && updates.length) {
      this.lose();
      return false;
    }
    this.epoch = reply.epoch;
    this.role = reply.role;
    this.sid = reply.sid;
    this.seed = reply.seed && this.empty;
    this.filledParts.clear();
    this.connected = true;
    if (updates.length) Y.applyUpdate(this.doc, Y.mergeUpdates(updates), 'remote');
    // What this tab has and the room doesn't (typed while away, or a room that restarted).
    if (!this.empty && this.role === 'edit') {
      const missing = updates.length
        ? Y.encodeStateAsUpdate(this.doc, Y.encodeStateVectorFromUpdate(Y.mergeUpdates(updates)))
        : Y.encodeStateAsUpdate(this.doc);
      if (missing.length > 2) this.send(missing);
    }
    this.onPeers({ kind: this.kind, id: this.id, peers: reply.peers });
    return true;
  }

  /**
   * Put one part of the saved file in an empty room (its text, its page setup…). Filling one part leaves the turn for the
   * others: a document has two, and the first to come once took the turn, so the text was never put in.
   */
  fill(part: string, write: () => void): void {
    if (!this.seed || this.filledParts.has(part)) return;
    this.filledParts.add(part);
    this.doc.transact(write, 'seed');
  }

  /** Wait for whoever is filling the room; false when nobody did. */
  async filled(ms = 4000): Promise<boolean> {
    if (!this.empty) return true;
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.doc.off('update', done);
        resolve(!this.empty);
      };
      const timer = setTimeout(done, ms);
      this.doc.on('update', done);
    });
  }

  close(): void {
    if (this.closed) return;
    this.flush();
    this.closed = true;
    removeAwarenessStates(this.awareness, [this.doc.clientID], 'closing');
    this.socket.emit('live:leave', { kind: this.kind, id: this.id });
    this.socket.off('live:update', this.onRemote);
    this.socket.off('live:awareness', this.onRemoteAwareness);
    this.socket.off('live:peers', this.onPeers);
    this.socket.off('live:saved', this.onSaved);
    this.socket.off('live:closed', this.onClosed);
    this.socket.off('connect', this.onConnect);
    this.socket.off('disconnect', this.onDisconnect);
    this.awareness.destroy();
    this.doc.destroy();
    this.release();
  }

  /** Send what is waiting now (before leaving). */
  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.queue.length || !this.connected) return;
    const update = Y.mergeUpdates(this.queue);
    this.queue = [];
    this.send(update);
  }

  private ask<T>(event: string, data: unknown): Promise<T | null> {
    return new Promise((resolve) => {
      this.socket.timeout(JOIN_TIMEOUT_MS).emit(event, data, (error: Error | null, reply: T) => resolve(error ? null : reply));
    });
  }

  private send(update: Uint8Array): void {
    this.socket.emit('live:update', { kind: this.kind, id: this.id, epoch: this.epoch, u: update },
      (reply: { ok: boolean; reason?: string; count?: number; compact?: boolean } | undefined) => {
        if (reply?.ok && reply.compact && this.saves) {
          this.socket.emit('live:compact', {
            kind: this.kind, id: this.id, epoch: this.epoch, state: Y.encodeStateAsUpdate(this.doc), count: reply.count,
          });
        } else if (reply && !reply.ok && reply.reason === 'rejoin' && !this.closed) {
          void this.join();
        } else if (reply && !reply.ok) {
          this.lose();
        }
      });
  }

  private onLocal = (update: Uint8Array, origin: unknown) => {
    if (origin === 'remote' || this.role !== 'edit') return;
    this.queue.push(update);
    this.timer ??= setTimeout(() => this.flush(), SEND_MS);
  };
  private mine = (data: { kind: string; id: string }) => data.kind === this.kind && data.id === this.id;
  private onRemote = (data: { kind: string; id: string; u: ArrayBuffer }) => {
    if (this.mine(data)) Y.applyUpdate(this.doc, bytes(data.u), 'remote');
  };
  private onAwareness = (_: unknown, origin: unknown) => {
    if (origin === 'remote') return;
    this.awarenessTimer ??= setTimeout(() => {
      this.awarenessTimer = null;
      if (this.closed || !this.connected) return;
      this.socket.emit('live:awareness', {
        kind: this.kind, id: this.id, epoch: this.epoch, u: encodeAwarenessUpdate(this.awareness, [this.doc.clientID]),
      });
    }, AWARENESS_MS);
  };
  private onRemoteAwareness = (data: { kind: string; id: string; u: ArrayBuffer }) => {
    if (this.mine(data)) applyAwarenessUpdate(this.awareness, bytes(data.u), 'remote');
  };
  private onPeers = (data: { kind: string; id: string; peers: LivePeer[] }) => {
    if (!this.mine(data)) return;
    this.peers = data.peers;
    // Cursors of people who left go with them.
    const here = new Set(data.peers.map((p) => p.client_id));
    const left = [...this.awareness.getStates().keys()].filter((id) => id !== this.doc.clientID && !here.has(id));
    if (left.length) removeAwarenessStates(this.awareness, left, 'remote');
    // Someone new sees this tab's cursor without waiting for it to move.
    if (this.awareness.getLocalState()) this.onAwareness(null, 'join');
    this.listeners.forEach((l) => l());
  };
  private onSaved = (data: { kind: string; id: string } & LiveSaved) => {
    if (this.mine(data)) this.savedListeners.forEach((l) => l(data));
  };
  private onClosed = (data: { kind: string; id: string }) => {
    if (this.mine(data)) this.lose();
  };
  private onConnect = () => {
    if (!this.closed && this.epoch) void this.join();
  };
  private onDisconnect = () => {
    this.connected = false;
    this.listeners.forEach((l) => l());
  };
  private lose(): void {
    this.connected = false;
    this.lostListeners.forEach((l) => l());
  }
}

/** Join a file's room. null: editing alone (no live editing in this plan or edition, or no connection). */
export async function openLiveRoom(kind: LiveKind, id: string): Promise<LiveRoom | null> {
  const held = acquireLiveSocket();
  if (!held) return null;
  const room = new LiveRoom(kind, id, held.socket, held.release);
  if (await room.join()) return room;
  room.close();
  return null;
}

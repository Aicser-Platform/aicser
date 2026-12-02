import { useEffect, useState, useSyncExternalStore } from 'react';
import type { LiveKind, LivePeer, LiveRoom } from '@/lib/live/room';

const isEnterprise = ['enterprise', 'ee'].includes((process.env.NEXT_PUBLIC_EDITION || '').toLowerCase());

export type LiveStatus = 'connecting' | 'live' | 'solo';

/**
 * The room for editing a file together. `connecting` for a moment, then `live`, or `solo` when this plan, edition or
 * connection has no live editing (the editor then saves with version checks, as always). A viewer in an empty room is
 * `solo` until an editor comes. `generation` changes when the saved file must be shown again from the start.
 */
export function useLiveRoom(kind: LiveKind, id: string, enabled = true): { room: LiveRoom | null; status: LiveStatus; generation: number } {
  const [state, setState] = useState<{ room: LiveRoom | null; status: LiveStatus; generation: number }>({
    room: null, status: isEnterprise && enabled ? 'connecting' : 'solo', generation: 0,
  });

  useEffect(() => {
    if (!isEnterprise || !enabled) return undefined;
    let on = true;
    let room: LiveRoom | null = null;
    setState((s) => ({ ...s, room: null, status: 'connecting' }));
    void (async () => {
      try {
        const { openLiveRoom } = await import('@/lib/live/room');
        room = await openLiveRoom(kind, id);
      } catch {
        room = null;
      }
      if (!on) return room?.close();
      if (!room) return setState((s) => ({ ...s, room: null, status: 'solo' }));
      const held = room;
      held.onLost(() => {
        if (on) setState((s) => ({ room: null, status: 'solo', generation: s.generation + 1 }));
      });
      if (!held.seed && held.empty) {
        // Someone else is filling it; a viewer alone waits for an editor and reads the saved file meanwhile.
        if (!(await held.filled(held.role === 'edit' ? 4000 : 500))) {
          if (held.role === 'edit') {
            await held.join(); // whoever was filling it left: this tab may now
            if (!held.seed && held.empty) {
              held.close();
              if (on) setState((s) => ({ ...s, room: null, status: 'solo' }));
              return undefined;
            }
          } else {
            if (on) setState((s) => ({ ...s, room: null, status: 'solo' }));
            await held.filled(86_400_000);
          }
        }
      }
      if (on && room) setState((s) => ({ ...s, room: held, status: 'live' }));
      return undefined;
    })();
    return () => {
      on = false;
      room?.close();
    };
  }, [kind, id, enabled]);

  return state;
}

const nobody: LivePeer[] = [];

/** Who else has it open; changes as people come and go. */
export function useLivePeers(room: LiveRoom | null): LivePeer[] {
  return useSyncExternalStore(
    (notify) => (room ? room.onChange(notify) : () => undefined),
    () => (room ? room.peers : nobody),
    () => nobody,
  );
}

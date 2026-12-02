import { io, type Socket } from 'socket.io-client';
import { getCeBearerToken } from '@/auth/ce/bearerToken';
import { useAuthStore } from '@/stores/useAuthStore';
import { setLiveSession } from './session';

let shared: { socket: Socket; token: string; users: number } | null = null;

/** One connection for every live room in this tab; closed when the last room is left. */
export function acquireLiveSocket(): { socket: Socket; release: () => void } | null {
  const token = useAuthStore.getState().session?.access_token || getCeBearerToken();
  if (!token || typeof window === 'undefined') return null;
  if (shared && shared.token !== token) {
    shared.socket.disconnect();
    shared = null;
  }
  if (!shared) {
    const socket = io(window.location.origin, {
      path: '/socket.io',
      addTrailingSlash: false, // the app would redirect '/socket.io/', and an upgrade can't follow a redirect
      transports: ['websocket', 'polling'],
      auth: { token }, // in the handshake, never the URL
    });
    socket.on('connect', () => setLiveSession(socket.id ?? null));
    socket.on('disconnect', () => setLiveSession(null));
    shared = { socket, token, users: 0 };
  }
  const held = shared;
  held.users += 1;
  let released = false;
  return {
    socket: held.socket,
    release: () => {
      if (released) return;
      released = true;
      held.users -= 1;
      if (held.users === 0) {
        held.socket.disconnect();
        setLiveSession(null);
        if (shared === held) shared = null;
      }
    },
  };
}

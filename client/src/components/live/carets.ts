import type { LiveRoom } from '@/lib/live/room';

/** How this person appears to the others: the name and colour the server gave them. */
export function liveUser(room: LiveRoom): { name: string; color: string } {
  const me = room.peers.find((p) => p.sid === room.sid);
  return { name: me?.name ?? 'Someone', color: me?.color ?? '#00c2cb' };
}

/** Another person's caret in a document: a thin line in their colour with their name above it. Both come from the
 * server's list of who is here (by the caret's client), never from what their browser says. */
export const liveCaret = (room: LiveRoom) => (_said: Record<string, unknown>, clientId?: number): HTMLElement => {
  const user = room.peers.find((p) => p.client_id === clientId);
  const color = user?.color ?? '#00c2cb';
  const caret = document.createElement('span');
  caret.className = 'live-caret';
  caret.style.borderColor = color;
  const label = document.createElement('span');
  label.className = 'live-caret__label';
  label.style.backgroundColor = color;
  label.textContent = user?.name ?? '…';
  caret.append(label);
  return caret;
};

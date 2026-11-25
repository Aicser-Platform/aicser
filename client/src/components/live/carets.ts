import type { LiveRoom } from '@/lib/live/room';

/** How this person appears to the others: the name and colour the server gave them. */
export function liveUser(room: LiveRoom): { name: string; color: string } {
  const me = room.peers.find((p) => p.sid === room.sid);
  return { name: me?.name ?? 'Someone', color: me?.color ?? '#00c2cb' };
}

/** Another person's caret in a document: a thin line in their colour with their name above it. */
export function liveCaret(user: Record<string, unknown>): HTMLElement {
  const color = typeof user.color === 'string' ? user.color : '#00c2cb';
  const caret = document.createElement('span');
  caret.className = 'live-caret';
  caret.style.borderColor = color;
  const label = document.createElement('span');
  label.className = 'live-caret__label';
  label.style.backgroundColor = color;
  label.textContent = typeof user.name === 'string' ? user.name : 'Someone';
  caret.append(label);
  return caret;
}

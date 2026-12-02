/** This browser's place in the live rooms (its socket), sent with saves so a room knows who saved. No dependencies:
 * every request may read it. */
let current: string | null = null;

export const liveSession = (): string | null => current;
export function setLiveSession(sid: string | null): void {
  current = sid;
}

// Which look the AI character has (Settings › General): the logo's cube or a dolphin. A UI preference on this
// browser only, under the same name and format as Aicser Desktop's (`aicser.ai.look`, a JSON string).
import { useSyncExternalStore } from 'react';

export type AiBuddyLook = 'cube' | 'dolphin';

const KEY = 'aicser.ai.look';
const listeners = new Set<() => void>();

function read(): AiBuddyLook {
  try {
    return JSON.parse(window.localStorage.getItem(KEY) ?? '"cube"') === 'dolphin' ? 'dolphin' : 'cube';
  } catch {
    return 'cube';
  }
}

export function setAiBuddyLook(look: AiBuddyLook): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(look));
  } catch {
    // only a preference
  }
  listeners.forEach((l) => l());
}

export function useAiBuddyLook(): AiBuddyLook {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    read,
    () => 'cube'
  );
}

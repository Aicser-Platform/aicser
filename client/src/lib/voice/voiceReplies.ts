'use client';

/**
 * The account preference "Answer my voice with voice" (``voiceReplies`` in users/settings), read by every ask box
 * and by Telegram. On until the person turns it off; unknown (offline, signed out) counts as on.
 */
import { useEffect, useState } from 'react';
import { fetchApi } from '@/utils/api';

let known: boolean | null = null;
let loading: Promise<boolean> | null = null;
const listeners = new Set<(on: boolean) => void>();

export function voiceRepliesFrom(settings: unknown): boolean {
  const value = settings && typeof settings === 'object' ? (settings as Record<string, unknown>).voiceReplies : undefined;
  return value !== false;
}

export function loadVoiceReplies(): Promise<boolean> {
  if (known !== null) return Promise.resolve(known);
  loading ??= fetchApi('users/settings')
    .then((data: { settings?: unknown } | null) => voiceRepliesFrom(data?.settings))
    .catch(() => true)
    .then((on) => {
      known = on;
      loading = null;
      return on;
    });
  return loading;
}

/** After Settings saves: every open ask box follows at once. */
export function setVoiceRepliesKnown(on: boolean) {
  known = on;
  listeners.forEach((listener) => listener(on));
}

export function useVoiceReplies(): boolean {
  const [on, setOn] = useState(known ?? true);
  useEffect(() => {
    let live = true;
    listeners.add(setOn);
    void loadVoiceReplies().then((value) => {
      if (live) setOn(value);
    });
    return () => {
      live = false;
      listeners.delete(setOn);
    };
  }, []);
  return on;
}

export function __resetVoiceReplies() {
  known = null;
  loading = null;
  listeners.clear();
}

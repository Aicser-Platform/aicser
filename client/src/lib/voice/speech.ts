/**
 * Reading answers aloud. The install's own speech service goes first (/ai/speech: self-hosted, Khmer included, the
 * audio never leaves the install); where it isn't set up or doesn't answer, the browser's own voices read it. One
 * thing speaks at a time across the app: starting another answer, or Stop, ends the one before.
 */
import { useSyncExternalStore } from 'react';
import { fetchApiBlob } from '@/utils/api';

/** /ai/speech takes up to 2000 characters a request. */
const SERVER_MAX = 1800;
/** The first piece is short, so the voice starts within a moment and the rest is made while it speaks. */
const FIRST_MAX = 180;
/** Chrome cuts a long utterance off after ~15 s, so the browser reads sentence-sized pieces. */
const BROWSER_MAX = 220;

/** The words of an answer as they'd be said: no code, tables, links' addresses, list marks or emphasis. */
export function speakableText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s*\|.*\|\s*$/gm, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '')
    .replace(/(\*\*|__|\*|_|~~)(\S(?:[\s\S]*?\S)?)\1/g, '$2')
    .replace(/^\s*[-*_]{3,}\s*$/gm, ' ')
    // A heading or list line without its own stop gets one, so the voice pauses there instead of running on.
    .replace(/([\p{L}\p{N})%])[ \t]*$/gmu, '$1.')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

/** Short forms said the way a person would say them (English text only; other languages read as written). */
const SPOKEN_EN: [RegExp, string][] = [
  [/\bYoY\b/g, 'year over year'], [/\bMoM\b/g, 'month over month'], [/\bQoQ\b/g, 'quarter over quarter'],
  [/\bWoW\b/g, 'week over week'], [/\bYTD\b/g, 'year to date'], [/\bvs\.?(?=\s)/g, 'versus'],
  [/\be\.g\.,?/g, 'for example'], [/\bi\.e\.,?/g, 'that is'], [/\bapprox\./g, 'about'],
  // 2023–2024, 10-20%: "to"; $1.2M, 3.4B, 12k: the word.
  [/(\d)\s?[–—-]\s?(\d)/g, '$1 to $2'],
  [/(\d(?:[.,]\d+)?)\s?[Kk]\b/g, '$1 thousand'], [/(\d(?:[.,]\d+)?)\s?M\b/g, '$1 million'],
  [/(\d(?:[.,]\d+)?)\s?(?:B|bn)\b/g, '$1 billion'],
];
export function spokenForms(text: string, lang: string): string {
  if (!lang.toLowerCase().startsWith('en')) return text;
  return SPOKEN_EN.reduce((out, [re, words]) => out.replace(re, words), text);
}

/** Pieces of at most ``max`` characters, cut at sentence ends (then at spaces) so no word is split. */
export function pieces(text: string, max: number): string[] {
  const sentences = text.match(/[^.!?។\n]+(?:[.!?។]+|\n|$)/g) ?? [text];
  const out: string[] = [];
  let cur = '';
  const push = (s: string) => {
    const v = s.trim();
    if (v) out.push(v);
  };
  for (const raw of sentences) {
    let s = raw;
    while (s.length > max) {
      const cut = s.lastIndexOf(' ', max) > max / 2 ? s.lastIndexOf(' ', max) : max;
      push(cur);
      cur = '';
      push(s.slice(0, cut));
      s = s.slice(cut);
    }
    if ((cur + s).length > max) {
      push(cur);
      cur = s;
    } else cur += s;
  }
  push(cur);
  return out;
}

type Snapshot = { id: string | null; loading: boolean };
let state: Snapshot = { id: null, loading: false };
const listeners = new Set<() => void>();
const set = (next: Snapshot) => {
  state = next;
  listeners.forEach((l) => l());
};

let run = 0;
let audio: HTMLAudioElement | null = null;
/** Set once the install says it has no speech service, so later answers go straight to the browser. */
let serverOff = false;

function stopPlayback() {
  if (audio) {
    audio.pause();
    URL.revokeObjectURL(audio.src);
    audio = null;
  }
  if (typeof window !== 'undefined' && window.speechSynthesis) window.speechSynthesis.cancel();
}

export function stopSpeaking() {
  run += 1;
  stopPlayback();
  set({ id: null, loading: false });
}

function play(blob: Blob, mine: number): Promise<void> {
  return new Promise((resolve, reject) => {
    if (mine !== run) return resolve();
    audio = new Audio(URL.createObjectURL(blob));
    audio.onended = () => resolve();
    audio.onerror = () => reject(new Error('playback'));
    audio.play().catch(reject);
  });
}

const fetchSpeech = (text: string) =>
  fetchApiBlob('/ai/speech', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) })
    .then((r) => r.blob);

/** The first sentence or two on their own (the voice starts sooner), then pieces as large as the service takes. */
export function firstShort(text: string): string[] {
  const [first, ...rest] = pieces(text, FIRST_MAX);
  if (!rest.length) return [first];
  return [first, ...pieces(rest.join(' '), SERVER_MAX)];
}

/** Reads every piece on the install's service, fetching the next while one plays. False: it couldn't, use the browser. */
async function viaServer(text: string, mine: number): Promise<boolean> {
  const parts = firstShort(text);
  let next: Promise<Blob> | null = fetchSpeech(parts[0]);
  for (let i = 0; i < parts.length; i += 1) {
    let blob: Blob;
    try {
      blob = await next!;
    } catch (e) {
      const status = (e as { status?: number })?.status;
      // 422: no voice for this text's language there (Khmer on an English-only voice); later texts still try it.
      if (status === 503 || status === 404 || status === 401 || status === 403) serverOff = true;
      return i > 0; // part-way through: stop there rather than start over in another voice
    }
    if (mine !== run) return true;
    if (i === 0) set({ id: state.id, loading: false });
    next = i + 1 < parts.length ? fetchSpeech(parts[i + 1]) : null;
    next?.catch(() => undefined);
    try {
      await play(blob, mine);
    } catch {
      return i > 0;
    }
  }
  return true;
}

/** The language a text is written in, from its script where that says it (Khmer, Thai…); null for Latin text. */
const SCRIPTS: [RegExp, string][] = [
  [/[\u1780-\u17FF]/g, 'km-KH'], [/[\u0E00-\u0E7F]/g, 'th-TH'], [/[\u0E80-\u0EFF]/g, 'lo-LA'], [/[\u1000-\u109F]/g, 'my-MM'],
  [/[\u3040-\u30FF]/g, 'ja-JP'], [/[\uAC00-\uD7AF]/g, 'ko-KR'], [/[\u4E00-\u9FFF]/g, 'zh-CN'],
];
export function textLanguage(text: string): string | null {
  const letters = (text.match(/\p{L}/gu) ?? []).length;
  if (!letters) return null;
  for (const [re, lang] of SCRIPTS) {
    if ((text.match(re) ?? []).length / letters >= 0.3) return lang;
  }
  return null;
}

/** A voice in the language, preferring the browser's default for it and the more natural (remote) ones. */
export function voiceFor(lang: string, voices: SpeechSynthesisVoice[] = window.speechSynthesis.getVoices()): SpeechSynthesisVoice | undefined {
  const base = lang.toLowerCase().split('-')[0];
  const same = voices.filter((v) => v.lang.toLowerCase().replace('_', '-').split('-')[0] === base);
  // The natural-sounding voices say so in their names (Edge "Online (Natural)", Apple "Premium"/"Enhanced", Google's
  // network voices); eSpeak and "compact" voices are the robotic ones.
  const score = (v: SpeechSynthesisVoice) =>
    (/natural|neural|online|premium|enhanced|google|siri/i.test(v.name) ? 4 : 0)
    + (!v.localService ? 2 : 0)
    + (v.lang.toLowerCase().replace('_', '-') === lang.toLowerCase() ? 1 : 0)
    - (/espeak|compact|robot/i.test(v.name) ? 8 : 0);
  return [...same].sort((a, b) => score(b) - score(a) || Number(b.default) - Number(a.default))[0];
}

export const browserCanSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window;

function viaBrowser(text: string, lang: string, mine: number): Promise<boolean> {
  if (!browserCanSpeak()) return Promise.resolve(false);
  const synth = window.speechSynthesis;
  const voice = voiceFor(lang);
  return new Promise((resolve) => {
    const parts = pieces(text, BROWSER_MAX);
    set({ id: state.id, loading: false });
    parts.forEach((p, i) => {
      const u = new SpeechSynthesisUtterance(p);
      u.lang = voice?.lang ?? lang;
      if (voice) u.voice = voice;
      if (i === parts.length - 1) u.onend = () => resolve(true);
      u.onerror = (ev) => resolve(ev.error === 'interrupted' || ev.error === 'canceled');
      synth.speak(u);
    });
    if (mine !== run) synth.cancel();
  });
}

export type SpeakResult = 'done' | 'stopped' | 'unavailable';

/**
 * Read ``text`` (markdown is fine) aloud as ``id``; whatever was speaking stops. ``server: false`` where there's no
 * signed-in person (a published assistant's visitors): the browser's voices only.
 */
export async function speak(id: string, text: string, opts: { lang: string; server?: boolean }): Promise<SpeakResult> {
  stopSpeaking();
  const words = spokenForms(speakableText(text), textLanguage(speakableText(text)) ?? opts.lang);
  if (!words) return 'unavailable';
  const mine = run;
  set({ id, loading: true });
  let ok = false;
  if (opts.server !== false && !serverOff) ok = await viaServer(words, mine);
  if (!ok && mine === run) ok = await viaBrowser(words, textLanguage(words) ?? opts.lang, mine);
  if (mine !== run) return 'stopped';
  set({ id: null, loading: false });
  return ok ? 'done' : 'unavailable';
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const SERVER_SNAPSHOT: Snapshot = { id: null, loading: false };

/** What is speaking now (its id), and whether its audio is still being made. */
export function useSpeaking(): Snapshot {
  return useSyncExternalStore(subscribe, () => state, () => SERVER_SNAPSHOT);
}

/** For tests: forget that the install has no speech service. */
export function __resetSpeech() {
  serverOff = false;
  stopSpeaking();
}

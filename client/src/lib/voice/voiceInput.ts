/**
 * Voice to text. The browser writes the words down itself first: TinyASR in WebAssembly (tinyasr.ts), so no audio
 * leaves it, phrase by phrase as they are spoken (segmenter.ts cuts at pauses). Its language pack (about 36 MB for
 * English and Khmer) is downloaded once and kept by the browser. Where that can't run (an old browser, no pack for
 * the language, the download blocked), the same button records and our server transcribes (/ai/transcribe: a
 * self-hosted Whisper when configured), with live words phrase by phrase and one exact pass when recording stops.
 *
 * Installs that must not download the packs (from GitHub) build with NEXT_PUBLIC_VOICE_BROWSER_SPEECH=false, and every
 * recording then goes to our server.
 */
import { fetchApi } from '@/utils/api';
import { capturePcm, type PcmCapture } from './pcmCapture';
import { screenWords } from './screenWords';
import { PhraseText, Segmenter } from './segmenter';
import { hasBrowserVoice, prepareBrowserVoice, transcribeInBrowser } from './tinyasr';

const SAMPLE_RATE = 16_000;
const MAX_SECONDS = 60;

/** The browser's own voice to text first, unless the install turned it off. */
export const BROWSER_SPEECH_ENABLED = process.env.NEXT_PUBLIC_VOICE_BROWSER_SPEECH !== 'false';

/** Voice cleanup the browser does for free, and one channel: speech models want mono. */
export const MIC_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  channelCount: 1,
};

/** Opus in WebM where supported (Chrome, Firefox, Safari 18.4+), MP4/AAC on older Safari. */
const RECORDING_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];

export function pickRecordingType(isSupported: (type: string) => boolean): string | undefined {
  return RECORDING_TYPES.find((type) => {
    try {
      return isSupported(type);
    } catch {
      return false;
    }
  });
}

export type VoiceSession = { stop: () => void };

type Handlers = {
  lang: string;
  onText: (text: string) => void;
  onEnd: () => void;
  onError: (reason: 'denied' | 'unavailable' | 'empty') => void;
  /** The recording is on its way to the server. */
  onWorking?: () => void;
  /** The browser is getting its voice ready the first time (bytes of the language pack so far, of all). */
  onPreparing?: (done: number, total: number) => void;
};

function wavFrom(samples: Float32Array): Blob {
  const data = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (at: number, value: string) => [...value].forEach((c, i) => data.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  data.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVEfmt ');
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, 1, true);
  data.setUint32(24, SAMPLE_RATE, true);
  data.setUint32(28, SAMPLE_RATE * 2, true);
  data.setUint16(32, 2, true);
  data.setUint16(34, 16, true);
  text(36, 'data');
  data.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => data.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true));
  return new Blob([data], { type: 'audio/wav' });
}

export async function toWav(recording: Blob): Promise<Blob> {
  const context = new AudioContext();
  try {
    const decoded = await context.decodeAudioData(await recording.arrayBuffer());
    const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * SAMPLE_RATE), SAMPLE_RATE);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start();
    return wavFrom((await offline.startRendering()).getChannelData(0));
  } finally {
    void context.close();
  }
}

/** How often the phrase being spoken is sent for live words, and how often the recorder hands over audio. */
export const PREVIEW_EVERY_MS = 2000;
const RECORD_SLICE_MS = 500;

type PreviewDeps = {
  /** The next audio to show words for (WAV), or null when there's nothing new to send. */
  clip: () => Promise<Blob | null>;
  send: (wav: Blob) => Promise<{ text?: string; live?: boolean }>;
  onText: (text: string) => void;
  everyMs?: number;
};

/**
 * Live words while recording: every couple of seconds, transcribe the newest audio with the server's
 * fast model and show it. One request at a time; stops when the server says it has no live mode
 * (paid cloud model) or after repeated failures. The final pass on stop replaces whatever it showed.
 */
export function livePreview({ clip, send, onText, everyMs = PREVIEW_EVERY_MS }: PreviewDeps): { stop: () => void } {
  let stopped = false;
  let busy = false;
  let failures = 0;
  const stop = () => {
    stopped = true;
    window.clearInterval(timer);
  };
  const tick = async () => {
    if (stopped || busy) return;
    busy = true;
    try {
      const wav = await clip();
      if (!wav || stopped) return;
      const result = await send(wav);
      if (stopped) return;
      if (result.live === false) {
        stop();
        return;
      }
      failures = 0;
      if (result.text?.trim()) onText(result.text.trim());
    } catch {
      failures += 1;
      if (failures >= 2) stop();
    } finally {
      busy = false;
    }
  };
  const timer = window.setInterval(() => void tick(), everyMs);
  return { stop };
}

async function recordAndTranscribe(handlers: Handlers): Promise<VoiceSession | null> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    handlers.onError('unavailable');
    return null;
  }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: MIC_CONSTRAINTS });
  } catch {
    handlers.onError('denied');
    return null;
  }
  const mimeType = pickRecordingType((type) => MediaRecorder.isTypeSupported(type));
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
  const chunks: Blob[] = [];
  // The words on screen as they start speaking: names and field names come out spelled the way the page writes them.
  const vocabulary = JSON.stringify(screenWords());
  const limit = window.setTimeout(() => recorder.state === 'recording' && recorder.stop(), MAX_SECONDS * 1000);
  recorder.ondataavailable = (event) => chunks.push(event.data);
  // Live words phrase by phrase: each phrase is sent while it is spoken and once more when it ends, never the whole
  // recording again (that grew with every second) and never silence.
  const segmenter = new Segmenter();
  const phrases = new PhraseText();
  let sending: { index: number } | null = null;
  let capture: PcmCapture | null = null;
  void capturePcm(stream, (samples) => segmenter.push(samples)).then((c) => {
    if (recorder.state === 'recording') capture = c;
    else c?.stop();
  });
  const preview = livePreview({
    clip: async () => {
      const phrase = segmenter.next();
      if (!phrase) return null;
      sending = { index: phrase.index };
      return wavFrom(phrase.samples);
    },
    send: (wav) => {
      const body = new FormData();
      body.append('file', wav, 'voice.wav');
      body.append('preview', 'true');
      if (handlers.lang) body.append('language', handlers.lang);
      body.append('vocabulary', vocabulary);
      return fetchApi<{ text?: string; live?: boolean }>('/ai/transcribe', { method: 'POST', body });
    },
    onText: (text) => {
      if (sending) handlers.onText(phrases.set(sending.index, text));
    },
  });
  recorder.onstop = async () => {
    preview.stop();
    (capture as PcmCapture | null)?.stop();
    window.clearTimeout(limit);
    stream.getTracks().forEach((track) => track.stop());
    if (!chunks.some((chunk) => chunk.size > 0)) {
      // Stopped before any sound was captured: nothing to send.
      handlers.onError('empty');
      handlers.onEnd();
      return;
    }
    handlers.onWorking?.();
    try {
      const body = new FormData();
      body.append('file', await toWav(new Blob(chunks, { type: recorder.mimeType || mimeType })), 'voice.wav');
      if (handlers.lang) body.append('language', handlers.lang);
      body.append('vocabulary', vocabulary);
      const { text } = await fetchApi<{ text: string }>('/ai/transcribe', { method: 'POST', body });
      if (text?.trim()) handlers.onText(text.trim());
      else handlers.onError('empty');
    } catch {
      handlers.onError('unavailable');
    } finally {
      handlers.onEnd();
    }
  };
  recorder.start(RECORD_SLICE_MS);
  return { stop: () => recorder.state === 'recording' && recorder.stop() };
}

/**
 * Records and writes down in the browser (TinyASR): each phrase when it ends, the rest when recording stops. The
 * samples are kept, so a browser that can't write them down after all hands the whole recording to the server.
 */
async function recordInBrowser(handlers: Handlers, server: boolean): Promise<VoiceSession | null> {
  if (!navigator.mediaDevices?.getUserMedia) {
    handlers.onError('unavailable');
    return null;
  }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: MIC_CONSTRAINTS });
  } catch {
    handlers.onError('denied');
    return null;
  }
  const words = screenWords();
  const segmenter = new Segmenter();
  const phrases = new PhraseText();
  let written = '';
  const all: Float32Array[] = [];
  let heard = 0;
  let stopped = false;
  let failed = false;
  const capture = await capturePcm(stream, (samples) => {
    if (stopped) return;
    all.push(samples);
    heard += samples.length;
    segmenter.push(samples);
    if (heard >= MAX_SECONDS * SAMPLE_RATE) void finish();
  });
  if (!capture) {
    stream.getTracks().forEach((track) => track.stop());
    if (server) return recordAndTranscribe(handlers);
    handlers.onError('unavailable');
    return null;
  }
  const ready = prepareBrowserVoice(handlers.lang, handlers.onPreparing).then(
    () => true,
    () => {
      failed = true;
      return false;
    },
  );
  // One phrase at a time, in order: each closed phrase as soon as the pack is ready.
  let queue = Promise.resolve();
  const writeDown = (phrase: { index: number; samples: Float32Array }) => {
    queue = queue.then(async () => {
      if (failed || !(await ready)) return;
      try {
        const text = await transcribeInBrowser(phrase.samples, handlers.lang, words);
        written = phrases.set(phrase.index, text);
        if (written) handlers.onText(written);
      } catch {
        failed = true;
      }
    });
  };
  const timer = window.setInterval(() => {
    for (let phrase = segmenter.next(); phrase; phrase = segmenter.next()) if (phrase.closed) writeDown(phrase);
  }, 500);
  const finish = async () => {
    if (stopped) return;
    stopped = true;
    window.clearInterval(timer);
    capture.stop();
    stream.getTracks().forEach((track) => track.stop());
    segmenter.finish();
    for (let phrase = segmenter.next(); phrase; phrase = segmenter.next()) writeDown(phrase);
    handlers.onWorking?.();
    await queue;
    try {
      if (failed) {
        if (!server || !heard) throw new Error('unavailable');
        const samples = new Float32Array(heard);
        let at = 0;
        for (const part of all) {
          samples.set(part, at);
          at += part.length;
        }
        const body = new FormData();
        body.append('file', wavFrom(samples), 'voice.wav');
        if (handlers.lang) body.append('language', handlers.lang);
        body.append('vocabulary', JSON.stringify(words));
        const { text } = await fetchApi<{ text: string }>('/ai/transcribe', { method: 'POST', body });
        if (text?.trim()) handlers.onText(text.trim());
        else handlers.onError('empty');
      } else if (!written) {
        handlers.onError('empty');
      }
    } catch {
      handlers.onError('unavailable');
    } finally {
      handlers.onEnd();
    }
  };
  return { stop: () => void finish() };
}

/** Starts listening: written down in this browser where it can be, else by our server. */
export async function startVoice(
  handlers: Handlers,
  /** server: false where there's no signed-in person to transcribe for (a published assistant's visitors). */
  opts: { browserSpeech?: boolean; server?: boolean } = {},
): Promise<VoiceSession | null> {
  const server = opts.server ?? true;
  if ((opts.browserSpeech ?? BROWSER_SPEECH_ENABLED) && hasBrowserVoice(handlers.lang)) return recordInBrowser(handlers, server);
  if (server) return recordAndTranscribe(handlers);
  handlers.onError('unavailable');
  return null;
}

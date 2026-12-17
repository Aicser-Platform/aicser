/**
 * Voice to text. The browser's own speech service goes first: live words, no cost. Where it is missing
 * (Firefox) or fails (network, VPN), the same button records and our server transcribes
 * (/ai/transcribe: a self-hosted Whisper when configured, so the audio stays on the server), with
 * live words phrase by phrase (segmenter.ts cuts at pauses) and one exact pass over it all when recording stops.
 *
 * In Chrome that service sends the audio to Google. Installs that must not use it build with
 * NEXT_PUBLIC_VOICE_BROWSER_SPEECH=false, and every recording then goes to our server.
 */
import { fetchApi } from '@/utils/api';
import { capturePcm, type PcmCapture } from './pcmCapture';
import { screenWords } from './screenWords';
import { PhraseText, Segmenter } from './segmenter';

const SAMPLE_RATE = 16_000;
const MAX_SECONDS = 60;

/** The browser's speech service first, unless the install turned it off (its audio goes to the browser vendor). */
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

type Recognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  onresult: (event: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void;
  onerror: (event: { error: string }) => void;
  onend: () => void;
};

/** Starts listening, on the browser's service if it's allowed and works, and on ours if not. */
export async function startVoice(
  handlers: Handlers,
  /** server: false where there's no signed-in person to transcribe for (a published assistant's visitors). */
  opts: { browserSpeech?: boolean; server?: boolean } = {},
): Promise<VoiceSession | null> {
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  const Service = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  const server = opts.server ?? true;
  const useBrowser = (opts.browserSpeech ?? BROWSER_SPEECH_ENABLED) && Boolean(Service);
  if (!useBrowser || !Service) {
    if (server) return recordAndTranscribe(handlers);
    handlers.onError('unavailable');
    return null;
  }

  let active: VoiceSession | null = null;
  let switched = false;
  let userStopped = false;
  let heardAnything = false;
  const rec = new Service();
  rec.continuous = true;
  rec.interimResults = true;
  rec.lang = handlers.lang;
  let final = '';
  const fallbackToServer = () => {
    if (switched) return;
    switched = true;
    if (!server) {
      handlers.onError('unavailable');
      handlers.onEnd();
      return;
    }
    void recordAndTranscribe(handlers).then((session) => {
      active = session;
      if (!session) handlers.onEnd();
    });
  };
  rec.onresult = (event) => {
    let interim = '';
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      if (event.results[i].isFinal) final += event.results[i][0].transcript;
      else interim += event.results[i][0].transcript;
    }
    const combined = (final + interim).trim();
    if (combined) heardAnything = true;
    handlers.onText(final + interim);
  };
  rec.onerror = (event) => {
    if (event.error === 'no-speech' || event.error === 'aborted') return;
    if (event.error === 'not-allowed') {
      handlers.onError('denied');
      return;
    }
    fallbackToServer(); // network, service-not-allowed, language-not-supported: use server STT
  };
  rec.onend = () => {
    // Some Chromium/Linux builds end SpeechRecognition immediately without firing onerror;
    // if the user didn't stop and nothing was heard, fall back to server recording.
    if (!switched && !userStopped && !heardAnything && server) {
      fallbackToServer();
      return;
    }
    if (!switched) handlers.onEnd();
  };
  rec.start();
  return {
    stop: () => {
      userStopped = true;
      if (active) active.stop();
      else rec.stop();
    },
  };
}

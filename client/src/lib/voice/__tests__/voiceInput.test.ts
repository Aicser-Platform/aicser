import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BROWSER_SPEECH_ENABLED, MIC_CONSTRAINTS, livePreview, pickRecordingType, startVoice } from '../voiceInput';

describe('voice input defaults', () => {
  it("writes down in the browser unless the install turned it off", () => {
    expect(BROWSER_SPEECH_ENABLED).toBe(true);
  });

  it('asks the mic for cleaned-up mono speech', () => {
    expect(MIC_CONSTRAINTS).toMatchObject({ echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 });
  });
});

describe('pickRecordingType', () => {
  it('prefers Opus in WebM (Chrome, Firefox, Safari 18.4+)', () => {
    expect(pickRecordingType(() => true)).toBe('audio/webm;codecs=opus');
  });

  it('falls back to MP4 where WebM is not recordable (older Safari)', () => {
    expect(pickRecordingType((type) => type === 'audio/mp4')).toBe('audio/mp4');
  });

  it('leaves the choice to the browser when nothing is known to work, or the check throws', () => {
    expect(pickRecordingType(() => false)).toBeUndefined();
    expect(pickRecordingType(() => { throw new Error('no'); })).toBeUndefined();
  });
});

describe('livePreview', () => {
  const wav = new Blob(['x']);

  async function tick(ms = 2000) {
    await vi.advanceTimersByTimeAsync(ms);
  }

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('shows the words heard so far, every couple of seconds', async () => {
    const onText = vi.fn();
    const send = vi.fn().mockResolvedValueOnce({ text: 'show me', live: true }).mockResolvedValueOnce({ text: 'show me top products', live: true });
    const preview = livePreview({ clip: async () => wav, send, onText });
    await tick();
    await tick();
    preview.stop();
    expect(onText.mock.calls.map((c) => c[0])).toEqual(['show me', 'show me top products']);
  });

  it('sends one clip at a time, and nothing when no new audio arrived', async () => {
    let release: (v: { text: string }) => void = () => {};
    const send = vi.fn(() => new Promise<{ text: string }>((resolve) => (release = resolve)));
    const clip = vi.fn().mockResolvedValueOnce(wav).mockResolvedValue(null);
    const preview = livePreview({ clip, send, onText: () => {} });
    await tick();
    await tick(); // first request still running: skipped
    expect(send).toHaveBeenCalledTimes(1);
    release({ text: 'a' });
    await tick(); // no new audio
    expect(send).toHaveBeenCalledTimes(1);
    preview.stop();
  });

  it('stops for good when the server has no live mode (a paid model would bill every preview)', async () => {
    const send = vi.fn().mockResolvedValue({ text: '', live: false });
    livePreview({ clip: async () => wav, send, onText: () => {} });
    await tick();
    await tick();
    await tick();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('gives up after repeated failures, and ignores answers that arrive after stop', async () => {
    const send = vi.fn().mockRejectedValue(new Error('503'));
    livePreview({ clip: async () => wav, send, onText: () => {} });
    await tick(2000 * 4);
    expect(send).toHaveBeenCalledTimes(2);

    const onText = vi.fn();
    let release: (v: { text: string }) => void = () => {};
    const late = livePreview({ clip: async () => wav, send: () => new Promise((resolve) => (release = resolve)), onText });
    await tick();
    late.stop();
    release({ text: 'stale' });
    await tick();
    expect(onText).not.toHaveBeenCalled();
  });
});

describe('startVoice', () => {
  const handlers = () => ({ lang: 'km-KH', onText: vi.fn(), onEnd: vi.fn(), onError: vi.fn() });

  it('says voice is unavailable where the browser can not write down and there is no server to ask', async () => {
    const h = handlers();
    expect(await startVoice(h, { server: false })).toBeNull();
    expect(h.onError).toHaveBeenCalledWith('unavailable');
  });
});

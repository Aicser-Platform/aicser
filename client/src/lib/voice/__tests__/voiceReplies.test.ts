import { afterEach, describe, expect, it, vi } from 'vitest';

const fetchApi = vi.fn();
vi.mock('@/utils/api', () => ({ fetchApi: (...a: unknown[]) => fetchApi(...a) }));

import { __resetVoiceReplies, loadVoiceReplies, setVoiceRepliesKnown, voiceRepliesFrom } from '../voiceReplies';

afterEach(() => {
  __resetVoiceReplies();
  fetchApi.mockReset();
});

describe('Answer my voice with voice', () => {
  it('is on until the person turns it off', () => {
    expect(voiceRepliesFrom({})).toBe(true);
    expect(voiceRepliesFrom({ voiceReplies: true })).toBe(true);
    expect(voiceRepliesFrom({ voiceReplies: false })).toBe(false);
    expect(voiceRepliesFrom(null)).toBe(true);
  });

  it('reads the account preference once, and counts unknown as on', async () => {
    fetchApi.mockResolvedValue({ settings: { voiceReplies: false } });
    expect(await loadVoiceReplies()).toBe(false);
    expect(await loadVoiceReplies()).toBe(false);
    expect(fetchApi).toHaveBeenCalledTimes(1);

    __resetVoiceReplies();
    fetchApi.mockRejectedValue(new Error('offline'));
    expect(await loadVoiceReplies()).toBe(true);
  });

  it('follows a save in Settings at once', async () => {
    fetchApi.mockResolvedValue({ settings: {} });
    expect(await loadVoiceReplies()).toBe(true);
    setVoiceRepliesKnown(false);
    expect(await loadVoiceReplies()).toBe(false);
  });
});

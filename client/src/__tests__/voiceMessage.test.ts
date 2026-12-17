import { describe, expect, it } from 'vitest';
import { clock, waveOf } from '@/ee/components/voice/VoiceMessage';
import { attachmentRefs } from '@/ee/api/channels';

describe('voice messages', () => {
  it('draws at most 48 bars, the loudest at full height', () => {
    const w = waveOf(Array.from({ length: 500 }, (_, i) => i / 500));
    expect(w).toHaveLength(48);
    expect(Math.max(...w)).toBe(31);
    expect(waveOf([0.1, 0.2])).toEqual([16, 31]);
    expect(waveOf([])).toEqual([]);
  });
  it('does not draw silence as loud', () => expect(Math.max(...waveOf([0.0001, 0.0002]))).toBe(0));
  it('shows time', () => { expect(clock(0)).toBe('0:00'); expect(clock(65.2)).toBe('1:05'); });
  it('sends length and loudness with the file', () => {
    const voice = { seconds: 2, wave: [1] };
    expect(attachmentRefs([{ id: 'a', name: 'v', type: 'audio/webm', size: 1, voice }, { id: 'b', name: 'f', type: 'x', size: 1 }]))
      .toEqual([{ id: 'a', voice }, { id: 'b' }]);
  });
});

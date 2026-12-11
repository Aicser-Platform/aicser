import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { FACE_COLORS, UserAvatar, faceColor } from '@/components/ui/UserAvatar';
import { spokenFrom } from '@/ee/api/chatVoice';

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

describe('UserAvatar', () => {
  it('gives a person the same colour every time, with readable text', () => {
    expect(faceColor('abc')).toBe(faceColor('abc'));
    for (const c of FACE_COLORS) expect(1.05 / (lum(c) + 0.05)).toBeGreaterThanOrEqual(4.5);
  });
  it('shows the picture, the initial, or a plain face', () => {
    const { container, rerender } = render(<UserAvatar id="a" name="demo" src="/x.png" />);
    expect(container.querySelector('img')?.getAttribute('src')).toBe('/x.png');
    rerender(<UserAvatar id="a" name="demo" src={null} />);
    expect(container.textContent).toBe('D');
    rerender(<UserAvatar />);
    expect(container.querySelector('svg')).toBeTruthy();
  });
});

describe('spokenFrom', () => {
  it('reads the recording kept on a question', () => {
    expect(spokenFrom({ voice: { id: 'v', seconds: 3, wave: [1] } }, 'c')?.src).toBe('/api/conversations/c/voice/v');
    expect(spokenFrom({}, 'c')).toBeUndefined();
  });
});

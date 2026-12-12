import { PhraseText, SEGMENT_RATE, Segmenter } from '../segmenter';

const tone = (seconds: number, level = 0.2) => {
  const out = new Float32Array(Math.round(seconds * SEGMENT_RATE));
  for (let i = 0; i < out.length; i += 1) out[i] = level * Math.sin((2 * Math.PI * 220 * i) / SEGMENT_RATE);
  return out;
};
const quiet = (seconds: number) => tone(seconds, 0.001);

describe('Segmenter', () => {
  it('sends nothing for silence', () => {
    const s = new Segmenter();
    s.push(quiet(3));
    expect(s.next()).toBeNull();
  });

  it('sends the phrase being spoken only when it grew, then the finished phrase once at the pause', () => {
    const s = new Segmenter();
    s.push(quiet(0.5));
    s.push(tone(1));
    const open = s.next();
    expect(open).toMatchObject({ index: 0, closed: false });
    expect(open!.samples.length).toBeGreaterThan(SEGMENT_RATE * 0.9); // with a little lead-in
    expect(s.next()).toBeNull(); // no new audio since
    s.push(quiet(1));
    const done = s.next();
    expect(done).toMatchObject({ index: 0, closed: true });
    expect(s.next()).toBeNull();
    s.push(tone(0.5));
    expect(s.next()).toMatchObject({ index: 1, closed: false });
  });

  it('never sends more than a phrase: a long one is cut, so each second goes out a bounded number of times', () => {
    const s = new Segmenter();
    s.push(tone(30));
    const first = s.next();
    expect(first).toMatchObject({ index: 0, closed: true });
    expect(first!.samples.length).toBeLessThanOrEqual(12 * SEGMENT_RATE);
  });

  it('ignores a click too short to be speech, and closes what is open when the recording ends', () => {
    const s = new Segmenter();
    s.push(tone(0.06));
    s.push(quiet(1));
    expect(s.next()).toBeNull();
    s.push(tone(0.8));
    s.finish();
    expect(s.next()).toMatchObject({ index: 0, closed: true });
  });
});

describe('PhraseText', () => {
  it('keeps finished phrases and replaces the open one as better guesses arrive', () => {
    const t = new PhraseText();
    expect(t.set(0, 'show sales')).toBe('show sales');
    expect(t.set(0, 'show sales for Angkor Mart')).toBe('show sales for Angkor Mart');
    expect(t.set(1, 'by month')).toBe('show sales for Angkor Mart by month');
  });
});

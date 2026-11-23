import { describe, expect, it } from 'vitest';
import { hasKhmer, khmerFace, KHMER_DEFAULT, scriptSegments, wordFonts } from './fonts';
import { textRuns } from '../slides/toPptx';
import { THEMES, textElement } from '../slides/model';

describe('Khmer in Word and PowerPoint files', () => {
  it('splits text into Khmer and other stretches, keeping spaces between Khmer words with them', () => {
    expect(scriptSegments('Revenue ប្រាក់ចំណូល សរុប: 237.5 USD')).toEqual([
      { text: 'Revenue ', khmer: false },
      { text: 'ប្រាក់ចំណូល សរុប', khmer: true },
      { text: ': 237.5 USD', khmer: false },
    ]);
    expect(scriptSegments('English only')).toEqual([{ text: 'English only', khmer: false }]);
    expect(hasKhmer('សួស្តី')).toBe(true);
    expect(hasKhmer('hello')).toBe(false);
  });

  it('gives Word a Khmer complex-script face, keeping a chosen Khmer font', () => {
    expect(wordFonts('Calibri')).toEqual({ ascii: 'Calibri', hAnsi: 'Calibri', eastAsia: 'Calibri', cs: KHMER_DEFAULT });
    expect(wordFonts('Battambang').cs).toBe('Battambang');
    expect(khmerFace(undefined)).toBe(KHMER_DEFAULT);
  });

  it('makes Khmer stretches their own PowerPoint runs, in a Khmer face and language', () => {
    const el = textElement({ x: 0, y: 0, w: 400, h: 200, text: 'Q3 ប្រាក់ចំណូល\nTotal', placeholder: 'body' });
    el.style = { ...el.style, bullets: true };
    const runs = textRuns(el, THEMES[0]);
    expect(runs.map((r) => r.text)).toEqual(['Q3 ', 'ប្រាក់ចំណូល', 'Total']);
    expect(runs[1].options).toMatchObject({ fontFace: KHMER_DEFAULT, lang: 'km-KH', breakLine: true });
    expect(runs[0].options).toMatchObject({ bullet: true });
    expect(runs[0].options?.breakLine).toBeUndefined(); // one paragraph: the line breaks after its last run
    expect(runs[2].options).toMatchObject({ bullet: true });
    expect(runs[2].options?.fontFace).toBeUndefined();
  });
});

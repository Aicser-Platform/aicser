import { describe, expect, it } from 'vitest';
import { LID, PACKS, TINYASR_COMMIT, VAD, filesFor, packFor } from '../tinyasrPacks';

describe('TinyASR packs', () => {
  it('pins every file to one upstream commit with its checksum and size', () => {
    for (const f of [...Object.values(PACKS), VAD, LID]) {
      expect(f.url).toContain(`/dkaraush/tinyasr/${TINYASR_COMMIT}/models/`);
      expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(f.size).toBeGreaterThan(0);
    }
    expect(Object.keys(PACKS)).toHaveLength(38);
  });

  it('picks a pack for the speech language', () => {
    expect(packFor('km-KH')).toBe('en-km');
    expect(packFor('en-US')).toBe('en-km');
    expect(packFor('vi-VN')).toBe('vi');
    expect(packFor('th-TH')).toBe('th-lo');
    expect(packFor('es-ES')).toBe('en-es-it-pt');
    expect(packFor('xx')).toBeNull();
  });

  it('brings the language detector only for packs of several languages', () => {
    expect(filesFor('en-km')).toEqual([PACKS['en-km'], VAD, LID]);
    expect(filesFor('vi')).toEqual([PACKS.vi, VAD]);
    expect(filesFor('nope')).toEqual([]);
  });
});

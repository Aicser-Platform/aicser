import { describe, expect, it } from 'vitest';
import { PresentationBodySchema } from './model';
import { SLIDE_TEMPLATES } from './templates';

describe('slide templates', () => {
  it('build valid decks with titled slides and guidance in the notes, nothing invented on the slides', () => {
    for (const tpl of SLIDE_TEMPLATES) {
      const { body, meta } = tpl.make();
      expect(() => PresentationBodySchema.parse(body)).not.toThrow();
      expect(meta.slides).toBe(body.slides.length);
      for (const slide of body.slides) {
        expect(slide.notes.length).toBeGreaterThan(10);
        expect(slide.elements.find((e) => e.placeholder === 'title')?.text).toBeTruthy();
        expect(slide.elements.filter((e) => e.placeholder === 'body').every((e) => e.text === '')).toBe(true);
      }
    }
  });
});

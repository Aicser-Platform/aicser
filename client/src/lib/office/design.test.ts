import { describe, expect, it } from 'vitest';
import { ElementSchema, newSlide } from '@/lib/slides/model';
import { designSlides, designs, designDocument, resolveDesign, withDesign } from './design';

describe('Office designs', () => {
  it('keeps user selections and recognizes named designs', () => {
    expect(resolveDesign(withDesign('Make a report', 'iris'), 'pulse')).toBe('iris');
    expect(resolveDesign('Use Color Path for the roadmap', 'brief')).toBe('orbit');
    expect(resolveDesign('Make a report', 'unknown')).toBe('classic');
  });

  for (const design of designs.filter((d) => d.colors.length)) {
    it(design.name + ' keeps notes, user images and edited shapes', () => {
      const slide = newSlide('title');
      slide.notes = 'Private notes';
      const picture = ElementSchema.parse({
        kind: 'image', id: 'photo', src: 'data:image/png;base64,AAAA', x: 650, y: 90, w: 220, h: 240,
      });
      slide.elements.push(picture);
      const styled = designSlides({ themeId: 'office', slides: [slide] }, design.id);
      const edited = styled.slides[0]!.elements[0]!;
      edited.x += 2;
      const changed = designSlides(styled, 'brief').slides[0]!;
      expect(changed.notes).toBe(slide.notes);
      expect(changed.elements).toContainEqual(picture);
      expect(changed.elements.find((e) => e.id === edited.id)?.x).toBe(edited.x);
      expect(slide.elements).toHaveLength(3);
      const doc = { type: 'doc', content: [{ type: 'image', attrs: { src: picture.src } }] };
      expect(designDocument(doc, design.id)).toEqual(doc);
    });
  }
});

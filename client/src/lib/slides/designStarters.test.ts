import { describe, expect, it } from 'vitest';
import { DESIGN_KEYS, designStarter, dressFromDeck } from './designStarters';
import { ElementSchema, PresentationBodySchema, SlideSchema, newSlide } from './model';

const t = (key: string, values?: Record<string, string | number>) => `${key}${values?.n ?? ''}`;

describe('slide design starters', () => {
  it('give every design a title and content in the person\'s words', () => {
    for (const design of DESIGN_KEYS) {
      const content = designStarter(design, t);
      const words = JSON.stringify(content);
      expect(words.length).toBeGreaterThan(20);
      if (design !== 'quote') expect(content.title).toBe(`names.${design}`);
      expect(words).not.toMatch(/Lorem|TODO/);
    }
  });

  it('keep a designed slide\'s icon, design name and template decoration', () => {
    const svg = 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=';
    const el = ElementSchema.parse({ id: 'i', kind: 'image', x: 0, y: 0, w: 48, h: 48, src: svg, icon: 'rocket', decor: true });
    expect(el.icon).toBe('rocket');
    expect(el.decor).toBe(true);
    expect(SlideSchema.parse({ ...newSlide('title-only'), design: 'process' }).design).toBe('process');
  });

  it('dress a new slide in the deck\'s template look, and leave plain decks alone', () => {
    const bar = ElementSchema.parse({ id: 'bar', kind: 'shape', shape: 'rect', x: 0, y: 0, w: 960, h: 12, fill: '#c2410c', decor: true });
    const content = { ...newSlide('title-only'), design: 'agenda', background: '#fffaf5', elements: [bar] };
    const deck = PresentationBodySchema.parse({ themeId: 'office', slides: [content] });
    const added = { ...newSlide('title-only'), design: 'process' };
    const dressed = dressFromDeck(added, deck);
    expect(dressed.elements[0]!.decor).toBe(true);
    expect(dressed.elements[0]!.id).not.toBe('bar');
    expect(dressed.background).toBe('#fffaf5');
    const title = { ...newSlide('title'), design: 'title' };
    expect(dressFromDeck(title, deck)).toBe(title); // no title slide with decoration to copy from
    const plain = PresentationBodySchema.parse({ themeId: 'office', slides: [newSlide('title-only')] });
    expect(dressFromDeck(added, plain)).toBe(added);
  });
});

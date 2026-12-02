import { describe, expect, it } from 'vitest';
import { countInDeck, replaceInDeck } from './find';
import { newSlide, textElement } from './model';

describe('finding in a deck', () => {
  it('looks in text, tables and notes, and takes what is typed literally', () => {
    const s = { ...newSlide('blank'), notes: 'Price (old)', elements: [textElement({ x: 0, y: 0, w: 9, h: 9, text: 'PRICE (old)\tprice' })] };
    const body = { themeId: 'office', slides: [s, newSlide('blank')] };
    expect(countInDeck(body, 'price')).toEqual({ count: 3, slides: [s.id] });
    expect(countInDeck(body, '(old)').count).toBe(2);
    expect(countInDeck(body, ' ').count).toBe(0);
    const out = replaceInDeck(body, '(old)', '$&');
    expect(out.slides[0].notes).toBe('Price $&');
    expect(out.slides[0].elements[0].text).toBe('PRICE $&\tprice');
  });
});

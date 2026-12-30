import { describe, expect, it } from 'vitest';
import { checkDigit, labelFormat, makeBarcode, scanGate, typedChar } from './codes';

describe('barcodes', () => {
  it('works out the check digit', () => {
    expect(checkDigit('400638133393')).toBe(1);
    expect(checkDigit('03600029145')).toBe(2);
    expect(checkDigit('9638507')).toBe(4);
  });

  it('draws a pack code as itself, and anything else as Code 128', () => {
    expect(labelFormat('4006381333931')).toBe('EAN13');
    expect(labelFormat('036000291452')).toBe('UPC');
    expect(labelFormat('96385074')).toBe('EAN8');
    expect(labelFormat('4006381333930')).toBe('CODE128');
    expect(labelFormat('SHIRT-RED-M')).toBe('CODE128');
    expect(labelFormat('អាវ')).toBeNull();
    expect(labelFormat('')).toBeNull();
  });

  it('makes codes in the range kept for shops, valid and different', () => {
    const made = Array.from({ length: 200 }, makeBarcode);
    expect(new Set(made).size).toBe(200);
    for (const code of made) {
      expect(code).toMatch(/^2\d{12}$/);
      expect(labelFormat(code)).toBe('EAN13');
    }
  });
});

describe('scanning', () => {
  it('counts a pack each time it is shown, and once while it is held still', () => {
    const isNew = scanGate(1000);
    const shown = [0, 300, 900, 1700, 2600].map((now) => isNew('A', now));
    expect(shown).toEqual([true, false, false, false, false]);
    expect(isNew('B', 2700)).toBe(true);
    expect(isNew('A', 3500)).toBe(false);
    expect(isNew('A', 4600)).toBe(true);
  });

  it('reads a scanner whatever language the keyboard is set to', () => {
    const key = (key: string, code: string, shiftKey = false) => typedChar({ key, code, shiftKey });
    expect([
      key('8', 'Digit8'),
      key('៨', 'Digit8'),
      key('๘', 'Numpad8'),
      key('ថ', 'KeyT'),
      key('ធ', 'KeyT', true),
    ]).toEqual(['8', '8', '8', 't', 'T']);
    expect([key('Tab', 'Tab'), key('ArrowLeft', 'ArrowLeft')]).toEqual([null, null]);
  });
});

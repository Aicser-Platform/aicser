import { describe, expect, it } from 'vitest';
import { applyTextStyles, LEGACY_TEXT_FONT_NAMES, TEXT_FONTS, textFontFamily } from '../textStyles';

describe('chart text font', () => {
  it('keeps older generic choices drawing as before', () => {
    expect(textFontFamily('serif')).toBe(TEXT_FONTS.serif);
    expect(textFontFamily('default')).toBeUndefined();
    expect(textFontFamily(undefined)).toBeUndefined();
    expect(LEGACY_TEXT_FONT_NAMES.mono).toBe('Roboto Mono');
  });

  it('draws a named font from the shared list, with the Khmer fallback', () => {
    expect(textFontFamily('Merriweather')).toContain("'Merriweather Variable'");
    expect(textFontFamily('Merriweather')).toContain('Noto Sans Khmer');
    const option = applyTextStyles({ xAxis: {} }, { textFont: 'Merriweather' });
    expect(option.textStyle.fontFamily).toBe(textFontFamily('Merriweather'));
  });
});

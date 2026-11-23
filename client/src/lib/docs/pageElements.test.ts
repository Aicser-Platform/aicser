import { describe, expect, it } from 'vitest';
import { PageSetupSchema, pageMarginsMm, type PageSetup } from './model';
import { hasPageElements, pageBands, pageNumberText, showsBands } from './pageElements';

const base: PageSetup = { size: 'a4', margins: 'normal', orientation: 'portrait' };

describe('page elements', () => {
  it('has none for an older document', () => {
    expect(pageBands(base)).toEqual({ header: null, footer: null });
    expect(hasPageElements(base)).toBe(false);
    expect(hasPageElements({ ...base, header: '   ', pageNumbers: 'none' })).toBe(false);
  });

  it('puts text and numbers in their slots', () => {
    const { header, footer } = pageBands({
      ...base,
      header: ' Report ',
      headerAlign: 'center',
      footer: 'Draft',
      pageNumbers: 'footer',
      pageNumberAlign: 'left',
    });
    expect(header?.center).toEqual([{ kind: 'text', text: 'Report' }]);
    expect(footer?.left).toEqual([
      { kind: 'text', text: 'Draft' },
      { kind: 'number', style: 'number' },
    ]);
  });

  it('numbers alone default to the right of the footer', () => {
    const { header, footer } = pageBands({ ...base, pageNumbers: 'footer' });
    expect(header).toBeNull();
    expect(footer?.right).toEqual([{ kind: 'number', style: 'number' }]);
  });

  it('keeps a second line and puts the date opposite the text', () => {
    const { header } = pageBands({ ...base, header: 'Acme\nConfidential', headerDate: true });
    expect(header?.left).toEqual([{ kind: 'text', text: 'Acme\nConfidential' }]);
    expect(header?.right?.[0]?.kind).toBe('text');
  });

  it('puts a picture on the left of the header', () => {
    const src = 'data:image/png;base64,aaaa';
    const { header } = pageBands({ ...base, headerImage: src, header: 'Acme', headerAlign: 'center' });
    expect(header?.left).toEqual([{ kind: 'image', src }]);
    expect(header?.center).toEqual([{ kind: 'text', text: 'Acme' }]);
  });

  it('uses a preset until a side is set, and still reads an older page', () => {
    expect(pageMarginsMm(base)).toEqual({ top: 25.4, right: 25.4, bottom: 25.4, left: 25.4 });
    expect(pageMarginsMm({ ...base, marginLeft: 30 }).left).toBe(30);
    expect(PageSetupSchema.parse({ size: 'letter' }).size).toBe('letter');
    expect(PageSetupSchema.parse({ size: 'a3', margins: 'moderate' }).margins).toBe('moderate');
  });

  it('formats numbers and skips the first page when asked', () => {
    expect(pageNumberText('number', 3, 7)).toBe('3');
    expect(pageNumberText('pageOf', 3, 7)).toBe('Page 3 of 7');
    expect(showsBands({ ...base, differentFirstPage: true }, 0)).toBe(false);
    expect(showsBands({ ...base, differentFirstPage: true }, 1)).toBe(true);
    expect(showsBands(base, 0)).toBe(true);
  });
});

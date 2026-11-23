import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { documentToDocx } from '@/lib/docs/toDocx';
import { texToMath } from './omml';

describe('office math', () => {
  it('builds an equation Word can typeset, and leaves an unknown command alone', () => {
    expect(texToMath('E = mc^2')).toBeTruthy();
    expect(texToMath('\\frac{1}{2}')).toBeTruthy();
    expect(texToMath('\\sqrt{x}')).toBeTruthy();
    expect(texToMath('\\notacommand{x}')).toBeNull();
  });

  it('writes the equation into the .docx as Office Math', async () => {
    const bytes = await documentToDocx(
      'Math',
      { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'math', attrs: { latex: 'E = mc^2', display: false } }] }] },
      { size: 'a4', margins: 'normal', orientation: 'portrait' }
    );
    const zip = await JSZip.loadAsync(bytes);
    const xml = await zip.file('word/document.xml')!.async('string');
    expect(xml).toContain('oMath');
    expect(xml).not.toContain('$E = mc^2$');
  });
});

import { describe, expect, it } from 'vitest';
import { cellLatex, latexHtml, splitLatex } from './math';

describe('latex', () => {
  it('splits inline and display math out of a line', () => {
    expect(splitLatex('see $x^2$ and $$a+b$$.')).toEqual([
      { math: false, text: 'see ' },
      { math: true, latex: 'x^2', display: false },
      { math: false, text: ' and ' },
      { math: true, latex: 'a+b', display: true },
      { math: false, text: '.' },
    ]);
  });

  it('reads a cell that is only an equation', () => {
    expect(cellLatex('  $E = mc^2$ ')).toEqual({ latex: 'E = mc^2', display: false });
    expect(cellLatex('$$\\frac{1}{2}$$')).toEqual({ latex: '\\frac{1}{2}', display: true });
    expect(cellLatex('hello $x$')).toBeNull();
  });

  it('renders an expression with KaTeX', () => {
    expect(latexHtml('x^2', false)).toContain('katex');
    expect(latexHtml('', false)).toBe('');
  });
});

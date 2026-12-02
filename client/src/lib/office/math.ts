import katex from 'katex';

/** A run of plain text or a TeX expression inside it. */
export type LatexPart = { math: false; text: string } | { math: true; latex: string; display: boolean };

const LATEX = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;

/** Split a line on `$...$` (inline) and `$$...$$` (display). */
export function splitLatex(text: string): LatexPart[] {
  const parts: LatexPart[] = [];
  let last = 0;
  for (const match of text.matchAll(LATEX)) {
    const index = match.index ?? 0;
    if (index > last) parts.push({ math: false, text: text.slice(last, index) });
    const display = match[1] !== undefined;
    parts.push({ math: true, latex: (match[1] ?? match[2] ?? '').trim(), display });
    last = index + match[0].length;
  }
  if (last < text.length || parts.length === 0) parts.push({ math: false, text: text.slice(last) });
  return parts;
}

/** A cell whose whole value is one equation, or null. */
export function cellLatex(text: string): { latex: string; display: boolean } | null {
  const value = text.trim();
  const block = /^\$\$([\s\S]+)\$\$$/.exec(value);
  if (block?.[1]?.trim()) return { latex: block[1].trim(), display: true };
  const inline = /^\$([^$\n]+)\$$/.exec(value);
  if (inline?.[1]?.trim()) return { latex: inline[1].trim(), display: false };
  return null;
}

/** KaTeX HTML for an expression. A broken expression comes back as the source. */
export function latexHtml(latex: string, display: boolean): string {
  const source = latex.trim();
  if (!source) return '';
  try {
    return katex.renderToString(source, { throwOnError: false, displayMode: display, output: 'html' });
  } catch {
    return source;
  }
}

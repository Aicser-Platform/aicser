/**
 * Wrap text should show the whole value: the column grows until the text fits or it reaches a
 * comfortable width, then the row grows to the wrapped lines. A word wider than that width still
 * widens the column, so nothing is clipped mid-word.
 */

const PAD = 16;
/** Past this, a paragraph wraps and the row grows instead of the column becoming a page wide. */
export const WRAP_COLUMN_CAP = 420;

export interface WrapMeasure {
  (text: string): number;
}

/** Lines a wrapped cell draws, splitting on spaces and then on characters that still do not fit. */
export function wrappedLines(text: string, width: number, measure: WrapMeasure): string[] {
  const limit = Math.max(width, 0);
  const fits = (s: string) => !s || measure(s) <= limit;
  const pieces = (word: string): string[] => {
    if (fits(word)) return [word];
    const out: string[] = [];
    let cur = '';
    for (const ch of word) {
      const next = cur + ch;
      if (cur && !fits(next)) {
        out.push(cur);
        cur = ch;
      } else cur = next;
    }
    if (cur) out.push(cur);
    return out.length ? out : [word];
  };
  const lines: string[] = [];
  for (const raw of text.split('\n')) {
    let cur = '';
    for (const word of raw.split(' ')) {
      for (const part of pieces(word)) {
        const trial = cur ? `${cur} ${part}` : part;
        if (!cur || fits(trial)) cur = trial;
        else {
          lines.push(cur);
          cur = part;
        }
      }
    }
    lines.push(cur);
  }
  return lines.length ? lines : [''];
}

export interface WrapFit {
  columnWidth: number;
  rowHeight: number;
  lines: number;
}

/**
 * The column and row a wrapped value needs. The column never shrinks. The row is the height of
 * the lines at that column (IronCalc's own line box: font size, 1.5 leading, 8px of padding).
 */
export function wrapFit(
  text: string,
  columnWidth: number,
  fontSize: number,
  measure: WrapMeasure
): WrapFit {
  const size = Math.max(1, fontSize || 13);
  let longestWord = 0;
  let full = 0;
  for (const line of text.split('\n')) {
    full = Math.max(full, measure(line));
    for (const word of line.split(' ')) longestWord = Math.max(longestWord, measure(word));
  }
  const minForWord = longestWord + PAD;
  const comfortable = Math.min(Math.max(full + PAD, minForWord), Math.max(WRAP_COLUMN_CAP, minForWord));
  const column = Math.max(columnWidth, Math.ceil(comfortable));
  const inner = Math.max(8, column - 8);
  const lines = wrappedLines(text, inner, measure);
  const rowHeight = Math.ceil((lines.length - 1) * size * 1.5 + 8 + size);
  return { columnWidth: column, rowHeight, lines: lines.length };
}

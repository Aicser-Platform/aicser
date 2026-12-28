/** Barcodes a shop reads and makes. */

/** The check digit of an EAN or UPC code, from its other digits: weights 3 and 1 from the right. */
export function checkDigit(digits: string): number {
  const sum = [...digits].reverse().reduce((s, d, i) => s + Number(d) * (i % 2 ? 1 : 3), 0);
  return (10 - (sum % 10)) % 10;
}

const isRetail = (code: string) => /^\d+$/.test(code) && checkDigit(code.slice(0, -1)) === Number(code.slice(-1));

/** How a code is drawn: as the pack's own barcode when it is one, else Code 128, which takes any plain text. */
export function labelFormat(code: string): 'EAN13' | 'UPC' | 'EAN8' | 'CODE128' | null {
  if (isRetail(code)) {
    if (code.length === 13) return 'EAN13';
    if (code.length === 12) return 'UPC';
    if (code.length === 8) return 'EAN8';
  }
  return /^[\x20-\x7e]+$/.test(code) ? 'CODE128' : null;
}

/**
 * A new barcode for a product that has none: an EAN-13 starting with 2, the range kept for a shop's own use, so it
 * never matches a real pack and every scanner reads it.
 */
export function makeBarcode(): string {
  const random = crypto.getRandomValues(new Uint8Array(11));
  const body = `2${[...random].map((n) => n % 10).join('')}`;
  return `${body}${checkDigit(body)}`;
}

/**
 * Lets a code through when it comes into the camera's view, not while it stays there: showing a pack three times
 * counts three, holding it still counts one. A code is gone once it hasn't been read for ``awayMs``.
 */
export function scanGate(awayMs = 1200): (code: string, now: number) => boolean {
  const seen = new Map<string, number>();
  return (code, now) => {
    const before = seen.get(code);
    seen.set(code, now);
    return before === undefined || now - before > awayMs;
  };
}

/** The character a key stands for. A scanner is a keyboard typing US letters, whatever the computer is set to: with
 * Khmer or Thai on, its digits arrive as that script's, so the key itself decides. */
export function typedChar(e: Pick<KeyboardEvent, 'key' | 'code' | 'shiftKey'>): string | null {
  if (/^[\x20-\x7e]$/.test(e.key)) return e.key;
  if (e.key.length > 1 && e.key !== 'Unidentified' && /^[\x20-\x7e]+$/.test(e.key)) return null;
  const at = /^(?:Digit|Numpad)(\d)$|^Key([A-Z])$/.exec(e.code);
  if (at) return at[1] ?? (e.shiftKey ? at[2]! : at[2]!.toLowerCase());
  return e.code === 'Minus' ? '-' : null;
}

// Fonts offered in Docs and Slides (same list as the desktop app). The name is what the file stores (and Word /
// PowerPoint show); the stack is how the page draws it. Bundled fonts (OFL, @fontsource, styles/office-fonts.css)
// look the same on every computer; system fonts need no download but may fall back. Every stack ends with Noto
// Sans Khmer, so Khmer text in an English font still renders in a Khmer face.

export type FontGroup = 'Sans serif' | 'Serif' | 'Display' | 'Monospace' | 'Khmer' | 'Thai · Japanese · Chinese';

/** The picker's groups, in order. */
export const FONT_GROUPS: FontGroup[] = ['Sans serif', 'Serif', 'Display', 'Monospace', 'Khmer', 'Thai · Japanese · Chinese'];

export interface OfficeFont {
  /** Stored in the file, as Word / PowerPoint name the font. */
  name: string;
  group: FontGroup;
  /** CSS font-family list. */
  stack: string;
  /** Shipped with the app (else a system font). */
  bundled: boolean;
}

const KHMER_FALLBACK = "'Noto Sans Khmer Variable'";
const font = (name: string, group: FontGroup, families: string[], generic: string, bundled = true): OfficeFont => ({
  name,
  group,
  bundled,
  stack: [...families.map((f) => `'${f}'`), KHMER_FALLBACK, generic].join(', '),
});

export const OFFICE_FONTS: OfficeFont[] = [
  // Bundled (OFL, @fontsource) — the same on every machine; each file downloads only when text uses it
  font('Inter', 'Sans serif', ['Inter Variable', 'Inter'], 'sans-serif'),
  font('Roboto', 'Sans serif', ['Roboto Variable', 'Roboto'], 'sans-serif'),
  font('Open Sans', 'Sans serif', ['Open Sans'], 'sans-serif'),
  font('Lato', 'Sans serif', ['Lato'], 'sans-serif'),
  font('Montserrat', 'Sans serif', ['Montserrat'], 'sans-serif'),
  font('Poppins', 'Sans serif', ['Poppins'], 'sans-serif'),
  font('Source Sans 3', 'Sans serif', ['Source Sans 3'], 'sans-serif'),
  font('Nunito', 'Sans serif', ['Nunito'], 'sans-serif'),
  font('Raleway', 'Sans serif', ['Raleway'], 'sans-serif'),
  font('Work Sans', 'Sans serif', ['Work Sans'], 'sans-serif'),
  font('IBM Plex Sans', 'Sans serif', ['IBM Plex Sans'], 'sans-serif'),
  font('Noto Sans', 'Sans serif', ['Noto Sans'], 'sans-serif'),
  font('DM Sans', 'Sans serif', ['DM Sans'], 'sans-serif'),
  font('Manrope', 'Sans serif', ['Manrope'], 'sans-serif'),
  font('Fira Sans', 'Sans serif', ['Fira Sans'], 'sans-serif'),
  font('Plus Jakarta Sans', 'Sans serif', ['Plus Jakarta Sans'], 'sans-serif'),
  font('Space Grotesk', 'Sans serif', ['Space Grotesk'], 'sans-serif'),
  font('Outfit', 'Sans serif', ['Outfit'], 'sans-serif'),
  font('Barlow', 'Sans serif', ['Barlow'], 'sans-serif'),
  font('Merriweather', 'Serif', ['Merriweather Variable', 'Merriweather'], 'serif'),
  font('Lora', 'Serif', ['Lora'], 'serif'),
  font('IBM Plex Serif', 'Serif', ['IBM Plex Serif'], 'serif'),
  font('Noto Serif', 'Serif', ['Noto Serif'], 'serif'),
  font('PT Serif', 'Serif', ['PT Serif'], 'serif'),
  font('Libre Baskerville', 'Serif', ['Libre Baskerville'], 'serif'),
  font('Source Serif 4', 'Serif', ['Source Serif 4'], 'serif'),
  font('EB Garamond', 'Serif', ['EB Garamond'], 'serif'),
  font('Playfair Display', 'Display', ['Playfair Display'], 'serif'),
  font('Oswald', 'Display', ['Oswald'], 'sans-serif'),
  font('DM Serif Display', 'Display', ['DM Serif Display'], 'serif'),
  font('Bebas Neue', 'Display', ['Bebas Neue'], 'sans-serif'),
  font('Roboto Mono', 'Monospace', ['Roboto Mono Variable', 'Roboto Mono'], 'monospace'),
  font('JetBrains Mono', 'Monospace', ['JetBrains Mono'], 'monospace'),
  // Widely installed system faces (cross-platform stacks; they fall back where missing)
  font('Arial', 'Sans serif', ['Arial', 'Helvetica Neue', 'Helvetica'], 'sans-serif', false),
  font('Helvetica', 'Sans serif', ['Helvetica Neue', 'Helvetica', 'Arial'], 'sans-serif', false),
  font('Calibri', 'Sans serif', ['Calibri', 'Carlito', 'Candara'], 'sans-serif', false),
  font('Segoe UI', 'Sans serif', ['Segoe UI', 'SegoeUI', 'system-ui'], 'sans-serif', false),
  font('Tahoma', 'Sans serif', ['Tahoma', 'Geneva'], 'sans-serif', false),
  font('Trebuchet MS', 'Sans serif', ['Trebuchet MS', 'Trebuchet', 'Lucida Sans Unicode'], 'sans-serif', false),
  font('Verdana', 'Sans serif', ['Verdana', 'Geneva'], 'sans-serif', false),
  font('Times New Roman', 'Serif', ['Times New Roman', 'Times'], 'serif', false),
  font('Georgia', 'Serif', ['Georgia', 'Times'], 'serif', false),
  font('Garamond', 'Serif', ['Garamond', 'EB Garamond', 'Palatino Linotype', 'Book Antiqua'], 'serif', false),
  font('Palatino', 'Serif', ['Palatino Linotype', 'Palatino', 'Book Antiqua'], 'serif', false),
  font('Courier New', 'Monospace', ['Courier New', 'Courier'], 'monospace', false),
  font('Consolas', 'Monospace', ['Consolas', 'Menlo', 'Monaco', 'Liberation Mono'], 'monospace', false),
  // Khmer
  font('Kantumruy Pro', 'Khmer', ['Kantumruy Pro Variable', 'Kantumruy Pro'], 'sans-serif'),
  font('Noto Sans Khmer', 'Khmer', ['Noto Sans Khmer Variable', 'Noto Sans Khmer'], 'sans-serif'),
  font('Noto Serif Khmer', 'Khmer', ['Noto Serif Khmer Variable', 'Noto Serif Khmer'], 'serif'),
  font('Battambang', 'Khmer', ['Battambang'], 'serif'),
  font('Hanuman', 'Khmer', ['Hanuman'], 'serif'),
  font('Siemreap', 'Khmer', ['Siemreap'], 'sans-serif'),
  font('Moul', 'Khmer', ['Moul'], 'serif'),
  font('Koulen', 'Khmer', ['Koulen'], 'sans-serif'),
  // Thai, Japanese and Chinese (bundled with the app's own type, styles/ui-fonts.css)
  font('Noto Sans Thai', 'Thai · Japanese · Chinese', ['Noto Sans Thai Variable', 'Noto Sans Thai'], 'sans-serif'),
  font('Noto Sans JP', 'Thai · Japanese · Chinese', ['Noto Sans JP Variable', 'Noto Sans JP'], 'sans-serif'),
  font('Noto Sans SC', 'Thai · Japanese · Chinese', ['Noto Sans SC Variable', 'Noto Sans SC'], 'sans-serif'),
];

const BY_NAME = new Map(OFFICE_FONTS.map((f) => [f.name.toLowerCase(), f]));

/**
 * The CSS font-family for a font name: a known font's stack; another name from a file (e.g. one the
 * user has installed) is tried by name first. Undefined = the sheet's default font.
 */
export function fontStack(name: string | null | undefined): string | undefined {
  if (!name) return undefined;
  const known = BY_NAME.get(name.toLowerCase());
  if (known) return known.stack;
  // Only names of letters, digits, spaces, '-', '_' and '.', so quoting is safe.
  return /^[\p{L}\p{N} ._-]{1,64}$/u.test(name) ? `'${name}', ${KHMER_FALLBACK}, sans-serif` : undefined;
}

export const isKnownFont = (name: string | null | undefined) => !!name && BY_NAME.has(name.toLowerCase());

// ── Khmer in Word and PowerPoint files ─────────────────────────────────────────────────────────────────
// Office draws Khmer with a run's complex-script font. A file that names only an English face (Calibri)
// leaves Khmer to whatever Word or PowerPoint substitutes; these give Khmer text a Khmer face and language.

const KHMER_CHARS = /[ក-៿᧠-᧿]/;
const KHMER_RUN = /([ក-៿᧠-᧿]+(?:[ ​]+[ក-៿᧠-᧿]+)*)/;
/** The Khmer face used when the chosen font has no Khmer letters (bundled in the app, free to install). */
export const KHMER_DEFAULT = 'Noto Sans Khmer';
export const KHMER_LANG = 'km-KH';

export const hasKhmer = (text: string) => KHMER_CHARS.test(text);

/** The Khmer face for a font: itself when it is a Khmer font, else Noto Sans Khmer. */
export function khmerFace(name: string | null | undefined): string {
  const known = name ? BY_NAME.get(name.toLowerCase()) : undefined;
  return known?.group === 'Khmer' ? known.name : KHMER_DEFAULT;
}

/** Word's run fonts: the chosen face for Latin and East Asian text, a Khmer face for complex script. */
export function wordFonts(name: string): { ascii: string; hAnsi: string; eastAsia: string; cs: string } {
  return { ascii: name, hAnsi: name, eastAsia: name, cs: khmerFace(name) };
}

/** Text split into Khmer and other stretches, in order (spaces between Khmer words stay with them). */
export function scriptSegments(text: string): { text: string; khmer: boolean }[] {
  return text
    .split(KHMER_RUN)
    .filter((part) => part !== '')
    .map((part) => ({ text: part, khmer: KHMER_CHARS.test(part) }));
}

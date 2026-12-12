/**
 * Words on the screen where someone is speaking, so voice input spells them the way the page writes them: any page
 * (an app's records, a document, a sheet, a chat, the shop, Drive), no list kept per page. The server adds the
 * organization's own words (ee/modules/ai/services/voice_vocabulary.py).
 *
 * Only what the page shows as text: headings, column and field names, labels, names and titles. Never what is typed
 * into a field (a password, a half-written message), never hidden elements.
 */

const SELECTOR = [
  'h1', 'h2', 'h3', 'h4', 'th', 'label', 'legend', 'caption', 'dt',
  '[role="columnheader"]', '[role="tab"]', '[role="heading"]', '[data-voice-term]',
  'td:first-child', '[role="gridcell"]:first-child', 'li > a', 'strong',
].join(',');

const MAX_WORDS = 80;
const MAX_CHARS = 1500;

function clean(text: string): string {
  const word = text.replace(/\s+/g, ' ').trim().replace(/^[\s.,;:·•|–—-]+|[\s.,;:·•|–—-]+$/g, '');
  if (word.length < 2 || word.length > 60) return '';
  if (/^[\d\s.,:/%$€£¥៛+-]+$/.test(word)) return ''; // amounts and dates spell themselves
  return word;
}

function visible(el: Element): boolean {
  if (el.closest('[aria-hidden="true"], [hidden], input, textarea, [contenteditable="true"], script, style')) return false;
  // Hidden by CSS, here or in an ancestor (closed menus, other tabs). Browsers without the check: kept.
  const check = (el as Element & { checkVisibility?: () => boolean }).checkVisibility;
  return check ? check.call(el) : true;
}

/** The page's words, most specific first: the open dialog or drawer, then the main area, then the page title. */
export function screenWords(root: Document = document): string[] {
  const scopes: Element[] = [];
  const dialog = root.querySelector('[role="dialog"]:not([aria-hidden="true"])');
  if (dialog) scopes.push(dialog);
  const main = root.querySelector('main') ?? root.body;
  if (main && main !== dialog) scopes.push(main);
  const seen = new Set<string>();
  const out: string[] = [];
  let chars = 0;
  const add = (raw: string | null | undefined) => {
    const word = clean(raw ?? '');
    const key = word.toLowerCase();
    if (!word || seen.has(key) || out.length >= MAX_WORDS || chars + word.length > MAX_CHARS) return;
    seen.add(key);
    out.push(word);
    chars += word.length;
  };
  for (const scope of scopes) {
    for (const el of Array.from(scope.querySelectorAll(SELECTOR))) {
      if (out.length >= MAX_WORDS) break;
      if (!visible(el)) continue;
      add(el.getAttribute('data-voice-term') || el.textContent);
    }
  }
  add(root.title);
  return out;
}

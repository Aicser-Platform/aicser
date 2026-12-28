// Ranking and naming for the composer's "/" and "@" lists: the prompts a person or their organization saved become
// "/" shortcuts, and what was used last comes first. Pure, no UI. The same logic as the desktop app's
// packages/shared/src/ai/askShortcuts.ts (copied, not imported: the two repos don't share files yet).

/** A saved prompt as `GET /ai/prompts/saved` lists it: the person's own and the ones shared in the org. */
export interface SavedPromptLike {
  id: string;
  title: string;
  text: string;
  description?: string | null;
  tag?: string | null;
}

/** A saved prompt as a "/" shortcut. */
export interface SavedShortcut {
  id: string;
  /** Typed after "/": "weekly-sales-review". */
  name: string;
  description: string;
  /** Put in the box in place of the shortcut. */
  starts: string;
  /** The mode its tag asks for; null keeps the current one. */
  mode: string | null;
}

/** The saved prompt's tag says which mode it is for, when it says one. */
const MODE_OF_TAG: Record<string, string> = { report: 'executive_report', strategy: 'decision_intelligence' };

/** "Weekly sales review" → "weekly-sales-review" (letters of any script kept, with their vowel signs). */
export function shortcutName(title: string): string {
  return title
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

/** Saved prompts as shortcuts, each under its own name; ``taken`` names (the built-in ones) are never hidden. */
export function savedShortcuts(saved: readonly SavedPromptLike[], taken: Iterable<string>): SavedShortcut[] {
  const used = new Set(taken);
  const out: SavedShortcut[] = [];
  for (const prompt of saved) {
    const base = shortcutName(prompt.title);
    if (!base || !prompt.text.trim()) continue;
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base}-${n}`;
    used.add(name);
    out.push({
      id: `saved:${prompt.id}`,
      name,
      description: prompt.description?.trim() || prompt.title.trim(),
      starts: `${prompt.text.trimEnd()} `,
      mode: MODE_OF_TAG[prompt.tag ?? ''] ?? null,
    });
  }
  return out;
}

/**
 * The items that fit what was typed, best first: names that start with it, then names that contain it, then the
 * description, then names with its letters in order ("rpt" finds "report"). Among equal fits the recently used first.
 */
export function rankShortcuts<T>(
  items: readonly T[],
  query: string,
  nameOf: (item: T) => string,
  idOf: (item: T) => string,
  recent: readonly string[] = [],
  descriptionOf: (item: T) => string = () => '',
): T[] {
  const q = query.trim().toLowerCase();
  const recency = (item: T) => {
    const at = recent.indexOf(idOf(item));
    return at < 0 ? recent.length : at;
  };
  const fit = (item: T): number | null => {
    if (!q) return 0;
    const name = nameOf(item).toLowerCase().replace(/^[/@]/, '');
    if (name.startsWith(q)) return 0;
    if (name.includes(q)) return 1;
    if (descriptionOf(item).toLowerCase().includes(q)) return 2;
    let next = 0;
    for (const letter of name) if (letter === q[next]) next++;
    return next === q.length ? 3 : null;
  };
  return items
    .map((item, order) => ({ item, order, fit: fit(item) }))
    .filter((row): row is { item: T; order: number; fit: number } => row.fit !== null)
    .sort((a, b) => a.fit - b.fit || recency(a.item) - recency(b.item) || a.order - b.order)
    .map((row) => row.item);
}

/** The recently used list after using ``id``: it moves to the front; at most ``keep`` are kept. */
export function usedNow(recent: readonly string[], id: string, keep = 8): string[] {
  return [id, ...recent.filter((r) => r !== id)].slice(0, keep);
}

/** A key that belongs to the input method (Khmer, Japanese, Chinese being composed), not to the box. */
export function composingKey(event: { nativeEvent?: { isComposing?: boolean }; keyCode?: number }): boolean {
  return Boolean(event.nativeEvent?.isComposing) || event.keyCode === 229;
}

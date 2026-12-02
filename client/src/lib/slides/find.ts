import type { PresentationBody } from './model';

const pattern = (find: string) => new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
const count = (text: string, find: string) => (find ? [...text.matchAll(pattern(find))].length : 0);

/** How often, and the slides it is on. */
export function countInDeck(body: PresentationBody, find: string): { count: number; slides: string[] } {
  let total = 0;
  const slides: string[] = [];
  if (!find.trim()) return { count: 0, slides };
  for (const s of body.slides) {
    const n = s.elements.reduce((sum, e) => sum + count(e.text, find), 0) + count(s.notes, find);
    if (n) slides.push(s.id);
    total += n;
  }
  return { count: total, slides };
}

export function replaceInDeck(body: PresentationBody, find: string, swap: string): PresentationBody {
  const change = (text: string) => (count(text, find) ? text.replace(pattern(find), () => swap) : text);
  return { ...body, slides: body.slides.map((s) => ({ ...s, notes: change(s.notes), elements: s.elements.map((e) => ({ ...e, text: change(e.text) })) })) };
}

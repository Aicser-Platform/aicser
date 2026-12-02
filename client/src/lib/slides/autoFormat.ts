import type { PresentationBody } from './model';

/** A deck that is still the blank title slide: no words typed, no pictures or shapes added. */
export function deckIsEmpty(body: PresentationBody): boolean {
  return (
    body.slides.length > 0 &&
    body.slides.every((slide) => slide.elements.every((el) => !!el.placeholder && !el.text.trim()))
  );
}

/** The look a story starts in. Applying the story to a deck that already has slides changes only this. */
export const STORY_THEME: Record<string, string> = {
  pitch: 'office',
  qbr: 'office',
  status: 'office',
  sales: 'paper',
  training: 'forest',
};

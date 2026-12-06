/** Starter content for the editor's "New slide › Designs": the server's slide designs lay it out (POST
 * /api/office-files/slides/design); the words come from the person's language and are meant to be typed over. */

import type { PresentationBody, Slide } from './model';

export const DESIGN_KEYS = [
  'big_number',
  'comparison',
  'timeline',
  'process',
  'matrix',
  'funnel',
  'cycle',
  'org_chart',
  'icon_grid',
  'table',
  'agenda',
  'actions',
  'team',
  'quote',
] as const;

export type DesignKey = (typeof DESIGN_KEYS)[number];

type T = (key: string, values?: Record<string, string | number>) => string;

const n = (count: number) => Array.from({ length: count }, (_, i) => i + 1);

export function designStarter(design: DesignKey, t: T): Record<string, unknown> {
  const title = t(`names.${design}`);
  const detail = t('sample.detail');
  switch (design) {
    case 'big_number':
      return { title, stats: n(3).map((i) => ({ value: '00', label: t('sample.label', { n: i }) })) };
    case 'comparison':
      return {
        title,
        columns: n(2).map((i) => ({ heading: t('sample.option', { n: i }), points: n(3).map((j) => t('sample.point', { n: j })) })),
      };
    case 'timeline':
      return { title, events: n(4).map((i) => ({ when: t('sample.when', { n: i }), label: t('sample.milestone', { n: i }), detail })) };
    case 'process':
      return { title, steps: n(4).map((i) => ({ label: t('sample.step', { n: i }), detail })) };
    case 'matrix':
      return {
        title,
        x_axis: { label: t('sample.x_axis') },
        y_axis: { label: t('sample.y_axis') },
        quadrants: n(4).map((i) => ({ heading: t('sample.quadrant', { n: i }), text: detail })),
      };
    case 'funnel':
      return { title, stages: n(4).map((i) => ({ label: t('sample.stage', { n: i }), value: '00' })) };
    case 'cycle':
      return { title, items: n(4).map((i) => ({ label: t('sample.step', { n: i }), detail })) };
    case 'org_chart':
      return {
        title,
        root: {
          name: t('sample.name'),
          role: t('sample.role'),
          children: n(3).map(() => ({ name: t('sample.name'), role: t('sample.role') })),
        },
      };
    case 'icon_grid':
      return { title, items: ['target', 'users', 'chart-column'].map((icon, i) => ({ icon, heading: t('sample.label', { n: i + 1 }), text: detail })) };
    case 'table':
      return {
        title,
        header: n(3).map((i) => t('sample.column', { n: i })),
        rows: n(3).map(() => n(3).map(() => '—')),
      };
    case 'agenda':
      return { title, items: n(4).map((i) => t('sample.topic', { n: i })) };
    case 'actions':
      return { title, actions: n(3).map((i) => ({ action: t('sample.action', { n: i }), owner: t('sample.owner'), when: t('sample.due') })) };
    case 'team':
      return { title, people: n(4).map(() => ({ name: t('sample.name'), role: t('sample.role') })) };
    case 'quote':
      return { quote: t('sample.quote'), author: t('sample.name'), role: t('sample.role') };
  }
}

const TITLE_DESIGNS = new Set(['title', 'section', 'closing']);

/** A designed slide in the deck's company-template look: the decoration (marked `decor`) and background of a slide
 * of the same kind already in the deck, behind the new slide's content. Decks without a template are unchanged. */
export function dressFromDeck(slide: Slide, deck: PresentationBody): Slide {
  const kind = (s: Slide) => (TITLE_DESIGNS.has(s.design ?? '') ? 'title' : 'content');
  const source = deck.slides.find((s) => kind(s) === kind(slide) && s.elements.some((e) => e.decor));
  if (!source) return slide;
  const decor = source.elements.filter((e) => e.decor).map((e) => ({ ...e, id: crypto.randomUUID(), group: null }));
  return { ...slide, background: slide.background ?? source.background, elements: [...decor, ...slide.elements] };
}

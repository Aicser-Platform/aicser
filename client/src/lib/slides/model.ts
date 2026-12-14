import { officeStore } from '@/lib/office/store';
import { z } from 'zod';
import { SHAPE_DEFS, SHAPE_KINDS, anchor, facingSides, type ShapeKind, type Side } from './shapes';

// A Slides presentation: 16:9 slides of positioned elements (text boxes, shapes, pictures) on a 960 × 540 canvas
// (10 × 5.625 in at 96 px/in, PowerPoint's widescreen size), plus a theme and speaker notes.

export const SLIDE_WIDTH = 960;
export const SLIDE_HEIGHT = 540;
/** Text sizes are points; the 960 px canvas is 720 pt wide. */
export const PX_PER_PT = SLIDE_WIDTH / 720;

export const SHAPES = SHAPE_KINDS as [ShapeKind, ...ShapeKind[]];
export type { ShapeKind };
export const SHAPE_LABELS = Object.fromEntries(SHAPE_KINDS.map((k) => [k, SHAPE_DEFS[k].label])) as Record<ShapeKind, string>;

const color = z
  .string()
  .regex(/^#[0-9a-f]{6}$/i)
  .nullable();

export const TextStyleSchema = z.object({
  /** A font name (lib/office/fonts); unset = the theme's heading or body font. */
  fontFamily: z.string().max(64).optional(),
  /** Points. */
  fontSize: z.number().min(4).max(400).default(18),
  /** Unset = the theme's text colour. */
  color: color.optional(),
  bold: z.boolean().default(false),
  italic: z.boolean().default(false),
  underline: z.boolean().default(false),
  strike: z.boolean().default(false),
  /** A tint behind the text (a highlight), separate from the shape fill. */
  highlight: color.optional(),
  align: z.enum(['left', 'center', 'right']).default('left'),
  valign: z.enum(['top', 'middle', 'bottom']).default('top'),
  bullets: z.boolean().default(false),
  /** Numbered lines. When set, bullets are not drawn. */
  numbered: z.boolean().default(false),
});
export type TextStyle = z.infer<typeof TextStyleSchema>;

/** One end of a connector: attached to an element's side, or a free point. */
export const EndSchema = z.object({
  id: z.string().optional(),
  side: z.enum(['top', 'right', 'bottom', 'left']).optional(),
  x: z.number().default(0),
  y: z.number().default(0),
});
export type ConnectorEnd = z.infer<typeof EndSchema>;

export const ANIMATIONS = ['appear', 'fade', 'flyIn', 'zoom', 'wipe'] as const;
export const ANIMATION_LABELS: Record<(typeof ANIMATIONS)[number], string> = {
  appear: 'Appear',
  fade: 'Fade in',
  flyIn: 'Fly in',
  zoom: 'Zoom in',
  wipe: 'Wipe',
};
/** An element's entrance on its slide: with a click (in order), or right after the one before. */
export const AnimationSchema = z.object({
  effect: z.enum(ANIMATIONS),
  start: z.enum(['click', 'after', 'with']).default('click'),
  order: z.number().int().min(0).default(0),
  durationMs: z.number().int().min(100).max(5000).default(500),
  /** Text boxes: one line (bullet) at a time. */
  byParagraph: z.boolean().default(false),
});
export type Animation = z.infer<typeof AnimationSchema>;

export const ElementSchema = z.object({
  id: z.string(),
  kind: z.enum(['text', 'shape', 'image', 'connector', 'table', 'video']),
  /** A video saved in Drive (its file id). Never a remote address. */
  fileId: z.string().max(64).optional(),
  x: z.number(),
  y: z.number(),
  w: z.number().min(1),
  h: z.number().min(0),
  /** Degrees, clockwise. */
  rotation: z.number().default(0),
  /** A layout's title / subtitle / body box: theme fonts and a hint while empty. */
  placeholder: z.enum(['title', 'subtitle', 'body']).optional(),
  /** Tables: the first row is a header. */
  header: z.boolean().optional(),
  /** A picture of an Aicser chart: which one, so it can be drawn again with today's data. */
  chartId: z.string().max(64).optional(),
  shape: z.enum(SHAPES).optional(),
  fill: color.default(null),
  stroke: color.default(null),
  strokeWidth: z.number().min(0).max(50).default(0),
  text: z.string().default(''),
  style: TextStyleSchema.default(TextStyleSchema.parse({})),
  /** Fill gradient: from `fill` to this colour at `gradientAngle` degrees (0 = left to right). */
  gradient: color.default(null),
  gradientAngle: z.number().min(0).max(359).default(90),
  dash: z.enum(['solid', 'dash', 'dot']).default('solid'),
  shadow: z.boolean().default(false),
  /** 0 (invisible) … 1. */
  opacity: z.number().min(0).max(1).default(1),
  /** Elements with the same group id select, move and resize together. */
  group: z.string().nullable().default(null),
  /** Connectors: their two ends, how they route, and arrowheads. */
  start: EndSchema.optional(),
  end: EndSchema.optional(),
  routing: z.enum(['straight', 'elbow']).default('elbow'),
  arrowStart: z.boolean().default(false),
  arrowEnd: z.boolean().default(true),
  animation: AnimationSchema.nullable().default(null),
  /** A web, mail, or in-app link opened from the slide show. */
  href: z
    .string()
    .max(2000)
    .regex(/^(https?:|mailto:|\/(?!\/))/)
    .optional(),
  /** Pictures: inline data only (no remote images: they would track viewers and break .pptx export). SVG is the
   * icons slide designs draw; it is shown as a picture (no scripts run) and saved to PowerPoint as a PNG. */
  src: z
    .string()
    .regex(/^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,/)
    .optional(),
  /** A picture that is an icon from the slide designs' icon set: its name. */
  icon: z.string().max(40).optional(),
  /** Decoration from the organization's slide template (slides added later get the same look). */
  decor: z.boolean().optional(),
  /** How a picture sits in its box or shape. Older decks omit it and stay stretched. */
  pictureFit: z.enum(['fill', 'contain', 'cover']).default('fill'),
});
export type SlideElement = z.infer<typeof ElementSchema>;

export const LAYOUTS = ['title', 'title-content', 'section', 'two-content', 'title-only', 'blank'] as const;
export type LayoutKind = (typeof LAYOUTS)[number];
export const LAYOUT_LABELS: Record<LayoutKind, string> = {
  title: 'Title slide',
  'title-content': 'Title and content',
  section: 'Section header',
  'two-content': 'Two content',
  'title-only': 'Title only',
  blank: 'Blank',
};

export const TRANSITIONS = ['none', 'fade', 'push', 'wipe', 'zoom', 'cover'] as const;
export const TRANSITION_LABELS: Record<(typeof TRANSITIONS)[number], string> = {
  none: 'None',
  fade: 'Fade',
  push: 'Push',
  wipe: 'Wipe',
  zoom: 'Zoom',
  cover: 'Cover',
};

export const SlideSchema = z.object({
  id: z.string(),
  layout: z.enum(LAYOUTS).default('blank'),
  /** How this slide arrives in a slide show. */
  transition: z
    .object({ effect: z.enum(TRANSITIONS).default('none'), durationMs: z.number().int().min(100).max(5000).default(600) })
    .default({ effect: 'none', durationMs: 600 }),
  /** A section starts at this slide (PowerPoint's sections), shown in the slide list and sorter. */
  section: z.string().max(80).nullable().default(null),
  /** Skipped in a slide show. */
  hidden: z.boolean().default(false),
  /** Unset = the theme's background. */
  background: color.default(null),
  elements: z.array(ElementSchema).default([]),
  notes: z.string().default(''),
  /** The slide design it was laid out with (server slide_designs), so it can be laid out again. */
  design: z.string().max(40).optional(),
});
export type Slide = z.infer<typeof SlideSchema>;

export interface Theme {
  id: string;
  name: string;
  background: string;
  title: string;
  text: string;
  accent: string;
  headingFont: string;
  bodyFont: string;
  /** The organization's logo (a data: image), drawn in the top right corner of each slide. */
  logo?: string | null;
}

/** Document colours (saved in the file and exported to PowerPoint), so fixed hex values. */
export const THEMES: Theme[] = [
  {
    id: 'office',
    name: 'Office',
    background: '#ffffff',
    title: '#1f2937',
    text: '#374151',
    accent: '#1971c2',
    headingFont: 'Calibri',
    bodyFont: 'Calibri',
  },
  {
    id: 'midnight',
    name: 'Midnight',
    background: '#111827',
    title: '#ffffff',
    text: '#d1d5db',
    accent: '#f5c400',
    headingFont: 'Inter',
    bodyFont: 'Inter',
  },
  {
    id: 'ocean',
    name: 'Ocean',
    background: '#0c4a6e',
    title: '#ffffff',
    text: '#e0f2fe',
    accent: '#38bdf8',
    headingFont: 'Roboto',
    bodyFont: 'Roboto',
  },
  {
    id: 'paper',
    name: 'Paper',
    background: '#fdf6e3',
    title: '#7c2d12',
    text: '#44403c',
    accent: '#c2410c',
    headingFont: 'Merriweather',
    bodyFont: 'Georgia',
  },
  {
    id: 'forest',
    name: 'Forest',
    background: '#ecfdf5',
    title: '#065f46',
    text: '#1f2937',
    accent: '#059669',
    headingFont: 'Roboto',
    bodyFont: 'Roboto',
  },
  {
    id: 'angkor',
    name: 'Angkor (Khmer)',
    background: '#3b0764',
    title: '#fbbf24',
    text: '#f5f3ff',
    accent: '#fbbf24',
    headingFont: 'Moul',
    bodyFont: 'Kantumruy Pro',
  },
];

export const themeById = (id: string): Theme => THEMES.find((t) => t.id === id) ?? THEMES[0]!;

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
/** The organization's own look, saved in the file (so it presents and exports the same anywhere). */
export const BrandThemeSchema = z.object({
  name: z.string().max(80).default('Your brand'),
  background: hex,
  title: hex,
  text: hex,
  accent: hex,
  headingFont: z.string().max(80),
  bodyFont: z.string().max(80),
  logo: z
    .string()
    .max(400_000)
    .regex(/^data:image\/(png|jpeg|gif|webp);base64,/)
    .nullable()
    .optional(),
});
export type BrandTheme = z.infer<typeof BrandThemeSchema>;
export const BRAND_THEME_ID = 'brand';

/** The theme a presentation uses: its saved brand when it chose it, else a built-in theme. */
export function themeOf(body: { themeId: string; brand?: BrandTheme | null }): Theme {
  if (body.themeId === BRAND_THEME_ID && body.brand) return { id: BRAND_THEME_ID, ...body.brand };
  return themeById(body.themeId);
}

/** PowerPoint's "Header & Footer": date, footer text and slide number along the bottom of each slide. */
export const SlideFooterSchema = z.object({
  text: z.string().max(200).default(''),
  slideNumbers: z.boolean().default(false),
  date: z.boolean().default(false),
  /** Not on title slides (PowerPoint's "Don't show on title slide"). */
  skipTitle: z.boolean().default(true),
  /** A logo or other picture, inline data only. */
  image: z
    .string()
    .max(500_000)
    .regex(/^data:image\/(png|jpeg|gif|webp);base64,/)
    .optional(),
});
export type SlideFooter = z.infer<typeof SlideFooterSchema>;

export const PresentationBodySchema = z.object({
  themeId: z.string().default('office'),
  slides: z.array(SlideSchema).default([]),
  /** Optional: presentations saved before page elements have none. */
  footer: SlideFooterSchema.optional(),
  /** The organization's look, when the theme is "Your brand". */
  brand: BrandThemeSchema.nullable().optional(),
  /** Values shown wherever {{Name}} is written. */
  variables: z.record(z.string().max(80), z.string().max(500)).optional(),
});
export interface PresentationBody extends Record<string, unknown> {
  themeId: string;
  slides: Slide[];
  footer?: SlideFooter;
  brand?: BrandTheme | null;
  variables?: Record<string, string>;
}

export const presentationStore = officeStore<PresentationBody>(
  'presentation',
  (body) => PresentationBodySchema.parse(body),
  'presentation'
);

export const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

const style = (patch: Partial<TextStyle>): TextStyle => TextStyleSchema.parse(patch);

export function textElement(patch: Partial<SlideElement> & Pick<SlideElement, 'x' | 'y' | 'w' | 'h'>): SlideElement {
  return ElementSchema.parse({ id: newId(), kind: 'text', ...patch });
}

/** The placeholder boxes a layout starts with. */
export function layoutElements(layout: LayoutKind): SlideElement[] {
  const title = (x: number, y: number, w: number, h: number, size: number, extra: Partial<TextStyle> = {}) =>
    textElement({ x, y, w, h, placeholder: 'title', style: style({ fontSize: size, bold: true, ...extra }) });
  const body = (x: number, y: number, w: number, h: number) =>
    textElement({ x, y, w, h, placeholder: 'body', style: style({ fontSize: 20, bullets: true }) });
  const subtitle = (x: number, y: number, w: number, h: number, align: TextStyle['align']) =>
    textElement({ x, y, w, h, placeholder: 'subtitle', style: style({ fontSize: 22, align }) });
  switch (layout) {
    case 'title':
      return [
        title(80, 150, 800, 130, 44, { align: 'center', valign: 'bottom' }),
        subtitle(80, 295, 800, 80, 'center'),
      ];
    case 'title-content':
      return [title(60, 30, 840, 96, 34, { valign: 'middle' }), body(60, 130, 840, 370)];
    case 'section':
      return [title(80, 190, 800, 110, 40, { valign: 'bottom' }), subtitle(80, 305, 800, 60, 'left')];
    case 'two-content':
      return [title(60, 30, 840, 96, 34, { valign: 'middle' }), body(60, 130, 410, 370), body(490, 130, 410, 370)];
    case 'title-only':
      return [title(60, 30, 840, 96, 34, { valign: 'middle' })];
    case 'blank':
      return [];
  }
}

/**
 * Change a slide's layout and keep the text already typed in matching placeholders
 * (first title, first subtitle, then each body box). Pictures and shapes stay.
 */
export function applyLayout(slide: Slide, layout: LayoutKind): Slide {
  const next = layoutElements(layout);
  const used = new Set<string>();
  const take = (placeholder: NonNullable<SlideElement['placeholder']>) => {
    const found = slide.elements.find((el) => el.placeholder === placeholder && !used.has(el.id));
    if (!found) return '';
    used.add(found.id);
    return found.text;
  };
  const elements = next.map((el) => (el.placeholder ? { ...el, text: take(el.placeholder) } : el));
  const extras = slide.elements.filter((el) => !used.has(el.id) && !el.placeholder);
  return { ...slide, layout, elements: [...elements, ...extras] };
}

export function newSlide(layout: LayoutKind): Slide {
  return SlideSchema.parse({ id: newId(), layout, background: null, elements: layoutElements(layout), notes: '' });
}

export const blankPresentation = (): { title: string; body: PresentationBody; meta: Record<string, unknown> } => ({
  title: 'Untitled presentation',
  body: { themeId: 'office', slides: [newSlide('title')] },
  meta: { slides: 1 },
});

export const PLACEHOLDER_HINTS: Record<NonNullable<SlideElement['placeholder']>, string> = {
  title: 'Click to add title',
  subtitle: 'Click to add subtitle',
  body: 'Click to add text',
};

/** Font name for an element: its own, else the theme's heading font for titles and body font otherwise. */
export function elementFont(el: SlideElement, theme: Theme): string {
  return el.style.fontFamily ?? (el.placeholder === 'title' ? theme.headingFont : theme.bodyFont);
}

/** Text colour for an element: its own, else the theme's title or text colour. */
export function elementColor(el: SlideElement, theme: Theme): string {
  return el.style.color ?? (el.placeholder === 'title' ? theme.title : theme.text);
}

/** A copy with fresh ids (duplicate, paste), moved by `offset`. */
export function copyElement(el: SlideElement, offset = 0): SlideElement {
  return copyElements([el], offset)[0]!;
}

export function cloneSlide(slide: Slide): Slide {
  return { ...slide, id: newId(), section: null, elements: copyElements(slide.elements, 0) };
}

/**
 * Copies of several elements (duplicate, paste, a copied slide) with fresh ids: connectors between
 * copied elements attach to the copies, and copied groups become new groups.
 */
export function copyElements(els: SlideElement[], offset = 0): SlideElement[] {
  const ids = new Map(els.map((e) => [e.id, newId()]));
  const groups = new Map<string, string>();
  const regroup = (g: string | null) => (g ? (groups.get(g) ?? (groups.set(g, newId()), groups.get(g)!)) : null);
  const end = (x?: ConnectorEnd) =>
    x && { ...x, id: x.id && ids.has(x.id) ? ids.get(x.id) : undefined, x: x.x + offset, y: x.y + offset };
  return els.map((e) => ({
    ...e,
    id: ids.get(e.id)!,
    x: e.x + offset,
    y: e.y + offset,
    style: { ...e.style },
    group: regroup(e.group),
    ...(e.kind === 'connector' ? { start: end(e.start), end: end(e.end) } : {}),
  }));
}

/** Keeps at least a corner of an element on the slide, and a minimum size. */
export function clampBox<T extends Pick<SlideElement, 'x' | 'y' | 'w' | 'h'>>(box: T, minSize = 8): T {
  const w = Math.max(minSize, box.w);
  const h = Math.max(box.h === 0 ? 0 : minSize, box.h);
  return {
    ...box,
    w,
    h,
    x: Math.min(SLIDE_WIDTH - 10, Math.max(10 - w, box.x)),
    y: Math.min(SLIDE_HEIGHT - 10, Math.max(10 - Math.max(h, 1), box.y)),
  };
}

export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/** The box after dragging a resize handle by (dx, dy); `keepRatio` scales both sides from the corner. */
export function resizeBox(
  box: Pick<SlideElement, 'x' | 'y' | 'w' | 'h'>,
  handle: Handle,
  dx: number,
  dy: number,
  keepRatio: boolean
): { x: number; y: number; w: number; h: number } {
  let { x, y, w, h } = box;
  const min = 8;
  if (handle.includes('e')) w = Math.max(min, box.w + dx);
  if (handle.includes('s')) h = Math.max(min, box.h + dy);
  if (handle.includes('w')) {
    w = Math.max(min, box.w - dx);
    x = box.x + box.w - w;
  }
  if (handle.includes('n')) {
    h = Math.max(min, box.h - dy);
    y = box.y + box.h - h;
  }
  if (keepRatio && handle.length === 2 && box.w > 0 && box.h > 0) {
    const ratio = box.w / box.h;
    // Follow the side that moved more.
    if (w / box.w > h / box.h) h = w / ratio;
    else w = h * ratio;
    if (handle.includes('w')) x = box.x + box.w - w;
    if (handle.includes('n')) y = box.y + box.h - h;
  }
  return { x, y, w, h };
}

/** Snap lines: slide edges and centre, and other elements' edges and centres. */
export function snapMove(
  box: { x: number; y: number; w: number; h: number },
  others: { x: number; y: number; w: number; h: number }[],
  tolerance = 6
): { x: number; y: number; guides: { v: number[]; h: number[] } } {
  const vLines = [0, SLIDE_WIDTH / 2, SLIDE_WIDTH, ...others.flatMap((o) => [o.x, o.x + o.w / 2, o.x + o.w])];
  const hLines = [0, SLIDE_HEIGHT / 2, SLIDE_HEIGHT, ...others.flatMap((o) => [o.y, o.y + o.h / 2, o.y + o.h])];
  const snap = (start: number, size: number, lines: number[]) => {
    let best: { delta: number; line: number } | null = null;
    for (const edge of [start, start + size / 2, start + size]) {
      for (const line of lines) {
        const delta = line - edge;
        if (Math.abs(delta) <= tolerance && (!best || Math.abs(delta) < Math.abs(best.delta))) best = { delta, line };
      }
    }
    return best;
  };
  const sx = snap(box.x, box.w, vLines);
  const sy = snap(box.y, box.h, hLines);
  return {
    x: box.x + (sx?.delta ?? 0),
    y: box.y + (sy?.delta ?? 0),
    guides: { v: sx ? [sx.line] : [], h: sy ? [sy.line] : [] },
  };
}

/** Text of a slide's title placeholder (thumbnails, outline). */
export const slideTitle = (slide: Slide) =>
  slide.elements
    .find((e) => e.placeholder === 'title')
    ?.text.split('\n')[0]
    ?.trim() ?? '';

/** Where a connector's ends are now: attached ends follow their element's side. */
export function connectorEnds(el: SlideElement, elements: SlideElement[]): { from: { x: number; y: number }; fromSide: Side; to: { x: number; y: number }; toSide: Side } {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const a = el.start?.id ? byId.get(el.start.id) : undefined;
  const b = el.end?.id ? byId.get(el.end.id) : undefined;
  const pointA = { x: el.start?.x ?? el.x, y: el.start?.y ?? el.y };
  const pointB = { x: el.end?.x ?? el.x + el.w, y: el.end?.y ?? el.y + el.h };
  const box = (p: { x: number; y: number }) => ({ ...p, w: 0, h: 0 });
  const [autoA, autoB] = facingSides(a ?? box(pointA), b ?? box(pointB));
  const fromSide = (el.start?.side as Side | undefined) ?? autoA;
  const toSide = (el.end?.side as Side | undefined) ?? autoB;
  return { from: a ? anchor(a, fromSide) : pointA, fromSide, to: b ? anchor(b, toSide) : pointB, toSide };
}

/** A connector from one element to another, on the sides that face each other. */
export function connectElements(a: SlideElement, b: SlideElement, patch: Partial<SlideElement> = {}): SlideElement {
  const [sa, sb] = facingSides(a, b);
  const p = anchor(a, sa);
  const q = anchor(b, sb);
  return ElementSchema.parse({
    id: newId(),
    kind: 'connector',
    x: Math.min(p.x, q.x),
    y: Math.min(p.y, q.y),
    w: Math.max(1, Math.abs(q.x - p.x)),
    h: Math.abs(q.y - p.y),
    stroke: '#1f2937',
    strokeWidth: 2,
    start: { id: a.id, side: sa, x: p.x, y: p.y },
    end: { id: b.id, side: sb, x: q.x, y: q.y },
    ...patch,
  });
}

/** Elements in the same group as any of `ids` (selecting one member selects the group). */
export function withGroups(elements: SlideElement[], ids: string[]): string[] {
  const groups = new Set(elements.filter((e) => ids.includes(e.id) && e.group).map((e) => e.group));
  return elements.filter((e) => ids.includes(e.id) || (e.group && groups.has(e.group))).map((e) => e.id);
}

/** Line up the selection (left/center/right/top/middle/bottom) on its own bounds. */
export function alignBoxes<T extends { x: number; y: number; w: number; h: number }>(boxes: T[], how: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'): T[] {
  if (boxes.length < 2) return boxes;
  const left = Math.min(...boxes.map((b) => b.x));
  const right = Math.max(...boxes.map((b) => b.x + b.w));
  const top = Math.min(...boxes.map((b) => b.y));
  const bottom = Math.max(...boxes.map((b) => b.y + b.h));
  return boxes.map((b) => {
    switch (how) {
      case 'left': return { ...b, x: left };
      case 'center': return { ...b, x: (left + right) / 2 - b.w / 2 };
      case 'right': return { ...b, x: right - b.w };
      case 'top': return { ...b, y: top };
      case 'middle': return { ...b, y: (top + bottom) / 2 - b.h / 2 };
      case 'bottom': return { ...b, y: bottom - b.h };
    }
  });
}

/** Even gaps between three or more boxes, across or down (the outer two stay where they are). */
export function distributeBoxes<T extends { id: string; x: number; y: number; w: number; h: number }>(boxes: T[], axis: 'x' | 'y'): T[] {
  if (boxes.length < 3) return boxes;
  const size = axis === 'x' ? 'w' : 'h';
  const sorted = [...boxes].sort((a, b) => a[axis] - b[axis]);
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  const total = sorted.reduce((sum, b) => sum + b[size], 0);
  const gap = (last[axis] + last[size] - first[axis] - total) / (sorted.length - 1);
  let at = first[axis];
  const placed = new Map<string, number>();
  for (const b of sorted) {
    placed.set(b.id, at);
    at += b[size] + gap;
  }
  return boxes.map((b) => ({ ...b, [axis]: placed.get(b.id)! }));
}

/** The order things appear when presenting: elements with an entrance, by order; ties keep slide order. */
export function buildSteps(slide: Slide): string[][] {
  const animated = slide.elements
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => e.animation)
    .sort((a, b) => a.e.animation!.order - b.e.animation!.order || a.i - b.i);
  const steps: string[][] = [];
  for (const { e } of animated) {
    if (e.animation!.start === 'click' || !steps.length) steps.push([e.id]);
    else steps[steps.length - 1]!.push(e.id);
  }
  return steps;
}

export { SHAPE_DEFS };

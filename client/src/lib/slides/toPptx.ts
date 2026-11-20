import PptxGenJS from 'pptxgenjs';
import { FOOTER_BOXES, FOOTER_FONT_PT, slideFooter } from './footer';
import { connectorPoints, shapeDef } from './shapes';
import {
  SLIDE_WIDTH,
  connectorEnds,
  elementColor,
  elementFont,
  themeOf,
  type PresentationBody,
  type SlideElement,
  type Theme,
} from './model';

// Slides presentation → PowerPoint .pptx (pptxgenjs, in the browser). The canvas is PowerPoint's 16:9 size
// (10 × 5.625 in), so positions map 1:1: 96 px per inch. Empty placeholders (their hints) are not exported.

const PX_PER_IN = SLIDE_WIDTH / 10;
const inches = (px: number) => Math.round((px / PX_PER_IN) * 1000) / 1000;
const hex = (color: string) => color.replace('#', '').toUpperCase();

type Slide = ReturnType<PptxGenJS['addSlide']>;

function textProps(el: SlideElement, theme: Theme) {
  return {
    fontFace: elementFont(el, theme),
    fontSize: el.style.fontSize,
    color: hex(elementColor(el, theme)),
    bold: el.style.bold,
    italic: el.style.italic,
    ...(el.style.underline ? { underline: { style: 'sng' as const } } : {}),
    align: el.style.align,
    valign: el.style.valign,
  };
}

function textRuns(el: SlideElement): PptxGenJS.TextProps[] {
  const lines = el.text.split('\n');
  return lines.map((line, i) => ({
    text: line,
    options: { ...(el.style.bullets ? { bullet: true } : {}), ...(i < lines.length - 1 ? { breakLine: true } : {}) },
  }));
}

const PPTX_DASH = { solid: 'solid', dash: 'dash', dot: 'sysDot' } as const;

/** One straight piece of a connector (PowerPoint lines go right/down; flips make the others). */
function addSegment(pres: PptxGenJS, slide: Slide, a: { x: number; y: number }, b: { x: number; y: number }, el: SlideElement, arrows: { begin: boolean; end: boolean }) {
  const flipH = b.x < a.x;
  const flipV = b.y < a.y;
  slide.addShape(pres.ShapeType.line, {
    x: inches(Math.min(a.x, b.x)),
    y: inches(Math.min(a.y, b.y)),
    w: inches(Math.max(Math.abs(b.x - a.x), 0.5)),
    h: inches(Math.abs(b.y - a.y)),
    ...(flipH ? { flipH: true } : {}),
    ...(flipV ? { flipV: true } : {}),
    line: {
      color: hex(el.stroke ?? '#1f2937'),
      width: Math.max(el.strokeWidth, 1) * 0.75,
      dashType: PPTX_DASH[el.dash],
      ...(arrows.end ? { endArrowType: 'triangle' as const } : {}),
      ...(arrows.begin ? { beginArrowType: 'triangle' as const } : {}),
    },
  });
}

function addElement(pres: PptxGenJS, slide: Slide, el: SlideElement, theme: Theme, all: SlideElement[] = []) {
  if (el.kind === 'connector') {
    const { from, fromSide, to, toSide } = connectorEnds(el, all);
    const pts = connectorPoints(from, fromSide, to, toSide, el.routing);
    for (let i = 0; i < pts.length - 1; i++) {
      addSegment(pres, slide, pts[i]!, pts[i + 1]!, el, { begin: el.arrowStart && i === 0, end: el.arrowEnd && i === pts.length - 2 });
    }
    return;
  }
  const box = {
    x: inches(el.x),
    y: inches(el.y),
    w: inches(el.w),
    h: inches(el.h),
    ...(el.rotation ? { rotate: el.rotation } : {}),
  };
  // pptxgenjs writes solid fills only: a gradient is saved as its first colour.
  const transparency = Math.round((1 - el.opacity) * 100);
  const fill = el.fill ? { fill: { color: hex(el.fill), ...(transparency ? { transparency } : {}) } } : {};
  const line = el.stroke
    ? { line: { color: hex(el.stroke), width: Math.max(el.strokeWidth, 1) * 0.75, dashType: PPTX_DASH[el.dash] } }
    : {};
  const shadow = el.shadow ? { shadow: { type: 'outer' as const, blur: 4, offset: 3, angle: 45, opacity: 0.35, color: '000000' } } : {};
  if (el.kind === 'image') {
    if (el.src) slide.addImage({ data: el.src.replace(/^data:/, ''), ...box });
    return;
  }
  if (el.kind === 'shape' && el.shape === 'line') {
    slide.addShape(pres.ShapeType.line, {
      ...box,
      line: { color: hex(el.stroke ?? '#000000'), width: Math.max(el.strokeWidth, 1) * 0.75 },
    });
    return;
  }
  if (el.kind === 'shape') {
    const preset = shapeDef(el.shape).pptx as keyof typeof pres.ShapeType;
    const shape = pres.ShapeType[preset] ?? pres.ShapeType.rect;
    slide.addText(el.text ? textRuns(el) : '', { ...box, shape, ...fill, ...line, ...shadow, ...textProps(el, theme) });
    return;
  }
  if (!el.text && !el.fill && !el.stroke) return;
  slide.addText(textRuns(el), { ...box, ...fill, ...line, ...shadow, ...textProps(el, theme) });
}

export async function presentationToPptx(title: string, body: PresentationBody): Promise<Uint8Array> {
  const theme = themeOf(body);
  const pres = new PptxGenJS();
  pres.layout = 'LAYOUT_16x9';
  pres.title = title;
  pres.company = 'Aicser';
  pres.theme = { headFontFace: theme.headingFont, bodyFontFace: theme.bodyFont };
  const now = new Date();
  body.slides.forEach((s, index) => {
    const slide = pres.addSlide();
    slide.background = { color: hex(s.background ?? theme.background) };
    if (s.hidden) slide.hidden = true;
    if (theme.logo) {
      // The brand logo, top right as in the editor (36 px high, at most 160 px wide).
      slide.addImage({ data: theme.logo.replace(/^data:/, ''), x: inches(SLIDE_WIDTH - 24 - 160), y: inches(20), w: inches(160), h: inches(36), sizing: { type: 'contain', w: inches(160), h: inches(36) } });
    }
    for (const el of s.elements) addElement(pres, slide, el, theme, s.elements);
    const footer = slideFooter(body.footer, s, index, now);
    if (footer) {
      // Text in PowerPoint's own footer boxes. The slide number is PowerPoint's field, so it renumbers itself.
      const text = {
        fontFace: theme.bodyFont,
        fontSize: FOOTER_FONT_PT,
        color: hex(theme.text),
        valign: 'middle' as const,
      };
      const box = (b: (typeof FOOTER_BOXES)[keyof typeof FOOTER_BOXES]) => ({
        x: inches(b.x),
        y: inches(b.y),
        w: inches(b.w),
        h: inches(b.h),
        align: b.align,
      });
      if (footer.date) slide.addText(footer.date, { ...box(FOOTER_BOXES.date), ...text });
      if (footer.text) slide.addText(footer.text, { ...box(FOOTER_BOXES.text), ...text });
      if (footer.number) slide.slideNumber = { ...box(FOOTER_BOXES.number), ...text };
    }
    if (s.notes.trim()) slide.addNotes(s.notes);
  });
  const out = await pres.write({ outputType: 'uint8array' });
  if (out instanceof Uint8Array) return out;
  if (out instanceof ArrayBuffer) return new Uint8Array(out);
  throw new Error('The presentation could not be written.');
}

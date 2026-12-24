import PptxGenJS from 'pptxgenjs';
import { FOOTER_BOXES, FOOTER_FONT_PT, slideFooter } from './footer';
import { connectorPoints, shapeDef } from './shapes';
import { cellsOf } from './table';
import { shownDeck } from '@/lib/office/mergeFields';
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
import { KHMER_LANG, khmerFace, scriptSegments } from '@/lib/office/fonts';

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
    ...(el.style.strike ? { strike: true } : {}),
    ...(el.style.highlight ? { highlight: hex(el.style.highlight) } : {}),
    ...(el.href ? { hyperlink: { url: el.href } } : {}),
    align: el.style.align,
    valign: el.style.valign,
  };
}

/** One paragraph per line; Khmer stretches are their own runs in a Khmer face and language (PowerPoint draws
 *  complex script with the run's font, and an English face has no Khmer letters). */
export function textRuns(el: SlideElement, theme: Theme): PptxGenJS.TextProps[] {
  const lines = el.text.split('\n');
  const khmer = khmerFace(elementFont(el, theme));
  const bullet = el.style.numbered ? { bullet: { type: 'number' as const } } : el.style.bullets ? { bullet: true } : {};
  return lines.flatMap((line, i) => {
    const parts = line ? scriptSegments(line) : [{ text: '', khmer: false }];
    return parts.map((part, j) => ({
      text: part.text,
      options: {
        ...(j === 0 ? bullet : {}),
        ...(part.khmer ? { fontFace: khmer, lang: KHMER_LANG } : {}),
        ...(j === parts.length - 1 && i < lines.length - 1 ? { breakLine: true } : {}),
      },
    }));
  });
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

async function clippedPicture(
  src: string,
  shape: string,
  w: number,
  h: number,
  fit: 'contain' | 'cover' | 'fill'
): Promise<string | null> {
  if (typeof document === 'undefined' || typeof Path2D === 'undefined' || typeof Image === 'undefined') return null;
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.save();
    ctx.clip(new Path2D(shapeDef(shape).path(canvas.width, canvas.height)));
    const iw = img.naturalWidth || canvas.width;
    const ih = img.naturalHeight || canvas.height;
    let dw = canvas.width;
    let dh = canvas.height;
    let dx = 0;
    let dy = 0;
    if (fit !== 'fill' && iw > 0 && ih > 0) {
      const factor = fit === 'contain' ? Math.min(canvas.width / iw, canvas.height / ih) : Math.max(canvas.width / iw, canvas.height / ih);
      dw = iw * factor;
      dh = ih * factor;
      dx = (canvas.width - dw) / 2;
      dy = (canvas.height - dh) / 2;
    }
    ctx.drawImage(img, dx, dy, dw, dh);
    ctx.restore();
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

/** An SVG picture as a PNG data URI, drawn at twice its slide size (null if the browser can't draw it). */
async function svgToPng(src: string, w: number, h: number): Promise<string | null> {
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * 2));
    canvas.height = Math.max(1, Math.round(h * 2));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const factor = Math.min(canvas.width / (img.naturalWidth || canvas.width), canvas.height / (img.naturalHeight || canvas.height));
    const dw = (img.naturalWidth || canvas.width) * factor;
    const dh = (img.naturalHeight || canvas.height) * factor;
    ctx.drawImage(img, (canvas.width - dw) / 2, (canvas.height - dh) / 2, dw, dh);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

async function addElement(pres: PptxGenJS, slide: Slide, el: SlideElement, theme: Theme, all: SlideElement[] = []) {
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
  if (el.kind === 'video') {
    // PowerPoint here has no embedded clip: a labelled frame keeps the export valid.
    slide.addText('Video', {
      ...box,
      shape: pres.ShapeType.rect,
      fill: { color: '111827' },
      color: 'FFFFFF',
      align: 'center',
      valign: 'middle',
      fontSize: 14,
      fontFace: theme.bodyFont,
    });
    return;
  }
  if (el.kind === 'image') {
    // PowerPoint, Keynote and Google Slides don't all read SVG: icons go in as PNG drawn at twice their size.
    const src = el.src?.startsWith('data:image/svg+xml') ? await svgToPng(el.src, el.w, el.h) : el.src;
    if (src) {
      const fit = el.pictureFit ?? 'fill';
      slide.addImage({
        data: src.replace(/^data:/, ''),
        ...box,
        ...(fit === 'fill' ? {} : { sizing: { type: fit, w: box.w, h: box.h } }),
      });
    }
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
    if (el.src && el.shape && el.shape !== 'line') {
      const fit = el.pictureFit === 'contain' ? 'contain' : el.pictureFit === 'fill' ? 'fill' : 'cover';
      const clipped = await clippedPicture(el.src, el.shape, el.w, el.h, fit);
      slide.addImage({
        data: (clipped ?? el.src).replace(/^data:/, ''),
        ...box,
        ...(clipped ? {} : { sizing: { type: fit === 'fill' ? 'cover' : fit, w: box.w, h: box.h } }),
      });
    }
    const preset = shapeDef(el.shape).pptx as keyof typeof pres.ShapeType;
    const shape = pres.ShapeType[preset] ?? pres.ShapeType.rect;
    slide.addText(el.text ? textRuns(el, theme) : '', {
      ...box,
      shape,
      ...(el.src ? {} : fill),
      ...line,
      ...shadow,
      ...textProps(el, theme),
    });
    return;
  }
  if (el.kind === 'table') {
    const cells = cellsOf(el);
    const props = textProps(el, theme);
    slide.addTable(
      cells.map((row, r) =>
        row.map((text) => ({
          text,
          options: {
            align: el.style.align,
            valign: 'middle' as const,
            ...(r === 0 && el.header !== false ? { bold: true, color: 'FFFFFF', fill: { color: hex(el.fill ?? theme.accent) } } : { bold: el.style.bold, color: hex(el.style.color ?? theme.text) }),
          },
        }))
      ),
      {
        x: box.x, y: box.y, w: box.w, h: box.h,
        fontSize: el.style.fontSize,
        ...(props.fontFace ? { fontFace: props.fontFace } : {}),
        border: { type: 'solid', pt: 0.75, color: hex(el.stroke ?? '#BFBFBF') },
        rowH: cells.map(() => box.h / cells.length),
      }
    );
    return;
  }
  if (!el.text && !el.fill && !el.stroke) return;
  slide.addText(textRuns(el, theme), { ...box, ...fill, ...line, ...shadow, ...textProps(el, theme) });
}

export async function presentationToPptx(title: string, deck: PresentationBody): Promise<Uint8Array> {
  const body = shownDeck(deck);
  const theme = themeOf(body);
  const pres = new PptxGenJS();
  pres.layout = 'LAYOUT_16x9';
  pres.title = title;
  pres.company = 'Aicser';
  pres.theme = { headFontFace: theme.headingFont, bodyFontFace: theme.bodyFont };
  const now = new Date();
  for (const [index, s] of body.slides.entries()) {
    const slide = pres.addSlide();
    slide.background = { color: hex(s.background ?? theme.background) };
    if (s.hidden) slide.hidden = true;
    if (theme.logo) {
      // The brand logo, top right as in the editor (36 px high, at most 160 px wide).
      slide.addImage({ data: theme.logo.replace(/^data:/, ''), x: inches(SLIDE_WIDTH - 24 - 160), y: inches(20), w: inches(160), h: inches(36), sizing: { type: 'contain', w: inches(160), h: inches(36) } });
    }
    for (const el of s.elements) await addElement(pres, slide, el, theme, s.elements);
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
      if (footer.image) {
        slide.addImage({
          data: footer.image.replace(/^data:/, ''),
          x: inches(8),
          y: inches(504),
          w: inches(36),
          h: inches(24),
          sizing: { type: 'contain', w: inches(36), h: inches(24) },
        });
      }
      if (footer.date) slide.addText(footer.date, { ...box(FOOTER_BOXES.date), ...text });
      if (footer.text) slide.addText(footer.text, { ...box(FOOTER_BOXES.text), ...text });
      if (footer.number) slide.slideNumber = { ...box(FOOTER_BOXES.number), ...text };
    }
    if (s.notes.trim()) slide.addNotes(s.notes);
  }
  const out = await pres.write({ outputType: 'uint8array' });
  if (out instanceof Uint8Array) return out;
  if (out instanceof ArrayBuffer) return new Uint8Array(out);
  throw new Error('The presentation could not be written.');
}

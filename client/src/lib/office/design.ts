import type { JSONContent } from '@tiptap/react';
import type { PageSetup } from '@/lib/docs/model';
import { ElementSchema, newId, type PresentationBody, type SlideElement } from '@/lib/slides/model';
import catalogue from './officeDesigns.json';

export const designs = catalogue;
export type Design = (typeof catalogue)[number];
export const selectedDesign = (id: unknown) => catalogue.find((d) => d.id === id && d.colors.length);
export const designSchema = {
  type: 'string',
  description: catalogue.map((d) => d.id + ' (' + d.name + '): ' + d.description).join(' '),
};
export function resolveDesign(question: string, proposed: unknown = 'auto') {
  const goal = question.trim().toLowerCase();
  const forced = catalogue.find((d) => goal.endsWith('[office design: ' + d.id + ']'));
  const named = catalogue.find(
    (d) =>
      d.id !== 'auto' &&
      (d.colors.length || /design|template|style/.test(goal)) &&
      new RegExp('\\b' + d.name.toLowerCase() + '\\b').test(goal)
  );
  return forced?.id ?? named?.id ?? catalogue.find((d) => d.id === proposed)?.id ?? 'classic';
}
export function withDesign(question: string, id: string) {
  if (id === 'auto' || !catalogue.some((d) => d.id === id)) return question;
  return question + '\n[Office design: ' + id + ']';
}
export function designDocument(node: JSONContent, id: string, role = ''): JSONContent {
  const p = selectedDesign(id);
  if (!p) return node;
  const type = String(node.attrs?.blockStyle || node.type);
  if (['heading', 'title', 'subtitle', 'tableHeader', 'blockquote'].includes(type)) role = type;
  if (type === 'heading' && node.attrs?.level === 1) role = 'title';
  if (type === 'tableCell') role = 'cell';
  if (node.type === 'text' && role) {
    const marks = node.marks ?? [];
    const old = marks.find((m) => m.type === 'textStyle');
    const attrs = {
      ...old?.attrs,
      color: ['title', 'tableHeader', 'cell'].includes(role) ? p.ink : p.accent,
      ...(role === 'title'
        ? { fontSize: id === 'iris' ? '30pt' : '26pt', backgroundColor: id === 'iris' ? p.tint : null }
        : {}),
      ...(role === 'heading' && id === 'brief' ? { backgroundColor: p.ink, color: '#ffffff' } : {}),
      ...(role === 'cell' && /^[-+$0-9]/.test(node.text ?? '') ? { color: p.accent } : {}),
      fontFamily: /[ក-៿]/.test(node.text ?? '') ? 'Kantumruy Pro' : 'Inter',
      ...(['tableHeader', 'blockquote'].includes(role) ? { backgroundColor: p.tint } : {}),
      ...(role === 'tableHeader' && id === 'pulse' ? { backgroundColor: p.accent, color: '#ffffff' } : {}),
      ...(role === 'heading' && id === 'orbit' ? { backgroundColor: '#ffdf91', color: p.ink } : {}),
    };
    return { ...node, marks: [...marks.filter((m) => m !== old), { type: 'textStyle', attrs }] };
  }
  const block =
    role === 'title' && (type === 'heading' || type === 'title')
      ? { ...node, attrs: { ...node.attrs, textAlign: id === 'iris' ? 'center' : 'left' } }
      : node;
  return node.content ? { ...block, content: node.content.map((n) => designDocument(n, id, role)) } : node;
}

export function designPage(id: string, title: string, page: PageSetup): PageSetup {
  if (!selectedDesign(id)) return page;
  return {
    header: title.slice(0, 300),
    headerAlign: id === 'iris' ? 'center' : 'left',
    pageNumbers: 'footer',
    pageNumberAlign: id === 'brief' ? 'right' : 'center',
    pageNumberStyle: id === 'pulse' ? 'pageOf' : 'number',
    differentFirstPage: true,
    ...page,
  };
}

export function panel(x: number, y: number, w: number, h: number, fill: string, shape: SlideElement['shape'] = 'rect') {
  return ElementSchema.parse({ kind: 'shape', id: newId(), x, y, w, h, fill, shape });
}
export function frame(p: Design, cover = false) {
  const els: SlideElement[] = [];
  const box = (...args: Parameters<typeof panel>) => {
    const e = panel(...args);
    els.push({ ...e, id: 'office-frame-' + e.id });
  };
  const white = '#ffffff';
  if (p.id === 'brief') {
    box(0, 0, 960, 34, white);
    for (let i = 0; i < 3; i++) {
      const color = i % 2 ? p.accent : p.ink;
      box(48 + i * 34, 12, 27, 10, color, 'roundRect');
      if (cover) {
        box(606 + i * 34, 145 + i * 88, 220, 66, color, 'roundRect');
        box(620 + i * 34, 157 + i * 88, 42, 42, white, 'ellipse');
      }
    }
  } else if (p.id === 'pulse') {
    ['#d7ecff', '#b4dbff', '#8dc7ff', '#56a6fe', '#247ee5', p.accent].forEach((fill, i) =>
      box(0, i * 90, 20, 90, fill)
    );
    if (cover) [115, 175, 150, 258].forEach((h, i) => box(610 + i * 70, 397 - h, 52, h, p.colors[i % 2]!, 'roundRect'));
  } else if (p.id === 'iris') {
    box(0, 461, 960, 79, p.accent);
    box(0, 388, 960, 135, p.paper, 'roundRect');
    if (cover)
      for (let i = 0; i < 5; i++) {
        const y = 228 - i * 29;
        box(600 + i * 60, y, 54, 180, p.colors[i % 2]!, 'roundRect');
        box(600 + i * 60, y, 54, 54, '#b2a3ff', 'ellipse');
      }
  } else if (p.id === 'orbit') {
    p.colors.forEach((color, i) => {
      box(766 + i * 32, 20, 22, 22, color, 'ellipse');
      if (cover) {
        const r = 288 - i * 49;
        box(752 - r / 2, 276 - r / 2, r, r, color, 'ellipse');
        box(762 - r / 2, 286 - r / 2, r - 20, r - 20, p.paper, 'ellipse');
      }
    });
  }
  return els;
}
export function designSlides(body: PresentationBody, id: string, creating = false): PresentationBody {
  const p = selectedDesign(id);
  if (!p) return body;
  return {
    ...body,
    slides: body.slides.map((slide) => {
      // Only replace untouched decoration. A moved, recolored or annotated shape belongs to the editor.
      const original = slide.elements.some((e) => e.id.startsWith('office-frame-'))
        ? designs.flatMap((d) => frame(d, true))
        : [];
      const elements = slide.elements.filter(
        (e) =>
          !e.id.startsWith('office-frame-') ||
          e.text ||
          e.kind !== 'shape' ||
          e.rotation ||
          e.stroke ||
          !original.some(
            (a) => a.x === e.x && a.y === e.y && a.w === e.w && a.h === e.h && a.shape === e.shape && a.fill === e.fill
          )
      );
      const cover =
        (slide.layout === 'title' || slide.layout === 'section') &&
        elements.every((e) => (creating && e.placeholder && !e.text) || e.x + e.w <= 580);
      const old = designs.find((d) => d.colors.length && d.paper === slide.background && d.paper !== '#ffffff');
      const light = /^#[def][0-9a-f][def][0-9a-f][def]/i.test(
        slide.background ?? body.brand?.background ?? (body.themeId === 'office' ? '#ffffff' : '')
      );
      return {
        ...slide,
        ...(light ? { background: p.paper } : {}),
        elements: [
          ...frame(p, cover),
          ...elements.map((e) =>
            light
              ? {
                  ...e,
                  ...(creating && cover && !e.text && e.placeholder ? { x: 56, w: 512 } : {}),
                  fill: old && e.fill === old.tint ? p.tint : old && e.fill === old.accent ? p.accent : e.fill,
                  style: {
                    ...e.style,
                    color:
                      e.placeholder === 'title' || (old && e.style.color === old.ink)
                        ? p.ink
                        : old && e.style.color === old.accent
                          ? p.accent
                          : e.style.color,
                  },
                }
              : e
          ),
        ],
      };
    }),
  };
}
export function designFile<T>(body: T, id: string, title: string): T {
  if (!selectedDesign(id) || !body || typeof body !== 'object') return body;
  if ('slides' in body) return designSlides(body as unknown as PresentationBody, id, true) as unknown as T;
  if ('content' in body && 'page' in body) {
    const doc = body.content as JSONContent;
    const first = doc.content?.[0];
    const empty = doc.content?.length === 1 && first?.type === 'paragraph' && !first.content?.length;
    const content = empty
      ? { ...doc, content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: title }] }, first] }
      : doc;
    return {
      ...body,
      page: designPage(id, title, body.page as PageSetup),
      content: designDocument(content, id),
    };
  }
  return body;
}

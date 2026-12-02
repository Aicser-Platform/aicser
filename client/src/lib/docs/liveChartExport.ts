import type { JSONContent } from '@tiptap/react';

/** A drawn chart as a PNG data URL: its canvas, or its SVG drawn onto one. */
export async function pictureOf(el: Element): Promise<string | null> {
  const canvas = el.querySelector('canvas');
  if (canvas) {
    try {
      return canvas.toDataURL('image/png');
    } catch {
      return null;
    }
  }
  const svg = el.querySelector('svg');
  if (!svg) return null;
  const box = svg.getBoundingClientRect();
  const xml = new XMLSerializer().serializeToString(svg);
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = reject;
  }).catch(() => null);
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(box.width * 2));
  out.height = Math.max(1, Math.round(box.height * 2));
  const g = out.getContext('2d');
  if (!g) return null;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, out.width, out.height);
  g.drawImage(img, 0, 0, out.width, out.height);
  return out.toDataURL('image/png');
}

/**
 * The document with each live chart replaced by a picture of it as drawn on screen now, and its caption
 * under it: what Word and other files get (they can't run a live chart).
 */
export async function withChartPictures(doc: JSONContent, root: ParentNode = document): Promise<JSONContent> {
  const pictures = new Map<string, string | null>();
  for (const el of Array.from(root.querySelectorAll('[data-live-chart-id]'))) {
    const id = el.getAttribute('data-live-chart-id');
    if (id && !pictures.has(id)) pictures.set(id, await pictureOf(el));
  }
  const swap = (node: JSONContent): JSONContent[] => {
    if (node.type === 'liveChart') {
      const id = String(node.attrs?.chartId ?? '');
      const caption = (node.attrs?.caption as string | null) || 'Chart';
      const src = pictures.get(id);
      const captionPara: JSONContent = { type: 'paragraph', attrs: { textAlign: 'center' }, content: [{ type: 'text', text: caption, marks: [{ type: 'italic' }] }] };
      return src ? [{ type: 'image', attrs: { src, alt: caption } }, captionPara] : [captionPara];
    }
    return [node.content ? { ...node, content: node.content.flatMap(swap) } : node];
  };
  return swap(doc)[0] ?? doc;
}

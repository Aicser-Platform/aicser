/**
 * Slide shapes: each a path for its box (w × h) on the canvas, and the PowerPoint preset it is
 * saved as (pptxgenjs ShapeType keys), so a deck round-trips as real, editable PowerPoint shapes.
 */

export type ShapeGroup = 'Basic' | 'Arrows' | 'Flowchart' | 'Stars and callouts' | 'Lines';

interface ShapeDef {
  label: string;
  group: ShapeGroup;
  /** pptxgenjs ShapeType key. */
  pptx: string;
  path: (w: number, h: number) => string;
  /** Where text sits inside the shape, as fractions of the box (defaults to the whole box). */
  text?: { x: number; y: number; w: number; h: number };
}

const poly = (pts: [number, number][]) => `M${pts.map(([x, y]) => `${round(x)},${round(y)}`).join(' L')} Z`;
const round = (n: number) => Math.round(n * 100) / 100;

function regular(w: number, h: number, sides: number, rotate = -90): string {
  const pts: [number, number][] = [];
  for (let i = 0; i < sides; i++) {
    const a = ((rotate + (360 / sides) * i) * Math.PI) / 180;
    pts.push([w / 2 + (w / 2) * Math.cos(a), h / 2 + (h / 2) * Math.sin(a)]);
  }
  return poly(pts);
}

function star(w: number, h: number, points: number, inner = 0.4): string {
  const pts: [number, number][] = [];
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 ? inner : 1;
    const a = ((-90 + (180 / points) * i) * Math.PI) / 180;
    pts.push([w / 2 + (w / 2) * r * Math.cos(a), h / 2 + (h / 2) * r * Math.sin(a)]);
  }
  return poly(pts);
}

function roundRect(w: number, h: number, ratio: number): string {
  const r = Math.min(w, h) * ratio;
  return `M${r},0 H${w - r} A${r},${r} 0 0 1 ${w},${r} V${h - r} A${r},${r} 0 0 1 ${w - r},${h} H${r} A${r},${r} 0 0 1 0,${h - r} V${r} A${r},${r} 0 0 1 ${r},0 Z`;
}

export const SHAPE_DEFS = {
  rect: { label: 'Rectangle', group: 'Basic', pptx: 'rect', path: (w, h) => poly([[0, 0], [w, 0], [w, h], [0, h]]) },
  roundRect: { label: 'Rounded rectangle', group: 'Basic', pptx: 'roundRect', path: (w, h) => roundRect(w, h, 0.16) },
  ellipse: { label: 'Oval', group: 'Basic', pptx: 'ellipse', path: (w, h) => `M0,${h / 2} A${w / 2},${h / 2} 0 1 0 ${w},${h / 2} A${w / 2},${h / 2} 0 1 0 0,${h / 2} Z`, text: { x: 0.15, y: 0.15, w: 0.7, h: 0.7 } },
  triangle: { label: 'Triangle', group: 'Basic', pptx: 'triangle', path: (w, h) => poly([[w / 2, 0], [w, h], [0, h]]), text: { x: 0.25, y: 0.45, w: 0.5, h: 0.5 } },
  rtTriangle: { label: 'Right triangle', group: 'Basic', pptx: 'rtTriangle', path: (w, h) => poly([[0, 0], [w, h], [0, h]]), text: { x: 0.05, y: 0.45, w: 0.5, h: 0.5 } },
  diamond: { label: 'Diamond', group: 'Basic', pptx: 'diamond', path: (w, h) => poly([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]), text: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } },
  parallelogram: { label: 'Parallelogram', group: 'Basic', pptx: 'parallelogram', path: (w, h) => poly([[w * 0.25, 0], [w, 0], [w * 0.75, h], [0, h]]) },
  trapezoid: { label: 'Trapezoid', group: 'Basic', pptx: 'trapezoid', path: (w, h) => poly([[w * 0.2, 0], [w * 0.8, 0], [w, h], [0, h]]) },
  pentagon: { label: 'Pentagon', group: 'Basic', pptx: 'pentagon', path: (w, h) => regular(w, h, 5) },
  hexagon: { label: 'Hexagon', group: 'Basic', pptx: 'hexagon', path: (w, h) => poly([[w * 0.25, 0], [w * 0.75, 0], [w, h / 2], [w * 0.75, h], [w * 0.25, h], [0, h / 2]]) },
  octagon: { label: 'Octagon', group: 'Basic', pptx: 'octagon', path: (w, h) => poly([[w * 0.29, 0], [w * 0.71, 0], [w, h * 0.29], [w, h * 0.71], [w * 0.71, h], [w * 0.29, h], [0, h * 0.71], [0, h * 0.29]]) },
  plus: { label: 'Plus', group: 'Basic', pptx: 'mathPlus', path: (w, h) => poly([[w / 3, 0], [(2 * w) / 3, 0], [(2 * w) / 3, h / 3], [w, h / 3], [w, (2 * h) / 3], [(2 * w) / 3, (2 * h) / 3], [(2 * w) / 3, h], [w / 3, h], [w / 3, (2 * h) / 3], [0, (2 * h) / 3], [0, h / 3], [w / 3, h / 3]]) },
  heart: { label: 'Heart', group: 'Basic', pptx: 'heart', path: (w, h) => `M${w / 2},${h} C${w * 0.1},${h * 0.7} 0,${h * 0.45} 0,${h * 0.28} C0,${h * 0.05} ${w * 0.3},${-h * 0.05} ${w / 2},${h * 0.22} C${w * 0.7},${-h * 0.05} ${w},${h * 0.05} ${w},${h * 0.28} C${w},${h * 0.45} ${w * 0.9},${h * 0.7} ${w / 2},${h} Z` },
  can: { label: 'Cylinder', group: 'Basic', pptx: 'can', path: (w, h) => { const r = h * 0.12; return `M0,${r} A${w / 2},${r} 0 0 1 ${w},${r} V${h - r} A${w / 2},${r} 0 0 1 0,${h - r} Z M0,${r} A${w / 2},${r} 0 0 0 ${w},${r}`; } },
  rightArrow: { label: 'Right arrow', group: 'Arrows', pptx: 'rightArrow', path: (w, h) => poly([[0, h * 0.25], [w * 0.6, h * 0.25], [w * 0.6, 0], [w, h / 2], [w * 0.6, h], [w * 0.6, h * 0.75], [0, h * 0.75]]) },
  leftArrow: { label: 'Left arrow', group: 'Arrows', pptx: 'leftArrow', path: (w, h) => poly([[w, h * 0.25], [w * 0.4, h * 0.25], [w * 0.4, 0], [0, h / 2], [w * 0.4, h], [w * 0.4, h * 0.75], [w, h * 0.75]]) },
  upArrow: { label: 'Up arrow', group: 'Arrows', pptx: 'upArrow', path: (w, h) => poly([[w * 0.25, h], [w * 0.25, h * 0.4], [0, h * 0.4], [w / 2, 0], [w, h * 0.4], [w * 0.75, h * 0.4], [w * 0.75, h]]) },
  downArrow: { label: 'Down arrow', group: 'Arrows', pptx: 'downArrow', path: (w, h) => poly([[w * 0.25, 0], [w * 0.75, 0], [w * 0.75, h * 0.6], [w, h * 0.6], [w / 2, h], [0, h * 0.6], [w * 0.25, h * 0.6]]) },
  leftRightArrow: { label: 'Left-right arrow', group: 'Arrows', pptx: 'leftRightArrow', path: (w, h) => poly([[0, h / 2], [w * 0.25, 0], [w * 0.25, h * 0.25], [w * 0.75, h * 0.25], [w * 0.75, 0], [w, h / 2], [w * 0.75, h], [w * 0.75, h * 0.75], [w * 0.25, h * 0.75], [w * 0.25, h]]) },
  chevron: { label: 'Chevron', group: 'Arrows', pptx: 'chevron', path: (w, h) => poly([[0, 0], [w * 0.75, 0], [w, h / 2], [w * 0.75, h], [0, h], [w * 0.25, h / 2]]), text: { x: 0.25, y: 0, w: 0.5, h: 1 } },
  homePlate: { label: 'Pentagon arrow', group: 'Arrows', pptx: 'homePlate', path: (w, h) => poly([[0, 0], [w * 0.8, 0], [w, h / 2], [w * 0.8, h], [0, h]]), text: { x: 0, y: 0, w: 0.8, h: 1 } },
  flowChartProcess: { label: 'Process', group: 'Flowchart', pptx: 'flowChartProcess', path: (w, h) => poly([[0, 0], [w, 0], [w, h], [0, h]]) },
  flowChartDecision: { label: 'Decision', group: 'Flowchart', pptx: 'flowChartDecision', path: (w, h) => poly([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]), text: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 } },
  flowChartTerminator: { label: 'Terminator', group: 'Flowchart', pptx: 'flowChartTerminator', path: (w, h) => roundRect(w, h, 0.5) },
  flowChartDocument: { label: 'Document', group: 'Flowchart', pptx: 'flowChartDocument', path: (w, h) => `M0,0 H${w} V${h * 0.83} C${w * 0.75},${h * 0.7} ${w * 0.5},${h * 1.05} 0,${h * 0.9} Z`, text: { x: 0, y: 0, w: 1, h: 0.8 } },
  flowChartInputOutput: { label: 'Data', group: 'Flowchart', pptx: 'flowChartInputOutput', path: (w, h) => poly([[w * 0.2, 0], [w, 0], [w * 0.8, h], [0, h]]) },
  flowChartMagneticDisk: { label: 'Database', group: 'Flowchart', pptx: 'flowChartMagneticDisk', path: (w, h) => { const r = h * 0.15; return `M0,${r} A${w / 2},${r} 0 0 1 ${w},${r} V${h - r} A${w / 2},${r} 0 0 1 0,${h - r} Z M0,${r} A${w / 2},${r} 0 0 0 ${w},${r}`; } },
  star5: { label: '5-point star', group: 'Stars and callouts', pptx: 'star5', path: (w, h) => star(w, h, 5, 0.42), text: { x: 0.3, y: 0.35, w: 0.4, h: 0.35 } },
  star6: { label: '6-point star', group: 'Stars and callouts', pptx: 'star6', path: (w, h) => star(w, h, 6, 0.55), text: { x: 0.25, y: 0.3, w: 0.5, h: 0.4 } },
  wedgeRectCallout: { label: 'Callout', group: 'Stars and callouts', pptx: 'wedgeRectCallout', path: (w, h) => poly([[0, 0], [w, 0], [w, h * 0.75], [w * 0.4, h * 0.75], [w * 0.2, h], [w * 0.25, h * 0.75], [0, h * 0.75]]), text: { x: 0, y: 0, w: 1, h: 0.75 } },
  wedgeRoundRectCallout: { label: 'Rounded callout', group: 'Stars and callouts', pptx: 'wedgeRoundRectCallout', path: (w, h) => { const r = Math.min(w, h * 0.75) * 0.12; const b = h * 0.75; return `M${r},0 H${w - r} A${r},${r} 0 0 1 ${w},${r} V${b - r} A${r},${r} 0 0 1 ${w - r},${b} H${w * 0.4} L${w * 0.2},${h} L${w * 0.25},${b} H${r} A${r},${r} 0 0 1 0,${b - r} V${r} A${r},${r} 0 0 1 ${r},0 Z`; }, text: { x: 0, y: 0, w: 1, h: 0.75 } },
  line: { label: 'Line', group: 'Lines', pptx: 'line', path: (w, h) => `M0,0 L${w},${h}` },
} satisfies Record<string, ShapeDef>;

export type ShapeKind = keyof typeof SHAPE_DEFS;
export const SHAPE_KINDS = Object.keys(SHAPE_DEFS) as ShapeKind[];
export const SHAPE_GROUPS: ShapeGroup[] = ['Basic', 'Arrows', 'Flowchart', 'Stars and callouts', 'Lines'];

export const shapeDef = (kind: string | undefined): ShapeDef => (SHAPE_DEFS as Record<string, ShapeDef>)[kind ?? 'rect'] ?? SHAPE_DEFS.rect;

// ── Connectors ───────────────────────────────────────────────────────────────

export type Side = 'top' | 'right' | 'bottom' | 'left';
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The middle of a box's side: where a connector attaches. */
export function anchor(b: Box, side: Side): { x: number; y: number } {
  switch (side) {
    case 'top':
      return { x: b.x + b.w / 2, y: b.y };
    case 'bottom':
      return { x: b.x + b.w / 2, y: b.y + b.h };
    case 'left':
      return { x: b.x, y: b.y + b.h / 2 };
    case 'right':
      return { x: b.x + b.w, y: b.y + b.h / 2 };
  }
}

/** The sides that face each other, for a connector drawn between two boxes. */
export function facingSides(a: Box, b: Box): [Side, Side] {
  const dx = b.x + b.w / 2 - (a.x + a.w / 2);
  const dy = b.y + b.h / 2 - (a.y + a.h / 2);
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? ['right', 'left'] : ['left', 'right'];
  return dy >= 0 ? ['bottom', 'top'] : ['top', 'bottom'];
}

/** Points of a connector: straight, or elbow (right angles, leaving and arriving straight out of each side). */
export function connectorPoints(
  from: { x: number; y: number },
  fromSide: Side,
  to: { x: number; y: number },
  toSide: Side,
  routing: 'straight' | 'elbow'
): { x: number; y: number }[] {
  if (routing === 'straight') return [from, to];
  const horizontal = (s: Side) => s === 'left' || s === 'right';
  if (horizontal(fromSide) && horizontal(toSide)) {
    const mid = (from.x + to.x) / 2;
    return [from, { x: mid, y: from.y }, { x: mid, y: to.y }, to];
  }
  if (!horizontal(fromSide) && !horizontal(toSide)) {
    const mid = (from.y + to.y) / 2;
    return [from, { x: from.x, y: mid }, { x: to.x, y: mid }, to];
  }
  return horizontal(fromSide) ? [from, { x: to.x, y: from.y }, to] : [from, { x: from.x, y: to.y }, to];
}

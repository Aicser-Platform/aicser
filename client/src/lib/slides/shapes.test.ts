import { describe, expect, it } from 'vitest';
import {
  ElementSchema,
  PresentationBodySchema,
  alignBoxes,
  buildSteps,
  connectElements,
  connectorEnds,
  copyElements,
  distributeBoxes,
  newSlide,
  withGroups,
  type SlideElement,
} from './model';
import { SHAPE_DEFS, SHAPE_KINDS, connectorPoints, shapeDef } from './shapes';

const box = (id: string, x: number, y: number, w = 100, h = 60, extra: Partial<SlideElement> = {}) =>
  ElementSchema.parse({ id, kind: 'shape', shape: 'roundRect', x, y, w, h, ...extra });

describe('shapes', () => {
  it('every shape draws a path and maps to a PowerPoint preset', () => {
    expect(SHAPE_KINDS.length).toBeGreaterThanOrEqual(30);
    for (const kind of SHAPE_KINDS) {
      const d = SHAPE_DEFS[kind].path(120, 80);
      expect(d).toMatch(/^M/);
      expect(d).not.toContain('NaN');
      expect(SHAPE_DEFS[kind].pptx).toBeTruthy();
    }
    expect(shapeDef('nope').label).toBe('Rectangle');
  });
});

describe('connectors', () => {
  it('attach to the facing sides and follow their shapes', () => {
    const a = box('a', 0, 100);
    const b = box('b', 300, 100);
    const c = connectElements(a, b);
    expect(c.start).toMatchObject({ id: 'a', side: 'right' });
    expect(c.end).toMatchObject({ id: 'b', side: 'left' });
    const moved = { ...b, y: 300 };
    const ends = connectorEnds(c, [a, moved, c]);
    expect(ends.to).toEqual({ x: 300, y: 330 });
    const pts = connectorPoints(ends.from, ends.fromSide, ends.to, ends.toSide, 'elbow');
    expect(pts).toEqual([{ x: 100, y: 130 }, { x: 200, y: 130 }, { x: 200, y: 330 }, { x: 300, y: 330 }]);
  });

  it('copies keep connectors attached to the copies and make new groups', () => {
    const a = box('a', 0, 0, 100, 60, { group: 'g1' });
    const b = box('b', 200, 0, 100, 60, { group: 'g1' });
    const c = connectElements(a, b);
    const [a2, b2, c2] = copyElements([a, b, c], 20);
    expect(c2!.start!.id).toBe(a2!.id);
    expect(c2!.end!.id).toBe(b2!.id);
    expect(a2!.group).toBe(b2!.group);
    expect(a2!.group).not.toBe('g1');
    expect(a2!.x).toBe(20);
  });
});

describe('arranging', () => {
  it('aligns, distributes and selects whole groups', () => {
    const boxes = [box('a', 10, 0), box('b', 200, 50), box('c', 600, 20)];
    expect(alignBoxes(boxes, 'top').map((b) => b.y)).toEqual([0, 0, 0]);
    expect(alignBoxes(boxes, 'right').map((b) => b.x + b.w)).toEqual([700, 700, 700]);
    const spread = distributeBoxes(boxes, 'x');
    expect(spread.map((b) => b.x)).toEqual([10, 305, 600]);
    const grouped = [box('a', 0, 0, 10, 10, { group: 'g' }), box('b', 0, 0, 10, 10, { group: 'g' }), box('c', 0, 0)];
    expect(withGroups(grouped, ['a']).sort()).toEqual(['a', 'b']);
  });
});

describe('presenting', () => {
  it('orders entrances into click steps', () => {
    const slide = newSlide('blank');
    slide.elements = [
      box('t', 0, 0, 10, 10, { animation: { effect: 'fade', start: 'click', order: 1, durationMs: 400, byParagraph: false } }),
      box('a', 0, 0, 10, 10, { animation: { effect: 'flyIn', start: 'click', order: 0, durationMs: 400, byParagraph: false } }),
      box('b', 0, 0, 10, 10, { animation: { effect: 'zoom', start: 'after', order: 2, durationMs: 400, byParagraph: false } }),
      box('static', 0, 0),
    ];
    expect(buildSteps(slide)).toEqual([['a'], ['t', 'b']]);
  });

  it('reads presentations saved before transitions, sections and effects', () => {
    const old = { themeId: 'office', slides: [{ id: 's', layout: 'blank', background: null, elements: [{ id: 'e', kind: 'shape', shape: 'rect', x: 0, y: 0, w: 10, h: 10 }], notes: '' }] };
    const parsed = PresentationBodySchema.parse(old);
    expect(parsed.slides[0]!.transition.effect).toBe('none');
    expect(parsed.slides[0]!.elements[0]!.opacity).toBe(1);
  });
});

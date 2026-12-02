import PptxGenJS from 'pptxgenjs';
import { it, expect } from 'vitest';
import { SHAPE_DEFS } from '@/lib/slides/shapes';
it('every shape saves as a real PowerPoint preset', () => {
  const p = new PptxGenJS();
  const missing = Object.entries(SHAPE_DEFS).filter(([, d]) => !(d.pptx in p.ShapeType)).map(([k, d]) => `${k}:${d.pptx}`);
  expect(missing).toEqual([]);
});

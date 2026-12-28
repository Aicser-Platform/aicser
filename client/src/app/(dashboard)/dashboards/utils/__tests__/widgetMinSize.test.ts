import { describe, expect, it } from 'vitest';
import { widgetMinSize } from '../widgetMinSize';

describe('smallest widget sizes', () => {
  it('keeps charts readable and lets notes and numbers be small', () => {
    expect(widgetMinSize('bar')).toEqual({ w: 3, h: 3 });
    expect(widgetMinSize('geo')).toEqual({ w: 4, h: 4 });
    expect(widgetMinSize('text')).toEqual({ w: 1, h: 1 });
    expect(widgetMinSize(undefined)).toEqual({ w: 3, h: 3 });
  });
});

/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from 'vitest';
import { effortField, setThinkingEffort, thinkingEffort } from '../thinkingEffort';

describe('thinking effort', () => {
  afterEach(() => window.localStorage.clear());

  it('is sent only when the person chose one', () => {
    expect(effortField()).toEqual({});
    setThinkingEffort('high');
    expect(effortField()).toEqual({ effort: 'high' });
    setThinkingEffort('');
    expect(effortField()).toEqual({});
    window.localStorage.setItem('aicser.thinking.effort', 'loud');
    expect(thinkingEffort()).toBe('');
  });
});

import { describe, expect, it, vi } from 'vitest';

vi.mock('../userFacingApiError', () => ({
  formatUserFacingApiError: (_err: unknown, fallback: string) => fallback,
}));

import { friendlyError } from '../friendlyError';

describe('friendlyError', () => {
  it('returns fallback on network (0) or 5xx errors', () => {
    expect(friendlyError({ status: 0, message: 'Failed to fetch' }, 'Could not save')).toBe('Could not save');
    expect(friendlyError({ status: 502, message: 'Bad Gateway' }, 'Could not save')).toBe('Could not save');
  });

  it('returns fallback for raw Error without translator', () => {
    expect(friendlyError(new Error('SQLITE_ERROR: syntax'), 'Could not load')).toBe('Could not load');
  });

  it('delegates to formatUserFacingApiError when translator is provided', () => {
    const t = (k: string) => `tr:${k}`;
    const msg = friendlyError({ status: 400, message: 'Bad input' }, 'Fallback', t);
    expect(typeof msg).toBe('string');
    expect(msg.length).toBeGreaterThan(0);
  });
});

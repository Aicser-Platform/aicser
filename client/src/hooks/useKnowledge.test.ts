import { describe, expect, it } from 'vitest';
import { READING_REFRESH_MS, stillReading } from './useKnowledge';

describe('stillReading', () => {
  it('keeps checking while a document is being read, and stops once all are done', () => {
    expect(stillReading([{ status: 'ready' }, { status: 'processing' }])).toBe(true);
    expect(stillReading([{ status: 'queued' }])).toBe(true);
    expect(stillReading([{ status: 'pending' }])).toBe(true);
    expect(stillReading([{ status: 'ready' }, { status: 'failed' }])).toBe(false);
    expect(stillReading([])).toBe(false);
    expect(stillReading(undefined)).toBe(false);
    expect(READING_REFRESH_MS).toBeGreaterThanOrEqual(2000);
  });
});

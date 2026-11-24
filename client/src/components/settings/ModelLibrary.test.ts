import { describe, expect, it } from 'vitest';
import { pullPercent } from './ModelLibrary';

describe('pullPercent', () => {
  it('is the share downloaded, and unknown until Ollama says how big the model is', () => {
    expect(pullPercent({ status: 'pulling', completed: 1_250, total: 5_000 })).toBe(25);
    expect(pullPercent({ status: 'pulling manifest' })).toBeNull();
    expect(pullPercent(null)).toBeNull();
  });
});

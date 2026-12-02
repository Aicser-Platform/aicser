/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dropClaimTicket, heldClaimTicket, holdClaimTicket } from './sandboxClaim';

describe('sandbox claim ticket', () => {
  afterEach(() => {
    vi.useRealTimers();
    dropClaimTicket();
  });

  it('is held for this tab until it expires, and survives a cleared localStorage (signing the guest out)', () => {
    vi.useFakeTimers();
    holdClaimTicket('abc', 60);
    localStorage.clear();
    expect(heldClaimTicket()).toBe('abc');
    vi.advanceTimersByTime(61_000);
    expect(heldClaimTicket()).toBeNull();
    expect(sessionStorage.getItem('aicser.sandbox.claim')).toBeNull();
  });
});

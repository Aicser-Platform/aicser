import { beforeEach, describe, expect, it } from 'vitest';
import { daysLeft, shareEmbedCode, shareUrl } from '@/services/shareLinks';
import { captureReferralFromSearch, clearPendingReferral, getPendingReferral } from '@/services/referrals';

describe('share links & referrals', () => {
  beforeEach(() => {
    clearPendingReferral();
  });

  it('keeps the end date when other options are saved', () => {
    expect(daysLeft(null)).toBeNull();
    expect(daysLeft(new Date(Date.now() + 2.5 * 86_400_000).toISOString())).toBe(3);
  });

  it('builds embed code from the short link, escaping the title', () => {
    const code = shareEmbedCode('abc123', 'Sales "Q1"');
    expect(code).toContain('/s/abc123?embed=1');
    expect(code).toContain('Sales &quot;Q1&quot;');
  });

  it('attaches referral code to public share URLs when present', () => {
    expect(shareUrl('abc123')).toMatch(/\/s\/abc123$/);
    expect(shareUrl('abc123', 'r_1234567890')).toContain('/s/abc123?ref=r_1234567890');
  });

  it('captures and persists pending referral from URL search params', () => {
    expect(captureReferralFromSearch('?foo=bar')).toBeNull();
    const captured = captureReferralFromSearch('?mode=signup&ref=r_abcdef1234&from=slug999');
    expect(captured?.code).toBe('r_abcdef1234');
    expect(captured?.sourceSlug).toBe('slug999');
    expect(getPendingReferral()?.code).toBe('r_abcdef1234');
    clearPendingReferral();
    expect(getPendingReferral()).toBeNull();
  });
});

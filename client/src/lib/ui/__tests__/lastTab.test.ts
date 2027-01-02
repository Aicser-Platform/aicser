import { beforeEach, describe, expect, it } from 'vitest';
import { rememberTab, resumeHref } from '../lastTab';

describe('the sidebar opens a page where the person was', () => {
  beforeEach(() => window.localStorage.clear());

  it('resumes the last tab, forgets it on the first tab, and leaves links with their own tab alone', () => {
    expect(resumeHref('/agent')).toBe('/agent');
    rememberTab('/agent', 'results');
    expect(resumeHref('/agent')).toBe('/agent?tab=results');
    expect(resumeHref('/agent?tab=history')).toBe('/agent?tab=history');
    rememberTab('/agent', null);
    expect(resumeHref('/agent')).toBe('/agent');
  });
});

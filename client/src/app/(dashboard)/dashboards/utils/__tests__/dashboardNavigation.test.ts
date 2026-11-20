import { describe, expect, it } from 'vitest';
import { navigationFromConfig, resolveNavigation } from '../dashboardNavigation';

describe('dashboard navigation', () => {
  it('follows the page count when left on automatic', () => {
    expect(resolveNavigation(undefined, 1)).toEqual({ style: 'none', home: false });
    expect(resolveNavigation(undefined, 2)).toEqual({ style: 'tabs', home: false });
    expect(resolveNavigation(undefined, 3)).toEqual({ style: 'tabs', home: true });
    expect(resolveNavigation(undefined, 6)).toEqual({ style: 'side', home: true });
  });

  it('makes shared links and embeds apps by default', () => {
    expect(resolveNavigation(undefined, 2, 'app')).toEqual({ style: 'side', home: false });
    expect(resolveNavigation(undefined, 3, 'app')).toEqual({ style: 'side', home: true });
    expect(resolveNavigation({ style: 'tabs' }, 3, 'app')).toEqual({ style: 'tabs', home: true });
    expect(resolveNavigation(undefined, 1, 'app')).toEqual({ style: 'none', home: false });
  });

  it('keeps what the author chose, and always leaves a way back home', () => {
    expect(resolveNavigation({ style: 'side', home: 'off' }, 2)).toEqual({ style: 'side', home: false });
    expect(resolveNavigation({ style: 'none', home: 'on' }, 2)).toEqual({ style: 'side', home: true });
    expect(resolveNavigation({ style: 'tabs', home: 'off' }, 9)).toEqual({ style: 'tabs', home: false });
  });

  it('reads only known settings from a dashboard config', () => {
    expect(navigationFromConfig({ navigation: { style: 'side', home: 'on' } })).toEqual({ style: 'side', home: 'on' });
    expect(navigationFromConfig({ navigation: { style: 'weird' } })).toEqual({ style: 'auto', home: 'auto' });
    expect(navigationFromConfig(null)).toEqual({ style: 'auto', home: 'auto' });
  });
});

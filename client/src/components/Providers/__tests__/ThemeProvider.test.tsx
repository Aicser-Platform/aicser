import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

vi.mock('@/config/locales', () => ({
  DEFAULT_LOCALE: 'en',
  loadAntdLocale: () => Promise.resolve(undefined),
}));

import { ThemeProvider } from '../ThemeProvider';
import { useThemeMode } from '../ThemeModeContext';
import { THEME_MODE_KEY } from '../themeStorage';

function ThemeProbe() {
  const { isDarkMode, themeMode, setThemeMode } = useThemeMode();
  return (
    <div>
      <span data-testid="mode">{themeMode}</span>
      <span data-testid="dark">{String(isDarkMode)}</span>
      <button type="button" onClick={() => setThemeMode('auto')}>
        set-auto
      </button>
      <button type="button" onClick={() => setThemeMode('light')}>
        set-light
      </button>
    </div>
  );
}

describe('ThemeProvider', () => {
  let systemDark = true;
  let listeners: Array<() => void> = [];

  beforeEach(() => {
    systemDark = true;
    listeners = [];
    const store = new Map<string, string>();
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, String(v)),
        removeItem: (k: string) => store.delete(k),
        clear: () => store.clear(),
      },
    });
    window.matchMedia = ((query: string) => ({
      matches: query.includes('dark') ? systemDark : false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: (_: string, cb: () => void) => listeners.push(cb),
      removeEventListener: (_: string, cb: () => void) => {
        listeners = listeners.filter((l) => l !== cb);
      },
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  });

  it('defaults to auto and follows matchMedia when no key is stored', () => {
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );

    expect(screen.getByTestId('mode').textContent).toBe('auto');
    expect(screen.getByTestId('dark').textContent).toBe('true');

    act(() => {
      systemDark = false;
      listeners.forEach((cb) => cb());
    });
    expect(screen.getByTestId('dark').textContent).toBe('false');
  });

  it('writes auto when setThemeMode("auto") is called', () => {
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );

    fireEvent.click(screen.getByText('set-light'));
    expect(window.localStorage.getItem(THEME_MODE_KEY)).toBe('light');
    expect(screen.getByTestId('dark').textContent).toBe('false');

    fireEvent.click(screen.getByText('set-auto'));
    expect(window.localStorage.getItem(THEME_MODE_KEY)).toBe('auto');
    expect(screen.getByTestId('mode').textContent).toBe('auto');
    expect(screen.getByTestId('dark').textContent).toBe('true');
  });
});

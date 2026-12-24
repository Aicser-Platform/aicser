'use client';

import React, { createContext, useContext } from 'react';
import type { ThemeMode } from './themeStorage';

export type ThemeModeContextValue = {
  isDarkMode: boolean;
  setIsDarkMode: (value: boolean) => void;
  themeMode: ThemeMode;
  setThemeMode: (mode: ThemeMode) => void;
};

export const ThemeModeContext = createContext<ThemeModeContextValue | null>(null);

export function useThemeMode(): ThemeModeContextValue {
  const ctx = useContext(ThemeModeContext);
  if (!ctx) {
    throw new Error('useThemeMode must be used within a ThemeModeContext provider');
  }
  return ctx;
}



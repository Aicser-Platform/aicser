'use client';

import { ThemeModeContext } from './ThemeModeContext';
import AntdMessageBridgeConnector from './AntdMessageBridgeConnector';
import { ReactNode, useLayoutEffect, useState, useEffect, useMemo } from 'react';
import {
    accessiblePrimary, darkenForWhiteText, hexToRgb, pickReadableTextColor,
} from '@/utils/colorContrast';

const BRAND_THEME_STORAGE_KEY = 'aiser_brand_theme_vars';
/** light | dark | auto — synced from Settings → General; header toggle sets light/dark explicitly */
const AISER_THEME_MODE_KEY = 'aiser_theme_mode';

/**
 * Light-mode surface layers (dark mode keeps its own values). As in Ant Design, Material 3 and
 * GitHub Primer, the page is a soft neutral canvas and content sits on white surfaces above it;
 * popups are white with a shadow. Decorative edges (cards, tables, dividers) are light; edges a
 * person must find to act on (inputs, buttons) keep the stronger WCAG 1.4.11 border.
 */
const LIGHT = {
    canvas: '#f0f2f5', // page background, sidebar (Ant Design Pro's layout grey: visibly a layer, not glare)
    surface: '#ffffff', // cards, panels, tables, forms, inputs, popups
    subtle: '#f6f8fa', // table headers, quiet fills
    edge: '#d0d7de', // card / table / divider lines
    control: '#8c959f', // input, select, picker and button edges (3:1 against white, WCAG 1.4.11)
} as const;


function readEffectiveDarkFromStorage(): boolean {
    if (typeof window === 'undefined') return false;
    try {
        const mode = window.localStorage.getItem(AISER_THEME_MODE_KEY);
        if (mode === 'dark') return true;
        if (mode === 'light') return false;
        if (mode === 'auto') {
            return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
        }
        const legacy = window.localStorage.getItem('darkMode');
        if (legacy !== null) return legacy === 'true';
        return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
    } catch {
        return false;
    }
}

/** Reads the brand color overrides set by the (EE) ThemeCustomizer, if any. */
function readBrandTokens(isDarkMode: boolean): Record<string, string> {
    if (typeof window === 'undefined') return {};
    try {
        const stored = window.localStorage.getItem(BRAND_THEME_STORAGE_KEY);
        if (!stored) return {};
        const parsed = JSON.parse(stored);
        return parsed.light && parsed.dark ? (isDarkMode ? parsed.dark : parsed.light) : parsed;
    } catch {
        return {};
    }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
    const [isDarkMode, setIsDarkMode] = useState<boolean>(() => readEffectiveDarkFromStorage());

    // Settings page, other tabs, and system preference (when mode is auto)
    useEffect(() => {
        const apply = () => setIsDarkMode(readEffectiveDarkFromStorage());
        apply();
        const onStorage = (e: StorageEvent) => {
            if (e.key === AISER_THEME_MODE_KEY || e.key === 'darkMode') apply();
        };
        window.addEventListener('storage', onStorage);
        window.addEventListener('aiser-theme-preference', apply);
        const mql = window.matchMedia('(prefers-color-scheme: dark)');
        mql.addEventListener('change', apply);
        return () => {
            window.removeEventListener('storage', onStorage);
            window.removeEventListener('aiser-theme-preference', apply);
            mql.removeEventListener('change', apply);
        };
    }, []);

    // Brand color overrides from the (EE) ThemeCustomizer — falls back to the Aiser teal.
    const brandTokens = useMemo(() => readBrandTokens(isDarkMode), [isDarkMode]);
    // The brand colour as the UI uses it: darkened in light mode until labels on it and links in
    // it pass WCAG AA (the default teal is ~2.2:1 on white); unchanged in dark mode.
    const primaryShades = useMemo(
        () => brandTokens['--ant-primary-color']
            ? accessiblePrimary(brandTokens['--ant-primary-color'], isDarkMode,
                brandTokens['--ant-primary-color-hover'], brandTokens['--ant-primary-color-active'])
            : accessiblePrimary('#00c2cb', isDarkMode, '#00a5af', '#008b95'),
        [brandTokens, isDarkMode]
    );
    const primaryColor = primaryShades.base;
    const primaryColorHover = primaryShades.hover;
    const primaryColorActive = primaryShades.active;
    const primaryColorOutline =
        brandTokens['--ant-primary-color-outline'] ||
        (isDarkMode ? 'rgba(0, 194, 203, 0.22)' : 'rgba(0, 194, 203, 0.14)');
    // Readable label color for anything filled with primaryColor (buttons,
    // selected menu item, tags) - adapts to brand overrides instead of
    // assuming white always works (the default teal fails white at ~2.2:1).
    /** The brand colour at an opacity (dark-mode fills: they let the dark surface through). */
    const primaryAlpha = (alpha: number) => {
        const rgb = hexToRgb(primaryColor);
        return rgb ? `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})` : primaryColorOutline;
    };
    const primaryColorText = useMemo(
        () => pickReadableTextColor(primaryColor, '#0d1117', '#ffffff'),
        [primaryColor]
    );
    // Guaranteed-readable-for-white-text versions of the primary gradient
    // stops, for surfaces (e.g. the chat user-message bubble) that always
    // want white text rather than switching to dark text on light brand
    // colors - darkening the background instead keeps both legible.
    const primaryBubbleBg = useMemo(() => darkenForWhiteText(primaryColor), [primaryColor]);
    const primaryBubbleBgHover = useMemo(
        () => darkenForWhiteText(primaryColorHover),
        [primaryColorHover]
    );

    // Listen for navigation background changes from BrandThemeProvider
    useEffect(() => {
        const handleThemeTokenUpdate = (e: CustomEvent) => {
            if (e.detail?.token === '--color-bg-navigation') {
                // Force re-render to pick up new navigation color
                setIsDarkMode(prev => prev);
            }
        };
        window.addEventListener('theme-token-updated', handleThemeTokenUpdate as EventListener);
        return () => window.removeEventListener('theme-token-updated', handleThemeTokenUpdate as EventListener);
    }, []);
    
    // Apply theme changes immediately and persist to localStorage
    useLayoutEffect(() => {
        // Persist to localStorage
        try {
            window.localStorage.setItem('darkMode', isDarkMode.toString());
        } catch (e) {
            console.warn('Failed to persist theme preference:', e);
        }
        
        // Apply to DOM
        const root = document.documentElement;
        if (isDarkMode) {
            root.classList.add('dark');
            root.setAttribute('data-theme', 'dark');
        } else {
            root.classList.remove('dark');
            root.setAttribute('data-theme', 'light');
        }
        
        // Sync Ant Design theme tokens to CSS variables for CSS file usage
        // This ensures CSS files can use var(--ant-color-bg-layout) etc.
        // Simplified 5-color system for clear hierarchy
        // All variables are synchronized - no duplicates or conflicts
        
        const themeDefaultNav = isDarkMode ? '#030712' : LIGHT.canvas;
        const themeDefaultSider = isDarkMode ? '#030712' : LIGHT.canvas;
        const themeDefaultHeader = isDarkMode ? '#10131c' : LIGHT.canvas;
        const themeDefaultHeaderGlow = isDarkMode ? '#1c2432' : '#dfe4ec';
        
        const tokens = {
            // 1. Base Background (Page/Layout) - Darkest/Lightest
            '--ant-color-bg-layout': isDarkMode ? '#0d1117' : LIGHT.canvas,
            '--color-bg-base': isDarkMode ? '#0d1117' : LIGHT.canvas,
            
            // 2. Container Background (Cards, Panels, Tables, Forms)
            '--ant-color-bg-container': isDarkMode ? '#161b22' : LIGHT.surface,
            '--color-bg-container': isDarkMode ? '#161b22' : LIGHT.surface,
            
            // 3. Elevated Background (Modals, Dropdowns, Hover states, Table headers)
            '--ant-color-bg-elevated': isDarkMode ? '#1c2128' : LIGHT.surface,
            '--color-bg-elevated': isDarkMode ? '#1c2128' : LIGHT.surface,
            
            // 4. Navigation Background (Header, Sidebar, Menu) - Use custom brand values when present
            '--ant-color-bg-navigation': brandTokens['--color-bg-navigation'] || themeDefaultNav,
            '--color-bg-navigation': brandTokens['--color-bg-navigation'] || themeDefaultNav,
            '--color-bg-navigation-sider': brandTokens['--color-bg-navigation-sider'] || themeDefaultSider,
            '--color-bg-navigation-header': brandTokens['--color-bg-navigation-header'] || themeDefaultHeader,
            '--color-bg-navigation-header-glow': brandTokens['--color-bg-navigation-header-glow'] || themeDefaultHeaderGlow,
            // Hover on the canvas-coloured navigation: one visible step darker than the canvas
            '--ant-color-bg-navigation-hover': isDarkMode ? '#0b162e' : '#e4e7eb',
            
            // 5. Border/Divider - Single consistent color. WCAG 1.4.11
            // non-text contrast minimum is 3:1; the prior #30363d/#e1e4e8
            // measured ~1.4:1/1.2:1 against the container background in each
            // mode - card, table, and divider edges were effectively invisible.
            '--ant-color-border': isDarkMode ? '#67717d' : '#7a7f85',
            '--color-border': isDarkMode ? '#67717d' : '#7a7f85',
            '--ant-color-border-secondary': isDarkMode ? '#67717d' : LIGHT.edge,
            // Edges of form controls (inputs, selects, date pickers) - one value for all of them.
            '--color-border-control': isDarkMode ? '#67717d' : LIGHT.control,

            // Text Colors - Clear hierarchy (synchronized)
            '--ant-color-text': isDarkMode ? '#e6edf3' : '#24292f',
            '--color-text-primary': isDarkMode ? '#e6edf3' : '#24292f',
            '--ant-color-text-secondary': isDarkMode ? '#8b949e' : '#57606a',
            '--color-text-secondary': isDarkMode ? '#8b949e' : '#57606a',
            // Light-mode values are WCAG 2.1 AA-verified (>=4.5:1 tertiary,
            // >=3:1 quaternary) against both the surface (#ffffff) and the page
            // canvas (#f0f2f5) backgrounds - the prior #8b949e/#bfbfbf measured only
            // 2.9:1/1.7:1, failing even the large-text/UI-component minimum.
            '--ant-color-text-tertiary': isDarkMode ? '#6e7681' : '#5f6773',
            '--color-text-tertiary': isDarkMode ? '#6e7681' : '#5f6773',
            '--ant-color-text-quaternary': isDarkMode ? '#6b7280' : '#7c8590',
            
            // Primary Color - Consistent (all variants synchronized), driven by brand overrides
            '--ant-color-primary': primaryColor,
            '--color-primary': primaryColor,
            '--ant-primary-color': primaryColor, // Ant Design alias
            '--ant-color-primary-hover': primaryColorHover,
            '--color-primary-hover': primaryColorHover,
            '--ant-primary-color-hover': primaryColorHover, // Ant Design alias
            '--ant-color-primary-active': primaryColorActive,
            '--color-primary-active': primaryColorActive,
            '--ant-primary-color-active': primaryColorActive, // Ant Design alias
            // Light: the brand's own pale tint. Dark: the brand at low opacity over the dark surface. The light tint
            // used to be set in both modes, so every highlighted row and chip in dark mode put light text on a pale
            // background (unreadable).
            '--ant-color-primary-bg': isDarkMode ? primaryAlpha(0.16) : primaryShades.tints?.bg ?? primaryColorOutline,
            '--ant-primary-color-outline': primaryColorOutline,
            // Readable label color for anything filled with primaryColor - for
            // CSS files that can't do antd's colorTextLightSolid token merge
            // (e.g. `color: var(--color-primary-text, #fff)` in place of a
            // hardcoded `color: #fff` on a primaryColor background).
            '--color-primary-text': primaryColorText,
            // Darkened gradient stops guaranteeing AA contrast for fixed white
            // text (e.g. chat user-message bubble) - see darkenForWhiteText().
            '--color-primary-bubble-bg': primaryBubbleBg,
            '--color-primary-bubble-bg-hover': primaryBubbleBgHover,

            // Functional Colors - Minimal usage
            '--ant-color-success': '#16a34a',
            '--ant-color-warning': '#f97316',
            '--ant-color-error': '#dc2626',
            '--ant-color-info': '#0891b2',
            
            // Fill Colors - Use elevated/container for consistency
            '--ant-color-fill': isDarkMode ? '#1c2128' : '#f1f3f5',
            '--ant-color-fill-secondary': isDarkMode ? '#1c2128' : '#f1f3f5',
            '--ant-color-fill-tertiary': isDarkMode ? '#161b22' : LIGHT.subtle,
        };
        
        // Apply CSS variables to root element with !important priority
        // This ensures our values override any from BrandThemeProvider or Ant Design
        Object.entries(tokens).forEach(([key, value]) => {
            root.style.setProperty(key, value);
        });
        
        // Remove deprecated variables that might conflict
        const deprecatedVars = [
            '--ant-color-bg-header',
            '--ant-color-bg-sider',
            '--ant-color-bg-content',
        ];
        deprecatedVars.forEach(key => {
            root.style.removeProperty(key);
        });
    }, [isDarkMode, brandTokens, primaryShades, primaryColor, primaryColorHover, primaryColorActive, primaryColorOutline, primaryColorText, primaryBubbleBg, primaryBubbleBgHover]);

    // Wrapper to ensure persistence on every change
    const setDarkModeWithPersistence = (value: boolean | ((prev: boolean) => boolean)) => {
        setIsDarkMode(prev => {
            const newValue = typeof value === 'function' ? value(prev) : value;
            try {
                window.localStorage.setItem('darkMode', newValue.toString());
                window.localStorage.setItem(AISER_THEME_MODE_KEY, newValue ? 'dark' : 'light');
            } catch (e) {
                console.warn('Failed to persist theme preference:', e);
            }
            return newValue;
        });
    };

    return (
        <ThemeModeContext.Provider value={{ isDarkMode, setIsDarkMode: setDarkModeWithPersistence }}>
            {/* The look comes from the CSS variables set above and the aicser-ui kit; Ant Design is gone. The
                bridge lets non-component code (stores, services) show a message. */}
            <AntdMessageBridgeConnector />
            {children}
        </ThemeModeContext.Provider>
    );
}
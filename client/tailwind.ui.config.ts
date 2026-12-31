import type { Config } from 'tailwindcss';

/**
 * Aicser UI: the desktop app's design system (shadcn/ui on Radix, Aicser tokens) on the web, piloted on
 * Docs and Slides. Built separately from the main Tailwind config (src/styles/aicser-ui.css `@config`) and
 * scoped to `.aicser-ui` (`important`), so its colour names (primary, secondary, muted…) never touch the
 * AntD pages, where classes such as `text-secondary` already mean something else. Tokens live in
 * aicser-ui.css as RGB channels, so opacity modifiers (`bg-muted/60`) work in Tailwind 3.
 */
const token = (name: string) => `rgb(var(--ui-${name}) / <alpha-value>)`;

const config: Config = {
  // All client source: a class only takes effect inside `.aicser-ui`, so scanning AntD pages too is harmless and
  // means any component moved onto the kit (self-scoped leaf or whole page) is styled without editing this list.
  content: ['./src/**/*.{ts,tsx}', './ee/src/**/*.{ts,tsx}'],
  important: '.aicser-ui',
  darkMode: ['class', '[data-theme="dark"]'],
  // The main build already ships preflight for the whole app.
  corePlugins: { preflight: false },
  theme: {
    extend: {
      colors: {
        background: token('background'),
        foreground: token('foreground'),
        card: { DEFAULT: token('card'), foreground: token('card-foreground') },
        popover: { DEFAULT: token('popover'), foreground: token('popover-foreground') },
        primary: {
          DEFAULT: token('primary'),
          foreground: token('primary-foreground'),
          hover: token('primary-hover'),
          active: token('primary-active'),
        },
        secondary: { DEFAULT: token('secondary'), foreground: token('secondary-foreground') },
        muted: { DEFAULT: token('muted'), foreground: token('muted-foreground') },
        accent: { DEFAULT: token('accent'), foreground: token('accent-foreground') },
        destructive: token('destructive'),
        border: token('border'),
        input: token('input'),
        ring: token('ring'),
        sidebar: {
          DEFAULT: token('sidebar'),
          foreground: token('sidebar-foreground'),
          accent: token('sidebar-accent'),
          'accent-foreground': token('sidebar-accent-foreground'),
          border: token('sidebar-border'),
          ring: token('sidebar-ring'),
        },
        'file-doc': token('file-doc'),
        'file-sheet': token('file-sheet'),
        'file-slides': token('file-slides'),
        'file-diagram': token('file-diagram'),
        'file-notebook': token('file-notebook'),
        'file-page': token('file-page'),
      },
      borderRadius: {
        sm: 'calc(var(--ui-radius) * 0.6)',
        md: 'calc(var(--ui-radius) * 0.8)',
        lg: 'var(--ui-radius)',
        xl: 'calc(var(--ui-radius) * 1.4)',
      },
      ringWidth: { 3: '3px' },
    },
  },
  plugins: [],
};

export default config;

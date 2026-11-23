export const dynamic = 'force-dynamic';

import { GOOGLE_FONTS_HREF } from '@/config/typography';
import { Providers } from '@/components/Providers/Providers';
import GlobalErrorBoundary from '@/components/layout/GlobalErrorBoundary';
import { SerwistProvider } from '@/components/pwa/SerwistProvider';
import { Metadata, Viewport } from 'next';
// Every font offered in Docs, Slides, Sheets and charts, everywhere (dashboards, embeds, the server's render pages):
// only @font-face rules here; a font file downloads when text in it is drawn.
import '@/styles/office-fonts.css';

const APP_NAME = 'Aicser';
const APP_DESCRIPTION = 'AI-powered data analytics and visualization platform';

export const metadata: Metadata = {
  applicationName: APP_NAME,
  title: {
    default: 'Aicser - AI Data Scientist',
    template: 'Aicser | %s',
  },
  description: APP_DESCRIPTION,
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: APP_NAME,
  },
  other: {
    'mobile-web-app-capable': 'yes',
  },
  formatDetection: {
    telephone: false,
  },
  icons: {
    icon: [
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#0d1117' },
  ],
  colorScheme: 'light dark',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      style={{
        margin: 0,
        padding: 0,
        width: '100%',
        height: '100%',
        background: 'var(--ant-color-bg-layout, var(--color-bg-base))',
        overflowX: 'hidden',
        boxSizing: 'border-box',
      }}
    >
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href={GOOGLE_FONTS_HREF} rel="stylesheet" />
        <script
          dangerouslySetInnerHTML={{
            __html: `
              try {
                // Mirrors ThemeProvider.tsx's readEffectiveDarkFromStorage()
                // exactly - this only checked the legacy 'darkMode' boolean,
                // so any 'auto' setting or first-time OS-dark-preference
                // visitor got a light first paint that flipped to dark right
                // after hydration (a visible flash on every load for them).
                var mode = localStorage.getItem('aiser_theme_mode');
                var isDark;
                if (mode === 'dark') {
                  isDark = true;
                } else if (mode === 'light') {
                  isDark = false;
                } else if (mode === 'auto') {
                  isDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
                } else {
                  var legacy = localStorage.getItem('darkMode');
                  isDark = legacy !== null ? legacy === 'true' : (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
                }
                if (isDark) {
                  document.documentElement.classList.add('dark');
                  document.documentElement.setAttribute('data-theme', 'dark');
                }
              } catch (e) {}
            `,
          }}
        />
      </head>
      <body
        style={{
          margin: 0,
          padding: 0,
          width: '100%',
          height: '100%',
          background: 'var(--ant-color-bg-layout, var(--color-bg-base))',
          backgroundColor: 'var(--ant-color-bg-layout, var(--color-bg-base))',
          color: 'var(--ant-color-text)',
          overflowX: 'hidden',
          boxSizing: 'border-box',
        }}
      >
        <GlobalErrorBoundary>
          <SerwistProvider>
            <Providers>{children}</Providers>
          </SerwistProvider>
        </GlobalErrorBoundary>
      </body>
    </html>
  );
}

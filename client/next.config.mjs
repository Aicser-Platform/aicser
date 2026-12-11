/**
 * Next.js configuration
 * Proxy auth service under the same origin during development.
 *
 * Next 16 defaults to Turbopack for build/dev. This project still needs the
 * custom webpack() aliases (EE swap, antd Ellipsis, Sentry client bundle), so
 * package.json scripts pin `next build --webpack` / `next dev --webpack`.
 * Turbopack resolveAlias is kept for `dev:turbo` / future migration.
 */
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

function getSerwistRevision() {
  try {
    const stdout = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf-8' }).stdout?.trim();
    if (stdout) return stdout.slice(0, 12);
  } catch {
    // ignore — not a git repo or git unavailable
  }
  return randomUUID();
}

/** Optional — dev Docker volumes may lag package.json until `npm install` runs. */
function loadSerwistWrapper() {
  try {
    const withSerwistInit = require('@serwist/next').default;
    return withSerwistInit({
      swSrc: 'src/sw.ts',
      swDest: 'public/sw.js',
      cacheOnNavigation: true,
      reloadOnOnline: true,
      disable: process.env.NODE_ENV === 'development' && process.env.NEXT_PUBLIC_PWA_DEV !== 'true',
      additionalPrecacheEntries: [{ url: '/offline', revision: getSerwistRevision() }],
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`[PWA] @serwist/next unavailable — skipping service worker wrapper (${message})`);
    return (config) => config;
  }
}

const pwaEnabled =
  process.env.NODE_ENV !== 'development' || process.env.NEXT_PUBLIC_PWA_DEV === 'true';
const withSerwist = pwaEnabled ? loadSerwistWrapper() : (config) => config;

function loadSentryWrapper() {
  try {
    return require('@sentry/nextjs').withSentryConfig;
  } catch {
    return null;
  }
}

// Webpack alias: @/ee → ee/src/ee/ (EE) or src/ee-fallback.ts + src/ee (CE).
// Turbopack: absolute-path aliases are limited; CE uses setup-ee.js shim + resolveAlias below.
const eeIndex = path.resolve(__dirname, 'ee/src/ee/index.ts');
const eeFallback = path.resolve(__dirname, 'src/ee-fallback.ts');
const pricingModalNoop = path.resolve(__dirname, 'src/components/PricingModal.noop.tsx');
const edition = (process.env.NEXT_PUBLIC_EDITION || process.env.EDITION || '').toLowerCase();
const isEnterprise = edition === 'enterprise' || edition === 'ee';
const eeEntry = isEnterprise
  ? path.dirname(eeIndex)
  : [eeFallback, path.resolve(__dirname, 'src/ee')];
// API route handlers (route.ts) and chat hot-path modules must not import the
// @/ee barrel. The barrel re-exports ChatPage / useConversationStore, which
// import fetchApi — a cycle that left ChatPanel undefined on /chat.
// Deep @/ee/* aliases below (and CE fallbacks) keep those graphs split.
// Importing the barrel into a route handler also pulls UI (ThoughtProcessDisplay
// -> @ant-design/icons) and fails with "createContext is not a function".
const eePricingProxy = isEnterprise
  ? path.resolve(__dirname, 'ee/src/ee/api/pricingProxy.ts')
  : path.resolve(__dirname, 'src/ee-api-fallback.ts');
const eeSubscriptionStore = isEnterprise
  ? path.resolve(__dirname, 'ee/src/ee/stores/useSubscriptionStore.ts')
  : eeFallback;
const eeConversationStore = isEnterprise
  ? path.resolve(__dirname, 'ee/src/ee/stores/useConversationStore.ts')
  : eeFallback;
const eeOnboardingStore = isEnterprise
  ? path.resolve(__dirname, 'ee/src/ee/stores/useOnboardingStore.ts')
  : eeFallback;
const eeAuthClient = isEnterprise
  ? path.resolve(__dirname, 'ee/src/ee/auth/authClient.ts')
  : eeFallback;
const eeAuthActionsMod = isEnterprise
  ? path.resolve(__dirname, 'ee/src/ee/auth/authActions.ts')
  : eeFallback;
const eeOrganizationsApi = isEnterprise
  ? path.resolve(__dirname, 'ee/src/ee/api/organizations.ts')
  : eeFallback;
const eeChannelsApi = isEnterprise
  ? path.resolve(__dirname, 'ee/src/ee/api/channels.ts')
  : eeFallback;
const eeBrandThemeProvider = isEnterprise
  ? path.resolve(__dirname, 'ee/src/ee/components/Providers/BrandThemeProvider.tsx')
  : eeFallback;
const eeFeaturebaseMessenger = isEnterprise
  ? path.resolve(__dirname, 'ee/src/ee/components/FeaturebaseMessenger/FeaturebaseMessenger.tsx')
  : path.resolve(__dirname, 'src/ee-featurebase-fallback.tsx');
const eeSubscriptionStoreTurbo = isEnterprise
  ? './ee/src/ee/stores/useSubscriptionStore.ts'
  : './src/ee-fallback.ts';
const eeConversationStoreTurbo = isEnterprise
  ? './ee/src/ee/stores/useConversationStore.ts'
  : './src/ee-fallback.ts';
const eeOnboardingStoreTurbo = isEnterprise
  ? './ee/src/ee/stores/useOnboardingStore.ts'
  : './src/ee-fallback.ts';
const eeAuthClientTurbo = isEnterprise
  ? './ee/src/ee/auth/authClient.ts'
  : './src/ee-fallback.ts';
const eeAuthActionsTurbo = isEnterprise
  ? './ee/src/ee/auth/authActions.ts'
  : './src/ee-fallback.ts';
const eeOrganizationsApiTurbo = isEnterprise
  ? './ee/src/ee/api/organizations.ts'
  : './src/ee-fallback.ts';
const eeChannelsApiTurbo = isEnterprise
  ? './ee/src/ee/api/channels.ts'
  : './src/ee-fallback.ts';
const eeBrandThemeProviderTurbo = isEnterprise
  ? './ee/src/ee/components/Providers/BrandThemeProvider.tsx'
  : './src/ee-fallback.ts';
const eeFeaturebaseMessengerTurbo = isEnterprise
  ? './ee/src/ee/components/FeaturebaseMessenger/FeaturebaseMessenger.tsx'
  : './src/ee-featurebase-fallback.tsx';
const eePricingProxyTurbo = isEnterprise
  ? './ee/src/ee/api/pricingProxy.ts'
  : './src/ee-api-fallback.ts';
const sentryEnabled = Boolean(
  process.env.NEXT_PUBLIC_SENTRY_DSN || process.env.SENTRY_DSN,
);

const antdEllipsisAlias = {
  'antd/es/typography/Base/Ellipsis': './src/patches/antd-safe-ellipsis.tsx',
  'antd/es/typography/Base/Ellipsis.js': './src/patches/antd-safe-ellipsis.tsx',
  'antd/lib/typography/Base/Ellipsis': './src/patches/antd-safe-ellipsis.tsx',
  'antd/lib/typography/Base/Ellipsis.js': './src/patches/antd-safe-ellipsis.tsx',
};

/** @type {import('next').NextConfig} */
const nextConfig = {
  // The client type-checks clean (0 errors); a type error now fails the build instead of shipping.
  typescript: {
    ignoreBuildErrors: false,
  },

  // Allow local builds when Docker left a root-owned `.next` cache.
  distDir: process.env.NEXT_DIST_DIR || '.next',

  output: 'standalone',

  // WebDAV folders end in "/" (/api/dav/Exports/); Next's own redirect would drop it before the
  // request reaches the proxy. Pages still lose a trailing slash, in src/proxy.ts.
  skipTrailingSlashRedirect: true,

  productionBrowserSourceMaps: false,

  // Real-time collaboration (socket.io) through this app's own address, so browsers never need
  // the server's internal name. Rewrites also carry the WebSocket upgrade; socket.io falls
  // back to long-polling if a proxy in front doesn't.
  async rewrites() {
    const target = (process.env.API_TARGET || 'http://server:8000').replace(/\/$/, '');
    return [{ source: '/socket.io/:path*', destination: `${target}/socket.io/:path*` }];
  },

  async redirects() {
    return [
      { source: '/ai-search', destination: '/chat?mode=ai_search', permanent: false },
      { source: '/ai-analytics', destination: '/chat', permanent: false },
      // The chart library lives in the Chart Designer; /charts is where people expect it.
      { source: '/charts', destination: '/chart-designer', permanent: false },
    ];
  },

  experimental: {
    ...(process.env.NEXT_LOW_MEM === '1'
      ? { webpackMemoryOptimizations: true, cpus: 2 }
      : {}),
    // Low-mem dev: no source maps. Measured on 40 routes (cold): 12 GB -> 8.3 GB, ~280 -> ~190 MB
    // per route. Stack traces then point at compiled code; NEXT_DEV_SOURCEMAPS=1 brings them back.
    ...(process.env.NEXT_LOW_MEM === '1' && process.env.NEXT_DEV_SOURCEMAPS !== '1'
      ? { turbopackSourceMaps: false, turbopackInputSourceMaps: false, serverSourceMaps: false }
      : {}),
    // Low-mem dev: no persistent Turbopack cache. .next/dev/cache grew ~2 GB in minutes and was
    // loaded back into memory on every start (11-13 GB restart loop); without it a restart is back
    // at ~1.5 GB. NEXT_DEV_FS_CACHE=1 turns it back on.
    ...(process.env.NEXT_LOW_MEM === '1' && process.env.NEXT_DEV_FS_CACHE !== '1'
      ? { turbopackFileSystemCacheForDev: false }
      : {}),
    // After NEXT_LOW_MEM so an explicit NEXT_DEV_CPUS wins.
    ...(process.env.NEXT_DEV_CPUS
      ? { cpus: Number.parseInt(process.env.NEXT_DEV_CPUS, 10) }
      : {}),
    // Caps Turbopack's native (Rust) memory; --max-old-space-size only caps the JS heap.
    ...(process.env.NEXT_TURBOPACK_MEMORY_LIMIT_MB
      ? {
          turbopackMemoryLimit:
            Number.parseInt(process.env.NEXT_TURBOPACK_MEMORY_LIMIT_MB, 10) * 1024 * 1024,
        }
      : {}),
    // Rewrites barrel imports (`import { x } from 'pkg'`) to direct submodule
    // imports so only the used code is pulled into the graph.
    // echarts is excluded: every consumer does `import * as echarts from 'echarts'`
    // and relies on that side-effectful import self-registering renderers/chart
    // types. Rewriting it into per-symbol submodule imports drops that
    // registration, causing "Renderer 'undefined' is not imported" at runtime.
    optimizePackageImports: [
      'antd',
      '@ant-design/icons',
      'lodash-es',
      '@tanstack/react-query',
      'lucide-react',
      'dayjs',
      '@xyflow/react',
    ],
  },

  // Next 16 top-level turbopack config (used by `next dev --turbo` / future default).
  turbopack: {
    resolveAlias: {
      ...(!isEnterprise
        ? { '@/ee/components/PricingModal': './src/components/PricingModal.noop.tsx' }
        : {}),
      '@/ee/stores/useSubscriptionStore': eeSubscriptionStoreTurbo,
      '@/ee/stores/useConversationStore': eeConversationStoreTurbo,
      '@/ee/stores/useOnboardingStore': eeOnboardingStoreTurbo,
      '@/ee/auth/authClient': eeAuthClientTurbo,
      '@/ee/auth/authActions': eeAuthActionsTurbo,
      '@/ee/api/organizations': eeOrganizationsApiTurbo,
      '@/ee/api/channels': eeChannelsApiTurbo,
      '@/ee/api/pricingProxy': eePricingProxyTurbo,
      '@/ee/components/Providers/BrandThemeProvider': eeBrandThemeProviderTurbo,
      '@/ee/components/FeaturebaseMessenger/FeaturebaseMessenger': eeFeaturebaseMessengerTurbo,
      ...antdEllipsisAlias,
    },
  },

  webpack: (config, { isServer, webpack }) => {
    config.resolve.extensionAlias = {
      '.js': ['.js', '.ts', '.tsx'],
      '.jsx': ['.jsx', '.tsx'],
    };
    config.resolve.alias = {
      ...(config.resolve.alias || {}),
      '@/ee/stores/useSubscriptionStore': eeSubscriptionStore,
      '@/ee/stores/useConversationStore': eeConversationStore,
      '@/ee/stores/useOnboardingStore': eeOnboardingStore,
      '@/ee/auth/authClient': eeAuthClient,
      '@/ee/auth/authActions': eeAuthActionsMod,
      '@/ee/api/organizations': eeOrganizationsApi,
      '@/ee/api/channels': eeChannelsApi,
      '@/ee/api/pricingProxy': eePricingProxy,
      '@/ee/components/Providers/BrandThemeProvider': eeBrandThemeProvider,
      '@/ee/components/FeaturebaseMessenger/FeaturebaseMessenger': eeFeaturebaseMessenger,
      '@/ee': eeEntry,
      ...(!isEnterprise
        ? { '@/ee/components/PricingModal': pricingModalNoop }
        : {}),
      'antd/es/typography/Base/Ellipsis': path.resolve(process.cwd(), 'src/patches/antd-safe-ellipsis.tsx'),
      'antd/es/typography/Base/Ellipsis.js': path.resolve(process.cwd(), 'src/patches/antd-safe-ellipsis.tsx'),
      'antd/lib/typography/Base/Ellipsis': path.resolve(process.cwd(), 'src/patches/antd-safe-ellipsis.tsx'),
      'antd/lib/typography/Base/Ellipsis.js': path.resolve(process.cwd(), 'src/patches/antd-safe-ellipsis.tsx'),
    };

    // The @/ee barrel re-exports every Enterprise page. Its modules run nothing on import, so saying
    // so lets webpack skip the barrel, and src/ee-lazy/* gives each page only what it uses.
    if (!isServer) {
      config.module.rules.push({ test: /ee[\\/]src[\\/]ee[\\/].*\.tsx?$/, sideEffects: false });
    }

    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        net: false,
        tls: false,
        https: false,
      };
      // pptxgenjs (Slides .pptx export) loads node:fs / node:https only when it runs in Node; its package maps
      // them to false for browsers, but webpack rejects the `node:` scheme before that applies. Drop the scheme
      // so the fallbacks above resolve them to empty modules.
      config.plugins.push(
        new webpack.NormalModuleReplacementPlugin(/^node:(fs|https)$/, (resource) => {
          resource.request = resource.request.replace(/^node:/, '');
        }),
      );

      try {
        config.resolve.alias['@sentry/nextjs'] = require.resolve(
          '@sentry/nextjs/build/cjs/index.client.js',
        );
      } catch {
        // @sentry/nextjs not installed — no-op
      }
    }

    return config;
  },
};

const withSentryConfig = sentryEnabled ? loadSentryWrapper() : null;

export default withSerwist(
  withSentryConfig
    ? withSentryConfig(nextConfig, {
        silent: true,
        org: process.env.SENTRY_ORG,
        project: process.env.SENTRY_PROJECT,
        authToken: process.env.SENTRY_AUTH_TOKEN,
        widenClientFileUpload: true,
      })
    : nextConfig,
);

import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  oxc: {
    jsx: {
      runtime: 'automatic',
    },
  },
  resolve: {
    alias: [
      // @/ee must come before @ so the more-specific alias wins
      { find: /^@\/ee$/, replacement: path.resolve(__dirname, './src/ee-fallback.ts') },
      { find: /^@\/ee\/(.*)$/, replacement: path.resolve(__dirname, './ee/src/ee/$1') },
      { find: '@aicser/plugin-sdk', replacement: path.resolve(__dirname, '../packages/plugin-sdk/src/index.ts') },
      { find: '@', replacement: path.resolve(__dirname, './src') },
    ],
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/__tests__/setup.ts'],
    // Node 25+ ships a global localStorage/sessionStorage that shadows jsdom's and is unusable
    // without --localstorage-file; turn it off so tests get jsdom's Storage.
    // The flag's name depends on the Node version.
    execArgv: ['--no-webstorage', '--no-experimental-webstorage'].filter((f) => process.allowedNodeEnvironmentFlags.has(f)).slice(0, 1),
    // Every unit test in the app: a hand-kept folder list silently skipped ~40 test files that
    // sat next to their code, so a green run did not mean they passed.
    include: ['src/**/*.test.{ts,tsx}', 'ee/src/**/*.test.{ts,tsx}'],
  },
});

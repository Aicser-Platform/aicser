import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import tokens from './design-tokens.json';

// design-tokens.json is the desktop's shared token set (aicser-desktop packages/shared/src/design/tokens.ts), copied
// as is until this app uses @aicser/shared. The kit's --ui-* channels must match it, so both apps look the same.
const css = readFileSync(path.resolve(__dirname, 'aicser-ui.source.css'), 'utf8');

function block(start: string): Record<string, string> {
  const from = css.indexOf(start);
  const body = css.slice(from, css.indexOf('\n}', from));
  return Object.fromEntries([...body.matchAll(/--ui-([a-z-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}
const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(' ');

describe('Aicser UI tokens', () => {
  it('light matches the shared set', () => {
    const root = block(':root {');
    for (const [name, hex] of Object.entries(tokens.light)) expect([name, root[name]]).toEqual([name, channels(hex)]);
    expect(root.radius).toBe(tokens.radius);
  });

  it('dark matches the shared set', () => {
    const dark = block('html.dark,');
    for (const [name, hex] of Object.entries(tokens.dark)) expect([name, dark[name]]).toEqual([name, channels(hex)]);
  });
});

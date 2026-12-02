/**
 * Every literal key a screen asks for exists in en.json. A missing key shows its raw name to people (and logs
 * MISSING_MESSAGE); this reads each file's useTranslations/getTranslations namespaces and the keys passed to them.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../..');
const en = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/messages/en.json'), 'utf8'));
const has = (key: string): boolean => {
  let cur: unknown = en;
  for (const part of key.split('.')) {
    if (!cur || typeof cur !== 'object' || !(part in (cur as Record<string, unknown>))) return false;
    cur = (cur as Record<string, unknown>)[part];
  }
  return true;
};
const DECL = /(?:const|let)\s+(\w+)\s*=\s*(?:await\s+)?(?:useTranslations|getTranslations)\(\s*(?:\{\s*namespace:\s*)?['"]([\w.]+)['"]/g;

function* files(dir: string): Generator<string> {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__' && entry.name !== 'node_modules') yield* files(full);
    } else if (/\.tsx?$/.test(entry.name) && !entry.name.includes('.test.')) yield full;
  }
}

describe('translation keys', () => {
  it('every literal key used on screen is in en.json', () => {
    const missing: string[] = [];
    for (const file of [...files(path.join(ROOT, 'src')), ...files(path.join(ROOT, 'ee/src'))]) {
      const src = fs.readFileSync(file, 'utf8');
      const spaces = new Map<string, Set<string>>();
      for (const m of src.matchAll(DECL)) {
        if (!spaces.has(m[1])) spaces.set(m[1], new Set());
        spaces.get(m[1])!.add(m[2]);
      }
      for (const [name, namespaces] of spaces) {
        const call = new RegExp(`(?<![\\w.])${name}(?:\\.rich|\\.raw|\\.markup)?\\(\\s*['"]([\\w.]+)['"]`, 'g');
        for (const m of src.matchAll(call)) {
          if (![...namespaces].some((ns) => has(`${ns}.${m[1]}`))) {
            missing.push(`${[...namespaces].join('|')}.${m[1]} (${path.relative(ROOT, file)})`);
          }
        }
      }
    }
    expect([...new Set(missing)]).toEqual([]);
  });
});

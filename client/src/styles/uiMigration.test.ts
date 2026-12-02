/**
 * The AntD → Aicser UI migration only moves one way. Counts may go down (lower the baseline when they do);
 * they may never go up, and a folder that has finished migrating stays free of AntD.
 *
 *   antd files       source files importing from 'antd'
 *   antOverrides     CSS rules whose selector targets AntD's classes (.ant-*)
 *   important        `!important` declarations in our stylesheets
 *
 * Plan and order: src/components/aicser-ui/README.md (Migration).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '..', '..');
const BASELINE = { antdFiles: 2, antOverrides: 1074, important: 3642 };
/** Theme shells still wrap Ant Design so leftover `.ant-*` CSS and `antd/dist/reset.css` stay themed. */
const ANTD_REMAINING = [
  'ee/src/ee/components/Providers/BrandThemeProvider.tsx',
  'src/components/Providers/ThemeProvider.tsx',
];
// Finished: no AntD inside these, ever again.
const ANTD_FREE = [
  'src/components/aicser-ui',
  'src/lib/ui',
  'ee/src/ee/app/(dashboard)/apps/ShopPage.tsx',
  'ee/src/ee/app/(dashboard)/apps/ShopOrders.tsx',
  'ee/src/ee/app/(dashboard)/apps/ShopLink.tsx',
  'ee/src/ee/app/(dashboard)/apps/ShopAgentAnswer.tsx',
  'ee/src/ee/app/(dashboard)/apps/ShopAssistantSettings.tsx',
  'src/app/(dashboard)/shop',
  'src/app/tg',
  'src/components/drive',
  'src/components/docs',
  'src/components/slides',
  'src/components/office',
  'src/components/app-shell',
  'src/components/prep',
  'src/components/semantic-studio',
  'src/app/(dashboard)/docs',
  'src/app/(dashboard)/slides',
  'src/app/(dashboard)/drive',
  'src/app/(dashboard)/prepare',
  'src/app/(dashboard)/semantic-layer',
  'src/components/layout/UpgradePrompt.tsx',
  'src/components/assets/Folders.tsx',
  'src/app/(dashboard)/settings',
  'ee/src/ee/app/(dashboard)/agent/RunHistory.tsx',
  'src/app/(dashboard)/settings/components/SignInPolicyTab.tsx',
  'src/components/PermissionGuard.tsx',
  'src/components/layout/NarrowViewportNotice.tsx',
  'src/components/layout/AccessDenied.tsx',
  'src/components/layout/SidePanel.tsx',
  'src/components/layout/DashboardPageShell.tsx',
  'src/components/ui/AppLoadingIndicator.tsx',
  'src/components/ui/StatusTag.tsx',
  'src/components/ui/InfoHint.tsx',
];

function files(dir: string, ext: RegExp, out: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) files(p, ext, out);
    else if (ext.test(name)) out.push(p);
  }
  return out;
}

const source = () => [...files(path.join(ROOT, 'src'), /\.tsx?$/), ...files(path.join(ROOT, 'ee/src'), /\.tsx?$/)]
  .filter((f) => !/\.test\.tsx?$|__tests__/.test(f));
const usesAntd = (f: string) => /from ['"]antd['"]|from ['"]antd\//.test(readFileSync(f, 'utf8'));
const css = () => [...files(path.join(ROOT, 'src'), /\.css$/), ...files(path.join(ROOT, 'ee/src'), /\.css$/)]
  .filter((f) => !f.endsWith('aicser-ui.css'));

describe('UI migration ratchet', () => {
  it('never adds AntD to a migrated folder', () => {
    const offenders = ANTD_FREE.flatMap((rel) => {
      const p = path.join(ROOT, rel);
      const list = /\.tsx?$/.test(rel) ? [p] : files(p, /\.tsx?$/);
      return list.filter((f) => !/\.test\.tsx?$|__tests__/.test(f) && usesAntd(f)).map((f) => path.relative(ROOT, f));
    });
    expect(offenders).toEqual([]);
  });

  it('imports Ant Design only from the theme providers', () => {
    const rel = source().filter(usesAntd).map((f) => path.relative(ROOT, f)).sort();
    expect(rel).toEqual([...ANTD_REMAINING].sort());
    expect(rel.length).toBeLessThanOrEqual(BASELINE.antdFiles);
  });

  it('imports no Ant Design icons', () => {
    const icons = source()
      .filter((f) => /from ['"]@ant-design\/icons['"]/.test(readFileSync(f, 'utf8')))
      .map((f) => path.relative(ROOT, f));
    expect(icons).toEqual([]);
  });

  it('has no more AntD overrides or !important in CSS than before', () => {
    let overrides = 0;
    let important = 0;
    for (const f of css()) {
      const text = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const block of text.split('}')) {
        const selector = block.split('{')[0] ?? '';
        if (block.includes('{') && /\.ant-/.test(selector)) overrides++;
      }
      important += (text.match(/!important/g) ?? []).length;
    }
    expect(overrides).toBeLessThanOrEqual(BASELINE.antOverrides);
    expect(important).toBeLessThanOrEqual(BASELINE.important);
  });
});

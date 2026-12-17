import { describe, expect, it } from 'vitest';
import { filterApps, orderApps, type CatalogApp } from './AppsCatalog';

const app = (id: string, name: string, category: string, description = ''): CatalogApp =>
  ({ id, name, category, description, origin: 'mcp' });

describe('filterApps', () => {
  const apps = [app('notion', 'Notion', 'productivity', 'Search and edit pages'), app('stripe', 'Stripe', 'finance', 'Payments'),
    app('figma', 'Figma', 'design', 'Designs and frames')];

  it('matches every word typed across name, description and category', () => {
    expect(filterApps(apps, 'pages', 'all').map((a) => a.id)).toEqual(['notion']);
    expect(filterApps(apps, 'design frames', 'all').map((a) => a.id)).toEqual(['figma']);
    expect(filterApps(apps, '', 'finance').map((a) => a.id)).toEqual(['stripe']);
    expect(filterApps(apps, 'notion', 'finance')).toEqual([]);
  });
});

describe('orderApps', () => {
  it('lists connected apps first, then well-known ones, then the rest; what can be connected before what cannot', () => {
    const apps: CatalogApp[] = [
      { ...app('oc:z', 'Z', 'other'), origin: 'gateway', status: 'unregistered' },
      { ...app('oc:y', 'Y', 'other'), origin: 'gateway', status: 'ready' },
      { ...app('github', 'GitHub', 'code'), status: 'unregistered' },
      { ...app('notion', 'Notion', 'productivity'), status: 'ready' },
      { ...app('linear', 'Linear', 'productivity'), status: 'unreachable' },
    ];
    expect(orderApps(apps, (a) => a.id === 'linear', () => true).map((x) => `${x.group}:${x.app.id}`))
      .toEqual(['connected:linear', 'popular:notion', 'popular:github', 'more:oc:y', 'more:oc:z']);
  });
});

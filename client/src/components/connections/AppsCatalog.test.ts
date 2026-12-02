import { describe, expect, it } from 'vitest';
import { filterApps, type CatalogApp } from './AppsCatalog';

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

import { expect, test } from '@playwright/test';
import { mockApi, mockSession, type Answers } from './mock-api';

test.use({ storageState: async ({ baseURL }, provide) => provide(mockSession(baseURL!)) });

const asset = (type: string, id: string, name: string, more: Record<string, unknown> = {}) => ({
  type, id, name, description: null, owner: 'Dara', updated_at: '2026-01-05T08:00:00Z', href: '/data',
  certified: false, context: null, tags: [], matches: [], meta: {}, ...more,
});

const ASSETS = [
  asset('table', 'ds-e2e:orders', 'orders', {
    description: 'One row per order.', context: 'Shop database',
    meta: { data_source_id: 'ds-e2e', table: 'orders', columns: 2, documented: 1 },
  }),
  asset('metric', 'm-revenue', 'Revenue', { description: 'Money taken, after refunds.', certified: true }),
];

const ANSWERS: Answers = {
  'GET /catalog/assets': ({ url }: { url: URL }) => {
    const q = url.searchParams.get('q')?.toLowerCase() ?? '';
    const items = ASSETS.filter((a) => a.name.toLowerCase().includes(q));
    return {
      items, total: items.length, found: items.length, next_offset: null, counts: { table: 1, metric: 1 },
      facets: { connections: [['Shop database', 1]], owners: [['Dara', 2]], domains: [] },
    };
  },
  'GET /data/sources/ds-e2e/schema': {
    schema: {
      tables: [{ name: 'orders', columns: [{ name: 'id', type: 'INTEGER' }, { name: 'amount', type: 'NUMERIC' }] }],
      business_metadata: { column_descriptions: { 'orders.amount': 'Price paid, in dollars.' } },
    },
  },
  'GET /catalog/assets/data_source/ds-e2e/lineage': {
    upstream: [], upstream_hidden: 0,
    downstream: [{ kind: 'dashboard', id: 'd1', name: 'Sales overview', relation: 'uses', href: '/dashboards' }], downstream_hidden: 0,
  },
};

test.describe('Catalog', () => {
  test('lists assets and shows the picked one: meaning, columns and lineage', async ({ page }) => {
    await mockApi(page, ANSWERS);
    await page.goto('/catalog', { waitUntil: 'domcontentloaded' });

    await expect(page.getByRole('heading', { level: 1, name: 'Catalog' })).toBeVisible();
    await expect(page.getByText('2 results')).toBeVisible();

    await page.getByRole('listitem').filter({ hasText: 'One row per order.' }).click();
    const preview = page.locator('[data-catalog-preview]');
    await expect(preview.getByText('One row per order.')).toBeVisible();
    await expect(preview.getByRole('button', { name: 'Open table' })).toBeVisible();

    await preview.getByRole('tab', { name: 'Columns' }).click();
    await expect(preview.getByText('amount', { exact: true })).toBeVisible();
    await expect(preview.getByText('Price paid, in dollars.')).toBeVisible();

    await preview.getByRole('tab', { name: 'Lineage' }).click();
    await expect(preview.getByRole('link', { name: 'Sales overview' })).toBeVisible();
  });

  test('searches, and says so when nothing matches', async ({ page }) => {
    await mockApi(page, ANSWERS);
    await page.goto('/catalog', { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('2 results')).toBeVisible();

    const search = page.getByPlaceholder('Search tables, columns, metrics, dashboards, models…');
    await search.fill('revenue');
    await expect(page.getByText('1 result', { exact: true })).toBeVisible();
    await expect(page.locator('[data-catalog-preview]').getByText('Official metric')).toBeVisible();

    await search.fill('weather');
    await expect(page.getByText('Nothing matches “weather”.')).toBeVisible();
  });
});

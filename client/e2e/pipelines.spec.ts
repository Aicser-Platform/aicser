import { expect, test } from '@playwright/test';
import { mockApi, mockSession, type Answers, type Calls } from './mock-api';

test.use({ storageState: async ({ baseURL }, provide) => provide(mockSession(baseURL!)) });

const SOURCE = { id: 'ds-e2e', name: 'Shop database', type: 'database', db_type: 'postgresql', project_id: 'prj-e2e' };

const STREAMS = [
  {
    name: 'deals', namespace: 'public', supported_sync_modes: ['full_refresh', 'incremental'], default_cursor_field: 'created_at', primary_key: ['id'],
    columns: [
      { name: 'id', type: 'VARCHAR', is_primary_key: true, is_cursor: false },
      { name: 'amount', type: 'NUMERIC', is_primary_key: false, is_cursor: false },
      { name: 'created_at', type: 'TIMESTAMP', is_primary_key: false, is_cursor: true },
    ],
  },
  {
    name: 'departments', namespace: 'public', supported_sync_modes: ['full_refresh'], primary_key: ['id'],
    columns: [
      { name: 'id', type: 'INTEGER', is_primary_key: true, is_cursor: false },
      { name: 'name', type: 'VARCHAR', is_primary_key: false, is_cursor: false },
    ],
  },
];

const SELECTED = {
  deals: { stream_name: 'deals', sync_mode: 'incremental', cursor_field: 'created_at', primary_key: 'id' },
};

const PIPELINE = {
  id: 'pipe-e2e', name: 'Deals to Gold', slug: 'deals-to-gold', source_asset_type: 'data_source', source_asset_id: SOURCE.id,
  target_layer: 'gold', ingest_mode: 'incremental', schedule_cron: '0 * * * *', enabled: true, lifecycle_status: 'healthy', recipe_revision: 3,
  wizard_state: {
    v: 1, sourceMode: 'existing', selectedDataSourceId: SOURCE.id, selectedType: 'postgresql',
    destinationConfig: { destination_type: 's3_iceberg', destination_mode: 'existing', destination_asset_id: null, s3_target: 'platform', bronze_landing: 'platform' },
    catalog: STREAMS, selectedStreams: SELECTED, pipelineName: 'Deals to Gold', scheduleCron: '0 * * * *',
    transformationConfig: {
      enable_pii_masking: true, quarantine_bad_rows: true, cast_timestamps: true, cast_numerics: true,
      materialization: 'incremental', test_unique: true, test_not_null: true, custom_sqls: {}, workbook_steps: {},
    },
    semanticConfig: { time_grain: 'day', metrics: [], metricsByTable: {}, relationshipsByTable: {} },
  },
};

const ANSWERS: Answers = {
  'GET /data/sources': { data_sources: [SOURCE, { ...SOURCE, id: 'ds-other', name: 'Old database' }] },
  'GET /data/sources/ds-e2e': { data_source: SOURCE },
  'GET /catalog/lake-objects': [],
  'GET /pipelines': [],
  'GET /connectors/spec': { connectors: [] },
  'POST /connectors/discover': { streams: STREAMS, total_streams: STREAMS.length },
  'GET /pipelines/storage': {
    platform: { source: 'platform', destination_id: null, name: null, provider: 's3', bucket: 'lake', prefix: '', region: 'us-east-1', endpoint: '', path_template: '' },
    destinations: [],
  },
  'POST /pipelines/storage/check': { ok: true, code: null, message: 'ok' },
  'POST /sync/trigger': { job_id: 'job-e2e', pipeline_id: 'pipe-e2e', status: 'queued', message: 'ok', source_asset_id: SOURCE.id },
  'GET /pipelines/pipe-e2e': PIPELINE,
  'GET /pipelines/pipe-e2e/overview': {
    source: { db_type: 'postgresql', type: 'database' },
    tables: [{ name: 'deals', bronze: { lake_object_id: 'lake-deals', row_count: 1200 } }],
  },
};

const sent = (calls: Calls, key: string) => calls.filter((c) => c.key === key).map((c) => c.body as { streams: { stream_name: string }[] });

test.describe('Data pipelines', () => {
  test('an empty list offers a new pipeline', async ({ page }) => {
    await mockApi(page, ANSWERS);
    await page.goto('/pipelines', { waitUntil: 'domcontentloaded' });

    await expect(page.getByRole('heading', { level: 1, name: 'Pipelines' })).toBeVisible();
    await expect(page.getByText('No pipelines yet')).toBeVisible();
    await page.getByRole('button', { name: 'New pipeline' }).first().click();
    await page.waitForURL(/\/pipelines\/new/);
    await expect(page.getByRole('heading', { level: 1, name: 'New data pipeline' })).toBeVisible();
  });

  test('lists pipelines with their schedule in words', async ({ page }) => {
    await mockApi(page, { ...ANSWERS, 'GET /pipelines': [PIPELINE] });
    await page.goto('/pipelines', { waitUntil: 'domcontentloaded' });

    const row = page.getByRole('row').filter({ hasText: 'Deals to Gold' });
    await expect(row.getByRole('link', { name: 'Deals to Gold' })).toHaveAttribute('href', '/pipelines/pipe-e2e');
    await expect(row.getByTitle('0 * * * *')).toHaveText(/hour/i);
  });

  test('creates a pipeline: source and tables, destination, schedule', async ({ page }) => {
    const calls = await mockApi(page, ANSWERS);
    await page.goto('/pipelines/new', { waitUntil: 'domcontentloaded' });

    // 1. Source: picking a connection lists its tables, all picked; leave one out.
    await expect(page.getByRole('heading', { name: 'Choose source' })).toBeVisible();
    await page.getByRole('combobox', { name: 'Data source' }).click();
    await page.getByRole('option', { name: /Shop database/ }).click();
    await expect(page.getByRole('heading', { name: 'Tables to copy' })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'deals', exact: true })).toBeChecked();
    await page.getByRole('checkbox', { name: 'departments', exact: true }).click();
    await page.getByRole('button', { name: 'Continue to destination' }).click();

    // 2. Destination: the workspace lakehouse, with nothing to set up.
    await expect(page.getByText('In your workspace lakehouse. Nothing to set up.')).toBeVisible();
    await page.getByRole('button', { name: 'Continue to schedule' }).click();

    // 3. Schedule & create: named after the source; nothing has run yet.
    const name = page.getByLabel('Pipeline name');
    await expect(name).toHaveValue('Shop database');
    await name.fill('Deals to Gold');
    await page.getByLabel('When to refresh').selectOption({ label: 'Hourly' });
    await expect(page.getByText('Reads 1 table from Shop database')).toBeVisible();
    expect(sent(calls, 'POST /sync/trigger')).toHaveLength(0);

    await page.getByRole('button', { name: 'Create and start syncing' }).click();
    await page.waitForURL(/\/pipelines\/pipe-e2e/);
    const [created] = sent(calls, 'POST /sync/trigger');
    expect(created).toMatchObject({ pipeline_name: 'Deals to Gold', source_asset_id: 'ds-e2e', schedule_cron: '0 * * * *', mode: 'full', pipeline_id: null });
    expect(created.streams.map((s) => s.stream_name)).toEqual(['deals']);
  });

  test('storage the lake cannot write to stops the wizard before anything is created', async ({ page }) => {
    const calls = await mockApi(page, { ...ANSWERS, 'POST /pipelines/storage/check': { ok: false, code: 'denied', message: 'This key can only read.' } });
    await page.goto('/pipelines/new?source=ds-e2e', { waitUntil: 'domcontentloaded' });

    await page.getByRole('button', { name: 'Continue to destination' }).click();
    await expect(page.getByText('In your workspace lakehouse. Nothing to set up.')).toBeVisible(); // storage loaded
    await page.getByRole('button', { name: 'Continue to schedule' }).click();
    await expect(page.getByRole('dialog').getByText('This key can only read.')).toBeVisible();
    expect(sent(calls, 'POST /sync/trigger')).toHaveLength(0);
  });

  test('edits a pipeline: says what changes, then redeploys from the data already landed', async ({ page }) => {
    const calls = await mockApi(page, ANSWERS);
    await page.goto('/pipelines/new?edit=pipe-e2e&step=sync', { waitUntil: 'domcontentloaded' });

    await expect(page.getByRole('heading', { level: 1, name: 'Editing Deals to Gold' })).toBeVisible();
    await expect(page.getByText('1,200 rows landed.')).toBeVisible();
    await page.getByLabel('When to refresh').selectOption({ label: 'Daily at midnight' });
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByRole('button', { name: 'Review', exact: true }).click();

    await page.getByRole('button', { name: 'Save & redeploy' }).click();
    const confirm = page.getByRole('dialog');
    await expect(confirm.getByRole('heading', { name: 'Redeploy Deals to Gold?' })).toBeVisible();
    await expect(confirm.getByRole('listitem')).toHaveCount(1);
    expect(sent(calls, 'POST /sync/trigger')).toHaveLength(0);

    await confirm.getByRole('button', { name: 'Save & redeploy' }).click();
    await expect.poll(() => sent(calls, 'POST /sync/trigger').length).toBe(1);
    expect(sent(calls, 'POST /sync/trigger')[0]).toMatchObject({
      pipeline_id: 'pipe-e2e', mode: 'from_bronze', schedule_cron: '0 0 * * *', expected_revision: 3,
    });
  });
});

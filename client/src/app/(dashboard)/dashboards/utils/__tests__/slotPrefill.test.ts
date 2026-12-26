import { describe, expect, it } from 'vitest';
import { applyPresetWithScaffolds } from '../layoutScaffolds';
import { prefillSlots } from '../slotPrefill';
import { LAYOUT_PRESETS } from '../../components/LayoutPresetsMenu';

const schema = {
  tables: [
    { name: 'customers', rowCount: 200, columns: [{ name: 'customer_id', type: 'BIGINT', nullable: false }, { name: 'name', type: 'VARCHAR', nullable: true }] },
    {
      name: 'orders',
      schema: 'ecommerce',
      rowCount: 1200,
      columns: [
        { name: 'order_id', type: 'BIGINT', nullable: false },
        { name: 'order_date', type: 'TIMESTAMP', nullable: true },
        { name: 'order_total', type: 'DOUBLE', nullable: true },
        { name: 'order_status', type: 'VARCHAR', nullable: true },
      ],
    },
  ],
};

describe('a layout preset on an empty dashboard', () => {
  const preset = LAYOUT_PRESETS.find((p) => p.id === 'kpi-row')!;
  const { newWidgets } = applyPresetWithScaffolds(preset, [], []);

  it('starts with numbers from the selected source', () => {
    const filled = prefillSlots(newWidgets, { id: 'ds1', schema });
    expect(filled.map((w) => w.chartType)).toEqual(['stat', 'stat', 'text', 'text', 'line']);
    expect(filled[0]).toMatchObject({ title: 'Orders', dataSourceId: 'ds1', chartQuery: { yMetric: 'count', tableName: 'ecommerce.orders' } });
    expect(filled[1].chartQuery?.yMetrics).toEqual([{ field: 'order_total', aggregation: 'sum' }]);
    expect(filled[4].chartQuery).toMatchObject({ x: 'order_date', xGrain: 'month' });
  });

  it('keeps the placeholders when no source is selected', () => {
    expect(prefillSlots(newWidgets, null)).toBe(newWidgets);
  });
});

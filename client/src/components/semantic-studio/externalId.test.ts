import { describe, expect, it } from 'vitest';
import { externalId, parseExternalId } from './RelationshipDiagram';

describe('tables from other connections', () => {
  it('round-trips a node id, table names with colons included', () => {
    const id = externalId('ds-2', 'public:orders');
    expect(parseExternalId(id)).toEqual({ dataSourceId: 'ds-2', table: 'public:orders' });
    expect(parseExternalId('orders')).toBeNull();
  });
});

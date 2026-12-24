import { describe, expect, it } from 'vitest';
import { itemFromLink } from '../AccessReviewTab';

const ID = '3c14b8ae-59a5-4e0e-8344-088f5824a147';

describe('reading a pasted link for "why can they open it"', () => {
  it('knows dashboards, charts, data sources and apps', () => {
    expect(itemFromLink(`https://app.aicser.com/dashboards/${ID}`)).toEqual({ kind: 'dashboard', id: ID });
    expect(itemFromLink(`/dashboards?id=${ID}&chart=00000000-0000-0000-0000-000000000000&mode=edit`)).toEqual({ kind: 'dashboard', id: ID });
    expect(itemFromLink(`/chart-designer?chart=${ID}`)).toEqual({ kind: 'chart', id: ID });
    expect(itemFromLink(`/data/sources/${ID}`)).toEqual({ kind: 'data_source', id: ID });
    expect(itemFromLink(`/apps?app=${ID}&entity=deals`)).toEqual({ kind: 'app', id: ID });
  });
  it('says nothing for anything else', () => {
    expect(itemFromLink('https://example.com')).toBeNull();
    expect(itemFromLink(`/chat?conversation=${ID}`)).toBeNull();
  });
});

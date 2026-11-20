import { describe, expect, it } from 'vitest';
import { withChartPictures } from './liveChartExport';

describe('live charts in exported files', () => {
  it('become their caption when no picture of them can be taken, everywhere in the document', async () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Intro' }] },
        { type: 'liveChart', attrs: { chartId: 'c1', caption: 'Revenue by month' } },
        { type: 'blockquote', content: [{ type: 'liveChart', attrs: { chartId: 'c2', caption: null } }] },
      ],
    };
    const out = await withChartPictures(doc, document.createElement('div'));
    expect(out.content?.[0]).toEqual(doc.content[0]);
    expect(out.content?.[1]).toMatchObject({ type: 'paragraph', content: [{ text: 'Revenue by month' }] });
    expect(out.content?.[2]?.content?.[0]).toMatchObject({ type: 'paragraph', content: [{ text: 'Chart' }] });
    expect(JSON.stringify(out)).not.toContain('liveChart');
  });
});

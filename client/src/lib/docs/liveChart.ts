import { mergeAttributes, Node } from '@tiptap/core';

/**
 * A live Aicser chart in a document: the saved chart drawn with today's data whenever the document is
 * opened (the chart's own access rules apply to whoever opens it). The agent writes one as the Markdown
 * line `[[chart:<id>|caption]]` (server: office_files/markdown_doc.py). The editor gives it a view
 * (components/docs/LiveChartView.tsx); everywhere else it is this schema alone.
 */
export const LiveChart = Node.create({
  name: 'liveChart',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      chartId: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-chart-id'),
        renderHTML: (attrs) => (attrs.chartId ? { 'data-chart-id': attrs.chartId } : {}),
      },
      caption: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-caption'),
        renderHTML: (attrs) => (attrs.caption ? { 'data-caption': attrs.caption } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-live-chart]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-live-chart': '', class: 'doc-live-chart' }), node.attrs.caption || 'Chart'];
  },
});

/** The chart id of a liveChart node, if it is one. */
export const liveChartId = (node: { type?: string; attrs?: Record<string, unknown> }): string | null =>
  node.type === 'liveChart' && typeof node.attrs?.chartId === 'string' ? node.attrs.chartId : null;

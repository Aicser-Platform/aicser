import { describe, expect, it } from 'vitest';
import { boardText, boardToSvg, parseBoard, parseMermaidFlowchart, recognizeStrokeShape } from '../model';

describe('parseMermaidFlowchart', () => {
  it('reads chained arrows, shapes and edge labels', () => {
    const { nodes, edges } = parseMermaidFlowchart(
      'flowchart TD\n  A[Idea] --> B{Worth it?}\n  B -->|yes| C(Plan)\n  B -.->|no| D((Park)) %% later',
      { prefix: 'x' },
    );
    expect(nodes.map((n) => [n.id, n.data.text, n.data.shape])).toEqual([
      ['x-A', 'Idea', 'rect'],
      ['x-B', 'Worth it?', 'diamond'],
      ['x-C', 'Plan', 'rounded'],
      ['x-D', 'Park', 'circle'],
    ]);
    expect(edges).toEqual([
      { id: 'x-e0', source: 'x-A', target: 'x-B' },
      { id: 'x-e1', source: 'x-B', target: 'x-C', label: 'yes' },
      { id: 'x-e2', source: 'x-B', target: 'x-D', label: 'no', dashed: true },
    ]);
  });

  it('lays out top-down by layer and left-right for LR', () => {
    const td = parseMermaidFlowchart('graph TD\nA --> B --> C', { prefix: 't' });
    expect(td.nodes.map((n) => n.position.y)).toEqual([0, 140, 280]);
    const lr = parseMermaidFlowchart('graph LR\nA --> B', { prefix: 'l' });
    expect(lr.nodes.map((n) => n.position.x)).toEqual([0, 240]);
  });

  it('survives cycles and ignores styling lines', () => {
    const { nodes, edges } = parseMermaidFlowchart('graph TD\nA --> B\nB --> A\nstyle A fill:#f9f\nclassDef x fill:#fff', { prefix: 'c' });
    expect(nodes).toHaveLength(2);
    expect(edges).toHaveLength(2);
  });

  it('returns nothing for text that is not a flowchart', () => {
    expect(parseMermaidFlowchart('hello there, world!').nodes).toEqual([]);
  });
});

describe('parseBoard', () => {
  it('keeps valid items and drops malformed ones and dangling edges', () => {
    const doc = parseBoard(JSON.stringify({
      version: 1,
      nodes: [
        { id: 'a', type: 'note', position: { x: 1, y: 2 }, data: { text: 'Hi', color: 'pink' } },
        { id: 'b', type: 'script', position: { x: 0, y: 0 }, data: { text: '<x>' } },
        { id: 'a', type: 'text', position: { x: 0, y: 0 }, data: { text: 'dup' } },
        { id: 'c', type: 'kpi', position: {}, data: { text: '12%', label: 'NPL', color: 'neon' } },
      ],
      edges: [{ id: 'e1', source: 'a', target: 'c' }, { id: 'e2', source: 'a', target: 'zzz' }],
    }));
    expect(doc?.nodes.map((n) => n.id)).toEqual(['a', 'c']);
    expect(doc?.nodes[1].data).toEqual({ text: '12%', label: 'NPL' });
    expect(doc?.edges).toEqual([{ id: 'e1', source: 'a', target: 'c' }]);
  });

  it('rejects other formats', () => {
    expect(parseBoard('not json')).toBeNull();
    expect(parseBoard({ version: 2, nodes: [], edges: [] })).toBeNull();
  });
});

describe('boardText', () => {
  it('lists words top-left first, KPI cards with their label', () => {
    const doc = parseBoard({
      version: 1,
      nodes: [
        { id: 'b', type: 'note', position: { x: 0, y: 100 }, data: { text: 'Second' } },
        { id: 'a', type: 'kpi', position: { x: 0, y: 0 }, data: { text: '5.8%', label: 'NPL ratio' } },
      ],
      edges: [],
    })!;
    expect(boardText(doc)).toBe('- NPL ratio: 5.8%\n- Second');
  });
});

describe('recognizeStrokeShape & boardToSvg', () => {
  it('recognizes a closed hand-drawn circle as AutoDraw circle', () => {
    const pts: Array<[number, number]> = Array.from({ length: 37 }, (_, i) => {
      const a = (i / 36) * Math.PI * 2;
      return [100 + Math.cos(a) * 50, 100 + Math.sin(a) * 50];
    });
    expect(recognizeStrokeShape(pts)).toBe('circle');
  });

  it('exports nodes, connectors, and freehand paths as valid SVG', () => {
    const doc = parseBoard({
      version: 1,
      nodes: [
        { id: 'a', type: 'note', position: { x: 0, y: 0 }, style: { width: 180, height: 120 }, data: { text: 'Idea', color: 'yellow' } },
        { id: 'd', type: 'draw', position: { x: 220, y: 20 }, data: { text: '', path: 'M0,0 L40,40' } },
      ],
      edges: [{ id: 'e1', source: 'a', target: 'd' }],
    })!;
    const svg = boardToSvg(doc);
    expect(svg).toContain('<svg ');
    expect(svg).toContain('Idea');
    expect(svg).toContain('M0,0 L40,40');
    expect(svg).toContain('<line ');
  });
});

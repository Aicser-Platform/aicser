import type { Dimension, Metric, Relationship } from '@/api/semanticStudio';
import { metricStatus } from '@/api/semanticStudio';

const MAX = 3800;

/** What the open model holds, in short lines the assistant reads as background: each metric with its
 * definition and state, each dimension, each join. Cut at a line when it gets long. */
export function modelBrief(m: { metrics?: Metric[]; dimensions?: Dimension[]; relationships?: Relationship[] }): string {
  const lines: string[] = [];
  const metrics = m.metrics ?? [];
  const dimensions = m.dimensions ?? [];
  const joins = m.relationships ?? [];
  lines.push(`Metrics (${metrics.length}):`);
  for (const x of metrics) lines.push(`- ${x.name} [${metricStatus(x)}]: ${x.expression}`);
  lines.push(`Dimensions (${dimensions.length}):`);
  for (const d of dimensions) lines.push(`- ${d.name} (${d.dimension_type}): ${d.expression}`);
  lines.push(`Joins (${joins.length}):`);
  for (const j of joins) {
    lines.push(`- ${j.from_table}.${j.from_column} → ${j.to_table}.${j.to_column} (${j.join_type}, ${j.cardinality})${j.is_active ? '' : ' off'}`);
  }
  let out = '';
  for (const line of lines) {
    if (out.length + line.length + 1 > MAX) return `${out}…`;
    out += (out ? '\n' : '') + line;
  }
  return out;
}

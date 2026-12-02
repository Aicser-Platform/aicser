'use client';

import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { Combobox } from '@/components/aicser-ui/combobox';
import { Input } from '@/components/aicser-ui/input';
import { AicserUi } from '@/components/aicser-ui/scope';
import { AdvancedCollapse } from './AdvancedCollapse';
import { makeCategoryLabelFormatter } from '../utils/numberFormatter';
import type { ChartAnnotation } from '../widgets/chartNotes';

const ANNOTATABLE = new Set(['bar', 'line', 'area']);

function withCurrent(options: { value: string; label: string }[], value?: string) {
  if (!value || options.some((o) => o.value === value)) return options;
  return [{ value, label: value }, ...options];
}

/**
 * Format → Annotations: notes pinned to a bar or point, and shaded highlights between two
 * categories. Notes can also be added by clicking a bar or point on the chart.
 */
export function ChartNotesFields({
  chartType,
  chartData,
  annotations,
  onChange,
}: {
  chartType: string;
  chartData?: { x?: unknown[] };
  annotations: ChartAnnotation[];
  onChange: (next: ChartAnnotation[] | undefined) => void;
}) {
  const t = useTranslations('chart_options');
  if (!ANNOTATABLE.has(chartType)) return null;
  const raw = (chartData?.x || []).map((v) => String(v ?? ''));
  const label = makeCategoryLabelFormatter(chartData?.x as unknown[]);
  const options = raw.map((v) => ({ value: v, label: label(v) }));
  const set = (next: ChartAnnotation[]) => onChange(next.length ? next : undefined);
  const update = (i: number, patch: Partial<ChartAnnotation>) =>
    set(annotations.map((a, j) => (j === i ? ({ ...a, ...patch } as ChartAnnotation) : a)));

  return (
    <div className="pp-format-section">
      <AdvancedCollapse title={t('annotations')} active={annotations.length > 0}>
        <AicserUi>
          <div className="pp-notes">
            <p className="pp-notes-hint">{t('annotations_click_hint')}</p>
            {annotations.map((a, i) => (
              <div key={i} className="pp-note-row">
                {a.kind === 'note' ? (
                  <>
                    <Combobox
                      size="sm"
                      aria-label={t('annotation_at')}
                      value={a.category}
                      options={withCurrent(options, a.category)}
                      onChange={(v) => update(i, { category: v })}
                    />
                    <Input
                      value={a.text}
                      placeholder={t('annotation_note_placeholder')}
                      onChange={(e) => update(i, { text: e.target.value })}
                    />
                  </>
                ) : (
                  <>
                    <div className="pp-note-range">
                      <Combobox size="sm" aria-label={t('axis_range_start')} value={a.from} options={withCurrent(options, a.from)} onChange={(v) => update(i, { from: v })} />
                      <Combobox size="sm" aria-label={t('axis_range_end')} value={a.to} options={withCurrent(options, a.to)} onChange={(v) => update(i, { to: v })} />
                    </div>
                    <Input
                      value={a.text ?? ''}
                      placeholder={t('annotation_highlight_placeholder')}
                      onChange={(e) => update(i, { text: e.target.value || undefined })}
                    />
                  </>
                )}
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('annotation_remove')}
                  onClick={() => set(annotations.filter((_, j) => j !== i))}
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
            {raw.length ? (
              <div className="pp-notes-actions">
                <Button
                  variant="link"
                  size="sm"
                  onClick={() => set([...annotations, { kind: 'note', category: raw[0], text: '' }])}
                >
                  <Plus />
                  {t('annotation_add_note')}
                </Button>
                <Button
                  variant="link"
                  size="sm"
                  onClick={() =>
                    set([...annotations, { kind: 'highlight', from: raw[0], to: raw[Math.min(1, raw.length - 1)] }])
                  }
                >
                  <Plus />
                  {t('annotation_add_highlight')}
                </Button>
              </div>
            ) : null}
          </div>
        </AicserUi>
      </AdvancedCollapse>
    </div>
  );
}

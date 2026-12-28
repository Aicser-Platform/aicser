// Suggestions for a connection's model in one review: metrics, dimensions and relationships its schema points to
// (server draft, saved nowhere), plus metrics from AI or an industry pack on request. Only what is picked is saved.
import { useQuery } from '@tanstack/react-query';
import { Loader2, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  applyIndustryPack,
  createDimension,
  createMetric,
  createRelationship,
  draftModel,
  listIndustryPacks,
  suggestMetrics,
  suggestRelationships,
  type MetricSuggestion,
  type ModelDraft,
  type RelationshipSuggestion,
} from '@/api/semanticStudio';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/aicser-ui/dialog';
import { Label } from '@/components/aicser-ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import type { SemanticModel } from '@/hooks/useSemanticStudioModel';
import { UiText, useUiText } from '@/lib/i18n/uiText';
import { columnRef, errorText } from '@/lib/semantic/refs';
import { freshDefinitions, freshJoins, joinKey, packSuggestions } from './suggestions';

export type SuggestFocus = 'metrics' | 'dimensions' | 'joins';

const NUMBER = /int|float|double|decimal|numeric|real|number/i;
const AI = 'ai';

type DimensionSuggestion = ModelDraft['dimensions'][number];

interface Row {
  key: string;
  title: string;
  detail?: string;
  code: string;
}

export function SuggestModelDialog({
  model,
  projectId,
  focus,
  peers = [],
  onClose,
}: {
  model: SemanticModel;
  projectId: string | null;
  focus: SuggestFocus;
  /** Other connections attached to the diagram: joins across them are suggested too. */
  peers?: string[];
  onClose: () => void;
}) {
  const { dataSourceId } = model;
  const uiText = useUiText();
  const draft = useQuery({
    queryKey: ['semantic-suggest', dataSourceId, 'draft'],
    queryFn: () => draftModel(dataSourceId, projectId),
    retry: false,
    gcTime: 0,
  });
  const joins = useQuery({
    queryKey: ['semantic-suggest', dataSourceId, 'joins', peers.join()],
    queryFn: () => suggestRelationships(dataSourceId, peers),
    retry: false,
    gcTime: 0,
  });
  const packs = useQuery({
    queryKey: ['industry-packs'],
    queryFn: listIndustryPacks,
    retry: false,
    staleTime: 600_000,
  });
  const [more, setMore] = useState<MetricSuggestion[]>([]);
  const [packId, setPackId] = useState<string | null>(null);
  const [from, setFrom] = useState(AI);
  const best = [...model.tables].sort(
    (a, b) => b.columns.filter((c) => NUMBER.test(c.type)).length - a.columns.filter((c) => NUMBER.test(c.type)).length
  )[0]?.name;
  const [tableName, setTableName] = useState<string | undefined>(best);
  const table = model.tables.find((t) => t.name === (tableName ?? best));
  const [finding, setFinding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [unpicked, setUnpicked] = useState<Set<string>>(() => new Set());

  // A server from before review saves what it finds: say so once and show the model as it now is.
  const savedAlready = (draft.data?.saved ?? 0) + (joins.data?.saved ?? 0);
  const { refresh } = model;
  useEffect(() => {
    if (savedAlready > 0) {
      toast.success(`${uiText('Added from your data')}: ${savedAlready}`);
      void refresh();
    }
  }, [savedAlready, refresh, uiText]);

  const metrics = useMemo(
    () =>
      freshDefinitions(
        [...(draft.data?.metrics ?? []), ...more],
        (model.metrics.data ?? []).map((m) => ({ name: m.name, expression: m.expression }))
      ),
    [draft.data, more, model.metrics.data]
  );
  const dimensions = useMemo(
    () =>
      freshDefinitions<DimensionSuggestion>(
        draft.data?.dimensions ?? [],
        (model.dimensions.data ?? []).map((d) => ({ name: d.name, expression: d.expression }))
      ),
    [draft.data, model.dimensions.data]
  );
  const relationships = useMemo(
    () => freshJoins<RelationshipSuggestion>(joins.data?.suggestions ?? [], model.relationships.data ?? []),
    [joins.data, model.relationships.data]
  );

  const groups: Record<SuggestFocus, { title: string; rows: Row[]; query: typeof draft | typeof joins }> = {
    metrics: {
      title: uiText('Metrics'),
      query: draft,
      rows: metrics.map((m) => ({ key: `m:${m.name}`, title: m.title, detail: m.description, code: m.expression })),
    },
    dimensions: {
      title: uiText('Dimensions'),
      query: draft,
      rows: dimensions.map((d) => ({
        key: `d:${d.name}`,
        title: d.title,
        detail: d.dimension_type === 'time' ? uiText('Dates, shown by month') : d.description,
        code: d.expression,
      })),
    },
    joins: {
      title: uiText('Relationships'),
      query: joins,
      rows: relationships.map((j) => ({
        key: `j:${joinKey(j)}`,
        title: `${j.from_table} → ${j.to_table}`,
        detail: j.to_data_source_id ? uiText('Joins another connection') : undefined,
        code: `${j.from_table}.${j.from_column} = ${j.to_table}.${j.to_column}`,
      })),
    },
  };
  const order: SuggestFocus[] = [focus, ...(['metrics', 'dimensions', 'joins'] as const).filter((g) => g !== focus)];
  const allRows = order.flatMap((g) => groups[g].rows);
  const picked = allRows.filter((r) => !unpicked.has(r.key));
  const loading = draft.isPending || joins.isPending;

  const toggle = (keys: string[], on: boolean) =>
    setUnpicked((prev) => {
      const next = new Set(prev);
      for (const k of keys) {
        if (on) next.delete(k);
        else next.add(k);
      }
      return next;
    });

  const findMore = async () => {
    if (!table) return;
    const taken = [...(model.metrics.data ?? []).map((m) => m.name), ...metrics.map((m) => m.name)];
    if (from !== AI) {
      const list = packSuggestions(packs.data?.find((p) => p.id === from)?.measures ?? [], table, taken);
      setPackId(from);
      setMore((prev) => [...prev, ...list]);
      if (!list.length) toast.info(uiText('Nothing new from this pack for this table'));
      return;
    }
    setFinding(true);
    await suggestMetrics({
      dataSourceId,
      table: table.name,
      columns: table.columns,
      existing: taken,
      ref: (c) => columnRef(table.name, c),
    }).then(
      (list) => {
        setMore((prev) => [...prev, ...list]);
        if (!list.length) toast.info(uiText('Nothing new to suggest for this table.'));
      },
      (err: unknown) => toast.error(errorText(err))
    );
    setFinding(false);
  };

  const save = async () => {
    const keep = new Set(picked.map((r) => r.key));
    const m = metrics.filter((x) => keep.has(`m:${x.name}`));
    const d = dimensions.filter((x) => keep.has(`d:${x.name}`));
    const j = relationships.filter((x) => keep.has(`j:${joinKey(x)}`));
    setSaving(true);
    const done = { m: 0, d: 0, j: 0 };
    try {
      if (packId && m.length) await applyIndustryPack(packId, dataSourceId, projectId);
      for (const x of m) {
        await createMetric({
          name: x.name,
          expression: x.expression,
          description: x.description ?? x.title,
          data_source_id: dataSourceId,
          project_id: projectId,
        });
        done.m += 1;
      }
      for (const x of d) {
        await createDimension({
          name: x.name,
          expression: x.expression,
          description: x.description,
          dimension_type: x.dimension_type,
          default_grain: x.default_grain,
          data_source_id: dataSourceId,
          project_id: projectId,
        });
        done.d += 1;
      }
      for (const x of j) {
        await createRelationship(dataSourceId, x);
        done.j += 1;
      }
    } catch (err) {
      toast.error(errorText(err));
    }
    await model.refresh();
    setSaving(false);
    const added = done.m + done.d + done.j;
    if (!added) return;
    toast.success(`${uiText('Suggestions added')}: ${added}`);
    if (added === m.length + d.length + j.length) onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            <UiText s="Suggestions from your data" />
          </DialogTitle>
          <DialogDescription>
            <UiText s="Found in the tables and their columns, leaving out what the model already has. Untick what you don't want; metrics are added as drafts to check and make official." />
          </DialogDescription>
        </DialogHeader>
        {loading ? (
          <p className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2 className="animate-spin" /> <UiText s="Reading the tables" />
          </p>
        ) : (
          <div className="flex max-h-[60vh] flex-col gap-4 overflow-y-auto pr-1">
            {order.map((g) => {
              const group = groups[g];
              const keys = group.rows.map((r) => r.key);
              const on = keys.filter((k) => !unpicked.has(k)).length;
              return (
                <section key={g} aria-label={group.title} className="flex flex-col gap-1">
                  <header className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold">
                      {group.title} <span className="font-normal text-muted-foreground">({group.rows.length})</span>
                    </h3>
                    {group.rows.length > 1 && (
                      <Button size="sm" variant="ghost" onClick={() => toggle(keys, on < keys.length)}>
                        {uiText(on < keys.length ? 'Pick all' : 'Pick none')}
                      </Button>
                    )}
                  </header>
                  {group.query.isError ? (
                    <p className="text-sm text-muted-foreground">{errorText(group.query.error)}</p>
                  ) : group.rows.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      <UiText s="Nothing new to add." />
                    </p>
                  ) : (
                    <ul aria-label={`${uiText('Suggested')}: ${group.title}`} className="flex flex-col gap-0.5">
                      {group.rows.map((r) => (
                        <li key={r.key} className="flex items-start gap-2 rounded-md px-2 py-1.5 hover:bg-muted/50">
                          <Checkbox
                            id={`suggest-${r.key}`}
                            className="mt-0.5"
                            checked={!unpicked.has(r.key)}
                            onCheckedChange={(v) => toggle([r.key], v === true)}
                          />
                          <Label htmlFor={`suggest-${r.key}`} className="block min-w-0 cursor-pointer font-normal">
                            <span className="block text-sm font-medium">{r.title}</span>
                            {r.detail && <span className="block text-xs text-muted-foreground">{r.detail}</span>}
                            <code className="block truncate font-mono text-xs text-muted-foreground">{r.code}</code>
                          </Label>
                        </li>
                      ))}
                    </ul>
                  )}
                  {g === 'metrics' && table && (
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      {(packs.data?.length ?? 0) > 0 && (
                        <NativeSelect
                          aria-label={uiText('Suggest metrics from')}
                          size="sm"
                          value={from}
                          onChange={(e) => setFrom(e.target.value)}
                        >
                          <NativeSelectOption value={AI}>{uiText('AI on your data')}</NativeSelectOption>
                          {(packs.data ?? []).map((p) => (
                            <NativeSelectOption key={p.id} value={p.id}>
                              {p.name}
                            </NativeSelectOption>
                          ))}
                        </NativeSelect>
                      )}
                      {model.tables.length > 1 && (
                        <NativeSelect
                          aria-label={uiText('Table')}
                          size="sm"
                          value={table.name}
                          onChange={(e) => setTableName(e.target.value)}
                        >
                          {model.tables.map((t) => (
                            <NativeSelectOption key={t.name} value={t.name}>
                              {t.name}
                            </NativeSelectOption>
                          ))}
                        </NativeSelect>
                      )}
                      <Button size="sm" variant="outline" disabled={finding} onClick={() => void findMore()}>
                        {finding ? <Loader2 className="animate-spin" /> : <Sparkles />} <UiText s="More metrics" />
                      </Button>
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            <UiText s="Cancel" />
          </Button>
          <Button disabled={saving || loading || !picked.length} onClick={() => void save()}>
            {saving && <Loader2 className="animate-spin" />}
            <UiText s="Add" /> {picked.length ? `(${picked.length})` : ''}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

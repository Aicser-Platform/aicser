// Metrics worth adding, from AI (per table) or from an industry pack; the chosen ones are saved as drafts.
import { useQuery } from '@tanstack/react-query';
import { Loader2, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import {
  applyIndustryPack,
  createMetric,
  listIndustryPacks,
  suggestMetrics,
  type MetricSuggestion,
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
import { Field, FieldLabel } from '@/components/aicser-ui/field';
import { Label } from '@/components/aicser-ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import type { SemanticModel } from '@/hooks/useSemanticStudioModel';
import { UiText, useUiText } from '@/lib/i18n/uiText';
import { columnRef, errorText } from '@/lib/semantic/refs';

const NUMBER = /int|float|double|decimal|numeric|real|number/i;
const AI = 'ai';

/** Pack measures are column names: the ones this table has become SUM drafts. */
export function packSuggestions(
  measures: string[],
  table: { name: string; columns: { name: string; type: string }[] },
  taken: string[]
): MetricSuggestion[] {
  const wanted = new Set(measures.map((m) => m.toLowerCase()));
  return table.columns
    .filter((c) => wanted.has(c.name.toLowerCase()) && NUMBER.test(c.type))
    .map((c) => ({
      name: `total_${c.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '')}`,
      title: `Total ${c.name.replace(/_/g, ' ')}`,
      expression: `SUM(${columnRef(table.name, c.name)})`,
    }))
    .filter((s) => !taken.includes(s.name));
}

export function SuggestMetricsDialog({
  model,
  projectId,
  onClose,
}: {
  model: SemanticModel;
  projectId: string | null;
  onClose: () => void;
}) {
  const uiText = useUiText();
  const taken = (model.metrics.data ?? []).map((m) => m.name);
  // Start on the table with the most numbers: usually the one people measure.
  const best = [...model.tables].sort(
    (a, b) => b.columns.filter((c) => NUMBER.test(c.type)).length - a.columns.filter((c) => NUMBER.test(c.type)).length
  )[0]?.name;
  const [tableName, setTableName] = useState<string | undefined>(best);
  const [from, setFrom] = useState(AI);
  const [items, setItems] = useState<MetricSuggestion[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const packs = useQuery({
    queryKey: ['industry-packs'],
    queryFn: listIndustryPacks,
    retry: false,
    staleTime: 600_000,
  });
  const table = model.tables.find((t) => t.name === (tableName ?? best));

  const show = (list: MetricSuggestion[]) => {
    setItems(list);
    setChosen(new Set(list.map((s) => s.name)));
  };

  const find = async () => {
    if (!table) return;
    if (from !== AI) {
      show(packSuggestions(packs.data?.find((p) => p.id === from)?.measures ?? [], table, taken));
      return;
    }
    setLoading(true);
    await suggestMetrics({
      dataSourceId: model.dataSourceId,
      table: table.name,
      columns: table.columns,
      existing: taken,
      ref: (c) => columnRef(table.name, c),
    }).then(
      (list) => show(list.filter((s) => !taken.includes(s.name))),
      (err: unknown) => toast.error(errorText(err))
    );
    setLoading(false);
  };

  const add = async () => {
    const picked = (items ?? []).filter((s) => chosen.has(s.name));
    if (!picked.length) return;
    setSaving(true);
    const saveAll = async () => {
      if (from !== AI) await applyIndustryPack(from, model.dataSourceId, projectId);
      for (const s of picked) {
        await createMetric({
          name: s.name,
          expression: s.expression,
          description: s.description ?? s.title,
          data_source_id: model.dataSourceId,
          project_id: projectId,
        });
      }
    };
    const ok = await saveAll().then(
      () => true,
      (err: unknown) => {
        toast.error(errorText(err));
        return false;
      }
    );
    await model.refresh();
    setSaving(false);
    if (!ok) return;
    toast.success(picked.length === 1 ? uiText('Metric added') : `${uiText('Metrics added')}: ${picked.length}`);
    onClose();
  };

  const toggle = (name: string, on: boolean) =>
    setChosen((prev) => {
      const next = new Set(prev);
      if (on) next.add(name);
      else next.delete(name);
      return next;
    });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            <UiText s="Suggest metrics" />
          </DialogTitle>
          <DialogDescription>
            <UiText s="Pick the ones to keep. They are added as drafts for you to check and make official." />
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-3">
          {(packs.data?.length ?? 0) > 0 && (
            <Field className="min-w-48 flex-1">
              <FieldLabel htmlFor="suggest-from">
                <UiText s="From" />
              </FieldLabel>
              <NativeSelect
                id="suggest-from"
                value={from}
                onChange={(e) => {
                  setFrom(e.target.value);
                  setItems(null);
                }}
              >
                <NativeSelectOption value={AI}>{uiText('Your data (AI)')}</NativeSelectOption>
                {(packs.data ?? []).map((p) => (
                  <NativeSelectOption key={p.id} value={p.id}>
                    {p.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          )}
          {model.tables.length > 1 && (
            <Field className="min-w-48 flex-1">
              <FieldLabel htmlFor="suggest-table">
                <UiText s="Table" />
              </FieldLabel>
              <NativeSelect
                id="suggest-table"
                value={table?.name}
                onChange={(e) => {
                  setTableName(e.target.value);
                  setItems(null);
                }}
              >
                {model.tables.map((t) => (
                  <NativeSelectOption key={t.name} value={t.name}>
                    {t.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          )}
        </div>
        {items === null ? (
          <Button variant="outline" disabled={loading || !table} onClick={() => void find()}>
            {loading ? <Loader2 className="animate-spin" /> : <Sparkles />} <UiText s="Find metrics" />
          </Button>
        ) : items.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">
            <UiText s="Nothing new to suggest for this table." />
          </p>
        ) : (
          <ul aria-label={uiText('Suggested metrics')} className="flex max-h-80 flex-col gap-1 overflow-y-auto">
            {items.map((s, i) => (
              <li key={s.name} className="flex items-start gap-2 rounded-md px-2 py-1.5 hover:bg-muted/50">
                <Checkbox
                  id={`suggestion-${i}`}
                  className="mt-0.5"
                  checked={chosen.has(s.name)}
                  onCheckedChange={(v) => toggle(s.name, v === true)}
                />
                <Label htmlFor={`suggestion-${i}`} className="block min-w-0 cursor-pointer font-normal">
                  <span className="block text-sm font-medium">{s.title}</span>
                  {s.description && <span className="block text-xs text-muted-foreground">{s.description}</span>}
                  <code className="block truncate font-mono text-xs text-muted-foreground">{s.expression}</code>
                </Label>
              </li>
            ))}
          </ul>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            <UiText s="Cancel" />
          </Button>
          <Button disabled={saving || !chosen.size || !items?.length} onClick={() => void add()}>
            {saving && <Loader2 className="animate-spin" />}
            {uiText('Add as drafts')}
            {chosen.size && items?.length ? ` (${chosen.size})` : ''}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

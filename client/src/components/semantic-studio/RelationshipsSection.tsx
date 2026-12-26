import { useQueries, useQuery } from '@tanstack/react-query';
import { Cable, Check, ChevronDown, List, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  CARDINALITIES,
  JOIN_TYPES,
  autoDetectRelationships,
  checkRelationship,
  createRelationship,
  deleteRelationship,
  updateRelationship,
  type JoinCheck,
  type Relationship,
  type RelationshipInput,
} from '@/api/semanticStudio';
import { QueryState } from '@/components/aicser-ui/page';
import { Tag } from '@/components/prep/controls';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/aicser-ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { getDataSourceSchema } from '@/api/dataSources';
import { useDataSources } from '@/hooks/useDataSources';
import type { SemanticModel } from '@/hooks/useSemanticStudioModel';
import type { SchemaTable } from '@/lib/desktop/dataSources';
import { readPreference, writePreference } from '@/lib/desktop/storage';
import { CARDINALITY_WORDS, cardinalityLabel } from '@/lib/semantic/diagram';
import { errorText } from '@/lib/semantic/refs';
import { ConfirmDialog } from './ConfirmDialog';
import { type ExternalTable, RelationshipDiagram } from './RelationshipDiagram';
import { UiText } from '@/lib/i18n/uiText';
import { useTranslations } from 'next-intl';

type Link = Pick<RelationshipInput, 'from_table' | 'from_column' | 'to_table' | 'to_column' | 'to_data_source_id'>;
type Source = { id: string; name: string };

/** A connection's tables (cached with the other schema reads). */
function schemaQuery(id: string) {
  return {
    queryKey: ['semantic-studio', 'schema', id],
    queryFn: async (): Promise<SchemaTable[]> => {
      const res = await getDataSourceSchema(id);
      return (res.schema?.tables ?? []).map((t) => ({
        name: t.name || 'data',
        columns: (t.columns ?? []).map((c) => ({ name: c.name, type: String(c.type ?? 'string') })),
      }));
    },
    staleTime: 60_000,
    enabled: !!id,
  };
}
type Patch = { cardinality?: string; join_type?: string };

function Select({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-medium">{label}</span>
      <NativeSelect aria-label={label} className="w-full" value={value} onChange={(e) => onChange(e.target.value)}>
        <NativeSelectOption value=""><UiText s="Choose…" /></NativeSelectOption>
        {options.map((o) => (
          <NativeSelectOption key={o.value} value={o.value}>
            {o.label}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </label>
  );
}

/** New relationship: from the Add button (empty), or from a link drawn on the diagram (columns filled in). */
function RelationshipDialog({
  model,
  sources,
  initial,
  onClose,
}: {
  model: SemanticModel;
  /** Other connections the "to" table can come from. */
  sources: Source[];
  initial?: Link;
  onClose: () => void;
}) {
  const [v, setV] = useState<RelationshipInput>({
    from_table: initial?.from_table ?? '',
    from_column: initial?.from_column ?? '',
    to_table: initial?.to_table ?? '',
    to_column: initial?.to_column ?? '',
    to_data_source_id: initial?.to_data_source_id ?? '',
    join_type: 'LEFT',
    cardinality: 'one_to_many',
  });
  const other = useQuery(schemaQuery(v.to_data_source_id ?? ''));
  const toTables: SchemaTable[] = v.to_data_source_id ? (other.data ?? []) : model.tables;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<RelationshipInput>) => setV((cur) => ({ ...cur, ...patch }));
  /** The column on the other side that most likely matches (same name, or `id` for a `<name>_id` key). */
  const matchOf = (column: string, table: string, list: SchemaTable[]): string => {
    const cols = (list.find((t) => t.name === table)?.columns ?? []).map((c) => c.name);
    const lower = column.toLowerCase();
    return (
      cols.find((c) => c.toLowerCase() === lower) ??
      (lower.endsWith('_id') ? cols.find((c) => c.toLowerCase() === 'id') : undefined) ??
      (lower === 'id' ? cols.find((c) => c.toLowerCase() === `${table.split('.').pop()?.toLowerCase()}_id`) : undefined) ??
      ''
    );
  };
  const tables = model.tables.map((t) => ({ value: t.name, label: t.name }));
  const columnsOf = (table: string, list: SchemaTable[] = model.tables) =>
    (list.find((t) => t.name === table)?.columns ?? []).map((c) => ({ value: c.name, label: c.name }));
  const ready = v.from_table && v.from_column && v.to_table && v.to_column;
  const check = useQuery({
    queryKey: ['join-check', model.dataSourceId, v.from_table, v.from_column, v.to_table, v.to_column, v.to_data_source_id ?? ''],
    queryFn: ({ signal }) =>
      checkRelationship(
        model.dataSourceId,
        { from_table: v.from_table, from_column: v.from_column, to_table: v.to_table, to_column: v.to_column, to_data_source_id: v.to_data_source_id || null },
        signal
      ),
    enabled: Boolean(ready),
    staleTime: 60_000,
    retry: false,
  });
  const doubts = ready && check.data ? joinDoubts(check.data) : [];

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await createRelationship(model.dataSourceId, { ...v, to_data_source_id: v.to_data_source_id || null });
      toast.success('Relationship added');
      await model.refresh();
      onClose();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle><UiText s="New relationship" /></DialogTitle>
          <DialogDescription>
            {initial
              ? `${initial.from_table}.${initial.from_column} → ${initial.to_table}.${initial.to_column}: how many rows match on each side?`
              : 'How two tables connect, e.g. orders.customer_id = customers.customer_id.'}
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <Select
            label="From table"
            value={v.from_table}
            options={tables}
            onChange={(t) => set({ from_table: t, from_column: '' })}
          />
          <Select
            label="From column"
            value={v.from_column}
            options={columnsOf(v.from_table)}
            onChange={(c) => set({ from_column: c, to_column: v.to_column || (v.to_table ? matchOf(c, v.to_table, toTables) : '') })}
          />
          {sources.length ? (
            <label className="col-span-2 flex flex-col gap-1 text-sm">
              <span className="font-medium"><UiText s="To connection" /></span>
              <NativeSelect
                aria-label="To connection"
                className="w-full"
                value={v.to_data_source_id ?? ''}
                onChange={(e) => set({ to_data_source_id: e.target.value, to_table: '', to_column: '' })}
              >
                <NativeSelectOption value=""><UiText s="This connection" /></NativeSelectOption>
                {sources.map((s) => (
                  <NativeSelectOption key={s.id} value={s.id}>
                    {s.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>
          ) : null}
          <Select
            label="To table"
            value={v.to_table}
            options={toTables.map((t) => ({ value: t.name, label: t.name }))}
            onChange={(t) => set({ to_table: t, to_column: v.from_column ? matchOf(v.from_column, t, toTables) : '' })}
          />
          <Select
            label="To column"
            value={v.to_column}
            options={columnsOf(v.to_table, toTables)}
            onChange={(c) => set({ to_column: c })}
          />
          <Select
            label="Cardinality"
            value={v.cardinality}
            options={CARDINALITIES.map((c) => ({
              value: c,
              label: `${cardinalityLabel(c)} · ${CARDINALITY_WORDS[c]}`,
            }))}
            onChange={(c) => set({ cardinality: c })}
          />
          <Select
            label="Join"
            value={v.join_type}
            options={JOIN_TYPES.map((j) => ({ value: j, label: j }))}
            onChange={(j) => set({ join_type: j })}
          />
        </div>
        {ready ? <JoinCheckNote check={check.data} loading={check.isFetching} /> : null}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            <UiText s="Cancel" />
          </Button>
          <Button disabled={!ready || busy} variant={doubts.length ? 'outline' : 'default'} onClick={() => void save()}>
            {doubts.length ? <JoinCheckWord k="add_anyway" /> : <UiText s="Add relationship" />}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type JoinDoubt = 'names_differ' | 'none_match' | 'some_match' | 'repeats';

function joinDoubts(c: JoinCheck): JoinDoubt[] {
  const out: JoinDoubt[] = [];
  if (!c.names_agree) out.push('names_differ');
  if (typeof c.match_rate === 'number' && c.keys) {
    if (c.match_rate === 0) out.push('none_match');
    else if (c.match_rate < 0.9) out.push('some_match');
  }
  if (c.to_unique === false) out.push('repeats');
  return out;
}

function JoinCheckWord({ k }: { k: string }) {
  const t = useTranslations('join_check');
  return <>{t(k)}</>;
}

/** Before saving: whether the names agree, how many keys find a match and whether the target repeats. */
function JoinCheckNote({ check, loading }: { check?: JoinCheck; loading: boolean }) {
  const t = useTranslations('join_check');
  if (!check) return loading ? <p className="m-0 text-sm text-muted-foreground">{t('checking')}</p> : null;
  const doubts = joinDoubts(check);
  const vars = { from: check.from, to: check.to, pct: Math.round((check.match_rate ?? 0) * 100) };
  if (!doubts.length) {
    return typeof check.match_rate === 'number' ? (
      <p className="m-0 flex items-center gap-1.5 text-sm text-muted-foreground">
        <Check className="size-4" aria-hidden />
        {t(check.to_unique ? 'looks_right' : 'match_rate', vars)}
      </p>
    ) : null;
  }
  return (
    <Alert variant="warning" title={t('title')}>
      <ul className="m-0 flex list-disc flex-col gap-1 pl-4">
        {doubts.map((d) => (
          <li key={d}>{t(d, vars)}</li>
        ))}
      </ul>
    </Alert>
  );
}

/** The joins as a list beside the diagram (a toggle), to change or delete them without finding the line. */
function JoinList({
  relationships,
  sourceName,
  onChange,
  onDelete,
  onClose,
}: {
  relationships: Relationship[];
  sourceName: (id: string) => string;
  onChange: (r: Relationship, patch: Patch) => void;
  onDelete: (r: Relationship) => void;
  onClose: () => void;
}) {
  return (
    <aside
      aria-label="Join list"
      className="absolute inset-y-0 right-0 z-10 flex w-[min(560px,100%)] flex-col border-l bg-card shadow-lg"
    >
      <header className="flex items-center justify-between border-b px-3 py-2">
        <h4 className="text-sm font-semibold"><UiText s="Join list (" />{relationships.length})</h4>
        <Button size="icon-sm" variant="ghost" aria-label="Close join list" onClick={onClose}>
          <X />
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <table aria-label="Join list" className="w-full text-sm">
          <thead className="sticky top-0 bg-card text-left text-muted-foreground">
            <tr className="border-b">
              <th className="px-3 py-2 font-medium"><UiText s="From → To" /></th>
              <th className="px-3 py-2 font-medium"><UiText s="Cardinality" /></th>
              <th className="px-3 py-2 font-medium"><UiText s="Join" /></th>
              <th className="px-3 py-2 font-medium">
                <span className="sr-only"><UiText s="Actions" /></span>
              </th>
            </tr>
          </thead>
          <tbody>
            {relationships.map((r) => (
              <tr key={r.id} className="border-b last:border-0">
                <td className="px-3 py-1.5 font-mono text-xs">
                  <p>
                    {r.from_table}.{r.from_column}
                  </p>
                  <p className="text-muted-foreground">
                    → {r.to_table}.{r.to_column} {r.to_data_source_id && <Tag>{sourceName(r.to_data_source_id)}</Tag>}
                  </p>
                </td>
                <td className="px-3 py-1.5">
                  <NativeSelect
                    size="sm"
                    aria-label={`Cardinality of ${r.from_table} to ${r.to_table}`}
                    value={r.cardinality}
                    onChange={(e) => onChange(r, { cardinality: e.target.value })}
                  >
                    {CARDINALITIES.map((c) => (
                      <NativeSelectOption key={c} value={c}>
                        {cardinalityLabel(c)} · {CARDINALITY_WORDS[c]}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </td>
                <td className="px-3 py-1.5">
                  <NativeSelect
                    size="sm"
                    aria-label={`Join of ${r.from_table} to ${r.to_table}`}
                    value={r.join_type.toUpperCase()}
                    onChange={(e) => onChange(r, { join_type: e.target.value })}
                  >
                    {JOIN_TYPES.map((j) => (
                      <NativeSelectOption key={j} value={j}>
                        {j}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </td>
                <td className="px-3 py-1.5 text-right">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Delete ${r.from_table} to ${r.to_table}`}
                    onClick={() => onDelete(r)}
                  >
                    <Trash2 />
                  </Button>
                </td>
              </tr>
            ))}
            {!relationships.length && (
              <tr>
                <td colSpan={4} className="px-3 py-6 text-center text-muted-foreground">
                  <UiText s="No relationships yet. Drag from a column to a column of another table, or find them." />
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </aside>
  );
}

/** Other connections to join to, picked like Table joins' "Attach sources": their tables join the diagram. */
function ConnectionsMenu({
  sources,
  attached,
  onToggle,
}: {
  sources: Source[];
  attached: string[];
  onToggle: (id: string) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant="outline">
          <Cable /> <UiText s="Connections" />{attached.length ? ` (${attached.length + 1})` : ''} <ChevronDown className="opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="text-xs text-muted-foreground"><UiText s="Join this connection's tables to" /></DropdownMenuLabel>
        <DropdownMenuSeparator />
        {sources.map((s) => {
          const on = attached.includes(s.id);
          return (
            <DropdownMenuItem
              key={s.id}
              role="menuitemcheckbox"
              aria-checked={on}
              onSelect={(e) => {
                e.preventDefault(); // keep the menu open to pick several
                onToggle(s.id);
              }}
            >
              <Check className={on ? 'opacity-100' : 'opacity-0'} />
              <span className="truncate">{s.name}</span>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * How the connection's tables connect: a full-height diagram (drag tables; drag column to column to join), with the
 * join list as a panel you open beside it.
 */
export function RelationshipsSection({ model }: { model: SemanticModel }) {
  const [adding, setAdding] = useState<{ link?: Link } | null>(null);
  const [removing, setRemoving] = useState<Relationship | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const relationships = model.relationships.data ?? [];
  const { dataSourceId, refresh } = model;

  // Other connections: joinable from here, shown beside this one's tables.
  const { dataSources } = useDataSources();
  const sources: Source[] = useMemo(
    () =>
      ((dataSources ?? []) as { id?: string | number; name?: string }[])
        .filter((d) => d.id != null && String(d.id) !== dataSourceId)
        .map((d) => ({ id: String(d.id), name: d.name || String(d.id) })),
    [dataSources, dataSourceId]
  );
  const sourceName = useCallback((id: string) => sources.find((s) => s.id === id)?.name ?? 'Another connection', [sources]);
  // Connections attached to this one's diagram (remembered on this computer, like table positions).
  const attachedKey = `aicser.semantic.connections.${dataSourceId}`;
  const [attached, setAttached] = useState<string[]>(() => readPreference(attachedKey, []));
  const toggleAttached = (id: string) => {
    const next = attached.includes(id) ? attached.filter((x) => x !== id) : [...attached, id];
    setAttached(next);
    writePreference(attachedKey, next);
  };
  // Every table of an attached connection, plus any other connection's table a join already uses.
  const wanted = useMemo(() => {
    const out = new Map<string, Set<string> | 'all'>();
    for (const id of attached) out.set(id, 'all');
    for (const r of relationships) {
      if (!r.to_data_source_id) continue;
      const cur = out.get(r.to_data_source_id);
      if (cur === 'all') continue;
      out.set(r.to_data_source_id, (cur ?? new Set<string>()).add(r.to_table));
    }
    return out;
  }, [relationships, attached]);
  const schemas = useQueries({ queries: [...wanted.keys()].map((id) => schemaQuery(id)) });
  const external: ExternalTable[] = useMemo(
    () =>
      [...wanted.entries()].flatMap(([id, picked], i) => {
        const tables = schemas[i]?.data ?? [];
        const names = picked === 'all' ? tables.map((t) => t.name) : [...picked];
        return names.map((name) => ({
          dataSourceId: id,
          sourceName: sourceName(id),
          // Until its schema loads (or if the table is gone), show the joined columns.
          table: tables.find((t) => t.name === name) ?? {
            name,
            columns: relationships
              .filter((r) => r.to_data_source_id === id && r.to_table === name)
              .map((r) => ({ name: r.to_column, type: '' })),
          },
        }));
      }),
    // schemas changes identity every render; its data is what matters
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [wanted, sourceName, relationships, schemas.map((q) => q.dataUpdatedAt).join()]
  );

  const detect = async () => {
    setDetecting(true);
    try {
      const n = await autoDetectRelationships(dataSourceId);
      toast.success(n ? `Found ${n} relationship${n === 1 ? '' : 's'}` : 'No new relationships found');
      await refresh();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setDetecting(false);
    }
  };
  const onChange = useCallback(
    (r: Relationship, patch: Patch) => {
      updateRelationship(dataSourceId, r.id, patch)
        .then(() => refresh())
        .catch((err: unknown) => toast.error(errorText(err)));
    },
    [dataSourceId, refresh]
  );
  const onDelete = useCallback((r: Relationship) => setRemoving(r), []);
  const onConnect = useCallback((link: Link) => setAdding({ link }), []);

  return (
    <section
      aria-label="Relationships"
      // Fills the window under the shell header, the page padding and the studio header.
      className="flex h-[calc(100dvh-11rem)] min-h-105 flex-col gap-3 rounded-xl border bg-card p-4"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold"><UiText s="Relationships" /></h3>
          <p className="text-sm text-muted-foreground">
            <UiText s="Drag from a column to a column of another table to join them, also across connections." />
          </p>
        </div>
        <span className="flex gap-2">
          <Button size="sm" variant="outline" disabled={detecting} onClick={() => void detect()}>
            <Sparkles /> <UiText s="Find relationships" />
          </Button>
          <Button size="sm" variant="outline" onClick={() => setAdding({})}>
            <Plus /> <UiText s="Add" />
          </Button>
          {sources.length ? <ConnectionsMenu sources={sources} attached={attached} onToggle={toggleAttached} /> : null}
          <Button
            size="sm"
            variant={listOpen ? 'secondary' : 'outline'}
            aria-pressed={listOpen}
            onClick={() => setListOpen((o) => !o)}
          >
            <List /> <UiText s="Join list (" />{relationships.length})
          </Button>
        </span>
      </header>
      <QueryState query={model.relationships} feature="Semantic models">
        <div className="relative min-h-0 flex-1 overflow-hidden rounded-lg border">
          {model.tables.length ? (
            <RelationshipDiagram
              dataSourceId={dataSourceId}
              tables={model.tables}
              external={external}
              relationships={relationships}
              onConnect={onConnect}
              onChange={onChange}
              onDelete={onDelete}
            />
          ) : (
            <p className="p-6 text-center text-sm text-muted-foreground">
              {model.schema.isLoading ? 'Loading the tables…' : 'This connection has no tables to show.'}
            </p>
          )}
          {listOpen && (
            <JoinList
              relationships={relationships}
              sourceName={sourceName}
              onChange={onChange}
              onDelete={onDelete}
              onClose={() => setListOpen(false)}
            />
          )}
        </div>
      </QueryState>
      {adding && <RelationshipDialog model={model} sources={sources} initial={adding.link} onClose={() => setAdding(null)} />}
      <ConfirmDialog
        open={removing !== null}
        title="Delete this relationship?"
        description={
          removing ? `${removing.from_table}.${removing.from_column} → ${removing.to_table}.${removing.to_column}` : ''
        }
        action="Delete relationship"
        onConfirm={async () => {
          if (!removing) return;
          await deleteRelationship(dataSourceId, removing.id);
          await refresh();
        }}
        onClose={() => setRemoving(null)}
      />
    </section>
  );
}

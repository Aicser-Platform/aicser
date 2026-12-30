import { isIdentifierColumn } from '@/utils/identifierColumn';
import {
  Ban,
  BadgeCheck,
  Download,
  FileUp,
  History,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  createDimension,
  createMetric,
  deleteMetric,
  exportDbt,
  importDbt,
  metricAction,
  metricStatus,
  updateMetric,
  type Metric,
  type MetricAction,
  type MetricStatus,
} from '@/api/semanticStudio';
import { QueryState } from '@/components/aicser-ui/page';
import { Tag, type Tone } from '@/components/prep/controls';
import { Button } from '@/components/aicser-ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import type { SemanticModel } from '@/hooks/useSemanticStudioModel';
import { columnRef, errorText, usesColumn } from '@/lib/semantic/refs';
import { ConfirmDialog } from './ConfirmDialog';
import { DefinitionDialog, type DefinitionValues } from './DefinitionDialog';
import { MetricHistoryDialog } from './MetricHistoryDialog';
import { SchemaPanel } from './SchemaPanel';
import { SuggestModelDialog } from './SuggestModelDialog';
import { UiText, useUiText } from '@/lib/i18n/uiText';

const STATUS: Record<MetricStatus, { label: string; tone: Tone }> = {
  official: { label: 'Official', tone: 'good' },
  changed: { label: 'Official · change waiting', tone: 'info' },
  draft: { label: 'Draft', tone: 'neutral' },
  retired: { label: 'Retired', tone: 'warn' },
};

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

/** Metrics of one connection: the schema beside them, add/edit, and certify (official) or retire. */
export function MetricsSection({ model, projectId }: { model: SemanticModel; projectId: string | null }) {
  const [editing, setEditing] = useState<{ metric?: Metric; start?: Partial<DefinitionValues> } | null>(null);
  const [dimensionStart, setDimensionStart] = useState<Partial<DefinitionValues> | null>(null);
  const [removing, setRemoving] = useState<Metric | null>(null);
  const [column, setColumn] = useState<{ table: string; column: string } | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [history, setHistory] = useState<Metric | null>(null);
  const dbtFiles = useRef<HTMLInputElement>(null);
  const uiText = useUiText();
  const metrics = model.metrics.data ?? [];
  const expressions = [...metrics.map((m) => m.expression), ...(model.dimensions.data ?? []).map((d) => d.expression)];
  const columnType = column
    ? (model.tables.find((t) => t.name === column.table)?.columns.find((c) => c.name === column.column)?.type ?? '')
    : '';
  const numeric = /int|float|double|decimal|numeric|real|number/i.test(columnType);

  const act = async (metric: Metric, action: MetricAction, done: string) => {
    try {
      await metricAction(metric.id, action);
      toast.success(done);
      await model.refresh();
    } catch (err) {
      toast.error(errorText(err));
    }
  };

  const save = async (values: DefinitionValues) => {
    const body = { name: values.name.trim(), expression: values.expression.trim(), description: values.description };
    if (editing?.metric) await updateMetric(editing.metric.id, body);
    else await createMetric({ ...body, data_source_id: model.dataSourceId, project_id: projectId });
    toast.success(editing?.metric ? 'Metric saved' : 'Metric added');
    await model.refresh();
  };

  const exportModel = async () => {
    try {
      const yaml = await exportDbt(model.dataSourceId, projectId);
      const url = URL.createObjectURL(new Blob([yaml], { type: 'text/yaml' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'semantic_models.yml';
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(errorText(err));
    }
  };

  const importModel = async (files: File[]) => {
    if (!files.length) return;
    try {
      await importDbt(model.dataSourceId, projectId, files);
      toast.success(uiText('Imported from dbt'));
      await model.refresh();
    } catch (err) {
      toast.error(errorText(err));
    }
  };

  return (
    <div className="flex min-h-[520px] gap-3">
      <SchemaPanel
        tables={model.tables}
        expressions={expressions}
        selected={column}
        onSelect={(table, name) => setColumn({ table, column: name })}
      />
      <section aria-label="Metrics" className="flex min-w-0 flex-1 flex-col gap-3 rounded-xl border bg-card p-4">
        <header className="flex items-center justify-between gap-2">
          <h3 className="font-semibold"><UiText s="Metrics" /></h3>
          <span className="flex items-center gap-1.5">
            <Button size="sm" variant="outline" onClick={() => setSuggesting(true)} disabled={!model.tables.length}>
              <Sparkles /> <UiText s="Suggest" />
            </Button>
            <Button size="sm" variant="outline" onClick={() => setEditing({})}>
              <Plus /> <UiText s="Add" />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon-sm" variant="ghost" aria-label={uiText('More')} title={uiText('More')}>
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => dbtFiles.current?.click()}>
                  <FileUp /> <UiText s="Import from dbt" />
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void exportModel()}>
                  <Download /> <UiText s="Export to dbt" />
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <input
              ref={dbtFiles}
              type="file"
              hidden
              multiple
              accept=".json,application/json"
              aria-label={uiText('dbt manifest files')}
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = '';
                void importModel(files);
              }}
            />
          </span>
        </header>
        {column && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/50 px-3 py-2 text-sm">
            <span>
              <span className="text-muted-foreground">{column.table}.</span>
              <span className="font-medium">{column.column}</span>
              {columnType && <span className="text-muted-foreground"> · {columnType}</span>}
            </span>
            <span className="text-xs text-muted-foreground">
              {expressions.some((e) => usesColumn(e, column.column)) ? 'In use' : 'Not used yet'}
            </span>
            <span className="ml-auto flex gap-1.5">
              <Button
                size="xs"
                variant="outline"
                onClick={() =>
                  setDimensionStart({ name: slug(column.column), expression: columnRef(column.table, column.column) })
                }
              >
                <Plus /> <UiText s="Dimension" />
              </Button>
              <Button
                size="xs"
                variant="outline"
                onClick={() =>
                  setEditing({
                    start: numeric && !isIdentifierColumn(column.column)
                      ? {
                          name: `total_${slug(column.column)}`,
                          expression: `SUM(${columnRef(column.table, column.column)})`,
                        }
                      : {
                          name: `distinct_${slug(column.column)}`,
                          expression: `COUNT(DISTINCT ${columnRef(column.table, column.column)})`,
                        },
                  })
                }
              >
                <Plus /> {numeric && !isIdentifierColumn(column.column) ? 'Sum' : 'Count distinct'}
              </Button>
            </span>
          </div>
        )}
        <QueryState query={model.metrics} feature="Semantic models">
          <div className="overflow-x-auto">
            <table aria-label="Metrics" className="w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr className="border-b">
                  <th className="py-2 pr-3 font-medium"><UiText s="Name" /></th>
                  <th className="py-2 pr-3 font-medium"><UiText s="Calculation" /></th>
                  <th className="py-2 pr-3 font-medium"><UiText s="Status" /></th>
                  <th className="py-2 font-medium">
                    <span className="sr-only"><UiText s="Actions" /></span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {metrics.map((m) => {
                  const status = metricStatus(m);
                  return (
                    <tr key={m.id} className="border-b align-top last:border-0">
                      <td className="py-2 pr-3">
                        <p className="font-medium">{m.name}</p>
                        {m.description && <p className="text-xs text-muted-foreground">{m.description}</p>}
                      </td>
                      <td className="py-2 pr-3 font-mono text-xs">{m.expression}</td>
                      <td className="py-2 pr-3">
                        <Tag tone={STATUS[status].tone}>{STATUS[status].label}</Tag>
                      </td>
                      <td className="py-2">
                        <span className="flex justify-end gap-0.5">
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`Edit ${m.name}`}
                            title="Edit"
                            onClick={() => setEditing({ metric: m })}
                          >
                            <Pencil />
                          </Button>
                          {m.history.length > 0 && (
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              aria-label={`History of ${m.name}`}
                              title="History"
                              onClick={() => setHistory(m)}
                            >
                              <History />
                            </Button>
                          )}
                          {status === 'draft' && (
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              aria-label={`Certify ${m.name}`}
                              title={uiText('Certify: official for every project that uses this connection')}
                              onClick={() => void act(m, 'certify', `${m.name} · ${uiText('Official for every project that uses this connection')}`)}
                            >
                              <BadgeCheck />
                            </Button>
                          )}
                          {status === 'changed' && (
                            <>
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                aria-label={`Publish the change to ${m.name}`}
                                title="Publish the change"
                                onClick={() => void act(m, 'publish', 'Change published')}
                              >
                                <Upload />
                              </Button>
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                aria-label={`Discard the change to ${m.name}`}
                                title="Discard the change"
                                onClick={() => void act(m, 'discard', 'Change discarded')}
                              >
                                <Undo2 />
                              </Button>
                            </>
                          )}
                          {status === 'retired' ? (
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              aria-label={`Bring back ${m.name}`}
                              title="Bring back"
                              onClick={() => void act(m, 'reinstate', `${m.name} is back`)}
                            >
                              <RotateCcw />
                            </Button>
                          ) : (
                            status !== 'draft' && (
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                aria-label={`Retire ${m.name}`}
                                title="Retire: charts keep working, Ask stops offering it"
                                onClick={() => void act(m, 'deprecate', `${m.name} retired`)}
                              >
                                <Ban />
                              </Button>
                            )
                          )}
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label={`Delete ${m.name}`}
                            title="Delete"
                            onClick={() => setRemoving(m)}
                          >
                            <Trash2 />
                          </Button>
                        </span>
                      </td>
                    </tr>
                  );
                })}
                {!metrics.length && (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-muted-foreground">
                      <UiText s="No metrics yet. Suggest some, add one, or pick a column in the schema to start from it." />
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </QueryState>
      </section>

      {editing && (
        <DefinitionDialog
          kind="metric"
          initial={
            editing.metric
              ? {
                  editing: true,
                  name: editing.metric.name,
                  expression: editing.metric.expression,
                  description: editing.metric.description ?? '',
                }
              : (editing.start ?? {})
          }
          onSave={save}
          onClose={() => setEditing(null)}
        />
      )}
      {dimensionStart && (
        <DefinitionDialog
          kind="dimension"
          initial={dimensionStart}
          onSave={async (v) => {
            await createDimension({
              name: v.name.trim(),
              expression: v.expression.trim(),
              description: v.description,
              dimension_type: v.dimension_type,
              default_grain: v.dimension_type === 'time' ? v.default_grain : null,
              data_source_id: model.dataSourceId,
              project_id: projectId,
            });
            toast.success('Dimension added');
            await model.refresh();
          }}
          onClose={() => setDimensionStart(null)}
        />
      )}
      {suggesting && (
        <SuggestModelDialog model={model} projectId={projectId} focus="metrics" onClose={() => setSuggesting(false)} />
      )}
      {history && (
        <MetricHistoryDialog metric={history} onRestored={() => model.refresh()} onClose={() => setHistory(null)} />
      )}
      <ConfirmDialog
        open={removing !== null}
        title={`Delete ${removing?.name ?? ''}?`}
        description="Charts and answers built on it stop working. Retire it instead to keep them running."
        action="Delete metric"
        onConfirm={async () => {
          if (!removing) return;
          await deleteMetric(removing.id);
          await model.refresh();
        }}
        onClose={() => setRemoving(null)}
      />
    </div>
  );
}

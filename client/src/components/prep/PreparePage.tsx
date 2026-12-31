// Ported from ../aicser/client/src/app/(dashboard)/prepare/page.tsx @ 749d38d (see PORTING.md). UI rewritten
// (DataTable, React Hook Form + Zod dialog).
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@/lib/desktop/router';
import { ChevronDown, ChevronRight, Database, Loader2, Plus, Route, Wrench } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { toast } from 'sonner';
import { createRecipe, listCleanCopies, listRecipes, listSourceTables, type Recipe } from '@/api/prep';
import { DataTable } from '@/components/aicser-ui/data-table';
import type { DataTableColumn } from '@/components/aicser-ui/data-table';
import { PageTitle, QueryState } from '@/components/aicser-ui/page';
import { Button } from '@/components/aicser-ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { Tabs, TabsList, TabsTrigger } from '@/components/aicser-ui/tabs';
import { DashboardPageLoading } from '@/components/layout/DashboardPageShell';
import { useHasFeature } from '@/components/app-shell/useNavItems';
import { isEnterpriseEdition } from '@/utils/appPaths';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/aicser-ui/dialog';
import { Field, FieldError, FieldLabel } from '@/components/aicser-ui/field';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { useDataSources } from '@/lib/desktop/dataSources';
import { useWorkspace } from '@/lib/desktop/workspace';
import { tPrep as t } from '@/lib/prep/i18n';
import { z } from 'zod';
import { Tag } from './controls';
import { RecipeActions } from './RecipeActions';
import { plainError } from '@/lib/ui/plainError';

export function RecipeStatus({ recipe }: { recipe: Pick<Recipe, 'status' | 'version'> }) {
  return recipe.status === 'published' ? (
    <Tag tone="good">{t('status_published', { version: recipe.version })}</Tag>
  ) : (
    <Tag>{recipe.version ? t('status_draft_changes', { version: recipe.version }) : t('status_draft')}</Tag>
  );
}

const newRecipeSchema = z.object({
  data_source_id: z.string().min(1, t('field_source_placeholder')),
  table: z.string(),
  name: z.string().trim().max(200),
});
type NewRecipe = z.infer<typeof newRecipeSchema>;

function defaultRecipeName(table: string, sourceName?: string): string {
  const cleanTable = table.trim();
  if (cleanTable) {
    const short = cleanTable.split('.').pop()?.replace(/[_-]+/g, ' ').trim();
    if (short) return `Clean ${short}`;
  }
  const cleanSource = (sourceName || '').trim();
  if (cleanSource) return `Clean ${cleanSource}`;
  return 'Untitled recipe';
}

function NewRecipeDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { project } = useWorkspace();
  const projectId = project?.id ?? null;
  const navigate = useNavigate();
  const sources = useDataSources(projectId);
  const list = useMemo(() => (sources.data ?? []).filter((s) => s.type !== 'warehouse'), [sources.data]);
  const form = useForm<NewRecipe>({
    resolver: zodResolver(newRecipeSchema),
    defaultValues: { data_source_id: '', table: '', name: '' },
  });
  const sourceId = useWatch({ control: form.control, name: 'data_source_id' });
  const selectedTable = useWatch({ control: form.control, name: 'table' });
  const source = list.find((s) => s.id === sourceId);
  // A database needs a table picked; so does a workbook with several sheets. A one-sheet file is its own table.
  const isFile = (source?.type ?? '').toLowerCase() === 'file';
  const tables = useQuery({
    queryKey: ['prep', 'tables', sourceId],
    queryFn: () => listSourceTables(sourceId),
    enabled: Boolean(source),
  });
  const needsTable = Boolean(source && (!isFile || (tables.data?.length ?? 0) > 1));
  const suggestedName = defaultRecipeName(needsTable ? selectedTable : '', source?.name);

  const create = useMutation({
    mutationFn: (values: NewRecipe) =>
      createRecipe({
        name: values.name.trim() || suggestedName,
        data_source_id: values.data_source_id,
        table: needsTable ? values.table : null,
        project_id: projectId,
      }),
    onSuccess: (recipe) => {
      onOpenChange(false);
      void navigate({ to: '/prepare/$recipeId', params: { recipeId: recipe.id } });
    },
    onError: (error) => toast.error(error.message),
  });

  const submit = form.handleSubmit((values) => {
    if (needsTable && !values.table) {
      form.setError('table', { message: t('field_table') });
      return;
    }
    create.mutate(values);
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) form.reset();
        onOpenChange(o);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('new_recipe')}</DialogTitle>
          <DialogDescription>{t('description')}</DialogDescription>
        </DialogHeader>
        <form id="new-recipe" className="flex flex-col gap-4" onSubmit={(e) => void submit(e)}>
          <Controller
            control={form.control}
            name="data_source_id"
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="recipe-source">{t('field_source')}</FieldLabel>
                <NativeSelect
                  id="recipe-source"
                  className="w-full"
                  aria-invalid={fieldState.invalid}
                  value={field.value}
                  onChange={(e) => {
                    field.onChange(e.target.value);
                    form.setValue('table', '');
                  }}
                >
                  <NativeSelectOption value="">
                    {sources.isLoading
                      ? t('loading_preview')
                      : list.length
                        ? t('field_source_placeholder')
                        : t('no_sources')}
                  </NativeSelectOption>
                  {list.map((s) => (
                    <NativeSelectOption key={s.id} value={s.id}>
                      {s.name || s.id}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                {/* Connecting is done in Connections, never repeated here. */}
                {!sources.isLoading && !list.length ? (
                  <Link to="/data" search={{ openDataSource: '1' }} className="text-sm text-primary-active hover:underline">
                    {t('connect_first')}
                  </Link>
                ) : null}
                {fieldState.error && <FieldError errors={[fieldState.error]} />}
              </Field>
            )}
          />
          {needsTable && (
            <Controller
              control={form.control}
              name="table"
              render={({ field, fieldState }) => (
                <Field data-invalid={fieldState.invalid}>
                  <FieldLabel htmlFor="recipe-table">{t('field_table')}</FieldLabel>
                  <NativeSelect
                    id="recipe-table"
                    className="w-full"
                    aria-invalid={fieldState.invalid}
                    value={field.value}
                    onChange={(e) => field.onChange(e.target.value)}
                  >
                    <NativeSelectOption value="">{tables.isLoading ? t('loading_preview') : '—'}</NativeSelectOption>
                    {(tables.data ?? []).map((name) => (
                      <NativeSelectOption key={name} value={name}>
                        {name}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                  {tables.error && <p className="text-sm text-destructive">{plainError(tables.error)}</p>}
                  {fieldState.error && <FieldError errors={[fieldState.error]} />}
                </Field>
              )}
            />
          )}
          <Controller
            control={form.control}
            name="name"
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="recipe-name">{t('field_name')}</FieldLabel>
                <Input
                  id="recipe-name"
                  maxLength={200}
                  placeholder={suggestedName}
                  aria-invalid={fieldState.invalid}
                  {...field}
                />
                {fieldState.error && <FieldError errors={[fieldState.error]} />}
              </Field>
            )}
          />
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('cancel')}
          </Button>
          <Button type="submit" form="new-recipe" disabled={create.isPending || (isFile && tables.isLoading)}>
            {create.isPending && <Loader2 className="animate-spin" />}
            {t('create_and_open')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Pipelines (Enterprise) shown as Prepare's second tab, without their own page header. */
const EmbeddedPipelines = dynamic(
  () => import('@/ee-lazy/PipelinesPage').then((m) => ({ default: () => <m.PipelinesPage embedded /> })),
  { ssr: false, loading: () => <DashboardPageLoading /> }
);

type PrepareTab = 'recipes' | 'pipelines';

/** The tab lives in the address (?tab=pipelines), so links and Back land on it. */
function usePrepareTab(): [PrepareTab, (tab: PrepareTab) => void] {
  const params = useSearchParams();
  const router = useRouter();
  const tab: PrepareTab = params?.get('tab') === 'pipelines' ? 'pipelines' : 'recipes';
  return [tab, (next) => router.replace(next === 'pipelines' ? '/prepare?tab=pipelines' : '/prepare', { scroll: false })];
}

/** Prepare: recipes of the selected project, each cleaning one table step by step, and the pipelines that copy data. */
export function PreparePage() {
  const { project } = useWorkspace();
  const projectId = project?.id ?? null;
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const hasFeature = useHasFeature();
  const showPipelines = isEnterpriseEdition() && hasFeature('lakehouse');
  const [tab, setTab] = usePrepareTab();
  const recipes = useQuery({
    queryKey: ['prep', 'recipes', projectId],
    queryFn: () => listRecipes(projectId),
    enabled: projectId !== null,
  });
  const sources = useDataSources(projectId);
  const sourceName = useMemo(() => {
    const names = new Map((sources.data ?? []).map((s) => [s.id, s.name || s.id]));
    return (id: string) => names.get(id) ?? t('unknown_source');
  }, [sources.data]);
  const columns = useMemo<DataTableColumn<Recipe>[]>(
    () => [
      {
        id: 'name',
        header: t('col_name'),
        cell: ({ row }) => (
          <Link
            to="/prepare/$recipeId"
            params={{ recipeId: row.original.id }}
            className="font-medium text-primary-active hover:underline"
          >
            {row.original.name}
          </Link>
        ),
      },
      {
        id: 'source',
        header: t('col_source'),
        cell: ({ row }) => (
          <Link
            to="/data/sources/$sourceId"
            params={{ sourceId: row.original.data_source_id }}
            search={{ tab: 'prepare' }}
            className="hover:underline"
          >
            {sourceName(row.original.data_source_id)}
            {row.original.table && row.original.table !== 'data' && (
              <span className="text-muted-foreground"> · {row.original.table}</span>
            )}
          </Link>
        ),
      },
      { id: 'steps', header: t('col_steps'), cell: ({ row }) => row.original.steps.length },
      { id: 'status', header: t('col_status'), cell: ({ row }) => <RecipeStatus recipe={row.original} /> },
      {
        id: 'output',
        header: t('col_output'),
        cell: ({ row }) =>
          row.original.output.mode === 'table' && row.original.output.data_source_id ? (
            <Link to="/data/$sourceId" params={{ sourceId: row.original.output.data_source_id }}>
              <Tag tone="info">{t('output_table')}</Tag>
            </Link>
          ) : (
            // Not saved as a table: a quiet mark, so every row doesn't repeat the same words.
            <span className="text-muted-foreground" title={t('output_none')}>
              —
            </span>
          ),
      },
      {
        id: 'updated',
        header: t('col_updated'),
        cell: ({ row }) =>
          row.original.updated_at
            ? new Date(row.original.updated_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
            : '—',
      },
      {
        id: 'actions',
        header: () => <span className="sr-only">{t('more_actions')}</span>,
        cell: ({ row }) => (row.original.is_owner ? <RecipeActions recipe={row.original} /> : null),
      },
    ],
    [sourceName]
  );

  const recipesView = !projectId ? (
    <p className="text-sm text-muted-foreground">{t('pick_project')}</p>
  ) : (
    <QueryState query={recipes} feature="Prepare">
      {recipes.data?.length ? (
        <div className="rounded-xl border bg-card">
          <DataTable columns={columns} data={recipes.data} />
        </div>
      ) : (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed p-10 text-center">
          <Wrench className="size-8 text-primary" aria-hidden="true" />
          <p className="max-w-md text-sm text-muted-foreground">{t('empty')}</p>
          <Button onClick={() => setOpen(true)}>
            <Plus /> {t('new_recipe')}
          </Button>
        </div>
      )}
    </QueryState>
  );

  // One page for getting data ready: recipes clean a table once; pipelines copy and refresh it on a schedule (and can
  // run a recipe as they go). Connections stay in Connections: each source's own page has its Prepare tab.
  return (
    <div className="flex flex-col gap-6">
      <PageTitle
        title={t('title')}
        description={t('description')}
        actions={
          showPipelines ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button disabled={!projectId}>
                  <Plus /> {t('new_menu')} <ChevronDown className="opacity-70" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuItem onSelect={() => setOpen(true)}>
                  <Wrench /> {t('new_menu_recipe')}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void navigate({ to: '/pipelines/new' })}>
                  <Route /> {t('new_menu_pipeline')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <Button onClick={() => setOpen(true)} disabled={!projectId}>
              <Plus /> {t('new_recipe')}
            </Button>
          )
        }
      />
      {showPipelines ? (
        <Tabs value={tab} onValueChange={(v) => setTab(v as PrepareTab)}>
          <TabsList variant="line">
            <TabsTrigger value="recipes">{t('tab_recipes')}</TabsTrigger>
            <TabsTrigger value="pipelines">{t('tab_pipelines')}</TabsTrigger>
          </TabsList>
          <div className="pt-4">{tab === 'pipelines' ? <EmbeddedPipelines /> : recipesView}</div>
        </Tabs>
      ) : (
        recipesView
      )}
      <NewRecipeDialog open={open} onOpenChange={setOpen} />
    </div>
  );
}

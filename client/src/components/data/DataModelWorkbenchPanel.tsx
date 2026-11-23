'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { ChevronDown, ExternalLink, Info, X } from 'lucide-react';
import { notify as message } from '@/lib/ui/notify';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/aicser-ui/accordion';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Combobox } from '@/components/aicser-ui/combobox';
import { Empty } from '@/components/aicser-ui/empty';
import { Input } from '@/components/aicser-ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import './DataModelWorkbenchPanel.css';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useDataSources, useDataSourceSchema } from '@/hooks/useDataSources';
import { useDataSourceStore } from '@/stores/useDataSourceStore';
import { useRelationships, useAutoDetectRelationships } from '@/hooks/useDataModelRelationships';
import { createRelationship, type DataModelRelationship } from '@/api/dataModel';
import { ERDCanvas } from '@/app/(dashboard)/dashboards/components/ERDCanvas/ERDCanvas';
import { DataModelRelationships } from '@/components/data/DataModelRelationships';
import { semanticLayerStudioHref } from '@/app/(dashboard)/data/sources/[id]/_components/tabParam';
import { isModelEligibleDataSource } from '@/components/data/modelEligible';

function SourceMultiSelect({
  value,
  onChange,
  options,
  placeholder,
  ariaLabel,
}: {
  value: string[];
  onChange: (ids: string[]) => void;
  options: { value: string; label: string }[];
  placeholder: string;
  ariaLabel: string;
}) {
  const [query, setQuery] = useState('');
  const filtered = options.filter((option) => option.label.toLowerCase().includes(query.toLowerCase()));
  const labels = value.map((id) => options.find((option) => option.value === id)?.label || id);
  return (
    <div className="flex min-w-[180px] flex-1 items-center gap-1">
      <Popover>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" size="sm" aria-label={ariaLabel} className="min-w-0 flex-1 justify-between font-normal">
            <span className="truncate">{labels.length ? labels.join(', ') : placeholder}</span>
            <ChevronDown />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-72">
          <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={placeholder} />
          <div className="max-h-48 overflow-auto">
            {filtered.map((option) => (
              <label key={option.value} className="flex items-center gap-2 px-1 py-1">
                <Checkbox
                  checked={value.includes(option.value)}
                  onCheckedChange={(checked) => {
                    onChange(
                      checked === true
                        ? [...value, option.value]
                        : value.filter((id) => id !== option.value),
                    );
                  }}
                />
                {option.label}
              </label>
            ))}
          </div>
        </PopoverContent>
      </Popover>
      {value.length > 0 ? (
        <Button type="button" variant="ghost" size="icon-sm" aria-label={placeholder} onClick={() => onChange([])}>
          <X />
        </Button>
      ) : null}
    </div>
  );
}

function typeFamily(type: string): 'number' | 'date' | 'bool' | 'text' | 'unknown' {
  const t = type.toUpperCase();
  if (/INT|DECIMAL|NUMERIC|DOUBLE|FLOAT|REAL|NUMBER/.test(t)) return 'number';
  if (/DATE|TIME/.test(t)) return 'date';
  if (/BOOL/.test(t)) return 'bool';
  if (/CHAR|TEXT|STRING|UUID/.test(t)) return 'text';
  return 'unknown';
}

type SchemaTable = {
  name?: string;
  schema?: string;
  columns?: Array<{ name?: string; type?: string } | string>;
};

export type WorkbenchTable = {
  id: string;
  name: string;
  label: string;
  schema?: string;
  sourceId: string;
  columns: { name: string; type: string }[];
};

const EMPTY_RELATIONSHIPS: DataModelRelationship[] = [];

function deduplicateNames(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const count = (seen.get(name) ?? 0) + 1;
    seen.set(name, count);
    return count === 1 ? name : `${name}_${count}`;
  });
}

/** Canvas title: prefix source only when the table name differs (avoids "Sheet · Sheet"). */
function erdTableLabel(
  displayName: string,
  schemaLabel: string,
  multiSource: boolean,
  preferSourceNameForSingleTable: boolean,
  singleTableInSource: boolean,
): string {
  const base =
    singleTableInSource && preferSourceNameForSingleTable ? displayName : schemaLabel;
  if (!multiSource) return base;
  const norm = (s: string) => s.trim().toLowerCase();
  if (norm(base) === norm(displayName)) return displayName;
  return `${displayName} · ${base}`;
}

function useSingleDataSourceModel(id: string) {
  const { schema, isLoading: schemaLoading, error: schemaError } = useDataSourceSchema(id);
  const { data: relationships, isLoading: relsLoading, error: relsError } = useRelationships(id);
  return {
    schema,
    relationships: relationships ?? EMPTY_RELATIONSHIPS,
    isLoading: schemaLoading || relsLoading,
    error: schemaError || relsError,
  };
}

function DataSourceModelLoader({
  sourceId,
  sourceName,
  displayName,
  preferSourceNameForSingleTable,
  multiSource,
  onLoaded,
}: {
  sourceId: string;
  sourceName: string;
  displayName: string;
  preferSourceNameForSingleTable: boolean;
  multiSource: boolean;
  onLoaded: (
    sourceId: string,
    tables: WorkbenchTable[],
    relationships: DataModelRelationship[],
  ) => void;
}) {
  const { schema, relationships, isLoading } = useSingleDataSourceModel(sourceId);

  useEffect(() => {
    if (isLoading) return;
    const rawTables = (schema?.tables ?? []) as SchemaTable[];
    const tables = rawTables
      .map((table) => {
        const name = String(table.name || '').trim() || sourceName;
        const id = `${sourceId}__${name}`;
        const schemaLabel =
          table.schema && table.schema !== 'public' ? `${table.schema}.${name}` : name;
        const tableLabel = erdTableLabel(
          displayName,
          schemaLabel,
          multiSource,
          preferSourceNameForSingleTable,
          rawTables.length === 1,
        );
        return {
          id,
          name,
          label: tableLabel,
          schema: table.schema,
          sourceId,
          columns: (table.columns ?? [])
            .map((col) => {
              if (typeof col === 'string') return { name: col, type: 'string' };
              const colName = String(col?.name || '').trim();
              if (!colName) return null;
              return { name: colName, type: String(col?.type || 'string') };
            })
            .filter((c): c is { name: string; type: string } => Boolean(c)),
        };
      });
    onLoaded(sourceId, tables, relationships);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schema, relationships, isLoading, multiSource, displayName]);

  return null;
}

export type DataModelWorkbenchPanelProps = {
  /** Host source for auto-detect and default join ownership. */
  primarySourceId?: string | null;
  /** `project` loads every model-eligible source in the project; `single` only the primary. */
  scope?: 'project' | 'single';
  /** Let authors expand the canvas to all sources in the project (semantic layer default). */
  showProjectScopeToggle?: boolean;
  /** Ignored (kept for callers): the canvas starts with the focused source; others are attached on demand. */
  defaultProjectCanvas?: boolean;
  onRelationshipSelect?: (rel: DataModelRelationship | null) => void;
  selectedRelationshipId?: string | null;
  /** Sidebar (dashboard studio) vs embedded (semantic tab / drawer). */
  variant?: 'sidebar' | 'embedded';
  /** Min height for the ERD canvas area. */
  canvasMinHeight?: number;
  /** Show relationship table editor below the canvas. */
  showRelationshipTable?: boolean;
  /** Embedded join list starts open; false keeps the diagram as big as it can be. */
  joinListDefaultOpen?: boolean;
  onRelationshipsChanged?: () => void;
  /** Hide redundant link back to semantic tab when already embedded there. */
  hideSemanticNavLink?: boolean;
};

export function DataModelWorkbenchPanel({
  primarySourceId: primarySourceIdProp,
  scope = 'project',
  showProjectScopeToggle = false,
  defaultProjectCanvas = false,
  hideSemanticNavLink = false,
  onRelationshipSelect,
  selectedRelationshipId = null,
  variant = 'sidebar',
  canvasMinHeight = 420,
  showRelationshipTable = false,
  joinListDefaultOpen = true,
  onRelationshipsChanged,
}: DataModelWorkbenchPanelProps) {
  const t = useTranslations('dashboards_page');
  const [canvasSourceIds, setCanvasSourceIds] = useState<string[]>([]);
  // With the scope control shown, the focused source is always on the canvas and others are
  // attached to it (remembered per focused source). Every source at once is unreadable past a few.
  const [attachedIds, setAttachedIds] = useState<string[]>([]);
  const [localSelectedRelId, setLocalSelectedRelId] = useState<string | null>(null);
  const effectiveSelectedRelId = selectedRelationshipId ?? localSelectedRelId;
  const handleRelationshipSelect = useCallback(
    (rel: DataModelRelationship | null) => {
      setLocalSelectedRelId(rel?.id ?? null);
      onRelationshipSelect?.(rel);
    },
    [onRelationshipSelect],
  );
  const effectiveScope: 'project' | 'single' =
    showProjectScopeToggle ? (attachedIds.length ? 'project' : 'single') : scope;
  void defaultProjectCanvas;
  const router = useRouter();
  const queryClient = useQueryClient();
  const { dataSources, isLoading: dsLoading } = useDataSources();
  const globalSelectedId = useDataSourceStore((s) => s.selectedId);
  const selectGlobalDataSource = useDataSourceStore((s) => s.select);

  const eligibleSources = useMemo(
    () => dataSources.filter((ds) => isModelEligibleDataSource(ds.type)),
    [dataSources],
  );

  const [primarySourceId, setPrimarySourceIdState] = useState<string | null>(
    primarySourceIdProp ?? globalSelectedId,
  );

  const setPrimarySourceId = (id: string | null) => {
    setPrimarySourceIdState(id);
    if (variant === 'sidebar') {
      selectGlobalDataSource(id);
    }
  };

  useEffect(() => {
    if (primarySourceIdProp) {
      setPrimarySourceIdState(primarySourceIdProp);
    }
  }, [primarySourceIdProp]);

  useEffect(() => {
    if (primarySourceIdProp) return;
    if (globalSelectedId && globalSelectedId !== primarySourceId && eligibleSources.some((s) => s.id === globalSelectedId)) {
      setPrimarySourceIdState(globalSelectedId);
    }
  }, [globalSelectedId, eligibleSources, primarySourceId, primarySourceIdProp]);

  useEffect(() => {
    if (!eligibleSources.length) {
      setPrimarySourceId(null);
      return;
    }
    if (!primarySourceId || !eligibleSources.some((s) => s.id === primarySourceId)) {
      setPrimarySourceId(eligibleSources[0].id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [primarySourceId, eligibleSources]);


  // Attached sources are remembered per focused source, so coming back shows the same canvas.
  const attachKey = primarySourceId ? `aicser.model.attached.${primarySourceId}` : null;
  useEffect(() => {
    if (!showProjectScopeToggle || !attachKey) return;
    let saved: string[] = [];
    try {
      saved = JSON.parse(window.localStorage.getItem(attachKey) || '[]');
    } catch {
      saved = [];
    }
    setAttachedIds(Array.isArray(saved) ? saved.filter((id) => id !== primarySourceId) : []);
  }, [attachKey, primarySourceId, showProjectScopeToggle]);

  const updateAttached = (ids: string[]) => {
    const next = ids.filter((id) => id !== primarySourceId);
    setAttachedIds(next);
    if (attachKey) {
      try {
        window.localStorage.setItem(attachKey, JSON.stringify(next));
      } catch {
        // private window or blocked storage: the choice just isn't remembered
      }
    }
  };

  useEffect(() => {
    if (effectiveScope !== 'project' || showProjectScopeToggle) return;
    setCanvasSourceIds((prev) => {
      const valid = prev.filter((id) => eligibleSources.some((s) => s.id === id));
      if (valid.length > 0) return valid;
      return eligibleSources.map((s) => s.id);
    });
  }, [effectiveScope, eligibleSources, showProjectScopeToggle]);

  const modelSources = useMemo(() => {
    if (effectiveScope === 'single' && primarySourceId) {
      const one = eligibleSources.find((s) => s.id === primarySourceId);
      return one ? [one] : [];
    }
    if (showProjectScopeToggle) {
      const ids = [primarySourceId, ...attachedIds].filter(Boolean) as string[];
      return ids.map((id) => eligibleSources.find((s) => s.id === id)).filter(Boolean) as typeof eligibleSources;
    }
    const ids = canvasSourceIds.length ? canvasSourceIds : eligibleSources.map((s) => s.id);
    return eligibleSources.filter((s) => ids.includes(s.id));
  }, [effectiveScope, primarySourceId, eligibleSources, canvasSourceIds, showProjectScopeToggle, attachedIds]);

  // Same-named connections ("check", "check") are told apart in the picker as on the canvas.
  const sourceOptions = useMemo(() => {
    const names = deduplicateNames(eligibleSources.map((source) => source.name));
    return eligibleSources.map((source, i) => ({ value: source.id, label: names[i] }));
  }, [eligibleSources]);

  const multiSource = modelSources.length > 1;

  const sourceDisplayNames = useMemo(() => {
    const names = modelSources.map((ds) => ds.name);
    const deduped = deduplicateNames(names);
    return Object.fromEntries(modelSources.map((ds, i) => [ds.id, deduped[i]]));
  }, [modelSources]);

  const [loadedData, setLoadedData] = useState<
    Map<string, { tables: WorkbenchTable[]; relationships: DataModelRelationship[] }>
  >(new Map());

  const handleSourceLoaded = useCallback(
    (
      sourceId: string,
      tables: WorkbenchTable[],
      relationships: DataModelRelationship[],
    ) => {
      setLoadedData((prev) => {
        const next = new Map(prev);
        next.set(sourceId, { tables, relationships });
        return next;
      });
    },
    [],
  );

  useEffect(() => {
    const ids = new Set(modelSources.map((s) => s.id));
    setLoadedData((prev) => {
      let changed = false;
      const next = new Map(prev);
      next.forEach((_v, sourceId) => {
        if (!ids.has(sourceId)) {
          next.delete(sourceId);
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [modelSources]);

  const allTables = useMemo(() => {
    const out: WorkbenchTable[] = [];
    for (const ds of modelSources) {
      out.push(...(loadedData.get(ds.id)?.tables ?? []));
    }
    return out;
  }, [modelSources, loadedData]);

  const allRelationships = useMemo(() => {
    const seen = new Set<string>();
    const out: DataModelRelationship[] = [];
    for (const ds of modelSources) {
      for (const rel of loadedData.get(ds.id)?.relationships ?? []) {
        if (!seen.has(rel.id)) {
          seen.add(rel.id);
          out.push(rel);
        }
      }
    }
    return out;
  }, [modelSources, loadedData]);

  const isLoading =
    dsLoading ||
    modelSources.some((ds) => !loadedData.has(ds.id));

  const pendingKeys = React.useRef<Set<string>>(new Set());
  // With every source on the canvas and none picked, detection still runs: it is hosted on the
  // first source and given the others, so keys like loan_id link across sources.
  const detectHostId = primarySourceId ?? modelSources[0]?.id ?? '';
  const autoDetectMutation = useAutoDetectRelationships(detectHostId);
  const autoDetectAttempted = React.useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!primarySourceId || isLoading || effectiveScope !== 'single') return;
    if (autoDetectAttempted.current.has(primarySourceId)) return;
    if (allTables.length === 0 || allRelationships.length > 0) return;
    autoDetectAttempted.current.add(primarySourceId);
    // Found joins change the counts around this panel (e.g. the "Relationships (n)" tab).
    autoDetectMutation.mutate(undefined, { onSuccess: () => onRelationshipsChanged?.() });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [primarySourceId, isLoading, allTables.length, allRelationships.length, effectiveScope]);

  const handleDetectRelationships = useCallback(() => {
    if (!detectHostId) return;
    autoDetectAttempted.current.add(detectHostId);
    const projectSourceIds = modelSources.map((s) => s.id);
    autoDetectMutation.mutate(
      effectiveScope === 'project' && projectSourceIds.length > 1
        ? { projectSourceIds }
        : undefined,
      {
        onSuccess: (result) => {
          const added = result.totalAdded ?? result.relationships.length;
          if (added > 0) {
            message.success(t('modeling_relationships_detected', { count: added }));
          } else {
            message.info(t('modeling_no_relationships_detected'));
          }
          onRelationshipsChanged?.();
        },
        onError: () => message.error(t('modeling_detect_failed')),
      },
    );
  }, [detectHostId, autoDetectMutation, effectiveScope, modelSources, t, onRelationshipsChanged]);

  const columnType = useCallback(
    (sourceId: string, tableName: string, columnName: string): string | undefined => {
      const table = allTables.find((tb) => tb.sourceId === sourceId && tb.name === tableName);
      return table?.columns.find((c) => c.name === columnName)?.type;
    },
    [allTables],
  );

  const handleConnectionCreate = useCallback(
    async (conn: {
      fromTable: string;
      fromColumn: string;
      fromSourceId: string;
      toTable: string;
      toColumn: string;
      toSourceId: string;
    }) => {
      const hostSourceId = conn.fromSourceId;
      if (
        conn.fromSourceId === conn.toSourceId &&
        conn.fromTable === conn.toTable &&
        conn.fromColumn === conn.toColumn
      ) {
        return;
      }

      const alreadyExists = allRelationships.some(
        (r) =>
          r.data_source_id === hostSourceId &&
          ((r.from_table === conn.fromTable &&
            r.from_column === conn.fromColumn &&
            r.to_table === conn.toTable &&
            r.to_column === conn.toColumn &&
            (r.to_data_source_id || hostSourceId) ===
              (conn.toSourceId !== conn.fromSourceId ? conn.toSourceId : hostSourceId)) ||
            (r.from_table === conn.toTable &&
              r.from_column === conn.toColumn &&
              r.to_table === conn.fromTable &&
              r.to_column === conn.fromColumn)),
      );
      if (alreadyExists) return;

      const fromType = columnType(conn.fromSourceId, conn.fromTable, conn.fromColumn);
      const toType = columnType(conn.toSourceId, conn.toTable, conn.toColumn);
      if (fromType && toType) {
        const a = typeFamily(fromType);
        const b = typeFamily(toType);
        if (a !== 'unknown' && b !== 'unknown' && a !== b) {
          message.warning(t('modeling_incompatible_join'));
          return;
        }
      }

      const key = `${conn.fromSourceId}:${conn.fromTable}.${conn.fromColumn}->${conn.toSourceId}:${conn.toTable}.${conn.toColumn}`;
      if (pendingKeys.current.has(key)) return;
      pendingKeys.current.add(key);

      const crossSource = conn.fromSourceId !== conn.toSourceId;

      try {
        const newRel = await createRelationship(hostSourceId, {
          from_table: conn.fromTable,
          from_column: conn.fromColumn,
          to_table: conn.toTable,
          to_column: conn.toColumn,
          join_type: 'LEFT',
          cardinality: 'one_to_many',
          cross_filter_direction: 'single',
          is_active: true,
          assume_integrity: false,
          to_data_source_id: crossSource ? conn.toSourceId : null,
        });
        await queryClient.invalidateQueries({
          queryKey: ['data-model-relationships', hostSourceId],
        });
        if (crossSource) {
          await queryClient.invalidateQueries({
            queryKey: ['data-model-relationships', conn.toSourceId],
          });
        }
        handleRelationshipSelect(newRel?.id ? newRel : null);
        message.success(
          crossSource ? t('modeling_connection_created_cross') : t('modeling_connection_created'),
        );
        onRelationshipsChanged?.();
      } finally {
        pendingKeys.current.delete(key);
      }
    },
    [allRelationships, columnType, handleRelationshipSelect, queryClient, t, onRelationshipsChanged],
  );

  const joinListRelationships = useMemo(() => {
    if (!primarySourceId) return [];
    return allRelationships.filter(
      (r) =>
        r.data_source_id === primarySourceId ||
        (r.to_data_source_id && r.to_data_source_id === primarySourceId),
    );
  }, [allRelationships, primarySourceId]);

  if (dsLoading) {
    return (
      <AicserUi>
        <div style={{ padding: 24, textAlign: 'center' }}>
          <Spinner className="size-4" />
        </div>
      </AicserUi>
    );
  }

  if (!eligibleSources.length) {
    return (
      <AicserUi>
        <Empty
          description={t('modeling_no_sources')}
          action={
            <Button
              size="sm"
              onClick={() => window.dispatchEvent(new CustomEvent('aiser-open-data-source-modal'))}
            >
              {t('data_connect_source_cta')}
            </Button>
          }
        />
      </AicserUi>
    );
  }

  const compactEmbedded = variant === 'embedded' && hideSemanticNavLink;
  const toolbarPadding = variant === 'sidebar' ? '8px 12px' : '0 0 8px';

  return (
    <AicserUi>
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        flex: variant === 'sidebar' || compactEmbedded ? 1 : undefined,
        minHeight: 0,
        gap: showRelationshipTable ? (compactEmbedded ? 6 : 16) : 0,
      }}
    >
      <div className={variant === 'sidebar' ? 'border-b' : undefined} style={{ padding: toolbarPadding }}>
        {/* One row: which sources, all of them or not, and the rest in a tooltip or an icon. */}
        <div className="data-model-toolbar">
          {showProjectScopeToggle ? (
            <>
              {/* On a connection's own page the focus is that connection; elsewhere it can be changed. */}
              {primarySourceIdProp ? null : (
                <Combobox
                  className="min-w-[160px] max-w-[220px] flex-[0_1_220px]"
                  value={primarySourceId ?? undefined}
                  onChange={(id) => {
                    setPrimarySourceId(id);
                    handleRelationshipSelect(null);
                  }}
                  options={sourceOptions}
                  aria-label={t('modeling_select_sources')}
                />
              )}
              <SourceMultiSelect
                value={attachedIds}
                placeholder={t('modeling_attach_sources')}
                ariaLabel={t('modeling_attach_sources')}
                options={sourceOptions.filter((o) => o.value !== primarySourceId)}
                onChange={(ids) => {
                  updateAttached(ids);
                  handleRelationshipSelect(null);
                }}
              />
            </>
          ) : effectiveScope === 'project' ? (
            <SourceMultiSelect
              value={canvasSourceIds}
              placeholder={t('modeling_select_sources')}
              ariaLabel={t('modeling_select_sources')}
              options={sourceOptions}
              onChange={(ids) => {
                setCanvasSourceIds(ids);
                handleRelationshipSelect(null);
                if (ids.length === 1) setPrimarySourceId(ids[0]);
                else if (ids.length > 1 && primarySourceId && !ids.includes(primarySourceId)) {
                  setPrimarySourceId(ids[0]);
                }
              }}
            />
          ) : (
            <Combobox
              className="min-w-[160px] flex-1"
              value={primarySourceId ?? undefined}
              aria-label={t('modeling_select_sources')}
              options={sourceOptions}
              onChange={(id) => {
                setPrimarySourceId(id);
                handleRelationshipSelect(null);
              }}
            />
          )}
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" className="data-model-toolbar__info" aria-label={t('modeling_focus_source_hint')}>
                <Info className="size-4" />
              </button>
            </TooltipTrigger>
            <TooltipContent>
              <span>
                {t('modeling_focus_source_hint')}
                {effectiveScope === 'project' && multiSource ? <><br />{t('modeling_project_canvas', { count: modelSources.length })}</> : null}
              </span>
            </TooltipContent>
          </Tooltip>
          {primarySourceId && !hideSemanticNavLink ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t('open_semantic_layer_full')}
                  onClick={() => router.push(semanticLayerStudioHref(primarySourceId, 'joins'))}
                >
                  <ExternalLink />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('open_semantic_layer_full')}</TooltipContent>
            </Tooltip>
          ) : null}
        </div>
      </div>

      {modelSources.map((ds) => (
        <DataSourceModelLoader
          key={ds.id}
          sourceId={ds.id}
          sourceName={ds.name}
          displayName={sourceDisplayNames[ds.id]}
          preferSourceNameForSingleTable={ds.type === 'file'}
          multiSource={multiSource}
          onLoaded={handleSourceLoaded}
        />
      ))}

      <div
        style={{
          flex: 1,
          minHeight: canvasMinHeight,
          position: 'relative',
          ...(compactEmbedded ? { display: 'flex', flexDirection: 'column' } : {}),
        }}
      >
        {isLoading ? (
          <div style={{ padding: 24, textAlign: 'center' }}>
            <Spinner className="size-4" />
          </div>
        ) : allTables.length === 0 ? (
          <Empty description={t('modeling_no_tables')} />
        ) : (
          <ERDCanvas
            dataSourceId={primarySourceId ?? 'no-source'}
            tables={allTables}
            relationships={allRelationships}
            onRelationshipSelect={handleRelationshipSelect}
            onConnectionCreate={handleConnectionCreate}
            selectedRelationshipId={effectiveSelectedRelId}
            onDetectRelationships={handleDetectRelationships}
            isDetectingRelationships={autoDetectMutation.isPending}
            compactToolbar={compactEmbedded}
            onRelationshipsChanged={onRelationshipsChanged}
          />
        )}
      </div>

      {showRelationshipTable && primarySourceId ? (
        compactEmbedded ? (
          <Accordion
            type="single"
            collapsible
            defaultValue={joinListDefaultOpen ? 'joins' : undefined}
            className="data-model-workbench__join-collapse"
          >
            <AccordionItem value="joins">
              <AccordionTrigger>{`${t('data_model_join_list')} (${joinListRelationships.length})`}</AccordionTrigger>
              <AccordionContent>
                <DataModelRelationships
                  dataSourceId={primarySourceId}
                  compact
                  relationships={joinListRelationships}
                  sourceLabelById={Object.fromEntries(eligibleSources.map((ds) => [ds.id, ds.name]))}
                  onChanged={onRelationshipsChanged}
                />
              </AccordionContent>
            </AccordionItem>
          </Accordion>
        ) : (
          <div>
            <strong style={{ display: 'block', marginBottom: 8 }}>
              {t('data_model_join_list')}
            </strong>
            <DataModelRelationships
              dataSourceId={primarySourceId}
              compact
              relationships={joinListRelationships}
              sourceLabelById={Object.fromEntries(eligibleSources.map((ds) => [ds.id, ds.name]))}
              onChanged={onRelationshipsChanged}
            />
          </div>
        )
      ) : null}
    </div>
    </AicserUi>
  );
}

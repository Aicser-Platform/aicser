import { create } from 'zustand';
import { devtools, persist } from 'zustand/middleware';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo } from 'react';
import * as api from '@/api/dataSources';
import { useProjectStore } from '@/stores/useProjectStore';
import {
  dataSourceKeys,
  isEnterpriseEdition,
  resolveDataSourceProjectId,
} from '@/hooks/dataSourceKeys';

const CHAT_DS_PREF_KEY = 'userPreferences';

export function getStoredDataSourcePreference(): { id: string | null; explicitlyCleared: boolean } {
  if (typeof window === 'undefined') return { id: null, explicitlyCleared: false };
  try {
    const raw = localStorage.getItem(CHAT_DS_PREF_KEY);
    if (!raw) return { id: null, explicitlyCleared: false };
    const prefs = JSON.parse(raw);
    if (!prefs || typeof prefs !== 'object') return { id: null, explicitlyCleared: false };
    return {
      id: typeof prefs.dataSourceId === 'string' && prefs.dataSourceId.trim() ? prefs.dataSourceId.trim() : null,
      explicitlyCleared: prefs.explicitlyClearedDataSource === true,
    };
  } catch {
    return { id: null, explicitlyCleared: false };
  }
}

export function persistSelectedDataSourceId(id: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    const raw = localStorage.getItem(CHAT_DS_PREF_KEY);
    const prefs = raw ? JSON.parse(raw) : {};
    if (!prefs || typeof prefs !== 'object') return;
    if (id && typeof id === 'string' && id.trim()) {
      prefs.dataSourceId = id.trim();
      prefs.explicitlyClearedDataSource = false;
    } else {
      delete prefs.dataSourceId;
      prefs.explicitlyClearedDataSource = true;
    }
    localStorage.setItem(CHAT_DS_PREF_KEY, JSON.stringify(prefs));
  } catch {
    /* ignore */
  }
}

// ── Types (kept here so api/ and hooks/ can import them) ──────────────────────

export interface SchemaInfo {
  tables?: Array<{
    name: string;
    schema?: string;
    description?: string;
    rowCount?: number | null;
    /** Set when the table is served from the lakehouse (pipeline-managed source) */
    layer?: 'silver' | 'gold';
    refreshed_at?: string | null;
    lake_object_id?: string | null;
    columns: Array<{
      name: string;
      type: string;
      nullable: boolean;
      primary_key?: boolean;
      unique?: boolean;
      foreign_key?: string;
      default?: unknown;
    }>;
  }>;
  /** Cube.js cube definitions */
  cubes?: unknown;
  /**
   * Where queries against this source are answered: "lakehouse" once an
   * enabled pipeline serves it (tables are its Silver/Gold output),
   * "lakehouse_pending" while that pipeline hasn't produced data yet.
   */
  served_from?: 'lakehouse' | 'lakehouse_pending';
  /** Named schema list (for multi-schema databases) */
  schemas?: string[];
  /** View definitions (optional, mirrors tables shape) */
  views?: Array<{
    name: string;
    schema?: string;
    columns?: Array<{ name: string; type: string; nullable?: boolean }>;
  }>;
  /** Whether this schema belongs to a knowledge-base data source */
  isKnowledgeBase?: boolean;
  database_info?: {
    name?: string;
    type?: string;
    host?: string;
    port?: number | string;
    username?: string;
  };
  warning?: string;
  raw?: unknown;
  error?: string | null;
}

export interface DataSource {
  id: string;
  name: string;
  type:
    | 'file'
    | 'database'
    | 'warehouse'
    | 'api'
    | 'cube'
    | 'google_sheets'
    | 'sample_duckdb'
    | 'knowledge_base';
  format?: string;
  db_type?: string;
  description?: string;
  connection_config?: Record<string, any>;
  connection_status?: 'connected' | 'failed' | 'unknown' | null;
  schema?: Record<string, any> | null;
  row_count?: number;
  size?: number;
  file_path?: string;
  original_filename?: string;
  sample_data?: any[];
  created_at?: string;
  updated_at?: string;
  last_accessed?: string;
  is_active?: boolean;
  project_id?: string;
  metadata?: Record<string, any>;
}

// ── Zustand UI state (schema cache lives here so it's shared across components)

/** Answered on their own, never together with other sources (linked_sources.py on the server). */
const ASKED_ALONE = new Set<string>(['knowledge_base', 'cube']);
/** The server's limit for one question. */
export const MAX_SOURCES_TOGETHER = 20;

interface DataSourceUIState {
  selectedId: string | null;
  /** Sources asked together with selectedId, in the order they were added. */
  extraIds: string[];
  /** Several sources can be selected here: set while Ask is open, on a plan that includes it. */
  canCombine: boolean;
  /** True right after the user explicitly cleared the selection (the
   * dropdown's own X button) — distinct from selectedId being null just
   * because nothing has loaded/selected yet. The auto-select-first effect
   * below needs this distinction: it's supposed to heal a stale/invalid
   * selection (e.g. after a project switch), not immediately undo a
   * deliberate "I want no source selected right now" action, which is
   * indistinguishable from a stale selection by selectedId alone. */
  explicitlyCleared: boolean;
  filterType: string | null;
  schemaCache: Record<string, SchemaInfo>;
  schemaLoading: boolean;
  /** This source alone (null: none). */
  select: (id: string | null) => void;
  /** These sources together; the first one leads. */
  selectMany: (ids: string[]) => void;
  setCanCombine: (can: boolean) => void;
  /** The selected source no longer exists here; unlike select(null), nobody chose this. */
  dropSelection: () => void;
  setFilter: (type: string | null) => void;
  setSchemaCache: (id: string, schema: SchemaInfo) => void;
  setSchemaLoading: (loading: boolean) => void;
}

const initialPref = getStoredDataSourcePreference();

export const useDataSourceStore = create<DataSourceUIState>()(
  devtools(
    persist(
      (set) => ({
        selectedId: initialPref.explicitlyCleared ? null : initialPref.id,
        explicitlyCleared: initialPref.explicitlyCleared,
        extraIds: [],
        canCombine: false,
        filterType: null,
        schemaCache: {},
        schemaLoading: false,
        select: (id) => {
          persistSelectedDataSourceId(id);
          set({ selectedId: id, extraIds: [], explicitlyCleared: id === null });
        },
        selectMany: (ids) => {
          const [first = null, ...rest] = [...new Set(ids)].slice(0, MAX_SOURCES_TOGETHER);
          persistSelectedDataSourceId(first);
          set({ selectedId: first, extraIds: rest, explicitlyCleared: first === null });
        },
        setCanCombine: (can) => set({ canCombine: can }),
        dropSelection: () => set({ selectedId: null, extraIds: [] }),
        setFilter: (type) => set({ filterType: type }),
        setSchemaCache: (id, schema) =>
          set((s) => ({ schemaCache: { ...s.schemaCache, [id]: schema } })),
        setSchemaLoading: (loading) => set({ schemaLoading: loading }),
      }),
      {
        name: 'datasource-ui-storage',
        partialize: (state) => ({
          selectedId: state.selectedId,
          extraIds: state.extraIds,
          explicitlyCleared: state.explicitlyCleared,
        }),
      }
    ),
    { name: 'DataSourceStore' }
  )
);

const loadingExtras = new Set<string>();

// ── Composite hook — bridges React Query data + Zustand UI state ──────────────
// EE components import this via `useDataSources` from '@/stores/useDataSourceStore'.

export function useDataSources() {
  const selectedId = useDataSourceStore((state) => state.selectedId);
  const explicitlyCleared = useDataSourceStore((state) => state.explicitlyCleared);
  const schemaCache = useDataSourceStore((state) => state.schemaCache);
  const extraIds = useDataSourceStore((state) => state.extraIds);
  const canCombine = useDataSourceStore((state) => state.canCombine);
  const setSelectedId = useDataSourceStore((state) => state.select);
  const selectMany = useDataSourceStore((state) => state.selectMany);
  const dropSelection = useDataSourceStore((state) => state.dropSelection);
  const setSchemaLoading = useDataSourceStore((state) => state.setSchemaLoading);
  const setSchemaCache = useDataSourceStore((state) => state.setSchemaCache);
  const schemaLoading = useDataSourceStore((state) => state.schemaLoading);
  const qc = useQueryClient();
  const currentProjectId = useProjectStore((state) => state.currentProjectId);
  const effectiveProjectId = useMemo(
    () => resolveDataSourceProjectId(undefined, currentProjectId, false),
    [currentProjectId]
  );

  const { data, isLoading, isFetched } = useQuery({
    queryKey: dataSourceKeys.list(effectiveProjectId ?? null),
    queryFn: () => api.listDataSources(effectiveProjectId),
    enabled: !isEnterpriseEdition || !!effectiveProjectId,
    select: (res) => res?.data_sources ?? [],
  });

  const dataSources: DataSource[] = data ?? [];

  // Everything a question reads. One that was deleted, or that this plan can't add, is left out.
  const selectedDataSourceIds = useMemo(() => {
    const extras = canCombine ? extraIds.filter((id) => data?.some((ds) => ds.id === id)) : [];
    return selectedId ? [selectedId, ...extras] : [];
  }, [selectedId, extraIds, canCombine, data]);

  // Auto-select a project data source when none is selected (or selection is stale after project switch).
  // Skipped right after the user explicitly cleared the selection (persisted across refreshes) —
  // otherwise this effect re-fires on the very next render or refresh (selectedId just went null)
  // and immediately re-selects the first source, making the clear button a no-op across refreshes.
  useEffect(() => {
    if (dataSources.length === 0) {
      // Only a loaded, empty list means it is gone, and that is never the person's own choice:
      // recording it as "cleared" left every later visit with no data source.
      if (selectedId && isFetched) dropSelection();
      return;
    }
    const storedPref = getStoredDataSourcePreference();
    if (explicitlyCleared || storedPref.explicitlyCleared) return;
    const stillValid = selectedId && dataSources.some((ds) => ds.id === selectedId);
    if (stillValid) return;
    const left = extraIds.filter((id) => dataSources.some((ds) => ds.id === id));
    if (selectedId && left.length) {
      selectMany(left); // the leading source is gone: the others stay selected
      return;
    }
    if (storedPref.id && dataSources.some((ds) => ds.id === storedPref.id)) {
      setSelectedId(storedPref.id);
      return;
    }
    const preferred =
      dataSources.find((ds) => ds.connection_status === 'connected') ?? dataSources[0];
    if (preferred?.id) {
      setSelectedId(preferred.id);
    }
  }, [dataSources, selectedId, extraIds, explicitlyCleared, setSelectedId, selectMany, dropSelection, isFetched]);

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.deleteDataSource(id),
    onSuccess: (_, deletedId) => {
      qc.invalidateQueries({ queryKey: dataSourceKeys.all });
      if (selectedId === deletedId) {
        setSelectedId(null);
        persistSelectedDataSourceId(null);
      }
    },
  });

  const fetchDataSourceSchema = useCallback(
    async (id: string) => {
      setSchemaLoading(true);
      try {
        const res = await api.getDataSourceSchema(id);
        setSchemaCache(id, {
          ...res.schema,
          served_from: res.served_from ?? res.schema?.served_from,
        });
      } finally {
        setSchemaLoading(false);
      }
    },
    [setSchemaLoading, setSchemaCache]
  );

  useEffect(() => {
    if (!selectedId || schemaCache[selectedId]) return;
    fetchDataSourceSchema(selectedId).catch((error) => {
      console.error('Failed to load data source schema:', error);
    });
  }, [selectedId, schemaCache, fetchDataSourceSchema]);

  useEffect(() => {
    for (const id of selectedDataSourceIds.slice(1)) {
      if (schemaCache[id] || loadingExtras.has(id)) continue; // several components use this hook at once
      loadingExtras.add(id);
      api
        .getDataSourceSchema(id)
        .then((res) =>
          setSchemaCache(id, { ...res.schema, served_from: res.served_from ?? res.schema?.served_from })
        )
        .catch((error) => console.error('Failed to load data source schema:', error))
        .finally(() => loadingExtras.delete(id));
    }
  }, [selectedDataSourceIds, schemaCache, setSchemaCache]);

  /** Add to what is selected. Where sources can't be asked together, the last one takes its place. */
  const addDataSources = useCallback(
    (ids: string[]) => {
      const { selectedId: first, extraIds: extras, canCombine: can } = useDataSourceStore.getState();
      const all = [...(first ? [first] : []), ...extras, ...ids];
      const alone = all.some((id) => ASKED_ALONE.has(dataSources.find((ds) => ds.id === id)?.type ?? ''));
      if (can && !alone) selectMany(all);
      else if (ids.length) setSelectedId(ids[ids.length - 1]);
    },
    [dataSources, selectMany, setSelectedId]
  );

  const removeDataSource = useCallback(
    (id: string) => {
      const { selectedId: first, extraIds: extras } = useDataSourceStore.getState();
      const left = [...(first ? [first] : []), ...extras].filter((other) => other !== id);
      if (left.length) selectMany(left);
      else setSelectedId(null);
    },
    [selectMany, setSelectedId]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleDataSourceCreated = (event: Event) => {
      const detail = (event as CustomEvent<DataSource>).detail;
      if (detail?.id) {
        // Listed at once: until the list is read again, a selected source missing from it looks deleted.
        qc.setQueryData<Awaited<ReturnType<typeof api.listDataSources>>>(
          dataSourceKeys.list(effectiveProjectId ?? null),
          (old) =>
            old?.data_sources && !old.data_sources.some((ds) => ds.id === detail.id)
              ? { ...old, data_sources: [detail, ...old.data_sources] }
              : old
        );
      }
      qc.invalidateQueries({ queryKey: dataSourceKeys.all });
      if (!detail?.id) return;

      addDataSources([detail.id]);
      if (detail.schema) {
        setSchemaCache(detail.id, detail.schema as SchemaInfo);
      }
      fetchDataSourceSchema(detail.id).catch((error) => {
        console.error('Failed to load created data source schema:', error);
      });
    };

    window.addEventListener('datasource-created', handleDataSourceCreated);
    return () => window.removeEventListener('datasource-created', handleDataSourceCreated);
  }, [qc, effectiveProjectId, addDataSources, setSchemaCache, fetchDataSourceSchema]);

  const dataSourceSchemas = new Map<string, SchemaInfo>(Object.entries(schemaCache));

  const getSelectedDataSource = useCallback(
    () => dataSources.find((ds) => ds.id === selectedId) ?? null,
    [dataSources, selectedId]
  );

  const refreshDataSources = useCallback(
    () => qc.invalidateQueries({ queryKey: dataSourceKeys.all }),
    [qc]
  );

  return {
    dataSources,
    selectedDataSourceId: selectedId,
    selectedDataSourceIds,
    canCombine,
    selectDataSources: selectMany,
    addDataSources,
    removeDataSource,
    dataSourceSchemas,
    getSelectedDataSource,
    selectDataSource: async (id: string | null) => {
      setSelectedId(id);
      persistSelectedDataSourceId(id);
      if (id && !schemaCache[id]) {
        await fetchDataSourceSchema(id);
      }
    },
    deleteDataSource: (id: string) => deleteMutation.mutateAsync(id),
    fetchDataSourceSchema,
    refreshDataSources,
    refreshSchemaForDataSource: fetchDataSourceSchema,
    isTestingConnection: false as boolean,
    schemaLoading,
    isLoading,
  };
}

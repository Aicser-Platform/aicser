import { createElement, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '@/api/dataSources';
import { useProjectStore } from '@/stores/useProjectStore';
import { getStoredDataSourcePreference, useDataSourceStore, useDataSources } from './useDataSourceStore';

describe('the selected data source', () => {
  beforeEach(() => localStorage.clear());

  it('losing it is not the person clearing it', () => {
    useDataSourceStore.getState().select('ds1');
    useDataSourceStore.getState().dropSelection();
    expect(useDataSourceStore.getState().selectedId).toBeNull();
    expect(getStoredDataSourcePreference().explicitlyCleared).toBe(false);
  });

  it('clearing it on purpose is remembered', () => {
    useDataSourceStore.getState().select(null);
    expect(getStoredDataSourcePreference().explicitlyCleared).toBe(true);
  });
});

describe('several data sources selected together', () => {
  const sources = ['borrowers', 'loans', 'codes', 'policies'].map((id) => ({
    id,
    name: id,
    type: id === 'policies' ? 'knowledge_base' : 'file',
  }));

  const open = async () => {
    vi.spyOn(api, 'listDataSources').mockResolvedValue({ data_sources: sources } as never);
    vi.spyOn(api, 'getDataSourceSchema').mockResolvedValue({ schema: { tables: [] } } as never);
    useProjectStore.setState({ currentProjectId: 'p1' } as never);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => createElement(QueryClientProvider, { client }, children);
    const hook = renderHook(() => useDataSources(), { wrapper });
    await waitFor(() => expect(hook.result.current.dataSources).toHaveLength(4));
    return hook.result;
  };

  beforeEach(() => {
    localStorage.clear();
    useDataSourceStore.setState({ canCombine: true });
    useDataSourceStore.getState().select('borrowers');
  });
  afterEach(() => vi.restoreAllMocks());

  it('adding appends, removing the first keeps the rest', async () => {
    const result = await open();
    act(() => result.current.addDataSources(['loans']));
    act(() => result.current.addDataSources(['codes', 'loans']));
    expect(result.current.selectedDataSourceIds).toEqual(['borrowers', 'loans', 'codes']);
    act(() => result.current.removeDataSource('borrowers'));
    expect(result.current.selectedDataSourceIds).toEqual(['loans', 'codes']);
  });

  it('a new source joins the selection, and picking one alone replaces it', async () => {
    const result = await open();
    // The list is read again only after a while, with the uploaded files in it.
    const made = ['fx', 'lenders'].map((id) => ({ id, name: id, type: 'file' }));
    vi.mocked(api.listDataSources).mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 30));
      return { data_sources: [...made, ...sources] } as never;
    });
    act(() => {
      for (const detail of made) window.dispatchEvent(new CustomEvent('datasource-created', { detail }));
    });
    await act(() => new Promise((r) => setTimeout(r, 80)));
    expect(result.current.selectedDataSourceIds).toEqual(['borrowers', 'fx', 'lenders']);
    await act(() => result.current.selectDataSource('codes'));
    expect(result.current.selectedDataSourceIds).toEqual(['codes']);
  });

  it('documents are asked on their own', async () => {
    const result = await open();
    act(() => result.current.addDataSources(['policies']));
    expect(result.current.selectedDataSourceIds).toEqual(['policies']);
    act(() => result.current.addDataSources(['loans']));
    expect(result.current.selectedDataSourceIds).toEqual(['loans']);
  });

  it('where sources cannot be combined, choosing another swaps it', async () => {
    useDataSourceStore.setState({ canCombine: false });
    const result = await open();
    act(() => result.current.addDataSources(['loans']));
    expect(result.current.selectedDataSourceIds).toEqual(['loans']);
  });

  it('a deleted source leaves the selection', async () => {
    useDataSourceStore.getState().selectMany(['deleted', 'loans', 'also-deleted', 'codes']);
    const result = await open();
    await waitFor(() => expect(result.current.selectedDataSourceIds).toEqual(['loans', 'codes']));
  });
});

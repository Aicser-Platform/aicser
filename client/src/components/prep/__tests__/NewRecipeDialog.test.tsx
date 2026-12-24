import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const dict: Record<string, string> = {
  new_recipe: 'New recipe',
  new_recipe_subtitle: 'Pick a source and name your recipe.',
  field_source: 'Source',
  field_source_placeholder: 'Choose a source',
  field_name: 'Name',
  field_name_placeholder: 'Recipe name',
  cancel: 'Cancel',
  create_and_open: 'Create and open',
  title: 'Prepare',
  description: 'Clean and shape data',
  pick_project: 'Pick a project',
};

vi.mock('next-intl', () => ({
  useTranslations: (ns?: string) => {
    const resolve = (key: string) => {
      const full = ns ? `${ns}.${key}` : key;
      return full.startsWith('prepare.') ? full.slice('prepare.'.length) : full;
    };
    const fn = (key: string) => dict[resolve(key)] ?? key;
    fn.has = (key: string) => resolve(key) in dict;
    return fn;
  },
}));
vi.mock('@/utils/api', () => ({
  ApiError: class ApiError extends Error {},
  fetchApi: vi.fn(),
  API_BASE_URL: 'http://localhost:8000',
}));
vi.mock('@/lib/desktop/router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
  useNavigate: () => vi.fn(),
}));
vi.mock('@/lib/desktop/dataSources', () => ({
  useDataSources: () => ({ data: [] }),
}));
vi.mock('@/lib/desktop/workspace', () => ({
  useWorkspace: () => ({ project: { id: 'p1', name: 'Project 1' } }),
}));
vi.mock('@/api/prep', () => ({
  createRecipe: vi.fn(),
  listCleanCopies: vi.fn(() => Promise.resolve([])),
  listRecipes: vi.fn(() => Promise.resolve([])),
  listSourceTables: vi.fn(() => Promise.resolve([])),
}));

import { PrepI18n } from '@/lib/prep/i18n';
import { PreparePage } from '../PreparePage';

describe('PreparePage NewRecipeDialog validation', () => {
  it('shows translated validation messages instead of raw i18n keys on empty submit', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <PrepI18n>
          <PreparePage />
        </PrepI18n>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /New recipe/i }));
    fireEvent.click(screen.getByRole('button', { name: /Create and open/i }));

    await waitFor(() => {
      expect(screen.getByText('Choose a source')).toBeTruthy();
      expect(screen.getByText('Recipe name')).toBeTruthy();
    });
    expect(screen.queryByText('prepare.field_source_placeholder')).toBeNull();
  });
});

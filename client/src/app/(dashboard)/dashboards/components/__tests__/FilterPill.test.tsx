import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import enMessages from '@/messages/en.json';
import type { DashboardFilter } from '@/types/dashboard';
import type { RuntimeFilter } from '../../utils/filterOperators';
import { FilterPill } from '../FilterPill';

const opts = (...values: string[]) => values.map((v) => ({ label: v, value: v }));

function view(
  filter: Partial<DashboardFilter>,
  options: { label: string; value: string }[],
  runtimeFilters: RuntimeFilter[] = [],
  extra: { onRemove?: () => void; onEdit?: () => void } = {}
) {
  const onChange = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={enMessages} timeZone="UTC">
      <FilterPill
        filter={{ id: '1', name: 'Province', field: 'province', type: 'dropdown', ...filter } as DashboardFilter}
        runtimeFilters={runtimeFilters}
        onChange={onChange}
        options={options}
        loading={false}
        failed={false}
        onRetry={() => {}}
        {...extra}
      />
    </NextIntlClientProvider>
  );
  return onChange;
}

describe('FilterPill', () => {
  const other: RuntimeFilter = { field: 'status', operator: '=', value: 'Active', type: 'simple' };

  it('says All until something is picked, and keeps the other filters when it is', () => {
    const onChange = view({}, opts('Kampot', 'Kep'), [other]);
    fireEvent.click(screen.getByRole('button', { name: /Province: ?All/ }));
    fireEvent.click(screen.getByRole('option', { name: 'Kep' }));
    expect(onChange).toHaveBeenCalledWith([other, { field: 'province', operator: '=', value: 'Kep', type: 'simple' }]);
  });

  it('adds and removes values of a multi-select', () => {
    const onChange = view({ type: 'checkbox' }, opts('Kampot', 'Kep'), [
      { field: 'province', operator: 'in', value: ['Kampot'], type: 'simple' },
    ]);
    fireEvent.click(screen.getByRole('button', { name: /Province: ?Kampot/ }));
    fireEvent.click(screen.getByRole('option', { name: 'Kep' }));
    expect(onChange).toHaveBeenLastCalledWith([
      { field: 'province', operator: 'in', value: ['Kampot', 'Kep'], type: 'simple' },
    ]);
    fireEvent.click(screen.getByRole('option', { name: 'Kampot' }));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it('shows years side by side; the picked one turns off again', () => {
    const onChange = view({ name: 'Year', field: 'year' }, opts('2026', '2024', '2025'), [
      { field: 'year', operator: '=', value: '2025', type: 'simple' },
    ]);
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['2024', '2025', '2026']);
    expect(screen.getByRole('button', { name: '2025' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: '2025' }));
    expect(onChange).toHaveBeenCalledWith([]);
  });

  it('can only be removed while editing', () => {
    const onRemove = vi.fn();
    view({}, opts('Kep'), [], { onRemove });
    fireEvent.click(screen.getByRole('button', { name: 'Remove: Province' }));
    expect(onRemove).toHaveBeenCalledOnce();
  });

  it('a filter saved without a column is shown to its author, not to viewers', () => {
    view({ field: '' }, []);
    expect(screen.queryByRole('button')).toBeNull();
    const onEdit = vi.fn();
    view({ field: '' }, [], [], { onEdit });
    fireEvent.click(screen.getByRole('button', { name: /choose a column/ }));
    expect(onEdit).toHaveBeenCalledOnce();
  });
});

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DataSourcesEmptyState } from '../_components/DataSourcesEmptyState';

const onClearFilters = vi.fn();

describe('DataSourcesEmptyState', () => {
  it('renders both connect and upload actions when empty and triggers callbacks', () => {
    const onConnect = vi.fn();
    const onUpload = vi.fn();

    render(
      <DataSourcesEmptyState
        isFiltered={false}
        canManage={true}
        canAddDataSource={true}
        filteredMessage="No matches"
        emptyDescription="Connect a database or upload a file."
        connectLabel="Connect data"
        uploadLabel="Upload file"
        onConnect={onConnect}
        onUpload={onUpload}
        onClearFilters={onClearFilters}
        clearLabel="Clear search"
      />,
    );

    expect(screen.getByText('Connect a database or upload a file.')).toBeTruthy();
    const connectBtn = screen.getByRole('button', { name: 'Connect data' });
    const uploadBtn = screen.getByRole('button', { name: 'Upload file' });

    fireEvent.click(connectBtn);
    expect(onConnect).toHaveBeenCalledTimes(1);

    fireEvent.click(uploadBtn);
    expect(onUpload).toHaveBeenCalledTimes(1);
  });

  it('hides actions when filtered', () => {
    render(
      <DataSourcesEmptyState
        isFiltered={true}
        canManage={true}
        canAddDataSource={true}
        filteredMessage="No matches"
        emptyDescription="Connect a database or upload a file."
        connectLabel="Connect data"
        uploadLabel="Upload file"
        onConnect={vi.fn()}
        onUpload={vi.fn()}
        onClearFilters={onClearFilters}
        clearLabel="Clear search"
      />,
    );

    expect(screen.getByText('No matches')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Connect data' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Upload file' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(onClearFilters).toHaveBeenCalledTimes(1);
  });
});

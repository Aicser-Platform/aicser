import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, vars?: Record<string, string>) =>
    vars ? `${key}:${JSON.stringify(vars)}` : key,
}));

import { OfficeListPage } from '../OfficeListPage';

describe('OfficeListPage drag-and-drop', () => {
  it('calls onDropWrongFile when a non-matching file is dropped', () => {
    const onImport = vi.fn();
    const onDropWrongFile = vi.fn();

    const { container } = render(
      <OfficeListPage
        fileType="sheet"
        title="Sheets"
        noun="sheet"
        importLabel="Import .xlsx"
        newLabel="New sheet"
        onImport={onImport}
        onNew={vi.fn()}
        acceptedExtensions={['.xlsx', '.xlsm']}
        extensionLabel=".xlsx"
        onDropWrongFile={onDropWrongFile}
        search=""
        onSearchChange={vi.fn()}
        searchPlaceholder="Search sheets"
        isEmpty
        emptyState={<div>Empty</div>}
      >
        <div />
      </OfficeListPage>,
    );

    const dropTarget = container.firstElementChild as HTMLElement;
    const wrongFile = new File(['hello'], 'notes.txt', { type: 'text/plain' });

    fireEvent.drop(dropTarget, {
      dataTransfer: {
        types: ['Files'],
        files: [wrongFile],
      },
    });

    expect(onImport).not.toHaveBeenCalled();
    expect(onDropWrongFile).toHaveBeenCalledWith('.xlsx');
  });

  it('calls onImport with the dropped .xlsx file', () => {
    const onImport = vi.fn();
    const onDropWrongFile = vi.fn();

    const { container } = render(
      <OfficeListPage
        fileType="sheet"
        title="Sheets"
        noun="sheet"
        importLabel="Import .xlsx"
        newLabel="New sheet"
        onImport={onImport}
        onNew={vi.fn()}
        acceptedExtensions={['.xlsx', '.xlsm']}
        extensionLabel=".xlsx"
        onDropWrongFile={onDropWrongFile}
        search=""
        onSearchChange={vi.fn()}
        searchPlaceholder="Search sheets"
        isEmpty
        emptyState={<div>Empty</div>}
      >
        <div />
      </OfficeListPage>,
    );

    const dropTarget = container.firstElementChild as HTMLElement;
    const xlsxFile = new File(['xlsx'], 'budget.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });

    fireEvent.drop(dropTarget, {
      dataTransfer: {
        types: ['Files'],
        files: [xlsxFile],
      },
    });

    expect(onDropWrongFile).not.toHaveBeenCalled();
    expect(onImport).toHaveBeenCalledWith(xlsxFile);
  });
});

'use client';

import React from 'react';
import { Plus, Upload } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { DashboardPageEmpty } from '@/components/layout/DashboardPageShell';

interface DataSourcesEmptyStateProps {
  isFiltered: boolean;
  canManage: boolean;
  canAddDataSource: boolean;
  filteredMessage: string;
  emptyDescription: string;
  connectLabel: string;
  uploadLabel: string;
  onConnect: () => void;
  onUpload: () => void;
  onClearFilters: () => void;
  clearLabel: string;
}

export function DataSourcesEmptyState({
  isFiltered,
  canManage,
  canAddDataSource,
  filteredMessage,
  emptyDescription,
  connectLabel,
  uploadLabel,
  onConnect,
  onUpload,
  onClearFilters,
  clearLabel,
}: DataSourcesEmptyStateProps) {
  return (
    <DashboardPageEmpty
      variant={isFiltered ? 'search' : 'empty'}
      onClearSearch={onClearFilters}
      clearSearchLabel={clearLabel}
      description={isFiltered ? filteredMessage : emptyDescription}
      action={
        !isFiltered && canManage ? (
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button onClick={onConnect} disabled={!canAddDataSource}>
              <Plus />
              {connectLabel}
            </Button>
            <Button variant="outline" onClick={onUpload} disabled={!canAddDataSource}>
              <Upload />
              {uploadLabel}
            </Button>
          </div>
        ) : undefined
      }
    />
  );
}

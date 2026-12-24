'use client';

import { type ReactNode, useState } from 'react';
import { Info, Plus, Search, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Input } from '@/components/aicser-ui/input';
import { Skeleton } from '@/components/aicser-ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { FILE_TYPES, type FileType } from '@/lib/office/fileTypes';

export interface OfficeListPageProps {
  fileType: FileType;
  title: string;
  subtitle?: string;
  noun: string;
  headerActions?: ReactNode;
  importLabel: string;
  newLabel: string;
  onImport: (file?: File) => void;
  onNew: () => void;
  importDisabled?: boolean;
  newDisabled?: boolean;
  acceptedExtensions: string[];
  extensionLabel: string;
  onDropWrongFile?: (extensionLabel: string) => void;
  templates?: ReactNode;
  search: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder: string;
  searchDisabled?: boolean;
  toolbar?: ReactNode;
  afterSearch?: ReactNode;
  loading?: boolean;
  error?: ReactNode;
  isEmpty?: boolean;
  emptyState: ReactNode;
  children: ReactNode;
}

export function OfficeListPage({
  fileType,
  title,
  subtitle,
  noun,
  headerActions,
  importLabel,
  newLabel,
  onImport,
  onNew,
  importDisabled,
  newDisabled,
  acceptedExtensions,
  extensionLabel,
  onDropWrongFile,
  templates,
  search,
  onSearchChange,
  searchPlaceholder,
  searchDisabled,
  toolbar,
  afterSearch,
  loading,
  error,
  isEmpty,
  emptyState,
  children,
}: Readonly<OfficeListPageProps>) {
  const t = useTranslations('office_files');
  const { icon: Icon, text: iconColor } = FILE_TYPES[fileType];
  const [dragging, setDragging] = useState(false);

  return (
    <div
      className="h-full overflow-y-auto bg-background text-foreground"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const file = Array.from(e.dataTransfer.files).find((f) =>
          acceptedExtensions.some((ext) => f.name.toLowerCase().endsWith(ext.toLowerCase())),
        );
        if (file) onImport(file);
        else if (e.dataTransfer.files.length) onDropWrongFile?.(extensionLabel);
      }}
    >
      <AicserUi>
        <div className="flex w-full flex-col gap-5 p-4 sm:p-6">
          <header className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Icon className={`size-6 ${iconColor}`} aria-hidden="true" />
              <h1 className="m-0 text-xl font-semibold text-foreground">{title}</h1>
              {subtitle ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      className="inline-flex size-5 items-center justify-center rounded-full border-0 bg-transparent p-0 text-muted-foreground hover:text-foreground"
                      aria-label={subtitle}
                    >
                      <Info className="size-4" aria-hidden="true" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>{subtitle}</TooltipContent>
                </Tooltip>
              ) : null}
            </div>
            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
              {headerActions}
              <Button className="flex-1 sm:flex-none" variant="outline" onClick={() => onImport(undefined)} disabled={importDisabled}>
                <Upload /> {importLabel}
              </Button>
              <Button className="flex-1 sm:flex-none" onClick={onNew} disabled={newDisabled}>
                <Plus /> {newLabel}
              </Button>
            </div>
          </header>

          {templates}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative min-w-64 flex-1 sm:max-w-sm">
              <Search
                className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                aria-label={searchPlaceholder}
                placeholder={searchPlaceholder}
                className="pl-8"
                value={search}
                disabled={searchDisabled}
                onChange={(e) => onSearchChange(e.target.value)}
              />
            </div>
            {toolbar}
          </div>

          {afterSearch}

          {dragging ? (
            <p
              role="status"
              className="m-0 rounded-lg border-2 border-dashed border-ring p-6 text-center text-sm text-muted-foreground"
            >
              {t('drop_hint', { extension: extensionLabel, noun })}
            </p>
          ) : null}

          {loading ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-24" />
              ))}
            </div>
          ) : error ? (
            error
          ) : isEmpty ? (
            emptyState
          ) : (
            children
          )}
        </div>
      </AicserUi>
    </div>
  );
}

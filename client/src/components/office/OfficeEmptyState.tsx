'use client';

import type { ReactNode } from 'react';
import { Plus, Upload } from 'lucide-react';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Empty } from '@/components/aicser-ui/empty';
import { FILE_TYPES, type FileType } from '@/lib/office/fileTypes';

export interface OfficeEmptyStateProps {
  fileType: FileType;
  title: string;
  description?: string;
  importLabel: string;
  newLabel: string;
  onImport: () => void;
  onNew: () => void;
  importDisabled?: boolean;
  newDisabled?: boolean;
  dropHint?: ReactNode;
}

export function OfficeEmptyState({
  fileType,
  title,
  description,
  importLabel,
  newLabel,
  onImport,
  onNew,
  importDisabled,
  newDisabled,
  dropHint,
}: Readonly<OfficeEmptyStateProps>) {
  const { icon: Icon, text: iconColor } = FILE_TYPES[fileType];

  return (
    <AicserUi>
      <Card>
        <CardContent className="py-4">
          <Empty
            icon={<Icon className={`size-5 ${iconColor}`} aria-hidden="true" />}
            title={title}
            description={description}
            action={
              <div className="flex flex-wrap justify-center gap-2">
                <Button variant="outline" onClick={onImport} disabled={importDisabled}>
                  <Upload /> {importLabel}
                </Button>
                <Button onClick={onNew} disabled={newDisabled}>
                  <Plus /> {newLabel}
                </Button>
              </div>
            }
          />
          {dropHint ? <p className="m-0 mt-2 text-center text-xs text-muted-foreground">{dropHint}</p> : null}
        </CardContent>
      </Card>
    </AicserUi>
  );
}

'use client';

import React from 'react';
import { Button } from '@/components/aicser-ui/button';
import { Empty } from '@/components/aicser-ui/empty';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';

export type HistoryEntry = {
  id: string;
  title: string;
  detail?: React.ReactNode;
  disabled?: boolean;
  /** Anything beside Put back (e.g. delete a saved snapshot). */
  extra?: React.ReactNode;
};

/** The one way a list of earlier versions looks, for dashboards, charts and alerts. */
export function HistoryList({ entries, loading, restoreLabel, emptyLabel, restoringId, onRestore }: {
  entries: HistoryEntry[];
  loading?: boolean;
  restoreLabel: string;
  emptyLabel: string;
  restoringId?: string | null;
  onRestore: (id: string) => void;
}) {
  if (!loading && entries.length === 0) {
    return (
      <AicserUi>
        <Empty description={emptyLabel} />
      </AicserUi>
    );
  }
  return (
    <AicserUi>
      <div className="relative">
        {loading ? (
          <div className="flex justify-center py-6">
            <Spinner />
          </div>
        ) : null}
        <ul className="m-0 list-none divide-y p-0">
          {entries.map((e) => (
            <li key={e.id} className="flex items-start justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="m-0 truncate font-medium" title={e.title}>{e.title}</p>
                {e.detail ? <div className="text-sm text-muted-foreground">{e.detail}</div> : null}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={e.disabled || restoringId === e.id}
                  onClick={() => onRestore(e.id)}
                >
                  {restoringId === e.id ? <Spinner /> : null}
                  {restoreLabel}
                </Button>
                {e.extra}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </AicserUi>
  );
}

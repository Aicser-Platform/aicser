'use client';

import React from 'react';
import { Search, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Input } from '@/components/aicser-ui/input';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Segmented } from '@/components/aicser-ui/segmented';
import { useUiText } from '@/lib/i18n/uiText';

export type AssetScope = 'all' | 'mine' | 'shared';

type Filterable = { title: string; description?: string | null; is_owner?: boolean };

/** Items matching the search (title or description) and the owner filter. */
export function filterAssets<T extends Filterable>(items: T[], query: string, scope: AssetScope): T[] {
  const q = query.trim().toLowerCase();
  return items.filter((it) => {
    if (scope === 'mine' && !it.is_owner) return false;
    if (scope === 'shared' && it.is_owner) return false;
    return !q || it.title.toLowerCase().includes(q) || (it.description || '').toLowerCase().includes(q);
  });
}

/**
 * Search plus "All / Mine / Shared with me" for a library of project assets (notebooks, sheets),
 * the way Hex and Mode list work in a project.
 */
export function AssetFilterBar({
  query, onQuery, scope, onScope, placeholder, leading,
}: {
  query: string;
  onQuery: (q: string) => void;
  scope: AssetScope;
  onScope: (s: AssetScope) => void;
  placeholder: string;
  /** Shown first, e.g. the folder filter. */
  leading?: React.ReactNode;
}) {
  const uiText = useUiText();
  const t = useTranslations('asset_filter');
  return (
    <AicserUi>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        {leading}
        <div className="relative min-w-[240px] max-w-[360px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            placeholder={placeholder}
            aria-label={placeholder}
            className="px-8"
          />
          {query ? (
            <button
              type="button"
              className="absolute top-1/2 right-2 -translate-y-1/2 border-0 bg-transparent p-0 text-muted-foreground"
              aria-label={uiText("Clear")}
              onClick={() => onQuery('')}
            >
              <X className="size-3.5" />
            </button>
          ) : null}
        </div>
        <Segmented<AssetScope>
          label={`${t('all')} / ${t('mine')} / ${t('shared')}`}
          value={scope}
          onChange={onScope}
          options={[
            { value: 'all', label: t('all') },
            { value: 'mine', label: t('mine') },
            { value: 'shared', label: t('shared') },
          ]}
        />
      </div>
    </AicserUi>
  );
}

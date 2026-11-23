'use client';

import React from 'react';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { Combobox } from '@/components/aicser-ui/combobox';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { fetchApi } from '@/utils/api';
import { savedQueriesPath } from '@/utils/savedQueriesPath';
import { PpLabel } from './PpLabel';
import { dialog } from '@/lib/ui/dialog';

type SavedQuery = {
  id: string | number;
  name: string;
  sql?: string;
  description?: string;
  metadata?: Record<string, unknown>;
};

type Props = {
  value?: string | number;
  onChange: (queryId: string | undefined, snapshot?: SavedQuery) => void;
  disabled?: boolean;
  /** Optional action rendered next to the label (e.g. Write custom SQL icon). */
  labelExtra?: React.ReactNode;
};

/** Picker only — SQL edit lives in SavedQuerySqlEditor. */
export function SavedQueryPicker({ value, onChange, disabled, labelExtra }: Props) {
  const t = useTranslations('dashboards');
  const [queries, setQueries] = React.useState<SavedQuery[]>([]);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    setLoading(true);
    fetchApi(savedQueriesPath())
      .then((res: { items?: SavedQuery[]; saved_queries?: SavedQuery[] }) => {
        const list = res?.items || res?.saved_queries || (Array.isArray(res) ? res : []);
        setQueries(list as SavedQuery[]);
      })
      .catch(() => setQueries([]))
      .finally(() => setLoading(false));
  }, []);

  const valueStr = value != null && value !== '' ? String(value) : undefined;

  const clear = () => {
    if (!valueStr) {
      onChange(undefined, undefined);
      return;
    }
    dialog.confirm({
      title: t('switch_to_table_title'),
      content: t('unbind_saved_query_body'),
      okText: t('switch_to_table_ok'),
      okButtonProps: { danger: true },
      cancelText: t('switch_to_table_cancel'),
      onOk: () => onChange(undefined, undefined),
    });
  };

  return (
    <AicserUi>
      <div className="mb-1">
        <div className="pp-label-with-extra">
          <PpLabel>{t('saved_query_label')}</PpLabel>
          {labelExtra ? <div className="pp-label-extra">{labelExtra}</div> : null}
        </div>
        <div className="flex items-center gap-1">
          <div className="min-w-0 flex-1">
            <Combobox
              disabled={disabled || loading}
              placeholder={t('saved_query_placeholder')}
              searchPlaceholder={t('saved_query_placeholder')}
              value={valueStr ?? ''}
              options={queries.map((q) => ({ value: String(q.id), label: q.name }))}
              onChange={(id) => {
                const found = queries.find((q) => String(q.id) === String(id));
                onChange(String(id), found);
              }}
            />
          </div>
          {loading ? <Spinner /> : null}
          {valueStr ? (
            <Button type="button" variant="ghost" size="icon-sm" disabled={disabled} aria-label={t('switch_to_table_title')} onClick={clear}>
              <X />
            </Button>
          ) : null}
        </div>
      </div>
    </AicserUi>
  );
}

export default SavedQueryPicker;

'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { FunctionSquare, Plus, Trash2 } from 'lucide-react';
import { notify } from '@/lib/ui/notify';
import { useTranslations } from 'next-intl';
import { createCalcField, deleteCalcField, listCalcFields, type CalcField } from '@/api/calcFields';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Empty } from '@/components/aicser-ui/empty';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { CalcFieldBuilderModal } from './CalcFieldBuilderModal';
import { plainError } from '@/lib/ui/plainError';

type Props = {
  dataSourceId: string;
  canEdit?: boolean;
  columnOptions?: { label: string; value: string; type?: string }[];
  onInsert?: (field: CalcField) => void;
  onChanged?: () => void;
};

export function CalcFieldsPanel({
  dataSourceId,
  canEdit = true,
  columnOptions = [],
  onInsert,
  onChanged,
}: Props) {
  const t = useTranslations('schema_explorer');
  const message = notify;
  const [fields, setFields] = useState<CalcField[]>([]);
  const [loading, setLoading] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);

  const load = useCallback(async () => {
    if (!dataSourceId) return;
    setLoading(true);
    try {
      setFields(await listCalcFields(dataSourceId));
    } catch {
      setFields([]);
    } finally {
      setLoading(false);
    }
  }, [dataSourceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => setModalOpen(true);

  const save = async (payload: { name: string; expression: string; description: string }) => {
    try {
      await createCalcField(dataSourceId, payload);
      message.success(t('calc_save_ok'));
      setModalOpen(false);
      await load();
      onChanged?.();
    } catch (e) {
      message.error(plainError(e, t('calc_save_failed')));
    }
  };

  const remove = async (field: CalcField) => {
    try {
      await deleteCalcField(dataSourceId, field.id);
      await load();
      onChanged?.();
    } catch (e) {
      message.error(plainError(e, t('calc_delete_failed')));
    }
  };

  return (
    <AicserUi>
      <div className="calc-fields-panel">
        <p className="mb-2 block text-xs text-muted-foreground">{t('calc_tab_hint')}</p>
        {canEdit ? (
          <Button variant="outline" size="sm" className="mb-2 w-full border-dashed" onClick={openCreate}>
            <Plus />
            {t('calc_modal_title')}
          </Button>
        ) : null}
        {loading ? (
          <p className="text-sm text-muted-foreground">{t('loading_schema')}</p>
        ) : fields.length === 0 ? (
          <Empty description={t('calc_empty')} />
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {fields.map((item) => (
              <li key={item.id} className="flex items-start justify-between gap-2 border-b py-2">
                <span className="flex min-w-0 items-start gap-2">
                  <FunctionSquare className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                  <span className="min-w-0">
                    <button type="button" className="calc-fields-panel__name" onClick={() => onInsert?.(item)}>
                      {item.name}
                    </button>
                    <span className="mt-0.5 block truncate font-mono text-[11px] text-muted-foreground">{item.expression}</span>
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  {onInsert ? (
                    <Button variant="link" size="sm" onClick={() => onInsert(item)}>
                      {t('calc_insert')}
                    </Button>
                  ) : null}
                  {canEdit ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t('calc_modal_delete')}
                          onClick={() => void remove(item)}
                        >
                          <Trash2 />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{t('calc_modal_delete')}</TooltipContent>
                    </Tooltip>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        )}

        <CalcFieldBuilderModal
          open={modalOpen}
          columnOptions={columnOptions}
          onCancel={() => setModalOpen(false)}
          onSave={(p) => void save(p)}
        />
      </div>
    </AicserUi>
  );
}

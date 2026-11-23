'use client';

import React, { useState } from 'react';
import { Plus, Settings } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import type { DashboardFilter } from '@/types/dashboard';
import shortid from 'shortid';

type Props = {
  filters: DashboardFilter[];
  dataSourceOptions: { value: string; label: string }[];
  tableOptionsBySource?: Record<string, { value: string; label: string }[]>;
  widgetScopeOptions?: { value: string; label: string }[];
  onSave: (filters: DashboardFilter[]) => Promise<void>;
  externalOpen?: boolean;
  onExternalOpenChange?: (open: boolean) => void;
  showTrigger?: boolean;
  modalTitle?: string;
};

export function GlobalFiltersEditor({
  filters,
  dataSourceOptions,
  tableOptionsBySource = {},
  widgetScopeOptions = [],
  onSave,
  externalOpen,
  onExternalOpenChange,
  showTrigger = true,
  modalTitle,
}: Props) {
  const t = useTranslations('dashboards');
  const tCommon = useTranslations('common');
  const [internalOpen, setInternalOpen] = useState(false);
  const open = externalOpen ?? internalOpen;
  const setOpen = onExternalOpenChange ?? setInternalOpen;
  const [draft, setDraft] = useState<DashboardFilter[]>(filters);
  const [saving, setSaving] = useState(false);

  const openEditor = () => {
    setDraft(filters.length ? [...filters] : []);
    setOpen(true);
  };

  const addFilter = () => {
    setDraft((prev) => [
      ...prev,
      {
        id: shortid.generate(),
        name: t('new_filter_default'),
        type: 'dropdown',
        field: '',
        isGlobal: true,
        ...(dataSourceOptions[0]?.value ? { dataSourceId: dataSourceOptions[0].value } : {}),
      },
    ]);
  };

  const updateAt = (idx: number, patch: Partial<DashboardFilter>) => {
    setDraft((prev) => prev.map((f, i) => (i === idx ? { ...f, ...patch } : f)));
  };

  const removeAt = (idx: number) => setDraft((prev) => prev.filter((_, i) => i !== idx));

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave(draft.filter((f) => f.field?.trim()));
      setOpen(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <AicserUi>
      {showTrigger && (
        <span className="inline-flex items-center">
          <Button size="sm" variant="outline" onClick={openEditor}>
            <Settings />
            {t('manage_filters')}
          </Button>
          {filters.length > 0 && (
            <Badge className="ml-1">
              {filters.length}
            </Badge>
          )}
        </span>
      )}
      <Dialog open={open} onOpenChange={(next) => { if (!next) setOpen(false); }}>
        <DialogContent className="sm:max-w-[720px]">
          <DialogHeader>
            <DialogTitle>{modalTitle || t('manage_filters')}</DialogTitle>
          </DialogHeader>
          <div className="flex max-h-[60vh] flex-col gap-3 overflow-y-auto">
            {draft.map((f, idx) => {
              const tables = f.dataSourceId ? tableOptionsBySource[f.dataSourceId] || [] : [];
              return (
                <div key={f.id || idx} className="flex flex-wrap items-start gap-2">
                  <Input
                    placeholder={t('filter_name_placeholder')}
                    aria-label={t('filter_name_placeholder')}
                    value={f.name}
                    onChange={(e) => updateAt(idx, { name: e.target.value })}
                    className="w-[110px]"
                  />
                  <Input
                    placeholder={t('filter_field_placeholder')}
                    aria-label={t('filter_field_placeholder')}
                    value={f.field}
                    onChange={(e) => updateAt(idx, { field: e.target.value })}
                    className="w-[110px]"
                  />
                  <NativeSelect
                    aria-label={t('filter_type_dropdown')}
                    className="w-[110px]"
                    value={f.type}
                    onChange={(e) => updateAt(idx, { type: e.target.value as DashboardFilter['type'] })}
                  >
                    <NativeSelectOption value="dropdown">{t('filter_type_dropdown')}</NativeSelectOption>
                    <NativeSelectOption value="checkbox">{t('filter_type_checkbox')}</NativeSelectOption>
                    <NativeSelectOption value="dateRange">{t('filter_type_date')}</NativeSelectOption>
                    <NativeSelectOption value="search">{t('filter_type_search')}</NativeSelectOption>
                  </NativeSelect>
                  {dataSourceOptions.length > 0 && (
                    <NativeSelect
                      aria-label={t('data_source')}
                      className="w-[130px]"
                      value={f.dataSourceId ?? ''}
                      onChange={(e) => updateAt(idx, { dataSourceId: e.target.value || undefined, tableName: undefined })}
                    >
                      <NativeSelectOption value="">{t('data_source')}</NativeSelectOption>
                      {dataSourceOptions.map((o) => (
                        <NativeSelectOption key={o.value} value={o.value}>{o.label}</NativeSelectOption>
                      ))}
                    </NativeSelect>
                  )}
                  {tables.length > 0 && (
                    <NativeSelect
                      aria-label={t('table')}
                      className="w-[120px]"
                      value={f.tableName ?? ''}
                      onChange={(e) => updateAt(idx, { tableName: e.target.value || undefined })}
                    >
                      <NativeSelectOption value="">{t('table')}</NativeSelectOption>
                      {tables.map((o) => (
                        <NativeSelectOption key={o.value} value={o.value}>{o.label}</NativeSelectOption>
                      ))}
                    </NativeSelect>
                  )}
                  <Input
                    placeholder={t('filter_default_placeholder')}
                    aria-label={t('filter_default_placeholder')}
                    value={f.defaultValue != null ? String(f.defaultValue) : ''}
                    onChange={(e) => updateAt(idx, { defaultValue: e.target.value || undefined })}
                    className="w-[100px]"
                  />
                  {widgetScopeOptions.length > 0 && (
                    <NativeSelect
                      aria-label={t('filter_scope_placeholder')}
                      className="max-w-[200px] min-w-[140px]"
                      multiple
                      value={f.affects ?? []}
                      onChange={(e) => {
                        const vals = Array.from(e.target.selectedOptions).map((o) => o.value);
                        updateAt(idx, { affects: vals.length ? vals : undefined });
                      }}
                    >
                      {widgetScopeOptions.map((o) => (
                        <NativeSelectOption key={o.value} value={o.value}>{o.label}</NativeSelectOption>
                      ))}
                    </NativeSelect>
                  )}
                  <Button variant="ghost" className="text-destructive" onClick={() => removeAt(idx)}>
                    {t('remove')}
                  </Button>
                </div>
              );
            })}
            <Button variant="outline" className="w-full border-dashed" onClick={addFilter}>
              <Plus />
              {t('add_filter')}
            </Button>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>{tCommon('cancel')}</Button>
            <Button disabled={saving} onClick={() => void handleSave()}>
              {saving ? <Spinner /> : null}
              {tCommon('save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AicserUi>
  );
}

export default GlobalFiltersEditor;

'use client';

import React, { useMemo, useState } from 'react';
import { Network } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/aicser-ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/aicser-ui/sheet';
import { DataModelWorkbenchPanel } from '@/components/data/DataModelWorkbenchPanel';
import { semanticLayerStudioHref } from '@/app/(dashboard)/data/sources/[id]/_components/tabParam';

type Props = {
  dataSourceIds?: string[];
  dataSourceOptions?: { value: string; label: string }[];
};

/** Builder shortcut: same relationship workbench as semantic layer & dashboard modeling. */
export function DashboardDataModelButton({
  dataSourceIds = [],
  dataSourceOptions = [],
}: Props) {
  const t = useTranslations('dashboards');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [modelSourceId, setModelSourceId] = useState(dataSourceIds[0] || '');

  const sourceLabel = useMemo(() => {
    if (!modelSourceId) return '';
    return dataSourceOptions.find((o) => o.value === modelSourceId)?.label || modelSourceId;
  }, [modelSourceId, dataSourceOptions]);

  if (!dataSourceIds.length) return null;

  return (
    <AicserUi>
      <Button
        variant="ghost"
        className="w-full justify-start text-left"
        onClick={() => {
          if (!modelSourceId && dataSourceIds[0]) setModelSourceId(dataSourceIds[0]);
          setOpen(true);
        }}
      >
        <Network />
        {t('data_model_view')}
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="w-[min(720px,calc(100vw-2rem))] sm:max-w-[720px]">
          <SheetHeader>
            <SheetTitle>{t('data_model_drawer_title')}</SheetTitle>
          </SheetHeader>
          {open ? (
            <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-4">
              {dataSourceIds.length > 1 && (
                <NativeSelect
                  aria-label={t('data_source')}
                  className="w-full"
                  value={modelSourceId}
                  onChange={(e) => setModelSourceId(e.target.value)}
                >
                  {dataSourceIds.map((id) => (
                    <NativeSelectOption key={id} value={id}>
                      {dataSourceOptions.find((o) => o.value === id)?.label || id}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              )}
              {modelSourceId ? (
                <>
                  <p className="m-0 text-sm text-muted-foreground">
                    {t('data_model_drawer_desc', { source: sourceLabel })}
                  </p>
                  <Button
                    variant="link"
                    size="sm"
                    className="h-auto justify-start px-0"
                    onClick={() => {
                      setOpen(false);
                      router.push(semanticLayerStudioHref(modelSourceId, 'joins'));
                    }}
                  >
                    {t('open_semantic_layer_joins')}
                  </Button>
                  <DataModelWorkbenchPanel
                    primarySourceId={modelSourceId}
                    scope="single"
                    showProjectScopeToggle
                    variant="embedded"
                    canvasMinHeight={400}
                    showRelationshipTable
                  />
                </>
              ) : null}
            </div>
          ) : null}
        </SheetContent>
      </Sheet>
    </AicserUi>
  );
}

export default DashboardDataModelButton;

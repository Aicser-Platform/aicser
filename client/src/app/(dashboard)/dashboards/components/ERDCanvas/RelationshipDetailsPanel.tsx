'use client';

import React, { useState, useEffect } from 'react';
import { ArrowRight, Filter, Link2, ArrowLeftRight, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Switch } from '@/components/aicser-ui/switch';
import {
  useUpdateRelationship,
  useDeleteRelationship,
} from '@/hooks/useDataModelRelationships';
import type { DataModelRelationship } from '@/api/dataModel';
import { useDashboardStore, type WidgetInstance } from '../../stores/useDashboardStore';
import { dialog } from '@/lib/ui/dialog';

// Strip UUID data-source prefix from table IDs: "uuid__sheet_name" → "sheet_name"
const UUID_PREFIX_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}__/i;
function shortTableName(id: string): string {
  return id.replace(UUID_PREFIX_RE, '');
}

function bareTableName(value?: string | null): string {
  if (!value) return '';
  return value.split('.').pop()?.trim().toLowerCase() || value.trim().toLowerCase();
}

function fieldRefParts(value: unknown): [string, string] {
  if (typeof value !== 'string') return ['', ''];
  const parts = value.split('.').map((part) => part.trim().toLowerCase()).filter(Boolean);
  if (parts.length < 2) return ['', parts[0] || ''];
  return [bareTableName(parts[parts.length - 2]), parts[parts.length - 1]];
}

type RelationshipJoin = NonNullable<NonNullable<WidgetInstance['chartQuery']>['joins']>[number] & {
  relationship_id?: string;
};

function joinMatchesRelationship(join: RelationshipJoin, relationship: DataModelRelationship): boolean {
  if (!join || typeof join !== 'object') return false;
  const relationshipId = join.relationshipId || join.relationship_id;
  if (relationshipId && String(relationshipId) === String(relationship.id)) return true;

  let left: unknown;
  let right: unknown;
  if (typeof join.on === 'string' && join.on.includes('=')) {
    [left, right] = join.on.split('=').map((part: string) => part.trim());
  } else if (join.on && typeof join.on === 'object') {
    left = join.on.left;
    right = join.on.right;
  } else {
    return false;
  }

  const fromRef: [string, string] = [
    bareTableName(relationship.from_table),
    relationship.from_column.trim().toLowerCase(),
  ];
  const toRef: [string, string] = [
    bareTableName(relationship.to_table),
    relationship.to_column.trim().toLowerCase(),
  ];
  const leftRef = fieldRefParts(left);
  const rightRef = fieldRefParts(right);
  return (
    (leftRef[0] === fromRef[0] && leftRef[1] === fromRef[1] && rightRef[0] === toRef[0] && rightRef[1] === toRef[1]) ||
    (leftRef[0] === toRef[0] && leftRef[1] === toRef[1] && rightRef[0] === fromRef[0] && rightRef[1] === fromRef[1])
  );
}

function removeRelationshipJoinsFromOpenDashboard(relationship: DataModelRelationship) {
  useDashboardStore.setState((state) => {
    let changed = false;
    const cleanWidget = (widget: WidgetInstance): WidgetInstance => {
      const joins = widget.chartQuery?.joins;
      if (!Array.isArray(joins) || joins.length === 0) return widget;
      const nextJoins = joins.filter((join) => !joinMatchesRelationship(join, relationship));
      if (nextJoins.length === joins.length) return widget;
      changed = true;
      return {
        ...widget,
        chartQuery: {
          ...widget.chartQuery,
          joins: nextJoins,
        },
      };
    };

    const widgets = state.widgets.map(cleanWidget);
    const dashboards = state.dashboards.map((dashboard) => ({
      ...dashboard,
      widgets: dashboard.widgets.map(cleanWidget),
    }));

    return changed ? { widgets, dashboards } : state;
  });
}

interface RelationshipDetailsPanelProps {
  relationship: DataModelRelationship;
  onClose: () => void;
  onChanged?: () => void;
}

export function RelationshipDetailsPanel({ relationship, onClose, onChanged }: RelationshipDetailsPanelProps) {
  const t = useTranslations('dashboards_page');
  const tCommon = useTranslations('common');

  const cardinalityOptions = [
    { value: 'one_to_one', label: t('erd_cardinality_one_to_one') },
    { value: 'one_to_many', label: t('erd_cardinality_one_to_many') },
    { value: 'many_to_many', label: t('erd_cardinality_many_to_many') },
  ];
  const [cardinality, setCardinality] = useState(relationship.cardinality);
  const [crossFilter, setCrossFilter] = useState(relationship.cross_filter_direction);
  const [isActive, setIsActive] = useState(relationship.is_active);
  const [assumeIntegrity, setAssumeIntegrity] = useState(relationship.assume_integrity);

  useEffect(() => {
    setCardinality(relationship.cardinality);
    setCrossFilter(relationship.cross_filter_direction);
    setIsActive(relationship.is_active);
    setAssumeIntegrity(relationship.assume_integrity);
  }, [
    relationship.id,
    relationship.cardinality,
    relationship.cross_filter_direction,
    relationship.is_active,
    relationship.assume_integrity,
  ]);

  const updateMutation = useUpdateRelationship(relationship.data_source_id);
  const deleteMutation = useDeleteRelationship(relationship.data_source_id);

  const handleSave = async () => {
    await updateMutation.mutateAsync({
      id: relationship.id,
      payload: {
        cardinality,
        cross_filter_direction: crossFilter,
        is_active: isActive,
        assume_integrity: assumeIntegrity,
      },
    });
    onChanged?.();
    onClose();
  };

  const handleDelete = () => {
    dialog.confirm({
      title: t('erd_delete_relationship_title'),
      content: t('erd_delete_relationship_body', {
        from: shortTableName(relationship.from_table),
        to: shortTableName(relationship.to_table),
      }),
      okText: tCommon('delete'),
      okButtonProps: { danger: true },
      onOk: async () => {
        await deleteMutation.mutateAsync(relationship.id);
        removeRelationshipJoinsFromOpenDashboard(relationship);
        onChanged?.();
        onClose();
      },
    });
  };

  return (
    <AicserUi>
      <div className="flex h-full w-[360px] min-w-[360px] flex-col overflow-hidden border-l border-border bg-background">
        <div className="flex min-h-[68px] items-center justify-between border-b border-border px-5 font-semibold">
          <span>{t('erd_relationship_details_title')}</span>
          <Button variant="ghost" size="icon-sm" aria-label={tCommon('close')} onClick={onClose}>
            <X />
          </Button>
        </div>
        <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-6">
          <div className="flex items-center gap-3.5 rounded-md border border-primary/30 bg-primary/10 p-4 text-[13px] font-semibold">
            <div className="flex size-12 shrink-0 items-center justify-center rounded-md bg-primary/15 text-xl text-primary">
              <Link2 />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1 text-[15px]">
                {shortTableName(relationship.from_table)} <ArrowRight className="size-3.5" /> {shortTableName(relationship.to_table)}
              </div>
              <p className="m-0 text-xs text-muted-foreground">
                {relationship.from_column} → {relationship.to_column}
              </p>
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center text-[11px] font-semibold tracking-[0.12em] text-muted-foreground">
              <ArrowLeftRight className="mr-1.5 size-3.5" />
              {t('erd_cardinality')}
            </div>
            <NativeSelect
              aria-label={t('erd_cardinality')}
              className="w-full"
              value={cardinality}
              onChange={(e) => setCardinality(e.target.value as typeof cardinality)}
            >
              {cardinalityOptions.map((o) => (
                <NativeSelectOption key={o.value} value={o.value}>{o.label}</NativeSelectOption>
              ))}
            </NativeSelect>
          </div>

          <div>
            <div className="mb-1.5 flex items-center text-[11px] font-semibold tracking-[0.12em] text-muted-foreground">
              <Filter className="mr-1.5 size-3.5" />
              {t('erd_cross_filter')}
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {(['single', 'both'] as const).map((dir) => (
                <Button
                  key={dir}
                  variant={crossFilter === dir ? 'default' : 'outline'}
                  onClick={() => setCrossFilter(dir)}
                >
                  {dir === 'single' ? t('erd_cross_filter_single') : t('erd_cross_filter_both')}
                </Button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-border pt-4">
            <span className="text-[13px]">{t('erd_relationship_active')}</span>
            <Switch checked={isActive} onCheckedChange={setIsActive} aria-label={t('erd_relationship_active')} />
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[13px]">{t('erd_assume_integrity')}</span>
            <Switch checked={assumeIntegrity} onCheckedChange={setAssumeIntegrity} aria-label={t('erd_assume_integrity')} />
          </div>

          <Alert
            variant="warning"
            title={t('erd_relationship_connects', {
              from: shortTableName(relationship.from_table),
              to: shortTableName(relationship.to_table),
            })}
          >
            {t('erd_relationship_validate_hint')}
          </Alert>

          {updateMutation.isError ? (
            <Alert variant="destructive" title={t('erd_relationship_save_failed')} />
          ) : null}
        </div>

        <div className="flex gap-3 border-t border-border px-4 py-3">
          <Button variant="outline" className="flex-1" disabled={deleteMutation.isPending} onClick={handleDelete}>
            {deleteMutation.isPending ? <Spinner /> : null}
            {tCommon('delete')}
          </Button>
          <Button className="flex-1" disabled={updateMutation.isPending} onClick={() => void handleSave()}>
            {updateMutation.isPending ? <Spinner /> : null}
            {tCommon('save')}
          </Button>
        </div>
      </div>
    </AicserUi>
  );
}

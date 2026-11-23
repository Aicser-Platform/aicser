'use client';

/**
 * Compact SQL editor for Properties — single card, icon actions.
 * Clearing SQL is intentionally hard (confirm) so chat/QE-bound charts are not wiped by accident.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Code, Ellipsis, Save, Table2 } from 'lucide-react';
import { notify as message } from '@/lib/ui/notify';
import { Button } from '@/components/aicser-ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Textarea } from '@/components/aicser-ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { fetchApi } from '@/utils/api';
import { createSavedQuery } from '@/services/savedQueryBindService';
import { useOrganizationStore } from '@/stores/useOrganizationStore';
import { useProjectStore } from '@/stores/useProjectStore';
import { dialog } from '@/lib/ui/dialog';

type Props = {
  savedQueryId?: string | number | null;
  sampleSql?: string | null;
  dataSourceId?: string | null;
  chartTitle?: string;
  onSavedQueryBound: (
    queryId: string,
    snapshot?: { id?: string | number; name?: string; sql?: string; metadata?: Record<string, unknown> },
  ) => void | Promise<void>;
  onSampleSqlChange?: (sql: string) => void;
  onAfterSave?: () => void | Promise<void>;
  /** Switch back to table mapping — only after user confirms. */
  onSwitchToTable?: () => void;
  forceShow?: boolean;
};

function scopeQs(): string {
  const orgId = useOrganizationStore.getState().currentOrganization?.id;
  const projectId = useProjectStore.getState().currentProjectId;
  const params = new URLSearchParams();
  if (orgId) params.set('organization_id', String(orgId));
  if (projectId != null && String(projectId).trim() !== '') {
    params.set('project_id', String(projectId));
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

function resolveQueryName(chartTitle?: string): string {
  return (chartTitle || '').trim() || 'Chart SQL';
}

export function SavedQuerySqlEditor({
  savedQueryId,
  sampleSql,
  dataSourceId,
  chartTitle,
  onSavedQueryBound,
  onSampleSqlChange,
  onAfterSave,
  onSwitchToTable,
  forceShow = false,
}: Props) {
  const t = useTranslations('dashboards');
  const router = useRouter();
  const [sql, setSql] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  const load = useCallback(async () => {
    if (savedQueryId == null || savedQueryId === '') {
      setSql(typeof sampleSql === 'string' ? sampleSql : '');
      setDirty(false);
      return;
    }
    setLoading(true);
    try {
      const res = await fetchApi<{ items?: Array<{ id?: string | number; name?: string; sql?: string }> }>(
        `queries/saved-queries${scopeQs()}`,
      );
      const list = res?.items || [];
      const found = list.find((q) => String(q.id) === String(savedQueryId));
      if (found) {
        setSql(found.sql || '');
      } else if (typeof sampleSql === 'string') {
        setSql(sampleSql);
      }
      setDirty(false);
    } catch {
      if (typeof sampleSql === 'string') setSql(sampleSql);
    } finally {
      setLoading(false);
    }
  }, [savedQueryId, sampleSql]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (savedQueryId != null && String(savedQueryId).trim() !== '') return;
    if (typeof sampleSql === 'string' && sampleSql !== sql && !dirty) {
      setSql(sampleSql);
    }
  }, [sampleSql, savedQueryId, dirty, sql]);

  const handleSave = async () => {
    const trimmed = sql.trim();
    if (!trimmed) {
      message.warning(t('sql_editor_empty'));
      return;
    }
    const name = resolveQueryName(chartTitle);
    setSaving(true);
    try {
      if (savedQueryId != null && String(savedQueryId).trim() !== '') {
        await fetchApi(`queries/saved-queries/${savedQueryId}${scopeQs()}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name,
            sql: trimmed,
            metadata: {
              data_source_id: dataSourceId ? String(dataSourceId) : undefined,
              dataSourceId: dataSourceId ? String(dataSourceId) : undefined,
            },
          }),
        });
        await onSavedQueryBound(String(savedQueryId), {
          id: savedQueryId,
          name,
          sql: trimmed,
        });
        onSampleSqlChange?.(trimmed);
        message.success(t('sql_editor_saved'));
      } else {
        const id = await createSavedQuery({
          name,
          sql: trimmed,
          metadata: {
            source: 'properties_sql_editor',
            data_source_id: dataSourceId ? String(dataSourceId) : undefined,
            dataSourceId: dataSourceId ? String(dataSourceId) : undefined,
          },
        });
        if (!id) {
          message.error(t('sql_editor_save_failed'));
          return;
        }
        await onSavedQueryBound(id, { id, name, sql: trimmed });
        onSampleSqlChange?.(trimmed);
        message.success(t('sql_editor_promoted'));
      }
      setDirty(false);
      await onAfterSave?.();
    } catch (err) {
      console.error('[SavedQuerySqlEditor]', err);
      message.error(t('sql_editor_save_failed'));
    } finally {
      setSaving(false);
    }
  };

  const openQueryEditor = () => {
    if (savedQueryId != null && String(savedQueryId).trim() !== '') {
      router.push(`/query-editor?queryId=${encodeURIComponent(String(savedQueryId))}`);
      return;
    }
    router.push('/query-editor');
  };

  const confirmSwitchToTable = () => {
    if (!onSwitchToTable) return;
    dialog.confirm({
      title: t('switch_to_table_title'),
      content: t('switch_to_table_body'),
      okText: t('switch_to_table_ok'),
      okButtonProps: { danger: true },
      cancelText: t('switch_to_table_cancel'),
      onOk: () => onSwitchToTable(),
    });
  };

  const hasExistingSql = Boolean(
    (savedQueryId != null && String(savedQueryId).trim() !== '') ||
      (typeof sampleSql === 'string' && sampleSql.trim()),
  );

  if (!forceShow && !hasExistingSql && !dirty && !sql.trim()) {
    return null;
  }

  const bound = Boolean(savedQueryId != null && String(savedQueryId).trim() !== '');

  return (
    <AicserUi>
    <div className="pp-sql-block">
      <div className="pp-sql-toolbar">
        <div className="pp-sql-toolbar-left">
          <span className="pp-sql-title">{t('sql_editor_label')}</span>
          {bound ? <span className="pp-sql-badge">{t('sql_bound_badge')}</span> : null}
          {dirty ? <span className="pp-sql-dirty" title={t('sql_editor_unsaved')} /> : null}
        </div>
        <div className="pp-sql-toolbar-actions">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                className="pp-sql-icon-btn"
                disabled={saving || (!dirty && bound)}
                onClick={() => void handleSave()}
                aria-label={t('sql_editor_save')}
              >
                {saving ? <Spinner /> : <Save />}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{bound ? t('sql_editor_save') : t('sql_editor_save_as_query')}</TooltipContent>
          </Tooltip>
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm" className="pp-sql-icon-btn" aria-label={t('sql_more_actions')}>
                    <Ellipsis />
                  </Button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent>{t('sql_more_actions')}</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={openQueryEditor}>
                <Code />
                {savedQueryId ? t('sql_editor_open_bound') : t('sql_editor_open_editor')}
              </DropdownMenuItem>
              {onSwitchToTable ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onSelect={confirmSwitchToTable}>
                    <Table2 />
                    {t('switch_to_table_menu')}
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <Textarea
        className="pp-sql-textarea min-h-16"
        value={sql}
        rows={4}
        onChange={(e) => {
          setSql(e.target.value);
          setDirty(true);
          if (!savedQueryId) onSampleSqlChange?.(e.target.value);
        }}
        disabled={loading}
        placeholder={t('sql_editor_placeholder')}
        spellCheck={false}
      />
    </div>
    </AicserUi>
  );
}

export default SavedQuerySqlEditor;

'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Trash2, UserPlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Empty } from '@/components/aicser-ui/empty';
import { FieldError } from '@/components/aicser-ui/field';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Spinner } from '@/components/aicser-ui/spinner';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { useProjects } from '@/hooks/useProjects';
import { validateShareTarget } from '../embedAssistantShareValidation';
import { notify } from '@/lib/ui/notify';
import { friendlyError } from '@/utils/friendlyError';

interface EmbedAssistantSharePanelProps {
  assistantId: string;
  organizationId?: string;
}

/**
 * Inline "Share with" sub-panel shown in the Access section when
 * visibility="shared" is selected. No dedicated user-search/autocomplete
 * component exists elsewhere in this app (Settings > Team's invite flow
 * takes a raw email in a plain Input, not a lookup against existing users —
 * see TeamTab.tsx) so this mirrors that same email-input pattern rather than
 * inventing a new user-picker. The project picker reuses useProjects, same
 * as TeamTab's "also add to a project" invite step.
 */
export const EmbedAssistantSharePanel: React.FC<EmbedAssistantSharePanelProps> = ({
  assistantId,
  organizationId,
}) => {
  const t = useTranslations('settings');
  const message = notify;
  const { projects } = useProjects(organizationId);
  const {
    embedAssistantShares,
    embedAssistantSharesLoading,
    loading,
    loadEmbedAssistantShares,
    addEmbedAssistantShare,
    revokeEmbedAssistantShare,
  } = useSettingsStore();

  const [email, setEmail] = useState('');
  const [projectId, setProjectId] = useState<string | undefined>(undefined);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (assistantId) void loadEmbedAssistantShares(assistantId);
  }, [assistantId, loadEmbedAssistantShares]);

  const projectNameById = useMemo(
    () => new Map(projects.map((p) => [String(p.id), p.name])),
    [projects]
  );

  const handleAdd = async () => {
    const trimmedEmail = email.trim();
    const err = validateShareTarget(
      { shared_with: trimmedEmail, project_id: projectId },
      {
        both: t('embed_assistant_share_error_both'),
        neither: t('embed_assistant_share_error_neither'),
      }
    );
    if (err) {
      setFormError(err);
      return;
    }
    setFormError(null);
    try {
      await addEmbedAssistantShare(assistantId, {
        shared_with: trimmedEmail || undefined,
        project_id: projectId || undefined,
      });
      setEmail('');
      setProjectId(undefined);
      message.success(t('embed_assistant_share_added'));
    } catch (error) {
      message.error(friendlyError(error, t('embed_assistant_share_add_failed')));
    }
  };

  const handleRevoke = async (shareId: string) => {
    try {
      await revokeEmbedAssistantShare(assistantId, shareId);
      message.success(t('embed_assistant_share_revoked'));
    } catch (error) {
      message.error(friendlyError(error, t('embed_assistant_share_revoke_failed')));
    }
  };

  return (
    <AicserUi>
      <div className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-3">
        <span className="text-sm font-medium">{t('embed_assistant_share_title')}</span>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Input
            placeholder={t('embed_assistant_share_email_placeholder')}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setFormError(null);
            }}
            disabled={!!projectId}
            className="sm:flex-1"
          />
          <NativeSelect
            className="w-full sm:w-48"
            value={projectId ?? ''}
            disabled={!!email.trim()}
            aria-label={t('embed_assistant_share_project_placeholder')}
            onChange={(event) => {
              setProjectId(event.target.value || undefined);
              setFormError(null);
            }}
          >
            <NativeSelectOption value="">{t('embed_assistant_share_project_placeholder')}</NativeSelectOption>
            {projects.map((project) => (
              <NativeSelectOption key={project.id} value={project.id}>
                {project.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <Button type="button" disabled={loading} onClick={() => void handleAdd()} className="shrink-0">
            {loading ? <Spinner /> : <UserPlus />}
            {t('embed_assistant_share_add')}
          </Button>
        </div>
        {formError ? <FieldError>{formError}</FieldError> : null}

        {embedAssistantSharesLoading ? (
          <div className="flex justify-center py-2">
            <Spinner />
          </div>
        ) : null}
        {!embedAssistantSharesLoading && embedAssistantShares.length === 0 ? (
          <Empty description={t('embed_assistant_share_empty')} />
        ) : null}
        {embedAssistantShares.length > 0 ? (
          <ul className="m-0 list-none p-0">
            {embedAssistantShares.map((share) => (
              <li key={share.id} className="flex items-center justify-between gap-2 border-b py-2 last:border-b-0">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  {share.project_id ? (
                    <Badge className="border-transparent bg-primary/15 text-primary">{t('embed_assistant_share_project_tag')}</Badge>
                  ) : (
                    <Badge className="border-transparent bg-sky-500/15 text-sky-800 dark:text-sky-200">
                      {t('embed_assistant_share_user_tag')}
                    </Badge>
                  )}
                  <span className="text-sm">
                    {share.project_id ? projectNameById.get(share.project_id) ?? share.project_id : share.shared_with}
                  </span>
                  {share.expires_at ? (
                    <span className="text-xs text-muted-foreground">
                      {t('embed_assistant_share_expires', {
                        date: new Date(share.expires_at).toLocaleDateString(),
                      })}
                    </span>
                  ) : null}
                </div>
                <Button
                  type="button"
                  variant="destructive"
                  size="icon"
                  aria-label={t('embed_assistant_share_revoke')}
                  onClick={() => void handleRevoke(share.id)}
                >
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </AicserUi>
  );
};

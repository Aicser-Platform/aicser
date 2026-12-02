'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Trash2, UserPlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/aicser-ui/button';
import { Badge } from '@/components/aicser-ui/badge';
import { Combobox } from '@/components/aicser-ui/combobox';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Empty } from '@/components/aicser-ui/empty';
import { Field, FieldError, FieldLabel } from '@/components/aicser-ui/field';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Separator } from '@/components/aicser-ui/separator';
import { Skeleton } from '@/components/aicser-ui/skeleton';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Textarea } from '@/components/aicser-ui/textarea';
import { notify } from '@/lib/ui/notify';
import { useRoleStore } from '@/stores/useRoleStore';
import { useProjectStore } from '@/stores/useProjectStore';
import {
  useProjectMembers,
  useUpdateProject,
  useDeleteProject,
  useInviteProjectMember,
  useUpdateProjectMemberRole,
  useRemoveProjectMember,
} from '@/hooks/useProjects';
import { listAvailableProjectMembers } from '@/api/projects';
import type { Project } from '@/types/project';
import { dialog } from '@/lib/ui/dialog';

export interface ProjectSettingsModalProps {
  project: Project | null;
  open: boolean;
  onClose: () => void;
  /** Scroll the invite row into view when the dialog opens. */
  focusInvite?: boolean;
  /** Fires after a successful delete so the caller can clear selection/refresh. */
  onProjectDeleted?: (projectId: string) => void;
}

/**
 * Project settings — edit name/description, manage members, delete project.
 * Wraps the already-built (but previously unconsumed) useProjects.ts mutation
 * hooks and /rbac/roles-backed useRoleStore. Gated by project.my_role:
 * owner/editor can edit + manage members, only owner can delete.
 */
export const ProjectSettingsModal: React.FC<ProjectSettingsModalProps> = ({
  project,
  open,
  onClose,
  focusInvite = false,
  onProjectDeleted,
}) => {
  const t = useTranslations('settings');
  const inviteRef = useRef<HTMLDivElement>(null);

  const message = notify;
  const { projectRoles, fetchProjectRoles } = useRoleStore();

  useEffect(() => {
    if (!open || !focusInvite) return;
    const id = window.setTimeout(() => inviteRef.current?.scrollIntoView({ block: 'center' }), 50);
    return () => window.clearTimeout(id);
  }, [open, focusInvite, project?.id]);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [nameError, setNameError] = useState('');
  const updateProject = useUpdateProject();
  const deleteProject = useDeleteProject();
  const inviteMember = useInviteProjectMember();
  const updateMemberRole = useUpdateProjectMemberRole();
  const removeMember = useRemoveProjectMember();

  const [inviteUserId, setInviteUserId] = useState<string | undefined>(undefined);
  const [inviteRoleId, setInviteRoleId] = useState<string | undefined>(undefined);

  const canManage = project?.my_role === 'project_owner' || project?.my_role === 'project_editor';
  const isOwner = project?.my_role === 'project_owner';
  const canManageMembers = isOwner;
  const projectId = project?.id;

  const { members, isLoading: membersLoading } = useProjectMembers(open ? projectId : undefined);

  const { data: availableMembers, isLoading: availableLoading } = useQuery({
    queryKey: ['projects', projectId, 'available-members'],
    queryFn: () => listAvailableProjectMembers(projectId!),
    enabled: open && !!projectId && canManage,
  });

  useEffect(() => {
    if (open && project) {
      setName(project.name);
      setDescription(project.description || '');
      setNameError('');
      void fetchProjectRoles();
      setInviteUserId(undefined);
      setInviteRoleId(undefined);
    }
  }, [open, project, fetchProjectRoles]);

  const memberUserIds = useMemo(() => new Set(members.map((m) => m.user_id)), [members]);
  const inviteCandidates = useMemo(
    () => (availableMembers || []).filter((c) => !memberUserIds.has(c.user_id)),
    [availableMembers, memberUserIds]
  );

  const roleLabel = (roleId: string) =>
    projectRoles.find((r) => r.id === roleId)?.display_name || roleId;

  const inviteRoles = useMemo(
    () => projectRoles.filter((r) => r.name !== 'project_owner'),
    [projectRoles],
  );

  useEffect(() => {
    if (!open || inviteRoleId || inviteRoles.length === 0) return;
    const editor = inviteRoles.find((r) => r.name === 'project_editor') ?? inviteRoles[0];
    if (editor) setInviteRoleId(editor.id);
  }, [open, inviteRoleId, inviteRoles]);

  const handleSave = async () => {
    if (!projectId) return;
    if (!name.trim()) {
      setNameError(t('project_settings_name'));
      return;
    }
    setNameError('');
    try {
      const updated = await updateProject.mutateAsync({ id: projectId, data: { name: name.trim(), description } });
      // Keep the global "active project" store (used by the header/sidebar
      // project switcher) in sync — it's a separate snapshot from the
      // React Query cache this hook invalidates, so editing the active
      // project's name would otherwise look stale until reselected/reloaded.
      const store = useProjectStore.getState();
      if (String(store.currentProject?.id) === String(projectId)) {
        store.selectProject(updated);
      }
      message.success(t('project_settings_saved'));
    } catch (error) {
      if (error instanceof Error) message.error(error.message || t('project_settings_save_failed'));
    }
  };

  const handleInvite = async () => {
    if (!projectId || !inviteUserId || !inviteRoleId) return;
    try {
      await inviteMember.mutateAsync({
        projectId,
        payload: { user_id: inviteUserId, role_id: inviteRoleId },
      });
      message.success(t('project_settings_member_added'));
      setInviteUserId(undefined);
      setInviteRoleId(undefined);
    } catch (error) {
      message.error(error instanceof Error ? error.message : t('project_settings_member_add_failed'));
    }
  };

  const handleRoleChange = async (userId: string, roleId: string) => {
    if (!projectId) return;
    try {
      await updateMemberRole.mutateAsync({ projectId, userId, roleId });
      message.success(t('project_settings_member_role_updated'));
    } catch (error) {
      message.error(error instanceof Error ? error.message : t('project_settings_member_role_update_failed'));
    }
  };

  const handleRemove = (userId: string, label: string) => {
    if (!projectId) return;
    dialog.confirm({
      title: t('project_settings_remove_member_title'),
      content: t('project_settings_remove_member_content', { name: label }),
      okText: t('project_settings_remove'),
      okType: 'danger',
      onOk: async () => {
        try {
          await removeMember.mutateAsync({ projectId, userId });
          message.success(t('project_settings_member_removed'));
        } catch (error) {
          message.error(error instanceof Error ? error.message : t('project_settings_member_remove_failed'));
        }
      },
    });
  };

  const handleDelete = () => {
    if (!project) return;
    dialog.confirm({
      title: t('project_settings_delete_title'),
      content: t('project_settings_delete_content', { name: project.name }),
      okText: t('project_settings_delete'),
      okType: 'danger',
      onOk: async () => {
        try {
          await deleteProject.mutateAsync(project.id);
          const store = useProjectStore.getState();
          if (String(store.currentProject?.id) === String(project.id)) {
            store.clearProject();
          }
          message.success(t('project_settings_deleted'));
          onProjectDeleted?.(String(project.id));
          onClose();
        } catch (error) {
          message.error(error instanceof Error ? error.message : t('project_settings_delete_failed'));
        }
      },
    });
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('project_settings_title', { name: project?.name || '' })}</DialogTitle>
        </DialogHeader>
        {open ? (
          <div className="flex flex-col gap-4">
            <Field>
              <FieldLabel htmlFor="project-name">{t('project_settings_name')}</FieldLabel>
              <Input id="project-name" maxLength={100} value={name} disabled={!canManage} aria-invalid={Boolean(nameError)} onChange={(e) => setName(e.target.value)} />
              {nameError ? <FieldError>{nameError}</FieldError> : null}
            </Field>
            <Field>
              <FieldLabel htmlFor="project-description">{t('project_settings_description')}</FieldLabel>
              <Textarea id="project-description" maxLength={500} rows={2} value={description} disabled={!canManage} onChange={(e) => setDescription(e.target.value)} />
            </Field>
            {canManage && (
              <Button disabled={updateProject.isPending} onClick={() => void handleSave()}>
                {updateProject.isPending ? <Spinner /> : null}
                {t('project_settings_save')}
              </Button>
            )}

            <Separator />

            <div ref={inviteRef} className="flex flex-col gap-2">
            <span className="text-sm font-medium">{t('project_settings_members_title')}</span>

            {canManage && (
              <div className="flex flex-wrap items-center gap-2">
                <Combobox
                  className="min-w-0 flex-1"
                  disabled={availableLoading}
                  placeholder={t('project_settings_invite_placeholder')}
                  value={inviteUserId}
                  onChange={setInviteUserId}
                  options={inviteCandidates.map((c) => ({
                    value: c.user_id,
                    label: c.email || c.username || c.user_id,
                  }))}
                />
                <NativeSelect
                  aria-label={t('project_settings_role_placeholder')}
                  value={inviteRoleId ?? ''}
                  onChange={(e) => setInviteRoleId(e.target.value)}
                  className="w-40"
                >
                  {inviteRoles.map((r) => (
                    <NativeSelectOption key={r.id} value={r.id}>{r.display_name}</NativeSelectOption>
                  ))}
                </NativeSelect>
                <Button disabled={inviteMember.isPending || !inviteUserId || !inviteRoleId} onClick={() => void handleInvite()}>
                  {inviteMember.isPending ? <Spinner /> : <UserPlus />}
                  {t('project_settings_invite')}
                </Button>
              </div>
            )}

            {membersLoading ? (
              <div className="flex flex-col gap-2">
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-40" />
              </div>
            ) : members.length === 0 ? (
              <Empty description={t('project_settings_no_members')} />
            ) : (
              <div className="flex flex-col">
                {members.map((member) => {
                  const label = member.full_name || member.email;
                  return (
                    <div key={member.user_id} className="flex items-center justify-between gap-2 border-b py-2">
                      <div className="flex min-w-0 flex-col">
                        <span className="text-sm">{label}</span>
                        {member.full_name ? <span className="text-xs text-muted-foreground">{member.email}</span> : null}
                      </div>
                      {canManageMembers ? (
                        <div className="flex items-center gap-1">
                          <NativeSelect
                            size="sm"
                            value={member.role_id}
                            disabled={updateMemberRole.isPending}
                            aria-label={roleLabel(member.role_id)}
                            onChange={(e) => void handleRoleChange(member.user_id, e.target.value)}
                          >
                            {projectRoles.map((r) => (
                              <NativeSelectOption key={r.id} value={r.id}>{r.display_name}</NativeSelectOption>
                            ))}
                          </NativeSelect>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={t('project_settings_remove')}
                            onClick={() => handleRemove(member.user_id, label)}
                          >
                            <Trash2 />
                          </Button>
                        </div>
                      ) : (
                        <Badge variant="outline">{member.role_display_name || roleLabel(member.role_id)}</Badge>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            </div>

            {isOwner && (
              <>
                <Separator />
                <span className="text-sm font-medium text-destructive">{t('project_settings_danger_zone')}</span>
                <Button variant="destructive" disabled={deleteProject.isPending} onClick={handleDelete}>
                  {deleteProject.isPending ? <Spinner /> : <Trash2 />}
                  {t('project_settings_delete_project')}
                </Button>
              </>
            )}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
};

export default ProjectSettingsModal;

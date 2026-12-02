'use client';

import React, { useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import { notify as message } from '@/lib/ui/notify';
import { useTranslations } from 'next-intl';
import { useQueryClient } from '@tanstack/react-query';
import { useDataSources, useUpsertDataSourceAccessGrant, dataSourceKeys } from '@/hooks/useDataSources';
import { useProjectStore } from '@/stores/useProjectStore';
import { useOrganizationStore } from '@/stores/useOrganizationStore';
import { useProjects } from '@/hooks/useProjects';
import { isLakehouseComputeDataSource } from '@/utils/lakehouseComputeSource';
import { useFormatUserError } from '@/hooks/useFormatUserError';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/aicser-ui/sheet';
import { Spinner } from '@/components/aicser-ui/spinner';

/**
 * Connections belong to the organization and are shared into projects, never copied.
 * Lists connections the person can see in their other projects and adds one to the
 * current project with a project grant (view + query), so every page in this project
 * — Ask, SQL editor, Semantic models, Catalog — sees the same set.
 */
export const OtherProjectConnections: React.FC<{ projectSourceIds: Set<string> }> = ({ projectSourceIds }) => {
  const t = useTranslations('data_page');
  const formatError = useFormatUserError();
  const qc = useQueryClient();
  const currentProjectId = useProjectStore((s) => s.currentProjectId);
  const currentProject = useProjectStore((s) => s.currentProject);
  const currentOrgId = useOrganizationStore((s) => s.currentOrganization?.id);
  const { projects } = useProjects(currentProject?.organization_id ?? currentOrgId ?? null);
  const { dataSources: orgSources } = useDataSources(null, { allProjects: true });
  const upsertGrant = useUpsertDataSourceAccessGrant();
  const [open, setOpen] = useState(false);

  const others = useMemo(
    () =>
      (orgSources || []).filter(
        (ds) => ds.is_active !== false && !projectSourceIds.has(String(ds.id)) && !isLakehouseComputeDataSource(ds),
      ),
    [orgSources, projectSourceIds],
  );

  if (!currentProjectId || others.length === 0) return null;

  const projectName = (id?: string | null) =>
    projects.find((p) => String(p.id) === String(id))?.name ?? t('other_project');

  const addToProject = async (id: string, name: string) => {
    try {
      await upsertGrant.mutateAsync({
        id,
        data: { grantee_type: 'project', grantee_id: String(currentProjectId), permissions: ['view', 'query'] },
      });
      await qc.invalidateQueries({ queryKey: dataSourceKeys.all });
      message.success(t('added_to_project', { name }));
    } catch (err) {
      message.error(formatError(err));
    }
  };

  // One quiet line that opens the list, so the page's own connections stay first.
  return (
    <AicserUi>
      <Button variant="link" size="sm" className="self-start px-0" onClick={() => setOpen(true)}>
        {t('other_projects_title', { count: others.length })}
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="w-[520px] sm:max-w-[520px] data-[side=right]:sm:max-w-[520px]">
          <SheetHeader>
            <SheetTitle>{t('other_projects_title', { count: others.length })}</SheetTitle>
          </SheetHeader>
          <ul className="m-0 flex list-none flex-col gap-0 overflow-y-auto px-4 pb-4">
            {others.map((ds) => {
              const pending = upsertGrant.isPending && upsertGrant.variables?.id === ds.id;
              return (
                <li key={ds.id} className="flex items-center justify-between gap-3 border-b py-2">
                  <span className="min-w-0">
                    <span className="font-medium">{ds.name}</span>
                    <span className="ml-2 text-muted-foreground">
                      {t('in_project', { project: projectName(ds.project_id) })}
                    </span>
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={() => addToProject(String(ds.id), ds.name)}
                  >
                    {pending ? <Spinner /> : <Plus />}
                    {t('add_to_project')}
                  </Button>
                </li>
              );
            })}
          </ul>
        </SheetContent>
      </Sheet>
    </AicserUi>
  );
};

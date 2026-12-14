'use client';

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useProjectStore } from '@/stores/useProjectStore';
import { APP_PINS_EVENT, readAppPins } from '@/lib/appPins';
import { isEnterpriseEdition } from './useNavItems';

export type PinnedApp = { id: string; name: string; template?: string | null };

/** Pinned apps of the current project, in the order they were pinned. */
export function usePinnedApps(): PinnedApp[] {
  const projectId = useProjectStore((s) => s.currentProjectId);
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => {
    const load = () => setIds(readAppPins());
    load();
    window.addEventListener(APP_PINS_EVENT, load);
    window.addEventListener('storage', load);
    return () => {
      window.removeEventListener(APP_PINS_EVENT, load);
      window.removeEventListener('storage', load);
    };
  }, []);
  const q = useQuery({
    queryKey: ['apps', 'list', projectId],
    queryFn: async () => {
      const { listApps } = await import('@/ee/api/apps');
      return listApps(projectId ? String(projectId) : null);
    },
    enabled: isEnterpriseEdition && ids.length > 0,
    staleTime: 30_000,
  });
  const byId = new Map((q.data ?? []).map((a) => [a.id, a]));
  return ids.flatMap((id) => {
    const app = byId.get(id);
    return app ? [{ id: app.id, name: app.name, template: app.template }] : [];
  });
}

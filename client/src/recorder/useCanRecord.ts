'use client';

import { useMenuAudience, useOrgMenu } from '@/hooks/useOrgMenu';
import { usePermissions } from '@/hooks/usePermissions';
import { Permission } from '@/constants/permissions';
import { linkAllowed } from '@/layouts/Navigation/navConfig';

/** Whether the organization lets this person record (Settings › Menu › Screen recorder). */
export function useCanRecord(): boolean {
  const menu = useOrgMenu();
  const audience = useMenuAudience();
  const { hasPermission } = usePermissions();
  return linkAllowed('recordings', { menu, isAdmin: hasPermission(Permission.ORG_EDIT), ...audience });
}

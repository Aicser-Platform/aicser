import { useQuery } from '@tanstack/react-query';
import { fetchApi } from '@/utils/api';
import { isEnterpriseEdition } from '@/hooks/dataSourceKeys';
import { useOrganizationStore } from '@/stores/useOrganizationStore';

/** Whether the organization's plan includes a feature, as the server decides it. Community includes all it ships. */
export function usePlanAllows(feature: string): boolean {
  const orgId = useOrganizationStore((s) => s.currentOrganization?.id ?? null);
  const { data } = useQuery({
    queryKey: ['plan-features', orgId],
    queryFn: () =>
      fetchApi<{ features?: Record<string, unknown> }>(
        `/pricing/features?organization_id=${encodeURIComponent(String(orgId))}`
      ),
    enabled: isEnterpriseEdition && orgId != null,
    staleTime: 5 * 60_000,
  });
  return isEnterpriseEdition ? data?.features?.[feature] === true : true;
}

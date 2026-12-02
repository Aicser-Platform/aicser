'use client';

import dynamic from 'next/dynamic';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Empty } from '@/components/aicser-ui/empty';
import { AicserUi } from '@/components/aicser-ui/scope';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { DashboardPageShell } from '@/components/layout/DashboardPageShell';
import { isEnterpriseEdition } from '@/utils/appPaths';

const isEE = isEnterpriseEdition();

/** Approving what an outside AI client (MCP) wants to change: an Enterprise feature. */
const EEMcpApprovalPage = dynamic(
  () => import('@/ee-lazy/McpApprovalPage').then((m) => ({ default: m.McpApprovalPage })),
  { ssr: false, loading: PageLoading },
);

export default function ApprovalPage() {
  const params = useParams<{ id: string }>();
  const t = useTranslations('mcp_approval');
  if (!isEE) {
    return (
      <DashboardPageShell>
        <AicserUi>
          <Empty title={t('missing_title')} />
        </AicserUi>
      </DashboardPageShell>
    );
  }
  return <EEMcpApprovalPage id={String(params?.id || '')} />;
}

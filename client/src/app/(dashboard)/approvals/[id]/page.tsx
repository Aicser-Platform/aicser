'use client';

import dynamic from 'next/dynamic';
import { useParams } from 'next/navigation';
import { ApprovalRequestLoader } from '@/components/approvals/ApprovalRequestPage';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { isEnterpriseEdition } from '@/utils/appPaths';

const isEE = isEnterpriseEdition();

/** Approving what an outside AI client (MCP) wants to change: an Enterprise feature with its own page. */
const EEMcpApprovalPage = dynamic(
  () => import('@/ee-lazy/McpApprovalPage').then((m) => ({ default: m.McpApprovalPage })),
  { ssr: false, loading: PageLoading },
);

export default function ApprovalPage() {
  const params = useParams<{ id: string }>();
  const id = String(params?.id || '');
  return <ApprovalRequestLoader id={id} fallback={(kind) => (kind === 'mcp_change' && isEE ? <EEMcpApprovalPage id={id} /> : null)} />;
}

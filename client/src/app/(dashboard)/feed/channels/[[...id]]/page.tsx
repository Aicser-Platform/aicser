'use client';

import dynamic from 'next/dynamic';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { isEnterpriseEdition } from '@/utils/appPaths';

const ChannelsPage = dynamic(() => import('@/ee-lazy/ChannelsPage').then((m) => ({ default: m.ChannelsPage })), { ssr: false, loading: PageLoading });

/** Channels and direct messages, beside the Feed (Enterprise). */
export default function ChannelsRoute() {
  return isEnterpriseEdition() ? <ChannelsPage /> : null;
}

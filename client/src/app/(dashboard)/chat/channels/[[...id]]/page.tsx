'use client';

import dynamic from 'next/dynamic';
import { AicserUi } from '@/components/aicser-ui/scope';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { isEnterpriseEdition } from '@/utils/appPaths';

const ChannelsPage = dynamic(() => import('@/ee-lazy/ChannelsPage').then((m) => ({ default: m.ChannelsPage })), { ssr: false, loading: PageLoading });

/** Channels and direct messages, in Ask beside the Aicser chats (Enterprise). */
export default function ChannelsRoute() {
  return isEnterpriseEdition() ? <AicserUi><ChannelsPage /></AicserUi> : null;
}

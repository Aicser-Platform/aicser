'use client';

import { Store } from 'lucide-react';
import { EnterpriseOnlyPage } from '@/components/layout/UpgradePrompt';

import dynamic from 'next/dynamic';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { isEnterpriseEdition } from '@/utils/appPaths';

/** /shop: the shop kept from a phone (Enterprise Apps). */
const ShopPage = dynamic(() => import('@/ee-lazy/ShopPage').then((m) => ({ default: m.ShopPage })), { ssr: false, loading: PageLoading });

export default function ShopRoute() {
  return isEnterpriseEdition() ? <ShopPage /> : <EnterpriseOnlyPage icon={<Store aria-hidden />} />;
}

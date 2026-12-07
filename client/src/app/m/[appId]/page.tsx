'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { isEnterpriseEdition } from '@/utils/appPaths';

const isEE = isEnterpriseEdition();

const MiniAppPage = dynamic(() => import('@/ee-lazy/MiniAppPage').then((m) => ({ default: m.MiniAppPage })), { ssr: false, loading: PageLoading });

export default function MiniAppRoute() {
  const t = useTranslations('apps');
  const params = useParams<{ appId: string }>();
  if (isEE && params?.appId) return <MiniAppPage appId={params.appId} />;
  return (
    <div style={{ display: 'grid', placeItems: 'center', minHeight: '100dvh', padding: 24, textAlign: 'center' }}>
      <div>
        <p>{t('upgrade')}</p>
        <Link href="/apps">{t('title')}</Link>
      </div>
    </div>
  );
}

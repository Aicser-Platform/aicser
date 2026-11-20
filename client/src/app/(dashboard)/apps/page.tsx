'use client';

import dynamic from 'next/dynamic';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { useTranslations } from 'next-intl';
import { AppstoreOutlined, RocketOutlined } from '@ant-design/icons';
import { Button, Result } from 'antd';
import { isEnterpriseEdition } from '@/utils/appPaths';

const isEE = isEnterpriseEdition();

const EEAppsPage = dynamic(() => import('@/ee-lazy/AppsPage').then((m) => ({ default: m.AppsPage })), { ssr: false, loading: PageLoading });

export default function AppsRoute() {
  const t = useTranslations('apps');
  if (isEE) return <EEAppsPage />;
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 320, padding: 24 }}>
      <Result
        icon={<AppstoreOutlined style={{ color: 'var(--ant-color-primary)' }} />}
        title={t('title')}
        subTitle={t('upgrade')}
        extra={
          <Button type="primary" icon={<RocketOutlined />} onClick={() => window.dispatchEvent(new CustomEvent('open-pricing-modal'))}>
            {t('view_plans')}
          </Button>
        }
      />
    </div>
  );
}

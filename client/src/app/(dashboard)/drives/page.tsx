'use client';

import dynamic from 'next/dynamic';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { useTranslations } from 'next-intl';
import { CloudOutlined, RocketOutlined } from '@ant-design/icons';
import { Button, Result } from 'antd';
import { isEnterpriseEdition } from '@/utils/appPaths';

const isEE = isEnterpriseEdition();

const EEDrivesPage = dynamic(() => import('@/ee-lazy/DrivesPage').then((m) => ({ default: m.DrivesPage })), { ssr: false, loading: PageLoading });

export default function DrivesRoute() {
  const t = useTranslations('drives');
  if (isEE) return <EEDrivesPage />;
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 320, padding: 24 }}>
      <Result
        icon={<CloudOutlined style={{ color: 'var(--ant-color-primary)' }} />}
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

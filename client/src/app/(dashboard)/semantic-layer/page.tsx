'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { PageBody } from '@/components/aicser-ui/page';
import { SemanticHub } from '@/components/semantic-studio/SemanticHub';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { useNavLinkAllowed } from '@/components/app-shell/useNavItems';
import { isEnterpriseEdition } from '@/utils/appPaths';

export const dynamic = 'force-dynamic';

/** Semantic models are Catalog's Metrics view: what a number means is found where the data is found.
 * People without the Catalog keep this page of its own. */
export default function SemanticLayerPage() {
  const t = useTranslations('semantic_studio');
  const router = useRouter();
  const ee = isEnterpriseEdition();
  const inCatalog = useNavLinkAllowed('catalog');
  useEffect(() => {
    if (ee && inCatalog) router.replace('/catalog?view=metrics');
  }, [ee, inCatalog, router]);
  if (ee && inCatalog) return <PageLoading />;
  return (
    <PageBody>
      {ee ? (
        <SemanticHub />
      ) : (
        <>
          <h1 className="m-0 text-xl font-semibold">{t('page_title')}</h1>
          <p className="m-0 text-sm text-muted-foreground">{t('ee_only')}</p>
        </>
      )}
    </PageBody>
  );
}

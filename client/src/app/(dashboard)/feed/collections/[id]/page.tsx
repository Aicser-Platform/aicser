'use client';

import React, { useEffect, useState } from 'react';
import { ArrowLeft, Trash2 } from 'lucide-react';
import { useParams, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { socialFeedService } from '@/services/socialFeedService';
import { DashboardPageEmpty, DashboardPageShell } from '@/components/layout/DashboardPageShell';
import { formatApiValidationError } from '@/utils/validationErrorMessage';
import { notify as message } from '@/lib/ui/notify';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Spinner } from '@/components/aicser-ui/spinner';

type CollectionDetail = {
  id: string;
  name: string;
  description?: string | null;
  itemCount?: number;
  items?: Array<{
    id: string;
    postId: string;
    note?: string | null;
    post?: { id?: string; title?: string; summary?: string };
  }>;
};

export default function FeedCollectionPage() {
  const t = useTranslations('feed');
  const params = useParams();
  const router = useRouter();
  const collectionId = String(params?.id || '');
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<CollectionDetail | null>(null);

  const load = async () => {
    if (!collectionId) return;
    setLoading(true);
    try {
      const data = (await socialFeedService.getCollection(collectionId)) as CollectionDetail;
      setDetail(data);
    } catch (err) {
      message.error(formatApiValidationError(err));
      setDetail(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [collectionId]);

  const removeItem = async (itemId: string) => {
    try {
      await socialFeedService.removeCollectionItem(collectionId, itemId);
      message.success(t('collection_item_removed'));
      await load();
    } catch (err) {
      message.error(formatApiValidationError(err));
    }
  };

  return (
    <DashboardPageShell>
      <AicserUi>
        <div className="mx-auto max-w-[880px] px-5 pb-10 pt-4">
          <Button variant="ghost" className="mb-3" onClick={() => router.push('/feed')}>
            <ArrowLeft />
            {t('back_to_feed')}
          </Button>

          {loading ? (
            <div className="flex justify-center py-12">
              <Spinner className="size-5" />
            </div>
          ) : !detail ? (
            <DashboardPageEmpty description={t('collection_not_found')} />
          ) : (
            <Card>
              <CardContent className="flex flex-col gap-2">
                <h2 className="m-0 text-lg font-medium">{detail.name}</h2>
                {detail.description ? <p className="m-0 text-sm text-muted-foreground">{detail.description}</p> : null}
                {(detail.items || []).length === 0 ? (
                  <DashboardPageEmpty
                    description={t('collection_empty')}
                    primaryAction={<Button onClick={() => router.push('/feed')}>{t('saved_empty_action')}</Button>}
                  />
                ) : (
                  <ul className="m-0 mt-2 list-none p-0">
                    {(detail.items || []).map((item) => (
                      <li key={item.id} className="flex items-start justify-between gap-3 border-b border-border py-3 last:border-0">
                        <div className="min-w-0">
                          <p className="m-0 text-sm font-medium">{item.post?.title || item.postId}</p>
                          {item.note || item.post?.summary ? (
                            <p className="m-0 text-sm text-muted-foreground">{item.note || item.post?.summary}</p>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <Button variant="link" onClick={() => router.push(`/feed/${item.postId}`)}>
                            {t('open')}
                          </Button>
                          <Button variant="ghost" size="icon-sm" aria-label={t('remove_from_collection')} title={t('remove_from_collection')} onClick={() => void removeItem(item.id)}>
                            <Trash2 />
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      </AicserUi>
    </DashboardPageShell>
  );
}

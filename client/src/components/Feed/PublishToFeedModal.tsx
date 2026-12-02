'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { assetPublishDraft } from '@/components/Feed/feedPublishDraft';
import { FeedPublishComposer } from '@/components/Feed/FeedPublishComposer';
import type { AssetType, PublishAssetResponse } from '@/services/socialFeedService';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/aicser-ui/sheet';

export interface PublishToFeedModalProps {
  open: boolean;
  loading?: boolean;
  assetType: AssetType;
  assetId?: string;
  sourceQueryId?: string;
  defaultTitle?: string;
  defaultDescription?: string;
  defaultTags?: string[];
  previewMetadata?: Record<string, unknown>;
  snapshotPayload?: Record<string, unknown>;
  renderMode?: 'snapshot' | 'live';
  organizationId?: string;
  projectId?: string;
  chatPublish?: { conversationId: string; messageId: string };
  modalTitle?: string;
  /** CSS selector for the live element to screenshot for the feed card thumbnail. */
  captureSelector?: string;
  /** Caps the thumbnail capture height — see feedPublishDraft.ts's doc comment. */
  captureMaxHeightPx?: number;
  onCancel: () => void;
  onSuccess?: (result: PublishAssetResponse) => void;
}

function useIsMobile() {
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)');
    const apply = () => setIsMobile(query.matches);
    apply();
    query.addEventListener('change', apply);
    return () => query.removeEventListener('change', apply);
  }, []);
  return isMobile;
}

const PublishToFeedModal: React.FC<PublishToFeedModalProps> = ({
  open,
  assetType,
  assetId,
  sourceQueryId,
  defaultTitle = '',
  defaultDescription = '',
  defaultTags = [],
  previewMetadata,
  snapshotPayload,
  renderMode = 'snapshot',
  organizationId,
  projectId,
  chatPublish,
  modalTitle,
  captureSelector,
  captureMaxHeightPx,
  onCancel,
  onSuccess,
}) => {
  const t = useTranslations('feed_publish');
  const isMobile = useIsMobile();
  const [draftKey, setDraftKey] = useState(0);

  useEffect(() => {
    if (open) {
      setDraftKey((k) => k + 1);
    }
  }, [open, defaultTitle, assetId, sourceQueryId]);

  const publishDraft = useMemo(
    () =>
      assetPublishDraft({
        assetType,
        assetId,
        sourceQueryId,
        title: defaultTitle,
        description: defaultDescription,
        tags: defaultTags,
        previewMetadata,
        snapshotPayload,
        renderMode,
        chatPublish,
        captureSelector,
        captureMaxHeightPx,
      }),
    [assetType, assetId, sourceQueryId, defaultTitle, defaultDescription, defaultTags, previewMetadata, snapshotPayload, renderMode, chatPublish, captureSelector, captureMaxHeightPx],
  );

  const titleKey =
    assetType === 'dashboard'
      ? 'publish_dashboard'
      : assetType === 'chart'
        ? 'publish_chart'
        : assetType === 'query'
          ? 'publish_query'
          : 'publish_insight';

  const heading = modalTitle ?? t(titleKey);

  const composer = open ? (
    <FeedPublishComposer
      key={draftKey}
      draft={publishDraft}
      layout="embedded"
      heading={heading}
      onCancel={onCancel}
      onSuccess={(result) => {
        onSuccess?.(result);
      }}
    />
  ) : null;

  if (isMobile) {
    return (
      <Sheet open={open} onOpenChange={(next) => { if (!next) onCancel(); }}>
        <SheetContent side="bottom" className="feed-publish-drawer h-[92dvh] max-h-[92dvh] w-full overflow-y-auto sm:max-w-none">
          <SheetHeader>
            <SheetTitle>{heading}</SheetTitle>
          </SheetHeader>
          <div className="overflow-y-auto px-4 pb-6">{composer}</div>
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onCancel(); }}>
      <DialogContent className="feed-publish-modal max-h-[75vh] overflow-y-auto sm:max-w-[920px]">
        <DialogHeader>
          <DialogTitle>{heading}</DialogTitle>
        </DialogHeader>
        {composer}
      </DialogContent>
    </Dialog>
  );
};

export default PublishToFeedModal;

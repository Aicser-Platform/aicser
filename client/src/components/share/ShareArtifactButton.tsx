'use client';

import React, { useState } from 'react';
import { Share2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { ShareDialog } from '@/components/share/ShareDialog';
import type { ShareKind } from '@/services/shareLinks';

/** One-click governed share button for any session, doc, deck, video, chart, dashboard, app, or skill. */
export function ShareArtifactButton({
  kind,
  resourceId,
  title,
  snapshot,
  size = 'sm',
  variant = 'outline',
}: {
  kind: ShareKind;
  resourceId: string | null;
  title: string;
  snapshot?: Record<string, unknown>;
  size?: 'sm' | 'default';
  variant?: 'outline' | 'ghost' | 'default';
}) {
  const t = useTranslations('share_links');
  const [open, setOpen] = useState(false);

  if (!resourceId) return null;

  return (
    <>
      <Button type="button" size={size} variant={variant} onClick={() => setOpen(true)}>
        <Share2 className="size-3.5" />
        {t('open')}
      </Button>
      <ShareDialog
        open={open}
        onClose={() => setOpen(false)}
        kind={kind}
        resourceId={resourceId}
        title={title}
        snapshot={snapshot}
      />
    </>
  );
}

export default ShareArtifactButton;

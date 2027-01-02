'use client';

import { useEffect, useState } from 'react';
import { notify } from '@/lib/ui/notify';
import { useTranslations } from 'next-intl';
import PricingModal from '@/components/PricingModal';
import { isSelfHostDeploymentFromEnv } from '@/utils/deploymentMode';
import { dialog } from '@/lib/ui/dialog';
import { inSandbox } from '@/lib/sandboxMode';

const edition = (process.env.NEXT_PUBLIC_EDITION || '').toLowerCase();
const community = edition !== 'enterprise' && edition !== 'ee';
const hostedBilling = (edition === 'enterprise' || edition === 'ee') && !isSelfHostDeploymentFromEnv();

/**
 * Layout-owned listener for `open-pricing-modal`. Upgrade CTAs across Chat, Alerts, Data
 * Platform, and API 402 handlers dispatch this event (optionally with { reason }). Hosted
 * billing opens the plans; self-hosted installs have no plans screen, so the person is told
 * to ask their administrator — both in the user's language.
 */
export default function GlobalPricingModal() {
  const t = useTranslations('common');

  const message = notify;
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const handler = (e: Event) => {
      const reason = (e as CustomEvent<{ reason?: string }>).detail?.reason;
      if (inSandbox()) {
        // A visitor trying the product sees no plans: the edge offers to keep their work (SaveWorkDialog).
        window.dispatchEvent(new CustomEvent('aicser:sandbox-save', { detail: { reason: 'blocked' } }));
        return;
      }
      if (hostedBilling) {
        if (reason) message.info(t('upgrade_needed_hosted'));
        setOpen(true);
        return;
      }
      if (community) {
        // No plans here: it is part of Aicser Enterprise, hosted or on their own servers.
        dialog.confirm({
          title: t('upgrade_needed_ce_title'),
          content: t('upgrade_needed_ce'),
          okText: t('upgrade_needed_ce_open'),
          onOk: () => window.open('https://aicser.com/pricing', '_blank', 'noopener'),
        });
        return;
      }
      dialog.info({
        title: t('upgrade_needed_title'),
        content: t('upgrade_needed_self_host'),
        okText: t('ok'),
      });
    };
    window.addEventListener('open-pricing-modal', handler);
    return () => window.removeEventListener('open-pricing-modal', handler);
  }, [message, t]);

  return <PricingModal visible={open} onClose={() => setOpen(false)} />;
}

'use client';

import type { ReactNode } from 'react';
import { Rocket } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';

/** The one "this comes with a paid plan" screen every Enterprise-only page shows on the Community edition:
 *  what it is, why it's worth it, and a button that opens the plans. */
export function UpgradePrompt({ icon, title, description, cta }: { icon: ReactNode; title: ReactNode; description: ReactNode; cta: ReactNode }) {
  return (
    <AicserUi>
      <div className="flex min-h-[320px] items-center justify-center p-6">
        <div className="flex max-w-md flex-col items-center gap-3 text-center">
          <span className="flex size-14 items-center justify-center rounded-2xl bg-primary/15 text-primary [&_svg]:size-7 [&_.anticon]:text-[28px]">
            {icon}
          </span>
          <h2 className="m-0 text-lg font-semibold">{title}</h2>
          <p className="m-0 text-sm text-muted-foreground">{description}</p>
          <Button onClick={() => window.dispatchEvent(new CustomEvent('open-pricing-modal'))}>
            <Rocket className="size-4" aria-hidden /> {cta}
          </Button>
        </div>
      </div>
    </AicserUi>
  );
}

/** A page that is only passing through (a redirect): the standard loading line, nothing else. */
export function PassingThrough() {
  return <div className="p-12" aria-busy="true" />;
}

/** An Enterprise page opened on the Community edition: the standard prompt, never a blank page. */
export function EnterpriseOnlyPage({ icon }: { icon: ReactNode }) {
  const t = useTranslations('common');
  return (
    <UpgradePrompt icon={icon} title={t('upgrade_needed_ce_title')} description={t('upgrade_needed_ce')} cta={t('upgrade_needed_ce_open')} />
  );
}

'use client';

import React from 'react';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Users } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';

export type AccessDeniedProps = {
  title?: string;
  description?: string;
  permissionHint?: string;
  primaryAction?: { label: string; href: string };
  secondaryAction?: { label: string; href: string };
};

export function AccessDenied({
  title,
  description,
  permissionHint,
  primaryAction,
  secondaryAction,
}: AccessDeniedProps) {
  const t = useTranslations('access_denied');

  return (
    <AicserUi>
      <div className="mx-auto max-w-xl p-6">
        <Alert variant="warning" title={title ?? t('title')}>
          <div className="flex flex-col gap-3">
            <span>{description ?? t('description')}</span>
            {permissionHint ? <span className="text-xs">{permissionHint}</span> : null}
            <div className="flex flex-wrap gap-2">
              {primaryAction ? (
                <Button asChild><Link href={primaryAction.href}>{primaryAction.label}</Link></Button>
              ) : isEnterpriseEdition() ? (
                // Team settings is EE-only; in CE the link would land on Profile, so only offer it where it's real.
                <Button asChild><Link href="/settings?tab=team"><Users aria-hidden /> {t('contact_admin')}</Link></Button>
              ) : null}
              <Button variant="outline" asChild>
                <Link href={secondaryAction ? secondaryAction.href : getFallbackHome()}>{secondaryAction ? secondaryAction.label : t('go_home')}</Link>
              </Button>
            </div>
          </div>
        </Alert>
      </div>
    </AicserUi>
  );
}

function isEnterpriseEdition(): boolean {
  return ['enterprise', 'ee'].includes((process.env.NEXT_PUBLIC_EDITION || '').toLowerCase());
}

function getFallbackHome(): string {
  return '/dashboards';
}

'use client';

import React from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Wand2 } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { AicserUiInline } from '@/components/aicser-ui/scope';
import { getChatHref, isEnterpriseEdition } from '@/utils/appPaths';

/** For empty pages: hands the job to the Agent with a ready request the person can read and send. */
export function AgentSetupButton({ prompt }: { prompt: string }) {
  const t = useTranslations('common');
  if (!isEnterpriseEdition()) return null;
  return (
    <AicserUiInline>
      <Button asChild>
        <Link href={getChatHref({ mode: 'agent', prompt })}>
          <Wand2 />
          {t('agent_set_up')}
        </Link>
      </Button>
    </AicserUiInline>
  );
}

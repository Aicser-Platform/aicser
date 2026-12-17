'use client';

import React from 'react';
import { Wifi, RotateCw } from 'lucide-react';
import Image from 'next/image';
import { Button } from '@/components/aicser-ui/button';
import { AicserUi } from '@/components/aicser-ui/scope';
import { UiText } from '@/lib/i18n/uiText';

export default function OfflinePage() {
  return (
    <AicserUi>
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background p-6 text-center text-foreground">
        <Image src="/icons/icon-192.png" alt="Aicser" width={72} height={72} priority />
        <Wifi className="size-10 text-primary" />
        <h3 className="m-0 text-xl font-semibold"><UiText s="You're offline" /></h3>
        <p className="m-0 max-w-[420px] text-sm text-muted-foreground">
          <UiText s="Aicser needs a network connection for live data, AI queries, and dashboards. Cached pages may still be available — reconnect to sync." />
        </p>
        <Button onClick={() => window.location.reload()}>
          <RotateCw />
          <UiText s="Try again" />
        </Button>
      </div>
    </AicserUi>
  );
}

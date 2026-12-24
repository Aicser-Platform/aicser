'use client';

import React from 'react';
import { Button } from '@/components/aicser-ui/button';
import { Empty } from '@/components/aicser-ui/empty';
import { AicserUi } from '@/components/aicser-ui/scope';
import { UiText, useUiText } from '@/lib/i18n/uiText';

interface ErrorFallbackProps {
  onRetry: () => void;
}

// Deliberately no next-intl here: this renders when GlobalErrorBoundary
// replaces its children, which unmounts LocaleProvider (and thus
// NextIntlClientProvider) along with everything else. A fallback that
// depends on the provider tree it's meant to survive would itself crash
// the moment it's actually needed.
export function ErrorFallback({ onRetry }: ErrorFallbackProps) {
  const uiText = useUiText();
  return (
    <AicserUi>
      <div className="flex min-h-[40vh] items-center justify-center p-6">
        <Empty
          title={uiText("Something went wrong")}
          description={uiText("The app hit an unexpected error. You can try again or return to your dashboards.")}
          action={(
            <div className="flex justify-center gap-2">
              <Button onClick={onRetry}><UiText s="Try again" /></Button>
              <Button variant="outline" asChild>
                <a href="/dashboards"><UiText s="Go to dashboards" /></a>
              </Button>
            </div>
          )}
        />
      </div>
    </AicserUi>
  );
}

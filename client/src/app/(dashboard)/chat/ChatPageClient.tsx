'use client';

import dynamic from 'next/dynamic';
import { Suspense, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/aicser-ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/aicser-ui/dialog';
import { AicserUi } from '@/components/aicser-ui/scope';
import { ChatPageSkeleton } from '@/components/ui/ChatPageSkeleton';
import { useTranslations } from 'next-intl';
import { useAiAvailability } from '@/hooks/useAiAvailability';
import { asDynamicModule } from '@/utils/asDynamicModule';

const EEChatPage = dynamic(
  () =>
    import('../../../ee/chat-page').then((m) =>
      asDynamicModule(m, ChatPageSkeleton),
    ),
  {
    ssr: false,
    loading: ChatPageSkeleton,
  },
);

export default function ChatPageClient() {
  const router = useRouter();
  const t = useTranslations('chat');
  // validate=false: only "configured" is read below, and that doesn't depend on
  // a live test-completion call — skip paying for one on every chat page load.
  const aiAvailability = useAiAvailability(false);

  useEffect(() => {
    if (!aiAvailability.loading && !aiAvailability.configured) {
      router.prefetch('/settings?tab=api-keys&subtab=providers');
    }
  }, [aiAvailability.configured, aiAvailability.loading, router]);

  // Gate on "a key is configured", not "the last live validation call happened to
  // succeed" — a transient provider hiccup or rate limit shouldn't lock a user with
  // a working key out of chat entirely (they'll get a real error at the point of
  // use if something is actually wrong).
  // Only that case needs the answer, so nobody waits for it before the page loads.
  if (!aiAvailability.loading && !aiAvailability.configured) {
    return (
      <div className="relative min-h-screen">
        <div aria-hidden className="pointer-events-none min-h-screen select-none blur-[4px]">
          <Suspense fallback={<ChatPageSkeleton />}>
            <EEChatPage />
          </Suspense>
        </div>
        <AicserUi>
          <Dialog open>
            <DialogContent
              showCloseButton={false}
              className="sm:max-w-md"
              onPointerDownOutside={(event) => event.preventDefault()}
              onEscapeKeyDown={(event) => event.preventDefault()}
            >
              <DialogHeader>
                <DialogTitle>{t('ai_provider_key_required_title')}</DialogTitle>
                <DialogDescription>{t('ai_provider_key_required_desc')}</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="outline" onClick={() => router.push('/dashboards')}>
                  {t('ai_provider_key_required_dismiss')}
                </Button>
                <Button variant="outline" onClick={() => router.push('/data')}>
                  {t('connect_data_action')}
                </Button>
                <Button onClick={() => router.push('/settings?tab=api-keys&subtab=providers')}>
                  {t('configure_api_key_action')}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </AicserUi>
      </div>
    );
  }

  return (
    <Suspense fallback={<ChatPageSkeleton />}>
      <EEChatPage />
    </Suspense>
  );
}

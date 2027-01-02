'use client';

/** Where OpenRouter and Google send the person back after signing in (lib/modelSignIn.ts). */
import { Suspense, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { AppLoadingIndicator } from '@/components/ui/AppLoadingIndicator';
import { SIGNIN_KEY, VERTEX_PENDING_KEY } from '@/lib/modelSignIn';
import { notify as message } from '@/lib/ui/notify';
import { fetchApi } from '@/utils/api';
import { plainError } from '@/lib/ui/plainError';

const BACK = '/settings?tab=ai-providers';

function FinishSignIn() {
  const t = useTranslations('settings');
  const router = useRouter();
  const params = useSearchParams();
  const [problem, setProblem] = useState<string | null>(null);
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    const started = (() => {
      try {
        return JSON.parse(sessionStorage.getItem(SIGNIN_KEY) || 'null') as { provider: string; verifier?: string } | null;
      } catch {
        return null;
      }
    })();
    sessionStorage.removeItem(SIGNIN_KEY);
    const code = params?.get('code') || '';
    const denied = params?.get('error');
    void (async () => {
      try {
        if (denied || !code || !started) throw new Error(t('model_signin_cancelled'));
        if (started.provider === 'openrouter') {
          await fetchApi('ai/provider-signin/openrouter', { method: 'POST', body: JSON.stringify({ code, code_verifier: started.verifier }) });
          message.success(t('model_signin_openrouter_done'));
          router.replace(BACK);
        } else {
          const found = await fetchApi<{ signin: string; projects: { id: string; name: string }[] }>(
            'ai/provider-signin/google', { method: 'POST', body: JSON.stringify({ code, state: params?.get('state') || '' }) });
          sessionStorage.setItem(VERTEX_PENDING_KEY, JSON.stringify(found));
          router.replace(`${BACK}&open=vertex`);
        }
      } catch (e) {
        setProblem(plainError(e, t('model_signin_cancelled')));
      }
    })();
  }, [params, router, t]);
  if (!problem) return <AppLoadingIndicator variant="inline" tip={t('model_signin_finishing')} />;
  return (
    <div className="mx-auto mt-16 flex max-w-md flex-col gap-4">
      <Alert variant="warning" title={problem} />
      <Button type="button" onClick={() => router.replace(BACK)}>{t('model_signin_back')}</Button>
    </div>
  );
}

export default function ModelSignInPage() {
  return <Suspense fallback={null}><FinishSignIn /></Suspense>;
}

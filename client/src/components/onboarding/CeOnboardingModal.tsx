'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Database, FlaskConical, LineChart, Rocket } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Steps } from '@/components/aicser-ui/steps';
import { useDataSources } from '@/hooks/useDataSources';

const STORAGE_KEY = 'ce_onboarding_completed';
export const CE_ONBOARDING_AWAITING_DATA = 'ce_onboarding_awaiting_data';
export const CE_ONBOARDING_DATA_CONNECTED = 'ce-onboarding-data-connected';

export function isCeOnboardingComplete(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return true;
  }
}

function markCeOnboardingComplete(): void {
  try {
    localStorage.setItem(STORAGE_KEY, '1');
    sessionStorage.removeItem(CE_ONBOARDING_AWAITING_DATA);
  } catch {
    /* ignore */
  }
}

interface CeOnboardingModalProps {
  onConnectData: (initialType?: 'sample_duckdb') => void;
}

/** CE first-run: welcome → connect data → try query editor. */
export function CeOnboardingModal({ onConnectData }: CeOnboardingModalProps) {
  const t = useTranslations('ce_onboarding');
  const router = useRouter();
  const { dataSources, isLoading } = useDataSources();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (isLoading || isCeOnboardingComplete()) return;
    const timer = window.setTimeout(() => setOpen(true), 900);
    return () => window.clearTimeout(timer);
  }, [isLoading]);

  useEffect(() => {
    const onDataConnected = () => {
      if (isCeOnboardingComplete()) return;
      setOpen(true);
      setStep(2);
      try {
        sessionStorage.removeItem(CE_ONBOARDING_AWAITING_DATA);
      } catch {
        /* ignore */
      }
    };
    window.addEventListener(CE_ONBOARDING_DATA_CONNECTED, onDataConnected);
    return () => window.removeEventListener(CE_ONBOARDING_DATA_CONNECTED, onDataConnected);
  }, []);

  useEffect(() => {
    if (!open || step !== 1) return;
    if (dataSources.length > 0) {
      setStep(2);
    }
  }, [open, step, dataSources.length]);

  const finish = useCallback(() => {
    markCeOnboardingComplete();
    setOpen(false);
  }, []);

  const handleConnect = (initialType?: 'sample_duckdb') => {
    try {
      sessionStorage.setItem(CE_ONBOARDING_AWAITING_DATA, '1');
    } catch {
      /* ignore */
    }
    onConnectData(initialType);
    setStep(1);
  };

  const steps = [
    { title: t('step_welcome_title') },
    { title: t('step_data_title') },
    { title: t('step_explore_title') },
  ];

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) finish(); }}>
      <DialogContent
        className="sm:max-w-lg"
        onPointerDownOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{t('modal_title')}</DialogTitle>
        </DialogHeader>
        <AicserUi>
          <div className="mb-4">
            <Steps current={step} items={steps} />
          </div>

          {step === 0 && (
            <>
              <p className="text-sm">{t('step_welcome_body')}</p>
              <div className="mt-4 flex justify-end gap-2">
                <Button variant="outline" onClick={finish}>{t('skip')}</Button>
                <Button onClick={() => setStep(1)}>
                  <Rocket />
                  {t('get_started')}
                </Button>
              </div>
            </>
          )}

          {step === 1 && (
            <>
              <p className="text-sm">{t('step_data_body')}</p>
              <div className="mt-4 flex flex-wrap justify-end gap-2">
                <Button variant="outline" onClick={() => setStep(0)}>{t('back')}</Button>
                <Button variant="outline" onClick={finish}>{t('skip')}</Button>
                <Button variant="outline" onClick={() => handleConnect()}>
                  <Database />
                  {t('connect_data')}
                </Button>
                <Button onClick={() => handleConnect('sample_duckdb')}>
                  <FlaskConical />
                  {t('try_sample_data')}
                </Button>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <p className="text-sm">{t('step_explore_body')}</p>
              <div className="mt-4 flex flex-wrap justify-end gap-2">
                <Button variant="outline" onClick={() => setStep(1)}>{t('back')}</Button>
                <Button
                  onClick={() => {
                    finish();
                    router.push('/query-editor');
                  }}
                >
                  <LineChart />
                  {t('open_query_editor')}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => {
                    finish();
                    router.push('/dashboards');
                  }}
                >
                  {t('build_dashboard')}
                </Button>
              </div>
            </>
          )}
        </AicserUi>
      </DialogContent>
    </Dialog>
  );
}

'use client';

import React from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { Progress } from '@/components/aicser-ui/progress';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Steps } from '@/components/aicser-ui/steps';

export interface WorkflowStep {
  key: string;
  title: string;
  description?: string;
  isRequired?: boolean;
  canSkip?: boolean;
  isCompleted?: boolean;
}

interface WorkflowNavigationProps {
  currentStep: number;
  totalSteps: number;
  steps: WorkflowStep[];
  onStepChange: (step: number) => void;
  onCancel: () => void;
  onSave?: () => void;
  onComplete: () => void;
  loading?: boolean;
  canProceed?: boolean;
  showProgress?: boolean;
  customActions?: React.ReactNode;
}

export const WorkflowNavigation: React.FC<WorkflowNavigationProps> = ({
  currentStep,
  totalSteps,
  steps,
  onStepChange,
  onCancel,
  onSave,
  onComplete,
  loading = false,
  canProceed = true,
  showProgress = false,
  customActions,
}) => {
  const t = useTranslations('workflow');
  const isLast = currentStep === totalSteps - 1;
  const progressPercent = Math.round(((currentStep + 1) / totalSteps) * 100);

  return (
    <AicserUi>
      <div className="mt-6">
        {showProgress && (
          <Progress value={progressPercent} className="mb-4" />
        )}

        <Steps
          className="mb-6"
          current={currentStep}
          onChange={onStepChange}
          items={steps.map((s) => ({
            title: s.title,
            description: s.description,
          }))}
        />

        <div className="flex w-full justify-end gap-2">
          <Button variant="outline" onClick={onCancel} disabled={loading}>
            {t('cancel')}
          </Button>

          {currentStep > 0 && (
            <Button variant="outline" onClick={() => onStepChange(currentStep - 1)} disabled={loading}>
              {t('previous')}
            </Button>
          )}

          {customActions}

          {onSave && steps[currentStep]?.canSkip && (
            <Button variant="outline" onClick={onSave} disabled={loading}>
              {t('save_skip')}
            </Button>
          )}

          {!isLast ? (
            <Button
              onClick={() => onStepChange(currentStep + 1)}
              disabled={!canProceed || loading}
            >
              {loading ? <Spinner /> : null}
              {t('next')}
            </Button>
          ) : (
            <Button
              onClick={onComplete}
              disabled={!canProceed || loading}
            >
              {loading ? <Spinner /> : null}
              {t('complete')}
            </Button>
          )}
        </div>
      </div>
    </AicserUi>
  );
};

export default WorkflowNavigation;

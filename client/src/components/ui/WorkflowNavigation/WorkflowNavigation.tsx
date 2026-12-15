'use client';

import React from 'react';
import { CheckCircle2, ChevronLeft, ChevronRight, CircleAlert, CirclePlay, Save } from 'lucide-react';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Progress } from '@/components/aicser-ui/progress';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { UiText } from '@/lib/i18n/uiText';

export interface WorkflowStep {
    key: string;
    title: string;
    description?: string;
    isCompleted?: boolean;
    isRequired?: boolean;
    validation?: () => boolean | Promise<boolean>;
    canSkip?: boolean;
}

export interface WorkflowNavigationProps {
    currentStep: number;
    totalSteps: number;
    steps: WorkflowStep[];
    onStepChange: (step: number) => void;
    onCancel?: () => void;
    onSave?: () => void;
    onComplete?: () => void;
    loading?: boolean;
    canProceed?: boolean;
    showProgress?: boolean;
    customActions?: React.ReactNode;
    className?: string;
}

const WorkflowNavigation: React.FC<WorkflowNavigationProps> = ({
    currentStep,
    totalSteps,
    steps,
    onStepChange,
    onCancel,
    onSave,
    onComplete,
    loading = false,
    canProceed = true,
    showProgress = true,
    customActions,
    className = ''
}) => {
    const isFirstStep = currentStep === 0;
    const isLastStep = currentStep === totalSteps - 1;
    const currentStepData = steps[currentStep];

    const handlePrevious = () => {
        if (currentStep > 0) {
            onStepChange(currentStep - 1);
        }
    };

    const handleNext = () => {
        if (currentStep < totalSteps - 1 && canProceed) {
            onStepChange(currentStep + 1);
        }
    };

    const handleStepClick = (stepIndex: number) => {
        // Allow navigation to completed steps or the next available step
        if (stepIndex <= currentStep || steps[stepIndex]?.isCompleted) {
            onStepChange(stepIndex);
        }
    };

    const getStepIcon = (stepIndex: number) => {
        if (stepIndex < currentStep) {
            return <CheckCircle2 style={{ color: '#52c41a' }} />;
        }
        if (stepIndex === currentStep) {
            return <CirclePlay style={{ color: '#1890ff' }} />;
        }
        return null;
    };

    const progressPercentage = ((currentStep + 1) / totalSteps) * 100;

    return (
        <AicserUi>
        <div className={`workflow-navigation ${className}`}>
            {/* Progress Bar */}
            {showProgress && (
                <div style={{ marginBottom: 16 }}>
                    <div style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        marginBottom: 8
                    }}>
                        <span style={{ fontSize: '14px', color: '#666' }}>
                            <UiText s="Step" /> {currentStep + 1} of {totalSteps}
                        </span>
                        <span style={{ fontSize: '14px', color: '#666' }}>
                            {Math.round(progressPercentage)}% Complete
                        </span>
                    </div>
                    <Progress value={progressPercentage} />
                </div>
            )}

            {/* Step Indicators */}
            <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                marginBottom: 24,
                flexWrap: 'wrap',
                gap: '8px'
            }}>
                {steps.map((step, index) => (
                    <Tooltip key={step.key}>
                        <TooltipTrigger asChild>
                            <Button
                                variant={index === currentStep ? 'default' : 'outline'}
                                size="sm"
                                onClick={() => handleStepClick(index)}
                                disabled={index > currentStep && !step.isCompleted}
                                style={{ minWidth: '120px', position: 'relative' }}
                            >
                                {getStepIcon(index)}
                                <span>{step.title}</span>
                                {step.isCompleted && (
                                    <CheckCircle2 style={{ color: '#52c41a' }} />
                                )}
                                {step.isRequired && !step.isCompleted && index <= currentStep && (
                                    <CircleAlert style={{ color: '#faad14' }} />
                                )}
                            </Button>
                        </TooltipTrigger>
                        <TooltipContent>{`${step.title}${step.description ? `: ${step.description}` : ''}`}</TooltipContent>
                    </Tooltip>
                ))}
            </div>

            {/* Navigation Buttons */}
            <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '16px 0',
                borderTop: '1px solid #f0f0f0'
            }}>
                <div className="flex items-center gap-2">
                    {onCancel && (
                        <Button variant="outline" onClick={onCancel} disabled={loading}>
                            <UiText s="Cancel" />
                        </Button>
                    )}

                    {!isFirstStep && (
                        <Button variant="outline" onClick={handlePrevious} disabled={loading}>
                            <ChevronLeft />
                            <UiText s="Previous" />
                        </Button>
                    )}
                </div>

                {customActions && (
                    <div style={{ flex: 1, textAlign: 'center' }}>
                        {customActions}
                    </div>
                )}

                <div className="flex items-center gap-2">
                    {onSave && currentStepData?.canSkip && (
                        <Button variant="outline" onClick={onSave} disabled={loading}>
                            {loading ? <Spinner /> : <Save />}
                            <UiText s="Save & Skip" />
                        </Button>
                    )}

                    {!isLastStep && (
                        <Button onClick={handleNext} disabled={loading || !canProceed}>
                            <ChevronRight />
                            <UiText s="Next" />
                        </Button>
                    )}

                    {isLastStep && onComplete && (
                        <Button onClick={onComplete} disabled={loading || !canProceed}>
                            {loading ? <Spinner /> : <CheckCircle2 />}
                            <UiText s="Complete" />
                        </Button>
                    )}
                </div>
            </div>

            {/* Current Step Info */}
            <div className="mt-4 rounded-md border bg-card px-4 py-3">
                <div className="mb-1 font-medium">{currentStepData?.title}</div>
                {currentStepData?.description && (
                    <div className="text-sm text-muted-foreground">
                        {currentStepData.description}
                    </div>
                )}
                {currentStepData?.isRequired && (
                    <Badge variant="warning" className="mt-2"><UiText s="Required step" /></Badge>
                )}
            </div>
        </div>
        </AicserUi>
    );
};

export default WorkflowNavigation;

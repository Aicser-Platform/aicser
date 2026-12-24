'use client';

import React from 'react';
import { TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { AicserUi } from '@/components/aicser-ui/scope';
import { captureClientException } from '@/lib/observability/capture';

interface VisualErrorBoundaryProps {
  chartType: string;
  children: React.ReactNode;
}

interface VisualErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

const VisualErrorFallback: React.FC<{
  chartType: string;
  errorMessage: string | null;
  onRetry: () => void;
}> = ({ chartType, errorMessage, onRetry }) => {
  const t = useTranslations('plugins');

  return (
    <div
      role="alert"
      data-testid="visual-error-boundary"
      className="flex h-full w-full flex-col items-center justify-center rounded-lg border border-[var(--ant-color-error-border)] bg-[var(--ant-color-error-bg)] px-4 py-6 text-center"
    >
      <TriangleAlert aria-hidden className="mb-2 size-5 text-[var(--ant-color-error)]" />
      <div className="text-xs font-semibold text-[var(--ant-color-text)]">
        {t('visual_error_title', { type: chartType })}
      </div>
      <div className="mt-1 max-w-sm text-[11px] text-[var(--ant-color-text-secondary)]">
        {errorMessage || t('visual_error_unexpected')}
      </div>
      <AicserUi>
        <Button variant="outline" size="sm" className="mt-3" onClick={onRetry}>
          {t('visual_error_retry')}
        </Button>
      </AicserUi>
    </div>
  );
};

export class VisualErrorBoundary extends React.Component<
  VisualErrorBoundaryProps,
  VisualErrorBoundaryState
> {
  constructor(props: VisualErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: null };
  }

  static getDerivedStateFromError(error: Error): VisualErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || null,
    };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    captureClientException(error, {
      chartType: this.props.chartType,
      componentStack: errorInfo.componentStack,
    });
  }

  handleRetry = () => {
    this.setState({ hasError: false, errorMessage: null });
  };

  render() {
    if (this.state.hasError) {
      return (
        <VisualErrorFallback
          chartType={this.props.chartType}
          errorMessage={this.state.errorMessage}
          onRetry={this.handleRetry}
        />
      );
    }

    return this.props.children;
  }
}


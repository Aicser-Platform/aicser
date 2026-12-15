'use client';

import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { AicserUi } from '@/components/aicser-ui/scope';
import { UiText } from '@/lib/i18n/uiText';

interface VisualErrorBoundaryProps {
  chartType: string;
  children: React.ReactNode;
}

interface VisualErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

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
      errorMessage: error?.message || 'Unexpected error rendering visual plug-in',
    };
  }

  handleRetry = () => {
    this.setState({ hasError: false, errorMessage: null });
  };

  render() {
    if (this.state.hasError) {
      return (
        <AicserUi>
          <div
            data-testid="visual-error-boundary"
            className="flex h-full w-full flex-col items-center justify-center rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-6 text-center"
          >
            <AlertTriangle className="mb-2 size-5 text-destructive" />
            <div className="text-xs font-semibold text-foreground">
              <UiText s="Failed to render" /> {this.props.chartType} visual
            </div>
            {this.state.errorMessage && (
              <div className="mt-1 max-w-sm text-[11px] text-muted-foreground">
                {this.state.errorMessage}
              </div>
            )}
            <Button size="sm" variant="outline" className="mt-3" onClick={this.handleRetry}>
              <UiText s="Retry" />
            </Button>
          </div>
        </AicserUi>
      );
    }

    return this.props.children;
  }
}

'use client';

import React, { Component, ErrorInfo, ReactNode } from 'react';
import { Home, RotateCw } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { AicserUi } from '@/components/aicser-ui/scope';
import { UiText } from '@/lib/i18n/uiText';
import { captureClientException } from '@/lib/observability/capture';
import { isOverLimit, recoverFrom } from '@/lib/ui/recover';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
  onError?: (error: Error, errorInfo: ErrorInfo) => void;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
  errorId: string;
  recovering: boolean;
}

class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null, errorInfo: null, errorId: '', recovering: false };
  }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, error, errorId: `error_${Date.now()}_${Math.random().toString(36).slice(2, 11)}` };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    // A newer version was published (reload once) or the session ended (sign in): nothing for the person to read.
    const next = recoverFrom(error);
    if (next !== 'show') {
      this.setState({ recovering: true });
      return;
    }
    if (process.env.NODE_ENV === 'development') console.error('ErrorBoundary caught an error:', error, errorInfo);
    captureClientException(error, { surface: 'error-boundary', error_id: this.state.errorId });
    this.setState({ error, errorInfo });
    this.props.onError?.(error, errorInfo);
  }

  handleReload = () => {
    window.location.reload();
  };

  handleGoHome = () => {
    window.location.href = '/';
  };

  render() {
    if (!this.state.hasError) return this.props.children;
    // Reloading or on the way to sign in: a quiet screen, not an error.
    if (this.state.recovering) return null;
    if (this.props.fallback) return this.props.fallback;
    const overLimit = isOverLimit(this.state.error);
    // The raw error goes to error reporting (above), never on screen.
    return (
      <div data-error-boundary="true" className="fixed inset-0 z-[10000] flex min-h-screen items-center justify-center bg-background p-5">
        <AicserUi>
          <Card className="w-full max-w-[480px]">
            <CardContent>
              <div className="flex flex-col items-center gap-3 text-center">
                <h2 className="m-0 text-xl font-semibold">
                  {overLimit ? <UiText s="Too many tries" /> : <UiText s="Something went wrong" />}
                </h2>
                <p className="m-0 text-sm text-muted-foreground">
                  {overLimit
                    ? <UiText s="Wait a minute, then try again." />
                    : <UiText s="Reload the page to carry on. Your saved work is safe." />}
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  <Button onClick={this.handleReload}>
                    <RotateCw />
                    <UiText s="Reload" />
                  </Button>
                  <Button variant="outline" onClick={this.handleGoHome}>
                    <Home />
                    <UiText s="Go Home" />
                  </Button>
                </div>
                {process.env.NODE_ENV === 'development' && this.state.error ? (
                  <pre className="data-content max-h-48 max-w-full overflow-auto text-left text-xs">{this.state.error.stack}</pre>
                ) : null}
              </div>
            </CardContent>
          </Card>
        </AicserUi>
      </div>
    );
  }
}

export default ErrorBoundary;

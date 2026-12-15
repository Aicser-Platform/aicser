'use client';

import React, { Component, ErrorInfo, ReactNode } from 'react';
import { Bug, Home, RotateCw } from 'lucide-react';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { AicserUi } from '@/components/aicser-ui/scope';
import { UiText } from '@/lib/i18n/uiText';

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
}

class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      errorInfo: null,
      errorId: ''
    };
  }

  static getDerivedStateFromError(error: Error): Partial<State> {
    // Update state so the next render will show the fallback UI
    return {
      hasError: true,
      error,
      errorId: `error_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
    };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    // Log error to console in development
    if (process.env.NODE_ENV === 'development') {
      console.error('ErrorBoundary caught an error:', error, errorInfo);
    }

    // Log error to external service in production
    if (process.env.NODE_ENV === 'production') {
      this.logErrorToService(error, errorInfo);
    }

    this.setState({
      error,
      errorInfo
    });

    // Call custom error handler if provided
    if (this.props.onError) {
      this.props.onError(error, errorInfo);
    }
  }

  logErrorToService = (error: Error, errorInfo: ErrorInfo) => {
    // In a real application, you would send this to your error tracking service
    // For now, we'll just log it to the console
    console.error('Error logged to service:', {
      errorId: this.state.errorId,
      message: error.message,
      stack: error.stack,
      componentStack: errorInfo.componentStack,
      timestamp: new Date().toISOString(),
      userAgent: navigator.userAgent,
      url: window.location.href
    });
  };

  handleReload = () => {
    window.location.reload();
  };

  handleGoHome = () => {
    window.location.href = '/';
  };

  handleReportBug = () => {
    // In a real application, you would open a bug report form or redirect to a support page
    const errorDetails = {
      errorId: this.state.errorId,
      message: this.state.error?.message,
      stack: this.state.error?.stack,
      componentStack: this.state.errorInfo?.componentStack,
      timestamp: new Date().toISOString(),
      url: window.location.href
    };

    // Copy error details to clipboard
    navigator.clipboard.writeText(JSON.stringify(errorDetails, null, 2))
      .then(() => {
        alert('Error details copied to clipboard. Please paste them in your bug report.');
      })
      .catch(() => {
        // Fallback: show error details in a modal
        const errorText = JSON.stringify(errorDetails, null, 2);
        const newWindow = window.open('', '_blank');
        if (newWindow) {
          // Avoid writing raw <html> tags which can confuse Next.js prerender.
          newWindow.document.body.innerHTML = `
            <div>
              <h1>Error Report</h1>
              <pre>${errorText}</pre>
              <p>Please copy this information and send it to our support team.</p>
            </div>
          `;
        }
      });
  };

  render() {
    if (this.state.hasError) {
      // Custom fallback UI
      if (this.props.fallback) {
        return this.props.fallback;
      }

      // Default error UI - Render without layout/header
      return (
        <div
          data-error-boundary="true"
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            minHeight: '100vh',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '20px',
            background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
            zIndex: 10000, // Above header
          }}
        >
          <AicserUi>
            <Card className="w-full" style={{ maxWidth: 600, boxShadow: '0 20px 40px rgba(0,0,0,0.1)' }}>
              <CardContent>
                <div className="flex flex-col items-center gap-3 text-center">
                  <Bug className="size-10 text-destructive" aria-hidden />
                  <h2 className="m-0 text-xl font-semibold"><UiText s="Something went wrong" /></h2>
                  <p className="m-0 text-sm text-muted-foreground">
                    <UiText s="We're sorry, but something unexpected happened. Our team has been notified." />
                  </p>
                  {this.state.error?.message ? (
                    <code className="block max-w-full whitespace-pre-wrap text-xs">
                      {String(this.state.error.message).slice(0, 280)}
                    </code>
                  ) : null}
                  {process.env.NODE_ENV === 'development' && (
                    <Alert variant="warning" title="Development Error Details" className="text-left">
                      <code>{this.state.error?.message}</code>
                      <details style={{ marginTop: '10px' }}>
                        <summary><UiText s="Stack Trace" /></summary>
                        <pre className="data-content" style={{
                          fontSize: '12px',
                          background: '#f5f5f5',
                          padding: '10px',
                          borderRadius: '4px',
                          overflow: 'auto',
                          maxHeight: '200px'
                        }}>
                          {this.state.error?.stack}
                        </pre>
                      </details>
                    </Alert>
                  )}
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button onClick={this.handleReload}>
                      <RotateCw />
                      <UiText s="Reload Page" />
                    </Button>
                    <Button variant="outline" onClick={this.handleGoHome}>
                      <Home />
                      <UiText s="Go Home" />
                    </Button>
                    <Button variant="outline" onClick={this.handleReportBug}>
                      <UiText s="Report Bug" />
                    </Button>
                  </div>
                </div>
                {this.state.errorId && (
                  <div style={{
                    marginTop: '20px',
                    padding: '10px',
                    background: '#f5f5f5',
                    borderRadius: '4px',
                    textAlign: 'center'
                  }}>
                    <span className="text-xs text-muted-foreground">
                      <UiText s="Error ID:" /> {this.state.errorId}
                    </span>
                  </div>
                )}
              </CardContent>
            </Card>
          </AicserUi>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;

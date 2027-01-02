'use client';
export const dynamic = 'force-dynamic';

import React from 'react';
import { captureClientException } from '@/lib/observability/capture';
import { recoverFrom } from '@/lib/ui/recover';
import { UiText } from '@/lib/i18n/uiText';

export default function AppError({ error }: { error: Error }) {
  React.useEffect(() => {
    // A newer version was published (reload once) or the session ended (sign in again); anything else is reported.
    if (recoverFrom(error) === 'show') captureClientException(error, { surface: 'app-error' });
  }, [error]);

  React.useEffect(() => {
    const header = document.querySelector('.ant-layout-header');
    if (header) {
      (header as HTMLElement).style.display = 'none';
    }
    return () => {
      if (header) {
        (header as HTMLElement).style.display = '';
      }
    };
  }, []);

  return (
    <div
      data-error-page="true"
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        padding: 40,
        textAlign: 'center',
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'var(--ant-color-bg-layout)',
        zIndex: 10000,
      }}
    >
      <h1 style={{ marginBottom: '16px', color: 'var(--ant-color-text)' }}><UiText s="Something went wrong" /></h1>
      {/* The raw error goes to error reporting above, not on screen. */}
      <p style={{ color: 'var(--ant-color-text-secondary)' }}>
        <UiText s="Reload the page to carry on. Your saved work is safe." />
      </p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="mt-2 inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
      >
        <UiText s="Reload" />
      </button>
    </div>
  );
}

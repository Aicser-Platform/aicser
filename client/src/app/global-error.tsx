'use client';

import { useEffect } from 'react';
import { captureClientException } from '@/lib/observability/capture';
import { isStaleApp, recoverFrom } from '@/lib/ui/recover';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // A newer version was published (reload once) or the session ended (sign in again); anything else is reported.
    if (recoverFrom(error) === 'show') captureClientException(error);
  }, [error]);

  return (
    <html lang="en">
      <body style={{ padding: 40, fontFamily: 'Inter, sans-serif' }}>
        <h2>Something went wrong</h2>
        {/* The raw error goes to error reporting, never on screen. */}
        <p>Reload the page to carry on. Your saved work is safe.</p>
        <button
          type="button"
          onClick={() => {
            if (isStaleApp(error) && typeof window !== 'undefined') {
              window.location.reload();
            } else {
              reset();
            }
          }}
        >
          Try again
        </button>
      </body>
    </html>
  );
}

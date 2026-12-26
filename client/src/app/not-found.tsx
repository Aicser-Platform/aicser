'use client';
export const dynamic = 'force-dynamic';

import React from 'react';
import Link from 'next/link';
import { UiText } from '@/lib/i18n/uiText';

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-background p-10 text-center">
      <p className="m-0 text-sm font-medium text-muted-foreground">404</p>
      <h1 className="m-0 text-2xl font-semibold text-foreground">
        <UiText s="Page not found" />
      </h1>
      <p className="m-0 max-w-md text-sm text-muted-foreground">
        <UiText s="This page doesn’t exist or has moved." />
      </p>
      <Link
        href="/"
        className="mt-2 inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90"
      >
        <UiText s="Go to home" />
      </Link>
    </main>
  );
}

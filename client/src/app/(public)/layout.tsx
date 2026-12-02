'use client';

import React from 'react';
import '@/app/globals.css';
// The UI kit's tokens and components (the sign-in and app layouts load it too).
import '@/styles/aicser-ui.css';
import PublicShell from '@/components/layout/PublicShell';
import '@/components/layout/PublicShell.css';

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return <PublicShell>{children}</PublicShell>;
}

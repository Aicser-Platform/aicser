'use client';

import { AuthPanel } from '@/components/auth/AuthPanel';

export const dynamic = 'force-dynamic';

/** Sign in or sign up. The same panel opens as a modal from public pages and trial workspaces. */
export default function LoginPage() {
  return <AuthPanel variant="page" />;
}

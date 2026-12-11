import { NextResponse } from 'next/server';
import { createBackendProxyHandlers } from '@/app/api/lib/backendProxy';

export const { GET, POST, PUT, PATCH, DELETE, OPTIONS } = createBackendProxyHandlers({
  upstreamPrefix: '/data',
  timeoutMs: 35_000,
  validatePath: (path) => {
    if (
      !path ||
      path === 'undefined' ||
      path === 'null' ||
      path.split('/').some((seg) => seg === 'undefined' || seg === 'null')
    ) {
      return NextResponse.json({ detail: 'Data source id is required' }, { status: 400 });
    }
    return null;
  },
});

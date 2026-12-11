import { createBackendProxyHandlers } from '@/app/api/lib/backendProxy';

export const { GET, POST, PUT, PATCH, DELETE, OPTIONS } = createBackendProxyHandlers({
  upstreamPrefix: '/api/admin',
  timeoutMs: 15_000,
});

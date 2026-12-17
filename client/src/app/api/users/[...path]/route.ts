import { createBackendProxyHandlers } from '@/app/api/lib/backendProxy';

export const { GET, POST, PUT, PATCH, DELETE, OPTIONS } = createBackendProxyHandlers({
  upstreamPrefix: '/api/users',
  timeoutMs: 15_000,
});

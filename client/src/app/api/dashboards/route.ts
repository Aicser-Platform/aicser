import { createBackendProxyHandlers } from '@/app/api/lib/backendProxy';

export const { GET, POST, PUT, PATCH, DELETE, OPTIONS } = createBackendProxyHandlers({
  upstreamPrefix: '/api/dashboards',
  trailingSlashWhenEmpty: true,
});

// Server-side proxy should use service name in Docker; browser uses NEXT_PUBLIC_API_URL

export const getBackendUrl = (): string => {
  const raw =
    process.env.NEXT_PUBLIC_API_URL ||
    process.env.NEXT_PUBLIC_BACKEND_URL ||
    'http://localhost:8000';
  return raw.replace(/\/$/, '');
};

/**
 * Public MCP endpoint shown to users for AI assistants (Claude, ChatGPT, Cursor).
 * Set NEXT_PUBLIC_MCP_URL where MCP has its own public host (production:
 * https://mcp.aicser.com/mcp); otherwise it is the API URL's /mcp path.
 */
/** The MCP address people give their AI assistant: this app's own address (it passes /mcp through to the server),
 * never the server's internal one. NEXT_PUBLIC_MCP_URL overrides it. */
export const getMcpUrl = (): string => {
  const explicit = (process.env.NEXT_PUBLIC_MCP_URL || '').trim();
  if (explicit) return explicit.replace(/\/$/, '');
  if (typeof window !== 'undefined' && window.location?.origin) return `${window.location.origin}/mcp`;
  return `${getBackendUrl()}/mcp`;
};

/** Used by API route proxy (server-side). Prefer API_TARGET for Docker (chat2chart-server). */
export const getBackendUrlForApi = (): string => {
  const raw =
    process.env.API_TARGET ||
    process.env.NEXT_PUBLIC_API_URL ||
    'http://localhost:8000';
  return raw.replace(/\/$/, '');
};

/**
 * Next.js server-side proxy → FastAPI. Prefer API_TARGET (Docker service name) so
 * `localhost:8000` inside the client container is not used by mistake.
 */
export const getBackendUrlForProxy = (): string => {
  const raw =
    process.env.API_TARGET ||
    process.env.NEXT_PUBLIC_API_URL ||
    process.env.NEXT_PUBLIC_BACKEND_URL ||
    'http://localhost:8000';
  return raw.replace(/\/$/, '');
};

/**
 * The Content-Security-Policy of Aicser's pages. Scripts run only with this response's nonce, or when loaded by one
 * that did ('strict-dynamic'): markup someone managed to inject can't run any.
 *
 * - WebAssembly (Pyodide, spreadsheets, DuckDB) needs 'wasm-unsafe-eval'; workers are made from blobs.
 * - Office's own script library evaluates strings, so its pages allow that; nothing else does.
 * - AISER_CSP=report only reports (browser console), AISER_CSP=off leaves scripts alone.
 */
export type CspOptions = { nonce: string; ancestors?: string[]; office?: boolean; dev?: boolean };

export function contentSecurityPolicy({ nonce, ancestors, office, dev }: CspOptions): string {
  const script = ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", "'wasm-unsafe-eval'"];
  if (office || dev) script.push("'unsafe-eval'");
  const policy = [
    `script-src ${script.join(' ')}`,
    "script-src-attr 'none'",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
  ];
  if (ancestors?.length) policy.push(`frame-ancestors 'self' ${ancestors.join(' ')}`);
  return policy.join('; ');
}

export function cspMode(): 'enforce' | 'report' | 'off' {
  const mode = (process.env.AISER_CSP || '').trim().toLowerCase();
  return mode === 'report' || mode === 'off' ? mode : 'enforce';
}

export function newNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

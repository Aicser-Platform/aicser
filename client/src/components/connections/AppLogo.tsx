'use client';

import React, { useState } from 'react';
import type { CatalogApp } from '@/components/connections/AppsCatalog';
import { GATEWAY_LOGOS } from '@/components/connections/gatewayLogos';

/** The app's own logo on a white tile (logos are drawn for light backgrounds); its initial when there is none. */
export function AppLogo({ app }: { app: Pick<CatalogApp, 'id' | 'name' | 'logo'> }) {
  const [broken, setBroken] = useState(false);
  const own = app.id.startsWith('oc:') && GATEWAY_LOGOS.has(app.id.slice(3)) ? `/logos/gateway/${app.id.slice(3)}.svg` : null;
  // Gateway apps without a logo of their own: their site's icon, fetched once by the server.
  const site = app.id.startsWith('oc:') ? `/api/connections/apps/logo/${encodeURIComponent(app.id.slice(3))}` : null;
  const src = app.logo || own || site;
  if (!src || broken) {
    return (
      <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-sm font-semibold" aria-hidden>
        {app.name.slice(0, 1)}
      </span>
    );
  }
  return (
    <span className="flex size-9 shrink-0 items-center justify-center rounded-md border bg-white" aria-hidden>
      {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/no-noninteractive-element-interactions -- small static logos; onError is a load event */}
      <img src={src} alt="" width={20} height={20} loading="lazy" className="size-5 object-contain" onError={() => setBroken(true)} />
    </span>
  );
}

'use client';

import React, { useMemo, useState } from 'react';
import { Copy } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Segmented } from '@/components/aicser-ui/segmented';
import { notify } from '@/lib/ui/notify';
import { getBackendUrl } from '@/utils/backendUrl';

/**
 * "Embed for your customers": the server-side signing flow (Power BI embed tokens / Looker signed
 * embed / Metabase locked parameters). The host app's backend calls /api/embed/sign with an Aicser
 * API key and the customer's locked filters, then renders the returned URL in an iframe. Every
 * query made with that token is pinned to those filters on Aicser's side.
 */
export function EmbedDeveloperGuide() {
  const t = useTranslations('embed_guide');
  const message = notify;
  const [lang, setLang] = useState<'curl' | 'node' | 'python'>('node');
  const [client, setClient] = useState<'react' | 'js' | 'iframe'>('react');
  const api = useMemo(() => {
    try {
      return getBackendUrl().replace(/\/$/, '');
    } catch {
      return 'https://your-aicser-server';
    }
  }, []);

  const body = `{"resource_id": "<DASHBOARD_ID>", "locked_filters": [{"field": "tenant_id", "value": "<CUSTOMER_ID>"}], "expires_in_minutes": 60, "allowed_domains": ["app.example.com"]}`;
  const snippets: Record<typeof lang, string> = {
    curl: `curl -X POST ${api}/api/embed/sign \\
  -H "Authorization: Bearer $AICSER_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '${body}'`,
    node: `// npm install @aicser/embed — on your server: the API key must stay secret.
import { signEmbedUrl } from "@aicser/embed/server";

app.get("/analytics-token", async (req, res) => {
  const { token } = await signEmbedUrl({
    baseUrl: "${api}",
    apiKey: process.env.AICSER_API_KEY,
    dashboardId: "<DASHBOARD_ID>",
    lockedFilters: [{ field: "tenant_id", value: req.user.tenantId }],
    allowedDomains: ["app.example.com"],
  });
  res.json({ token });
});`,
    python: `# pip install aicser-embed — on your server: the API key must stay secret.
import os
from aicser_embed import sign_embed_url

embed = sign_embed_url(
    base_url="${api}",
    api_key=os.environ["AICSER_API_KEY"],
    dashboard_id="<DASHBOARD_ID>",
    locked_filters=[{"field": "tenant_id", "value": customer.id}],
    allowed_domains=["app.example.com"],
)
return {"token": embed.token}`,
  };
  const appUrl = typeof window !== 'undefined' ? window.location.origin : 'https://app.aicser.com';
  const clientSnippets: Record<typeof client, string> = {
    react: `import { AicserDashboard } from "@aicser/embed/react";

<AicserDashboard
  baseUrl="${appUrl}"
  dashboardId="<DASHBOARD_ID>"
  getToken={() => fetch("/analytics-token").then((r) => r.json()).then((d) => d.token)}
/>`,
    js: `import { embedDashboard } from "@aicser/embed";

const dashboard = embedDashboard(document.getElementById("analytics"), "<DASHBOARD_ID>", {
  baseUrl: "${appUrl}",
  getToken: () => fetch("/analytics-token").then((r) => r.json()).then((d) => d.token),
});
// dashboard.setFilters([...]), dashboard.refresh(), dashboard.exportImage("pdf")`,
    iframe: `<!-- The url from step 2 opens once: create a new one for every page view. -->
<iframe src="{url}" width="100%" height="720" style="border:0" allow="fullscreen"></iframe>`,
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      message.success(t('copied'));
    } catch {
      message.info(t('copy_manually'));
    }
  };

  const code = (text: string) => (
    <div className="relative">
      <pre className="m-0 overflow-x-auto whitespace-pre rounded-md bg-muted p-3 pr-12 text-xs">{text}</pre>
      <Button
        variant="ghost"
        size="icon"
        aria-label={t('copy')}
        onClick={() => void copy(text)}
        className="absolute top-1.5 right-1.5"
      >
        <Copy />
      </Button>
    </div>
  );

  return (
    <AicserUi>
      <Card>
        <CardContent className="flex flex-col gap-3">
          <h3 className="m-0 text-sm font-medium">{t('title')}</h3>
          <p className="m-0 text-sm text-muted-foreground">{t('intro')}</p>
          <div>
            <span className="text-sm font-medium">{t('step1')}</span>
            <p className="m-0 mt-0.5 text-sm text-muted-foreground">{t('step1_desc')}</p>
          </div>
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium">{t('step2')}</span>
              <Segmented
                size="sm"
                label={t('step2')}
                value={lang}
                onChange={setLang}
                options={[
                  { value: 'node', label: 'Node.js' },
                  { value: 'python', label: 'Python' },
                  { value: 'curl', label: 'curl' },
                ]}
              />
            </div>
            <p className="m-0 text-sm text-muted-foreground">{t('step2_desc')}</p>
            {code(snippets[lang])}
          </div>
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium">{t('step3')}</span>
              <Segmented
                size="sm"
                label={t('step3')}
                value={client}
                onChange={setClient}
                options={[
                  { value: 'react', label: 'React' },
                  { value: 'js', label: 'JavaScript' },
                  { value: 'iframe', label: 'iframe' },
                ]}
              />
            </div>
            <p className="m-0 text-sm text-muted-foreground">{t('step3_desc')}</p>
            {code(clientSnippets[client])}
          </div>
          <p className="m-0 text-xs text-muted-foreground">{t('security_note')}</p>
        </CardContent>
      </Card>
    </AicserUi>
  );
}

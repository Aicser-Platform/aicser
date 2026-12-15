import React from 'react';
import { UiText } from '@/lib/i18n/uiText';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ slug: string }> };

export default async function EmbeddedChartPage({ params }: Props) {
  const { slug } = await params;
  return (
    <div style={{ padding: 24 }}>
      <h2><UiText s="Embedded Chart" /></h2>
      <p><UiText s="Chart slug:" /> {slug || ''}</p>
    </div>
  );
}

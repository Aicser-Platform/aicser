'use client';

import React from 'react';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Tabs, TabsList, TabsTrigger } from '@/components/aicser-ui/tabs';

/**
 * A page's sections, right under its title (Activity / Runs on its own / Saved; Assets / Glossary).
 * One rule everywhere: underline tabs switch sections; a pill switch (Segmented) only switches views
 * of the same content and sits next to that content.
 */
export function PageSectionTabs<K extends string>({ value, onChange, items }: {
  value: K;
  onChange: (key: K) => void;
  items: { key: K; label: React.ReactNode }[];
}) {
  return (
    <AicserUi>
      <Tabs className="page-section-tabs" value={value} onValueChange={(k) => onChange(k as K)}>
        <TabsList variant="line">
          {items.map((i) => (
            <TabsTrigger key={i.key} value={i.key}>{i.label}</TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
    </AicserUi>
  );
}

export default PageSectionTabs;

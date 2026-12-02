'use client';

import React from 'react';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/aicser-ui/accordion';
import { AicserUi } from '@/components/aicser-ui/scope';

/** Power features folded by default: the basics come first, as in Datawrapper's Refine tab.
 * Opens by itself when the chart already uses what's inside. */
export const AdvancedCollapse: React.FC<{ title: React.ReactNode; active?: boolean; children: React.ReactNode }> = ({
  title,
  active,
  children,
}) => (
  <AicserUi>
    <Accordion
      type="single"
      collapsible
      defaultValue={active ? 'advanced' : undefined}
      className="pp-advanced-collapse"
    >
      <AccordionItem value="advanced" className="border-b-0">
        <AccordionTrigger className="py-2 text-xs font-normal hover:no-underline">{title}</AccordionTrigger>
        <AccordionContent>{children}</AccordionContent>
      </AccordionItem>
    </Accordion>
  </AicserUi>
);

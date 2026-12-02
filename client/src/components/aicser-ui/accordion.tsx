'use client';

import * as React from 'react';
import { Accordion as A } from 'radix-ui';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/ui/utils';

/** Sections that open and close (replaces AntD Collapse). */
const Accordion = A.Root;

function AccordionItem({ className, ...props }: React.ComponentProps<typeof A.Item>) {
  return <A.Item data-slot="accordion-item" className={cn('border-b last:border-b-0', className)} {...props} />;
}

function AccordionTrigger({ className, children, ...props }: React.ComponentProps<typeof A.Trigger>) {
  return (
    <A.Header className="m-0 flex">
      <A.Trigger className={cn('flex flex-1 items-center justify-between gap-2 py-3 text-left text-sm font-medium hover:underline [&[data-state=open]>svg]:rotate-180', className)} {...props}>
        {children}
        <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform" aria-hidden />
      </A.Trigger>
    </A.Header>
  );
}

function AccordionContent({ className, children, ...props }: React.ComponentProps<typeof A.Content>) {
  return <A.Content className="overflow-hidden text-sm" {...props}><div className={cn('pb-3', className)}>{children}</div></A.Content>;
}

export { Accordion, AccordionItem, AccordionTrigger, AccordionContent };

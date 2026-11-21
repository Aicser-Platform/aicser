'use client';

import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { AlertDialog as A } from 'radix-ui';
import { Button } from '@/components/aicser-ui/button';

type ConfirmOptions = { title: React.ReactNode; description?: React.ReactNode; okText?: React.ReactNode; cancelText?: React.ReactNode; danger?: boolean };

function ConfirmDialog({ open, onOpenChange, title, description, okText = 'OK', cancelText = 'Cancel', danger, onConfirm }:
  ConfirmOptions & { open: boolean; onOpenChange: (o: boolean) => void; onConfirm: () => void }) {
  return (
    <A.Root open={open} onOpenChange={onOpenChange}>
      <A.Portal>
        <div className="aicser-ui">
          <A.Overlay className="fixed inset-0 z-[1050] bg-black/10 backdrop-blur-[2px]" />
          <A.Content className="fixed top-1/2 left-1/2 z-[1050] grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-3 rounded-xl bg-popover p-5 text-sm text-popover-foreground ring-1 ring-foreground/10 sm:max-w-md">
            <A.Title className="m-0 text-base font-semibold">{title}</A.Title>
            {description ? <A.Description className="m-0 text-muted-foreground">{description}</A.Description> : <A.Description className="sr-only">{title}</A.Description>}
            <div className="mt-2 flex justify-end gap-2">
              <A.Cancel asChild><Button variant="outline">{cancelText}</Button></A.Cancel>
              <A.Action asChild><Button variant={danger ? 'destructive' : 'default'} onClick={onConfirm}>{okText}</Button></A.Action>
            </div>
          </A.Content>
        </div>
      </A.Portal>
    </A.Root>
  );
}

/** Ask before doing something (replaces AntD Modal.confirm): resolves true when the person confirms. */
function confirm(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const done = (ok: boolean) => {
      resolve(ok);
      setTimeout(() => { root.unmount(); host.remove(); }, 0);
    };
    let answered = false;
    root.render(
      <ConfirmDialog {...options} open onConfirm={() => { answered = true; done(true); }}
        onOpenChange={(o) => { if (!o && !answered) done(false); }} />,
    );
  });
}

/** A button that asks first (replaces AntD Popconfirm around a button). */
function ConfirmButton({ confirmation, onConfirm, children, ...props }:
  Omit<React.ComponentProps<typeof Button>, 'onClick'> & { confirmation: ConfirmOptions; onConfirm: () => void }) {
  return (
    <Button {...props} onClick={async () => { if (await confirm(confirmation)) onConfirm(); }}>{children}</Button>
  );
}

export { confirm, ConfirmButton, ConfirmDialog };

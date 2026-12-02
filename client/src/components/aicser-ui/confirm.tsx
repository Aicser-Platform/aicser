'use client';

/**
 * Ask before doing something, or tell the person one thing, in a small dialog (replaces AntD Modal.confirm /
 * Modal.info / Popconfirm). One <DialogHost /> sits in Providers, inside the app's providers, so what a dialog
 * shows keeps translations and theme. Without a host (tests, embeds) a dialog mounts on its own.
 */
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { AlertDialog as A } from 'radix-ui';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';

type ConfirmOptions = { title: React.ReactNode; description?: React.ReactNode; okText?: React.ReactNode; cancelText?: React.ReactNode; danger?: boolean };

/** A dialog request. `onOk` may return a promise: the button waits, and the dialog stays open if it fails. */
type DialogRequest = ConfirmOptions & {
  /** "notice" shows one button (info, warning, error, success); "confirm" shows two. */
  kind?: 'confirm' | 'notice';
  onOk?: () => unknown;
  onCancel?: () => void;
};

function ConfirmDialog({ open, onOpenChange, title, description, okText, cancelText, danger, onConfirm, kind = 'confirm', busy }:
  ConfirmOptions & { open: boolean; onOpenChange: (o: boolean) => void; onConfirm: () => void; kind?: 'confirm' | 'notice'; busy?: boolean }) {
  let t: ((k: string) => string) | null = null;
  try {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    t = useTranslations('common');
  } catch {
    t = null;
  }
  const ok = okText ?? (t ? t(kind === 'notice' ? 'ok' : 'confirm') : 'OK');
  const cancel = cancelText ?? (t ? t('cancel') : 'Cancel');
  return (
    <A.Root open={open} onOpenChange={onOpenChange}>
      <A.Portal>
        <div className="aicser-ui">
          <A.Overlay className="fixed inset-0 z-[1050] bg-black/10 backdrop-blur-[2px]" />
          <A.Content className="fixed top-1/2 left-1/2 z-[1050] grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-3 rounded-xl bg-popover p-5 text-sm text-popover-foreground ring-1 ring-foreground/10 sm:max-w-md">
            <A.Title className="m-0 text-base font-semibold">{title}</A.Title>
            {description ? <A.Description asChild><div className="m-0 text-muted-foreground">{description}</div></A.Description> : <A.Description className="sr-only">{title}</A.Description>}
            <div className="mt-2 flex justify-end gap-2">
              {kind === 'confirm' ? <A.Cancel asChild><Button variant="outline" disabled={busy}>{cancel}</Button></A.Cancel> : null}
              <Button variant={danger ? 'destructive' : 'default'} disabled={busy} onClick={onConfirm} autoFocus={kind === 'notice'}>{ok}</Button>
            </div>
          </A.Content>
        </div>
      </A.Portal>
    </A.Root>
  );
}

type Open = DialogRequest & { id: number };
let nextId = 1;
let hostSetter: ((fn: (list: Open[]) => Open[]) => void) | null = null;

/** One dialog: closes itself when answered; waits for a promise from onOk. */
function Dialog({ request, onClosed }: { request: Open; onClosed: () => void }) {
  const [open, setOpen] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const close = () => { setOpen(false); setTimeout(onClosed, 200); };
  const confirmIt = async () => {
    try {
      const r = request.onOk?.();
      if (r && typeof (r as Promise<unknown>).then === 'function') {
        setBusy(true);
        await r;
      }
      close();
    } catch {
      setBusy(false); // the action failed: leave the dialog open so the person can retry or cancel
    }
  };
  return (
    <ConfirmDialog {...request} open={open} busy={busy} onConfirm={() => void confirmIt()}
      onOpenChange={(o) => { if (!o && !busy) { request.onCancel?.(); close(); } }} />
  );
}

/** Mount once, inside the app's providers. */
function DialogHost() {
  const [list, setList] = React.useState<Open[]>([]);
  React.useEffect(() => {
    hostSetter = setList;
    return () => { if (hostSetter === setList) hostSetter = null; };
  }, []);
  return <>{list.map((r) => <Dialog key={r.id} request={r} onClosed={() => setList((l) => l.filter((x) => x.id !== r.id))} />)}</>;
}

/** Open a dialog; returns a function that closes it. */
function openDialog(request: DialogRequest): () => void {
  const id = nextId++;
  if (hostSetter) {
    const set = hostSetter;
    set((l) => [...l, { ...request, id }]);
    return () => set((l) => l.filter((x) => x.id !== id));
  }
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const gone = () => setTimeout(() => { root.unmount(); host.remove(); }, 0);
  root.render(<Dialog request={{ ...request, id }} onClosed={gone} />);
  return gone;
}

/** Ask before doing something: resolves true when the person confirms. */
function confirm(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    openDialog({ ...options, onOk: () => resolve(true), onCancel: () => resolve(false) });
  });
}

/** A button that asks first (replaces AntD Popconfirm around a button). */
function ConfirmButton({ confirmation, onConfirm, children, ...props }:
  Omit<React.ComponentProps<typeof Button>, 'onClick'> & { confirmation: ConfirmOptions; onConfirm: () => void }) {
  return (
    <Button {...props} onClick={async () => { if (await confirm(confirmation)) onConfirm(); }}>{children}</Button>
  );
}

export { confirm, openDialog, ConfirmButton, ConfirmDialog, DialogHost };
export type { ConfirmOptions, DialogRequest };

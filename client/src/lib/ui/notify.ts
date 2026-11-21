/**
 * Short messages ("Saved", "Couldn't load") for every page, on the app's one toast area (sonner, mounted in
 * Providers). Same shape as AntD's `message` — success / error / warning / info / loading / open / destroy — so
 * moving a file off AntD is an import change, not a rewrite. Works outside components too (stores, services).
 */
import { createElement, type ReactNode } from 'react';
import { toast } from 'sonner';

type Options = { content: ReactNode; key?: string | number; duration?: number; onClick?: () => void };
type Content = ReactNode | Options;
type Kind = 'success' | 'error' | 'warning' | 'info' | 'loading';

/** AntD durations are seconds (0 = until closed); sonner's are milliseconds. */
const ms = (seconds?: number) => (seconds === undefined ? undefined : seconds === 0 ? Infinity : seconds * 1000);

function show(kind: Kind, content: Content, duration?: number, onClose?: () => void): () => void {
  const opts = typeof content === 'object' && content !== null && 'content' in (content as object)
    ? (content as Options)
    : ({ content: content as ReactNode } as Options);
  // A clickable message (e.g. "Continue on its own page") reads as a link inside the toast.
  const body = opts.onClick
    ? createElement('button', { type: 'button', onClick: opts.onClick, style: { all: 'unset', cursor: 'pointer', textDecoration: 'underline' } }, opts.content)
    : opts.content;
  const id = toast[kind](body as never, {
    id: opts.key,
    duration: kind === 'loading' && duration === undefined && opts.duration === undefined ? Infinity : ms(opts.duration ?? duration),
    onAutoClose: onClose,
    onDismiss: onClose,
  });
  const close = () => toast.dismiss(id);
  return Object.assign(close, { then: (fn: () => void) => Promise.resolve().then(fn) });
}

export const notify = {
  success: (content: Content, duration?: number, onClose?: () => void) => show('success', content, duration, onClose),
  error: (content: Content, duration?: number, onClose?: () => void) => show('error', content, duration, onClose),
  warning: (content: Content, duration?: number, onClose?: () => void) => show('warning', content, duration, onClose),
  info: (content: Content, duration?: number, onClose?: () => void) => show('info', content, duration, onClose),
  loading: (content: Content, duration?: number, onClose?: () => void) => show('loading', content, duration, onClose),
  warn: (content: Content, duration?: number) => show('warning', content, duration),
  open: (o: Options & { type?: Kind }) => show(o.type ?? 'info', o),
  destroy: (key?: string | number) => (key === undefined ? toast.dismiss() : toast.dismiss(key)),
};

export type Notify = typeof notify;

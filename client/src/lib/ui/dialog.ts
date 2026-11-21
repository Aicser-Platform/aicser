/**
 * "Are you sure?" and one-line notices for every page, on the kit's dialog (one DialogHost in Providers).
 * Same shape as AntD's Modal.confirm / info / warning / error / success, so moving a call off AntD is a rename.
 * For anything bigger than a question (a viewer, a form) use the kit's Dialog component instead.
 */
import type { ReactNode } from 'react';
import { openDialog } from '@/components/aicser-ui/confirm';

type Options = {
  title?: ReactNode;
  content?: ReactNode;
  okText?: ReactNode;
  cancelText?: ReactNode;
  okType?: 'primary' | 'danger' | 'default' | string;
  okButtonProps?: { danger?: boolean };
  /** May return a promise: the button waits, and the dialog stays open if it rejects. */
  onOk?: (...args: unknown[]) => unknown;
  onCancel?: (...args: unknown[]) => unknown;
  // AntD presentation options, accepted and ignored: the kit dialog has one look.
  icon?: ReactNode;
  centered?: boolean;
  closable?: boolean;
  maskClosable?: boolean;
};

function open(kind: 'confirm' | 'notice', o: Options) {
  const destroy = openDialog({
    kind,
    title: o.title ?? '',
    description: o.content,
    okText: o.okText,
    cancelText: o.cancelText,
    danger: o.okType === 'danger' || Boolean(o.okButtonProps?.danger),
    onOk: o.onOk ? () => o.onOk!() : undefined,
    onCancel: o.onCancel ? () => void o.onCancel!() : undefined,
  });
  return { destroy };
}

export const dialog = {
  confirm: (o: Options) => open('confirm', o),
  info: (o: Options) => open('notice', o),
  success: (o: Options) => open('notice', o),
  warning: (o: Options) => open('notice', o),
  error: (o: Options) => open('notice', o),
};

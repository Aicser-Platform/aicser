'use client';

import React from 'react';
import { useTranslations } from 'next-intl';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { Spinner } from '@/components/aicser-ui/spinner';
import { cn } from '@/lib/ui/utils';

export type ApprovalBusy = 'allow' | 'remember' | 'decline' | null;

/**
 * One way to ask a person before something changes, wherever it is asked (Ask, a task card, the assistant
 * beside a file, an outside AI client's link): who asks · what changes · how risky · Allow, Decline, and
 * "Allow for this task" when the action may be allowed once for the rest of the task.
 */
export function ApprovalCard({
  title,
  who,
  risky = false,
  riskReason,
  children,
  onAllow,
  onDecline,
  onRemember,
  busy = null,
  disabled = false,
  allowLabel,
  declineLabel,
  footer,
  className,
}: {
  /** What will happen, in the person's words ("Send the report to 3 people"). */
  title: React.ReactNode;
  /** Who asks: "Aicser", an assistant's name or an outside client ("Claude Code"). */
  who?: string;
  /** Sensitive (money, people, outside sharing, deleting): shown before the buttons. */
  risky?: boolean;
  riskReason?: React.ReactNode;
  /** What changes: a before → after preview or the values it will use. */
  children?: React.ReactNode;
  onAllow?: () => void;
  onDecline?: () => void;
  /** Allow this kind of action again for the rest of the task without asking. */
  onRemember?: () => void;
  busy?: ApprovalBusy;
  disabled?: boolean;
  allowLabel?: string;
  declineLabel?: string;
  /** Replaces the buttons (e.g. "waiting for the people who decide"). */
  footer?: React.ReactNode;
  className?: string;
}) {
  const t = useTranslations('approval_card');
  const Icon = risky ? ShieldAlert : ShieldCheck;
  const off = disabled || busy !== null;
  return (
    <div
      role="group"
      aria-label={t('aria')}
      className={cn('flex flex-col gap-2 rounded-lg border bg-card p-3 text-sm', risky && 'border-destructive/40', className)}
    >
      <div className="flex items-start gap-2">
        <Icon className={cn('mt-0.5 size-4 shrink-0', risky ? 'text-destructive' : 'text-primary')} aria-hidden />
        <div className="flex min-w-0 flex-col gap-0.5">
          {who ? <span className="text-xs text-muted-foreground">{t('asks', { who })}</span> : null}
          <span className="font-medium">{title}</span>
        </div>
      </div>
      {children ? <div className="min-w-0">{children}</div> : null}
      {risky ? (
        <p className="m-0 text-xs text-destructive">{riskReason || t('risk_default')}</p>
      ) : null}
      {footer ?? (
        <div className="flex flex-wrap gap-2">
          {onAllow ? (
            <Button size="sm" disabled={off} onClick={onAllow}>
              {busy === 'allow' ? <Spinner /> : null}
              {allowLabel || t('allow')}
            </Button>
          ) : null}
          {onRemember ? (
            <Button size="sm" variant="outline" disabled={off} onClick={onRemember} title={t('remember_tip')}>
              {busy === 'remember' ? <Spinner /> : null}
              {t('remember')}
            </Button>
          ) : null}
          {onDecline ? (
            <Button size="sm" variant="ghost" disabled={off} onClick={onDecline}>
              {busy === 'decline' ? <Spinner /> : null}
              {declineLabel || t('decline')}
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
}

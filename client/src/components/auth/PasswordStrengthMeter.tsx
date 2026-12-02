'use client';

/**
 * Live password-strength bar + requirement checklist, shown while the user types
 * a new password on signup / password reset.
 *
 * Same visual language and i18n keys as the invite-accept flow's inline strength
 * meter (client/ee/src/ee/app/(auth)/invite/accept/page.tsx) — extracted here as a
 * shared, reusable component for the CE-side auth pages (login signup, reset
 * password) which had no strength feedback at all.
 */

import React, { useMemo } from 'react';
import { Check, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Progress } from '@/components/aicser-ui/progress';

export interface PasswordStrengthChecks {
  length: boolean;
  uppercase: boolean;
  lowercase: boolean;
  number: boolean;
}

export function computePasswordChecks(password: string): PasswordStrengthChecks {
  return {
    length: password.length >= 8,
    uppercase: /[A-Z]/.test(password),
    lowercase: /[a-z]/.test(password),
    number: /[0-9]/.test(password),
  };
}

export function computePasswordScore(checks: PasswordStrengthChecks): number {
  return Object.values(checks).filter(Boolean).length;
}

const Req: React.FC<{ met: boolean; label: string }> = ({ met, label }) => (
  <span className="flex items-center gap-1.5">
    {met ? (
      <Check className="size-3.5 text-green-600" aria-hidden />
    ) : (
      <X className="size-3.5 text-muted-foreground" aria-hidden />
    )}
    <span className={met ? 'text-xs text-foreground' : 'text-xs text-muted-foreground'}>{label}</span>
  </span>
);

export interface PasswordStrengthMeterProps {
  password: string;
}

export const PasswordStrengthMeter: React.FC<PasswordStrengthMeterProps> = ({ password }) => {
  const t = useTranslations('auth');

  const checks = useMemo(() => computePasswordChecks(password), [password]);
  const score = computePasswordScore(checks);

  const strength = useMemo(() => {
    if (!password) return { label: '', color: '#d9d9d9', percent: 0 };
    if (score <= 1) return { label: t('password_strength_weak'), color: '#ff4d4f', percent: 25 };
    if (score === 2) return { label: t('password_strength_fair'), color: '#faad14', percent: 50 };
    if (score === 3) return { label: t('password_strength_good'), color: '#1677ff', percent: 75 };
    return { label: t('password_strength_strong'), color: '#52c41a', percent: 100 };
  }, [password, score, t]);

  if (!password) return null;

  return (
    <AicserUi>
      <div className="mb-4">
        <div className="mb-1 flex items-center justify-between">
          <span className="text-xs text-muted-foreground">{t('password_strength')}</span>
          {strength.label ? (
            <span className="text-xs font-semibold" style={{ color: strength.color }}>{strength.label}</span>
          ) : null}
        </div>
        <Progress value={strength.percent} tone={score <= 1 ? 'danger' : 'default'} className="mb-2.5" />
        <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 rounded-lg border bg-muted/40 px-3.5 py-2.5">
          <Req met={checks.length} label={t('password_rule_min_8')} />
          <Req met={checks.uppercase} label={t('password_rule_uppercase')} />
          <Req met={checks.number} label={t('password_rule_number')} />
          <Req met={checks.lowercase} label={t('password_rule_lowercase')} />
        </div>
      </div>
    </AicserUi>
  );
};

export default PasswordStrengthMeter;

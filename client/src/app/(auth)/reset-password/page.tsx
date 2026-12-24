'use client';

import { useEffect, useMemo, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { updateUserPassword } from '@/auth/updatePassword';
import { MARKETING_HOME_URL, PRIVACY_URL, TERMS_URL } from '@/constants/legalUrls';
import { PasswordStrengthMeter } from '@/components/auth/PasswordStrengthMeter';
import '../login/login.css';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Field, FieldError, FieldLabel } from '@/components/aicser-ui/field';
import { Input } from '@/components/aicser-ui/input';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Spinner } from '@/components/aicser-ui/spinner';
import { friendlyError } from '@/utils/friendlyError';

export const dynamic = 'force-dynamic';

type ResetMode = 'link' | 'code';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function PasswordInput({
  id,
  value,
  onChange,
  placeholder,
  invalid,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  invalid?: boolean;
}) {
  const t = useTranslations('auth');
  const [visible, setVisible] = useState(false);
  return (
    <div className="login-password">
      <Input
        id={id}
        type={visible ? 'text' : 'password'}
        value={value}
        placeholder={placeholder}
        autoComplete="new-password"
        aria-invalid={invalid || undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={t(visible ? 'hide_password' : 'show_password')}
      >
        {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
}

export default function ResetPasswordPage() {
  const t = useTranslations('auth');
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams?.get('token') || '';
  const isSupabaseRecovery = searchParams?.get('provider') === 'supabase';
  const initialMode = useMemo<ResetMode>(() => (token ? 'link' : 'code'), [token]);
  const [mode, setMode] = useState<ResetMode>(initialMode);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errors, setErrors] = useState<Partial<Record<'email' | 'code' | 'password' | 'confirmPassword', string>>>({});

  useEffect(() => {
    if (!isSupabaseRecovery) return;
    import('@/ee-lazy/completeSupabaseRedirectSession').then((mod) => {
      mod.completeSupabaseRedirectSession?.().catch(() => undefined);
    });
  }, [isSupabaseRecovery]);

  const onFinish = async () => {
    const nextErrors: typeof errors = {};
    if (mode === 'code' && !isSupabaseRecovery) {
      if (!email.trim()) nextErrors.email = t('email_required');
      else if (!EMAIL_RE.test(email.trim())) nextErrors.email = t('email_invalid');
      if (!code.trim()) nextErrors.code = t('recovery_code_required');
    }
    if (!password) nextErrors.password = t('new_password_required');
    else if (password.length < 8) nextErrors.password = t('new_password_min');
    if (!confirmPassword) nextErrors.confirmPassword = t('confirm_password_required');
    else if (password !== confirmPassword) nextErrors.confirmPassword = t('passwords_no_match');
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;

    setLoading(true);
    setMessage(null);
    setError(null);
    try {
      if (isSupabaseRecovery) {
        await updateUserPassword(password);
        setMessage(t('reset_password_success'));
      } else {
        const payload =
          mode === 'link'
            ? { token, password }
            : { email: email.trim(), code: code.trim(), password };
        const res = await fetch('/api/auth/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(payload),
        });
        const data = (await res.json().catch(() => ({}))) as { message?: string; detail?: string };
        if (!res.ok) {
          throw new Error(data.detail || data.message || t('reset_password_failed'));
        }
        setMessage(data.message || t('reset_password_success'));
      }
    } catch (err) {
      setError(friendlyError(err, t('reset_password_failed')));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AicserUi>
      <div className="login-page">
        <div className="login-form-section">
          <div className="login-auth-panel">
            <div className="form-card">
              <a
                href={MARKETING_HOME_URL}
                className="logo-section"
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t('logo_home_aria')}
              >
                <Image src="/aiser-logo.png" alt={t('logo_alt')} width={40} height={40} priority />
                <span className="logo-name">Aicser</span>
              </a>

              <h1 className="login-reset-title">{t('reset_password')}</h1>
              <p className="form-subtitle">{t('reset_password_subtitle')}</p>

              {token && !isSupabaseRecovery ? (
                <Segmented
                  className="auth-mode-tabs mb-3 w-full"
                  value={mode}
                  onChange={setMode}
                  label={`${t('reset_with_link')} / ${t('reset_with_code')}`}
                  options={[
                    { label: t('reset_with_link'), value: 'link' },
                    { label: t('reset_with_code'), value: 'code' },
                  ]}
                />
              ) : null}

              {message ? (
                <Alert
                  variant="success"
                  className="login-error-alert"
                  action={
                    <Button variant="link" size="sm" onClick={() => router.push('/login')}>
                      {t('go_to_login')}
                    </Button>
                  }
                >
                  {message}
                </Alert>
              ) : null}
              {error ? <Alert variant="destructive" className="login-error-alert">{error}</Alert> : null}

              <form
                className="flex flex-col gap-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  void onFinish();
                }}
              >
                {mode === 'code' && !isSupabaseRecovery ? (
                  <>
                    <Field>
                      <FieldLabel htmlFor="reset-email">{t('email')}</FieldLabel>
                      <Input
                        id="reset-email"
                        type="email"
                        placeholder={t('email_placeholder')}
                        autoComplete="email"
                        inputMode="email"
                        autoCapitalize="none"
                        autoCorrect="off"
                        required
                        aria-invalid={errors.email ? true : undefined}
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                      />
                      {errors.email ? <FieldError>{errors.email}</FieldError> : null}
                    </Field>

                    <Field>
                      <FieldLabel htmlFor="reset-code">{t('recovery_code')}</FieldLabel>
                      <Input
                        id="reset-code"
                        placeholder={t('recovery_code_placeholder')}
                        autoComplete="one-time-code"
                        required
                        aria-invalid={errors.code ? true : undefined}
                        value={code}
                        onChange={(e) => setCode(e.target.value)}
                      />
                      {errors.code ? <FieldError>{errors.code}</FieldError> : null}
                    </Field>
                  </>
                ) : null}

                <Field>
                  <FieldLabel htmlFor="reset-password">{t('new_password')}</FieldLabel>
                  <PasswordInput
                    id="reset-password"
                    value={password}
                    onChange={setPassword}
                    placeholder={t('new_password')}
                    invalid={Boolean(errors.password)}
                  />
                  {errors.password ? <FieldError>{errors.password}</FieldError> : null}
                </Field>

                <PasswordStrengthMeter password={password} />

                <Field>
                  <FieldLabel htmlFor="reset-confirm">{t('confirm_password')}</FieldLabel>
                  <PasswordInput
                    id="reset-confirm"
                    value={confirmPassword}
                    onChange={setConfirmPassword}
                    placeholder={t('confirm_password')}
                    invalid={Boolean(errors.confirmPassword)}
                  />
                  {errors.confirmPassword ? <FieldError>{errors.confirmPassword}</FieldError> : null}
                </Field>

                <div className="login-submit-item">
                  <Button type="submit" className="w-full" size="lg" disabled={loading || !!message}>
                    {loading ? <Spinner /> : null}
                    {t('reset_password_action')}
                  </Button>
                </div>
              </form>

              <p className="terms-privacy-text">
                <Link href="/login">{t('sign_in_link')}</Link>
                <span> | </span>
                <a href={TERMS_URL} target="_blank" rel="noopener noreferrer">
                  {t('terms_of_service')}
                </a>
                <span> | </span>
                <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer">
                  {t('privacy_policy')}
                </a>
              </p>
            </div>
          </div>
        </div>

        <div className="login-branding-section">
          <div className="branding-content">
            <p className="branding-title">{t('welcome_title')}</p>
            <p className="branding-subtitle">{t('welcome_subtitle')}</p>
            <p className="branding-subtitle">
              <Link href="/discover">{t('explore_discover')}</Link>
            </p>
            <Image
              src="/Aiser Demo Gif.gif"
              alt={t('demo_alt')}
              width={360}
              height={300}
              className="demo-image"
              priority
              unoptimized
            />
          </div>
        </div>
      </div>
    </AicserUi>
  );
}

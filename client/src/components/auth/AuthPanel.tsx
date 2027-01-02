'use client';

import { useState, useEffect, useCallback, useRef, type ReactNode } from 'react';
import { Eye, EyeOff, KeyRound, X } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useAuthStore as useAuth } from '@/stores/useAuthStore';
import { TelegramLoginButton } from '@/components/auth/TelegramLoginButton';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { getDefaultAppPath } from '@/utils/appPaths';
import { holdReturnPath, safeReturnPath, takeReturnPath } from '@/lib/returnTo';
import { MARKETING_HOME_URL, PRIVACY_URL, TERMS_URL } from '@/constants/legalUrls';
import { PasswordStrengthMeter } from '@/components/auth/PasswordStrengthMeter';
import type { SupabaseOAuthProvider } from '@/ee';
import '@/app/(auth)/login/login.css';
import { TwoFactorStep } from '@/components/auth/TwoFactorStep';
import { TWO_FACTOR_EVENT, TwoFactorRequiredError, pendingTwoFactor } from '@/auth/twoFactor';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Field, FieldError, FieldLabel } from '@/components/aicser-ui/field';
import { Input } from '@/components/aicser-ui/input';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Separator } from '@/components/aicser-ui/separator';
import { Spinner } from '@/components/aicser-ui/spinner';
import { heldClaimTicket, resumeTrialWorkspace } from '@/lib/sandboxClaim';
import { UiText, useUiText } from '@/lib/i18n/uiText';
import { plainError } from '@/lib/ui/plainError';
import { HumanCheck } from '@/lib/auth/humanCheck';
import { passkeyCancelled, passkeysSupported, signInWithPasskey } from '@/lib/auth/passkeys';

const IS_EE = process.env.NEXT_PUBLIC_EDITION === 'enterprise';
const AUTH_PROVIDER = (process.env.NEXT_PUBLIC_AUTH_PROVIDER ?? '').trim().toLowerCase();
const IS_SUPABASE_AUTH = IS_EE && (AUTH_PROVIDER === 'supabase' || AUTH_PROVIDER === 'supbase');
const IS_KEYCLOAK_SSO = IS_EE && (process.env.NEXT_PUBLIC_SSO_PROVIDER ?? '').trim().toLowerCase() === 'keycloak';
const IS_ENTRA_SSO = IS_EE && (process.env.NEXT_PUBLIC_SSO_PROVIDER ?? '').trim().toLowerCase() === 'entra';

const SUPABASE_OAUTH_PROVIDER_LABELS: Record<SupabaseOAuthProvider, string> = {
  google: 'Google',
  github: 'GitHub',
  azure: 'Microsoft',
};

function GoogleGlyph() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" aria-hidden>
      <circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path d="M12 8.2v3.3h4.2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function GitHubGlyph() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" aria-hidden>
      <path
        fill="currentColor"
        d="M12 2C6.48 2 2 6.58 2 12.26c0 4.52 2.87 8.35 6.84 9.71.5.1.68-.22.68-.49 0-.24-.01-.87-.01-1.71-2.78.62-3.37-1.37-3.37-1.37-.45-1.18-1.11-1.5-1.11-1.5-.91-.64.07-.63.07-.63 1 .07 1.53 1.06 1.53 1.06.9 1.57 2.36 1.12 2.94.86.09-.67.35-1.12.63-1.38-2.22-.26-4.55-1.14-4.55-5.07 0-1.12.39-2.03 1.03-2.75-.1-.26-.45-1.32.1-2.75 0 0 .84-.27 2.75 1.05a9.3 9.3 0 0 1 5 0c1.91-1.32 2.75-1.05 2.75-1.05.55 1.43.2 2.49.1 2.75.64.72 1.03 1.63 1.03 2.75 0 3.94-2.34 4.8-4.57 5.06.36.32.68.94.68 1.9 0 1.37-.01 2.48-.01 2.81 0 .27.18.6.69.49A10.04 10.04 0 0 0 22 12.26C22 6.58 17.52 2 12 2z"
      />
    </svg>
  );
}

function MicrosoftGlyph() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" aria-hidden>
      <rect x="3" y="3" width="8" height="8" fill="currentColor" />
      <rect x="13" y="3" width="8" height="8" fill="currentColor" />
      <rect x="3" y="13" width="8" height="8" fill="currentColor" />
      <rect x="13" y="13" width="8" height="8" fill="currentColor" />
    </svg>
  );
}

const SUPABASE_OAUTH_PROVIDER_ICONS: Record<SupabaseOAuthProvider, ReactNode> = {
  google: <GoogleGlyph />,
  github: <GitHubGlyph />,
  azure: <MicrosoftGlyph />,
};

const CONFIGURED_SUPABASE_OAUTH_PROVIDERS: SupabaseOAuthProvider[] = (
  process.env.NEXT_PUBLIC_SUPABASE_OAUTH_PROVIDERS || 'google'
)
  .split(',')
  .map((provider) => provider.trim().toLowerCase())
  .filter(
    (provider): provider is SupabaseOAuthProvider =>
      provider === 'google' || provider === 'github' || provider === 'azure'
  );
const SUPABASE_OAUTH_PROVIDERS: SupabaseOAuthProvider[] =
  CONFIGURED_SUPABASE_OAUTH_PROVIDERS.length > 0 ? CONFIGURED_SUPABASE_OAUTH_PROVIDERS : ['google'];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_RE = /^[A-Za-z0-9_]{3,30}$/;

function PasswordInput({
  id,
  value,
  onChange,
  placeholder,
  autoComplete,
  invalid,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  autoComplete: string;
  invalid?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="login-password">
      <Input
        id={id}
        type={visible ? 'text' : 'password'}
        value={value}
        placeholder={placeholder}
        autoComplete={autoComplete}
        aria-invalid={invalid || undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? 'Hide password' : 'Show password'}
      >
        {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
}

export interface AuthPanelProps {
  /** 'page': the /login page (reads ?next= and ?mode=, finishes SSO redirects). 'modal': inside AuthModal. */
  variant?: 'page' | 'modal';
  /** Modal: where to go once signed in (defaults to the app's start page). */
  next?: string;
  /** Modal: open on sign-up instead of sign-in. */
  initialMode?: 'signin' | 'signup';
  /** Leave out "Log in with Telegram" (the page that links a Telegram already has one). */
  hideTelegram?: boolean;
}

/**
 * Sign in or sign up: email and password, Google (and other configured providers), company SSO and
 * Telegram. The same panel is the /login page and the sign-in modal that public pages and trial
 * workspaces open, so there is one sign-in to keep secure.
 */
export function AuthPanel({ variant = 'page', next: nextProp, initialMode, hideTelegram }: AuthPanelProps) {
  const uiText = useUiText();
  const inModal = variant === 'modal';
  const t = useTranslations('auth');
  const ts = useTranslations('sandbox');
  const searchParams = useSearchParams();
  const nextParam = inModal ? nextProp : searchParams?.get('next');
  // The page a shared link or an invitation was opening, from ?next= or held before leaving to sign in elsewhere
  // (Google, Microsoft, Keycloak and email confirmations come back to /login without it).
  const [held, setHeld] = useState<string | null>(null);
  const heldRef = useRef<string | null>(null);
  useEffect(() => {
    if (inModal) return;
    heldRef.current = takeReturnPath();
    setHeld(heldRef.current);
  }, [inModal]);
  const safeNext = safeReturnPath(nextParam) ?? held;
  const destination = safeNext ?? getDefaultAppPath();
  const destinationNow = () => safeReturnPath(nextParam) ?? heldRef.current ?? getDefaultAppPath();
  // A modal sign-in reloads into the destination, so every store starts from the new account.
  const goTo = (path: string) => (inModal ? window.location.assign(path) : router.push(path));
  // Keeping a trial workspace: any sign-in here ends on /keep-workspace (sandboxClaim).
  const [claimTicket, setClaimTicket] = useState<string | null>(null);
  const [resuming, setResuming] = useState(false);
  useEffect(() => setClaimTicket(heldClaimTicket()), []);
  const initialSignUp = inModal
    ? initialMode === 'signup'
    : searchParams?.get('signup') === '1' ||
      searchParams?.get('mode') === 'signup' ||
      searchParams?.get('mode') === 'register';
  const [isSignUp, setIsSignUp] = useState(initialSignUp);
  const [identifier, setIdentifier] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errors, setErrors] = useState<
    Partial<Record<'identifier' | 'username' | 'password' | 'confirmPassword', string>>
  >({});
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotMessage, setForgotMessage] = useState<string | null>(null);
  const [forgotError, setForgotError] = useState<string | null>(null);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotEmailError, setForgotEmailError] = useState<string | null>(null);
  const [ssoLoading, setSsoLoading] = useState(false);
  const [oauthLoadingProvider, setOauthLoadingProvider] = useState<SupabaseOAuthProvider | null>(null);
  const [signupMessage, setSignupMessage] = useState<string | null>(null);
  const [canPasskey, setCanPasskey] = useState(false);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyError, setPasskeyError] = useState<string | null>(null);
  useEffect(() => setCanPasskey(passkeysSupported() && !IS_KEYCLOAK_SSO && !IS_ENTRA_SSO), []);
  const {
    login,
    signup,
    forgotPassword,
    actionLoading: loading,
    isAuthenticated,
    authLoading,
    loginError,
    clearLoginError,
  } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (inModal || authLoading || isAuthenticated) return;
    const next = searchParams?.get('next');
    if (next?.startsWith('/reset-password') && !next.startsWith('//')) {
      router.replace(next);
    }
  }, [inModal, authLoading, isAuthenticated, router, searchParams]);

  // The page leaves once someone is signed in. Not the modal: a trial guest is signed in already.
  useEffect(() => {
    if (inModal || authLoading || !isAuthenticated) return;
    router.replace(safeReturnPath(searchParams?.get('next')) ?? heldRef.current ?? getDefaultAppPath());
  }, [inModal, authLoading, isAuthenticated, router, searchParams]);

  useEffect(() => {
    if (inModal || (!IS_KEYCLOAK_SSO && !IS_ENTRA_SSO)) return;
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    if (!code) return;
    setSsoLoading(true);
    const complete = IS_ENTRA_SSO
      ? import('@/ee-lazy/handleEntraCallback').then(
          (m) => (c: string) => m.handleEntraCallback(c, params.get('state'))
        )
      : import('@/ee-lazy/handleKeycloakCallback').then((m) => m.handleKeycloakCallback);
    complete.then(async (handleCallback) => {
      try {
        await handleCallback(code);
        router.push(heldRef.current ?? getDefaultAppPath());
      } catch {
        clearLoginError();
      } finally {
        setSsoLoading(false);
      }
    });
  }, [inModal, clearLoginError, router]);

  // Supabase email-confirmation / magic-link redirects land back here with the
  // session already established client-side by supabase-js — exchange it for
  // an Aicser session instead of leaving the user staring at the login form.
  // Only run when the URL actually has callback material; otherwise a leftover
  // Supabase session after logout would auto-login again.
  useEffect(() => {
    if (inModal || !IS_EE || isAuthenticated) return;
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    const hash = (url.hash || '').replace(/^#/, '');
    const hp = hash ? new URLSearchParams(hash) : null;
    const hasCallback =
      url.searchParams.has('code') ||
      (hp != null &&
        (hp.has('access_token') ||
          hp.has('refresh_token') ||
          ['recovery', 'signup', 'magiclink', 'invite'].includes(hp.get('type') || '')));
    if (!hasCallback) return;

    import('@/ee-lazy/completeSupabaseRedirectSession')
      .then(async (mod) => {
        const completed = await mod.completeSupabaseRedirectSession();
        if (completed) {
          useAuth.getState().init();
        }
      })
      .catch(() => undefined); // a second step opens through TWO_FACTOR_EVENT
  }, [inModal, isAuthenticated]);

  const switchMode = useCallback(
    (signUp: boolean) => {
      setIsSignUp(signUp);
      clearLoginError();
      setSignupMessage(null);
      setUsername('');
      setPassword('');
      setConfirmPassword('');
      setErrors({});
      if (inModal) return;
      const params = new URLSearchParams(window.location.search);
      if (signUp) {
        params.set('mode', 'signup');
      } else {
        params.delete('mode');
        params.delete('signup');
      }
      const qs = params.toString();
      router.replace(qs ? `/login?${qs}` : '/login', { scroll: false });
    },
    [inModal, clearLoginError, router]
  );

  const [twoFactorToken, setTwoFactorToken] = useState<string | null>(null);
  useEffect(() => {
    const read = () => setTwoFactorToken(pendingTwoFactor());
    read();
    window.addEventListener(TWO_FACTOR_EVENT, read);
    return () => window.removeEventListener(TWO_FACTOR_EVENT, read);
  }, []);

  // Signed in now: init loads the account and the redirect above takes over.
  const finishSignIn = () => {
    setTwoFactorToken(null);
    if (inModal) {
      window.location.assign(destination);
      return;
    }
    useAuth.getState().init();
  };

  const onPasskey = async () => {
    clearLoginError();
    setPasskeyError(null);
    setPasskeyBusy(true);
    try {
      const result = await signInWithPasskey();
      const { clearIntentionalLogout } = await import('@/auth/logoutBarrier');
      clearIntentionalLogout();
      if (result.supabase) {
        const mod = await import('@/ee-lazy/completeSupabasePasskey');
        await mod.completeSupabasePasskey(result.supabase.token_hash);
      }
      finishSignIn();
    } catch (e) {
      if (e instanceof TwoFactorRequiredError) setTwoFactorToken(e.loginToken);
      else if (!passkeyCancelled(e)) setPasskeyError(plainError(e, t('passkey_failed')));
    } finally {
      setPasskeyBusy(false);
    }
  };

  const focusField = (id: string) => {
    if (typeof document === 'undefined') return;
    requestAnimationFrame(() => document.getElementById(id)?.focus());
  };

  const onFinish = async () => {
    const nextErrors: typeof errors = {};
    if (!identifier.trim()) nextErrors.identifier = t('email_required');
    else if (!EMAIL_RE.test(identifier.trim())) nextErrors.identifier = t('email_invalid');
    if (isSignUp) {
      if (!username.trim()) nextErrors.username = t('username_required');
      else if (!USERNAME_RE.test(username.trim())) nextErrors.username = t('username_rules');
    }
    if (!password) nextErrors.password = t('password_required');
    else if (password.length < (isSignUp ? 8 : 6))
      nextErrors.password = isSignUp ? t('password_min_signup') : t('password_min');
    if (isSignUp) {
      if (!confirmPassword) nextErrors.confirmPassword = t('confirm_password_required');
      else if (password !== confirmPassword) nextErrors.confirmPassword = t('passwords_no_match');
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) {
      clearLoginError();
      if (nextErrors.identifier) focusField('auth-email');
      else if (nextErrors.username) focusField('auth-username');
      else if (nextErrors.password) focusField('auth-password');
      else if (nextErrors.confirmPassword) focusField('auth-confirm');
      return;
    }

    clearLoginError();
    try {
      if (isSignUp) {
        const signupResult = await signup(identifier.trim(), username.trim(), password);
        if (signupResult?.is_verified) {
          goTo(destination);
        } else {
          holdReturnPath(destination); // the confirmation link opens /login in a new tab
          setSignupMessage(signupResult?.message ?? 'Check your email to confirm your account.');
        }
        return;
      }

      await login(identifier.trim(), password);
      goTo(destination);
    } catch (e) {
      if (e instanceof TwoFactorRequiredError) {
        setTwoFactorToken(e.loginToken);
        return;
      }
      const message = plainError(e, '');
      const lower = message.toLowerCase();
      if (isSignUp && (lower.includes('username') || lower.includes('user name'))) {
        setErrors({ username: t('username_rules') });
        clearLoginError();
        focusField('auth-username');
      } else if (
        lower.includes('email') &&
        (lower.includes('already') || lower.includes('registered') || lower.includes('exists'))
      ) {
        setErrors({ identifier: t('email_taken') });
        clearLoginError();
        focusField('auth-email');
      } else if (lower.includes('email') && (lower.includes('valid') || lower.includes('invalid'))) {
        setErrors({ identifier: t('email_invalid') });
        clearLoginError();
        focusField('auth-email');
      }
    }
  };

  const openForgotPassword = () => {
    setForgotEmail(identifier);
    setForgotEmailError(null);
    setForgotMessage(null);
    setForgotError(null);
    setForgotOpen(true);
  };

  const onForgotFinish = async () => {
    if (!forgotEmail.trim()) {
      setForgotEmailError(t('email_required'));
      return;
    }
    if (!EMAIL_RE.test(forgotEmail.trim())) {
      setForgotEmailError(t('email_invalid'));
      return;
    }
    setForgotLoading(true);
    setForgotMessage(null);
    setForgotError(null);
    try {
      const message = await forgotPassword(forgotEmail.trim());
      setForgotMessage(message || t('reset_email_sent'));
    } catch (err) {
      setForgotError(plainError(err, t('reset_send_failed')));
    } finally {
      setForgotLoading(false);
    }
  };

  const onSupabaseOAuth = async (provider: SupabaseOAuthProvider) => {
    clearLoginError();
    setOauthLoadingProvider(provider);
    try {
      // A trial guest leaving for Google signs out of the trial first, or the return to /login would
      // find them signed in and skip finishing the new sign-in. Their work waits on the claim ticket.
      if (inModal && useAuth.getState().isAuthenticated) await useAuth.getState().logout();
      holdReturnPath(destinationNow());
      const mod = await import('@/ee-lazy/loginWithSupabaseOAuth');
      await mod.loginWithSupabaseOAuth(provider, inModal ? destination : undefined);
    } catch {
      setOauthLoadingProvider(null);
    }
  };

  const reason = inModal ? '' : (searchParams?.get('reason') ?? '');

  if (twoFactorToken && inModal) {
    return <TwoFactorStep loginToken={twoFactorToken} onDone={finishSignIn} onCancel={() => setTwoFactorToken(null)} />;
  }
  if (twoFactorToken) {
    return (
      <AicserUi>
        <div className="login-page">
          <div className="login-form-section">
            <div className="login-auth-panel">
              <div className="form-card">
                <TwoFactorStep
                  loginToken={twoFactorToken}
                  onDone={finishSignIn}
                  onCancel={() => setTwoFactorToken(null)}
                />
              </div>
            </div>
          </div>
        </div>
      </AicserUi>
    );
  }

  const card = (
    <>
      {inModal ? null : (
        <a
          href={MARKETING_HOME_URL}
          className="logo-section"
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t('logo_home_aria')}
        >
          <Image src="/aiser-logo.png" alt={t('logo_alt')} width={40} height={40} priority />
          <span className="logo-name"><UiText s="Aicser" /></span>
        </a>
      )}

      <h1 className="login-heading">{isSignUp ? t('create_account') : t('welcome_back')}</h1>
      <p className="login-lead">
        {claimTicket ? ts('keep_login_lead') : isSignUp ? t('signup_lead') : t('signin_lead')}
      </p>

      <Segmented
        className="auth-mode-tabs"
        value={isSignUp ? 'signup' : 'signin'}
        onChange={(value) => switchMode(value === 'signup')}
        label={`${t('sign_in')} / ${t('sign_up')}`}
        options={[
          { label: t('sign_in'), value: 'signin' },
          { label: t('sign_up'), value: 'signup' },
        ]}
      />
      {signupMessage ? (
        <Alert
          variant="success"
          title={signupMessage}
          className="login-error-alert"
          action={
            <Button variant="ghost" size="icon-sm" aria-label={uiText("Close")} onClick={() => setSignupMessage(null)}>
              <X />
            </Button>
          }
        >
          <UiText s="Once confirmed, you'll be signed in automatically." />
        </Alert>
      ) : loginError ? (
        <Alert
          variant="destructive"
          className="login-error-alert"
          action={
            <Button variant="ghost" size="icon-sm" aria-label={uiText("Close")} onClick={clearLoginError}>
              <X />
            </Button>
          }
        >
          {loginError}
        </Alert>
      ) : null}

      {['session_expired', 'session_idle', 'ip_not_allowed', 'account_suspended', 'trial_over'].includes(reason) ? (
        <Alert variant="info" className="mb-4">
          {t(`signed_out_${reason}`)}
        </Alert>
      ) : null}
      <form
        className="login-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void onFinish();
        }}
      >
        <Field data-invalid={errors.identifier ? true : undefined}>
          <FieldLabel htmlFor="auth-email">{t('email')}</FieldLabel>
          <Input
            id="auth-email"
            type="email"
            placeholder={t('email_placeholder')}
            autoComplete="email"
            inputMode="email"
            autoCapitalize="none"
            autoCorrect="off"
            aria-invalid={errors.identifier ? true : undefined}
            value={identifier}
            autoFocus
            onChange={(e) => {
              setIdentifier(e.target.value);
              if (errors.identifier) setErrors((current) => ({ ...current, identifier: undefined }));
            }}
          />
          {errors.identifier ? <FieldError>{errors.identifier}</FieldError> : null}
        </Field>

        {isSignUp ? (
          <Field data-invalid={errors.username ? true : undefined}>
            <FieldLabel htmlFor="auth-username">{t('username')}</FieldLabel>
            <Input
              id="auth-username"
              placeholder={t('username_placeholder')}
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              aria-invalid={errors.username ? true : undefined}
              value={username}
              onChange={(e) => {
                setUsername(e.target.value);
                if (errors.username) setErrors((current) => ({ ...current, username: undefined }));
              }}
            />
            {errors.username ? (
              <FieldError>{errors.username}</FieldError>
            ) : (
              <p className="login-field-hint">{t('username_hint')}</p>
            )}
          </Field>
        ) : null}

        <Field>
          <FieldLabel htmlFor="auth-password">{t('password')}</FieldLabel>
          <PasswordInput
            id="auth-password"
            value={password}
            onChange={setPassword}
            placeholder={t('password')}
            autoComplete={isSignUp ? 'new-password' : 'current-password'}
            invalid={Boolean(errors.password)}
          />
          {errors.password ? <FieldError>{errors.password}</FieldError> : null}
        </Field>

        {isSignUp ? <PasswordStrengthMeter password={password} /> : null}

        {!isSignUp ? (
          <div className="login-forgot-row">
            <button type="button" className="login-inline-link" onClick={openForgotPassword}>
              {t('forgot_password')}
            </button>
          </div>
        ) : null}

        {isSignUp ? (
          <Field>
            <FieldLabel htmlFor="auth-confirm">{t('confirm_password')}</FieldLabel>
            <PasswordInput
              id="auth-confirm"
              value={confirmPassword}
              onChange={setConfirmPassword}
              placeholder={t('confirm_password')}
              autoComplete="new-password"
              invalid={Boolean(errors.confirmPassword)}
            />
            {errors.confirmPassword ? <FieldError>{errors.confirmPassword}</FieldError> : null}
          </Field>
        ) : null}

        <HumanCheck />
        <div className="login-submit-item">
          <Button type="submit" className="w-full" size="lg" disabled={loading}>
            {loading ? <Spinner /> : null}
            {isSignUp ? t('sign_up') : t('sign_in')}
          </Button>
        </div>
      </form>

      {canPasskey && !isSignUp ? (
        <div className="login-submit-item">
          <Button
            type="button"
            className="w-full"
            size="lg"
            variant="outline"
            disabled={passkeyBusy}
            onClick={() => void onPasskey()}
          >
            {passkeyBusy ? <Spinner /> : <KeyRound />}
            {t('passkey_sign_in')}
          </Button>
          {passkeyError ? <FieldError>{passkeyError}</FieldError> : null}
        </div>
      ) : null}

      {IS_EE ? (
        <>
          {IS_SUPABASE_AUTH ? (
            <>
              <div className="login-divider flex items-center gap-3">
                <Separator className="flex-1" />
                <span>{t('or_continue_with')}</span>
                <Separator className="flex-1" />
              </div>
              <div className="login-oauth-buttons">
                {SUPABASE_OAUTH_PROVIDERS.map((provider) => (
                  <Button
                    key={provider}
                    className="login-sso-btn w-full"
                    size="lg"
                    variant="outline"
                    disabled={Boolean(oauthLoadingProvider)}
                    onClick={() => void onSupabaseOAuth(provider)}
                  >
                    {oauthLoadingProvider === provider ? <Spinner /> : SUPABASE_OAUTH_PROVIDER_ICONS[provider]}
                    {t('continue_with_provider', {
                      provider: SUPABASE_OAUTH_PROVIDER_LABELS[provider],
                    })}
                  </Button>
                ))}
              </div>
            </>
          ) : IS_KEYCLOAK_SSO || IS_ENTRA_SSO ? (
            <>
              <div className="login-divider flex items-center gap-3">
                <Separator className="flex-1" />
                <span>{t('or_continue_with')}</span>
                <Separator className="flex-1" />
              </div>
              <Button
                className="login-sso-btn w-full"
                size="lg"
                variant="outline"
                disabled={ssoLoading}
                onClick={async () => {
                  setSsoLoading(true);
                  holdReturnPath(destinationNow());
                  try {
                    if (IS_ENTRA_SSO) {
                      const mod = await import('@/ee-lazy/loginWithEntra');
                      await mod.loginWithEntra();
                    } else {
                      const mod = await import('@/ee-lazy/loginWithKeycloak');
                      mod.loginWithKeycloak();
                    }
                  } catch {
                    setSsoLoading(false);
                  }
                }}
              >
                {ssoLoading ? <Spinner /> : null}
                {IS_ENTRA_SSO ? t('continue_with_microsoft') : t('continue_with_org')}
              </Button>
            </>
          ) : null}
        </>
      ) : null}

      {hideTelegram ? null : <TelegramLoginButton next={destination} />}
      {inModal ? null : claimTicket ? (
        <Button
          type="button"
          variant="link"
          className="auth-try-link"
          disabled={resuming}
          onClick={() => {
            setResuming(true);
            resumeTrialWorkspace(claimTicket).catch(() => setResuming(false));
          }}
        >
          {ts('back_to_trial')}
        </Button>
      ) : null}

      <p className="terms-privacy-text">
        {t('terms_agree')}{' '}
        <a href={TERMS_URL} target="_blank" rel="noopener noreferrer">
          {t('terms_of_service')}
        </a>{' '}
        {t('and')}{' '}
        <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer">
          {t('privacy_policy')}
        </a>
      </p>
    </>
  );
  const forgotDialog = (
    <Dialog open={forgotOpen} onOpenChange={setForgotOpen}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('reset_password')}</DialogTitle>
          <DialogDescription>{t('reset_instructions')}</DialogDescription>
        </DialogHeader>
        {forgotMessage ? <Alert variant="success">{forgotMessage}</Alert> : null}
        {forgotError ? <Alert variant="destructive">{forgotError}</Alert> : null}
        {forgotMessage && !IS_SUPABASE_AUTH ? (
          <Button
            variant="link"
            className="w-full"
            onClick={() => {
              setForgotOpen(false);
              router.push('/reset-password');
            }}
          >
            {t('reset_with_code')}
          </Button>
        ) : null}
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void onForgotFinish();
          }}
        >
          <Field>
            <FieldLabel htmlFor="forgot-email">{t('email')}</FieldLabel>
            <Input
              id="forgot-email"
              type="email"
              placeholder={t('email_placeholder')}
              autoComplete="email"
              inputMode="email"
              autoCapitalize="none"
              autoCorrect="off"
              aria-invalid={forgotEmailError ? true : undefined}
              value={forgotEmail}
              onChange={(e) => setForgotEmail(e.target.value)}
            />
            {forgotEmailError ? <FieldError>{forgotEmailError}</FieldError> : null}
          </Field>
          <HumanCheck />
          <Button type="submit" className="w-full" disabled={forgotLoading}>
            {forgotLoading ? <Spinner /> : null}
            {t('send_instructions')}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );

  if (inModal) {
    return (
      <div className="login-auth-modal">
        {card}
        {forgotDialog}
      </div>
    );
  }

  return (
    <AicserUi>
      <div className="login-page">
        <div className="login-form-section">
          <div className="login-auth-panel">
            <div className="form-card">{card}</div>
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
              src="/images/login-preview.png"
              alt={t('demo_alt')}
              width={420}
              height={232}
              className="demo-image"
              priority
            />
          </div>
        </div>

        {forgotDialog}
      </div>
    </AicserUi>
  );
}

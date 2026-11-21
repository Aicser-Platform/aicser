'use client';

import { useState, useEffect, useCallback, type ReactNode } from 'react';
import { Alert, Button, Form, Input, Modal, Divider, Segmented } from 'antd';
import { GithubOutlined, GoogleOutlined, LockOutlined, UserOutlined, WindowsOutlined } from '@ant-design/icons';
import Image from 'next/image';
import Link from 'next/link';
import { useAuthStore as useAuth } from '@/stores/useAuthStore';
import { TelegramLoginButton } from '@/components/auth/TelegramLoginButton';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { getDefaultAppPath } from '@/utils/appPaths';
import { MARKETING_HOME_URL, PRIVACY_URL, TERMS_URL } from '@/constants/legalUrls';
import { PasswordStrengthMeter } from '@/components/auth/PasswordStrengthMeter';
import type { SupabaseOAuthProvider } from '@/ee';
import './login.css';
import { TwoFactorStep } from '@/components/auth/TwoFactorStep';
import { TWO_FACTOR_EVENT, TwoFactorRequiredError, pendingTwoFactor } from '@/auth/twoFactor';

export const dynamic = 'force-dynamic';

const IS_EE = process.env.NEXT_PUBLIC_EDITION === 'enterprise';
const AUTH_PROVIDER = (process.env.NEXT_PUBLIC_AUTH_PROVIDER ?? '').trim().toLowerCase();
const IS_SUPABASE_AUTH =
  IS_EE && (AUTH_PROVIDER === 'supabase' || AUTH_PROVIDER === 'supbase');
const IS_KEYCLOAK_SSO =
  IS_EE && (process.env.NEXT_PUBLIC_SSO_PROVIDER ?? '').trim().toLowerCase() === 'keycloak';
const IS_ENTRA_SSO = IS_EE && (process.env.NEXT_PUBLIC_SSO_PROVIDER ?? '').trim().toLowerCase() === 'entra';

const SUPABASE_OAUTH_PROVIDER_LABELS: Record<SupabaseOAuthProvider, string> = {
  google: 'Google',
  github: 'GitHub',
  azure: 'Microsoft',
};

const SUPABASE_OAUTH_PROVIDER_ICONS: Record<SupabaseOAuthProvider, ReactNode> = {
  google: <GoogleOutlined />,
  github: <GithubOutlined />,
  azure: <WindowsOutlined />,
};

const CONFIGURED_SUPABASE_OAUTH_PROVIDERS: SupabaseOAuthProvider[] = (
  process.env.NEXT_PUBLIC_SUPABASE_OAUTH_PROVIDERS || 'google'
)
  .split(',')
  .map((provider) => provider.trim().toLowerCase())
  .filter((provider): provider is SupabaseOAuthProvider =>
    provider === 'google' || provider === 'github' || provider === 'azure',
  );
const SUPABASE_OAUTH_PROVIDERS: SupabaseOAuthProvider[] =
  CONFIGURED_SUPABASE_OAUTH_PROVIDERS.length > 0 ? CONFIGURED_SUPABASE_OAUTH_PROVIDERS : ['google'];

interface FormValues {
  identifier: string;
  password: string;
  username?: string;
  confirmPassword?: string;
}

interface ForgotPasswordValues {
  email: string;
}

export default function LoginPage() {
  const t = useTranslations('auth');
  const searchParams = useSearchParams();
  const [sandboxOn, setSandboxOn] = useState(false);
  useEffect(() => {
    fetch('/api/sandbox/config')
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => setSandboxOn(Boolean(c?.enabled)))
      .catch(() => undefined);
  }, []);
  const initialSignUp =
    searchParams?.get('signup') === '1' ||
    searchParams?.get('mode') === 'signup' ||
    searchParams?.get('mode') === 'register';
  const [isSignUp, setIsSignUp] = useState(initialSignUp);
  const [signupPassword, setSignupPassword] = useState('');
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotMessage, setForgotMessage] = useState<string | null>(null);
  const [forgotError, setForgotError] = useState<string | null>(null);
  const [ssoLoading, setSsoLoading] = useState(false);
  const [oauthLoadingProvider, setOauthLoadingProvider] = useState<SupabaseOAuthProvider | null>(null);
  const [signupMessage, setSignupMessage] = useState<string | null>(null);
  const [authForm] = Form.useForm<FormValues>();
  const [forgotForm] = Form.useForm<ForgotPasswordValues>();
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
    if (authLoading || isAuthenticated) return;
    const next = searchParams?.get('next');
    if (next?.startsWith('/reset-password') && !next.startsWith('//')) {
      router.replace(next);
    }
  }, [authLoading, isAuthenticated, router, searchParams]);

  useEffect(() => {
    if (authLoading || !isAuthenticated) return;
    const next = searchParams?.get('next');
    const dest = next && next.startsWith('/') && !next.startsWith('//') ? next : getDefaultAppPath();
    router.replace(dest);
  }, [authLoading, isAuthenticated, router, searchParams]);

  useEffect(() => {
    if (!IS_KEYCLOAK_SSO && !IS_ENTRA_SSO) return;
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    if (!code) return;
    setSsoLoading(true);
    const complete = IS_ENTRA_SSO
      ? import('@/ee-lazy/handleEntraCallback').then((m) => (c: string) => m.handleEntraCallback(c, params.get('state')))
      : import('@/ee-lazy/handleKeycloakCallback').then((m) => m.handleKeycloakCallback);
    complete.then(async (handleCallback) => {
      try {
        await handleCallback(code);
        router.push(getDefaultAppPath());
      } catch (err: unknown) {
        clearLoginError();
        console.error(err);
      } finally {
        setSsoLoading(false);
      }
    });
  }, [clearLoginError, router]);

  // Supabase email-confirmation / magic-link redirects land back here with the
  // session already established client-side by supabase-js — exchange it for
  // an Aicser session instead of leaving the user staring at the login form.
  // Only run when the URL actually has callback material; otherwise a leftover
  // Supabase session after logout would auto-login again.
  useEffect(() => {
    if (!IS_EE || isAuthenticated) return;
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

    import('@/ee-lazy/completeSupabaseRedirectSession').then(async (mod) => {
      const completed = await mod.completeSupabaseRedirectSession();
      if (completed) {
        useAuth.getState().init();
      }
    }).catch(() => undefined); // a second step opens through TWO_FACTOR_EVENT
  }, [isAuthenticated]);

  const switchMode = useCallback(
    (signUp: boolean) => {
      setIsSignUp(signUp);
      clearLoginError();
      setSignupMessage(null);
      setSignupPassword('');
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
    [clearLoginError, router],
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
    useAuth.getState().init();
  };

  const onFinish = async (values: FormValues) => {
    clearLoginError();
    try {
      if (isSignUp) {
        if (!values.username) return;
        if (values.password !== values.confirmPassword) return;
        const signupResult = await signup(values.identifier, values.username, values.password);
        if (signupResult?.is_verified) {
          router.push(getDefaultAppPath());
        } else {
          setSignupMessage(signupResult?.message ?? 'Check your email to confirm your account.');
        }
        return;
      }

      await login(values.identifier, values.password);
      const next = searchParams?.get('next');
      const dest = next && next.startsWith('/') && !next.startsWith('//') ? next : getDefaultAppPath();
      router.push(dest);
    } catch (e) {
      // loginError is set in the store; a second step isn't an error
      if (e instanceof TwoFactorRequiredError) setTwoFactorToken(e.loginToken);
    }
  };

  const openForgotPassword = () => {
    const email = authForm.getFieldValue('identifier');
    if (email) {
      forgotForm.setFieldsValue({ email });
    }
    setForgotMessage(null);
    setForgotError(null);
    setForgotOpen(true);
  };

  const onForgotFinish = async (values: ForgotPasswordValues) => {
    setForgotLoading(true);
    setForgotMessage(null);
    setForgotError(null);
    try {
      const message = await forgotPassword(values.email);
      setForgotMessage(message || t('reset_email_sent'));
    } catch (err) {
      setForgotError(err instanceof Error ? err.message : t('reset_send_failed'));
    } finally {
      setForgotLoading(false);
    }
  };

  const onSupabaseOAuth = async (provider: SupabaseOAuthProvider) => {
    clearLoginError();
    setOauthLoadingProvider(provider);
    try {
      const mod = await import('@/ee-lazy/loginWithSupabaseOAuth');
      await mod.loginWithSupabaseOAuth(provider);
    } catch (err) {
      console.error(err);
      setOauthLoadingProvider(null);
    }
  };

  if (twoFactorToken) {
    return (
      <div className="login-page">
        <div className="login-form-section">
          <div className="login-auth-panel">
            <div className="form-card">
              <TwoFactorStep loginToken={twoFactorToken} onDone={finishSignIn} onCancel={() => setTwoFactorToken(null)} />
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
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

            <Segmented
              block
              size="middle"
              className="auth-mode-tabs"
              value={isSignUp ? 'signup' : 'signin'}
              onChange={(value) => switchMode(value === 'signup')}
              options={[
                { label: t('sign_in'), value: 'signin' },
                { label: t('sign_up'), value: 'signup' },
              ]}
            />
            {signupMessage ? (
              <Alert
                type="success"
                showIcon
                title={signupMessage}
                description="Once confirmed, you'll be signed in automatically."
                className="login-error-alert"
                closable
                onClose={() => setSignupMessage(null)}
              />
            ) : loginError ? (
              <Alert
                type="error"
                showIcon
                title={loginError}
                className="login-error-alert"
                closable
                onClose={clearLoginError}
              />
            ) : null}

            {['session_expired', 'session_idle', 'ip_not_allowed', 'account_suspended'].includes(searchParams?.get('reason') ?? '') ? (
              // Signed out by the organization's sign-in rules: say which, so it isn't a mystery.
              <Alert type="info" showIcon style={{ marginBottom: 16 }} message={t(`signed_out_${searchParams?.get('reason')}`)} />
            ) : null}
            <Form
              form={authForm}
              key={isSignUp ? 'signup' : 'signin'}
              name="auth"
              onFinish={onFinish}
              layout="vertical"
              size="large"
              requiredMark
            >
              <Form.Item
                name="identifier"
                label={t('email')}
                required
                rules={[
                  { required: true, message: t('email_required') },
                  { type: 'email', message: t('email_invalid') },
                ]}
              >
                <Input
                  placeholder={t('email_placeholder')}
                  autoComplete="email"
                  inputMode="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                />
              </Form.Item>

              {isSignUp ? (
                <Form.Item
                  name="username"
                  label={t('username')}
                  required
                  rules={[
                    { required: true, message: t('username_required') },
                    { min: 3, message: t('username_min') },
                  ]}
                >
                  <Input prefix={<UserOutlined />} placeholder={t('username')} autoComplete="username" />
                </Form.Item>
              ) : null}

              <Form.Item
                name="password"
                required
                label={t('password')}
                rules={[
                  { required: true, message: t('password_required') },
                  { min: isSignUp ? 8 : 6, message: isSignUp ? t('password_min_signup') : t('password_min') },
                ]}
              >
                <Input.Password
                  prefix={<LockOutlined />}
                  placeholder={t('password')}
                  autoComplete={isSignUp ? 'new-password' : 'current-password'}
                  onChange={(e) => isSignUp && setSignupPassword(e.target.value)}
                />
              </Form.Item>

              {isSignUp ? <PasswordStrengthMeter password={signupPassword} /> : null}

              {!isSignUp ? (
                <div className="login-forgot-row">
                  <button type="button" className="login-inline-link" onClick={openForgotPassword}>
                    {t('forgot_password')}
                  </button>
                </div>
              ) : null}

              {isSignUp ? (
                <Form.Item
                  name="confirmPassword"
                  label={t('confirm_password')}
                  required
                  dependencies={['password']}
                  rules={[
                    { required: true, message: t('confirm_password_required') },
                    ({ getFieldValue }) => ({
                      validator(_, value) {
                        if (!value || getFieldValue('password') === value) return Promise.resolve();
                        return Promise.reject(new Error(t('passwords_no_match')));
                      },
                    }),
                  ]}
                >
                  <Input.Password
                    prefix={<LockOutlined />}
                    placeholder={t('confirm_password')}
                    autoComplete="new-password"
                  />
                </Form.Item>
              ) : null}

              <Form.Item className="login-submit-item">
                <Button type="primary" htmlType="submit" loading={loading} block size="large">
                  {isSignUp ? t('sign_up') : t('sign_in')}
                </Button>
              </Form.Item>
            </Form>

            {IS_EE ? (
              <>
                {IS_SUPABASE_AUTH ? (
                  <>
                    <Divider plain className="login-divider">
                      {t('or_continue_with')}
                    </Divider>
                    <div className="login-oauth-buttons">
                      {SUPABASE_OAUTH_PROVIDERS.map((provider) => (
                        <Button
                          key={provider}
                          block
                          size="large"
                          type="default"
                          className="login-sso-btn"
                          icon={SUPABASE_OAUTH_PROVIDER_ICONS[provider]}
                          loading={oauthLoadingProvider === provider}
                          disabled={Boolean(oauthLoadingProvider)}
                          onClick={() => onSupabaseOAuth(provider)}
                        >
                          {t('continue_with_provider', {
                            provider: SUPABASE_OAUTH_PROVIDER_LABELS[provider],
                          })}
                        </Button>
                      ))}
                    </div>
                  </>
                ) : IS_KEYCLOAK_SSO || IS_ENTRA_SSO ? (
                  <>
                    <Divider plain className="login-divider">
                      {t('or_continue_with')}
                    </Divider>
                    <Button
                      block
                      size="large"
                      type="default"
                      className="login-sso-btn"
                      loading={ssoLoading}
                      onClick={async () => {
                        setSsoLoading(true);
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
                      {IS_ENTRA_SSO ? t('continue_with_microsoft') : t('continue_with_org')}
                    </Button>
                  </>
                ) : null}
              </>
            ) : null}

            <TelegramLoginButton next={getDefaultAppPath()} />
            {sandboxOn ? <Link href="/try" className="auth-try-link">{t('try_without_account')}</Link> : null}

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
            src="/images/login-preview.png"
            alt={t('demo_alt')}
            width={420}
            height={232}
            className="demo-image"
            priority
          />
        </div>
      </div>

      <Modal
        title={t('reset_password')}
        open={forgotOpen}
        onCancel={() => setForgotOpen(false)}
        footer={null}
        destroyOnHidden
        centered
        width="min(400px, calc(100vw - 2rem))"
      >
        <p className="login-modal-text">{t('reset_instructions')}</p>
        {forgotMessage ? <Alert type="success" showIcon title={forgotMessage} className="login-error-alert" /> : null}
        {forgotError ? <Alert type="error" showIcon title={forgotError} className="login-error-alert" /> : null}
        {forgotMessage && !IS_SUPABASE_AUTH ? (
          <Button
            type="link"
            block
            onClick={() => {
              setForgotOpen(false);
              router.push('/reset-password');
            }}
          >
            {t('reset_with_code')}
          </Button>
        ) : null}
        <Form form={forgotForm} layout="vertical" size="large" onFinish={onForgotFinish}>
          <Form.Item
            name="email"
            label={t('email')}
            required
            rules={[
              { required: true, message: t('email_required') },
              { type: 'email', message: t('email_invalid') },
            ]}
          >
            <Input
              placeholder={t('email_placeholder')}
              autoComplete="email"
              inputMode="email"
              autoCapitalize="none"
              autoCorrect="off"
            />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={forgotLoading} block>
            {t('send_instructions')}
          </Button>
        </Form>
      </Modal>
    </div>
  );
}

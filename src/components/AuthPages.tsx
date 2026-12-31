import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  KeyRound,
  Lock,
  Mail,
  MailCheck,
  RotateCw,
  ShieldCheck,
  User,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  claimInitialAdmin,
  completePasswordReset,
  getAdminBootstrapStatus,
  isLocalWorkspaceSessionActive,
  requestPasswordReset,
  resendVerificationEmail,
  signInAccount,
  signUpAccount,
} from '../services/workspaceBackend';

/** The admin / admin demo account exists only in this browser, never in Supabase. */
const demoLogin = isLocalWorkspaceSessionActive();

function AuthShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center px-4 py-12 sm:px-6 lg:px-8">
      <div className="mx-auto w-full max-w-md">
        <div className="text-center">
          <div className="font-display text-xl font-bold tracking-tight text-slate-900">
            TestWeave AI
          </div>
          <h1 className="mt-4 font-display text-2xl font-bold tracking-tight text-slate-900">
            {title}
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">{subtitle}</p>
        </div>

        <div className="mt-7 rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
          {children}
        </div>
      </div>
    </div>
  );
}

function getSafeRedirectTarget(raw: string | null | undefined, fallback: string): string {
  if (!raw || typeof raw !== 'string') return fallback;
  if (!raw.startsWith('/') || raw.startsWith('//')) return fallback;
  if (raw.startsWith('/login') || raw.startsWith('/signup') || raw.startsWith('/email-verified')) {
    return fallback;
  }
  return raw;
}

export function LoginPage() {
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();

  const [identifier, setIdentifier] = useState(() => searchParams.get('email') ?? '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // First-run admin claim state (only active when no env admin password and no claimed admin exist)
  const [requiresAdminSetup, setRequiresAdminSetup] = useState(false);
  const [showAdminSetup, setShowAdminSetup] = useState(false);
  const [adminUsername, setAdminUsername] = useState('admin');
  const [adminFullName, setAdminFullName] = useState('Workspace Admin');
  const [adminEmail, setAdminEmail] = useState('admin@testweave.local');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminConfirmPassword, setAdminConfirmPassword] = useState('');
  const [setupError, setSetupError] = useState<string | null>(null);
  const [isClaimingAdmin, setIsClaimingAdmin] = useState(false);

  useEffect(() => {
    document.title = 'Log In | TestWeave AI';
    getAdminBootstrapStatus()
      .then((status) => {
        setRequiresAdminSetup(status.requiresAdminSetup);
      })
      .catch(() => undefined);
  }, []);

  const redirectState = (location.state as { from?: string } | null)?.from;
  const inviteParam = searchParams.get('invite');
  const redirectTarget = getSafeRedirectTarget(
    inviteParam ? `/invite/${inviteParam}?auto=1` : searchParams.get('redirect') || redirectState,
    '/dashboard',
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleanId = identifier.trim().toLowerCase();
    if (!cleanId || !password) {
      setError('Enter your username or email address and password.');
      return;
    }

    setIsSubmitting(true);
    try {
      const profile = await signInAccount({ identifier: cleanId, password });
      setUser(profile);
      navigate(redirectTarget, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleClaimAdmin = async (e: FormEvent) => {
    e.preventDefault();
    setSetupError(null);
    const cleanUsername = adminUsername.trim().toLowerCase();
    const cleanName = adminFullName.trim() || 'Workspace Admin';
    const cleanEmail = (adminEmail.trim() || `${cleanUsername}@testweave.local`).toLowerCase();

    if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(cleanUsername)) {
      setSetupError('Username must be 3–32 characters (letters, numbers, ".", "_", or "-").');
      return;
    }
    if (adminPassword.length < 4) {
      setSetupError('Password must be at least 4 characters.');
      return;
    }
    if (adminPassword !== adminConfirmPassword) {
      setSetupError('Passwords do not match.');
      return;
    }

    setIsClaimingAdmin(true);
    try {
      const adminProfile = await claimInitialAdmin({
        username: cleanUsername,
        fullName: cleanName,
        email: cleanEmail,
        password: adminPassword,
      });
      setUser(adminProfile);
      navigate(redirectTarget, { replace: true });
    } catch (err) {
      setSetupError(err instanceof Error ? err.message : 'Unable to configure admin account.');
    } finally {
      setIsClaimingAdmin(false);
    }
  };

  return (
    <AuthShell
      title={showAdminSetup ? 'Set up workspace admin' : 'Sign in to your workspace'}
      subtitle={
        showAdminSetup
          ? 'Create the initial admin login for this workspace.'
          : 'Access your QA projects, test suites, and team runs.'
      }
    >
      {requiresAdminSetup && !showAdminSetup && (
        <div className="mb-5 flex items-center justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-xs">
          <div className="flex items-center gap-2 text-blue-900">
            <ShieldCheck className="h-4 w-4 shrink-0 text-blue-700" />
            <span>No admin account configured yet.</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setSetupError(null);
              setShowAdminSetup(true);
            }}
            className="font-semibold text-blue-700 hover:underline whitespace-nowrap shrink-0"
          >
            Set up Admin
          </button>
        </div>
      )}

      {showAdminSetup ? (
        <form onSubmit={handleClaimAdmin} className="space-y-4">
          {setupError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{setupError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="claim-username" className="block text-xs font-medium text-slate-700">
                Admin Username
              </label>
              <div className="relative mt-1.5">
                <User className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  id="claim-username"
                  type="text"
                  required
                  value={adminUsername}
                  onChange={(e) => setAdminUsername(e.target.value)}
                  placeholder="admin"
                  className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
              </div>
            </div>

            <div>
              <label htmlFor="claim-name" className="block text-xs font-medium text-slate-700">
                Display Name
              </label>
              <input
                id="claim-name"
                type="text"
                required
                value={adminFullName}
                onChange={(e) => setAdminFullName(e.target.value)}
                placeholder="Workspace Admin"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>
          </div>

          <div>
            <label htmlFor="claim-email" className="block text-xs font-medium text-slate-700">
              Admin Email
            </label>
            <div className="relative mt-1.5">
              <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                id="claim-email"
                type="email"
                required
                value={adminEmail}
                onChange={(e) => setAdminEmail(e.target.value)}
                placeholder="admin@company.com"
                className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>
          </div>

          <div>
            <label htmlFor="claim-password" className="block text-xs font-medium text-slate-700">
              Password
            </label>
            <div className="relative mt-1.5">
              <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                id="claim-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={4}
                value={adminPassword}
                onChange={(e) => setAdminPassword(e.target.value)}
                placeholder="Choose admin password"
                className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>
          </div>

          <div>
            <label htmlFor="claim-confirm" className="block text-xs font-medium text-slate-700">
              Confirm Password
            </label>
            <div className="relative mt-1.5">
              <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                id="claim-confirm"
                type="password"
                autoComplete="new-password"
                required
                minLength={4}
                value={adminConfirmPassword}
                onChange={(e) => setAdminConfirmPassword(e.target.value)}
                placeholder="Repeat admin password"
                className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={isClaimingAdmin}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap"
          >
            <span>{isClaimingAdmin ? 'Creating Admin...' : 'Create Admin & Sign In'}</span>
            <ArrowRight className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => setShowAdminSetup(false)}
            className="w-full text-center text-xs font-medium text-slate-600 hover:text-slate-900"
          >
            Back to Sign In
          </button>
        </form>
      ) : (
        <>
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700"
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div>
              <label htmlFor="login-identifier" className="block text-xs font-medium text-slate-700">
                {demoLogin ? 'Username or Email' : 'Email'}
              </label>
              <div className="relative mt-1.5">
                <User className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  id="login-identifier"
                  type="text"
                  autoComplete="username"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder={demoLogin ? 'admin or you@company.com' : 'you@company.com'}
                  className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label htmlFor="login-password" className="block text-xs font-medium text-slate-700">
                  Password
                </label>
                <Link
                  to="/forgot-password"
                  className="text-xs font-medium text-blue-700 hover:underline"
                >
                  Forgot Password?
                </Link>
              </div>
              <div className="relative mt-1.5">
                <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  id="login-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap"
            >
              <span>{isSubmitting ? 'Signing in...' : 'Sign In'}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          {demoLogin && (
            <div className="mt-5 rounded-lg border border-blue-200 bg-blue-50/70 px-3.5 py-3 text-xs">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 font-semibold text-blue-900">
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-blue-700" />
                    <span>Demo Admin Login</span>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                    Use{' '}
                    <code className="rounded bg-white px-1 py-0.5 font-mono text-[11px] font-semibold text-slate-800 border border-blue-200/80">
                      admin
                    </code>{' '}
                    /{' '}
                    <code className="rounded bg-white px-1 py-0.5 font-mono text-[11px] font-semibold text-slate-800 border border-blue-200/80">
                      admin
                    </code>{' '}
                    to explore 10 pre-configured demo projects (E-Commerce, SaaS, Healthcare, CRM,
                    PeopleSoft, Web Developer, Travpro Mobile &amp; more).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setIdentifier('admin');
                    setPassword('admin');
                  }}
                  className="shrink-0 rounded-md border border-blue-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-blue-700 transition-colors hover:bg-blue-100/60 whitespace-nowrap"
                >
                  Use Demo
                </button>
              </div>
            </div>
          )}

          <div className="mt-5 border-t border-slate-200 pt-4 text-center text-xs text-slate-600">
            New to TestWeave AI?{' '}
            <Link
              to={
                inviteParam
                  ? `/signup?invite=${encodeURIComponent(inviteParam)}&email=${encodeURIComponent(identifier)}`
                  : '/signup'
              }
              className="font-semibold text-blue-700 hover:underline"
            >
              Create an account
            </Link>
          </div>
        </>
      )}
    </AuthShell>
  );
}

export function SignupPage() {
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const inviteToken = searchParams.get('invite');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState(() => searchParams.get('email') ?? '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [verificationSentTo, setVerificationSentTo] = useState<string | null>(null);
  const [resendState, setResendState] = useState<{
    loading: boolean;
    message: string | null;
    error: string | null;
  }>({ loading: false, message: null, error: null });
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    document.title = verificationSentTo
      ? 'Verify Your Email | TestWeave AI'
      : 'Sign Up | TestWeave AI';
  }, [verificationSentTo]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanName = fullName.trim();
    const cleanEmail = email.trim().toLowerCase();

    if (!cleanName) {
      setError('Full name is required.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Please enter a valid email address.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await signUpAccount({
        fullName: cleanName,
        email: cleanEmail,
        password,
        inviteToken,
      });

      if (result.needsEmailConfirmation) {
        setResendState({ loading: false, message: null, error: null });
        setVerificationSentTo(cleanEmail);
        return;
      }

      if (result.user) {
        setUser(result.user);
        if (inviteToken) {
          navigate(`/invite/${inviteToken}?auto=1`, { replace: true });
        } else {
          navigate('/dashboard', { replace: true });
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create account.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResend = async () => {
    if (!verificationSentTo || resendState.loading) return;
    setResendState({ loading: true, message: null, error: null });
    try {
      await resendVerificationEmail({ email: verificationSentTo, inviteToken });
      setResendState({
        loading: false,
        message: 'A new verification link has been sent to your inbox.',
        error: null,
      });
    } catch (err) {
      setResendState({
        loading: false,
        message: null,
        error: err instanceof Error ? err.message : 'Unable to resend verification email.',
      });
    }
  };

  if (verificationSentTo) {
    return (
      <AuthShell
        title="Verify your email"
        subtitle="One last step to activate your TestWeave AI account."
      >
        <div className="space-y-5 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-emerald-200 bg-emerald-50">
            <MailCheck className="h-7 w-7 text-emerald-600" />
          </div>

          <div className="space-y-2">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Verification link sent
            </h2>
            <p className="text-sm leading-relaxed text-slate-600">
              We sent a confirmation link to{' '}
              <span className="font-semibold text-slate-900 break-all">{verificationSentTo}</span>.
              Click the link in that email to verify your account and go straight to your dashboard.
            </p>
            <p className="text-xs text-slate-500">
              Didn&apos;t see it? Check your spam or junk folder — it can take a minute to arrive.
            </p>
          </div>

          {resendState.message && (
            <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-left text-xs text-emerald-800">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{resendState.message}</span>
            </div>
          )}

          {resendState.error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-left text-xs text-red-700"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{resendState.error}</span>
            </div>
          )}

          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              onClick={handleResend}
              disabled={resendState.loading}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
            >
              <RotateCw className={`h-4 w-4 ${resendState.loading ? 'animate-spin' : ''}`} />
              <span>
                {resendState.loading ? 'Sending...' : 'Resend verification email'}
              </span>
            </button>

            <Link
              to={inviteToken ? `/login?invite=${encodeURIComponent(inviteToken)}` : '/login'}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 whitespace-nowrap"
            >
              <span>Back to Sign In</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>

          <div className="border-t border-slate-200 pt-4 text-xs text-slate-600">
            Entered the wrong email?{' '}
            <button
              type="button"
              onClick={() => {
                setVerificationSentTo(null);
                setPassword('');
                setConfirmPassword('');
                setError(null);
              }}
              className="font-semibold text-blue-700 hover:underline"
            >
              Use a different email
            </button>
          </div>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Create your TestWeave AI account"
      subtitle="Start with a clean workspace isolated to your team."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700"
          >
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div>
          <label htmlFor="signup-name" className="block text-xs font-medium text-slate-700">
            Full Name
          </label>
          <div className="relative mt-1.5">
            <User className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              id="signup-name"
              type="text"
              autoComplete="name"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Alex Rivera"
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>
        </div>

        <div>
          <label htmlFor="signup-email" className="block text-xs font-medium text-slate-700">
            Email address
          </label>
          <div className="relative mt-1.5">
            <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              id="signup-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>
        </div>

        <div>
          <label htmlFor="signup-password" className="block text-xs font-medium text-slate-700">
            Password (min 8 characters)
          </label>
          <div className="relative mt-1.5">
            <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              id="signup-password"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters"
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>
        </div>

        <div>
          <label htmlFor="signup-confirm" className="block text-xs font-medium text-slate-700">
            Confirm Password
          </label>
          <div className="relative mt-1.5">
            <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              id="signup-confirm"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Repeat your password"
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={isSubmitting}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap"
        >
          <span>{isSubmitting ? 'Creating account...' : 'Create Account'}</span>
          <ArrowRight className="h-4 w-4" />
        </button>
      </form>

      <div className="mt-5 border-t border-slate-200 pt-4 text-center text-xs text-slate-600">
        Already have an account?{' '}
        <Link
          to={inviteToken ? `/login?invite=${encodeURIComponent(inviteToken)}` : '/login'}
          className="font-semibold text-blue-700 hover:underline"
        >
          Sign in
        </Link>
      </div>
    </AuthShell>
  );
}

export function ForgotPasswordPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sentMessage, setSentMessage] = useState<string | null>(null);
  const [previewResetPath, setPreviewResetPath] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    document.title = 'Forgot Password | TestWeave AI';
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSentMessage(null);
    setPreviewResetPath(null);

    if (!email.trim()) {
      setError('Enter the email address for your account.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await requestPasswordReset(email);
      setSentMessage(
        `If an account exists for ${email.trim().toLowerCase()}, a password reset link has been sent.`,
      );
      if (res.previewResetPath) {
        setPreviewResetPath(res.previewResetPath);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to request password reset.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="Reset your password"
      subtitle="Enter your email address and we will send you a recovery link."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700"
          >
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {sentMessage && (
          <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
            <div className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{sentMessage}</span>
            </div>
            {previewResetPath && (
              <button
                type="button"
                onClick={() => navigate(previewResetPath)}
                className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:underline"
              >
                <span>Open Reset Link (Preview Mode)</span>
                <ArrowRight className="h-3 w-3" />
              </button>
            )}
          </div>
        )}

        <div>
          <label htmlFor="forgot-email" className="block text-xs font-medium text-slate-700">
            Email address
          </label>
          <div className="relative mt-1.5">
            <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              id="forgot-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={isSubmitting}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap"
        >
          <span>{isSubmitting ? 'Sending...' : 'Send Reset Link'}</span>
          <ArrowRight className="h-4 w-4" />
        </button>
      </form>

      <div className="mt-5 border-t border-slate-200 pt-4 text-center text-xs text-slate-600">
        Remembered your password?{' '}
        <Link to="/login" className="font-semibold text-blue-700 hover:underline">
          Back to Sign In
        </Link>
      </div>
    </AuthShell>
  );
}

export function ResetPasswordPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const previewToken = searchParams.get('token') ?? undefined;

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    document.title = 'Set New Password | TestWeave AI';
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (newPassword.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setIsSubmitting(true);
    try {
      await completePasswordReset({ newPassword, previewToken });
      setSuccess(true);
      setTimeout(() => {
        navigate(user ? '/dashboard' : '/login', { replace: true });
      }, 1200);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="Set a new password"
      subtitle="Choose a strong password of at least 8 characters."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700"
          >
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {success && (
          <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>Password updated successfully. Redirecting...</span>
          </div>
        )}

        <div>
          <label htmlFor="reset-password" className="block text-xs font-medium text-slate-700">
            New Password (min 8 characters)
          </label>
          <div className="relative mt-1.5">
            <KeyRound className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              id="reset-password"
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="At least 8 characters"
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>
        </div>

        <div>
          <label htmlFor="reset-confirm" className="block text-xs font-medium text-slate-700">
            Confirm New Password
          </label>
          <div className="relative mt-1.5">
            <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              id="reset-confirm"
              type="password"
              required
              minLength={8}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Repeat your new password"
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={isSubmitting || success}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap"
        >
          <span>{isSubmitting ? 'Updating...' : 'Update Password'}</span>
          <ArrowRight className="h-4 w-4" />
        </button>
      </form>
    </AuthShell>
  );
}

export function EmailVerifiedPage() {
  const { user, isAuthReady } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const [secondsLeft, setSecondsLeft] = useState(3);

  const inviteToken = searchParams.get('invite');
  const destination = inviteToken ? `/invite/${inviteToken}?auto=1` : '/dashboard';

  // Supabase may report expired/invalid verification links via query or hash params
  const hashParams = new URLSearchParams(
    location.hash.startsWith('#') ? location.hash.slice(1) : location.hash,
  );
  const errorMessage =
    searchParams.get('error_description') ||
    hashParams.get('error_description') ||
    (searchParams.get('error') || hashParams.get('error')
      ? 'This verification link is invalid or has expired.'
      : null);

  useEffect(() => {
    document.title = errorMessage
      ? 'Verification Failed | TestWeave AI'
      : 'Email Verified | TestWeave AI';
  }, [errorMessage]);

  useEffect(() => {
    if (errorMessage || !isAuthReady || !user) return;

    const countdown = window.setInterval(() => {
      setSecondsLeft((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    const redirect = window.setTimeout(() => {
      navigate(destination, { replace: true });
    }, 3000);

    return () => {
      window.clearInterval(countdown);
      window.clearTimeout(redirect);
    };
  }, [errorMessage, isAuthReady, user, navigate, destination]);

  if (errorMessage) {
    return (
      <AuthShell
        title="Verification link expired"
        subtitle="We could not verify your email with this link."
      >
        <div className="space-y-5 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-red-200 bg-red-50">
            <AlertCircle className="h-7 w-7 text-red-600" />
          </div>
          <p className="text-sm leading-relaxed text-slate-600">{errorMessage}</p>
          <div className="space-y-2.5 pt-1">
            <Link
              to="/login"
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 whitespace-nowrap"
            >
              <span>Go to Sign In</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              to="/signup"
              className="block text-xs font-semibold text-blue-700 hover:underline"
            >
              Create a new account
            </Link>
          </div>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Email verified!"
      subtitle="Welcome to TestWeave AI."
    >
      <div className="space-y-5 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-emerald-200 bg-emerald-50">
          <CheckCircle2 className="h-7 w-7 text-emerald-600" />
        </div>

        <div className="space-y-2">
          <h2 className="font-display text-base font-semibold text-slate-900">
            {user?.fullName
              ? `Congratulations, ${user.fullName}!`
              : 'Congratulations! Your email is verified.'}
          </h2>
          <p className="text-sm leading-relaxed text-slate-600">
            {user
              ? 'Your account is now active and ready to use.'
              : 'Your account is now verified. Sign in to access your workspace.'}
          </p>
        </div>

        {user ? (
          <div className="space-y-3 pt-1">
            <p className="text-xs font-medium text-slate-500">
              Redirecting you to your dashboard in {secondsLeft}{' '}
              {secondsLeft === 1 ? 'second' : 'seconds'}...
            </p>
            <button
              type="button"
              onClick={() => navigate(destination, { replace: true })}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 whitespace-nowrap"
            >
              <span>Go to Dashboard Now</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <Link
            to={inviteToken ? `/login?invite=${encodeURIComponent(inviteToken)}` : '/login'}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 whitespace-nowrap"
          >
            <span>Continue to Sign In</span>
            <ArrowRight className="h-4 w-4" />
          </Link>
        )}
      </div>
    </AuthShell>
  );
}

import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowRight, CheckCircle2, FolderKanban, Loader2, LogOut } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  acceptInvitationByToken,
  fetchInvitationPreview,
} from '../services/workspaceBackend';
import type { InvitationPreview } from '../types/auth';

const ROLE_LABELS = {
  admin: 'Admin',
  member: 'Member',
  viewer: 'Viewer',
} as const;

export function InviteAcceptPage({
  onInvitationAccepted,
}: {
  onInvitationAccepted: (projectId: string) => Promise<void>;
}) {
  const { token = '' } = useParams<{ token: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, isAuthReady, signOut } = useAuth();

  const [preview, setPreview] = useState<InvitationPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [accepting, setAccepting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    document.title = 'Project Invitation | TestWeave AI';
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchInvitationPreview(token)
      .then((res) => {
        if (active) setPreview(res);
      })
      .catch(() => {
        if (active) setPreview({ valid: false, reason: 'Unable to load invitation.' });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  const handleAccept = async () => {
    setAccepting(true);
    setError(null);
    try {
      const res = await acceptInvitationByToken(token);
      await onInvitationAccepted(res.projectId);
      navigate(`/projects/${res.projectId}/dashboard`, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to accept invitation.');
      setAccepting(false);
    }
  };

  const emailMatches =
    Boolean(user?.email && preview?.email) &&
    user!.email.trim().toLowerCase() === preview!.email!.trim().toLowerCase();

  // Auto-accept when redirected back right after login/signup with matching email
  useEffect(() => {
    if (
      searchParams.get('auto') === '1' &&
      isAuthReady &&
      user &&
      preview?.valid &&
      emailMatches &&
      !accepting &&
      !error
    ) {
      void handleAccept();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthReady, user, preview?.valid, emailMatches]);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center px-4 py-12 sm:px-6 lg:px-8">
      <div className="mx-auto w-full max-w-md">
        <div className="text-center">
          <div className="font-display text-xl font-bold tracking-tight text-slate-900">
            TestWeave AI
          </div>
          <h1 className="mt-4 font-display text-2xl font-bold tracking-tight text-slate-900">
            Project Invitation
          </h1>
        </div>

        <div className="mt-6 rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
          {loading || !isAuthReady ? (
            <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-600">
              <Loader2 className="h-4 w-4 animate-spin text-blue-700" />
              <span>Verifying invitation link...</span>
            </div>
          ) : !preview?.valid ? (
            <div className="space-y-4 text-center">
              <AlertCircle className="mx-auto h-8 w-8 text-red-600" />
              <div className="space-y-1">
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Invitation Unavailable
                </h2>
                <p className="text-xs text-slate-600">
                  {preview?.reason || 'This invitation link is invalid or has expired.'}
                </p>
              </div>
              <Link
                to={user ? '/dashboard' : '/login'}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap"
              >
                <span>{user ? 'Go to Dashboard' : 'Go to Sign In'}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4">
                <div className="flex items-center gap-2">
                  <FolderKanban className="h-4 w-4 text-blue-700 shrink-0" />
                  <span className="font-display text-base font-semibold text-slate-900">
                    {preview.projectName}
                  </span>
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                  <span className="font-mono">{preview.projectCode}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Role:{' '}
                    <strong className="font-semibold text-slate-900">
                      {ROLE_LABELS[preview.role ?? 'member']}
                    </strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Invited: {preview.email}</span>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700"
                >
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {!user ? (
                <div className="space-y-3">
                  <p className="text-xs leading-relaxed text-slate-600">
                    Sign up or log in with <strong>{preview.email}</strong> to join{' '}
                    <strong>{preview.projectName}</strong>.
                  </p>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Link
                      to={`/signup?invite=${encodeURIComponent(token)}&email=${encodeURIComponent(preview.email ?? '')}`}
                      className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap"
                    >
                      <span>Create Account</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                    <Link
                      to={`/login?invite=${encodeURIComponent(token)}&email=${encodeURIComponent(preview.email ?? '')}`}
                      className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <span>Sign In</span>
                    </Link>
                  </div>
                </div>
              ) : emailMatches ? (
                <button
                  type="button"
                  disabled={accepting}
                  onClick={handleAccept}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>
                    {accepting
                      ? 'Joining project...'
                      : `Accept Invitation & Open ${preview.projectName}`}
                  </span>
                </button>
              ) : (
                <div className="space-y-3">
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
                    You are currently signed in as <strong>{user.email}</strong>, but this
                    invitation was issued to <strong>{preview.email}</strong>.
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await signOut();
                      navigate(
                        `/login?invite=${encodeURIComponent(token)}&email=${encodeURIComponent(preview.email ?? '')}`,
                      );
                    }}
                    className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>Sign Out &amp; Switch Account</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

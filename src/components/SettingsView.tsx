import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Gauge,
  KeyRound,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  User,
  Users,
} from 'lucide-react';
import { AiUsageView } from './AiUsageView';
import { useAuth } from '../context/AuthContext';
import {
  completePasswordReset,
  createAdminAccount,
  createProjectInvitations,
  deleteAdminAccount,
  fetchAdminAccounts,
  fetchTeamAndInvites,
  isLocalWorkspaceSessionActive,
  removeProjectMember,
  resendProjectInvitation,
  revokeProjectInvitation,
  updateUserProfileName,
} from '../services/workspaceBackend';
import type {
  AdminAccountItem,
  ProjectInvitationItem,
  ProjectMemberItem,
  ProjectRole,
  ProjectWithRole,
} from '../types/auth';

interface SettingsViewProps {
  activeTab: 'profile' | 'team' | 'usage';
  projectsWithRoles: ProjectWithRole[];
}

const ROLE_DESCRIPTIONS: { role: ProjectRole; label: string; summary: string }[] = [
  {
    role: 'admin',
    label: 'Admin',
    summary: 'Manage project settings, invite or remove team members, delete projects, and full CRUD on QA data.',
  },
  {
    role: 'member',
    label: 'Member',
    summary: 'Full CRUD on test cases, test data, runs, and bugs; cannot invite/remove users or delete the project.',
  },
  {
    role: 'viewer',
    label: 'Viewer',
    summary: 'Read-only access to dashboards, test cases, coverage, and QA reports.',
  },
];

export function SettingsView({ activeTab, projectsWithRoles }: SettingsViewProps) {
  const { user, setUser } = useAuth();
  const navigate = useNavigate();

  // Profile state
  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileMsg, setProfileMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Password change state
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordMsg, setPasswordMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Team & Invitations state
  const [members, setMembers] = useState<ProjectMemberItem[]>([]);
  const [invitations, setInvitations] = useState<ProjectInvitationItem[]>([]);
  const [teamLoading, setTeamLoading] = useState(false);
  const [teamError, setTeamError] = useState<string | null>(null);
  const [teamNotice, setTeamNotice] = useState<string | null>(null);

  const adminProjects = useMemo(
    () => projectsWithRoles.filter((item) => item.role === 'admin'),
    [projectsWithRoles],
  );

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<ProjectRole>('member');
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>(() =>
    adminProjects[0] ? [adminProjects[0].project.id] : [],
  );
  const [inviting, setInviting] = useState(false);
  const [latestLinks, setLatestLinks] = useState<Array<{ projectName: string; url: string }>>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);

  // Admin account provisioning state
  const [adminAccounts, setAdminAccounts] = useState<AdminAccountItem[]>([]);
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminUsername, setNewAdminUsername] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [creatingAdmin, setCreatingAdmin] = useState(false);
  const [confirmDeleteAdminId, setConfirmDeleteAdminId] = useState<string | null>(null);

  useEffect(() => {
    setFullName(user?.fullName ?? '');
  }, [user?.fullName]);

  useEffect(() => {
    if (selectedProjectIds.length === 0 && adminProjects[0]) {
      setSelectedProjectIds([adminProjects[0].project.id]);
    }
  }, [adminProjects, selectedProjectIds.length]);

  useEffect(() => {
    document.title =
      activeTab === 'team'
        ? 'Team & Invitations | TestWeave AI'
        : activeTab === 'usage'
        ? 'AI Usage | TestWeave AI'
        : 'Profile Settings | TestWeave AI';
  }, [activeTab]);

  const loadTeam = async () => {
    setTeamLoading(true);
    setTeamError(null);
    try {
      const [data, accounts] = await Promise.all([
        fetchTeamAndInvites(),
        user?.isWorkspaceAdmin && isLocalWorkspaceSessionActive()
          ? fetchAdminAccounts().catch(() => [])
          : Promise.resolve([]),
      ]);
      setMembers(data.members);
      setInvitations(data.invitations);
      setAdminAccounts(accounts);
    } catch (err) {
      setTeamError(err instanceof Error ? err.message : 'Unable to load team members.');
    } finally {
      setTeamLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'team') {
      void loadTeam();
    }
  }, [activeTab, user?.isWorkspaceAdmin]);

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setProfileMsg(null);
    if (!fullName.trim()) {
      setProfileMsg({ type: 'err', text: 'Full name cannot be empty.' });
      return;
    }
    setProfileSaving(true);
    try {
      const updated = await updateUserProfileName(fullName.trim());
      setUser(updated);
      setProfileMsg({ type: 'ok', text: 'Profile updated.' });
    } catch (err) {
      setProfileMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to update profile.',
      });
    } finally {
      setProfileSaving(false);
    }
  };

  const handleSavePassword = async (e: FormEvent) => {
    e.preventDefault();
    setPasswordMsg(null);
    if (newPassword.length < 8) {
      setPasswordMsg({ type: 'err', text: 'Password must be at least 8 characters.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordMsg({ type: 'err', text: 'Passwords do not match.' });
      return;
    }
    setPasswordSaving(true);
    try {
      await completePasswordReset({ newPassword });
      setNewPassword('');
      setConfirmPassword('');
      setPasswordMsg({ type: 'ok', text: 'Password updated successfully.' });
    } catch (err) {
      setPasswordMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to update password.',
      });
    } finally {
      setPasswordSaving(false);
    }
  };

  const handleInviteSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setTeamError(null);
    setTeamNotice(null);
    setLatestLinks([]);

    const cleanEmail = inviteEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setTeamError('Enter a valid invitee email address.');
      return;
    }
    if (selectedProjectIds.length === 0) {
      setTeamError('Select at least one project to share.');
      return;
    }

    setInviting(true);
    try {
      const created = await createProjectInvitations({
        email: cleanEmail,
        role: inviteRole,
        projectIds: selectedProjectIds,
        invitedBy: user.id,
      });
      setLatestLinks(
        created.map((inv) => ({
          projectName: inv.projectName,
          url: `${window.location.origin}/invite/${inv.token}`,
        })),
      );
      setInviteEmail('');
      setTeamNotice(
        `Created ${created.length} invitation${created.length > 1 ? 's' : ''} for ${cleanEmail}. Copy the invite link below to share access.`,
      );
      await loadTeam();
    } catch (err) {
      setTeamError(err instanceof Error ? err.message : 'Failed to create invitation.');
    } finally {
      setInviting(false);
    }
  };

  const handleCreateAdminAccount = async (e: FormEvent) => {
    e.preventDefault();
    setTeamError(null);
    setTeamNotice(null);

    const cleanName = newAdminName.trim();
    const cleanUsername = newAdminUsername.trim().toLowerCase();
    const cleanEmail = (newAdminEmail.trim() || `${cleanUsername}@testweave.local`).toLowerCase();

    if (!cleanName) {
      setTeamError('Enter a display name for the admin account.');
      return;
    }
    if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(cleanUsername)) {
      setTeamError('Username must be 3–32 characters (letters, numbers, ".", "_", or "-").');
      return;
    }
    if (newAdminPassword.length < 4) {
      setTeamError('Admin password must be at least 4 characters.');
      return;
    }

    setCreatingAdmin(true);
    try {
      const created = await createAdminAccount({
        fullName: cleanName,
        username: cleanUsername,
        email: cleanEmail,
        password: newAdminPassword,
        isWorkspaceAdmin: true,
        projectIds: selectedProjectIds,
      });
      setNewAdminName('');
      setNewAdminUsername('');
      setNewAdminEmail('');
      setNewAdminPassword('');
      setTeamNotice(
        `Created admin account "${created.username}" (${created.email}). They can now sign in immediately.`,
      );
      await loadTeam();
    } catch (err) {
      setTeamError(err instanceof Error ? err.message : 'Unable to create admin account.');
    } finally {
      setCreatingAdmin(false);
    }
  };

  const copyText = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
  };

  const adminProjectIdSet = new Set(adminProjects.map((p) => p.project.id));

  return (
    <div className="flex-1 overflow-y-auto bg-slate-50">
      <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8 space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between border-b border-slate-200 pb-4">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
              {activeTab === 'team' ? 'Team & Invitations' : activeTab === 'usage' ? 'AI Usage' : 'Profile Settings'}
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              {activeTab === 'usage' ? 'What the AI features use, and what it costs.' : 'Manage your TestWeave AI account, workspace roles, and project invitations.'}
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Settings sections"
            className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs shrink-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'profile'}
              onClick={() => navigate('/settings')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors whitespace-nowrap ${
                activeTab === 'profile'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <User className="h-3.5 w-3.5" />
              <span>Profile</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'team'}
              onClick={() => navigate('/settings/team')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors whitespace-nowrap ${
                activeTab === 'team'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              <span>Team &amp; Invitations</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'usage'}
              onClick={() => navigate('/settings/usage')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors whitespace-nowrap ${
                activeTab === 'usage'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Gauge className="h-3.5 w-3.5" />
              <span>AI Usage</span>
            </button>
          </div>
        </div>

        {activeTab === 'usage' ? (
          <AiUsageView projects={projectsWithRoles.map((p) => p.project)} />
        ) : activeTab === 'profile' ? (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Profile Card */}
            <section className="rounded-xl border border-slate-200 bg-white p-6">
              <h2 className="font-display text-base font-semibold text-slate-900">
                Account Details
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                Your profile name is displayed to teammates on shared projects.
              </p>

              <form onSubmit={handleSaveProfile} className="mt-5 space-y-4">
                {profileMsg && (
                  <div
                    className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                      profileMsg.type === 'ok'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        : 'border-red-200 bg-red-50 text-red-700'
                    }`}
                  >
                    {profileMsg.type === 'ok' ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>{profileMsg.text}</span>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700">Email</label>
                  <input
                    type="email"
                    readOnly
                    value={user?.email ?? ''}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500"
                  />
                </div>

                <div>
                  <label htmlFor="settings-fullname" className="block text-xs font-medium text-slate-700">
                    Full Name
                  </label>
                  <input
                    id="settings-fullname"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>

                <button
                  type="submit"
                  disabled={profileSaving}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap"
                >
                  <span>{profileSaving ? 'Saving...' : 'Save Profile'}</span>
                </button>
              </form>
            </section>

            {/* Password Update Card */}
            <section className="rounded-xl border border-slate-200 bg-white p-6">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-slate-500" />
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Update Password
                </h2>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                Choose a new password with at least 8 characters.
              </p>

              <form onSubmit={handleSavePassword} className="mt-5 space-y-4">
                {passwordMsg && (
                  <div
                    className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                      passwordMsg.type === 'ok'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        : 'border-red-200 bg-red-50 text-red-700'
                    }`}
                  >
                    {passwordMsg.type === 'ok' ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>{passwordMsg.text}</span>
                  </div>
                )}

                <div>
                  <label htmlFor="settings-new-pw" className="block text-xs font-medium text-slate-700">
                    New Password
                  </label>
                  <input
                    id="settings-new-pw"
                    type="password"
                    minLength={8}
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>

                <div>
                  <label htmlFor="settings-confirm-pw" className="block text-xs font-medium text-slate-700">
                    Confirm New Password
                  </label>
                  <input
                    id="settings-confirm-pw"
                    type="password"
                    minLength={8}
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Repeat new password"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>

                <button
                  type="submit"
                  disabled={passwordSaving}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
                >
                  <span>{passwordSaving ? 'Updating...' : 'Update Password'}</span>
                </button>
              </form>
            </section>
          </div>
        ) : (
          <div className="space-y-6">
            {teamError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{teamError}</span>
              </div>
            )}

            {teamNotice && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 space-y-2">
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{teamNotice}</span>
                </div>
                {latestLinks.length > 0 && (
                  <div className="space-y-1.5 pl-6">
                    {latestLinks.map((link) => (
                      <div
                        key={link.url}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-200 bg-white px-3 py-2"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-slate-900">{link.projectName}</div>
                          <div className="truncate font-mono text-[11px] text-slate-600">
                            {link.url}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void copyText(link.url, link.url)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          {copiedId === link.url ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-700" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              <span>Copy Invite Link</span>
                            </>
                          )}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Invite Form (Admin Only) */}
            <section className="rounded-xl border border-slate-200 bg-white p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-base font-semibold text-slate-900">
                    Invite Team Member
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Only project Admins can invite users or adjust project membership.
                  </p>
                </div>
              </div>

              {adminProjects.length === 0 ? (
                <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
                  Create a project (or ask an Admin to grant you Admin access) before inviting
                  teammates.
                </div>
              ) : (
                <form onSubmit={handleInviteSubmit} className="mt-4 space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <label htmlFor="invite-email" className="block text-xs font-medium text-slate-700">
                        Invitee Email
                      </label>
                      <input
                        id="invite-email"
                        type="email"
                        required
                        value={inviteEmail}
                        onChange={(e) => setInviteEmail(e.target.value)}
                        placeholder="teammate@company.com"
                        className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                      />
                    </div>

                    <div>
                      <label htmlFor="invite-role" className="block text-xs font-medium text-slate-700">
                        Role
                      </label>
                      <select
                        id="invite-role"
                        value={inviteRole}
                        onChange={(e) => setInviteRole(e.target.value as ProjectRole)}
                        className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                      >
                        <option value="admin">Admin</option>
                        <option value="member">Member</option>
                        <option value="viewer">Viewer</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <div className="text-xs font-medium text-slate-700">Projects to Share</div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {adminProjects.map(({ project }) => {
                        const checked = selectedProjectIds.includes(project.id);
                        return (
                          <label
                            key={project.id}
                            className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs transition-colors ${
                              checked
                                ? 'border-blue-600 bg-blue-50/70 font-medium text-blue-900'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setSelectedProjectIds((prev) => [...prev, project.id]);
                                } else {
                                  setSelectedProjectIds((prev) =>
                                    prev.filter((id) => id !== project.id),
                                  );
                                }
                              }}
                              className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                            />
                            <span className="font-mono text-[11px] text-slate-500">
                              {project.key}
                            </span>
                            <span>{project.name}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={inviting}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>{inviting ? 'Creating Invite...' : 'Send Invite & Generate Link'}</span>
                  </button>
                </form>
              )}

              {/* Roles & Permissions Reference */}
              <div className="mt-6 grid grid-cols-1 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-slate-50/60 md:grid-cols-3 md:divide-y-0 md:divide-x">
                {ROLE_DESCRIPTIONS.map((item) => (
                  <div key={item.role} className="p-3.5">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                      <ShieldCheck className="h-3.5 w-3.5 text-blue-700" />
                      <span>{item.label}</span>
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                      {item.summary}
                    </p>
                  </div>
                ))}
              </div>
            </section>

            {/* Active Members Table */}
            <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Active Members ({members.length})
                </h2>
                <button
                  type="button"
                  onClick={() => void loadTeam()}
                  disabled={teamLoading}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${teamLoading ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>

              {members.length === 0 ? (
                <div className="px-5 py-8 text-center text-xs text-slate-500">
                  No shared project members yet. Create a project or accept an invitation to see
                  team members here.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                      <tr>
                        <th className="px-5 py-2.5 font-medium">Name</th>
                        <th className="px-4 py-2.5 font-medium">Email</th>
                        <th className="px-4 py-2.5 font-medium">Project</th>
                        <th className="px-4 py-2.5 font-medium">Role</th>
                        <th className="px-5 py-2.5 text-right font-medium">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {members.map((m) => {
                        const canRemove =
                          adminProjectIdSet.has(m.projectId) && !m.isOwner && m.userId !== user?.id;
                        return (
                          <tr key={m.id} className="hover:bg-slate-50/70">
                            <td className="px-5 py-3 font-medium text-slate-900">
                              {m.fullName}
                              {m.userId === user?.id && (
                                <span className="ml-1.5 text-[11px] font-normal text-slate-500">
                                  (You)
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-slate-600">{m.email}</td>
                            <td className="px-4 py-3 text-slate-700">
                              <span className="font-mono text-[11px] text-slate-500">
                                {m.projectCode}
                              </span>{' '}
                              · {m.projectName}
                            </td>
                            <td className="px-4 py-3 capitalize font-medium text-slate-800">
                              {m.role}
                              {m.isOwner ? ' · Owner' : ''}
                            </td>
                            <td className="px-5 py-3 text-right">
                              {canRemove ? (
                                confirmRemoveId === m.id ? (
                                  <span className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        await removeProjectMember(m.id);
                                        setConfirmRemoveId(null);
                                        await loadTeam();
                                      }}
                                      className="font-semibold text-red-700 hover:underline"
                                    >
                                      Confirm
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmRemoveId(null)}
                                      className="text-slate-500 hover:underline"
                                    >
                                      Cancel
                                    </button>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmRemoveId(m.id)}
                                    className="inline-flex items-center gap-1 text-red-700 hover:underline"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                    <span>Remove</span>
                                  </button>
                                )
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Pending & Recent Invitations Table */}
            <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="border-b border-slate-200 px-5 py-3.5">
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Invitations ({invitations.length})
                </h2>
              </div>

              {invitations.length === 0 ? (
                <div className="px-5 py-8 text-center text-xs text-slate-500">
                  No invitations sent yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                      <tr>
                        <th className="px-5 py-2.5 font-medium">Email</th>
                        <th className="px-4 py-2.5 font-medium">Project</th>
                        <th className="px-4 py-2.5 font-medium">Role</th>
                        <th className="px-4 py-2.5 font-medium">Status</th>
                        <th className="px-5 py-2.5 text-right font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {invitations.map((inv) => {
                        const inviteUrl = `${window.location.origin}/invite/${inv.token}`;
                        return (
                          <tr key={inv.id} className="hover:bg-slate-50/70">
                            <td className="px-5 py-3 font-medium text-slate-900">{inv.email}</td>
                            <td className="px-4 py-3 text-slate-700">
                              <span className="font-mono text-[11px] text-slate-500">
                                {inv.projectCode}
                              </span>{' '}
                              · {inv.projectName}
                            </td>
                            <td className="px-4 py-3 capitalize text-slate-700">{inv.role}</td>
                            <td className="px-4 py-3 capitalize">
                              <span
                                className={
                                  inv.status === 'accepted'
                                    ? 'font-medium text-emerald-700'
                                    : inv.status === 'revoked'
                                      ? 'text-slate-400'
                                      : 'font-medium text-amber-700'
                                }
                              >
                                {inv.status}
                              </span>
                            </td>
                            <td className="px-5 py-3 text-right">
                              {inv.status === 'pending' ? (
                                <div className="inline-flex items-center gap-3">
                                  <button
                                    type="button"
                                    onClick={() => void copyText(inv.id, inviteUrl)}
                                    className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline whitespace-nowrap"
                                  >
                                    {copiedId === inv.id ? (
                                      <>
                                        <Check className="h-3 w-3 text-emerald-700" />
                                        <span>Copied</span>
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="h-3 w-3" />
                                        <span>Copy Link</span>
                                      </>
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await resendProjectInvitation(inv.id);
                                      setTeamNotice(`Invitation link refreshed for ${inv.email}.`);
                                      await loadTeam();
                                    }}
                                    className="font-medium text-slate-600 hover:text-slate-900 hover:underline whitespace-nowrap"
                                  >
                                    Resend
                                  </button>
                                  {confirmRevokeId === inv.id ? (
                                    <span className="inline-flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={async () => {
                                          await revokeProjectInvitation(inv.id);
                                          setConfirmRevokeId(null);
                                          await loadTeam();
                                        }}
                                        className="font-semibold text-red-700 hover:underline"
                                      >
                                        Confirm
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmRevokeId(null)}
                                        className="text-slate-500 hover:underline"
                                      >
                                        Cancel
                                      </button>
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmRevokeId(inv.id)}
                                      className="font-medium text-red-700 hover:underline whitespace-nowrap"
                                    >
                                      Revoke
                                    </button>
                                  )}
                                </div>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Workspace Admin Accounts (when logged in as workspace admin) */}
            {user?.isWorkspaceAdmin && isLocalWorkspaceSessionActive() && (
              <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="border-b border-slate-200 px-5 py-4">
                  <h2 className="font-display text-sm font-semibold text-slate-900">
                    Admin Accounts ({adminAccounts.length})
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Create additional workspace admin logins that can sign in with username or email.
                  </p>
                </div>

                <form
                  onSubmit={handleCreateAdminAccount}
                  className="border-b border-slate-200 bg-slate-50/50 px-5 py-4 space-y-3"
                >
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <label htmlFor="admin-acct-name" className="block text-xs font-medium text-slate-700">
                        Full Name
                      </label>
                      <input
                        id="admin-acct-name"
                        type="text"
                        required
                        value={newAdminName}
                        onChange={(e) => setNewAdminName(e.target.value)}
                        placeholder="QA Lead Admin"
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                      />
                    </div>
                    <div>
                      <label htmlFor="admin-acct-username" className="block text-xs font-medium text-slate-700">
                        Username
                      </label>
                      <input
                        id="admin-acct-username"
                        type="text"
                        required
                        value={newAdminUsername}
                        onChange={(e) => setNewAdminUsername(e.target.value)}
                        placeholder="qa.admin"
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                      />
                    </div>
                    <div>
                      <label htmlFor="admin-acct-email" className="block text-xs font-medium text-slate-700">
                        Email
                      </label>
                      <input
                        id="admin-acct-email"
                        type="email"
                        value={newAdminEmail}
                        onChange={(e) => setNewAdminEmail(e.target.value)}
                        placeholder="qa.admin@company.com"
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                      />
                    </div>
                    <div>
                      <label htmlFor="admin-acct-password" className="block text-xs font-medium text-slate-700">
                        Password
                      </label>
                      <input
                        id="admin-acct-password"
                        type="password"
                        required
                        minLength={4}
                        value={newAdminPassword}
                        onChange={(e) => setNewAdminPassword(e.target.value)}
                        placeholder="Set password"
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-500">
                      New admin accounts automatically receive Admin access to the selected projects above.
                    </span>
                    <button
                      type="submit"
                      disabled={creatingAdmin}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{creatingAdmin ? 'Creating...' : 'Create Admin Account'}</span>
                    </button>
                  </div>
                </form>

                {adminAccounts.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                        <tr>
                          <th className="px-5 py-2.5 font-medium">Name</th>
                          <th className="px-4 py-2.5 font-medium">Username</th>
                          <th className="px-4 py-2.5 font-medium">Email</th>
                          <th className="px-4 py-2.5 font-medium">Access</th>
                          <th className="px-5 py-2.5 text-right font-medium">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {adminAccounts.map((acct) => (
                          <tr key={acct.id} className="hover:bg-slate-50/70">
                            <td className="px-5 py-3 font-medium text-slate-900">
                              {acct.fullName}
                              {acct.id === user?.id && (
                                <span className="ml-1.5 text-[11px] font-normal text-slate-500">
                                  (You)
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 font-mono text-slate-700">{acct.username}</td>
                            <td className="px-4 py-3 text-slate-600">{acct.email}</td>
                            <td className="px-4 py-3 font-medium text-slate-800">
                              {acct.isWorkspaceAdmin ? 'Workspace Admin' : 'User'}
                            </td>
                            <td className="px-5 py-3 text-right">
                              {acct.id !== user?.id ? (
                                confirmDeleteAdminId === acct.id ? (
                                  <span className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        await deleteAdminAccount(acct.id);
                                        setConfirmDeleteAdminId(null);
                                        await loadTeam();
                                      }}
                                      className="font-semibold text-red-700 hover:underline"
                                    >
                                      Confirm
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteAdminId(null)}
                                      className="text-slate-500 hover:underline"
                                    >
                                      Cancel
                                    </button>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteAdminId(acct.id)}
                                    className="inline-flex items-center gap-1 text-red-700 hover:underline"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                    <span>Remove</span>
                                  </button>
                                )
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

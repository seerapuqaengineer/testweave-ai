import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type {
  AdminAccountItem,
  AdminBootstrapStatus,
  InvitationPreview,
  ProjectInvitationItem,
  ProjectMemberItem,
  ProjectRole,
  ProjectWithRole,
  UserProfile,
} from '../types/auth';
import type { QAProject } from '../types/qa';

let memorySessionToken = '';
let activeAuthMode: 'local' | 'supabase' | null = null;

export function clearMemorySessionToken(): void {
  memorySessionToken = '';
  activeAuthMode = null;
}

export function isLocalWorkspaceSessionActive(): boolean {
  return activeAuthMode === 'local';
}

function useSupabaseForSession(): boolean {
  if (activeAuthMode === 'local') return false;
  return isSupabaseConfigured && Boolean(supabase);
}

async function localApi<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('X-Requested-With', 'TestWeave');
  if (memorySessionToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${memorySessionToken}`);
  }
  if (typeof options.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const resp = await fetch(path, {
    ...options,
    credentials: 'include',
    headers,
  });
  const data = (await resp.json().catch(() => ({}))) as { error?: string } & T;
  if (!resp.ok) {
    throw new Error(data.error || `Request failed (${resp.status})`);
  }
  return data;
}

export async function getActiveSessionUser(): Promise<UserProfile | null> {
  if (isSupabaseConfigured && supabase && activeAuthMode !== 'local') {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (session?.user) {
      activeAuthMode = 'supabase';
      const { data: profileRow } = await supabase
        .from('profiles')
        .select('id, full_name, email, created_at')
        .eq('id', session.user.id)
        .maybeSingle();

      const metaName =
        typeof session.user.user_metadata?.full_name === 'string'
          ? session.user.user_metadata.full_name
          : '';

      return {
        id: session.user.id,
        fullName:
          profileRow?.full_name || metaName || (session.user.email ?? '').split('@')[0] || 'User',
        email: profileRow?.email || session.user.email || '',
        createdAt: profileRow?.created_at || session.user.created_at || new Date().toISOString(),
      };
    }
  }

  try {
    const res = await localApi<{ user: UserProfile; token?: string }>('/api/workspace-auth/session');
    if (res.token) memorySessionToken = res.token;
    activeAuthMode = 'local';
    return res.user;
  } catch {
    if (activeAuthMode === 'local') {
      clearMemorySessionToken();
    }
    return null;
  }
}

export async function signUpAccount(params: {
  fullName: string;
  email: string;
  password: string;
}): Promise<{ user: UserProfile | null; needsEmailConfirmation: boolean }> {
  if (isSupabaseConfigured && supabase) {
    const { data, error } = await supabase.auth.signUp({
      email: params.email.trim().toLowerCase(),
      password: params.password,
      options: {
        data: { full_name: params.fullName.trim() },
        emailRedirectTo: `${window.location.origin}/login`,
      },
    });
    if (error) {
      throw new Error(error.message);
    }
    // Supabase returns identities: [] when an email is already registered if confirmation is enabled
    if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      throw new Error('An account with this email already exists. Please log in instead.');
    }
    if (!data.session || !data.user) {
      return { user: null, needsEmailConfirmation: true };
    }
    activeAuthMode = 'supabase';
    return {
      needsEmailConfirmation: false,
      user: {
        id: data.user.id,
        fullName: params.fullName.trim(),
        email: data.user.email ?? params.email.trim().toLowerCase(),
        createdAt: data.user.created_at ?? new Date().toISOString(),
      },
    };
  }

  const res = await localApi<{ user: UserProfile; token?: string }>('/api/workspace-auth/signup', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  if (res.token) memorySessionToken = res.token;
  activeAuthMode = 'local';
  return { user: res.user, needsEmailConfirmation: false };
}

export async function signInAccount(params: {
  identifier?: string;
  email?: string;
  password: string;
}): Promise<UserProfile> {
  const cleanId = (params.identifier ?? params.email ?? '').trim().toLowerCase();

  // Username logins (no '@') authenticate against the server-side workspace auth API
  // so configured ADMIN_USERNAME/ADMIN_PASSWORD and server-managed accounts always work.
  if (!cleanId.includes('@')) {
    const res = await localApi<{ user: UserProfile; token?: string }>('/api/workspace-auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: cleanId, password: params.password }),
    });
    if (isSupabaseConfigured && supabase) {
      await supabase.auth.signOut().catch(() => undefined);
    }
    if (res.token) memorySessionToken = res.token;
    activeAuthMode = 'local';
    return res.user;
  }

  if (isSupabaseConfigured && supabase) {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: cleanId,
      password: params.password,
    });
    if (!error) {
      activeAuthMode = 'supabase';
      const profile = await getActiveSessionUser();
      if (!profile && data.user) {
        return {
          id: data.user.id,
          fullName:
            (typeof data.user.user_metadata?.full_name === 'string' &&
              data.user.user_metadata.full_name) ||
            (data.user.email ?? '').split('@')[0] ||
            'User',
          email: data.user.email ?? cleanId,
          createdAt: data.user.created_at ?? new Date().toISOString(),
        };
      }
      if (!profile) throw new Error('Unable to load user profile.');
      return profile;
    }

    // Fallback to server-side workspace account login for admin/preview email accounts
    try {
      const res = await localApi<{ user: UserProfile; token?: string }>('/api/workspace-auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: cleanId, password: params.password }),
      });
      await supabase.auth.signOut().catch(() => undefined);
      if (res.token) memorySessionToken = res.token;
      activeAuthMode = 'local';
      return res.user;
    } catch {
      throw new Error(error.message);
    }
  }

  const res = await localApi<{ user: UserProfile; token?: string }>('/api/workspace-auth/login', {
    method: 'POST',
    body: JSON.stringify({ identifier: cleanId, password: params.password }),
  });
  if (res.token) memorySessionToken = res.token;
  activeAuthMode = 'local';
  return res.user;
}

export async function signOutAccount(): Promise<void> {
  const wasLocal = activeAuthMode === 'local';
  await localApi('/api/workspace-auth/logout', { method: 'POST' }).catch(() => undefined);
  clearMemorySessionToken();
  if (isSupabaseConfigured && supabase && !wasLocal) {
    await supabase.auth.signOut().catch(() => undefined);
  }
}

export async function requestPasswordReset(
  email: string,
): Promise<{ previewResetPath?: string }> {
  if (isSupabaseConfigured && supabase) {
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    if (error) throw new Error(error.message);
    return {};
  }

  return localApi<{ ok: boolean; previewResetPath?: string }>(
    '/api/workspace-auth/forgot-password',
    {
      method: 'POST',
      body: JSON.stringify({ email }),
    },
  );
}

export async function completePasswordReset(params: {
  newPassword: string;
  previewToken?: string;
}): Promise<void> {
  if (useSupabaseForSession() && supabase) {
    const { error } = await supabase.auth.updateUser({
      password: params.newPassword,
    });
    if (error) throw new Error(error.message);
    return;
  }

  await localApi('/api/workspace-auth/reset-password', {
    method: 'POST',
    body: JSON.stringify({
      token: params.previewToken,
      newPassword: params.newPassword,
    }),
  });
}

export async function updateUserProfileName(fullName: string): Promise<UserProfile> {
  if (useSupabaseForSession() && supabase) {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) throw new Error('Not authenticated.');
    const cleanName = fullName.trim();
    const { error: authErr } = await supabase.auth.updateUser({
      data: { full_name: cleanName },
    });
    if (authErr) throw new Error(authErr.message);

    const { data, error } = await supabase
      .from('profiles')
      .update({ full_name: cleanName, updated_at: new Date().toISOString() })
      .eq('id', user.id)
      .select('id, full_name, email, created_at')
      .single();
    if (error) throw new Error(error.message);
    return {
      id: data.id,
      fullName: data.full_name,
      email: data.email,
      createdAt: data.created_at,
    };
  }

  const res = await localApi<{ user: UserProfile }>('/api/workspace-auth/profile', {
    method: 'PATCH',
    body: JSON.stringify({ fullName }),
  });
  return res.user;
}

function formatSupabaseQueryError(message: string): string {
  if (/Could not find the table|schema cache|relation "public\./i.test(message)) {
    return 'Database tables are not set up yet in Supabase. Run supabase/schema.sql in your Supabase Dashboard -> SQL Editor, then refresh this page.';
  }
  return message;
}

export async function fetchAccessibleProjects(userId: string): Promise<ProjectWithRole[]> {
  if (useSupabaseForSession() && supabase) {
    const { data: projectRows, error: projErr } = await supabase
      .from('projects')
      .select(
        'id, name, code, description, release_version, environment_urls, owner_id, created_at, updated_at',
      )
      .order('created_at', { ascending: false });

    if (projErr) throw new Error(formatSupabaseQueryError(projErr.message));
    if (!projectRows || projectRows.length === 0) return [];

    const projectIds = projectRows.map((p) => p.id);

    const [{ data: memberRows }, { data: workspaceRows }] = await Promise.all([
      supabase
        .from('project_members')
        .select('project_id, role')
        .eq('user_id', userId)
        .in('project_id', projectIds),
      supabase
        .from('project_workspaces')
        .select('project_id, payload')
        .in('project_id', projectIds),
    ]);

    const roleMap = new Map<string, ProjectRole>();
    for (const m of memberRows ?? []) {
      roleMap.set(m.project_id, m.role as ProjectRole);
    }

    const wsMap = new Map<string, Partial<QAProject>>();
    for (const ws of workspaceRows ?? []) {
      if (ws.payload && typeof ws.payload === 'object') {
        wsMap.set(ws.project_id, ws.payload as Partial<QAProject>);
      }
    }

    return projectRows.map((row) => {
      const wsPayload = wsMap.get(row.id) ?? {};
      const role: ProjectRole =
        row.owner_id === userId ? 'admin' : (roleMap.get(row.id) ?? 'viewer');
      const project: QAProject = {
        suites: [],
        customRequirements: [],
        testPlans: [],
        testRuns: [],
        bugs: [],
        testDataSets: [],
        ...wsPayload,
        id: row.id,
        name: row.name,
        key: row.code,
        description: row.description ?? '',
        releaseVersion: row.release_version ?? 'v1.0.0',
        environmentUrls: (row.environment_urls as QAProject['environmentUrls']) ?? {},
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };
      return { project, role, ownerId: row.owner_id };
    });
  }

  const res = await localApi<{ projects: ProjectWithRole[] }>('/api/workspace-db/projects');
  return res.projects;
}

export async function verifyProjectAccess(
  projectId: string,
  userId: string,
): Promise<{ allowed: boolean; item?: ProjectWithRole }> {
  if (useSupabaseForSession() && supabase) {
    const { data: row } = await supabase
      .from('projects')
      .select(
        'id, name, code, description, release_version, environment_urls, owner_id, created_at, updated_at',
      )
      .eq('id', projectId)
      .maybeSingle();

    if (!row) {
      return { allowed: false };
    }

    const [{ data: memberRow }, { data: wsRow }] = await Promise.all([
      supabase
        .from('project_members')
        .select('role')
        .eq('project_id', projectId)
        .eq('user_id', userId)
        .maybeSingle(),
      supabase
        .from('project_workspaces')
        .select('payload')
        .eq('project_id', projectId)
        .maybeSingle(),
    ]);

    const role: ProjectRole =
      row.owner_id === userId ? 'admin' : ((memberRow?.role as ProjectRole) ?? 'viewer');
    const wsPayload = (wsRow?.payload as Partial<QAProject> | undefined) ?? {};
    return {
      allowed: true,
      item: {
        role,
        ownerId: row.owner_id,
        project: {
          suites: [],
          customRequirements: [],
          testPlans: [],
          testRuns: [],
          bugs: [],
          testDataSets: [],
          ...wsPayload,
          id: row.id,
          name: row.name,
          key: row.code,
          description: row.description ?? '',
          releaseVersion: row.release_version ?? 'v1.0.0',
          environmentUrls: (row.environment_urls as QAProject['environmentUrls']) ?? {},
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        },
      },
    };
  }

  try {
    const res = await localApi<ProjectWithRole>(`/api/workspace-db/projects/${projectId}`);
    return { allowed: true, item: res };
  } catch {
    return { allowed: false };
  }
}

async function syncNormalizedQaTablesInSupabase(project: QAProject, userId: string): Promise<void> {
  if (!supabase) return;
  const now = new Date().toISOString();

  // Upsert requirements
  const reqRows = [
    ...(project.customRequirements ?? []).map((r) => ({
      id: r.id,
      project_id: project.id,
      created_by: userId,
      title: r.title,
      status: r.reviewStatus ?? 'Approved',
      payload: r,
      updated_at: now,
    })),
    ...project.suites.flatMap((s) =>
      s.requirements.map((r) => ({
        id: `${s.id}::${r.id}`,
        project_id: project.id,
        created_by: userId,
        title: r.title,
        status: r.reviewStatus ?? 'Approved',
        payload: { ...r, suiteId: s.id, suiteTitle: s.suiteTitle },
        updated_at: now,
      })),
    ),
  ];
  if (reqRows.length > 0) {
    await supabase.from('requirements').upsert(reqRows, { onConflict: 'project_id,id' });
  }

  // Upsert test_cases
  const caseRows = project.suites.flatMap((s) =>
    s.testCases.map((tc) => ({
      id: `${s.id}::${tc.id}`,
      project_id: project.id,
      created_by: userId,
      suite_id: s.id,
      title: tc.title,
      category: tc.category,
      priority: tc.priority,
      payload: tc,
      updated_at: now,
    })),
  );
  if (caseRows.length > 0) {
    await supabase.from('test_cases').upsert(caseRows, { onConflict: 'project_id,id' });
  }

  // Upsert test_data
  const dataRows = (project.testDataSets ?? []).map((ds) => ({
    id: ds.id,
    project_id: project.id,
    created_by: userId,
    name: ds.title,
    payload: ds,
    updated_at: now,
  }));
  if (dataRows.length > 0) {
    await supabase.from('test_data').upsert(dataRows, { onConflict: 'project_id,id' });
  }

  // Upsert test_plans
  const planRows = project.testPlans.map((p) => ({
    id: p.id,
    project_id: project.id,
    created_by: userId,
    name: p.name,
    status: p.status,
    payload: p,
    updated_at: now,
  }));
  if (planRows.length > 0) {
    await supabase.from('test_plans').upsert(planRows, { onConflict: 'project_id,id' });
  }

  // Upsert test_runs & test_cycles
  const runRows = project.testRuns.map((r) => ({
    id: r.id,
    project_id: project.id,
    created_by: userId,
    name: r.name,
    status: r.status,
    payload: r,
    updated_at: now,
  }));
  if (runRows.length > 0) {
    await supabase.from('test_runs').upsert(runRows, { onConflict: 'project_id,id' });
    await supabase.from('test_cycles').upsert(runRows, { onConflict: 'project_id,id' });
  }

  // Upsert bugs
  const bugRows = (project.bugs ?? []).map((b) => ({
    id: b.id,
    project_id: project.id,
    created_by: userId,
    title: b.title,
    severity: b.severity,
    status: b.status,
    payload: b,
    updated_at: now,
  }));
  if (bugRows.length > 0) {
    await supabase.from('bugs').upsert(bugRows, { onConflict: 'project_id,id' });
  }
}

export async function createProjectInStore(
  project: QAProject,
  userId: string,
): Promise<ProjectWithRole> {
  if (useSupabaseForSession() && supabase) {
    // Ensure a profiles row exists even if the account signed up before schema.sql was executed
    const {
      data: { user: authUser },
    } = await supabase.auth.getUser();
    if (authUser) {
      const metaName =
        typeof authUser.user_metadata?.full_name === 'string'
          ? authUser.user_metadata.full_name.trim()
          : '';
      await supabase.from('profiles').upsert(
        {
          id: authUser.id,
          full_name: metaName || (authUser.email ?? '').split('@')[0] || 'User',
          email: (authUser.email ?? '').toLowerCase(),
        },
        { onConflict: 'id', ignoreDuplicates: true },
      );
    }

    const { data: created, error } = await supabase
      .from('projects')
      .insert({
        name: project.name,
        code: project.key,
        description: project.description,
        release_version: project.releaseVersion,
        environment_urls: project.environmentUrls ?? {},
        owner_id: userId,
      })
      .select(
        'id, name, code, description, release_version, environment_urls, owner_id, created_at, updated_at',
      )
      .single();

    if (error || !created) {
      throw new Error(formatSupabaseQueryError(error?.message || 'Failed to create project.'));
    }

    const savedProject: QAProject = {
      ...project,
      id: created.id,
      createdAt: created.created_at,
      updatedAt: created.updated_at,
    };

    const { error: wsErr } = await supabase.from('project_workspaces').upsert(
      {
        project_id: created.id,
        payload: savedProject,
        created_by: userId,
        updated_at: created.updated_at,
      },
      { onConflict: 'project_id' },
    );
    if (wsErr) throw new Error(wsErr.message);

    return {
      project: savedProject,
      role: 'admin',
      ownerId: created.owner_id,
    };
  }

  return localApi<ProjectWithRole>('/api/workspace-db/projects', {
    method: 'POST',
    body: JSON.stringify({ project }),
  });
}

export async function persistProjectInStore(
  project: QAProject,
  userId: string,
  role: ProjectRole,
): Promise<void> {
  if (role === 'viewer') return;

  if (useSupabaseForSession() && supabase) {
    const now = new Date().toISOString();
    if (role === 'admin') {
      const { error: metaErr } = await supabase
        .from('projects')
        .update({
          name: project.name,
          code: project.key,
          description: project.description,
          release_version: project.releaseVersion,
          environment_urls: project.environmentUrls ?? {},
          updated_at: now,
        })
        .eq('id', project.id);
      if (metaErr) throw new Error(metaErr.message);
    }

    const { error: wsErr } = await supabase.from('project_workspaces').upsert(
      {
        project_id: project.id,
        payload: { ...project, updatedAt: now },
        created_by: userId,
        updated_at: now,
      },
      { onConflict: 'project_id' },
    );
    if (wsErr) throw new Error(wsErr.message);

    await syncNormalizedQaTablesInSupabase(project, userId).catch((err) => {
      console.warn('Background normalized QA table sync warning:', err);
    });
    return;
  }

  await localApi(`/api/workspace-db/projects/${project.id}`, {
    method: 'PUT',
    body: JSON.stringify({ project }),
  });
}

export async function deleteProjectInStore(projectId: string): Promise<void> {
  if (useSupabaseForSession() && supabase) {
    const { error } = await supabase.from('projects').delete().eq('id', projectId);
    if (error) throw new Error(error.message);
    return;
  }

  await localApi(`/api/workspace-db/projects/${projectId}`, { method: 'DELETE' });
}

export async function fetchTeamAndInvites(): Promise<{
  members: ProjectMemberItem[];
  invitations: ProjectInvitationItem[];
}> {
  if (useSupabaseForSession() && supabase) {
    const [{ data: projectRows }, { data: memberRows }, { data: inviteRows }] = await Promise.all([
      supabase.from('projects').select('id, name, code, owner_id'),
      supabase
        .from('project_members')
        .select('id, project_id, user_id, role, joined_at, profiles(full_name, email)'),
      supabase
        .from('project_invitations')
        .select('id, project_id, email, role, token, status, created_at, expires_at')
        .order('created_at', { ascending: false }),
    ]);

    const projMap = new Map(
      (projectRows ?? []).map((p) => [p.id, p]),
    );

    const members: ProjectMemberItem[] = (memberRows ?? [])
      .map((m) => {
        const proj = projMap.get(m.project_id);
        if (!proj) return null;
        const prof = Array.isArray(m.profiles) ? m.profiles[0] : m.profiles;
        return {
          id: m.id,
          projectId: m.project_id,
          projectName: proj.name,
          projectCode: proj.code,
          userId: m.user_id,
          fullName: prof?.full_name || prof?.email || 'Team Member',
          email: prof?.email || '',
          role: m.role as ProjectRole,
          isOwner: proj.owner_id === m.user_id,
          joinedAt: m.joined_at,
        };
      })
      .filter((x): x is ProjectMemberItem => Boolean(x));

    const invitations: ProjectInvitationItem[] = (inviteRows ?? [])
      .map((inv) => {
        const proj = projMap.get(inv.project_id);
        if (!proj) return null;
        return {
          id: inv.id,
          projectId: inv.project_id,
          projectName: proj.name,
          projectCode: proj.code,
          email: inv.email,
          role: inv.role as ProjectRole,
          token: inv.token,
          status: inv.status as 'pending' | 'accepted' | 'revoked',
          createdAt: inv.created_at,
          expiresAt: inv.expires_at,
        };
      })
      .filter((x): x is ProjectInvitationItem => Boolean(x));

    return { members, invitations };
  }

  return localApi<{ members: ProjectMemberItem[]; invitations: ProjectInvitationItem[] }>(
    '/api/workspace-db/team',
  );
}

export async function createProjectInvitations(params: {
  email: string;
  role: ProjectRole;
  projectIds: string[];
  invitedBy: string;
}): Promise<ProjectInvitationItem[]> {
  if (useSupabaseForSession() && supabase) {
    const cleanEmail = params.email.trim().toLowerCase();
    const rows = params.projectIds.map((projectId) => ({
      project_id: projectId,
      email: cleanEmail,
      role: params.role,
      invited_by: params.invitedBy,
      status: 'pending',
    }));

    const { data, error } = await supabase
      .from('project_invitations')
      .insert(rows)
      .select('id, project_id, email, role, token, status, created_at, expires_at, projects(name, code)');

    if (error) throw new Error(error.message);

    return (data ?? []).map((inv) => {
      const proj = Array.isArray(inv.projects) ? inv.projects[0] : inv.projects;
      return {
        id: inv.id,
        projectId: inv.project_id,
        projectName: proj?.name ?? 'Shared Project',
        projectCode: proj?.code ?? 'QA',
        email: inv.email,
        role: inv.role as ProjectRole,
        token: inv.token,
        status: inv.status as 'pending' | 'accepted' | 'revoked',
        createdAt: inv.created_at,
        expiresAt: inv.expires_at,
      };
    });
  }

  const res = await localApi<{ invitations: ProjectInvitationItem[] }>(
    '/api/workspace-db/invitations',
    {
      method: 'POST',
      body: JSON.stringify(params),
    },
  );
  return res.invitations;
}

export async function revokeProjectInvitation(inviteId: string): Promise<void> {
  if (useSupabaseForSession() && supabase) {
    const { error } = await supabase
      .from('project_invitations')
      .update({ status: 'revoked' })
      .eq('id', inviteId);
    if (error) throw new Error(error.message);
    return;
  }

  await localApi(`/api/workspace-db/invitations/${inviteId}/revoke`, { method: 'POST' });
}

export async function resendProjectInvitation(inviteId: string): Promise<void> {
  if (useSupabaseForSession() && supabase) {
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const { error } = await supabase
      .from('project_invitations')
      .update({ status: 'pending', expires_at: expiresAt })
      .eq('id', inviteId);
    if (error) throw new Error(error.message);
    return;
  }

  await localApi(`/api/workspace-db/invitations/${inviteId}/resend`, { method: 'POST' });
}

export async function removeProjectMember(memberId: string): Promise<void> {
  if (useSupabaseForSession() && supabase) {
    const { error } = await supabase.from('project_members').delete().eq('id', memberId);
    if (error) throw new Error(error.message);
    return;
  }

  await localApi(`/api/workspace-db/members/${memberId}`, { method: 'DELETE' });
}

export async function fetchInvitationPreview(token: string): Promise<InvitationPreview> {
  if (useSupabaseForSession() && supabase) {
    const { data, error } = await supabase.rpc('get_invitation_preview', { p_token: token });
    if (error) {
      return { valid: false, reason: error.message };
    }
    return (data as InvitationPreview) ?? { valid: false, reason: 'Invitation not found.' };
  }

  return localApi<InvitationPreview>(`/api/workspace-db/invitations/preview/${token}`);
}

export async function acceptInvitationByToken(
  token: string,
): Promise<{ projectId: string; role: ProjectRole }> {
  if (useSupabaseForSession() && supabase) {
    const { data, error } = await supabase.rpc('accept_project_invitation', { p_token: token });
    if (error) throw new Error(error.message);
    return data as { projectId: string; role: ProjectRole };
  }

  return localApi<{ projectId: string; role: ProjectRole }>(
    `/api/workspace-db/invitations/accept/${token}`,
    { method: 'POST' },
  );
}

export async function getAdminBootstrapStatus(): Promise<AdminBootstrapStatus> {
  return localApi<AdminBootstrapStatus>('/api/workspace-auth/admin-status');
}

export async function claimInitialAdmin(params: {
  username: string;
  fullName: string;
  email: string;
  password: string;
}): Promise<UserProfile> {
  const res = await localApi<{ user: UserProfile; token?: string }>(
    '/api/workspace-auth/claim-admin',
    {
      method: 'POST',
      body: JSON.stringify(params),
    },
  );
  if (isSupabaseConfigured && supabase) {
    await supabase.auth.signOut().catch(() => undefined);
  }
  if (res.token) memorySessionToken = res.token;
  activeAuthMode = 'local';
  return res.user;
}

export async function fetchAdminAccounts(): Promise<AdminAccountItem[]> {
  if (activeAuthMode !== 'local') return [];
  const res = await localApi<{ accounts: AdminAccountItem[] }>('/api/workspace-auth/admin-accounts');
  return res.accounts;
}

export async function createAdminAccount(params: {
  fullName: string;
  username: string;
  email: string;
  password: string;
  isWorkspaceAdmin?: boolean;
  projectIds?: string[];
}): Promise<AdminAccountItem> {
  const res = await localApi<{ account: AdminAccountItem }>(
    '/api/workspace-auth/admin-accounts',
    {
      method: 'POST',
      body: JSON.stringify(params),
    },
  );
  return res.account;
}

export async function deleteAdminAccount(accountId: string): Promise<void> {
  await localApi(`/api/workspace-auth/admin-accounts/${accountId}`, {
    method: 'DELETE',
  });
}

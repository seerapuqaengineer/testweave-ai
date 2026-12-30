import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { createDemoEcommerceProject } from '../data/demoEcommerceProject';
import {
  createDemoPortfolioProjects,
  createDemoProjectByKeyOrId,
} from '../data/demoPortfolioProjects';
import {
  acceptLocalInvitationByToken,
  completeLocalPasswordReset,
  createLocalAdminAccount,
  createLocalProject,
  createLocalProjectInvitations,
  DEFAULT_ADMIN_USERNAME,
  deleteLocalAdminAccount,
  deleteLocalProject,
  fetchLocalAdminAccounts,
  fetchLocalInvitationPreview,
  fetchLocalProjects,
  fetchLocalTeamAndInvites,
  getLocalAdminBootstrapStatus,
  getLocalSessionUser,
  persistLocalProject,
  removeLocalProjectMember,
  requestLocalPasswordReset,
  resendLocalProjectInvitation,
  resetLocalDemoProject,
  revokeLocalProjectInvitation,
  signInLocalAccount,
  signOutLocalAccount,
  signUpLocalAccount,
  updateLocalProfileName,
  verifyLocalProjectAccess,
} from './localClientStore';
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
import { migrateProjectToV2 } from '../utils/migrateProject';

export const DEMO_ADMIN_SUPABASE_EMAIL =
  (import.meta.env.VITE_DEMO_ADMIN_EMAIL as string | undefined)?.trim().toLowerCase() ||
  'admin@testweave.ai';

let inFlightDemoSeed: Promise<ProjectWithRole[]> | null = null;

function isDemoAdminSupabaseUser(user: {
  email?: string | null;
  user_metadata?: Record<string, unknown>;
}): boolean {
  const email = (user.email ?? '').trim().toLowerCase();
  return (
    email === DEMO_ADMIN_SUPABASE_EMAIL || user.user_metadata?.is_demo_admin === true
  );
}

export function isLocalWorkspaceSessionActive(): boolean {
  return !isSupabaseConfigured || !supabase;
}

function useSupabaseForSession(): boolean {
  return isSupabaseConfigured && Boolean(supabase);
}

export async function getActiveSessionUser(): Promise<UserProfile | null> {
  if (useSupabaseForSession() && supabase) {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session?.user) return null;

    const { data: profileRow } = await supabase
      .from('profiles')
      .select('id, full_name, email, created_at')
      .eq('id', session.user.id)
      .maybeSingle();

    const metaName =
      typeof session.user.user_metadata?.full_name === 'string'
        ? session.user.user_metadata.full_name
        : '';
    const isDemoAdmin = isDemoAdminSupabaseUser(session.user);
    const metaUsername =
      typeof session.user.user_metadata?.username === 'string'
        ? session.user.user_metadata.username
        : isDemoAdmin
          ? DEFAULT_ADMIN_USERNAME
          : undefined;

    return {
      id: session.user.id,
      fullName:
        profileRow?.full_name ||
        metaName ||
        (isDemoAdmin ? 'Demo Admin' : (session.user.email ?? '').split('@')[0] || 'User'),
      email: profileRow?.email || session.user.email || '',
      ...(metaUsername ? { username: metaUsername } : {}),
      ...(isDemoAdmin ? { isWorkspaceAdmin: true } : {}),
      createdAt: profileRow?.created_at || session.user.created_at || new Date().toISOString(),
    };
  }

  return getLocalSessionUser();
}

export async function signUpAccount(params: {
  fullName: string;
  email: string;
  password: string;
  inviteToken?: string | null;
}): Promise<{ user: UserProfile | null; needsEmailConfirmation: boolean }> {
  if (useSupabaseForSession() && supabase) {
    const redirectUrl = new URL('/email-verified', window.location.origin);
    if (params.inviteToken) {
      redirectUrl.searchParams.set('invite', params.inviteToken);
    }

    const { data, error } = await supabase.auth.signUp({
      email: params.email.trim().toLowerCase(),
      password: params.password,
      options: {
        data: { full_name: params.fullName.trim() },
        emailRedirectTo: redirectUrl.toString(),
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

  return signUpLocalAccount(params);
}

export async function resendVerificationEmail(params: {
  email: string;
  inviteToken?: string | null;
}): Promise<void> {
  if (useSupabaseForSession() && supabase) {
    const redirectUrl = new URL('/email-verified', window.location.origin);
    if (params.inviteToken) {
      redirectUrl.searchParams.set('invite', params.inviteToken);
    }

    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: params.email.trim().toLowerCase(),
      options: {
        emailRedirectTo: redirectUrl.toString(),
      },
    });
    if (error) {
      throw new Error(error.message);
    }
  }
}

export async function signInAccount(params: {
  identifier?: string;
  email?: string;
  password: string;
}): Promise<UserProfile> {
  const cleanId = (params.identifier ?? params.email ?? '').trim().toLowerCase();

  if (useSupabaseForSession() && supabase) {
    // Map the "admin" demo username to its real Supabase Auth email.
    const isDemoAdminLogin =
      cleanId === DEFAULT_ADMIN_USERNAME || cleanId === DEMO_ADMIN_SUPABASE_EMAIL;
    const authEmail =
      cleanId === DEFAULT_ADMIN_USERNAME ? DEMO_ADMIN_SUPABASE_EMAIL : cleanId;

    if (!authEmail.includes('@')) {
      throw new Error(
        'Please sign in with your registered email address and password, or use "admin" for demo access.',
      );
    }

    const { data, error } = await supabase.auth.signInWithPassword({
      email: authEmail,
      password: params.password,
    });
    if (error) {
      if (isDemoAdminLogin && /invalid login credentials/i.test(error.message)) {
        throw new Error(
          `Demo admin account (${DEMO_ADMIN_SUPABASE_EMAIL}) is not seeded in Supabase yet or the password does not match. Run supabase/seed_demo_admin.sql in your Supabase SQL Editor, then sign in again.`,
        );
      }
      if (/invalid path specified in request url/i.test(error.message)) {
        throw new Error(
          'Your Supabase URL includes an extra path (such as /rest/v1/). Set VITE_SUPABASE_URL to the base project URL only (https://<your-project-ref>.supabase.co) and reload.',
        );
      }
      throw new Error(error.message);
    }

    const profile = await getActiveSessionUser();
    if (!profile && data.user) {
      const isDemoAdmin = isDemoAdminSupabaseUser(data.user);
      return {
        id: data.user.id,
        fullName:
          (typeof data.user.user_metadata?.full_name === 'string' &&
            data.user.user_metadata.full_name) ||
          (isDemoAdmin ? 'Demo Admin' : (data.user.email ?? '').split('@')[0] || 'User'),
        email: data.user.email ?? authEmail,
        ...(isDemoAdmin ? { username: DEFAULT_ADMIN_USERNAME, isWorkspaceAdmin: true } : {}),
        createdAt: data.user.created_at ?? new Date().toISOString(),
      };
    }
    if (!profile) {
      throw new Error('Unable to load user profile.');
    }
    return profile;
  }

  return signInLocalAccount({ identifier: cleanId, password: params.password });
}

export async function signOutAccount(): Promise<void> {
  if (useSupabaseForSession() && supabase) {
    await supabase.auth.signOut().catch(() => undefined);
    return;
  }

  await signOutLocalAccount();
}

export async function requestPasswordReset(
  email: string,
): Promise<{ previewResetPath?: string }> {
  if (useSupabaseForSession() && supabase) {
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    if (error) throw new Error(error.message);
    return {};
  }

  return requestLocalPasswordReset(email);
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

  await completeLocalPasswordReset(params);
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

  return updateLocalProfileName(fullName);
}

function formatSupabaseQueryError(message: string): string {
  if (/Could not find the table|schema cache|relation "public\./i.test(message)) {
    return 'Database tables are not set up yet in Supabase. Run supabase/schema.sql in your Supabase Dashboard -> SQL Editor, then refresh this page.';
  }
  return message;
}

async function ensureDemoPortfolioInSupabase(
  userId: string,
  existingProjects: ProjectWithRole[],
): Promise<ProjectWithRole[]> {
  const existingKeys = new Set(existingProjects.map((item) => item.project.key.toUpperCase()));
  const missingProjects = createDemoPortfolioProjects().filter(
    (proj) => !existingKeys.has(proj.key.toUpperCase()),
  );
  if (missingProjects.length === 0) return [];

  if (!inFlightDemoSeed) {
    inFlightDemoSeed = (async () => {
      const createdList: ProjectWithRole[] = [];
      for (const proj of missingProjects) {
        try {
          const created = await createProjectInStore(proj, userId);
          createdList.push(created);
          await syncNormalizedQaTablesInSupabase(created.project, userId).catch((err) => {
            console.warn(`Background demo QA table sync warning (${proj.key}):`, err);
          });
        } catch (err) {
          console.warn(`Failed to seed demo project ${proj.key} in Supabase:`, err);
        }
      }
      return createdList;
    })().finally(() => {
      inFlightDemoSeed = null;
    });
  }
  return inFlightDemoSeed;
}

export async function fetchAccessibleProjects(userId: string): Promise<ProjectWithRole[]> {
  if (useSupabaseForSession() && supabase) {
    const [{ data: projectRows, error: projErr }, { data: authData }] = await Promise.all([
      supabase
        .from('projects')
        .select(
          'id, name, code, description, release_version, environment_urls, owner_id, created_at, updated_at',
        )
        .order('created_at', { ascending: false }),
      supabase.auth.getUser(),
    ]);

    if (projErr) throw new Error(formatSupabaseQueryError(projErr.message));
    const isDemoAdmin = authData.user ? isDemoAdminSupabaseUser(authData.user) : false;

    if (!projectRows || projectRows.length === 0) {
      if (isDemoAdmin) {
        const seeded = await ensureDemoPortfolioInSupabase(userId, []);
        return seeded;
      }
      return [];
    }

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

    const mapped = projectRows.map((row) => {
      const wsPayload = wsMap.get(row.id) ?? {};
      const role: ProjectRole =
        row.owner_id === userId ? 'admin' : (roleMap.get(row.id) ?? 'viewer');
      const project: QAProject = migrateProjectToV2({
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
      });
      return { project, role, ownerId: row.owner_id };
    });

    if (isDemoAdmin) {
      const newlySeeded = await ensureDemoPortfolioInSupabase(userId, mapped);
      if (newlySeeded.length > 0) {
        return [...mapped, ...newlySeeded];
      }
    }

    return mapped;
  }

  return fetchLocalProjects();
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
        project: migrateProjectToV2({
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
        }),
      },
    };
  }

  return verifyLocalProjectAccess(projectId);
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

  // Upsert test_cycles (separate from test_runs)
  const cycleRows = (project.testCycles ?? []).map((c) => ({
    id: c.id,
    project_id: project.id,
    created_by: userId,
    name: c.name,
    status: c.status,
    payload: c,
    updated_at: now,
  }));
  if (cycleRows.length > 0) {
    await supabase.from('test_cycles').upsert(cycleRows, { onConflict: 'project_id,id' });
  }

  // Upsert test_runs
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

  return createLocalProject(project);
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

  await persistLocalProject(project);
}

export async function deleteProjectInStore(projectId: string): Promise<void> {
  if (useSupabaseForSession() && supabase) {
    const { error } = await supabase.from('projects').delete().eq('id', projectId);
    if (error) throw new Error(error.message);
    return;
  }

  await deleteLocalProject(projectId);
}

export async function resetDemoProjectInStore(
  userId: string,
  role: ProjectRole,
  existingProjectId?: string,
  projectKey?: string,
): Promise<QAProject> {
  const freshDemo =
    createDemoProjectByKeyOrId(projectKey ?? existingProjectId) ?? createDemoEcommerceProject();

  if (useSupabaseForSession() && supabase) {
    if (existingProjectId) {
      const updatedDemo: QAProject = {
        ...freshDemo,
        id: existingProjectId,
        updatedAt: new Date().toISOString(),
      };
      await persistProjectInStore(updatedDemo, userId, role);
      return updatedDemo;
    }
    const created = await createProjectInStore(freshDemo, userId);
    await syncNormalizedQaTablesInSupabase(created.project, userId).catch((err) => {
      console.warn('Background demo QA table sync warning:', err);
    });
    return created.project;
  }

  return resetLocalDemoProject(projectKey ?? existingProjectId);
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

    const projMap = new Map((projectRows ?? []).map((p) => [p.id, p]));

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

  return fetchLocalTeamAndInvites();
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

  return createLocalProjectInvitations(params);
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

  await revokeLocalProjectInvitation(inviteId);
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

  await resendLocalProjectInvitation(inviteId);
}

export async function removeProjectMember(memberId: string): Promise<void> {
  if (useSupabaseForSession() && supabase) {
    const { error } = await supabase.from('project_members').delete().eq('id', memberId);
    if (error) throw new Error(error.message);
    return;
  }

  await removeLocalProjectMember(memberId);
}

export async function fetchInvitationPreview(token: string): Promise<InvitationPreview> {
  if (useSupabaseForSession() && supabase) {
    const { data, error } = await supabase.rpc('get_invitation_preview', { p_token: token });
    if (error) {
      return { valid: false, reason: error.message };
    }
    return (data as InvitationPreview) ?? { valid: false, reason: 'Invitation not found.' };
  }

  return fetchLocalInvitationPreview(token);
}

export async function acceptInvitationByToken(
  token: string,
): Promise<{ projectId: string; role: ProjectRole }> {
  if (useSupabaseForSession() && supabase) {
    const { data, error } = await supabase.rpc('accept_project_invitation', { p_token: token });
    if (error) throw new Error(error.message);
    return data as { projectId: string; role: ProjectRole };
  }

  return acceptLocalInvitationByToken(token);
}

export async function getAdminBootstrapStatus(): Promise<AdminBootstrapStatus> {
  if (useSupabaseForSession()) {
    return { requiresAdminSetup: false, envAdminConfigured: false };
  }
  return getLocalAdminBootstrapStatus();
}

export async function claimInitialAdmin(params: {
  username: string;
  fullName: string;
  email: string;
  password: string;
}): Promise<UserProfile> {
  await createLocalAdminAccount({
    fullName: params.fullName,
    username: params.username,
    email: params.email,
    password: params.password,
    isWorkspaceAdmin: true,
  });
  return signInLocalAccount({ identifier: params.username, password: params.password });
}

export async function fetchAdminAccounts(): Promise<AdminAccountItem[]> {
  if (useSupabaseForSession()) return [];
  return fetchLocalAdminAccounts();
}

export async function createAdminAccount(params: {
  fullName: string;
  username: string;
  email: string;
  password: string;
  isWorkspaceAdmin?: boolean;
  projectIds?: string[];
}): Promise<AdminAccountItem> {
  if (useSupabaseForSession()) {
    throw new Error('Manage team members through project invitations when Supabase Auth is enabled.');
  }
  return createLocalAdminAccount(params);
}

export async function deleteAdminAccount(accountId: string): Promise<void> {
  if (useSupabaseForSession()) {
    throw new Error('Manage team members through project settings when Supabase Auth is enabled.');
  }
  await deleteLocalAdminAccount(accountId);
}

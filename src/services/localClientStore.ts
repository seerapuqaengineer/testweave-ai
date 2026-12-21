import {
  createDemoEcommerceProject,
  DEMO_ECOMMERCE_PROJECT_ID,
} from '../data/demoEcommerceProject';
import {
  createDemoPortfolioProjects,
  createDemoProjectByKeyOrId,
  DEMO_PORTFOLIO_IDS,
} from '../data/demoPortfolioProjects';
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

const STORE_KEY = 'testweave_local_workspace_v1';
const SESSION_KEY = 'testweave_local_session_v1';
const DEFAULT_ADMIN_ID = '00000000-0000-4000-8000-000000000001';
export const DEFAULT_ADMIN_USERNAME = 'admin';
export const DEFAULT_ADMIN_EMAIL = 'admin@testweave.local';
// Precomputed PBKDF2-SHA256 hash (100,000 iterations, random 16-byte salt) for client-only demo mode.
// Only used when Supabase is not configured; never used on the server or with Supabase Auth.
const DEFAULT_ADMIN_HASH =
  'pbkdf2$100000$563223a22917f890cd02bee269788d50$61ed0043c006543e321685a6839c01c2e66c20e81615a2833c403e66f3472239';

interface StoredLocalUser {
  id: string;
  fullName: string;
  email: string;
  username?: string;
  isWorkspaceAdmin?: boolean;
  passwordHash: string;
  createdAt: string;
}

interface StoredLocalMember {
  id: string;
  projectId: string;
  userId: string;
  role: ProjectRole;
  joinedAt: string;
}

interface StoredLocalInvitation {
  id: string;
  projectId: string;
  email: string;
  role: ProjectRole;
  token: string;
  status: 'pending' | 'accepted' | 'revoked';
  invitedBy: string;
  createdAt: string;
  expiresAt: string;
}

interface StoredLocalResetToken {
  token: string;
  userId: string;
  expiresAt: string;
}

interface StoredLocalProjectRecord {
  ownerId: string;
  project: QAProject;
}

interface LocalWorkspaceStoreData {
  users: StoredLocalUser[];
  projects: StoredLocalProjectRecord[];
  members: StoredLocalMember[];
  invitations: StoredLocalInvitation[];
  resetTokens: StoredLocalResetToken[];
}

interface LocalSessionRecord {
  userId: string;
  issuedAt: string;
}

function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function randomHex(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.length % 2 === 0 ? hex : `0${hex}`;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function hashPassword(password: string): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('Secure browser cryptography (Web Crypto API) is required for password hashing.');
  }
  const iterations = 100_000;
  const saltBytes = new Uint8Array(16);
  crypto.getRandomValues(saltBytes);

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );
  return `pbkdf2$${iterations}$${bytesToHex(saltBytes)}$${bytesToHex(new Uint8Array(derived))}`;
}

async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('Secure browser cryptography (Web Crypto API) is required for password verification.');
  }
  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = Number.parseInt(parts[1], 10);
  const saltHex = parts[2];
  const expectedHex = parts[3];
  if (!Number.isFinite(iterations) || iterations < 10_000 || !saltHex || !expectedHex) {
    return false;
  }

  const saltBytes = hexToBytes(saltHex);
  const saltBuffer = saltBytes.buffer.slice(
    saltBytes.byteOffset,
    saltBytes.byteOffset + saltBytes.byteLength,
  ) as ArrayBuffer;
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBuffer,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );
  const actualHex = bytesToHex(new Uint8Array(derived));
  return timingSafeEqualHex(actualHex, expectedHex);
}

function isValidUsername(value: string): boolean {
  return /^[a-z0-9][a-z0-9._-]{2,31}$/.test(value);
}

function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function toPublicProfile(user: StoredLocalUser): UserProfile {
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    ...(user.username ? { username: user.username } : {}),
    ...(user.isWorkspaceAdmin ? { isWorkspaceAdmin: true } : {}),
    createdAt: user.createdAt,
  };
}

function buildDefaultAdminUser(): StoredLocalUser {
  return {
    id: DEFAULT_ADMIN_ID,
    fullName: 'Workspace Admin',
    email: DEFAULT_ADMIN_EMAIL,
    username: DEFAULT_ADMIN_USERNAME,
    isWorkspaceAdmin: true,
    passwordHash: DEFAULT_ADMIN_HASH,
    createdAt: new Date().toISOString(),
  };
}

function createEmptyStore(): LocalWorkspaceStoreData {
  const store: LocalWorkspaceStoreData = {
    users: [buildDefaultAdminUser()],
    projects: [],
    members: [],
    invitations: [],
    resetTokens: [],
  };
  ensureDefaultDemoProject(store);
  return store;
}

function ensureDefaultAdmin(store: LocalWorkspaceStoreData): boolean {
  const hasAdmin = store.users.some(
    (u) =>
      u.username?.toLowerCase() === DEFAULT_ADMIN_USERNAME ||
      u.email.toLowerCase() === DEFAULT_ADMIN_EMAIL,
  );
  if (!hasAdmin) {
    store.users.unshift(buildDefaultAdminUser());
    return true;
  }
  return false;
}

function ensureDefaultDemoProject(store: LocalWorkspaceStoreData): boolean {
  const adminUser =
    store.users.find(
      (u) =>
        u.username?.toLowerCase() === DEFAULT_ADMIN_USERNAME ||
        u.email.toLowerCase() === DEFAULT_ADMIN_EMAIL,
    ) ?? store.users.find((u) => u.isWorkspaceAdmin);
  if (!adminUser) return false;

  let changed = false;
  const portfolioProjects = createDemoPortfolioProjects();

  for (const demoProject of portfolioProjects) {
    let demoRecord = store.projects.find(
      (p) =>
        p.project.id === demoProject.id ||
        p.project.key.toUpperCase() === demoProject.key.toUpperCase(),
    );

    if (!demoRecord) {
      demoRecord = {
        ownerId: adminUser.id,
        project: demoProject,
      };
      store.projects.push(demoRecord);
      changed = true;
    }

    const hasMember = store.members.some(
      (m) => m.projectId === demoRecord!.project.id && m.userId === adminUser.id,
    );
    if (!hasMember) {
      store.members.push({
        id: generateId(),
        projectId: demoRecord.project.id,
        userId: adminUser.id,
        role: 'admin',
        joinedAt: demoRecord.project.createdAt,
      });
      changed = true;
    }
  }

  return changed;
}

function loadStore(): LocalWorkspaceStoreData {
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) {
      const initial = createEmptyStore();
      saveStore(initial);
      return initial;
    }
    const parsed = JSON.parse(raw) as Partial<LocalWorkspaceStoreData>;
    const store: LocalWorkspaceStoreData = {
      users: Array.isArray(parsed.users) ? parsed.users : [],
      projects: Array.isArray(parsed.projects) ? parsed.projects : [],
      members: Array.isArray(parsed.members) ? parsed.members : [],
      invitations: Array.isArray(parsed.invitations) ? parsed.invitations : [],
      resetTokens: Array.isArray(parsed.resetTokens) ? parsed.resetTokens : [],
    };
    const adminChanged = ensureDefaultAdmin(store);
    const demoChanged = ensureDefaultDemoProject(store);
    if (adminChanged || demoChanged) {
      saveStore(store);
    }
    return store;
  } catch {
    const initial = createEmptyStore();
    saveStore(initial);
    return initial;
  }
}

function saveStore(store: LocalWorkspaceStoreData): void {
  window.localStorage.setItem(STORE_KEY, JSON.stringify(store));
}

function readSession(): LocalSessionRecord | null {
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalSessionRecord>;
    if (typeof parsed.userId !== 'string' || !parsed.userId) return null;
    return {
      userId: parsed.userId,
      issuedAt: typeof parsed.issuedAt === 'string' ? parsed.issuedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function hasActiveLocalSession(): boolean {
  if (typeof window === 'undefined') return false;
  return readSession() !== null;
}

function writeSession(userId: string): void {
  const session: LocalSessionRecord = {
    userId,
    issuedAt: new Date().toISOString(),
  };
  window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

function clearSession(): void {
  window.localStorage.removeItem(SESSION_KEY);
}

function getAuthenticatedLocalUser(store: LocalWorkspaceStoreData): StoredLocalUser | null {
  const session = readSession();
  if (!session) return null;
  const user = store.users.find((u) => u.id === session.userId) ?? null;
  if (!user) {
    clearSession();
    return null;
  }
  return user;
}

function requireAuthenticatedLocalUser(store: LocalWorkspaceStoreData): StoredLocalUser {
  const user = getAuthenticatedLocalUser(store);
  if (!user) {
    throw new Error('Authentication required. Please sign in again.');
  }
  return user;
}

function resolveMemberRole(
  store: LocalWorkspaceStoreData,
  record: StoredLocalProjectRecord,
  user: StoredLocalUser,
): ProjectRole | null {
  if (record.ownerId === user.id || user.isWorkspaceAdmin) return 'admin';
  const membership = store.members.find(
    (m) => m.projectId === record.project.id && m.userId === user.id,
  );
  return membership?.role ?? null;
}

export async function getLocalSessionUser(): Promise<UserProfile | null> {
  const store = loadStore();
  const user = getAuthenticatedLocalUser(store);
  return user ? toPublicProfile(user) : null;
}

export async function signUpLocalAccount(params: {
  fullName: string;
  email: string;
  password: string;
}): Promise<{ user: UserProfile; needsEmailConfirmation: boolean }> {
  const cleanName = params.fullName.trim();
  const cleanEmail = params.email.trim().toLowerCase();
  const cleanPassword = params.password;

  if (!cleanName) {
    throw new Error('Full name is required.');
  }
  if (!isValidEmail(cleanEmail)) {
    throw new Error('Please enter a valid email address.');
  }
  if (cleanPassword.length < 8) {
    throw new Error('Password must be at least 8 characters.');
  }

  const store = loadStore();
  if (store.users.some((u) => u.email.toLowerCase() === cleanEmail)) {
    throw new Error('An account with this email already exists. Please log in instead.');
  }

  const newUser: StoredLocalUser = {
    id: generateId(),
    fullName: cleanName,
    email: cleanEmail,
    passwordHash: await hashPassword(cleanPassword),
    createdAt: new Date().toISOString(),
  };

  store.users.push(newUser);
  saveStore(store);
  writeSession(newUser.id);

  return {
    user: toPublicProfile(newUser),
    needsEmailConfirmation: false,
  };
}

export async function signInLocalAccount(params: {
  identifier: string;
  password: string;
}): Promise<UserProfile> {
  const cleanIdentifier = params.identifier.trim().toLowerCase();
  const cleanPassword = params.password;

  if (!cleanIdentifier || !cleanPassword) {
    throw new Error('Enter your username or email address and password.');
  }

  const store = loadStore();
  const user = store.users.find(
    (u) =>
      u.email.toLowerCase() === cleanIdentifier ||
      (u.username && u.username.toLowerCase() === cleanIdentifier),
  );

  if (!user) {
    throw new Error('Invalid username/email or password.');
  }

  const valid = await verifyPassword(cleanPassword, user.passwordHash);
  if (!valid) {
    throw new Error('Invalid username/email or password.');
  }

  writeSession(user.id);
  return toPublicProfile(user);
}

export async function signOutLocalAccount(): Promise<void> {
  clearSession();
}

export async function requestLocalPasswordReset(
  email: string,
): Promise<{ previewResetPath?: string }> {
  const cleanEmail = email.trim().toLowerCase();
  if (!isValidEmail(cleanEmail)) {
    throw new Error('Please enter a valid email address.');
  }

  const store = loadStore();
  const user = store.users.find((u) => u.email.toLowerCase() === cleanEmail);
  if (!user) {
    return {};
  }

  const token = randomHex(20);
  store.resetTokens = store.resetTokens.filter((t) => t.userId !== user.id);
  store.resetTokens.push({
    token,
    userId: user.id,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  });
  saveStore(store);

  return { previewResetPath: `/reset-password?token=${encodeURIComponent(token)}` };
}

export async function completeLocalPasswordReset(params: {
  newPassword: string;
  previewToken?: string;
}): Promise<void> {
  if (params.newPassword.length < 8) {
    throw new Error('Password must be at least 8 characters.');
  }

  const store = loadStore();
  let targetUser: StoredLocalUser | undefined;

  if (params.previewToken) {
    const entry = store.resetTokens.find((t) => t.token === params.previewToken);
    if (!entry || new Date(entry.expiresAt).getTime() < Date.now()) {
      throw new Error('This password reset link has expired or is invalid.');
    }
    targetUser = store.users.find((u) => u.id === entry.userId);
    store.resetTokens = store.resetTokens.filter((t) => t.token !== params.previewToken);
  } else {
    targetUser = requireAuthenticatedLocalUser(store);
  }

  if (!targetUser) {
    throw new Error('Account not found.');
  }

  targetUser.passwordHash = await hashPassword(params.newPassword);
  saveStore(store);
}

export async function updateLocalProfileName(fullName: string): Promise<UserProfile> {
  const cleanName = fullName.trim();
  if (!cleanName) {
    throw new Error('Full name cannot be empty.');
  }
  const store = loadStore();
  const user = requireAuthenticatedLocalUser(store);
  user.fullName = cleanName;
  saveStore(store);
  return toPublicProfile(user);
}

export async function fetchLocalProjects(): Promise<ProjectWithRole[]> {
  const store = loadStore();
  const user = requireAuthenticatedLocalUser(store);
  const results: ProjectWithRole[] = [];

  for (const record of store.projects) {
    const role = resolveMemberRole(store, record, user);
    if (role) {
      results.push({
        project: migrateProjectToV2(record.project),
        role,
        ownerId: record.ownerId,
      });
    }
  }

  return results.sort(
    (a, b) => new Date(b.project.createdAt).getTime() - new Date(a.project.createdAt).getTime(),
  );
}

export async function verifyLocalProjectAccess(
  projectId: string,
): Promise<{ allowed: boolean; item?: ProjectWithRole }> {
  const store = loadStore();
  const user = getAuthenticatedLocalUser(store);
  if (!user) return { allowed: false };

  const record = store.projects.find((p) => p.project.id === projectId);
  if (!record) return { allowed: false };

  const role = resolveMemberRole(store, record, user);
  if (!role) return { allowed: false };

  return {
    allowed: true,
    item: {
      project: migrateProjectToV2(record.project),
      role,
      ownerId: record.ownerId,
    },
  };
}

export async function createLocalProject(project: QAProject): Promise<ProjectWithRole> {
  const store = loadStore();
  const user = requireAuthenticatedLocalUser(store);
  const now = new Date().toISOString();
  const id = project.id || generateId();

  const savedProject: QAProject = {
    ...project,
    id,
    createdAt: project.createdAt || now,
    updatedAt: now,
  };

  store.projects.unshift({
    ownerId: user.id,
    project: savedProject,
  });

  store.members.push({
    id: generateId(),
    projectId: id,
    userId: user.id,
    role: 'admin',
    joinedAt: now,
  });

  saveStore(store);

  return {
    project: savedProject,
    role: 'admin',
    ownerId: user.id,
  };
}

export async function persistLocalProject(project: QAProject): Promise<void> {
  const store = loadStore();
  const user = requireAuthenticatedLocalUser(store);
  const record = store.projects.find((p) => p.project.id === project.id);
  if (!record) {
    throw new Error('Project not found.');
  }
  const role = resolveMemberRole(store, record, user);
  if (!role || role === 'viewer') {
    throw new Error('You do not have permission to edit this project.');
  }

  record.project = {
    ...project,
    updatedAt: new Date().toISOString(),
  };
  saveStore(store);
}

export async function deleteLocalProject(projectId: string): Promise<void> {
  const store = loadStore();
  const user = requireAuthenticatedLocalUser(store);
  const record = store.projects.find((p) => p.project.id === projectId);
  if (!record) return;

  if (
    record.project.isDemo ||
    record.project.id === DEMO_ECOMMERCE_PROJECT_ID ||
    DEMO_PORTFOLIO_IDS.includes(record.project.id)
  ) {
    throw new Error('The demo reference project cannot be deleted.');
  }

  const role = resolveMemberRole(store, record, user);
  if (role !== 'admin') {
    throw new Error('Only project admins can delete a project.');
  }

  store.projects = store.projects.filter((p) => p.project.id !== projectId);
  store.members = store.members.filter((m) => m.projectId !== projectId);
  store.invitations = store.invitations.filter((inv) => inv.projectId !== projectId);
  saveStore(store);
}

export async function resetLocalDemoProject(projectKeyOrId?: string): Promise<QAProject> {
  const store = loadStore();
  const user = requireAuthenticatedLocalUser(store);
  const freshDemo =
    createDemoProjectByKeyOrId(projectKeyOrId) ?? createDemoEcommerceProject();
  const existing = store.projects.find(
    (p) =>
      p.project.id === freshDemo.id ||
      p.project.key.toUpperCase() === freshDemo.key.toUpperCase(),
  );

  if (existing) {
    const role = resolveMemberRole(store, existing, user);
    if (role !== 'admin') {
      throw new Error('Only project admins can reset demo data.');
    }
    existing.project = { ...freshDemo, id: existing.project.id };
    saveStore(store);
    return existing.project;
  }

  store.projects.push({
    ownerId: user.id,
    project: freshDemo,
  });
  store.members.push({
    id: generateId(),
    projectId: freshDemo.id,
    userId: user.id,
    role: 'admin',
    joinedAt: freshDemo.createdAt,
  });
  saveStore(store);
  return freshDemo;
}

export async function fetchLocalTeamAndInvites(): Promise<{
  members: ProjectMemberItem[];
  invitations: ProjectInvitationItem[];
}> {
  const store = loadStore();
  const user = requireAuthenticatedLocalUser(store);

  const accessibleProjects = store.projects.filter(
    (record) => resolveMemberRole(store, record, user) !== null,
  );
  const projectMap = new Map(accessibleProjects.map((r) => [r.project.id, r]));
  const userMap = new Map(store.users.map((u) => [u.id, u]));

  const members: ProjectMemberItem[] = store.members
    .map((m) => {
      const record = projectMap.get(m.projectId);
      if (!record) return null;
      const memberUser = userMap.get(m.userId);
      return {
        id: m.id,
        projectId: m.projectId,
        projectName: record.project.name,
        projectCode: record.project.key,
        userId: m.userId,
        fullName: memberUser?.fullName || memberUser?.email || 'Team Member',
        email: memberUser?.email || '',
        role: m.role,
        isOwner: record.ownerId === m.userId,
        joinedAt: m.joinedAt,
      };
    })
    .filter((item): item is ProjectMemberItem => Boolean(item));

  const invitations: ProjectInvitationItem[] = store.invitations
    .filter((inv) => projectMap.has(inv.projectId))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .map((inv) => {
      const record = projectMap.get(inv.projectId)!;
      return {
        id: inv.id,
        projectId: inv.projectId,
        projectName: record.project.name,
        projectCode: record.project.key,
        email: inv.email,
        role: inv.role,
        token: inv.token,
        status: inv.status,
        createdAt: inv.createdAt,
        expiresAt: inv.expiresAt,
      };
    });

  return { members, invitations };
}

export async function createLocalProjectInvitations(params: {
  email: string;
  role: ProjectRole;
  projectIds: string[];
}): Promise<ProjectInvitationItem[]> {
  const cleanEmail = params.email.trim().toLowerCase();
  if (!isValidEmail(cleanEmail)) {
    throw new Error('Please enter a valid email address.');
  }
  const store = loadStore();
  const user = requireAuthenticatedLocalUser(store);
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

  const created: ProjectInvitationItem[] = [];

  for (const projectId of params.projectIds) {
    const record = store.projects.find((p) => p.project.id === projectId);
    if (!record) continue;
    if (resolveMemberRole(store, record, user) !== 'admin') {
      throw new Error('Only project admins can send invitations.');
    }

    const inv: StoredLocalInvitation = {
      id: generateId(),
      projectId,
      email: cleanEmail,
      role: params.role,
      token: randomHex(18),
      status: 'pending',
      invitedBy: user.id,
      createdAt: now,
      expiresAt,
    };
    store.invitations.unshift(inv);
    created.push({
      id: inv.id,
      projectId: inv.projectId,
      projectName: record.project.name,
      projectCode: record.project.key,
      email: inv.email,
      role: inv.role,
      token: inv.token,
      status: inv.status,
      createdAt: inv.createdAt,
      expiresAt: inv.expiresAt,
    });
  }

  saveStore(store);
  return created;
}

export async function revokeLocalProjectInvitation(inviteId: string): Promise<void> {
  const store = loadStore();
  const user = requireAuthenticatedLocalUser(store);
  const inv = store.invitations.find((i) => i.id === inviteId);
  if (!inv) return;
  const record = store.projects.find((p) => p.project.id === inv.projectId);
  if (record && resolveMemberRole(store, record, user) !== 'admin') {
    throw new Error('Only project admins can revoke invitations.');
  }
  inv.status = 'revoked';
  saveStore(store);
}

export async function resendLocalProjectInvitation(inviteId: string): Promise<void> {
  const store = loadStore();
  const user = requireAuthenticatedLocalUser(store);
  const inv = store.invitations.find((i) => i.id === inviteId);
  if (!inv) return;
  const record = store.projects.find((p) => p.project.id === inv.projectId);
  if (record && resolveMemberRole(store, record, user) !== 'admin') {
    throw new Error('Only project admins can resend invitations.');
  }
  inv.status = 'pending';
  inv.expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  saveStore(store);
}

export async function removeLocalProjectMember(memberId: string): Promise<void> {
  const store = loadStore();
  const user = requireAuthenticatedLocalUser(store);
  const member = store.members.find((m) => m.id === memberId);
  if (!member) return;
  const record = store.projects.find((p) => p.project.id === member.projectId);
  if (record && resolveMemberRole(store, record, user) !== 'admin') {
    throw new Error('Only project admins can remove team members.');
  }
  if (record && record.ownerId === member.userId) {
    throw new Error('The project owner cannot be removed.');
  }
  store.members = store.members.filter((m) => m.id !== memberId);
  saveStore(store);
}

export async function fetchLocalInvitationPreview(token: string): Promise<InvitationPreview> {
  const store = loadStore();
  const inv = store.invitations.find((i) => i.token === token);
  if (!inv) {
    return { valid: false, reason: 'Invitation not found.' };
  }
  const record = store.projects.find((p) => p.project.id === inv.projectId);
  if (!record) {
    return { valid: false, reason: 'The invited project no longer exists.' };
  }
  if (inv.status !== 'pending') {
    return { valid: false, reason: `This invitation has already been ${inv.status}.` };
  }
  if (new Date(inv.expiresAt).getTime() < Date.now()) {
    return { valid: false, reason: 'This invitation link has expired.' };
  }
  return {
    valid: true,
    projectId: inv.projectId,
    projectName: record.project.name,
    projectCode: record.project.key,
    email: inv.email,
    role: inv.role,
    status: inv.status,
    expiresAt: inv.expiresAt,
  };
}

export async function acceptLocalInvitationByToken(
  token: string,
): Promise<{ projectId: string; role: ProjectRole }> {
  const store = loadStore();
  const user = requireAuthenticatedLocalUser(store);
  const inv = store.invitations.find((i) => i.token === token);
  if (!inv) {
    throw new Error('Invitation not found.');
  }
  if (inv.status !== 'pending') {
    throw new Error(`This invitation has already been ${inv.status}.`);
  }
  if (new Date(inv.expiresAt).getTime() < Date.now()) {
    throw new Error('This invitation link has expired.');
  }

  const existing = store.members.find(
    (m) => m.projectId === inv.projectId && m.userId === user.id,
  );
  if (existing) {
    existing.role = inv.role;
  } else {
    store.members.push({
      id: generateId(),
      projectId: inv.projectId,
      userId: user.id,
      role: inv.role,
      joinedAt: new Date().toISOString(),
    });
  }

  inv.status = 'accepted';
  saveStore(store);

  return { projectId: inv.projectId, role: inv.role };
}

export async function getLocalAdminBootstrapStatus(): Promise<AdminBootstrapStatus> {
  loadStore();
  return { requiresAdminSetup: false, envAdminConfigured: false };
}

export async function fetchLocalAdminAccounts(): Promise<AdminAccountItem[]> {
  const store = loadStore();
  const user = requireAuthenticatedLocalUser(store);
  if (!user.isWorkspaceAdmin) {
    throw new Error('Workspace admin access is required.');
  }
  return store.users
    .filter((u) => u.isWorkspaceAdmin)
    .map((u) => ({
      id: u.id,
      fullName: u.fullName,
      username: u.username || u.email.split('@')[0] || 'admin',
      email: u.email,
      isWorkspaceAdmin: true,
      createdAt: u.createdAt,
    }));
}

export async function createLocalAdminAccount(params: {
  fullName: string;
  username: string;
  email: string;
  password: string;
  isWorkspaceAdmin?: boolean;
  projectIds?: string[];
}): Promise<AdminAccountItem> {
  const store = loadStore();
  const actor = requireAuthenticatedLocalUser(store);
  if (!actor.isWorkspaceAdmin) {
    throw new Error('Workspace admin access is required.');
  }

  const cleanName = params.fullName.trim();
  const cleanUsername = params.username.trim().toLowerCase();
  const cleanEmail = (params.email.trim() || `${cleanUsername}@testweave.local`).toLowerCase();

  if (!cleanName) {
    throw new Error('Full name is required.');
  }
  if (!isValidUsername(cleanUsername)) {
    throw new Error(
      'Username must be 3–32 characters using letters, numbers, dots, underscores, or hyphens.',
    );
  }
  if (!isValidEmail(cleanEmail)) {
    throw new Error('Please enter a valid email address.');
  }
  if (params.password.length < 4) {
    throw new Error('Password must be at least 4 characters.');
  }

  if (
    store.users.some(
      (u) =>
        u.email.toLowerCase() === cleanEmail ||
        (u.username && u.username.toLowerCase() === cleanUsername),
    )
  ) {
    throw new Error('An account with this email or username already exists.');
  }

  const now = new Date().toISOString();
  const created: StoredLocalUser = {
    id: generateId(),
    fullName: cleanName,
    username: cleanUsername,
    email: cleanEmail,
    isWorkspaceAdmin: params.isWorkspaceAdmin ?? true,
    passwordHash: await hashPassword(params.password),
    createdAt: now,
  };

  store.users.push(created);

  if (Array.isArray(params.projectIds)) {
    for (const projectId of params.projectIds) {
      if (store.projects.some((p) => p.project.id === projectId)) {
        store.members.push({
          id: generateId(),
          projectId,
          userId: created.id,
          role: 'admin',
          joinedAt: now,
        });
      }
    }
  }

  saveStore(store);

  return {
    id: created.id,
    fullName: created.fullName,
    username: created.username || cleanUsername,
    email: created.email,
    isWorkspaceAdmin: Boolean(created.isWorkspaceAdmin),
    createdAt: created.createdAt,
  };
}

export async function deleteLocalAdminAccount(accountId: string): Promise<void> {
  const store = loadStore();
  const actor = requireAuthenticatedLocalUser(store);
  if (!actor.isWorkspaceAdmin) {
    throw new Error('Workspace admin access is required.');
  }
  if (actor.id === accountId) {
    throw new Error('You cannot delete the currently signed-in admin account.');
  }
  const target = store.users.find((u) => u.id === accountId);
  if (!target) return;

  store.users = store.users.filter((u) => u.id !== accountId);
  store.members = store.members.filter((m) => m.userId !== accountId);
  saveStore(store);
}

import crypto from 'crypto';
import type { Express, NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const STORE_PATH = path.resolve(__dirname, '..', '.testweave-preview-store.json');

const SESSION_COOKIE_NAME = 'tw_preview_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_SECRET =
  process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

type ProjectRole = 'admin' | 'member' | 'viewer';

interface StoredUser {
  id: string;
  fullName: string;
  email: string;
  username?: string;
  isWorkspaceAdmin?: boolean;
  passwordHash: string;
  createdAt: string;
}

interface StoredProject {
  id: string;
  name: string;
  code: string;
  description: string;
  releaseVersion: string;
  environmentUrls: Record<string, unknown>;
  workspacePayload: Record<string, unknown>;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
}

interface StoredMember {
  id: string;
  projectId: string;
  userId: string;
  role: ProjectRole;
  joinedAt: string;
}

interface StoredInvitation {
  id: string;
  projectId: string;
  email: string;
  role: ProjectRole;
  token: string;
  invitedBy: string;
  status: 'pending' | 'accepted' | 'revoked';
  createdAt: string;
  expiresAt: string;
}

interface StoredResetToken {
  token: string;
  userId: string;
  expiresAt: number;
}

interface StoreShape {
  users: StoredUser[];
  projects: StoredProject[];
  members: StoredMember[];
  invitations: StoredInvitation[];
  resetTokens: StoredResetToken[];
}

function loadStore(): StoreShape {
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoreShape>;
      return {
        users: Array.isArray(parsed.users) ? parsed.users : [],
        projects: Array.isArray(parsed.projects) ? parsed.projects : [],
        members: Array.isArray(parsed.members) ? parsed.members : [],
        invitations: Array.isArray(parsed.invitations) ? parsed.invitations : [],
        resetTokens: Array.isArray(parsed.resetTokens) ? parsed.resetTokens : [],
      };
    }
  } catch {
    // Ignore corrupt store file and recreate cleanly
  }
  return {
    users: [],
    projects: [],
    members: [],
    invitations: [],
    resetTokens: [],
  };
}

function saveStore(store: StoreShape): void {
  fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2), 'utf8');
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derived = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuf, derived);
}

function signSessionToken(userId: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      uid: userId,
      exp: Date.now() + SESSION_TTL_MS,
    }),
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      uid?: string;
      exp?: number;
    };
    if (!parsed.uid || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
      return null;
    }
    return parsed.uid;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) {
      result[key] = decodeURIComponent(val);
    }
  }
  return result;
}

function setSessionCookie(res: Response, token: string): void {
  const maxAge = Math.floor(SESSION_TTL_MS / 1000);
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=None; Partitioned`,
  );
}

function clearSessionCookie(res: Response): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`,
  );
}

interface AuthedRequest extends Request {
  currentUser?: StoredUser;
}

function verifyMutationHeader(req: Request, res: Response, next: NextFunction): void {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const xrw = req.headers['x-requested-with'];
    if (xrw !== 'TestWeave') {
      res.status(403).json({ error: 'Invalid request origin header.' });
      return;
    }
  }
  next();
}

function authenticateRequest(req: AuthedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  let token = '';
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice('Bearer '.length).trim();
  }
  if (!token) {
    const cookies = parseCookies(req.headers.cookie);
    token = cookies[SESSION_COOKIE_NAME] ?? '';
  }

  const userId = token ? verifySessionToken(token) : null;
  if (!userId) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }

  const store = loadStore();
  const user = store.users.find((u) => u.id === userId);
  if (!user) {
    res.status(401).json({ error: 'Session expired or user not found.' });
    return;
  }

  req.currentUser = user;
  next();
}

function getMembershipRole(
  store: StoreShape,
  projectId: string,
  userId: string,
): ProjectRole | null {
  const project = store.projects.find((p) => p.id === projectId);
  if (!project) return null;
  if (project.ownerId === userId) return 'admin';
  const member = store.members.find(
    (m) => m.projectId === projectId && m.userId === userId,
  );
  return member ? member.role : null;
}

function toPublicProfile(user: StoredUser) {
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    username: user.username,
    isWorkspaceAdmin: Boolean(user.isWorkspaceAdmin),
    createdAt: user.createdAt,
  };
}

function timingSafeEqualsText(a: string, b: string): boolean {
  const da = crypto.createHash('sha256').update(a).digest();
  const db = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(da, db);
}

function isValidUsername(username: string): boolean {
  return /^[a-z0-9][a-z0-9._-]{2,31}$/.test(username);
}

export function registerLocalWorkspaceRoutes(app: Express): void {
  // --------------------------------------------------------------------------
  // Auth Endpoints (Local Preview Fallback when Supabase env vars are unset)
  // --------------------------------------------------------------------------
  app.get('/api/workspace-auth/admin-status', (_req: Request, res: Response) => {
    const envAdminConfigured = Boolean(process.env.ADMIN_PASSWORD?.trim());
    const store = loadStore();
    const hasClaimedAdmin = store.users.some((u) => u.isWorkspaceAdmin);
    res.json({
      requiresAdminSetup: !envAdminConfigured && !hasClaimedAdmin,
      envAdminConfigured,
    });
  });

  app.post(
    '/api/workspace-auth/claim-admin',
    verifyMutationHeader,
    (req: Request, res: Response) => {
      if (process.env.ADMIN_PASSWORD?.trim()) {
        res.status(409).json({
          error: 'Workspace admin credentials are already configured via environment settings.',
        });
        return;
      }

      const store = loadStore();
      if (store.users.some((u) => u.isWorkspaceAdmin)) {
        res.status(409).json({
          error: 'Workspace admin account has already been claimed. Sign in with your admin credentials.',
        });
        return;
      }

      const {
        username = 'admin',
        fullName = 'Workspace Admin',
        email = '',
        password = '',
      } = req.body ?? {};

      const cleanUsername = String(username).trim().toLowerCase();
      const cleanName = String(fullName).trim() || 'Workspace Admin';
      const fallbackEmail = `${cleanUsername}@testweave.local`;
      const cleanEmail = (String(email).trim() || fallbackEmail).toLowerCase();
      const cleanPassword = String(password);

      if (!isValidUsername(cleanUsername)) {
        res.status(400).json({
          error: 'Username must be 3–32 characters using letters, numbers, dots, underscores, or hyphens.',
        });
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        res.status(400).json({ error: 'Please enter a valid admin email address.' });
        return;
      }
      if (cleanPassword.length < 4) {
        res.status(400).json({ error: 'Admin password must be at least 4 characters.' });
        return;
      }
      if (
        store.users.some(
          (u) => u.email === cleanEmail || u.username?.toLowerCase() === cleanUsername,
        )
      ) {
        res.status(409).json({ error: 'Username or email is already registered.' });
        return;
      }

      const adminUser: StoredUser = {
        id: crypto.randomUUID(),
        fullName: cleanName,
        email: cleanEmail,
        username: cleanUsername,
        isWorkspaceAdmin: true,
        passwordHash: hashPassword(cleanPassword),
        createdAt: new Date().toISOString(),
      };
      store.users.push(adminUser);
      saveStore(store);

      const token = signSessionToken(adminUser.id);
      setSessionCookie(res, token);
      res.json({ user: toPublicProfile(adminUser), token });
    },
  );

  app.post('/api/workspace-auth/signup', verifyMutationHeader, (req: Request, res: Response) => {
    const { fullName = '', email = '', password = '', username = '' } = req.body ?? {};
    const cleanEmail = String(email).trim().toLowerCase();
    const cleanName = String(fullName).trim();
    const cleanPassword = String(password);
    const cleanUsername = String(username).trim().toLowerCase();

    if (!cleanName) {
      res.status(400).json({ error: 'Full name is required.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    if (cleanUsername && !isValidUsername(cleanUsername)) {
      res.status(400).json({
        error: 'Username must be 3–32 characters using letters, numbers, dots, underscores, or hyphens.',
      });
      return;
    }
    if (cleanPassword.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      return;
    }

    const store = loadStore();
    if (
      store.users.some(
        (u) =>
          u.email === cleanEmail ||
          (cleanUsername && u.username?.toLowerCase() === cleanUsername),
      )
    ) {
      res.status(409).json({
        error: 'An account with this email or username already exists. Please log in instead.',
      });
      return;
    }

    const user: StoredUser = {
      id: crypto.randomUUID(),
      fullName: cleanName,
      email: cleanEmail,
      ...(cleanUsername ? { username: cleanUsername } : {}),
      passwordHash: hashPassword(cleanPassword),
      createdAt: new Date().toISOString(),
    };
    store.users.push(user);
    saveStore(store);

    const token = signSessionToken(user.id);
    setSessionCookie(res, token);
    res.json({ user: toPublicProfile(user), token });
  });

  app.post('/api/workspace-auth/login', verifyMutationHeader, (req: Request, res: Response) => {
    const { identifier = '', email = '', password = '' } = req.body ?? {};
    const cleanIdentifier = String(identifier || email).trim().toLowerCase();
    const cleanPassword = String(password);

    if (!cleanIdentifier || !cleanPassword) {
      res.status(400).json({ error: 'Enter your username/email and password.' });
      return;
    }

    const store = loadStore();
    const envAdminPassword = process.env.ADMIN_PASSWORD?.trim() ?? '';
    const envAdminUsername = (process.env.ADMIN_USERNAME?.trim() || 'admin').toLowerCase();
    const envAdminEmail = `${envAdminUsername}@testweave.local`;

    if (
      envAdminPassword &&
      (cleanIdentifier === envAdminUsername || cleanIdentifier === envAdminEmail)
    ) {
      if (!timingSafeEqualsText(cleanPassword, envAdminPassword)) {
        res.status(401).json({ error: 'Invalid username/email or password.' });
        return;
      }

      let adminUser = store.users.find(
        (u) => u.username?.toLowerCase() === envAdminUsername || u.email === envAdminEmail,
      );
      if (!adminUser) {
        adminUser = {
          id: crypto.randomUUID(),
          fullName: 'Workspace Admin',
          email: envAdminEmail,
          username: envAdminUsername,
          isWorkspaceAdmin: true,
          passwordHash: hashPassword(envAdminPassword),
          createdAt: new Date().toISOString(),
        };
        store.users.push(adminUser);
        saveStore(store);
      } else if (!adminUser.isWorkspaceAdmin) {
        adminUser.isWorkspaceAdmin = true;
        saveStore(store);
      }

      const token = signSessionToken(adminUser.id);
      setSessionCookie(res, token);
      res.json({ user: toPublicProfile(adminUser), token });
      return;
    }

    const user = store.users.find(
      (u) => u.email === cleanIdentifier || u.username?.toLowerCase() === cleanIdentifier,
    );
    if (!user || !verifyPassword(cleanPassword, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid username/email or password.' });
      return;
    }

    const token = signSessionToken(user.id);
    setSessionCookie(res, token);
    res.json({ user: toPublicProfile(user), token });
  });

  app.post('/api/workspace-auth/logout', verifyMutationHeader, (_req: Request, res: Response) => {
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  app.get('/api/workspace-auth/session', authenticateRequest, (req: AuthedRequest, res: Response) => {
    const token = signSessionToken(req.currentUser!.id);
    res.json({ user: toPublicProfile(req.currentUser!), token });
  });

  app.get(
    '/api/workspace-auth/admin-accounts',
    authenticateRequest,
    (req: AuthedRequest, res: Response) => {
      if (!req.currentUser?.isWorkspaceAdmin) {
        res.status(403).json({ error: 'Only workspace admins can manage admin accounts.' });
        return;
      }
      const store = loadStore();
      const accounts = store.users
        .filter((u) => u.isWorkspaceAdmin || Boolean(u.username))
        .map((u) => ({
          id: u.id,
          fullName: u.fullName,
          username: u.username || u.email.split('@')[0],
          email: u.email,
          isWorkspaceAdmin: Boolean(u.isWorkspaceAdmin),
          createdAt: u.createdAt,
        }));
      res.json({ accounts });
    },
  );

  app.post(
    '/api/workspace-auth/admin-accounts',
    verifyMutationHeader,
    authenticateRequest,
    (req: AuthedRequest, res: Response) => {
      if (!req.currentUser?.isWorkspaceAdmin) {
        res.status(403).json({ error: 'Only workspace admins can create admin accounts.' });
        return;
      }

      const {
        fullName = '',
        username = '',
        email = '',
        password = '',
        isWorkspaceAdmin = true,
        projectIds = [],
      } = req.body ?? {};

      const cleanName = String(fullName).trim();
      const cleanUsername = String(username).trim().toLowerCase();
      const fallbackEmail = cleanUsername ? `${cleanUsername}@testweave.local` : '';
      const cleanEmail = (String(email).trim() || fallbackEmail).toLowerCase();
      const cleanPassword = String(password);

      if (!cleanName) {
        res.status(400).json({ error: 'Full name is required.' });
        return;
      }
      if (!isValidUsername(cleanUsername)) {
        res.status(400).json({
          error: 'Username must be 3–32 characters using letters, numbers, dots, underscores, or hyphens.',
        });
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        res.status(400).json({ error: 'Please enter a valid email address.' });
        return;
      }
      if (cleanPassword.length < 4) {
        res.status(400).json({ error: 'Password must be at least 4 characters.' });
        return;
      }

      const store = loadStore();
      if (
        store.users.some(
          (u) => u.email === cleanEmail || u.username?.toLowerCase() === cleanUsername,
        )
      ) {
        res.status(409).json({ error: 'An account with this username or email already exists.' });
        return;
      }

      const now = new Date().toISOString();
      const newUser: StoredUser = {
        id: crypto.randomUUID(),
        fullName: cleanName,
        email: cleanEmail,
        username: cleanUsername,
        isWorkspaceAdmin: Boolean(isWorkspaceAdmin),
        passwordHash: hashPassword(cleanPassword),
        createdAt: now,
      };
      store.users.push(newUser);

      // Grant admin membership on any selected projects administered by the current user
      const requestedIds = Array.isArray(projectIds) ? projectIds.map(String).filter(Boolean) : [];
      for (const pid of requestedIds) {
        if (getMembershipRole(store, pid, req.currentUser.id) === 'admin') {
          store.members.push({
            id: crypto.randomUUID(),
            projectId: pid,
            userId: newUser.id,
            role: 'admin',
            joinedAt: now,
          });
        }
      }

      saveStore(store);
      res.json({
        account: {
          id: newUser.id,
          fullName: newUser.fullName,
          username: newUser.username ?? cleanUsername,
          email: newUser.email,
          isWorkspaceAdmin: Boolean(newUser.isWorkspaceAdmin),
          createdAt: newUser.createdAt,
        },
      });
    },
  );

  app.delete(
    '/api/workspace-auth/admin-accounts/:accountId',
    verifyMutationHeader,
    authenticateRequest,
    (req: AuthedRequest, res: Response) => {
      if (!req.currentUser?.isWorkspaceAdmin) {
        res.status(403).json({ error: 'Only workspace admins can remove accounts.' });
        return;
      }
      const targetId = String(req.params.accountId);
      if (targetId === req.currentUser.id) {
        res.status(400).json({ error: 'You cannot delete your own active session account.' });
        return;
      }
      const store = loadStore();
      const target = store.users.find((u) => u.id === targetId);
      if (!target) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      const remainingAdmins = store.users.filter((u) => u.isWorkspaceAdmin && u.id !== targetId);
      if (target.isWorkspaceAdmin && remainingAdmins.length === 0) {
        res.status(400).json({ error: 'At least one workspace admin account must remain.' });
        return;
      }

      store.users = store.users.filter((u) => u.id !== targetId);
      store.members = store.members.filter((m) => m.userId !== targetId);
      saveStore(store);
      res.json({ ok: true });
    },
  );

  app.post(
    '/api/workspace-auth/forgot-password',
    verifyMutationHeader,
    (req: Request, res: Response) => {
      const cleanEmail = String(req.body?.email ?? '').trim().toLowerCase();
      const store = loadStore();
      const user = store.users.find((u) => u.email === cleanEmail);
      if (!user) {
        // Return generic success to avoid email enumeration
        res.json({ ok: true });
        return;
      }
      const resetToken = crypto.randomUUID();
      store.resetTokens = store.resetTokens.filter(
        (t) => t.userId !== user.id && t.expiresAt > Date.now(),
      );
      store.resetTokens.push({
        token: resetToken,
        userId: user.id,
        expiresAt: Date.now() + 30 * 60 * 1000,
      });
      saveStore(store);
      res.json({ ok: true, previewResetPath: `/reset-password?token=${resetToken}` });
    },
  );

  app.post(
    '/api/workspace-auth/reset-password',
    verifyMutationHeader,
    (req: Request, res: Response) => {
      const { token = '', newPassword = '' } = req.body ?? {};
      const cleanPassword = String(newPassword);
      if (cleanPassword.length < 8) {
        res.status(400).json({ error: 'Password must be at least 8 characters long.' });
        return;
      }

      const authHeader = req.headers.authorization;
      const cookieToken = parseCookies(req.headers.cookie)[SESSION_COOKIE_NAME] ?? '';
      const sessionToken =
        authHeader && authHeader.startsWith('Bearer ')
          ? authHeader.slice('Bearer '.length).trim()
          : cookieToken;
      const sessionUserId = sessionToken ? verifySessionToken(sessionToken) : null;

      const store = loadStore();
      let targetUser: StoredUser | undefined;

      if (token) {
        const record = store.resetTokens.find(
          (t) => t.token === String(token) && t.expiresAt > Date.now(),
        );
        if (!record) {
          res.status(400).json({ error: 'Password reset link is invalid or has expired.' });
          return;
        }
        targetUser = store.users.find((u) => u.id === record.userId);
        store.resetTokens = store.resetTokens.filter((t) => t.token !== String(token));
      } else if (sessionUserId) {
        targetUser = store.users.find((u) => u.id === sessionUserId);
      }

      if (!targetUser) {
        res.status(401).json({ error: 'Authentication or valid reset token required.' });
        return;
      }

      targetUser.passwordHash = hashPassword(cleanPassword);
      saveStore(store);
      res.json({ ok: true });
    },
  );

  app.patch(
    '/api/workspace-auth/profile',
    verifyMutationHeader,
    authenticateRequest,
    (req: AuthedRequest, res: Response) => {
      const cleanName = String(req.body?.fullName ?? '').trim();
      if (!cleanName) {
        res.status(400).json({ error: 'Full name cannot be empty.' });
        return;
      }
      const store = loadStore();
      const user = store.users.find((u) => u.id === req.currentUser!.id);
      if (!user) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      user.fullName = cleanName;
      saveStore(store);
      res.json({ user: toPublicProfile(user) });
    },
  );

  // --------------------------------------------------------------------------
  // Project CRUD with strict user isolation & role checks
  // --------------------------------------------------------------------------
  app.get(
    '/api/workspace-db/projects',
    authenticateRequest,
    (req: AuthedRequest, res: Response) => {
      const uid = req.currentUser!.id;
      const store = loadStore();
      const result = store.projects
        .map((proj) => {
          const role = getMembershipRole(store, proj.id, uid);
          if (!role) return null;
          return {
            role,
            ownerId: proj.ownerId,
            project: {
              ...proj.workspacePayload,
              id: proj.id,
              name: proj.name,
              key: proj.code,
              description: proj.description,
              releaseVersion: proj.releaseVersion,
              environmentUrls: proj.environmentUrls,
              createdAt: proj.createdAt,
              updatedAt: proj.updatedAt,
            },
          };
        })
        .filter((item): item is NonNullable<typeof item> => Boolean(item));

      res.json({ projects: result });
    },
  );

  app.get(
    '/api/workspace-db/projects/:projectId',
    authenticateRequest,
    (req: AuthedRequest, res: Response) => {
      const uid = req.currentUser!.id;
      const projectId = String(req.params.projectId);
      const store = loadStore();
      const role = getMembershipRole(store, projectId, uid);
      if (!role) {
        res.status(403).json({ error: 'Access denied' });
        return;
      }
      const proj = store.projects.find((p) => p.id === projectId);
      if (!proj) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      res.json({
        role,
        ownerId: proj.ownerId,
        project: {
          ...proj.workspacePayload,
          id: proj.id,
          name: proj.name,
          key: proj.code,
          description: proj.description,
          releaseVersion: proj.releaseVersion,
          environmentUrls: proj.environmentUrls,
          createdAt: proj.createdAt,
          updatedAt: proj.updatedAt,
        },
      });
    },
  );

  app.post(
    '/api/workspace-db/projects',
    verifyMutationHeader,
    authenticateRequest,
    (req: AuthedRequest, res: Response) => {
      const uid = req.currentUser!.id;
      const incoming = (req.body?.project ?? {}) as Record<string, unknown>;
      const name = String(incoming.name ?? '').trim();
      const code = String(incoming.key ?? 'QA').trim().toUpperCase().slice(0, 8) || 'QA';
      if (!name) {
        res.status(400).json({ error: 'Project name is required.' });
        return;
      }

      const now = new Date().toISOString();
      const projectId = crypto.randomUUID();
      const storedProject: StoredProject = {
        id: projectId,
        name,
        code,
        description: String(incoming.description ?? ''),
        releaseVersion: String(incoming.releaseVersion ?? 'v1.0.0'),
        environmentUrls: (incoming.environmentUrls as Record<string, unknown>) ?? {},
        workspacePayload: {
          ...incoming,
          id: projectId,
          name,
          key: code,
          createdAt: now,
          updatedAt: now,
        },
        ownerId: uid,
        createdAt: now,
        updatedAt: now,
      };

      const store = loadStore();
      store.projects.unshift(storedProject);
      store.members.push({
        id: crypto.randomUUID(),
        projectId,
        userId: uid,
        role: 'admin',
        joinedAt: now,
      });
      saveStore(store);

      res.json({
        role: 'admin',
        ownerId: uid,
        project: {
          ...storedProject.workspacePayload,
          id: projectId,
          name,
          key: code,
          description: storedProject.description,
          releaseVersion: storedProject.releaseVersion,
          environmentUrls: storedProject.environmentUrls,
          createdAt: now,
          updatedAt: now,
        },
      });
    },
  );

  app.put(
    '/api/workspace-db/projects/:projectId',
    verifyMutationHeader,
    authenticateRequest,
    (req: AuthedRequest, res: Response) => {
      const uid = req.currentUser!.id;
      const projectId = String(req.params.projectId);
      const store = loadStore();
      const role = getMembershipRole(store, projectId, uid);
      if (!role) {
        res.status(403).json({ error: 'Access denied' });
        return;
      }
      if (role === 'viewer') {
        res.status(403).json({ error: 'Viewers have read-only access and cannot edit QA data.' });
        return;
      }
      const proj = store.projects.find((p) => p.id === projectId);
      if (!proj) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }

      const incoming = (req.body?.project ?? {}) as Record<string, unknown>;
      const now = new Date().toISOString();

      // Only admins can update core project metadata (name, code, description, releaseVersion, environmentUrls)
      if (role === 'admin') {
        if (typeof incoming.name === 'string' && incoming.name.trim()) {
          proj.name = incoming.name.trim();
        }
        if (typeof incoming.key === 'string' && incoming.key.trim()) {
          proj.code = incoming.key.trim().toUpperCase().slice(0, 8);
        }
        if (typeof incoming.description === 'string') {
          proj.description = incoming.description;
        }
        if (typeof incoming.releaseVersion === 'string' && incoming.releaseVersion.trim()) {
          proj.releaseVersion = incoming.releaseVersion.trim();
        }
        if (incoming.environmentUrls && typeof incoming.environmentUrls === 'object') {
          proj.environmentUrls = incoming.environmentUrls as Record<string, unknown>;
        }
      }

      proj.workspacePayload = {
        ...incoming,
        id: proj.id,
        name: proj.name,
        key: proj.code,
        description: proj.description,
        releaseVersion: proj.releaseVersion,
        environmentUrls: proj.environmentUrls,
        createdAt: proj.createdAt,
        updatedAt: now,
      };
      proj.updatedAt = now;
      saveStore(store);

      res.json({ ok: true, updatedAt: now });
    },
  );

  app.delete(
    '/api/workspace-db/projects/:projectId',
    verifyMutationHeader,
    authenticateRequest,
    (req: AuthedRequest, res: Response) => {
      const uid = req.currentUser!.id;
      const projectId = String(req.params.projectId);
      const store = loadStore();
      const role = getMembershipRole(store, projectId, uid);
      if (role !== 'admin') {
        res.status(403).json({ error: 'Only project admins can delete a project.' });
        return;
      }
      store.projects = store.projects.filter((p) => p.id !== projectId);
      store.members = store.members.filter((m) => m.projectId !== projectId);
      store.invitations = store.invitations.filter((i) => i.projectId !== projectId);
      saveStore(store);
      res.json({ ok: true });
    },
  );

  // --------------------------------------------------------------------------
  // Team & Invitations Endpoints
  // --------------------------------------------------------------------------
  app.get('/api/workspace-db/team', authenticateRequest, (req: AuthedRequest, res: Response) => {
    const uid = req.currentUser!.id;
    const store = loadStore();
    const accessibleProjects = store.projects.filter((p) => getMembershipRole(store, p.id, uid));
    const accessibleProjectIds = new Set(accessibleProjects.map((p) => p.id));

    const members = store.members
      .filter((m) => accessibleProjectIds.has(m.projectId))
      .map((m) => {
        const proj = store.projects.find((p) => p.id === m.projectId);
        const user = store.users.find((u) => u.id === m.userId);
        if (!proj || !user) return null;
        return {
          id: m.id,
          projectId: m.projectId,
          projectName: proj.name,
          projectCode: proj.code,
          userId: m.userId,
          fullName: user.fullName,
          email: user.email,
          role: m.role,
          isOwner: proj.ownerId === m.userId,
          joinedAt: m.joinedAt,
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));

    const adminProjectIds = new Set(
      accessibleProjects
        .filter((p) => getMembershipRole(store, p.id, uid) === 'admin')
        .map((p) => p.id),
    );

    const invitations = store.invitations
      .filter((inv) => adminProjectIds.has(inv.projectId))
      .map((inv) => {
        const proj = store.projects.find((p) => p.id === inv.projectId);
        if (!proj) return null;
        return {
          id: inv.id,
          projectId: inv.projectId,
          projectName: proj.name,
          projectCode: proj.code,
          email: inv.email,
          role: inv.role,
          token: inv.token,
          status: inv.status,
          createdAt: inv.createdAt,
          expiresAt: inv.expiresAt,
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));

    res.json({ members, invitations });
  });

  app.post(
    '/api/workspace-db/invitations',
    verifyMutationHeader,
    authenticateRequest,
    (req: AuthedRequest, res: Response) => {
      const uid = req.currentUser!.id;
      const { email = '', role = 'member', projectIds = [] } = req.body ?? {};
      const cleanEmail = String(email).trim().toLowerCase();
      const cleanRole: ProjectRole =
        role === 'admin' || role === 'viewer' ? role : 'member';
      const ids = Array.isArray(projectIds) ? projectIds.map(String).filter(Boolean) : [];

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        res.status(400).json({ error: 'Please enter a valid invitee email address.' });
        return;
      }
      if (ids.length === 0) {
        res.status(400).json({ error: 'Select at least one project to share.' });
        return;
      }

      const store = loadStore();
      const created: Array<Record<string, unknown>> = [];
      const now = new Date();
      const expires = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

      for (const projectId of ids) {
        if (getMembershipRole(store, projectId, uid) !== 'admin') {
          res.status(403).json({ error: 'Only project admins can invite team members.' });
          return;
        }
        const proj = store.projects.find((p) => p.id === projectId);
        if (!proj) continue;

        const inv: StoredInvitation = {
          id: crypto.randomUUID(),
          projectId,
          email: cleanEmail,
          role: cleanRole,
          token: crypto.randomUUID(),
          invitedBy: uid,
          status: 'pending',
          createdAt: now.toISOString(),
          expiresAt: expires.toISOString(),
        };
        store.invitations.unshift(inv);
        created.push({
          ...inv,
          projectName: proj.name,
          projectCode: proj.code,
        });
      }

      saveStore(store);
      res.json({ invitations: created });
    },
  );

  app.post(
    '/api/workspace-db/invitations/:inviteId/revoke',
    verifyMutationHeader,
    authenticateRequest,
    (req: AuthedRequest, res: Response) => {
      const uid = req.currentUser!.id;
      const store = loadStore();
      const inv = store.invitations.find((i) => i.id === String(req.params.inviteId));
      if (!inv) {
        res.status(404).json({ error: 'Invitation not found.' });
        return;
      }
      if (getMembershipRole(store, inv.projectId, uid) !== 'admin') {
        res.status(403).json({ error: 'Only project admins can revoke invitations.' });
        return;
      }
      inv.status = 'revoked';
      saveStore(store);
      res.json({ ok: true });
    },
  );

  app.post(
    '/api/workspace-db/invitations/:inviteId/resend',
    verifyMutationHeader,
    authenticateRequest,
    (req: AuthedRequest, res: Response) => {
      const uid = req.currentUser!.id;
      const store = loadStore();
      const inv = store.invitations.find((i) => i.id === String(req.params.inviteId));
      if (!inv) {
        res.status(404).json({ error: 'Invitation not found.' });
        return;
      }
      if (getMembershipRole(store, inv.projectId, uid) !== 'admin') {
        res.status(403).json({ error: 'Only project admins can resend invitations.' });
        return;
      }
      inv.expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      inv.status = 'pending';
      saveStore(store);
      res.json({ ok: true, expiresAt: inv.expiresAt });
    },
  );

  app.delete(
    '/api/workspace-db/members/:memberId',
    verifyMutationHeader,
    authenticateRequest,
    (req: AuthedRequest, res: Response) => {
      const uid = req.currentUser!.id;
      const store = loadStore();
      const member = store.members.find((m) => m.id === String(req.params.memberId));
      if (!member) {
        res.status(404).json({ error: 'Member not found.' });
        return;
      }
      if (getMembershipRole(store, member.projectId, uid) !== 'admin') {
        res.status(403).json({ error: 'Only project admins can remove members.' });
        return;
      }
      const proj = store.projects.find((p) => p.id === member.projectId);
      if (proj && proj.ownerId === member.userId) {
        res.status(403).json({ error: 'The project owner cannot be removed.' });
        return;
      }
      store.members = store.members.filter((m) => m.id !== member.id);
      saveStore(store);
      res.json({ ok: true });
    },
  );

  app.get('/api/workspace-db/invitations/preview/:token', (req: Request, res: Response) => {
    const token = String(req.params.token);
    const store = loadStore();
    const inv = store.invitations.find((i) => i.token === token);
    if (!inv) {
      res.json({ valid: false, reason: 'Invitation link not found.' });
      return;
    }
    if (inv.status !== 'pending') {
      res.json({
        valid: false,
        status: inv.status,
        reason:
          inv.status === 'accepted'
            ? 'This invitation has already been accepted.'
            : 'This invitation was revoked.',
      });
      return;
    }
    if (new Date(inv.expiresAt).getTime() < Date.now()) {
      res.json({ valid: false, reason: 'This invitation has expired.' });
      return;
    }
    const proj = store.projects.find((p) => p.id === inv.projectId);
    res.json({
      valid: true,
      projectId: inv.projectId,
      projectName: proj?.name ?? 'Shared Project',
      projectCode: proj?.code ?? 'QA',
      email: inv.email,
      role: inv.role,
      status: inv.status,
      expiresAt: inv.expiresAt,
    });
  });

  app.post(
    '/api/workspace-db/invitations/accept/:token',
    verifyMutationHeader,
    authenticateRequest,
    (req: AuthedRequest, res: Response) => {
      const uid = req.currentUser!.id;
      const userEmail = req.currentUser!.email.toLowerCase();
      const token = String(req.params.token);
      const store = loadStore();
      const inv = store.invitations.find((i) => i.token === token);
      if (!inv) {
        res.status(404).json({ error: 'Invitation not found.' });
        return;
      }
      if (inv.status !== 'pending') {
        res.status(400).json({ error: `Invitation is no longer pending (${inv.status}).` });
        return;
      }
      if (new Date(inv.expiresAt).getTime() < Date.now()) {
        res.status(400).json({ error: 'Invitation has expired.' });
        return;
      }
      if (inv.email.toLowerCase() !== userEmail) {
        res.status(403).json({
          error: `This invitation was sent to ${inv.email}, but you are signed in as ${userEmail}.`,
        });
        return;
      }

      const existing = store.members.find(
        (m) => m.projectId === inv.projectId && m.userId === uid,
      );
      if (existing) {
        existing.role = inv.role;
      } else {
        store.members.push({
          id: crypto.randomUUID(),
          projectId: inv.projectId,
          userId: uid,
          role: inv.role,
          joinedAt: new Date().toISOString(),
        });
      }
      inv.status = 'accepted';
      saveStore(store);

      res.json({ projectId: inv.projectId, role: inv.role });
    },
  );
}

/** Test logins of a project, one per role. They stay in a file on this computer: never in the project, Supabase, Git or an AI prompt. */
import type { Express, Request, Response } from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { onlyFromThisComputer } from './requestAccess.ts';

/** `key` is '' for the first login and for example 'ADMIN' for others. Tests refer to it, so it never changes. */
export interface TestLogin { key: string; role: string; username: string; password: string }
type Store = Record<string, TestLogin[]>;

export class LoginProblem extends Error {}

const folder = () => process.env.TESTWEAVE_DATA_DIR?.trim() || path.join(os.homedir(), '.testweave');
const file = () => path.join(folder(), 'test-logins.json');

function read(): Store {
  if (!fs.existsSync(file())) return Object.create(null) as Store;
  try {
    return Object.assign(Object.create(null) as Store, JSON.parse(fs.readFileSync(file(), 'utf8')));
  } catch {
    // Never write over a file that could not be read: it may still hold logins
    throw new LoginProblem(`The saved test logins could not be read. Check or remove ${file()}.`);
  }
}

function write(store: Store) {
  fs.mkdirSync(folder(), { recursive: true, mode: 0o700 });
  const next = `${file()}.new`;
  fs.writeFileSync(next, `${JSON.stringify(store, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(next, 0o600);
  fs.renameSync(next, file());
}

export const savedLogins = (projectId: string): TestLogin[] => (projectId ? read()[projectId] ?? [] : []);

export const settingName = (key: string, kind: 'USERNAME' | 'PASSWORD') => (key ? `${key}_${kind}` : kind);

/** The logins by the names tests use: USERNAME, PASSWORD, ADMIN_USERNAME, ADMIN_PASSWORD. */
export function loginSettings(projectId: string): Record<string, string> {
  return Object.fromEntries(savedLogins(projectId).flatMap((l) => [
    [settingName(l.key, 'USERNAME'), l.username],
    [settingName(l.key, 'PASSWORD'), l.password],
  ]).filter(([, value]) => value));
}

/** A key that is still free: '' first, then the role's name. */
export function freeKey(taken: string[], role: string): string {
  if (!taken.includes('')) return '';
  const base = (/^[A-Z]/.exec(role.toUpperCase()) ? role : `ROLE_${role}`).toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 20) || 'ROLE';
  for (let n = 1; ; n += 1) {
    const key = n === 1 ? base : `${base}_${n}`;
    if (!taken.includes(key)) return key;
  }
}

const roleOf = (key: string) => (key ? key.charAt(0) + key.slice(1).toLowerCase().replace(/_/g, ' ') : 'Main');

/** Adds a login, or changes the one with this key. What is left out stays as it was. */
export function saveLogin(projectId: string, o: { key?: string; role?: string; username?: string; password?: string }): TestLogin {
  if (!projectId) throw new LoginProblem('Choose a project first.');
  const store = read();
  const list = store[projectId] ?? [];
  const old = o.key === undefined ? undefined : list.find((l) => l.key === o.key);
  const key = o.key ?? freeKey(list.map((l) => l.key), o.role ?? '');
  const login: TestLogin = {
    key,
    role: o.role?.trim().slice(0, 40) || old?.role || roleOf(key),
    username: o.username ?? old?.username ?? '',
    password: o.password || old?.password || '',
  };
  if (!/^([A-Z][A-Z0-9_]{0,24})?$/.test(key)) throw new LoginProblem('This login name is not allowed.');
  if (!login.password) throw new LoginProblem('Enter the password of this login.');
  if (/[\r\n\0]/.test(login.username + login.password) || login.username.length > 500 || login.password.length > 500) throw new LoginProblem('The username or password has characters that can’t be used.');
  if (list.some((l) => l.key !== key && l.role.toLowerCase() === login.role.toLowerCase())) throw new LoginProblem(`There is already a login for the role ${login.role}.`);
  store[projectId] = old ? list.map((l) => (l.key === key ? login : l)) : [...list, login];
  write(store);
  return login;
}

export function registerTestLoginRoutes(app: Express) {
  const base = '/api/test-logins';
  app.use(base, onlyFromThisComputer);
  const text = (v: unknown) => (typeof v === 'string' ? v : undefined);
  // The password itself is never sent back
  const list = (projectId: string) => ({ logins: savedLogins(projectId).map(({ key, role, username }) => ({ key, role, username })) });
  const route = (name: string, handler: (projectId: string, body: Record<string, unknown>) => unknown) =>
    app.post(`${base}/${name}`, (req: Request, res: Response) => {
      try {
        const body = (req.body ?? {}) as Record<string, unknown>;
        res.json(handler(text(body.projectId) ?? '', body));
      } catch (err) {
        if (!(err instanceof LoginProblem)) console.error(`Test logins (${name}):`, err instanceof Error ? err.message : err);
        res.status(err instanceof LoginProblem ? 400 : 500).json({ error: err instanceof LoginProblem ? err.message : 'The test logins could not be opened.' });
      }
    });

  route('list', list);
  route('save', (projectId, b) => {
    saveLogin(projectId, { key: text(b.key), role: text(b.role), username: text(b.username)?.trim(), password: text(b.password) });
    return list(projectId);
  });
  /** Without a key: all logins of the project, for when the project is deleted. */
  route('delete', (projectId, b) => {
    const store = read();
    if (!store[projectId]) return { logins: [] };
    const key = text(b.key);
    const rest = key === undefined ? [] : store[projectId].filter((l) => l.key !== key);
    if (rest.length) store[projectId] = rest;
    else delete store[projectId];
    write(store);
    return list(projectId);
  });
}

/** Who may call the AI and local-runner routes. */
import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';

/** True only for a request made on the computer the server runs on, and not passed on by a proxy or tunnel. */
export function isFromThisComputer(req: Request): boolean {
  if (req.headers['x-forwarded-for'] || req.headers.forwarded) return false;
  const from = req.socket.remoteAddress ?? '';
  const host = (req.headers.host ?? '').replace(/:\d+$/, '').toLowerCase();
  return /^(::1$|::ffff:127\.|127\.)/.test(from) && /^(localhost|127\.0\.0\.1|\[::1\])$/.test(host);
}

/** The same settings the web app uses (src/lib/supabase.ts), so both agree on whether Supabase is on. */
function supabaseSettings(): { origin: string; key: string } | null {
  const url = process.env.VITE_SUPABASE_URL?.trim() ?? '';
  const key =
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim() || process.env.VITE_SUPABASE_ANON_KEY?.trim() || '';
  if (!url || url.includes('your-project-id') || key.length <= 12 || key.includes('your_key_here')) return null;
  try {
    const parsed = new URL(url);
    if (!/^https?:$/.test(parsed.protocol)) return null;
    if (/^(app\.)?supabase\.com$/i.test(parsed.hostname) && parsed.pathname.startsWith('/dashboard')) return null;
    return { origin: parsed.origin, key };
  } catch {
    return null;
  }
}

const CHECK_AGAIN_MS = 60_000;
const known = new Map<string, { email: string; until: number }>();

/** The email of the account a token belongs to, or null when Supabase does not accept the token. */
async function emailForToken(token: string, settings: { origin: string; key: string }): Promise<string | null> {
  const id = crypto.createHash('sha256').update(token).digest('hex');
  const now = Date.now();
  const hit = known.get(id);
  if (hit && hit.until > now) return hit.email;

  const answer = await fetch(`${settings.origin}/auth/v1/user`, {
    headers: { apikey: settings.key, Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(8_000),
  });
  if (answer.status >= 500 || answer.status === 429) throw new Error(`Supabase answered ${answer.status}`);
  if (!answer.ok) return null;
  const user = (await answer.json()) as { id?: string; email?: string };
  if (!user.id) return null;

  for (const [key, entry] of known) if (entry.until <= now) known.delete(key);
  const email = (user.email ?? '').toLowerCase();
  known.set(id, { email, until: now + CHECK_AGAIN_MS });
  return email;
}

/**
 * Lets a request through only for a logged-in user. ALLOWED_EMAILS (comma-separated) narrows that to named people.
 * Without Supabase, accounts exist only inside the browser and cannot be checked here, so only this computer is let in.
 */
export async function requireLogin(req: Request, res: Response, next: NextFunction): Promise<void> {
  const settings = supabaseSettings();
  if (!settings) {
    if (isFromThisComputer(req)) return next();
    res.status(401).json({ error: 'Set up Supabase login to use this from another computer.' });
    return;
  }

  const token = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
  if (!token) {
    res.status(401).json({ error: 'Please log in to use this feature.' });
    return;
  }

  let email: string | null;
  try {
    email = await emailForToken(token, settings);
  } catch (err) {
    console.error('Login check failed:', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Your login could not be checked. Please try again.' });
    return;
  }
  if (email === null) {
    res.status(401).json({ error: 'Your login has expired. Please log in again.' });
    return;
  }

  const allowed = (process.env.ALLOWED_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (allowed.length && !allowed.includes(email)) {
    res.status(403).json({ error: 'Your account does not have access to this feature. Ask the workspace owner.' });
    return;
  }
  next();
}

export function onlyFromThisComputer(req: Request, res: Response, next: NextFunction): void {
  if (isFromThisComputer(req)) return next();
  res.status(403).json({ error: 'This can only be used on the computer TestWeave runs on (open the app at http://localhost).' });
}

/** For tools on this computer, such as an MCP client, that have no login; everyone else must be logged in. */
export function requireLoginOrThisComputer(req: Request, res: Response, next: NextFunction): void {
  if (isFromThisComputer(req)) return next();
  void requireLogin(req, res, next);
}

const APP_SETTINGS = new Set([
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'SESSION_SECRET',
  'ADMIN_USERNAME',
  'ADMIN_PASSWORD',
  'ALLOWED_EMAILS',
  'PLAYWRIGHT_CDP_URL',
]);

/** The environment for a test process: everything except TestWeave's own secrets. TEST_USERNAME and the like stay. */
export function environmentForTests(): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !APP_SETTINGS.has(name) && !name.startsWith('VITE_')),
  );
}

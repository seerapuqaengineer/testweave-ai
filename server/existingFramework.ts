/** An existing Playwright project of the team: finds it, lists its tests and turns its reports into results. Never changes it. */
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { FrameworkReader, isSecretName, type ReadStep } from './frameworkReader.ts';

/** What the screen can offer to solve a problem */
interface Offer { choices?: string[]; install?: { command: string; folder: string } }
export class FrameworkProblem extends Error {
  constructor(message: string, readonly offer: Offer = {}) { super(message); }
}

/** Where TestWeave writes its own tests inside an existing project. */
export const OWN_FOLDER = 'testweave';
const REPORTER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'frameworkReporter.cjs');
/** In the order Playwright itself looks for them */
const CONFIGS = ['ts', 'js', 'mts', 'mjs', 'cts', 'cjs'].map((e) => `playwright.config.${e}`);

interface RawTest { id: string; project: string; file: string; line: number; titles: string[]; tags: string[]; skipped: boolean }
interface RawResult extends RawTest {
  steps: Array<{ title: string; category: string; file: string; line: number; column: number }>;
  status: 'Pass' | 'Fail' | 'Skipped'; durationMs: number; error: string; screenshot: string;
}
interface RawReport { projects: Array<{ name: string; before: string[]; after: string; baseUrl: string; testDir: string }>; tests: RawTest[]; results: RawResult[]; errors: string[] }

export interface ExistingProject { folder: string; config: string; cli: string; version: string }

export interface ExistingResult {
  key: string; title: string; file: string; status: RawResult['status']; durationMs: number; errorMessage?: string; screenshot?: string;
  /** What the test really did, when its code could not be read completely */
  recorded?: { steps: ReadStep[]; locators: string[] };
}

function configsIn(folder: string, depth = 0): string[] {
  const names = fs.readdirSync(folder, { withFileTypes: true });
  const here = CONFIGS.filter((c) => names.some((n) => n.isFile() && n.name === c)).map((c) => path.join(folder, c));
  if (here.length || depth > 2) return here;
  return names.filter((n) => n.isDirectory() && !n.name.startsWith('.') && !['node_modules', OWN_FOLDER, 'dist', 'build'].includes(n.name)).flatMap((n) => configsIn(path.join(folder, n.name), depth + 1));
}

/** Folders with a Playwright project, in this folder or below it. */
export const configFoldersIn = (folder: string) => [...new Set(configsIn(folder).map((c) => path.dirname(c)))];

/** How to install the packages: where the lock file is, up to the top of the repository. */
export function installFor(folder: string): { command: string; folder: string } {
  const LOCKS: Array<[string, string]> = [['pnpm-lock.yaml', 'pnpm install --frozen-lockfile'], ['yarn.lock', 'yarn install'], ['bun.lock', 'bun install'], ['bun.lockb', 'bun install'], ['package-lock.json', 'npm ci'], ['npm-shrinkwrap.json', 'npm ci']];
  let nearest = '';
  for (let at = folder; at !== os.homedir(); at = path.dirname(at)) {
    const lock = LOCKS.find(([file]) => fs.existsSync(path.join(at, file)));
    if (lock) return { command: lock[1], folder: at };
    if (!nearest && fs.existsSync(path.join(at, 'package.json'))) nearest = at;
    if (fs.existsSync(path.join(at, '.git')) || path.dirname(at) === at) break;
  }
  return { command: 'npm install', folder: nearest || folder };
}

/** Playwright's command line: in the project, or further up when it is part of a larger repository. */
export function playwrightCli(folder: string): string | null {
  for (let at = folder; ; at = path.dirname(at)) {
    const cli = path.join(at, 'node_modules', '@playwright', 'test', 'cli.js');
    if (fs.existsSync(cli)) return cli;
    if (path.dirname(at) === at) return null;
  }
}

export function findExisting(folder: string): ExistingProject {
  if (!fs.existsSync(folder)) throw new FrameworkProblem('This folder does not exist.');
  const folders = configFoldersIn(folder);
  if (!folders.length) throw new FrameworkProblem('No playwright.config file was found in this folder. Choose the folder of your Playwright project. TypeScript and JavaScript projects can be imported so far.');
  if (folders.length > 1) throw new FrameworkProblem(`This folder has ${folders.length} Playwright projects. Choose one of them.`, { choices: folders.slice(0, 30) });
  const [at] = folders;
  const config = path.relative(folder, configsIn(at)[0]).split(path.sep).join('/');
  const cli = playwrightCli(at);
  if (!cli) throw new FrameworkProblem('The packages of this project are not installed yet.', { install: installFor(at) });
  const { version } = JSON.parse(fs.readFileSync(path.join(path.dirname(cli), 'package.json'), 'utf8')) as { version: string };
  return { folder, config, cli, version };
}

/** A new, private place for the reports of a run, so that nothing is left in the team's project. */
export function reportFolder(folder: string): string {
  const root = path.join(process.env.TESTWEAVE_DATA_DIR?.trim() || path.join(os.homedir(), '.testweave'), 'reports', crypto.createHash('sha256').update(folder).digest('hex').slice(0, 16));
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  return root;
}

export const existingArgs = (p: ExistingProject, reporters: string[]) => ['test', `--config=${p.config}`, `--reporter=${[...reporters, REPORTER].join(',')}`];

export function readRaw(file: string): RawReport | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as RawReport;
  } catch {
    return null;
  }
}

/** Values of settings such as LOGIN_PASSWORD in the project's .env files. */
export function secretSettings(folder: string): string[] {
  return fs.readdirSync(folder).filter((n) => /^\.env(\..+)?$/.test(n) && !/example|sample|template/.test(n)).flatMap((n) => {
    const file = path.join(folder, n);
    if (!fs.statSync(file).isFile()) return [];
    return fs.readFileSync(file, 'utf8').split('\n').flatMap((l) => {
      const m = /^\s*(?:export\s+)?([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/.exec(l);
      const value = m?.[2].replace(/^(['"])(.*)\1$/, '$2') ?? '';
      return m && isSecretName(m[1]) && value.length >= 4 ? [value] : [];
    });
  });
}

const hider = (secrets: string[]) => (text: string) => secrets.reduce((t, s) => t.split(s).join('••••'), text);
const keyOf = (file: string, titles: string[]) => `${file}|${titles.join(' › ')}`;

function context(p: ExistingProject, raw: RawReport) {
  const helpers = new Set(raw.projects.flatMap((x) => [...x.before, x.after]).filter(Boolean));
  const relative = (file: string) => path.relative(p.folder, file).split(path.sep).join('/');
  // Tests TestWeave wrote are already in it, and a login that runs before the others is not a test case
  const wanted = (t: RawTest) => !helpers.has(t.project) && !relative(t.file).startsWith(`${OWN_FOLDER}/`);
  return { relative, wanted };
}

/** Everything the screen needs to show and import the tests. */
export function describeProject(p: ExistingProject, raw: RawReport) {
  const { relative, wanted } = context(p, raw);
  const reader = new FrameworkReader(p.folder);
  const seen = new Map<string, RawTest>();
  for (const t of raw.tests) if (wanted(t) && !seen.has(keyOf(relative(t.file), t.titles))) seen.set(keyOf(relative(t.file), t.titles), t);
  const read = [...seen].map(([key, t]) => {
    let found: ReturnType<FrameworkReader['test']> = null;
    try {
      found = reader.test(t.file, t.line, t.titles[t.titles.length - 1]);
    } catch (err) {
      console.error('Reading a test did not work:', err instanceof Error ? err.message : err);
    }
    return { key, file: relative(t.file), line: t.line, titles: t.titles, tags: t.tags, skipped: t.skipped, steps: found?.steps ?? [], locators: found?.locators ?? [], unread: found ? found.unread : ['Its code could not be found'] };
  });
  let pages: ReturnType<FrameworkReader['pages']> = [];
  try {
    pages = reader.pages();
  } catch (err) {
    console.error('Reading the page objects did not work:', err instanceof Error ? err.message : err);
  }
  const hide = hider([...reader.secrets, ...secretSettings(p.folder)]);
  const names = [...new Set(raw.tests.filter(wanted).map((t) => t.project))];
  return {
    folder: p.folder, config: p.config, version: p.version,
    language: read.some((t) => /\.[mc]?tsx?$/.test(t.file)) ? 'playwright-ts' as const : 'playwright-js' as const,
    projects: names.filter(Boolean),
    // Settings such as logins are never in the repository, so a fresh download has none
    envExample: ['.env.example', '.env.sample', '.env.template'].find((n) => fs.existsSync(path.join(p.folder, n)) && !fs.existsSync(path.join(p.folder, '.env'))) ?? '',
    seesOwn: raw.projects.some((x) => `${path.join(p.folder, OWN_FOLDER)}${path.sep}`.startsWith(`${x.testDir}${path.sep}`)),
    baseUrl: raw.projects.find((x) => names.includes(x.name) && x.baseUrl)?.baseUrl ?? '',
    tests: read.map((t) => ({ ...t, steps: t.steps.map((s) => ({ ...s, text: hide(s.text) })) })),
    pages,
    errors: raw.errors.map(hide).slice(0, 5),
  };
}

/** Results of one run. A test that ran in several browsers failed when it failed in one of them. */
export function readResults(p: ExistingProject, raw: RawReport): { results: ExistingResult[]; secrets: string[] } {
  const { relative, wanted } = context(p, raw);
  const reader = new FrameworkReader(p.folder);
  const worst = { Fail: 0, Pass: 1, Skipped: 2 };
  const byKey = new Map<string, RawResult>();
  for (const r of raw.results) {
    if (relative(r.file).startsWith(`${OWN_FOLDER}/`) || (!wanted(r) && r.status !== 'Fail')) continue;
    const key = keyOf(relative(r.file), r.titles);
    const old = byKey.get(key);
    if (!old || worst[r.status] < worst[old.status]) byKey.set(key, { ...r, durationMs: Math.max(r.durationMs, old?.durationMs ?? 0) });
  }
  const list = [...byKey].map(([key, r]): ExistingResult => {
    let recorded: ExistingResult['recorded'];
    try {
      const test = { file: r.file, line: r.line, title: r.titles[r.titles.length - 1] };
      const read = reader.test(test.file, test.line, test.title);
      if (r.status === 'Pass' && r.steps.length && (!read || read.unread.length)) recorded = reader.recorded(test, r.steps);
    } catch (err) {
      console.error('Reading a test did not work:', err instanceof Error ? err.message : err);
    }
    return { key, title: r.titles.join(' › '), file: relative(r.file), status: r.status, durationMs: r.durationMs, ...(r.error ? { errorMessage: r.error } : {}), ...(r.screenshot ? { screenshot: r.screenshot } : {}), ...(recorded ? { recorded } : {}) };
  });
  const secrets = [...reader.secrets, ...secretSettings(p.folder)];
  const hide = hider(secrets);
  return {
    secrets,
    results: list.map((r) => ({
      ...r, ...(r.errorMessage ? { errorMessage: hide(r.errorMessage) } : {}),
      ...(r.recorded ? { recorded: { ...r.recorded, steps: r.recorded.steps.map((s) => ({ ...s, text: hide(s.text) })) } } : {}),
    })),
  };
}

/** Passwords in the code of these tests, to hide them while a run is still going on. */
export function secretsOf(p: ExistingProject, raw: RawReport): string[] {
  const reader = new FrameworkReader(p.folder);
  for (const t of raw.tests) {
    try { reader.test(t.file, t.line, t.titles[t.titles.length - 1]); } catch { /* reported when the project is read */ }
  }
  return [...reader.secrets, ...secretSettings(p.folder)];
}

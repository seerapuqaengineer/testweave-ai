/** The generated test project on this computer: its folder, its test runs and its Git repository. */
import { spawn, type ChildProcess } from 'child_process';
import crypto from 'crypto';
import type { Express, Request, Response } from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { describeProject, existingArgs, findExisting, FrameworkProblem, playwrightCli, readRaw, readResults, reportFolder, secretsOf, type ExistingProject, type ExistingResult } from './existingFramework.ts';
import { cloneRepository, installPackages, pickFolder, updateRepository } from './frameworkSource.ts';
import { parseJUnitXmlReport, parsePlaywrightJsonReport, type ParsedLocalReport } from './reportParsers.ts';
import { environmentForTests, onlyFromThisComputer } from './requestAccess.ts';
import { LoginProblem, loginSettings, saveLogin } from './testLogins.ts';

type Language = 'playwright-ts' | 'playwright-js' | 'playwright-python';
interface ProjectFile { path: string; content: string }
interface Manifest { note: string; language: Language; files: Record<string, string> }

/** Remembers what TestWeave wrote, so that a file someone edited is never overwritten without asking. */
const MANIFEST = '.testweave.json';
const RUN_LIMIT_MS = 30 * 60_000;
const LOG_LIMIT = 200_000;

class Problem extends Error {}
const sha = (text: string) => crypto.createHash('sha256').update(text).digest('hex');

function folderFrom(raw: unknown): string {
  const text = typeof raw === 'string' ? raw.trim() : '';
  const home = os.homedir();
  const full = text === '~' || text.startsWith('~/') ? path.join(home, text.slice(1)) : text;
  if (!text || text.includes('\0') || !path.isAbsolute(full)) throw new Problem('Enter the full path of a folder, for example ~/testweave-projects/my-app.');
  let folder = path.resolve(full);
  if (fs.existsSync(folder)) {
    folder = fs.realpathSync(folder);
    if (!fs.statSync(folder).isDirectory()) throw new Problem('This path is a file. Enter a folder.');
  }
  const contains = (outer: string, inner: string) => inner === outer || inner.startsWith(outer.endsWith(path.sep) ? outer : outer + path.sep);
  const app = fs.realpathSync(process.cwd());
  if (contains(folder, home) || contains(folder, app)) throw new Problem('Choose a folder of its own for the test project, not one that holds your other files.');
  if (contains(app, folder)) throw new Problem('Choose a folder outside TestWeave itself.');
  return folder;
}

function safeRelative(raw: string): string {
  const parts = raw.split('/');
  if (!raw || raw.includes('\\') || raw.includes('\0') || path.isAbsolute(raw) || parts.some((p) => !p || p === '.' || p === '..') || parts[0].toLowerCase() === '.git' || raw === MANIFEST || raw === '.env') {
    throw new Problem(`This file name is not allowed: ${raw.slice(0, 100)}`);
  }
  return raw;
}

function filesFrom(raw: unknown): ProjectFile[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > 600) throw new Problem('There are no project files to write.');
  return raw.map((f: { path?: unknown; content?: unknown }) => {
    if (typeof f?.path !== 'string' || typeof f.content !== 'string') throw new Problem('A project file is not valid.');
    return { path: safeRelative(f.path), content: f.content };
  });
}

const languageFrom = (raw: unknown): Language => {
  if (raw === 'playwright-ts' || raw === 'playwright-js' || raw === 'playwright-python') return raw;
  throw new Problem('Choose TypeScript, JavaScript or Python.');
};

function readManifest(folder: string): Manifest | null {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(folder, MANIFEST), 'utf8')) as Manifest;
    return m && typeof m.files === 'object' ? m : null;
  } catch {
    return null;
  }
}

/** The file's content, or null when there is none. Refuses a link that leads out of the folder. */
function readInside(folder: string, relative: string): string | null {
  const file = path.join(folder, relative);
  let parent = path.dirname(file);
  while (!fs.existsSync(parent)) parent = path.dirname(parent);
  const real = fs.existsSync(file) ? fs.realpathSync(file) : fs.realpathSync(parent);
  if (real !== folder && !real.startsWith(folder + path.sep)) throw new Problem(`${relative} leads outside the project folder.`);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

/** What writing would do to each file. */
function plan(folder: string, files: ProjectFile[]) {
  const result = { added: [] as string[], updated: [] as string[], kept: [] as string[], removed: [] as string[] };
  const known = readManifest(folder)?.files ?? {};
  for (const f of files) {
    const disk = readInside(folder, f.path);
    if (disk === null) result.added.push(f.path);
    else if (disk === f.content) continue;
    else if (known[f.path] === sha(disk)) result.updated.push(f.path);
    else result.kept.push(f.path);
  }
  const wanted = new Set(files.map((f) => f.path));
  for (const [name, hash] of Object.entries(known)) {
    if (wanted.has(name)) continue;
    const disk = readInside(folder, safeRelative(name));
    if (disk !== null && sha(disk) === hash) result.removed.push(name);
  }
  return result;
}

function folderState(folder: string): 'missing' | 'empty' | 'ready' | 'git' | 'other' {
  if (!fs.existsSync(folder)) return 'missing';
  if (readManifest(folder)) return 'ready';
  const names = fs.readdirSync(folder).filter((n) => n !== '.DS_Store');
  if (!names.length) return 'empty';
  return names.includes('.git') ? 'git' : 'other';
}

function writeProject(folder: string, language: Language, files: ProjectFile[], replace: Set<string>) {
  if (folderState(folder) === 'other') throw new Problem('This folder already has other files. Choose an empty folder, a new one, or a Git repository.');
  fs.mkdirSync(folder, { recursive: true });
  const todo = plan(folder, files);
  const old = readManifest(folder)?.files ?? {};
  const manifest: Manifest = { note: 'Written by TestWeave AI. It uses this to keep the files you edit.', language, files: {} };
  const kept = todo.kept.filter((p) => !replace.has(p));
  for (const f of files) {
    if (kept.includes(f.path)) {
      if (old[f.path]) manifest.files[f.path] = old[f.path];
      continue;
    }
    const target = path.join(folder, f.path);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, f.content);
    manifest.files[f.path] = sha(f.content);
  }
  for (const name of todo.removed) fs.rmSync(path.join(folder, name));
  fs.writeFileSync(path.join(folder, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
  return { ...todo, kept };
}

// --- Settings the tests need, such as a test login. They stay in .env in the folder. ---

const ENV_NAME = /^TEST_[A-Z0-9_]{1,40}$/;

function envNamesSet(folder: string): string[] {
  const file = path.join(folder, '.env');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').flatMap((l) => /^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*\S/.exec(l)?.[1] ?? []);
}

function saveEnv(folder: string, values: Record<string, unknown>) {
  if (folderState(folder) !== 'ready') throw new Problem('Create the project first.');
  readInside(folder, '.env');
  const file = path.join(folder, '.env');
  let lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/\n$/, '').split('\n') : [];
  for (const [name, value] of Object.entries(values)) {
    if (!ENV_NAME.test(name) || typeof value !== 'string' || !value) continue;
    // Node and Python read quotes and backslashes in .env differently, so only write what both read the same
    if (/[\n\r]/.test(value) || (value.includes("'") && /["\\$]/.test(value)) || /\\['\\]/.test(value)) throw new Problem(`${name} has characters that can't be saved here. Add it to the .env file yourself.`);
    const line = `${name}=${value.includes("'") ? `"${value}"` : `'${value}'`}`;
    lines = [...lines.filter((l) => !new RegExp(`^\\s*(export\\s+)?${name}\\s*=`).test(l)), line];
  }
  fs.writeFileSync(file, `${lines.filter((l, i) => l || i).join('\n')}\n`, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

/** TEST_USERNAME and the like, from the logins saved for the project. */
const loginEnv = (projectId: unknown) => Object.fromEntries(Object.entries(loginSettings(typeof projectId === 'string' ? projectId : '')).map(([k, v]) => [`TEST_${k}`, v]));

/** Puts the saved logins the project uses into .env too, for running the tests in an editor. */
function syncLogins(folder: string, files: ProjectFile[], projectId: unknown) {
  const used = new Set(files.find((f) => f.path === '.env.example')?.content.match(/^TEST_[A-Z0-9_]+(?==)/gm));
  for (const [name, value] of Object.entries(loginEnv(projectId))) {
    if (!used.has(name)) continue;
    try {
      saveEnv(folder, { [name]: value });
    } catch (err) {
      // Runs from TestWeave get the login directly, so a character that .env can't hold is no problem there
      if (!(err instanceof Problem)) throw err;
    }
  }
}

// --- Commands ---

function command(binary: string, args: string[], cwd: string, timeout = 60_000, extra: NodeJS.ProcessEnv = {}): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    const child = spawn(binary, args, { cwd, shell: false, env: { ...environmentForTests(), GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND || 'ssh -o BatchMode=yes', ...extra } });
    let out = '';
    let err = '';
    const timer = setTimeout(() => child.kill('SIGTERM'), timeout);
    child.stdout.on('data', (c: Buffer) => { if (out.length < LOG_LIMIT) out += c.toString('utf8'); });
    child.stderr.on('data', (c: Buffer) => { if (err.length < LOG_LIMIT) err += c.toString('utf8'); });
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out, err: e.message }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? -1, out, err }); });
  });
}

const hideLogin = (text: string) => text.replace(/(https?:\/\/)[^/@\s]+@/g, '$1');

async function git(folder: string, ...args: string[]): Promise<string> {
  const r = await command('git', args, folder, 120_000);
  if (r.code !== 0) throw new Problem(hideLogin((r.err || r.out).trim().split('\n').slice(-6).join('\n')) || `git ${args[0]} did not work.`);
  return r.out.trim();
}
const tryGit = (folder: string, ...args: string[]) => git(folder, ...args).catch(() => '');

async function gitState(folder: string) {
  const root = fs.existsSync(folder) ? await tryGit(folder, 'rev-parse', '--show-toplevel') : '';
  if (!root) return null;
  const remote = hideLogin(await tryGit(folder, 'remote', 'get-url', 'origin'));
  const changes = (await tryGit(folder, 'status', '--porcelain', '--untracked-files=all', '--', '.')).split('\n').filter(Boolean);
  const pushed = await tryGit(folder, 'rev-parse', '--verify', '--quiet', '@{upstream}');
  const ahead = Number(await tryGit(folder, 'rev-list', '--count', pushed ? '@{upstream}..HEAD' : 'HEAD')) || 0;
  return {
    branch: await tryGit(folder, 'symbolic-ref', '--short', 'HEAD'),
    remote, ahead,
    changes: changes.slice(0, 200).map((l) => l.trim().replace(/^\S+\s+/, '')),
    changeCount: changes.length,
    // GitHub only reads workflows at the top of a repository
    atTop: fs.realpathSync(root) === folder,
  };
}

const REMOTE = /^(https:\/\/[\w.-]+(:\d+)?\/[\w./~-]+|ssh:\/\/[\w.-]+@[\w.-]+(:\d+)?\/[\w./~-]+|[\w.-]+@[\w.-]+:[\w./~-]+)$/;

// --- Test runs ---

interface Run {
  id: string;
  folder: string;
  language: Language;
  status: 'installing' | 'running' | 'done' | 'stopped' | 'error';
  log: string;
  error?: string;
  startedAt: string;
  finishedAt?: string;
  /** Set when these are the team's own tests and not the ones TestWeave writes */
  existing?: ExistingProject;
  report?: Omit<ParsedLocalReport, 'results'> & { results: Array<ParsedLocalReport['results'][number] | ExistingResult> } & { screenshots: Record<string, string> };
  /** Never shown in the log or in an error message */
  secrets: string[];
  child?: ChildProcess;
}
const runs = new Map<string, Run>();
const isActive = (r: Run) => r.status === 'installing' || r.status === 'running';
// eslint-disable-next-line no-control-regex
const plain = (text: string) => text.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '');

function killTree(child: ChildProcess | undefined, gently = false) {
  if (!child?.pid || child.exitCode !== null) return;
  try {
    if (gently && process.platform !== 'win32') {
      // Lets Playwright stop a web server it started
      process.kill(-child.pid, 'SIGINT');
      setTimeout(() => killTree(child), 5_000).unref();
      return;
    }
    // The browsers and workers are in the same process group
    if (process.platform === 'win32') child.kill();
    else process.kill(-child.pid, 'SIGTERM');
  } catch {
    child.kill();
  }
}
process.on('exit', () => { for (const r of runs.values()) if (isActive(r)) killTree(r.child); });

function step(run: Run, binary: string, args: string[], env: NodeJS.ProcessEnv = {}): Promise<number> {
  return new Promise((resolve, reject) => {
    if (run.status === 'stopped') return resolve(-1);
    run.log += `\n$ ${[path.basename(binary), ...args.map((a) => (a.startsWith(run.folder) ? path.relative(run.folder, a) : a))].join(' ')}\n`;
    const child = spawn(binary, args, { cwd: run.folder, shell: false, detached: process.platform !== 'win32', env: { ...environmentForTests(), ...env } });
    run.child = child;
    const add = (c: Buffer) => { run.log = (run.log + plain(c.toString('utf8'))).slice(-LOG_LIMIT); };
    child.stdout.on('data', add);
    child.stderr.on('data', add);
    child.on('error', (e: NodeJS.ErrnoException) => reject(new Problem(e.code === 'ENOENT' ? `${path.basename(binary)} is not installed on this computer.` : e.message)));
    child.on('close', (code) => resolve(code ?? -1));
  });
}

/** Tests that TestWeave adds to an existing project use the Playwright of that project. */
const insideExisting = (folder: string) => path.basename(folder) === 'testweave' && !/"@playwright\/test"/.test(readInside(folder, 'package.json') ?? '"@playwright/test"');
const nodeCli = (folder: string) => (insideExisting(folder) && playwrightCli(folder)) || path.join(folder, 'node_modules', '@playwright', 'test', 'cli.js');
const python = (folder: string) => path.join(folder, '.venv', ...(process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python']));

/** Installs what the project lists, the first time and whenever the list changes. */
async function install(run: Run, browser: string) {
  const node = run.language !== 'playwright-python';
  const list = path.join(run.folder, node ? 'package.json' : 'requirements.txt');
  const mark = path.join(run.folder, node ? 'node_modules' : '.venv', '.testweave-installed');
  const need = sha(fs.readFileSync(list, 'utf8'));
  const tool = node ? nodeCli(run.folder) : python(run.folder);
  if (insideExisting(run.folder)) {
    if (!fs.existsSync(tool)) throw new Problem('Playwright is not installed in your project. Install its packages first.');
  } else if (!fs.existsSync(tool) || !fs.existsSync(mark) || fs.readFileSync(mark, 'utf8') !== need) {
    if (node) {
      if (await step(run, 'npm', ['install', '--no-audit', '--no-fund']) !== 0) throw new Problem('npm install did not work. See the log.');
    } else {
      if (!fs.existsSync(tool) && await step(run, process.platform === 'win32' ? 'python' : 'python3', ['-m', 'venv', '.venv']) !== 0) throw new Problem('The Python environment could not be created. See the log.');
      if (await step(run, tool, ['-m', 'pip', 'install', '--disable-pip-version-check', '-q', '-r', 'requirements.txt']) !== 0) throw new Problem('pip install did not work. See the log.');
    }
    if (run.status === 'stopped') return;
    fs.writeFileSync(mark, need);
  }
  const code = await (node ? step(run, process.execPath, [tool, 'install', browser]) : step(run, tool, ['-m', 'playwright', 'install', browser]));
  if (code !== 0 && run.status !== 'stopped') throw new Problem(`The ${browser} browser could not be installed. See the log.`);
}

function readReport(run: Run): Run['report'] {
  const reports = path.join(run.folder, 'reports');
  if (run.language !== 'playwright-python') {
    const file = path.join(reports, 'results.json');
    if (!fs.existsSync(file)) return undefined;
    const report = parsePlaywrightJsonReport(fs.readFileSync(file, 'utf8'));
    const screenshots: Record<string, string> = {};
    for (const r of report.results.filter((x) => x.screenshot).slice(0, 10)) {
      const image = path.resolve(r.screenshot!);
      if (image.startsWith(reports + path.sep) && fs.existsSync(image) && fs.statSync(image).size < 1_500_000) {
        screenshots[`${r.file}|${r.title}`] = `data:image/png;base64,${fs.readFileSync(image).toString('base64')}`;
      }
    }
    return { ...report, screenshots };
  }
  const file = path.join(reports, 'junit.xml');
  if (!fs.existsSync(file)) return undefined;
  const report = parseJUnitXmlReport(fs.readFileSync(file, 'utf8'));
  const log = path.join(reports, 'healing.jsonl');
  const healed = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l) as Record<string, string>]; } catch { return []; } }) : [];
  for (const r of report.results) {
    // "tests.test_login" and "test_x[chromium]" become a file and a function name
    r.file = `${r.file.replace(/\./g, '/')}.py`;
    r.healed = healed.filter((h) => h.test === `${r.file}::${r.title}`).map(({ page, name, selector, healed: to }) => ({ page, name, selector, healed: to }));
    r.title = r.title.replace(/\[[^\]]*\]$/, '');
  }
  return { ...report, screenshots: {} };
}

interface ChosenTest { file: string; name: string }

/** Test files and the filter that together select exactly the chosen tests. */
function selection(language: Language, tests: ChosenTest[]): string[] {
  if (language === 'playwright-python') return tests.map((t) => `${t.file}::${t.name}`);
  const plainText = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [...new Set(tests.map((t) => plainText(t.file)))].concat('--grep', tests.map((t) => `(?:^|\\s)${plainText(t.name)}(?=\\s@|$)`).join('|'));
}

async function execute(run: Run, o: { browser: string; headed: boolean; selfHeal: boolean; baseUrl: string; file: string; tests: ChosenTest[]; lastFailed: boolean; logins: Record<string, string> }) {
  const timer = setTimeout(() => { run.error = 'The run took longer than 30 minutes and was stopped.'; run.status = 'stopped'; killTree(run.child); }, RUN_LIMIT_MS);
  try {
    await install(run, o.browser);
    if (!isActive(run)) return;
    run.status = 'running';
    // An old result must never be shown as this run's result
    for (const name of ['results.json', 'junit.xml', 'healing.jsonl', 'report.html']) fs.rmSync(path.join(run.folder, 'reports', name), { force: true });
    fs.rmSync(path.join(run.folder, 'reports', 'html'), { recursive: true, force: true });
    const env = { ...(o.baseUrl ? { BASE_URL: o.baseUrl } : {}), SELF_HEAL: o.selfHeal ? 'on' : 'off', FORCE_COLOR: '0', ...o.logins };
    const code = run.language !== 'playwright-python'
      ? await step(run, process.execPath, [nodeCli(run.folder), 'test', ...(o.tests.length ? selection(run.language, o.tests) : o.file ? [o.file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')] : []), `--project=${o.browser}`, ...(o.headed ? ['--headed'] : []), ...(o.lastFailed ? ['--last-failed'] : [])], env)
      : await step(run, python(run.folder), ['-m', 'pytest', ...(o.tests.length ? selection(run.language, o.tests) : o.file ? [o.file] : []), '--browser', o.browser, ...(o.headed ? ['--headed'] : []), ...(o.lastFailed ? ['--last-failed'] : [])], env);
    if (!isActive(run)) return;
    run.report = readReport(run);
    if (!run.report?.results.length) throw new Problem(code === 0 ? 'No tests were run.' : 'The tests could not start. See the log.');
    run.status = 'done';
  } catch (err) {
    if (isActive(run)) {
      run.status = 'error';
      run.error = err instanceof Error ? err.message : 'The run did not work.';
    }
  } finally {
    clearTimeout(timer);
    run.finishedAt = new Date().toISOString();
    run.child = undefined;
  }
}

async function executeExisting(run: Run, p: ExistingProject, o: { tests: ChosenTest[]; project: string; headed: boolean; file: string }) {
  const timer = setTimeout(() => { run.error = 'The run took longer than 30 minutes and was stopped.'; run.status = 'stopped'; killTree(run.child, true); }, RUN_LIMIT_MS);
  try {
    const out = reportFolder(p.folder);
    const file = path.join(out, 'run.json');
    fs.rmSync(file, { force: true });
    fs.rmSync(path.join(out, 'html'), { recursive: true, force: true });
    const code = await step(run, process.execPath, [
      p.cli, ...existingArgs(p, ['list', 'html']), ...(o.project ? [`--project=${o.project}`] : []), ...(o.headed ? ['--headed'] : []),
      ...(o.tests.length ? selection('playwright-ts', o.tests.map((t) => ({ ...t, name: t.name.replaceAll(' › ', ' ') }))) : o.file ? [o.file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')] : []),
    ], { TESTWEAVE_REPORT: file, PLAYWRIGHT_HTML_OPEN: 'never', PLAYWRIGHT_HTML_OUTPUT_DIR: path.join(out, 'html'), PLAYWRIGHT_HTML_REPORT: path.join(out, 'html'), FORCE_COLOR: '0' });
    if (!isActive(run)) return;
    const raw = readRaw(file);
    if (!raw?.results.length) throw new Problem(raw?.errors[0] || (code === 0 ? 'No tests were run. Check your project for changes, a test may have a new name.' : 'The tests could not start. See the log.'));
    const { results, secrets } = readResults(p, raw);
    run.secrets = secrets;
    if (/Executable doesn't exist/.test(run.log)) run.log += '\nThe browser is not installed. Run "npx playwright install" in your project.\n';
    const count = (s: string) => results.filter((r) => r.status === s).length;
    const screenshots: Record<string, string> = {};
    for (const r of results.filter((x) => x.screenshot).slice(0, 10)) {
      const image = path.resolve(r.screenshot!);
      if (/\.png$/.test(image) && fs.existsSync(image) && fs.statSync(image).size < 1_500_000) screenshots[r.key] = `data:image/png;base64,${fs.readFileSync(image).toString('base64')}`;
    }
    run.report = { passed: count('Pass'), failed: count('Fail'), skipped: count('Skipped'), results: results.map(({ screenshot: _s, ...r }) => r), screenshots };
    run.status = 'done';
  } catch (err) {
    if (isActive(run)) {
      run.status = 'error';
      run.error = err instanceof Error ? err.message : 'The run did not work.';
    }
  } finally {
    clearTimeout(timer);
    run.finishedAt = new Date().toISOString();
    run.child = undefined;
  }
}

/** Lists the tests with Playwright itself. This loads the project's code, but runs no test. */
async function listExisting(p: ExistingProject) {
  const file = path.join(reportFolder(p.folder), `list-${crypto.randomUUID()}.json`);
  try {
    const r = await command(process.execPath, [p.cli, ...existingArgs(p, []), '--list'], p.folder, 90_000, { TESTWEAVE_REPORT: file, FORCE_COLOR: '0' });
    const raw = readRaw(file);
    if (!raw?.tests.length) throw new Problem(`Playwright could not list the tests of this project.\n${raw?.errors[0] || plain(r.err || r.out).trim().split('\n').slice(0, 8).join('\n')}`);
    return raw;
  } finally {
    fs.rmSync(file, { force: true });
  }
}

let reportServer: ChildProcess | undefined;
process.on('exit', () => reportServer?.kill());

function openReport(folder: string) {
  if (readManifest(folder)?.language === 'playwright-python') {
    const file = path.join(folder, 'reports', 'report.html');
    if (!fs.existsSync(file)) throw new Problem('There is no report yet. Run the tests first.');
    const [binary, args] = process.platform === 'darwin' ? ['open', [file]] : process.platform === 'win32' ? ['explorer', [file]] : ['xdg-open', [file]];
    spawn(binary as string, args as string[], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
    return;
  }
  if (!fs.existsSync(path.join(folder, 'reports', 'html', 'index.html')) || !fs.existsSync(nodeCli(folder))) throw new Problem('There is no report yet. Run the tests first.');
  reportServer?.kill();
  // Playwright serves it on its own port, so the report's scripts stay apart from this app
  reportServer = spawn(process.execPath, [nodeCli(folder), 'show-report', path.join('reports', 'html'), '--port', '0'], { cwd: folder, stdio: 'ignore', env: environmentForTests() });
  reportServer.on('error', () => {});
}

export function registerAutomationProjectRoutes(app: Express) {
  const base = '/api/automation/project';
  app.use(base, onlyFromThisComputer);

  const route = (name: string, handler: (body: Record<string, unknown>, req: Request) => unknown) =>
    app.post(`${base}/${name}`, async (req: Request, res: Response) => {
      try {
        res.json(await handler((req.body ?? {}) as Record<string, unknown>, req));
      } catch (err) {
        const expected = err instanceof Problem || err instanceof LoginProblem || err instanceof FrameworkProblem;
        if (!expected) console.error(`Automation project (${name}):`, err);
        res.status(expected ? 400 : 500).json({ error: err instanceof Error ? err.message : 'This did not work.', ...(err instanceof FrameworkProblem ? err.offer : {}) });
      }
    });
  const noRunIn = (folder: string) => {
    if ([...runs.values()].some((r) => r.folder === folder && isActive(r))) throw new Problem('Tests are running in this folder. Wait until they finish.');
  };

  route('status', async (b) => {
    const folder = folderFrom(b.folder);
    const state = folderState(folder);
    return {
      folder, state,
      language: readManifest(folder)?.language ?? null,
      changes: state === 'ready' || state === 'git' ? plan(folder, filesFrom(b.files)) : null,
      envSet: [...new Set([...(state === 'missing' ? [] : envNamesSet(folder)), ...Object.keys(loginEnv(b.projectId))])],
      git: await gitState(folder),
      hasReport: ['html/index.html', 'report.html'].some((f) => fs.existsSync(path.join(folder, 'reports', f))),
      activeRunId: [...runs.values()].find((r) => r.folder === folder && isActive(r))?.id ?? null,
    };
  });

  route('write', (b) => {
    const folder = folderFrom(b.folder);
    noRunIn(folder);
    const files = filesFrom(b.files);
    const done = writeProject(folder, languageFrom(b.language), files, new Set(Array.isArray(b.replace) ? b.replace.map(String) : []));
    syncLogins(folder, files, b.projectId);
    return done;
  });

  route('env', (b) => {
    const folder = folderFrom(b.folder);
    const values = { ...((b.values ?? {}) as Record<string, unknown>) };
    // A login belongs to the project, so that the AI Tester has it too
    const logins = new Map<string, { username?: string; password?: string }>();
    for (const [name, value] of Object.entries(values)) {
      const login = /^TEST_(?:([A-Z][A-Z0-9_]*)_)?(USERNAME|PASSWORD)$/.exec(name);
      if (!login || typeof b.projectId !== 'string' || !b.projectId || typeof value !== 'string') continue;
      if (value) logins.set(login[1] ?? '', { ...logins.get(login[1] ?? ''), [login[2].toLowerCase()]: value });
      delete values[name];
    }
    for (const [key, login] of logins) saveLogin(b.projectId as string, { key, ...login });
    saveEnv(folder, { ...values, ...Object.fromEntries(Object.entries(loginEnv(b.projectId)).filter(([name]) => logins.has(name.replace(/^TEST_|_?(USERNAME|PASSWORD)$/g, '')))) });
    return { envSet: envNamesSet(folder) };
  });

  route('run', (b) => {
    const folder = folderFrom(b.folder);
    const manifest = readManifest(folder);
    if (!manifest) throw new Problem('Create the project first.');
    noRunIn(folder);
    const file = typeof b.file === 'string' ? b.file : '';
    if (file && !manifest.files[file]) throw new Problem('This test file is not in the project.');
    const tests = (Array.isArray(b.tests) ? b.tests : []).map((x: { file?: unknown; name?: unknown }): ChosenTest => {
      if (typeof x?.file !== 'string' || !manifest.files[x.file] || typeof x.name !== 'string' || !x.name || x.name.length > 1_000) throw new Problem('A chosen test is not in the project.');
      return { file: x.file, name: x.name };
    });
    if (tests.length > 1_000) throw new Problem('Choose at most 1000 tests, or run whole test suites.');
    const browser = ['chromium', 'firefox', 'webkit'].includes(String(b.browser)) ? String(b.browser) : 'chromium';
    const baseUrl = typeof b.baseUrl === 'string' ? b.baseUrl.trim() : '';
    if (baseUrl && !/^https?:\/\/[^\s]+$/i.test(baseUrl)) throw new Problem('The address to test must start with http:// or https://');
    for (const [id, r] of runs) if (!isActive(r) && runs.size > 10) runs.delete(id);
    const logins = loginEnv(b.projectId);
    const run: Run = { id: crypto.randomUUID(), folder, language: manifest.language, status: 'installing', log: '', startedAt: new Date().toISOString(), secrets: Object.entries(logins).filter(([n, v]) => n.endsWith('PASSWORD') && v.length >= 4).map(([, v]) => v) };
    runs.set(run.id, run);
    void execute(run, { browser, headed: b.headed === true, selfHeal: b.selfHeal !== false, baseUrl, file, tests, lastFailed: b.lastFailed === true, logins });
    return { id: run.id };
  });

  route('run-state', (b) => {
    const run = runs.get(String(b.id));
    if (!run) throw new Problem('This run is no longer known. TestWeave was probably restarted.');
    const { child: _child, folder: _folder, secrets, existing: _existing, ...rest } = run;
    // Playwright repeats what it typed in some error messages
    const hide = (text: string) => secrets.reduce((t, secret) => t.split(secret).join('••••'), text);
    return {
      ...rest, log: hide(run.log).slice(-20_000),
      report: rest.report && { ...rest.report, results: rest.report.results.map((r) => (r.errorMessage ? { ...r, errorMessage: hide(r.errorMessage) } : r)) },
    };
  });

  route('stop', (b) => {
    const run = runs.get(String(b.id));
    if (run && isActive(run)) {
      run.status = 'stopped';
      killTree(run.child, Boolean(run.existing));
    }
    return { ok: true };
  });

  route('report', (b) => {
    openReport(folderFrom(b.folder));
    return { ok: true };
  });

  // --- The team's own Playwright project ---

  const tools = { command, git, tryGit, isAddress: (url: string) => REMOTE.test(url) };

  route('existing-pick', async () => ({ folder: await pickFolder(tools) }));
  route('existing-clone', (b) => cloneRepository(tools, b.url, b.branch));
  route('existing-update', async (b) => {
    const folder = folderFrom(b.folder);
    if (!fs.existsSync(folder)) throw new Problem('The folder of this framework is gone. Disconnect it and import it again.');
    noRunIn(folder);
    return updateRepository(tools, folder);
  });
  route('existing-install', async (b) => {
    const folder = folderFrom(b.folder);
    noRunIn(folder);
    await installPackages(tools, folder);
    return { ok: true };
  });

  route('existing-read', async (b) => {
    const p = findExisting(folderFrom(b.folder));
    noRunIn(p.folder);
    return describeProject(p, await listExisting(p));
  });

  route('existing-run', async (b) => {
    const p = findExisting(folderFrom(b.folder));
    noRunIn(p.folder);
    const raw = await listExisting(p);
    noRunIn(p.folder);
    const known = new Set(raw.tests.map((t) => path.relative(p.folder, t.file).split(path.sep).join('/')));
    const file = typeof b.file === 'string' ? b.file : '';
    const tests = (Array.isArray(b.tests) ? b.tests : []).map((x: { file?: unknown; name?: unknown }): ChosenTest => ({ file: String(x?.file ?? ''), name: String(x?.name ?? '').slice(0, 1_000) }));
    const gone = [...tests.map((t) => t.file), ...(file ? [file] : [])].find((f) => !known.has(f));
    if (gone !== undefined) throw new Problem(`${gone.slice(0, 200) || 'A test file'} is no longer in your project. Check for changes first.`);
    const project = typeof b.project === 'string' ? b.project : '';
    if (project && !raw.projects.some((x) => x.name === project)) throw new Problem('This browser setup is no longer in your playwright.config.');
    for (const [id, r] of runs) if (!isActive(r) && runs.size > 10) runs.delete(id);
    const run: Run = { id: crypto.randomUUID(), folder: p.folder, existing: p, language: 'playwright-ts', status: 'running', log: '', startedAt: new Date().toISOString(), secrets: secretsOf(p, raw) };
    runs.set(run.id, run);
    void executeExisting(run, p, { tests, project, headed: b.headed === true, file });
    return { id: run.id };
  });

  route('existing-report', (b) => {
    const p = findExisting(folderFrom(b.folder));
    const html = path.join(reportFolder(p.folder), 'html');
    if (!fs.existsSync(path.join(html, 'index.html'))) throw new Problem('There is no report yet. Run the tests first.');
    reportServer?.kill();
    reportServer = spawn(process.execPath, [p.cli, 'show-report', html, '--port', '0'], { cwd: p.folder, stdio: 'ignore', env: environmentForTests() });
    reportServer.on('error', () => {});
    return { ok: true };
  });

  route('git-connect', async (b) => {
    const folder = folderFrom(b.folder);
    if (folderState(folder) !== 'ready') throw new Problem('Create the project first.');
    const remote = typeof b.remote === 'string' ? b.remote.trim() : '';
    if (remote && !REMOTE.test(remote)) throw new Problem('Enter the address of the repository, for example https://github.com/you/my-app-tests.git, without a password in it.');
    const now = await gitState(folder);
    if (now && !now.atTop) {
      if (remote) throw new Problem('This folder is part of a larger Git repository, so it uses that repository and its address.');
      return { git: now };
    }
    if (!now) await git(folder, 'init', '-b', 'main');
    if (remote) await git(folder, 'remote', ...((await tryGit(folder, 'remote', 'get-url', 'origin')) ? ['set-url'] : ['add']), 'origin', remote);
    return { git: await gitState(folder) };
  });

  route('git-commit', async (b) => {
    const folder = folderFrom(b.folder);
    if (folderState(folder) !== 'ready' || !(await gitState(folder))) throw new Problem('Connect a Git repository first.');
    const message = (typeof b.message === 'string' ? b.message.trim() : '') || 'Update automated tests';
    // .env holds the test login: never commit it, even when a .gitignore of the user's own forgets it
    const here = ['.', ':(exclude,glob)**/.env', ':(exclude,glob)**/.env.local', ':(exclude,glob)**/node_modules/**', ':(exclude,glob)**/.venv/**'];
    await git(folder, 'add', '-A', '--', ...here);
    const committed = Boolean(await tryGit(folder, 'diff', '--cached', '--name-only', '--', '.'));
    if (committed) await git(folder, 'commit', '-m', message.slice(0, 500), '--', '.');
    if (b.push === true) await git(folder, 'push', '-u', 'origin', 'HEAD');
    return { committed, pushed: b.push === true, git: await gitState(folder) };
  });
}

/** Talks to the generated test project on this computer. */
import type { FrameworkLanguage } from '../utils/framework/model';
import { authorizedFetch } from './authorizedFetch';

export interface ReportResult {
  title: string;
  file: string;
  status: 'Pass' | 'Fail' | 'Skipped';
  durationMs: number;
  errorMessage?: string;
  healed?: Array<{ page: string; name: string; selector: string; healed: string }>;
  /** Titles of the describe blocks around the test, in an imported report */
  groups?: string[];
  /** File and full title, for the team's own tests */
  key?: string;
  /** What a test did, when its code could not be read completely */
  recorded?: { steps: ExistingStep[]; locators: string[] };
}

export interface ExistingStep { check: boolean; text: string }

export interface ExistingTest {
  key: string; file: string; line: number; titles: string[]; tags: string[]; skipped: boolean;
  steps: ExistingStep[]; locators: string[];
  /** What could not be followed in its code */
  unread: string[];
}

/** What was read from the team's own Playwright project. */
export interface ExistingScan {
  folder: string; config: string; version: string; language: 'playwright-ts' | 'playwright-js'; projects: string[]; baseUrl: string; seesOwn: boolean;
  /** An example settings file without the real one next to it */
  envExample: string;
  tests: ExistingTest[];
  pages: Array<{ key: string; title: string; route: string; locators: Array<{ ref: string; label: string; code: string; elementType: string; tier: 'data-testid' | 'role' | 'label' | 'placeholder' | 'semantic-css' }> }>;
  errors: string[];
}

export interface WrittenScenario { existingId?: string; title: string; description: string; module: string; priority: 'P0' | 'P1' | 'P2' | 'P3'; acceptanceCriteria: string[]; cases: string[] }

export interface FileChanges { added: string[]; updated: string[]; kept: string[]; removed: string[] }

export interface GitState { branch: string; remote: string; ahead: number; changes: string[]; changeCount: number; atTop: boolean }

export interface FolderStatus {
  folder: string;
  state: 'missing' | 'empty' | 'ready' | 'git' | 'other';
  language: FrameworkLanguage | null;
  changes: FileChanges | null;
  envSet: string[];
  git: GitState | null;
  hasReport: boolean;
  activeRunId: string | null;
}

export interface RunState {
  id: string;
  language: FrameworkLanguage;
  status: 'installing' | 'running' | 'done' | 'stopped' | 'error';
  log: string;
  error?: string;
  startedAt: string;
  finishedAt?: string;
  report?: { results: ReportResult[]; screenshots: Record<string, string> };
}

interface ProjectFile { path: string; content: string }

/** Thrown when TestWeave runs on a server, which can't reach a folder on the tester's computer. */
export class NotOnThisComputer extends Error {}

export interface InstallNeed { command: string; folder: string }

/** A problem the screen can offer a way out of: choose one of several projects, or install the packages. */
export class NeedsAnswer extends Error {
  constructor(message: string, readonly choices?: string[], readonly install?: InstallNeed) { super(message); }
}

async function call<T>(name: string, body: object, area = 'project/'): Promise<T> {
  const res = await authorizedFetch(`/api/automation/${area}${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (res.status === 403) throw new NotOnThisComputer(data?.error || 'This works only on the computer TestWeave runs on.');
  // Our own answers always carry a reason, so a bare 404 means the running server is older than this page
  if (res.status === 404 && !data?.error) throw new Error('TestWeave was updated but its server is still the old one. Stop it, start it again with npm run dev, then reload this page.');
  if (!res.ok && (data?.choices || data?.install)) throw new NeedsAnswer(data.error, data.choices, data.install);
  if (!res.ok) throw new Error(data?.error || 'This did not work. Try again.');
  return data as T;
}

export const folderStatus = (projectId: string, folder: string, files: ProjectFile[]) => call<FolderStatus>('status', { projectId, folder, files });
export const writeProject = (projectId: string, folder: string, language: FrameworkLanguage, files: ProjectFile[], replace: string[] = []) => call<FileChanges>('write', { projectId, folder, language, files, replace });
export const saveTestSettings = (projectId: string, folder: string, values: Record<string, string>) => call<{ envSet: string[] }>('env', { projectId, folder, values });
export const startRun = (projectId: string, folder: string, options: { browser: string; headed: boolean; selfHeal: boolean; baseUrl: string; file?: string; tests?: Array<{ file: string; name: string }>; lastFailed?: boolean }) => call<{ id: string }>('run', { projectId, folder, ...options });
export const runState = (id: string) => call<RunState>('run-state', { id });
export const stopRun = (id: string) => call('stop', { id });
export const openReport = (folder: string) => call('report', { folder });
export const pickExistingFolder = async () => (await call<{ folder: string | null }>('existing-pick', {})).folder;
export const cloneExisting = (url: string, branch: string) => call<{ folder: string; url: string; branch: string; install?: InstallNeed }>('existing-clone', { url, branch });
export const updateExisting = (folder: string) => call<{ commits: number; install?: InstallNeed }>('existing-update', { folder });
export const installExisting = (folder: string) => call('existing-install', { folder });
export const readExisting = (folder: string) => call<ExistingScan>('existing-read', { folder });
export const startExistingRun = (folder: string, options: { project: string; headed: boolean; file?: string; tests?: Array<{ file: string; name: string }> }) => call<{ id: string }>('existing-run', { folder, ...options });
export const openExistingReport = (folder: string) => call('existing-report', { folder });
export const writeScenarios = async (cases: object[], existing: Array<{ id: string; title: string }>) => (await call<{ scenarios: WrittenScenario[] }>('scenarios', { cases, existing }, '')).scenarios;
export const connectGit = (folder: string, remote: string) => call<{ git: GitState }>('git-connect', { folder, remote });
export const commitGit = (folder: string, message: string, push: boolean) => call<{ committed: boolean; pushed: boolean; git: GitState }>('git-commit', { folder, message, push });

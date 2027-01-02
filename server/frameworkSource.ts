/** Gets an existing Playwright project onto this computer: from a folder someone picks, or from a Git repository. */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { configFoldersIn, FrameworkProblem, installFor, playwrightCli } from './existingFramework.ts';

interface Tools {
  command: (binary: string, args: string[], cwd: string, timeout?: number) => Promise<{ code: number; out: string; err: string }>;
  git: (folder: string, ...args: string[]) => Promise<string>;
  tryGit: (folder: string, ...args: string[]) => Promise<string>;
  isAddress: (url: string) => boolean;
}

const MINUTE = 60_000;
const last = (text: string, lines = 8) => text.trim().split('\n').slice(-lines).join('\n');
/** The same repository can be written with https or ssh, and with or without .git */
const sameAs = (url: string) => url.trim().toLowerCase().replace(/^(https?|ssh):\/\//, '').replace(/^[^@/]+@/, '').replace(/^([^/:]+)(:\d+)?[:/]/, '$1/').replace(/\/+$/, '').replace(/\.git$/, '');

/** Shows the folder window of this computer. A web page may not see the full path of a folder, so the server asks. */
export async function pickFolder({ command }: Tools): Promise<string | null> {
  const title = 'Choose the folder of your Playwright project';
  const [binary, args]: [string, string[]] = process.platform === 'darwin'
    ? ['osascript', ['-e', 'activate', '-e', `POSIX path of (choose folder with prompt "${title}")`]]
    : process.platform === 'win32'
      ? ['powershell', ['-NoProfile', '-STA', '-Command', `Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = '${title}'; if ($d.ShowDialog((New-Object System.Windows.Forms.Form -Property @{TopMost=$true})) -eq 'OK') { $d.SelectedPath }`]]
      : ['zenity', ['--file-selection', '--directory', `--title=${title}`]];
  const r = await command(binary, args, os.homedir(), 5 * MINUTE);
  const folder = r.out.trim();
  if (r.code === 0 && folder) return folder.length > 1 ? folder.replace(/[\\/]+$/, '') : folder;
  // Closing the window is not an error
  if (r.code === 0 || r.code === 1 && (!r.err.trim() || /-128|cancel/i.test(r.err))) return null;
  throw new FrameworkProblem('The folder window could not be opened. Type or paste the path instead.');
}

/** Address and branch from what someone pasted, also when it is the page of a branch on GitHub. */
export function readAddress(rawUrl: unknown, rawBranch: unknown, isAddress: Tools['isAddress']): { url: string; branch: string } {
  let url = typeof rawUrl === 'string' ? rawUrl.trim().replace(/[?#].*$/, '').replace(/\/+$/, '') : '';
  let branch = typeof rawBranch === 'string' ? rawBranch.trim() : '';
  const page = /^(https:\/\/github\.com\/[^/]+\/[^/]+)\/(?:tree|blob)\/([^/]+)/.exec(url);
  if (page) { url = page[1]; branch ||= page[2]; }
  if (/^https?:\/\/[^/]*@/.test(url)) throw new FrameworkProblem('Leave the user name, password or token out of the address. TestWeave uses the Git login of this computer.');
  if (!isAddress(url)) throw new FrameworkProblem('Enter the address of the repository, for example https://github.com/you/my-app-e2e.git or git@github.com:you/my-app-e2e.git.');
  if (branch && (!/^[\w][\w./+-]*$/.test(branch) || branch.includes('..'))) throw new FrameworkProblem('This is not a valid branch name.');
  return { url, branch };
}

const gitProblem = (url: string, text: string) => {
  const branch = /Remote branch (\S+) not found/i.exec(text)?.[1];
  if (branch) return new FrameworkProblem(`This repository has no branch "${branch}".`);
  if (/could not read Username|Authentication failed|Permission denied|not found|Host key verification|does not appear to be a git/i.test(text)) {
    return new FrameworkProblem(`Git could not open this repository. Check the address, and that this computer has access to it. This must work in a terminal:\ngit ls-remote ${url}`);
  }
  return new FrameworkProblem(`The repository could not be downloaded.\n${last(text, 4)}`);
};

/** Downloads the repository, or brings an earlier download of it up to date. */
export async function cloneRepository(tools: Tools, rawUrl: unknown, rawBranch: unknown) {
  const { url, branch } = readAddress(rawUrl, rawBranch, tools.isAddress);
  const root = path.join(os.homedir(), 'testweave-projects');
  fs.mkdirSync(root, { recursive: true });
  const parts = sameAs(url).split('/').map((p) => p.replace(/[^\w.-]+/g, '-').replace(/^\.+/, '')).filter(Boolean);
  const repo = parts[parts.length - 1];
  const owner = parts.length > 2 ? `${parts[parts.length - 2]}-` : '';
  const names = [repo, `${owner}${repo}`, ...(branch ? [`${owner}${repo}-${branch.replace(/[^\w.-]+/g, '-')}`] : [])];
  for (const name of new Set(names)) {
    const folder = path.join(root, name);
    if (!fs.existsSync(folder) || (fs.statSync(folder).isDirectory() && !fs.readdirSync(folder).length)) {
      const r = await tools.command('git', ['clone', ...(branch ? ['--branch', branch] : []), '--', url, folder], root, 10 * MINUTE);
      if (r.code !== 0) throw gitProblem(url, r.err || r.out);
      return { folder: fs.realpathSync(folder), url, branch: await tools.tryGit(folder, 'symbolic-ref', '--short', 'HEAD') };
    }
    if (!fs.existsSync(path.join(folder, '.git')) || sameAs(await tools.tryGit(folder, 'config', '--get', 'remote.origin.url')) !== sameAs(url)) continue;
    const now = await tools.tryGit(folder, 'symbolic-ref', '--short', 'HEAD');
    const wanted = branch || (await tools.tryGit(folder, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD')).replace(/^origin\//, '');
    if (now !== wanted) continue;
    const { install } = await updateRepository(tools, folder);
    return { folder: fs.realpathSync(folder), url, branch: now, install };
  }
  throw new FrameworkProblem(`The folder ${path.join(root, names[names.length - 1])} already has something else in it. Clone the repository yourself and use "Folder on this computer".`);
}

/** Gets the newest commits. Says how to install the packages when those changed too. Never merges and never throws away local changes. */
export async function updateRepository({ git, tryGit }: Tools, folder: string): Promise<{ commits: number; install?: ReturnType<typeof installFor> }> {
  const before = await git(folder, 'rev-parse', 'HEAD');
  try {
    await git(folder, 'pull', '--ff-only', '--no-rebase');
  } catch (err) {
    throw new FrameworkProblem(`The newest version could not be downloaded, so nothing was checked. If you changed files in ${folder}, commit or undo that first.\n${last(err instanceof Error ? err.message : '', 4)}`);
  }
  const range = `${before}..HEAD`;
  const files = (await tryGit(folder, 'diff', '--name-only', range)).split('\n');
  const packages = files.some((f) => /(^|\/)(package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/.test(f) && !f.includes('testweave/'));
  return {
    commits: Number(await tryGit(folder, 'rev-list', '--count', range)) || 0,
    ...(packages ? { install: installFor(configFoldersIn(folder)[0] ?? folder) } : {}),
  };
}

/** Installs the packages of the project and the browser its Playwright needs. Only after someone agreed to it. */
export async function installPackages({ command }: Tools, folder: string): Promise<void> {
  const [at] = configFoldersIn(folder);
  if (!at) throw new FrameworkProblem('No playwright.config file was found in this folder.');
  const todo = installFor(at);
  const [binary, ...args] = todo.command.split(' ');
  const r = await command(binary, args, todo.folder, 15 * MINUTE);
  if (r.code === -1 && /ENOENT/.test(r.err)) throw new FrameworkProblem(`${binary} is not installed on this computer. This project needs it.`);
  if (r.code !== 0) throw new FrameworkProblem(`"${todo.command}" did not work in ${todo.folder}.\n${last(r.err || r.out)}`);
  const cli = playwrightCli(at);
  if (!cli) throw new FrameworkProblem('The packages were installed, but @playwright/test is not one of them. Only Playwright Test projects can be imported.');
  const b = await command(process.execPath, [cli, 'install', 'chromium'], at, 15 * MINUTE);
  if (b.code !== 0) throw new FrameworkProblem(`The packages were installed, but the browser could not be downloaded.\n${last(b.err || b.out)}`);
}

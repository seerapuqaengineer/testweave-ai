import { useEffect, useState, type FormEvent } from 'react';
import { Check, Code2, Copy, Download, FolderOpen, GitBranch, Loader2, PlayCircle, Upload } from 'lucide-react';
import { commitGit, connectGit, writeProject } from '../services/automationProjectApi';
import { isRunning, useAutomationRun } from '../services/automationRunStore';
import { downloadPlaywrightZip } from '../services/qaAgentApi';
import { buildSafeVsCodeUri } from '../utils/automationWorkspace';
import { FRAMEWORK_LANGUAGES } from '../utils/framework';
import { CARD, FIELD, messageOf, PRIMARY, SECONDARY, type StudioPanelProps } from './AutomationStudioView';

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function AutomationFrameworkPanel(props: StudioPanelProps) {
  const { project, build, language, onUpdateWorkspace, onRecordCases, onOpenCases } = props;
  const ready = build.tests.filter((t) => !t.todo);
  const todo = build.tests.filter((t) => t.todo);
  const byHand = project.suites.reduce((n, s) => n + s.testCases.length, 0) - build.tests.length;
  const unchecked = ready.filter((t) => !t.checks);

  if (!build.tests.length) {
    return (
      <section className={`${CARD} p-8 text-center text-sm text-slate-600`}>
        <p>There are no test cases to automate yet. Write some, or test your application in the Smart Browser and save what you did.</p>
        <button type="button" className={`${PRIMARY} mt-4`} onClick={onOpenCases}>Open test cases</button>
      </section>
    );
  }

  return (
    <div className="space-y-5">
      <section aria-label="Contents" className={`${CARD} flex flex-wrap items-center justify-between gap-4 p-5`}>
        <div>
          <p className="text-sm text-slate-900">
            <span className="font-semibold">{ready.length} of {count(build.tests.length, 'test case')}</span> {ready.length === 1 ? 'has' : 'have'} code, using {count(build.model.pages.length, 'page')} and {count(build.model.pages.reduce((n, p) => n + p.fields.length, 0), 'saved locator')}.
          </p>
          {byHand > 0 && <p className="mt-1 text-xs text-slate-500">{count(byHand, 'test case')} marked Manual Only {byHand === 1 ? 'is' : 'are'} left out.</p>}
        </div>
        <fieldset className="flex items-center gap-2">
          <legend className="sr-only">Language</legend>
          {FRAMEWORK_LANGUAGES.map((l) => (
            <label key={l.id} className={`cursor-pointer rounded-lg border px-3 py-2 text-xs has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-blue-600 ${language === l.id ? 'border-blue-700 bg-blue-50 text-blue-900' : 'border-slate-300 text-slate-700 hover:bg-slate-50'}`}>
              <input type="radio" name="language" className="sr-only" checked={language === l.id} onChange={() => onUpdateWorkspace((ws) => ({ ...ws, framework: l.id, updatedAt: new Date().toISOString() }))} />
              <span className="font-semibold">{l.label}</span> <span className="text-slate-500">{l.note}</span>
            </label>
          ))}
        </fieldset>
      </section>

      <FolderSection {...props} />

      {todo.length > 0 && (
        <section aria-labelledby="todo-heading" className={CARD}>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
            <div>
              <h2 id="todo-heading" className="text-sm font-semibold text-slate-900">Not automated yet ({todo.length})</h2>
              <p className="mt-0.5 text-xs text-slate-500">Run a test case once in the Smart Browser. When it passes, its steps and locators are saved and it gets code. This uses AI. Until then the project skips it.</p>
            </div>
            <button type="button" className={SECONDARY} onClick={() => onRecordCases(todo.map((t) => ({ suiteId: t.suiteId, testCaseId: t.caseId })))}><PlayCircle className="h-3.5 w-3.5" />Record all</button>
          </div>
          <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto">
            {todo.map((t) => (
              <li key={`${t.suiteId}|${t.caseId}`} className="flex items-center justify-between gap-3 px-5 py-2.5 text-xs">
                <span className="min-w-0"><span className="font-mono text-slate-500">{t.caseId}</span> <span className="text-slate-900">{t.title}</span>{t.todo !== 'Not recorded yet' && <span className="block text-amber-800">{t.todo}</span>}</span>
                <button type="button" className="shrink-0 font-semibold text-blue-700 hover:underline" aria-label={`Record ${t.caseId}`} onClick={() => onRecordCases([{ suiteId: t.suiteId, testCaseId: t.caseId }])}>Record</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {unchecked.length > 0 && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          {count(unchecked.length, 'test')} only {unchecked.length === 1 ? 'does' : 'do'} steps and never {unchecked.length === 1 ? 'checks' : 'check'} a result: {unchecked.slice(0, 8).map((t) => t.caseId).join(', ')}{unchecked.length > 8 ? '…' : ''}. {unchecked.length === 1 ? 'It passes' : 'They pass'} as long as the steps can be done.
        </p>
      )}

      <Files {...props} />
    </div>
  );
}

function FolderSection({ project, workspace, language, build, files, folderInfo, onUpdateWorkspace, onActivity }: StudioPanelProps) {
  const { status, error, here, refresh } = folderInfo;
  const [folder, setFolder] = useState(workspace.localProjectPath);
  const [replace, setReplace] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState<{ text: string; bad?: boolean } | null>(null);
  const running = isRunning(useAutomationRun().run);
  useEffect(() => setFolder(workspace.localProjectPath), [workspace.localProjectPath]);

  const act = async (name: string, work: () => Promise<string>) => {
    setBusy(name);
    setNotice(null);
    try {
      setNotice({ text: await work() });
    } catch (err) {
      setNotice({ text: messageOf(err), bad: true });
    } finally {
      setBusy('');
    }
  };

  const saveFolder = () => {
    const next = folder.trim();
    if (next && next !== workspace.localProjectPath) onUpdateWorkspace((ws) => ({ ...ws, localProjectPath: next, updatedAt: new Date().toISOString() }));
  };

  const write = () => act('write', async () => {
    const isNew = status?.state !== 'ready';
    const done = await writeProject(workspace.localProjectPath, language, files, [...replace]);
    setReplace(new Set());
    await refresh();
    const changed = done.added.length + done.updated.length + done.removed.length;
    onActivity(isNew ? 'Created the test project' : 'Updated the test project', `${count(changed, 'file')} changed in ${workspace.localProjectPath}`);
    return `${isNew ? 'Project created' : 'Project updated'}: ${done.added.length} added, ${done.updated.length} updated, ${done.removed.length} removed${done.kept.length ? `, ${done.kept.length} of your own kept` : ''}.`;
  });

  const zip = () => act('zip', async () => `Downloaded ${await downloadPlaywrightZip({ projectKey: project.key, framework: language, files })}.`);

  const changes = status?.changes;
  const waiting = changes ? changes.added.length + changes.updated.length + changes.removed.length : 0;
  const ready = status?.state === 'ready';
  const vsCode = status ? buildSafeVsCodeUri(status.folder) : null;

  return (
    <section aria-labelledby="folder-heading" className={`${CARD} space-y-4 p-5`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="folder-heading" className="text-sm font-semibold text-slate-900">Project folder</h2>
        <button type="button" className={SECONDARY} disabled={Boolean(busy)} onClick={() => void zip()}><Download className="h-3.5 w-3.5" />Download ZIP</button>
      </div>

      {!here ? (
        <p className="text-xs text-slate-600">TestWeave is running on a server, so it can’t reach a folder on your computer. Download the ZIP, or open TestWeave on your own computer to connect a folder and Git.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-64 flex-1 text-xs font-medium text-slate-700">Folder on this computer
              <input className={`${FIELD} mt-1 font-mono`} value={folder} spellCheck={false} onChange={(e) => setFolder(e.target.value)} onBlur={saveFolder} onKeyDown={(e) => { if (e.key === 'Enter') saveFolder(); }} />
            </label>
            <button type="button" className={PRIMARY} disabled={Boolean(busy) || running || !status || status.state === 'other' || folder.trim() !== workspace.localProjectPath || (ready && !waiting && !replace.size)} onClick={() => void write()}>
              {busy === 'write' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FolderOpen className="h-3.5 w-3.5" />}{ready ? 'Update project' : 'Create project'}
            </button>
            {ready && vsCode && <a className={SECONDARY} href={vsCode}><Code2 className="h-3.5 w-3.5" />Open in VS Code</a>}
          </div>
          {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
          {status && (
            <p className="text-xs text-slate-600">
              {status.state === 'other' ? 'This folder already has other files. Choose an empty folder, a new one, or a Git repository.'
                : status.state === 'git' ? `This Git repository has no test project from TestWeave yet. Creating it adds ${count(build.files.length, 'file')}.`
                  : !ready ? `Creates ${count(build.files.length, 'file')} in ${status.folder}.`
                    : waiting ? `${count(waiting, 'file')} can be updated from your latest test cases and locators.` : 'The folder is up to date.'}
              {ready && status.language !== language && waiting > 0 && ' The language changes, so the old test files are replaced.'}
            </p>
          )}
          {changes && changes.kept.length > 0 && (
            <fieldset className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
              <legend className="px-1 font-medium text-slate-700">Edited by you, so not updated</legend>
              {changes.kept.map((p) => (
                <label key={p} className="flex items-center gap-2 py-0.5 text-slate-700">
                  <input type="checkbox" checked={replace.has(p)} onChange={() => setReplace((old) => { const next = new Set(old); if (!next.delete(p)) next.add(p); return next; })} />
                  <span className="font-mono">{p}</span>
                </label>
              ))}
              <p className="mt-1 text-slate-500">Tick a file to replace your version with the new one.</p>
            </fieldset>
          )}
          {ready && <GitSection folder={workspace.localProjectPath} folderInfo={folderInfo} busy={busy} act={act} />}
        </>
      )}
      {notice && <p role={notice.bad ? 'alert' : 'status'} className={`whitespace-pre-line text-xs ${notice.bad ? 'text-red-700' : 'text-emerald-700'}`}>{notice.text}</p>}
    </section>
  );
}

function GitSection({ folder, folderInfo, busy, act }: { folder: string; folderInfo: StudioPanelProps['folderInfo']; busy: string; act: (name: string, work: () => Promise<string>) => Promise<void> }) {
  const git = folderInfo.status?.git ?? null;
  const [remote, setRemote] = useState(git?.remote ?? '');
  const [message, setMessage] = useState('');
  useEffect(() => setRemote(git?.remote ?? ''), [git?.remote]);

  const connect = (e: FormEvent) => {
    e.preventDefault();
    void act('connect', async () => { await connectGit(folder, remote); await folderInfo.refresh(); return remote.trim() ? 'Repository connected.' : 'Git is set up in this folder.'; });
  };
  const commit = (push: boolean) => act(push ? 'push' : 'commit', async () => {
    try {
      const r = await commitGit(folder, message, push);
      setMessage('');
      return `${r.committed ? 'Committed' : 'Nothing new to commit'}${r.pushed ? ' and pushed' : ''}.`;
    } finally {
      await folderInfo.refresh();
    }
  });

  return (
    <div className="space-y-3 border-t border-slate-200 pt-4 text-xs">
      <h3 className="flex items-center gap-1.5 font-semibold text-slate-900"><GitBranch className="h-3.5 w-3.5" />Git</h3>
      {git && !git.atTop ? <p className="text-slate-600">This folder is part of a larger repository{git.remote ? ` (${git.remote})` : ''}. GitHub runs workflows only from the top folder of a repository, so move <code>.github/workflows/tests.yml</code> there to use it.</p> : (
        <form className="flex flex-wrap items-end gap-2" onSubmit={connect}>
          <label className="min-w-64 flex-1 font-medium text-slate-700">Repository address
            <input className={`${FIELD} mt-1 font-mono`} value={remote} placeholder="https://github.com/you/my-app-tests.git" spellCheck={false} onChange={(e) => setRemote(e.target.value)} />
          </label>
          <button type="submit" className={SECONDARY} disabled={Boolean(busy) || (Boolean(git) && remote.trim() === git?.remote)}>{busy === 'connect' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{git ? 'Save address' : 'Connect'}</button>
        </form>
      )}
      {git && (
        <>
          <p className="text-slate-600">Branch <span className="font-mono">{git.branch || 'none'}</span>, {git.changeCount ? `${count(git.changeCount, 'changed file')}` : 'no changes'}{git.ahead ? `, ${count(git.ahead, 'commit')} not pushed` : ''}. Uses the Git login of this computer. The .env file with test logins is never committed.</p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-64 flex-1 font-medium text-slate-700">Commit message
              <input className={`${FIELD} mt-1`} value={message} placeholder="Update automated tests" onChange={(e) => setMessage(e.target.value)} />
            </label>
            <button type="button" className={SECONDARY} disabled={Boolean(busy) || !git.changeCount} onClick={() => void commit(false)}>{busy === 'commit' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}Commit</button>
            <button type="button" className={SECONDARY} disabled={Boolean(busy) || !git.remote || (!git.changeCount && !git.ahead)} onClick={() => void commit(true)}>{busy === 'push' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}Commit and push</button>
          </div>
        </>
      )}
    </div>
  );
}

function Files({ build }: StudioPanelProps) {
  const [path, setPath] = useState('');
  const [copied, setCopied] = useState(false);
  const file = build.files.find((f) => f.path === path) ?? build.files.find((f) => f.kind === 'spec') ?? build.files[0];
  const groups = [...new Set(build.files.map((f) => (f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '')))].sort();
  const copy = async () => {
    await navigator.clipboard.writeText(file.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1_500);
  };
  return (
    <section aria-labelledby="files-heading" className={`${CARD} overflow-hidden`}>
      <h2 id="files-heading" className="border-b border-slate-200 px-5 py-3.5 text-sm font-semibold text-slate-900">Files ({build.files.length})</h2>
      <div className="grid md:grid-cols-[240px_minmax(0,1fr)]">
        <nav aria-label="Files" className="max-h-[560px] overflow-y-auto border-b border-slate-200 p-2 text-xs md:border-b-0 md:border-r">
          {groups.map((g) => (
            <div key={g} className="mb-2">
              {g && <p className="px-2 py-1 font-mono text-slate-500">{g}/</p>}
              {build.files.filter((f) => (f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '') === g).map((f) => (
                <button key={f.path} type="button" aria-current={f === file} onClick={() => setPath(f.path)} className={`block w-full truncate rounded px-2 py-1 text-left font-mono ${g ? 'pl-4' : ''} ${f === file ? 'bg-blue-50 text-blue-900' : 'text-slate-700 hover:bg-slate-50'}`}>{f.path.split('/').pop()}</button>
              ))}
            </div>
          ))}
        </nav>
        <div className="min-w-0">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-2 text-xs">
            <span className="truncate font-mono text-slate-700">{file.path}</span>
            <button type="button" className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900" onClick={() => void copy()}><Copy className="h-3.5 w-3.5" />{copied ? 'Copied' : 'Copy'}</button>
          </div>
          <pre tabIndex={0} aria-label={file.path} className="max-h-[520px] overflow-auto p-4 font-mono text-[11px] leading-5 text-slate-800"><code>{file.content || '(empty)'}</code></pre>
        </div>
      </div>
    </section>
  );
}

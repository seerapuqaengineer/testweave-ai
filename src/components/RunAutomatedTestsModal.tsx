import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Play, X } from 'lucide-react';
import { folderStatus, NotOnThisComputer, writeProject, type FolderStatus } from '../services/automationProjectApi';
import { isRunning, startAutomationRun, useAutomationRun } from '../services/automationRunStore';
import type { AutomationBrowser, QAProject, TestCaseRef, TestRun } from '../types/qa';
import { getProjectConfiguredEnvironments } from '../utils/automationWorkspace';
import { buildFramework, languageOf } from '../utils/framework';
import { linkedTests } from '../utils/framework/existing';
import { frameworkBaseUrl } from '../utils/framework/model';
import { existingRunInfo, SetupChoice, TestLogin } from './AutomationRunPanel';
import { FIELD, messageOf, PRIMARY, SECONDARY } from './AutomationStudioView';

interface Props {
  project: QAProject;
  run: TestRun;
  selected: TestCaseRef | null;
  onRecordCases: (refs: TestCaseRef[]) => void;
  onOpenStudio: () => void;
  onClose: () => void;
}

const SCOPES = [['remaining', 'Not run and failed'], ['all', 'All'], ['selected', 'Selected test case']] as const;

/** Runs the Automation Studio code of the test cases in one test run, on this computer. */
export function RunAutomatedTestsModal({ project, run, selected, onRecordCases, onOpenStudio, onClose }: Props) {
  const workspace = project.automationWorkspace!;
  const folder = workspace.localProjectPath;
  const language = languageOf(workspace.framework);
  const build = useMemo(() => buildFramework(project, language), [project, language]);
  const files = useMemo(() => build.files.map(({ path, content }) => ({ path, content })), [build]);
  const environments = getProjectConfiguredEnvironments(project);
  const busyElsewhere = isRunning(useAutomationRun().run);

  const [status, setStatus] = useState<FolderStatus | null>(null);
  const [error, setError] = useState('');
  const existing = workspace.existing;
  const linked = useMemo(() => linkedTests(project), [project]);
  const has = (list: typeof linked) => run.entries.some((e) => list.some((t) => !t.todo && t.suiteId === e.suiteId && t.caseId === e.testCaseId));
  const both = has(linked) && has(build.tests);
  const [source, setSource] = useState<'theirs' | 'ours'>('theirs');
  const theirs = has(linked) && (source === 'theirs' || !both);
  const [setup, setSetup] = useState('');
  const [scope, setScope] = useState<(typeof SCOPES)[number][0]>('remaining');
  const [envId, setEnvId] = useState('');
  const [browser, setBrowser] = useState<AutomationBrowser>('Chromium');
  const [headed, setHeaded] = useState(false);
  const [bugs, setBugs] = useState(false);
  const [starting, setStarting] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setStatus(await folderStatus(project.id, folder, files));
      setError('');
    } catch (err) {
      setError(err instanceof NotOnThisComputer ? 'Automated tests run on the computer TestWeave runs on. Open TestWeave on your own computer to use this.' : messageOf(err));
    }
  }, [project.id, folder, files]);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    const close = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [onClose]);

  const wanted = run.entries.filter((e) => (scope === 'all' ? true
    : scope === 'selected' ? e.suiteId === selected?.suiteId && e.testCaseId === selected.testCaseId
      : e.status === 'Not Run' || e.status === 'Fail' || e.status === 'Retest'));
  const codeOf = (list: typeof linked) => wanted.flatMap((e) => list.find((t) => !t.todo && t.suiteId === e.suiteId && t.caseId === e.testCaseId) ?? []);
  const tests = codeOf(theirs ? linked : build.tests);
  const others = codeOf(theirs ? build.tests : linked);
  const without = wanted.filter((e) => ![...tests, ...others].some((t) => t.suiteId === e.suiteId && t.caseId === e.testCaseId));
  const env = environments.find((e) => e.id === envId);
  const baseUrl = env?.baseUrl ?? frameworkBaseUrl(project);
  const isLive = /live|prod/i.test(env?.name ?? '') || (!env && baseUrl === project.environmentUrls?.liveUrl);
  const missing = [...new Set(tests.flatMap((t) => t.envNames))].filter((n) => !status?.envSet.includes(n));

  const start = async () => {
    setStarting(true);
    setError('');
    try {
      if (!theirs) await writeProject(project.id, folder, language, files);
      const info = theirs ? existingRunInfo(existing!, setup, headed) : { mode: 'real-local' as const, environmentName: env?.name ?? 'Default', baseUrl, browser, headless: !headed, selfHeal: workspace.autoSelfHeal };
      await startAutomationRun(project.id, theirs ? existing!.folder : folder, info, {
        ...(theirs ? { existing: { project: setup } } : {}),
        tests: tests.map(({ file, name }) => ({ file, name })),
        target: { testRunId: run.id, cases: tests.map((t) => ({ suiteId: t.suiteId, testCaseId: t.caseId })), reportBugs: bugs },
      });
      onClose();
    } catch (err) {
      setError(messageOf(err));
      setStarting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4" role="dialog" aria-modal="true" aria-labelledby="automated-heading">
      <div className="max-h-full w-full max-w-lg overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-6 py-4">
          <div>
            <h2 id="automated-heading" className="font-display text-base font-bold text-slate-900">Run automated tests</h2>
            <p className="text-xs text-slate-500">Runs the Playwright code of these test cases in a real browser and saves the results in {run.id}. No AI is used.</p>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button>
        </div>
        <div className="space-y-4 p-6 text-xs text-slate-700">
          {status && status.state !== 'ready' && !theirs ? (
            <>
              <p>Create the test project in Automation Studio first. Then its tests can run from here.</p>
              <button type="button" className={PRIMARY} onClick={onOpenStudio}>Open Automation Studio</button>
            </>
          ) : status && (
            <>
              {both && (
                <fieldset>
                  <legend className="font-medium">Tests from</legend>
                  <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                    <label className="flex items-center gap-1.5"><input type="radio" name="source" checked={theirs} onChange={() => setSource('theirs')} />Your framework</label>
                    <label className="flex items-center gap-1.5"><input type="radio" name="source" checked={!theirs} onChange={() => setSource('ours')} />TestWeave</label>
                  </div>
                </fieldset>
              )}
              <fieldset>
                <legend className="font-medium">Test cases</legend>
                <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                  {SCOPES.map(([id, label]) => (
                    <label key={id} className="flex items-center gap-1.5"><input type="radio" name="scope" checked={scope === id} disabled={id === 'selected' && !selected} onChange={() => setScope(id)} />{label}</label>
                  ))}
                </div>
              </fieldset>
              <p role="status">{tests.length} of {wanted.length} test case{wanted.length === 1 ? '' : 's'} will run.{others.length > 0 && ` ${others.length} more ${theirs ? 'from TestWeave' : 'in your framework'}: run ${others.length === 1 ? 'it' : 'them'} after this.`}</p>
              {without.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
                  <p>No code yet, so not run: {without.slice(0, 10).map((e) => e.testCaseId).join(', ')}{without.length > 10 ? ` and ${without.length - 10} more` : ''}. Their results stay as they are.</p>
                  <button type="button" className="mt-1 font-semibold underline" onClick={() => onRecordCases(without.map(({ suiteId, testCaseId }) => ({ suiteId, testCaseId })))}>Record them in the AI Tester</button> (uses AI)
                </div>
              )}
              {theirs ? existing!.projects.length > 1 && <div className="font-medium"><SetupChoice projects={existing!.projects} value={setup} onChange={setSetup} /></div> : <div className="grid grid-cols-2 gap-3 font-medium">
                <label>Environment
                  <select className={`${FIELD} mt-1`} value={envId} onChange={(e) => setEnvId(e.target.value)}>
                    <option value="">Default ({frameworkBaseUrl(project)})</option>
                    {environments.map((e) => <option key={e.id} value={e.id}>{e.name} ({e.baseUrl})</option>)}
                  </select>
                </label>
                <label>Browser
                  <select className={`${FIELD} mt-1`} value={browser} onChange={(e) => setBrowser(e.target.value as AutomationBrowser)}>
                    <option value="Chromium">Chromium</option><option value="Firefox">Firefox</option><option value="WebKit">WebKit (Safari)</option>
                  </select>
                </label>
              </div>}
              {!theirs && isLive && <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">This is your live site. The tests will really click, fill in and save things there.</p>}
              {!theirs && missing.length > 0 && <TestLogin key={missing.join()} projectId={project.id} names={missing} folder={folder} onSaved={refresh} />}
              <label className="flex items-center gap-2"><input type="checkbox" checked={headed} onChange={(e) => setHeaded(e.target.checked)} />Show the browser</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={bugs} onChange={(e) => setBugs(e.target.checked)} />Create a bug report for each failed test</label>
            </>
          )}
          {!status && !error && <p role="status" className="flex items-center gap-2"><Loader2 className="h-3.5 w-3.5 animate-spin" />Checking the project folder…</p>}
          {error && <p role="alert" className="text-red-700">{error}</p>}
          {busyElsewhere && <p>Other automated tests are still running. Wait until they finish.</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-200 px-6 py-4">
          <button type="button" className={SECONDARY} onClick={onClose}>Cancel</button>
          <button type="button" className={PRIMARY} disabled={starting || busyElsewhere || !status || (!theirs && status.state !== 'ready') || !tests.length || missing.length > 0} onClick={() => void start()}>
            {starting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}Run {tests.length || ''} test{tests.length === 1 ? '' : 's'}
          </button>
        </div>
      </div>
    </div>
  );
}

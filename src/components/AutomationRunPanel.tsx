import { useState, type FormEvent } from 'react';
import { Download, ExternalLink, Loader2, Play, RotateCcw, Square, Upload } from 'lucide-react';
import { openExistingReport, openReport, saveTestSettings, writeProject } from '../services/automationProjectApi';
import { isRunning, startAutomationRun, stopAutomationRun, useAutomationRun } from '../services/automationRunStore';
import { importAutomationReport } from '../services/qaAgentApi';
import type { AutomationBrowser, AutomationRunRecord, ProjectAutomationWorkspace } from '../types/qa';
import { exportAutomationRunToCsv, getProjectConfiguredEnvironments } from '../utils/automationWorkspace';
import { triggerFileDownload } from '../utils/exportSuite';
import { linkedTests } from '../utils/framework/existing';
import { frameworkBaseUrl } from '../utils/framework/model';
import { addFrameworkRun, matchTest, onePerTest, realRuns } from '../utils/framework/results';
import { CARD, FIELD, messageOf, PRIMARY, SECONDARY, type StudioPanelProps } from './AutomationStudioView';

const COLOR = { Pass: 'text-emerald-700', Healed: 'text-blue-700', Fail: 'text-red-700', Skipped: 'text-slate-500' } as const;
const LABEL = { Pass: 'Passed', Healed: 'Healed', Fail: 'Failed', Skipped: 'Skipped' } as const;
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

export function AutomationRunPanel(props: StudioPanelProps) {
  const { project, workspace, language, build, files, folderInfo, onChangeTab, onUpdateProject } = props;
  const { status, here, refresh } = folderInfo;
  const live = useAutomationRun();
  const mine = live.projectId === project.id ? live : null;
  const running = isRunning(live.run);
  const environments = getProjectConfiguredEnvironments(project);
  const runs = realRuns(workspace);
  const hidden = workspace.runs.length - runs.length;

  const existing = workspace.existing;
  const linked = linkedTests(project);
  const [source, setSource] = useState<'theirs' | 'ours'>(existing ? 'theirs' : 'ours');
  const theirs = Boolean(existing) && (source === 'theirs' || !build.tests.length);
  const [setup, setSetup] = useState('');

  const [envId, setEnvId] = useState('');
  const [browser, setBrowser] = useState<AutomationBrowser>('Chromium');
  const [headed, setHeaded] = useState(false);
  const [file, setFile] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [openRun, setOpenRun] = useState('');
  const env = environments.find((e) => e.id === envId);
  const baseUrl = env?.baseUrl ?? frameworkBaseUrl(project);
  const isLive = /live|prod/i.test(env?.name ?? '') || (!env && baseUrl === project.environmentUrls?.liveUrl);
  const suites = [...new Map((theirs ? linked : build.tests).map((t) => [t.file, t.suiteTitle])).entries()];
  const missing = theirs ? [] : [...new Set(build.tests.filter((t) => !file || t.file === file).flatMap((t) => t.envNames))].filter((n) => !status?.envSet.includes(n));
  const ready = theirs || status?.state === 'ready';
  const failedBefore = new Set(runs[0]?.results.flatMap((r) => (r.key && r.status === 'Fail' ? [r.key] : [])));
  const failedLinked = linked.filter((t) => failedBefore.has(t.key!));
  const lastWasTheirs = Boolean(runs[0]?.results.some((r) => r.key));
  const canRepeat = runs[0]?.executionMode === 'real-local' && runs[0].failed > 0 && lastWasTheirs === theirs && (!theirs || failedLinked.length > 0);
  const shown = runs.find((r) => r.id === openRun) ?? runs[0];

  const start = async (lastFailed: boolean) => {
    setBusy(true);
    setError('');
    try {
      if (theirs) {
        await startAutomationRun(project.id, existing!.folder, existingRunInfo(existing!, setup, headed), { existing: { project: setup }, ...(lastFailed ? { tests: failedLinked.map(({ file: f, name }) => ({ file: f, name })) } : { file }) });
        setOpenRun('');
        return;
      }
      // Always run the current test cases. Files the tester edited are kept.
      await writeProject(project.id, workspace.localProjectPath, language, files);
      await startAutomationRun(project.id, workspace.localProjectPath, { mode: 'real-local', environmentName: env?.name ?? 'Default', baseUrl, browser, headless: !headed, selfHeal: workspace.autoSelfHeal }, lastFailed ? { lastFailed } : { file });
      setOpenRun('');
      await refresh();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const importReport = async (picked: File | undefined) => {
    if (!picked) return;
    setError('');
    try {
      const report = await importAutomationReport({ rawContent: await picked.text(), fileName: picked.name });
      const known = report.results.filter((r) => matchTest([...build.tests, ...linked], r)).length;
      if (!known) throw new Error('None of the tests in this report belong to this project. Check the language and choose results.json or junit.xml from the test-report download.');
      const now = new Date();
      onUpdateProject((p) => addFrameworkRun(p, build, onePerTest([...build.tests, ...linked], report.results), {
        mode: 'real-ci-import', environmentName: 'Cloud', baseUrl: frameworkBaseUrl(p), browser: 'Chromium', headless: true, selfHeal: true,
        startedAt: new Date(now.getTime() - report.totalDurationMs).toISOString(), finishedAt: now.toISOString(),
      }));
      setOpenRun('');
    } catch (err) {
      setError(messageOf(err));
    }
  };

  return (
    <div className="space-y-5">
      {!here ? (
        <section className={`${CARD} p-5 text-xs text-slate-600`}>Tests run on the computer TestWeave runs on, and this one is a server. Open TestWeave on your own computer to run them here, or use GitHub Actions below.</section>
      ) : !ready ? (
        <section className={`${CARD} p-8 text-center text-sm text-slate-600`}>
          <p>{folderInfo.error || (status ? 'Create the project folder first. Then the tests can run on this computer.' : 'Checking the project folder…')}</p>
          {(status || folderInfo.error) && <button type="button" className={`${PRIMARY} mt-4`} onClick={() => onChangeTab('framework')}>Open Framework</button>}
        </section>
      ) : (
        <section aria-labelledby="run-heading" className={`${CARD} space-y-4 p-5`}>
          <h2 id="run-heading" className="text-sm font-semibold text-slate-900">Run on this computer</h2>
          {existing && build.tests.length > 0 && (
            <fieldset className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-700">
              <legend className="sr-only">Which tests</legend>
              <label className="flex items-center gap-1.5"><input type="radio" name="source" checked={theirs} onChange={() => { setSource('theirs'); setFile(''); }} />Your framework ({linked.length})</label>
              <label className="flex items-center gap-1.5"><input type="radio" name="source" checked={!theirs} onChange={() => { setSource('ours'); setFile(''); }} />Tests from TestWeave ({build.tests.filter((t) => !t.todo).length})</label>
            </fieldset>
          )}
          <div className="grid gap-3 text-xs font-medium text-slate-700 sm:grid-cols-3">
            <label>Tests
              <select className={`${FIELD} mt-1`} value={file} onChange={(e) => setFile(e.target.value)}>
                <option value="">All test suites</option>
                {suites.map(([path, title]) => <option key={path} value={path}>{title}{theirs ? ` (${path})` : ''}</option>)}
              </select>
            </label>
            {theirs ? existing!.projects.length > 1 && <SetupChoice projects={existing!.projects} value={setup} onChange={setSetup} /> : <>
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
            </>}
          </div>
          {theirs && <p className="text-xs text-slate-600">Uses the settings of your own project{existing!.baseUrl ? <> and tests <span className="font-mono">{existing!.baseUrl}</span></> : ''}. Results go to the linked test cases.</p>}
          {!theirs && isLive && <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">This is your live site. The tests will really click, fill in and save things there.</p>}
          {missing.length > 0 && <TestLogin key={missing.join()} projectId={project.id} names={missing} folder={workspace.localProjectPath} onSaved={refresh} />}
          <div className="flex flex-wrap items-center gap-3">
            {running ? (
              <button type="button" className={SECONDARY} onClick={() => void stopAutomationRun()}><Square className="h-3.5 w-3.5" />Stop</button>
            ) : (
              <button type="button" className={PRIMARY} disabled={busy || missing.length > 0} onClick={() => void start(false)}>{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}Run tests</button>
            )}
            {!running && canRepeat && <button type="button" className={SECONDARY} disabled={busy || missing.length > 0} onClick={() => void start(true)}><RotateCcw className="h-3.5 w-3.5" />Run failed tests again</button>}
            {(theirs ? lastWasTheirs : status?.hasReport) && !running && <button type="button" className={SECONDARY} onClick={() => { setError(''); (theirs ? openExistingReport(existing!.folder) : openReport(workspace.localProjectPath)).catch((err) => setError(messageOf(err))); }}><ExternalLink className="h-3.5 w-3.5" />Open full report</button>}
            <label className="flex items-center gap-2 text-xs text-slate-700"><input type="checkbox" checked={headed} onChange={(e) => setHeaded(e.target.checked)} />Show the browser</label>
          </div>
          <p className="text-xs text-slate-500">{existing ? 'Running tests uses no AI.' : 'The first run also installs Playwright and a browser, which can take a few minutes. Running tests uses no AI.'}</p>
        </section>
      )}

      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
      {!mine?.run && live.error && <p role="alert" className="text-xs text-red-700">{live.error}</p>}
      {running && !mine && <p role="status" className="text-xs text-slate-600">Tests of another project are running.</p>}

      {mine?.run && (
        <section aria-label="Current run" className={`${CARD} p-5`}>
          <p role="status" className={`flex items-center gap-2 text-sm font-medium ${mine.run.status === 'error' ? 'text-red-700' : 'text-slate-900'}`}>
            {running && <Loader2 className="h-4 w-4 animate-spin" />}
            {{ installing: 'Preparing the project…', running: 'Running the tests…', done: 'Run finished', stopped: mine.run.error ?? 'Stopped. No result was saved.', error: mine.run.error ?? 'The run did not work.' }[mine.run.status]}
          </p>
          <details className="mt-3 text-xs" open={running || mine.run.status === 'error'}>
            <summary className="cursor-pointer text-slate-600">Log</summary>
            <pre tabIndex={0} className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-900 p-3 font-mono text-[11px] leading-5 text-slate-100">{mine.run.log.trim() || 'Starting…'}</pre>
          </details>
        </section>
      )}

      <section aria-labelledby="results-heading" className={`${CARD} overflow-hidden`}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <h2 id="results-heading" className="text-sm font-semibold text-slate-900">Results</h2>
          {shown && (
            <div className="flex items-center gap-2">
              <select aria-label="Run" className={FIELD} value={shown.id} onChange={(e) => setOpenRun(e.target.value)}>
                {runs.map((r) => <option key={r.id} value={r.id}>{r.id}, {new Date(r.completedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</option>)}
              </select>
              <button type="button" className={SECONDARY} onClick={() => triggerFileDownload(`${project.key}-${shown.id}.csv`, exportAutomationRunToCsv(project, shown), 'text/csv')}><Download className="h-3.5 w-3.5" />CSV</button>
            </div>
          )}
        </div>
        {shown ? <RunResults run={shown} screenshots={shown === runs[0] ? mine?.run?.report?.screenshots ?? {} : {}} onOpenHealing={() => onChangeTab('self-healing')} /> : <p className="px-5 py-8 text-center text-xs text-slate-500">No test has been run yet.</p>}
        {hidden > 0 && <p className="border-t border-slate-200 px-5 py-3 text-xs text-slate-500">{hidden} older run{hidden === 1 ? ' is' : 's are'} not shown, because the results were simulated and no test was really run.</p>}
      </section>

      <section aria-labelledby="cloud-heading" className={`${CARD} space-y-3 p-5 text-xs text-slate-600`}>
        <h2 id="cloud-heading" className="text-sm font-semibold text-slate-900">{existing ? 'Results from your own pipeline' : 'Run in the cloud with GitHub Actions'}</h2>
        {existing ? (
          <p>Your framework keeps running where it runs today. To see a result here, import its Playwright report: a JSON report (<code>--reporter=json</code>) or a JUnit report (<code>--reporter=junit</code>). Results go to the linked test cases.</p>
        ) : (
          <ol className="list-decimal space-y-1 pl-4">
            <li>Push the project to GitHub from the Framework tab. The workflow file is already in it, and the tests run on every push and pull request.</li>
            {build.model.envNames.length > 0 && <li>In the GitHub repository, open Settings, Secrets and variables, Actions, and add {build.model.envNames.map((n, i) => <span key={n}>{i > 0 && ', '}<code>{n}</code></span>)}.</li>}
            <li>Your application must have an address that GitHub can reach. The tests use <code>{frameworkBaseUrl(project)}</code>{/localhost|127\.0\.0\.1/.test(frameworkBaseUrl(project)) ? ', which only this computer can open. Set the variable BASE_URL in GitHub to a public address' : ''}.</li>
            <li>To see a result here, download <code>test-report</code> from the run in GitHub and import <code>{language !== 'playwright-python' ? 'results.json' : 'junit.xml'}</code>.</li>
          </ol>
        )}
        <div className="flex flex-wrap gap-2">
          <label className={`${SECONDARY} cursor-pointer has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-blue-600`}><Upload className="h-3.5 w-3.5" />Import report
            <input type="file" accept=".json,.xml" className="sr-only" onChange={(e) => { void importReport(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
          {/^(https:\/\/|git@)github\.com[/:]/.test(status?.git?.remote ?? '') && <a className={SECONDARY} target="_blank" rel="noreferrer" href={`https://github.com/${status!.git!.remote.replace(/^(https:\/\/|git@)github\.com[/:]/, '').replace(/\.git$/, '')}/actions`}><ExternalLink className="h-3.5 w-3.5" />Open GitHub Actions</a>}
        </div>
      </section>
    </div>
  );
}

/** The team's own config decides the address and the browsers, so a run only names which of its setups to use. */
export function existingRunInfo(existing: NonNullable<ProjectAutomationWorkspace['existing']>, setup: string, headed: boolean) {
  const browser: AutomationBrowser = /firefox/i.test(setup) ? 'Firefox' : /webkit|safari|iphone|ipad/i.test(setup) ? 'WebKit' : 'Chromium';
  return { mode: 'real-local' as const, environmentName: setup ? `Your framework (${setup})` : 'Your framework', baseUrl: existing.baseUrl, browser, headless: !headed, selfHeal: false };
}

export function SetupChoice({ projects, value, onChange }: { projects: string[]; value: string; onChange: (name: string) => void }) {
  return (
    <label>Browser setup
      <select className={`${FIELD} mt-1`} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">All in your config ({projects.length})</option>
        {projects.map((p) => <option key={p} value={p}>{p}</option>)}
      </select>
    </label>
  );
}

export function TestLogin({ projectId, names, folder, onSaved }: { projectId: string; names: string[]; folder: string; onSaved: () => Promise<void> }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const save = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await saveTestSettings(projectId, folder, values);
      await onSaved();
    } catch (err) {
      setError(messageOf(err));
    }
  };
  return (
    <form className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs" onSubmit={(e) => void save(e)} autoComplete="off">
      <p className="text-slate-700">These tests can’t run without the values below. Enter them once: logins are saved in Test Data on this computer, and the AI Tester uses them too.</p>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        {names.map((n) => (
          <label key={n} className="min-w-48 flex-1 font-medium text-slate-700">{n}
            <input className={`${FIELD} mt-1`} type={/PASS|SECRET|TOKEN|KEY|PIN/.test(n) ? 'password' : 'text'} autoComplete="new-password" value={values[n] ?? ''} onChange={(e) => setValues({ ...values, [n]: e.target.value })} />
          </label>
        ))}
        <button type="submit" className={SECONDARY} disabled={!names.some((n) => values[n])}>Save</button>
      </div>
      {error && <p role="alert" className="mt-2 text-red-700">{error}</p>}
    </form>
  );
}

function RunResults({ run, screenshots, onOpenHealing }: { run: AutomationRunRecord; screenshots: Record<string, string>; onOpenHealing: () => void }) {
  const [only, setOnly] = useState<'' | keyof typeof LABEL>('');
  const order = { Fail: 0, Healed: 1, Pass: 2, Skipped: 3 };
  const list = run.results.filter((r) => !only || r.status === only).sort((a, b) => order[a.status] - order[b.status]);
  const counts = { Pass: run.passed, Healed: run.healed, Fail: run.failed, Skipped: run.skipped };
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 px-5 py-3 text-xs">
        {(Object.keys(LABEL) as Array<keyof typeof LABEL>).map((s) => (
          <button key={s} type="button" aria-pressed={only === s} disabled={!counts[s]} onClick={() => setOnly(only === s ? '' : s)} className={`rounded-full border px-2.5 py-1 font-medium disabled:opacity-50 ${only === s ? 'border-slate-900' : 'border-slate-200 hover:border-slate-400'} ${COLOR[s]}`}>{counts[s]} {LABEL[s].toLowerCase()}</button>
        ))}
        <span className="text-slate-500">{run.name}, {run.browser}, {seconds(run.totalDurationMs)}</span>
        {run.healed > 0 && <button type="button" className="font-semibold text-blue-700 hover:underline" onClick={onOpenHealing}>Review healed locators</button>}
      </div>
      <ul className="divide-y divide-slate-100 border-t border-slate-200">
        {list.map((r, i) => {
          const shot = r.key ? screenshots[r.key] : Object.entries(screenshots).find(([key]) => r.testCaseId && key.startsWith(`${r.filePath}|${r.testCaseId}:`))?.[1];
          return (
            <li key={`${r.filePath}|${r.testCaseId}|${i}`} className="px-5 py-2.5 text-xs">
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0"><span className={`inline-block w-14 font-semibold ${COLOR[r.status]}`}>{LABEL[r.status]}</span> <span className="font-mono text-slate-500">{r.testCaseId}</span> <span className="text-slate-900">{r.title}</span> <span className="text-slate-500">{r.moduleName}</span></span>
                {r.status !== 'Skipped' && <span className="shrink-0 tabular-nums text-slate-500">{seconds(r.durationMs)}</span>}
              </div>
              {(r.errorMessage || r.logs.length > 0) && (
                <details className="mt-1 pl-14" open={r.status === 'Fail'}>
                  <summary className="cursor-pointer text-slate-500">Details</summary>
                  {r.errorMessage && <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-red-50 p-2 font-mono text-[11px] text-red-900">{r.errorMessage}</pre>}
                  {r.logs.map((l) => <p key={l} className="mt-1 break-all font-mono text-[11px] text-blue-900">{l}</p>)}
                  {shot && <img src={shot} alt={`Screen when ${r.testCaseId || r.title} failed`} className="mt-2 max-h-80 rounded border border-slate-200" />}
                </details>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

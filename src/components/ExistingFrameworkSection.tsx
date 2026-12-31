import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Code2, FolderInput, Loader2, RefreshCw, Sparkles } from 'lucide-react';
import { readExisting, writeScenarios, type ExistingScan } from '../services/automationProjectApi';
import { isRunning, useAutomationRun } from '../services/automationRunStore';
import type { QAProject } from '../types/qa';
import { buildSafeVsCodeUri } from '../utils/automationWorkspace';
import { acceptChanges, addScenarios, compareTests, disconnectExisting, withoutScenario, type ChangeKind, type TestChange } from '../utils/framework/existing';
import { CARD, FIELD, messageOf, PRIMARY, SECONDARY } from './AutomationStudioView';

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const KINDS: Array<[ChangeKind, string]> = [['new', 'New'], ['changed', 'Changed'], ['renamed', 'Renamed or moved'], ['removed', 'No longer in the code']];

interface Props {
  project: QAProject;
  onUpdateProject: (updater: (project: QAProject) => QAProject) => void;
  onOpenCases: () => void;
}

/** Imports the team's own Playwright project and keeps the test cases in line with its code. */
export function ExistingFrameworkSection({ project, onUpdateProject, onOpenCases }: Props) {
  const existing = project.automationWorkspace?.existing;
  const [open, setOpen] = useState(false);
  const [folder, setFolder] = useState(existing?.folder ?? '');
  const [scan, setScan] = useState<ExistingScan | null>(null);
  const [busy, setBusy] = useState('');
  const section = useRef<HTMLElement>(null);
  const [notice, setNotice] = useState<{ text: string; bad?: boolean } | null>(null);
  const running = isRunning(useAutomationRun().run);
  const waiting = existing ? withoutScenario(project) : [];
  const vsCode = existing ? buildSafeVsCodeUri(existing.folder) : null;

  const act = async (name: string, work: () => Promise<string | null>) => {
    setBusy(name);
    setNotice(null);
    try {
      const text = await work();
      if (text) setNotice({ text });
    } catch (err) {
      setNotice({ text: messageOf(err), bad: true });
    } finally {
      setBusy('');
    }
  };

  const read = (from: string) => act('read', async () => {
    setScan(null);
    const found = await readExisting(from);
    const changes = compareTests(project, found);
    if (existing && !changes.length) {
      // Locators can change while the steps stay the same
      onUpdateProject((p) => acceptChanges(p, found, []));
      return `No test changed. ${count(found.tests.length, 'test')} checked, and the locators are up to date.`;
    }
    setScan(found);
    return null;
  });

  const accept = (chosen: TestChange[]) => {
    onUpdateProject((p) => acceptChanges(p, scan!, chosen));
    const n = (kind: ChangeKind) => chosen.filter((c) => c.kind === kind).length;
    const parts = [n('new') && `${n('new')} imported`, n('changed') && `${n('changed')} updated`, n('renamed') && `${n('renamed')} renamed`, n('removed') && `${n('removed')} unlinked`].filter(Boolean);
    setNotice({ text: `Done: ${parts.join(', ') || 'locators updated'}.` });
    setScan(null);
    setOpen(false);
    // The long list is gone now, and the confirmation is at the top
    requestAnimationFrame(() => section.current?.scrollIntoView({ block: 'center' }));
  };

  const scenarios = () => act('scenarios', async () => {
    let made = 0;
    for (let at = 0; at < waiting.length; at += 80) {
      const written = await writeScenarios(waiting.slice(at, at + 80), (project.customRequirements ?? []).map((r) => ({ id: r.id, title: r.title })));
      onUpdateProject((p) => addScenarios(p, written));
      made += written.filter((s) => !s.existingId).length;
    }
    return made ? `${count(made, 'test scenario')} written. They are drafts: review them under Test Scenarios.` : 'No new test scenario was needed.';
  });

  if (!existing && !open) {
    return (
      <section aria-labelledby="existing-heading" className={`${CARD} flex flex-wrap items-center justify-between gap-3 p-5`}>
        <div>
          <h2 id="existing-heading" className="text-sm font-semibold text-slate-900">Already have Playwright tests?</h2>
          <p className="mt-0.5 text-xs text-slate-500">Import them as test cases with their steps and locators, and run them from here. Your code is not changed.</p>
        </div>
        <button type="button" className={SECONDARY} onClick={() => setOpen(true)}><FolderInput className="h-3.5 w-3.5" />Use an existing framework</button>
      </section>
    );
  }

  return (
    <section ref={section} aria-labelledby="existing-heading" className={`${CARD} overflow-hidden`}>
      <div className="space-y-3 p-5 text-xs text-slate-600">
        <h2 id="existing-heading" className="text-sm font-semibold text-slate-900">Your existing framework</h2>
        {existing ? (
          <>
            <p>
              <span className="break-all font-mono text-slate-900">{existing.folder}</span>
              <span className="block">{count(existing.tests, 'test')} linked, checked {new Date(existing.checkedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}. Your code owns these tests: change them there, then check for changes. New tests from the AI Tester go into <span className="font-mono">testweave/</span> in this folder.</span>
            </p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={PRIMARY} disabled={Boolean(busy) || running} onClick={() => void read(existing.folder)}>{busy === 'read' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}Check for changes</button>
              {vsCode && <a className={SECONDARY} href={vsCode}><Code2 className="h-3.5 w-3.5" />Open in VS Code</a>}
              <button type="button" className={SECONDARY} onClick={onOpenCases}>Open test cases</button>
              <button type="button" className={SECONDARY} disabled={Boolean(busy) || running} onClick={() => { if (window.confirm('Disconnect this framework? The test cases stay in TestWeave but can’t run any more. Your code is not changed.')) { onUpdateProject(disconnectExisting); setScan(null); setNotice(null); } }}>Disconnect</button>
            </div>
            {existing.seesOwn && <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">Your playwright.config also covers the <span className="font-mono">testweave/</span> folder. If you add AI Tester tests, put <span className="font-mono">testIgnore: '**/testweave/**'</span> in your config, so that your own runs leave them out.</p>}
            {waiting.length > 0 && !scan && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3">
                <p className="min-w-60 flex-1">{count(waiting.length, 'imported test case')} without a test scenario. AI can write drafts from the titles and steps. Typed values and passwords are not sent.</p>
                <button type="button" className={SECONDARY} disabled={Boolean(busy)} onClick={() => void scenarios()}>{busy === 'scenarios' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}Write scenarios with AI</button>
              </div>
            )}
          </>
        ) : (
          <form className="space-y-2" onSubmit={(e: FormEvent) => { e.preventDefault(); void read(folder.trim()); }}>
            <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-64 flex-1 font-medium text-slate-700">Folder of your Playwright project, on this computer
                <input className={`${FIELD} mt-1 font-mono`} required autoFocus spellCheck={false} value={folder} placeholder="~/code/my-app-e2e" onChange={(e) => setFolder(e.target.value)} />
              </label>
              <button type="submit" className={PRIMARY} disabled={Boolean(busy) || running}>{busy === 'read' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{busy === 'read' ? 'Reading…' : 'Read tests'}</button>
              <button type="button" className={SECONDARY} disabled={Boolean(busy)} onClick={() => { setOpen(false); setScan(null); setNotice(null); }}>Cancel</button>
            </div>
            <p>TypeScript or JavaScript. Playwright lists the tests, which loads the project’s own code, so only use a project you trust. No test is run and no AI is used.</p>
          </form>
        )}
        {notice && <p role={notice.bad ? 'alert' : 'status'} className={`whitespace-pre-line ${notice.bad ? 'text-red-700' : 'text-emerald-700'}`}>{notice.text}</p>}
      </div>
      {scan && <Review key={scan.folder + scan.tests.length} project={project} scan={scan} first={!existing} onAccept={accept} onCancel={() => setScan(null)} />}
    </section>
  );
}

function Review({ project, scan, first, onAccept, onCancel }: { project: QAProject; scan: ExistingScan; first: boolean; onAccept: (chosen: TestChange[]) => void; onCancel: () => void }) {
  const changes = useMemo(() => compareTests(project, scan), [project, scan]);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  useEffect(() => setChosen(new Set(changes.filter((c) => c.chosen).map((c) => c.id))), [changes]);
  const [shown, setShown] = useState('');
  const partly = changes.filter((c) => c.test?.unread.length);
  const locators = scan.pages.reduce((n, p) => n + p.locators.length, 0);
  const toggle = (ids: string[], on: boolean) => setChosen((old) => { const next = new Set(old); ids.forEach((id) => (on ? next.add(id) : next.delete(id))); return next; });
  const picked = changes.filter((c) => chosen.has(c.id));

  return (
    <div className="border-t border-slate-200">
      <div className="space-y-1 bg-slate-50 px-5 py-3 text-xs text-slate-600">
        <p className="text-sm font-medium text-slate-900">Found {count(scan.tests.length, 'test')}, {count(scan.pages.length, 'page')} and {count(locators, 'locator')}.</p>
        {partly.length > 0 && <p>{count(partly.length, 'test')} could not be read completely, marked below. Run {partly.length === 1 ? 'it' : 'them'} once after the import: when {partly.length === 1 ? 'it passes' : 'they pass'}, the missing steps are filled in.</p>}
        {scan.errors.length > 0 && <p role="alert" className="whitespace-pre-line text-red-700">Playwright reported a problem, so some tests may be missing: {scan.errors[0]}</p>}
      </div>
      <div className="max-h-[480px] overflow-y-auto">
        {KINDS.map(([kind, label]) => {
          const list = changes.filter((c) => c.kind === kind);
          const files = [...new Set(list.map((c) => c.file))];
          if (!list.length) return null;
          return (
            <div key={kind}>
              {!first && <h3 className="border-t border-slate-200 px-5 pt-3 text-xs font-semibold text-slate-900">{label} ({list.length})</h3>}
              {files.map((file) => {
                const mine = list.filter((c) => c.file === file);
                const ids = mine.map((c) => c.id);
                return (
                  <fieldset key={file} className="border-t border-slate-100 px-5 py-2.5 text-xs">
                    <legend className="contents">
                      <label className="flex items-center gap-2 font-mono text-slate-700"><input type="checkbox" checked={ids.every((id) => chosen.has(id))} onChange={(e) => toggle(ids, e.target.checked)} />{file}</label>
                    </legend>
                    <ul className="mt-1.5 space-y-1.5 pl-6">
                      {mine.map((c) => (
                        <li key={c.id}>
                          <div className="flex items-start gap-2">
                            <input type="checkbox" className="mt-0.5" aria-label={c.title} checked={chosen.has(c.id)} onChange={(e) => toggle([c.id], e.target.checked)} />
                            <span className="min-w-0">
                              {c.test ? <button type="button" aria-expanded={shown === c.id} className="text-left text-slate-900 hover:underline" onClick={() => setShown(shown === c.id ? '' : c.id)}>{c.title}</button> : <span className="text-slate-900">{c.title}</span>}
                              {c.note && <span className="block text-slate-500">{c.note}</span>}
                              {c.test && c.test.unread.length > 0 && <span className="block text-amber-800">Partly read: {c.test.unread.join('. ')}</span>}
                            </span>
                          </div>
                          {shown === c.id && c.test && (
                            <ol className="mt-1.5 list-decimal space-y-0.5 rounded-lg bg-slate-50 py-2 pl-9 pr-3 text-slate-700">
                              {c.test.steps.map((s, i) => <li key={i}>{s.check ? <><span className="font-medium text-emerald-800">Check:</span> {s.text}</> : s.text}</li>)}
                            </ol>
                          )}
                        </li>
                      ))}
                    </ul>
                  </fieldset>
                );
              })}
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 px-5 py-3">
        <button type="button" className={PRIMARY} disabled={!picked.length} onClick={() => onAccept(picked)}>{first ? `Import ${count(picked.length, 'test')}` : `Accept ${count(picked.length, 'change')}`}</button>
        <button type="button" className={SECONDARY} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

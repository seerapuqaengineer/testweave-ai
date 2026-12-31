import { ArrowRight, CheckCircle2 } from 'lucide-react';
import { isBugActive, type QAProject, type TestRun } from '../types/qa';
import { automatedCount, realHeals } from '../utils/framework/results';
import { latestResults } from '../utils/latestResults';
import { casesWithScenario } from '../utils/scenarioLinks';
import type { AutomationSubTab } from './AutomationStudioView';

interface DashboardViewProps {
  project: QAProject;
  onOpenView: (view: 'cases' | 'runs' | 'bugs' | 'reports') => void;
  onOpenRun: (runId: string) => void;
  onOpenAutomation: (tab: AutomationSubTab) => void;
  onStartAiTester: () => void;
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function runCounts(run: TestRun) {
  const of = (...statuses: string[]) => run.entries.filter((e) => statuses.includes(e.status)).length;
  return { passed: of('Pass'), failed: of('Fail'), blocked: of('Blocked', 'Retest'), notRun: of('Not Run') };
}

export function DashboardView({ project, onOpenView, onOpenRun, onOpenAutomation, onStartAiTester }: DashboardViewProps) {
  const cases = project.suites.flatMap((s) => s.testCases.map((tc) => `${s.id}::${tc.id}`));
  const results = latestResults(project);
  // Runs can still mention deleted cases, so count from the cases that exist
  const found = cases.flatMap((key) => results.get(key) ?? []);
  const passed = found.filter((r) => r.status === 'Pass').length;
  const failed = found.filter((r) => r.status === 'Fail');
  const blocked = found.length - passed - failed.length;
  const notRun = cases.length - found.length;

  const linked = casesWithScenario(project);
  const automated = automatedCount(project).automated;
  const heals = project.automationWorkspace ? realHeals(project.automationWorkspace).filter((h) => h.status === 'Pending').length : 0;
  const bugs = (project.bugs ?? []).filter((b) => isBugActive(b.status));
  const serious = bugs.filter((b) => b.severity === 'Critical' || b.severity === 'High').length;
  const runs = [...project.testRuns].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()).slice(0, 5);

  const tiles = [
    {
      label: 'Latest results',
      value: found.length ? `${passed} of ${cases.length} passed` : 'Not run yet',
      detail: [failed.length && `${failed.length} failed`, blocked && `${blocked} blocked or to retest`, notRun && found.length && `${notRun} not run`].filter(Boolean).join(' · ')
        || (found.length ? 'Every test case passed' : 'Results appear after the first run'),
      tone: failed.length ? 'text-red-700' : found.length && passed === cases.length ? 'text-emerald-700' : 'text-slate-900',
      open: () => onOpenView('reports'),
    },
    { label: 'Test cases', value: String(cases.length), detail: `${linked} linked to a test scenario`, tone: 'text-slate-900', open: () => onOpenView('cases') },
    { label: 'Automated tests', value: String(automated), detail: `${cases.length - automated} without code`, tone: 'text-slate-900', open: () => onOpenAutomation('framework') },
    { label: 'Open bugs', value: String(bugs.length), detail: `${serious} critical or high`, tone: serious ? 'text-red-700' : 'text-slate-900', open: () => onOpenView('bugs') },
  ];

  const next: { text: string; action: string; open: () => void }[] = [];
  if (!cases.length) next.push({ text: 'There are no test cases yet. The AI Tester can write them while it tests your application.', action: 'Start AI Tester', open: onStartAiTester });
  if (failed.length) next.push({ text: `${count(failed.length, 'test case')} failed in the latest result.`, action: 'See results', open: () => (failed.every((r) => r.runId === failed[0].runId) ? onOpenRun(failed[0].runId) : onOpenView('reports')) });
  if (blocked) next.push({ text: `${count(blocked, 'test case')} blocked or waiting for a retest.`, action: 'Open Test Runs', open: () => onOpenView('runs') });
  if (heals) next.push({ text: `${count(heals, 'locator')} changed in your application and can be repaired.`, action: 'Review', open: () => onOpenAutomation('self-healing') });
  if (notRun) next.push({ text: `${count(notRun, 'test case')} never run.`, action: 'Open Test Runs', open: () => onOpenView('runs') });
  if (cases.length > linked) next.push({ text: `${count(cases.length - linked, 'test case')} not linked to a test scenario.`, action: 'Open Test Cases', open: () => onOpenView('cases') });

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">{project.name} Dashboard</h1>

        <section aria-label="Project summary" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {tiles.map((t) => (
            <button key={t.label} type="button" onClick={t.open} className="rounded-xl border border-slate-200 bg-white p-5 text-left transition-colors hover:border-blue-300">
              <span className="block text-xs font-medium text-slate-500">{t.label}</span>
              <span className={`mt-1.5 block font-display text-2xl font-bold tabular-nums ${t.tone}`}>{t.value}</span>
              <span className="mt-2 block text-xs text-slate-500">{t.detail}</span>
            </button>
          ))}
        </section>

        <section aria-labelledby="next-heading" className="rounded-xl border border-slate-200 bg-white">
          <h2 id="next-heading" className="border-b border-slate-200 px-5 py-3.5 font-display text-sm font-semibold text-slate-900">What to do next</h2>
          {next.length ? (
            <ul className="divide-y divide-slate-100">
              {next.map((n) => (
                <li key={n.text} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm text-slate-700">
                  <span>{n.text}</span>
                  <button type="button" onClick={n.open} className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-blue-700 hover:underline">
                    {n.action} <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="flex items-center gap-2 px-5 py-4 text-sm text-slate-600"><CheckCircle2 className="h-4 w-4 text-emerald-700" /> Every test case is linked and passed.</p>
          )}
        </section>

        {runs.length > 0 && (
          <section aria-labelledby="runs-heading" className="rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <h2 id="runs-heading" className="font-display text-sm font-semibold text-slate-900">Latest test runs</h2>
              <button type="button" onClick={() => onOpenView('runs')} className="text-xs font-semibold text-blue-700 hover:underline">All test runs</button>
            </div>
            <ul className="divide-y divide-slate-100">
              {runs.map((run) => {
                const c = runCounts(run);
                return (
                  <li key={run.id}>
                    <button type="button" onClick={() => onOpenRun(run.id)} className="flex w-full flex-wrap items-center justify-between gap-x-6 gap-y-1 px-5 py-3 text-left hover:bg-slate-50">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-slate-900">{run.name}</span>
                        <span className="block text-xs text-slate-500">{run.id} · {run.environment} · {run.status} · {new Date(run.updatedAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}</span>
                      </span>
                      <span className="flex gap-3 text-xs tabular-nums">
                        <span className="text-emerald-700">{c.passed} passed</span>
                        {c.failed > 0 && <span className="text-red-700">{c.failed} failed</span>}
                        {c.blocked > 0 && <span className="text-amber-700">{c.blocked} blocked</span>}
                        {c.notRun > 0 && <span className="text-slate-500">{c.notRun} not run</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

/** Brings the results of a real test run back to the test cases, and repaired locators back to the App Map. */
import type {
  AutomationBrowser, AutomationRunRecord, AutomationScenarioResult, ProjectAutomationWorkspace, QAProject, SelfHealEvent, TestCaseRef, TestRun, TestRunEntry,
} from '../../types/qa';
import type { ReportResult } from '../../services/automationProjectApi';
import { upsertFailureBugs } from '../bugDeduplication';
import { addRecordedSteps, linkedTests } from './existing';
import { buildModel } from './model';
import { languageOf, locatorOf, type FrameworkBuild, type FrameworkTest } from './index';

/** Earlier versions of the studio made up results and repairs. Only what a real run reported is shown. */
export const realRuns = (ws: ProjectAutomationWorkspace | undefined): AutomationRunRecord[] =>
  (ws?.runs ?? []).filter((r) => r.executionMode === 'real-local' || r.executionMode === 'real-ci-import');
export const realHeals = (ws: ProjectAutomationWorkspace | undefined): SelfHealEvent[] => (ws?.healEvents ?? []).filter((h) => h.confidence === undefined);

/** Test cases that have code in the generated project, out of all of them. */
export function automatedCount(project: QAProject): { automated: number; total: number } {
  return {
    automated: buildModel(project).suites.reduce((n, s) => n + s.tests.filter((t) => !t.todo).length, 0) + linkedTests(project).length,
    total: project.suites.reduce((n, s) => n + s.testCases.length, 0),
  };
}

export interface RunInfo {
  mode: 'real-local' | 'real-ci-import';
  environmentName: string;
  baseUrl: string;
  browser: AutomationBrowser;
  headless: boolean;
  selfHeal: boolean;
  startedAt: string;
  finishedAt: string;
}

export interface RunTarget { testRunId: string; cases: TestCaseRef[]; reportBugs: boolean }

/** Test Runs once let AI write results without opening a browser. Real runs log differently or not at all. */
export const isInventedEntry = (e: TestRunEntry) => e.executionSource === 'AI Playwright' && Boolean(e.automationLogs?.length) && !/^(PASS|FAIL|DONE) /.test(e.automationLogs![0]);

/** Reports name a test in slightly different ways: "tests.test_login", "login.spec.ts", "test_x[chromium]", "Suite › TC-001: ...". */
export function matchTest(tests: FrameworkTest[], result: { file: string; title: string; key?: string; groups?: string[] }): FrameworkTest | undefined {
  if (result.key) return tests.find((t) => t.key === result.key);
  const base = (p: string) => (/\.([jt]s|py)$/.test(p) ? p : `${p.replace(/\./g, '/')}.py`).split('/').pop()!;
  const title = [...(result.groups ?? []), result.title].join(' › ').replace(/\s+/g, ' ').trim();
  const named = tests.filter((t) => title === t.name || title.endsWith(` › ${t.name}`) || (t.file.endsWith('.py') && title.replace(/\[[^\]]*\]$/, '') === t.name));
  // JUnit puts the Playwright file name in the class name, which older reports leave out
  return named.find((t) => t.file === result.file || t.file.endsWith(`/${result.file}`)) ?? named.find((t) => base(t.file) === base(result.file)) ?? (/\.([jt]s|py)$|^tests\./.test(result.file) || named.length !== 1 ? undefined : named[0]);
}

/** Some reports list a test once for each browser. It failed when it failed in one of them. */
export function onePerTest(tests: FrameworkTest[], results: ReportResult[]): ReportResult[] {
  const rank = { Fail: 0, Pass: 1, Skipped: 2 };
  const kept = new Map<unknown, ReportResult>();
  for (const r of results) {
    const id = matchTest(tests, r) ?? r;
    const old = kept.get(id);
    if (!old || rank[r.status] < rank[old.status]) kept.set(id, r);
  }
  return [...kept.values()];
}

const nextId = (ids: string[], prefix: string) => `${prefix}-${String(Math.max(0, ...ids.map((x) => Number(/(\d+)$/.exec(x)?.[1] ?? 0))) + 1).padStart(3, '0')}`;

const environmentOf = (name: string): TestRun['environment'] => (/live|prod/i.test(name) ? 'Production' : /stag/i.test(name) ? 'Staging' : /uat/i.test(name) ? 'UAT' : 'QA');

/** Saves one real run in the studio and in Test Runs. */
export function addFrameworkRun(project: QAProject, build: FrameworkBuild, results: ReportResult[], info: RunInfo, target?: RunTarget | null): QAProject {
  const ws = project.automationWorkspace;
  if (!ws) return project;
  const now = new Date().toISOString();
  const runId = nextId(ws.runs.map((r) => r.id), 'AR');
  const heals = [...ws.healEvents];
  const entries: TestRunEntry[] = [];

  const tests = [...build.tests, ...linkedTests(project)];
  const scenarios = results.map((r): AutomationScenarioResult => {
    const test = matchTest(tests, r);
    const healed = r.healed ?? [];
    for (const h of healed) {
      const locatorId = locatorOf(build.model, h.page, h.selector);
      if (heals.some((e) => e.confidence === undefined && e.status !== 'Applied' && e.brokenSelector === h.selector && e.healedSelector === h.healed && e.locatorId === locatorId)) continue;
      heals.unshift({
        id: `heal-${crypto.randomUUID().slice(0, 8)}`, runId, testCaseId: test?.caseId ?? r.title, filePath: r.file, stepDescription: h.name,
        brokenSelector: h.selector, healedSelector: h.healed, fallbackSelectors: [], rootCause: `Found on ${h.page.replace(/Page$/, '')}`, status: 'Pending', createdAt: now, locatorId,
      });
    }
    // A repaired locator does not make a failed test pass
    const status = r.status === 'Pass' && healed.length ? 'Healed' : r.status;
    if (test && status !== 'Skipped') {
      const tc = project.suites.find((s) => s.id === test.suiteId)?.testCases.find((t) => t.id === test.caseId);
      const passed = status !== 'Fail';
      entries.push({
        suiteId: test.suiteId, testCaseId: test.caseId, status: passed ? 'Pass' : 'Fail', executionSource: 'AI Playwright',
        actualResult: passed ? 'All automated checks passed.' : r.errorMessage ?? 'The automated test failed.',
        defectId: '', notes: `Automated run ${runId}${info.baseUrl ? ` on ${info.baseUrl}` : ''}`, completedSteps: passed ? (tc?.steps.map((_, i) => i) ?? []) : [], durationMs: r.durationMs, executedAt: info.finishedAt,
        ...(healed.length ? { healedSelectorNote: healed.map((h) => `${h.name}: ${h.selector} → ${h.healed}`).join('\n') } : {}),
      });
    }
    return {
      testCaseId: test?.caseId ?? '', title: test?.title ?? r.title, moduleName: test?.suiteTitle ?? '', filePath: r.file,
      status, durationMs: r.durationMs, errorMessage: r.errorMessage, logs: healed.map((h) => `Healed ${h.name}: ${h.selector} → ${h.healed}`),
      ...(r.key ? { key: r.key } : {}),
    };
  });

  const count = (s: AutomationScenarioResult['status']) => scenarios.filter((x) => x.status === s).length;
  const from = info.mode === 'real-local' ? 'This computer' : 'Imported report';
  const run: AutomationRunRecord = {
    id: runId, name: `${from}, ${info.environmentName}`, framework: languageOf(ws.framework), environmentName: info.environmentName, baseUrl: info.baseUrl,
    browser: info.browser, viewport: '1280x800', headless: info.headless, buildVersion: project.releaseVersion, triggeredBy: from, selfHealingEnabled: info.selfHeal,
    executionMode: info.mode, startedAt: info.startedAt, completedAt: info.finishedAt,
    totalDurationMs: Math.max(0, new Date(info.finishedAt).getTime() - new Date(info.startedAt).getTime()),
    passed: count('Pass'), failed: count('Fail'), healed: count('Healed'), skipped: count('Skipped'), results: scenarios,
  };
  const testRun: TestRun = {
    id: nextId(project.testRuns.map((r) => r.id), 'TR'), name: `Automated tests, ${new Date(info.finishedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`,
    executionMode: 'AI Playwright', executionEngine: info.mode === 'real-local' ? 'playwright-local' : undefined, environment: environmentOf(info.environmentName), browser: info.browser,
    buildVersion: project.releaseVersion, assignee: 'Automation Studio', status: 'Completed', linkedAutomationRunId: runId, createdAt: info.startedAt, updatedAt: info.finishedAt, entries,
  };
  // The run may have been deleted while its tests were running; then the results get a run of their own
  const existing = target && project.testRuns.find((r) => r.id === target.testRunId);
  const saved = existing ? fillRun(project, existing, target, entries, info, runId) : { testRuns: entries.length ? [testRun, ...project.testRuns] : project.testRuns, bugs: project.bugs };
  return {
    ...addRecordedSteps(project, results), ...saved, updatedAt: now,
    automationWorkspace: { ...ws, runs: [run, ...ws.runs].slice(0, 100), healEvents: heals, updatedAt: now },
  };
}

/** Writes the results into a test run the tester made, and reports bugs when asked to. */
function fillRun(project: QAProject, run: TestRun, target: RunTarget, results: TestRunEntry[], info: RunInfo, automationRunId: string): Pick<QAProject, 'testRuns' | 'bugs'> {
  const key = (x: TestCaseRef) => `${x.suiteId}::${x.testCaseId}`;
  const chosen = new Set(target.cases.map(key));
  const byCase = new Map(results.filter((e) => chosen.has(key(e))).map((e) => [key(e), e]));
  const failures = target.reportBugs ? [...byCase.values()].filter((e) => e.status === 'Fail') : [];
  const merged = upsertFailureBugs(project.bugs ?? [], failures.flatMap((e) => {
    const suite = project.suites.find((s) => s.id === e.suiteId);
    const tc = suite?.testCases.find((t) => t.id === e.testCaseId);
    if (!suite || !tc) return [];
    return [{
      key: key(e),
      draft: {
        title: `${tc.id} failed: ${tc.title}`, summary: e.actualResult, severity: tc.severity, priority: tc.priority, executionSource: 'AI Playwright' as const,
        environment: info.environmentName, buildVersion: run.buildVersion, runId: run.id, runName: run.name, suiteId: suite.id, suiteTitle: suite.suiteTitle,
        testCaseId: tc.id, testCaseTitle: tc.title, stepsToReproduce: tc.steps, expectedResult: tc.expectedResults.join('; '), actualResult: e.actualResult, requirementIds: tc.requirementIds,
      },
    }];
  }), info.finishedAt);
  const entries = run.entries.map((old) => {
    const e = byCase.get(key(old));
    if (!e) return old;
    const bugId = merged.bugIdByKey.get(key(old));
    return { ...e, notes: old.notes || e.notes, defectId: bugId ?? old.defectId, linkedBugIds: [...new Set([...(old.linkedBugIds ?? []), ...(bugId ? [bugId] : [])])] };
  });
  const next: TestRun = {
    ...run, entries, browser: info.browser, linkedAutomationRunId: automationRunId, updatedAt: info.finishedAt,
    executionMode: entries.some((e) => e.executionSource === 'Manual') ? 'Hybrid' : 'AI Playwright',
    status: entries.every((e) => e.status !== 'Not Run') ? 'Completed' : 'In Progress',
  };
  return { testRuns: project.testRuns.map((r) => (r.id === run.id ? next : r)), bugs: failures.length ? merged.mergedBugs : project.bugs };
}

/** Puts an approved locator into the App Map, where every test gets it from. */
export function applyHeal(project: QAProject, event: SelfHealEvent): QAProject {
  const ws = project.automationWorkspace;
  if (!ws) return project;
  const now = new Date().toISOString();
  return {
    ...project, updatedAt: now,
    appDiscovery: project.appDiscovery && {
      ...project.appDiscovery,
      pages: project.appDiscovery.pages.map((p) => ({
        ...p,
        locators: p.locators.map((l) => ((event.locatorId ? l.id === event.locatorId : l.selector === event.brokenSelector)
          ? {
              ...l, selector: event.healedSelector, previousSelector: l.selector, verificationStatus: 'Verified' as const, lastHealedAt: now,
              fallbackSelectors: (l.fallbackSelectors ?? []).filter((s) => s !== event.healedSelector),
            }
          : l)),
      })),
    },
    automationWorkspace: { ...ws, healEvents: ws.healEvents.map((h) => (h.id === event.id ? { ...h, status: 'Applied' } : h)), updatedAt: now },
  };
}

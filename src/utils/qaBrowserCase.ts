/** Turns what happened in the AI Tester into the project's own pages, test cases and bug reports. */
import type { QaBrowserBug, QaBrowserPage, QaBrowserProblem, QaBrowserStep, QaCaseResult, QaCaseRun, QaReview } from '../services/qaBrowserStore';
import type {
  BugReport, DiscoveredApiEndpoint, DiscoveredAppPage, DiscoveredModule, FeatureSuite, ProjectAppDiscoveryState, ProjectRequirement, QAProject, StructuredStep, TestCase, TestPriority, TestRun, TestRunEntry,
} from '../types/qa';
import { createInitialAppDiscoveryState } from './appDiscovery';
import { frameworkBaseUrl } from './framework/model';
import { buildKnowledgeBaseFromProject } from './migrateProject';

export interface QaCaseDraft {
  title: string;
  moduleName: string;
  kind: 'functional' | 'api';
  steps: QaBrowserStep[];
  /** A UI check rather than a function */
  ui?: boolean;
  category?: TestCase['category'];
  priority?: TestPriority;
  requirementIds?: string[];
  /** For a case nobody has run yet. Its steps are recorded the first time it passes in the AI Tester. */
  manual?: { steps: string[]; expected: string[]; testData?: string[] };
}

/** What the tester kept from the review at the end of a session. */
export interface QaReviewSelection {
  requirements: ProjectRequirement[];
  rules: QaReview['rules'];
}

const id = (prefix: string) => `${prefix}-${crypto.randomUUID().slice(0, 8)}`;

export function moduleOf(route: string): string {
  const part = route.replace(/^\/?#!?/, '').split('/').find((p) => p && p !== ':id') ?? 'home';
  return part.replace(/\.\w+$/, '').replace(/[-_]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

/** Adds the browser's pages and API calls to what the project already knows. Nothing known is lost. */
export function mergeQaDiscovery(existing: ProjectAppDiscoveryState | undefined, pages: QaBrowserPage[], apis: DiscoveredApiEndpoint[], found: DiscoveredModule[] = []): ProjectAppDiscoveryState {
  const state = createInitialAppDiscoveryState(existing);
  const now = new Date().toISOString();
  const modules = new Map((state.modules ?? []).map((m) => [m.name.toLowerCase(), m]));
  for (const m of found) modules.set(m.name.toLowerCase(), m);
  const moduleFor = (route: string) => found.find((m) => m.routes.includes(route))?.name;
  // A name guessed from the address gives way to the real one. A name someone typed stays
  const nameOf = (route: string, old?: string) => (old && old !== moduleOf(route) ? old : moduleFor(route) ?? old ?? moduleOf(route));
  const incoming: DiscoveredAppPage[] = pages.map((p) => {
    const old = state.pages.find((x) => x.routePattern === p.route);
    const known = new Set((old?.locators ?? []).map((l) => l.selector));
    const seen = new Map(p.locators.map((l) => [l.selector, l]));
    return {
      id: old?.id ?? id('page'),
      routePattern: p.route,
      sampleUrl: p.url,
      title: p.title || p.route,
      moduleName: nameOf(p.route, old?.moduleName),
      depth: p.route.split('/').filter(Boolean).length,
      branchStatus: 'Discovered',
      skipByDefault: false,
      // Each selector was tested against the live page and matched exactly one element
      locators: [
        // Known ones keep their id: saved test cases point at it
        ...(old?.locators ?? []).map((l) => (seen.get(l.selector)?.fallbackSelectors?.length ? { ...l, fallbackSelectors: seen.get(l.selector)!.fallbackSelectors } : l)),
        ...p.locators.filter((l) => !known.has(l.selector)).map((l) => ({ ...l, verificationStatus: 'Verified' as const })),
      ],
      functions: old?.functions ?? [],
      observedStates: old?.observedStates ?? [],
      lastDiscoveredAt: now,
    };
  });
  const byKey = new Map((state.apiEndpoints ?? []).map((a) => [`${a.method} ${a.origin}${a.pathPattern}`, a]));
  for (const a of apis) {
    const key = `${a.method} ${a.origin}${a.pathPattern}`;
    const old = byKey.get(key);
    byKey.set(key, { ...a, id: old?.id ?? a.id, statuses: [...new Set([...(old?.statuses ?? []), ...a.statuses])] });
  }
  return { ...state, pages: [...state.pages.filter((p) => !incoming.some((n) => n.id === p.id)), ...incoming].sort((a, b) => a.routePattern.localeCompare(b.routePattern)), apiEndpoints: [...byKey.values()], modules: [...modules.values()], lastCrawledAt: now };
}

function relative(url: string, baseUrl: string): string {
  try {
    const u = new URL(url);
    return u.origin === new URL(baseUrl).origin ? `${u.pathname}${u.search}${u.hash}` : url;
  } catch {
    return url;
  }
}

/** The parts of the layout check that stay reliable in an automated run. */
const uiCheckCode = (phone: boolean) => [
  `await page.setViewportSize(${phone ? '{ width: 390, height: 844 }' : '{ width: 1280, height: 800 }'});`,
  `expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'The page must not scroll sideways').toBeLessThanOrEqual(2);`,
  `expect(await page.evaluate(() => [...document.images].filter((i) => i.currentSrc && i.complete && i.naturalWidth === 0).map((i) => i.currentSrc)), 'Images must load').toEqual([]);`,
  ...(phone ? ['await page.setViewportSize({ width: 1280, height: 800 });'] : []),
].join('\n    ');

/** Shown as the step's code. The test project writes its own version from the first line, in every language. */
const errorsCheckCode = (site: string) => [
  `// The page must load without errors on ${JSON.stringify(site)}`,
  '{',
  '  const problems: string[] = [];',
  "  page.on('pageerror', (e) => { problems.push(e.message); });",
  `  page.on('response', (r) => { if (r.status() >= 500 && new URL(r.url()).hostname.endsWith(${JSON.stringify(site)})) problems.push(r.status() + ' ' + r.url()); });`,
  '  await page.reload();',
  '  await page.waitForTimeout(1_000);',
  '  expect(problems).toEqual([]);',
  '}',
].join('\n');

/** The values a recorded test typed or chose, for the "Test data" of its test case. */
function typedValues(steps: QaBrowserStep[]): string {
  const lines = steps.filter((s) => (s.action === 'fill' || s.action === 'select') && s.value)
    .map((s) => `${s.locator?.label || s.route}: ${s.value!.replace(/\{\{(?:[A-Z0-9_]+_)?(USERNAME|PASSWORD)\}\}/g, (_, kind: string) => `saved test login (${kind.toLowerCase()})`)}`);
  return [...new Set(lines)].join('\n');
}

function toStructured(step: QaBrowserStep, startUrl: string, locatorId?: string): StructuredStep[] {
  const base = { id: id('st'), intent: step.text, locatorId, value: step.value };
  switch (step.action) {
    case 'navigate': return [{ ...base, action: 'navigate', value: relative(step.value ?? startUrl, startUrl) }];
    case 'click': case 'hover': case 'select': case 'check': case 'press': return [{ ...base, action: step.action }];
    case 'fill': return step.detail === 'submit'
      ? [{ ...base, action: 'fill' }, { id: id('st'), intent: 'Press Enter', action: 'press', value: 'Enter' }]
      : [{ ...base, action: 'fill' }];
    case 'waitForText': case 'text_visible': return [{ ...base, action: 'assertText' }];
    case 'url_contains': return [{ ...base, action: 'assertUrl' }];
    case 'element_visible': return [{ ...base, action: 'assertVisible' }];
    case 'text_absent': return [{ ...base, action: 'custom', customCodeByLang: { ts: `await expect(page.getByText(${JSON.stringify(step.value ?? '')}).filter({ visible: true })).toHaveCount(0);` } }];
    case 'ui_check': return [{ ...base, action: 'custom', customCodeByLang: { ts: uiCheckCode(step.value === 'phone') } }];
    case 'errors_check': return [{ ...base, value: undefined, action: 'custom', customCodeByLang: { ts: errorsCheckCode(step.value ?? new URL(startUrl).hostname) } }];
    case 'element_disabled': return step.locator ? [{ ...base, action: 'custom', customCodeByLang: { ts: `await expect(page.locator(${JSON.stringify(step.locator.selector)})).toBeDisabled();` } }] : [];
    case 'back': return [{ ...base, action: 'custom', customCodeByLang: { ts: 'await page.goBack();' } }];
    case 'apiRequest': return step.api
      ? [{ ...base, action: 'apiRequest', apiSpec: { method: step.api.method as 'GET', path: relative(step.api.url, startUrl), body: step.api.body, expectedStatus: step.api.status, loggedOut: step.api.loggedOut } }]
      : [];
    default: return [];
  }
}

/** The steps in the form the test project is written from. Adds locators the App Map does not have yet to `discovery`. */
function recordSteps(discovery: ProjectAppDiscoveryState, steps: QaBrowserStep[], codeBase: string, startUrl: string): StructuredStep[] {
  const locatorIdFor = (step: QaBrowserStep): string | undefined => {
    if (!step.locator) return undefined;
    const selector = step.locator.selector;
    // The same button can be on several pages, so look on the step's own page first
    const own = discovery.pages.find((p) => p.routePattern === step.route);
    const known = own?.locators.find((l) => l.selector === selector) ?? discovery.pages.flatMap((p) => p.locators).find((l) => l.selector === selector);
    if (known) return known.id;
    // Repeated controls ("Edit" in row 2) are only kept when a test uses them
    const page = own ?? discovery.pages[0];
    if (!page) return undefined;
    const added = { ...step.locator, id: id('loc'), verificationStatus: 'Verified' as const };
    discovery.pages = discovery.pages.map((p) => (p.id === page.id ? { ...p, locators: [...p.locators, added] } : p));
    return added.id;
  };
  // Short paths only when the generated project will use the same address; else full addresses
  const list = steps.flatMap((s) => toStructured(s, codeBase, locatorIdFor(s)));
  // A test that was cut out of a longer session still has to open its page
  if (!list.length || list[0].action === 'navigate' || list[0].action === 'apiRequest') return list;
  const route = steps[0].route.includes(':') ? relative(startUrl, codeBase) : new URL(steps[0].route, startUrl).toString();
  return [{ id: id('st'), intent: 'Open the page', action: 'navigate', value: relative(route, codeBase) }, ...list];
}

/** Adds one test case, and any pages and locators it needs, to the project. */
export function addCaseToProject(project: QAProject, draft: QaCaseDraft, pages: QaBrowserPage[], apis: DiscoveredApiEndpoint[], startUrl: string): { project: QAProject; suiteId: string; caseId: string } {
  const now = new Date().toISOString();
  const discovery = mergeQaDiscovery(project.appDiscovery, pages, apis);

  const codeBase = frameworkBaseUrl(project);
  const structuredSteps = recordSteps(discovery, draft.steps, codeBase, startUrl);
  const isCheck = (s: QaBrowserStep) => s.status !== 'info';
  const usesLogin = [...new Set(draft.steps.flatMap((s) => (`${s.value ?? ''} ${JSON.stringify(s.api?.body ?? '')}`).match(/\{\{[A-Z0-9_]+\}\}/g) ?? []))].map((v) => `TEST_${v.slice(2, -2)}`);
  const firstApi = draft.steps.find((s) => s.api)?.api;
  const numbers = project.suites.flatMap((s) => s.testCases).map((t) => Number(/(\d+)$/.exec(t.id)?.[1] ?? 0));
  const caseId = `TC-${String(Math.max(0, ...numbers) + 1).padStart(3, '0')}`;
  const testCase: TestCase = {
    id: caseId,
    title: draft.title,
    category: draft.kind === 'api' ? 'api' : draft.category ?? 'positive',
    testType: draft.kind === 'api' ? 'api' : draft.ui ? 'ui' : 'functional',
    suiteTags: ['regression'],
    priority: draft.priority ?? 'P1',
    severity: ({ P0: 'Critical', P1: 'High', P2: 'Medium', P3: 'Low' } as const)[draft.priority ?? 'P1'],
    reviewStatus: 'Draft',
    automationReadiness: 'Automate',
    requirementIds: draft.requirementIds ?? [],
    preconditions: usesLogin.length ? ['Uses a test login saved in Test Data.'] : [],
    testData: draft.manual?.testData?.join('\n') || typedValues(draft.steps) || (usesLogin.length ? 'Saved test login' : ''),
    steps: draft.manual?.steps ?? draft.steps.filter((s) => !isCheck(s)).map((s) => s.text),
    expectedResults: draft.manual?.expected ?? draft.steps.filter(isCheck).map((s) => s.text.replace(/^(Check|API): /, '')),
    structuredSteps,
    apiDetails: draft.kind === 'api' && firstApi ? { method: firstApi.method, endpoint: relative(firstApi.url, codeBase), payload: firstApi.body ? JSON.stringify(firstApi.body) : undefined, expectedStatus: String(firstApi.status) } : undefined,
    isCustom: true,
  };

  const name = `${draft.moduleName}${draft.kind === 'api' ? ' API' : ''}`;
  const title = `${name} · AI Tester`;
  // Names these suites were saved with before
  const titles = [title, `${name} · Smart Browser`, `${name} · QA Chat`];
  const existing = project.suites.find((s) => titles.includes(s.suiteTitle) && s.sourceType === 'exploration');
  const suite: FeatureSuite = existing
    ? { ...existing, updatedAt: now, testCases: [...existing.testCases, testCase] }
    : {
        id: id('suite'), suiteTitle: title, moduleName: draft.moduleName, featureSummary: `Recorded in the AI Tester on ${startUrl}`, requirement: draft.title,
        depth: 'standard', outputStyle: 'hybrid', createdAt: now, updatedAt: now, requirements: [], assumptions: [], riskAreas: [], testCases: [testCase], sourceType: 'exploration',
      };
  return {
    suiteId: suite.id,
    caseId,
    project: {
      ...project,
      updatedAt: now,
      appDiscovery: discovery,
      moduleFolders: [...new Set([...(project.moduleFolders ?? []), draft.moduleName])],
      suites: existing ? project.suites.map((s) => (s.id === suite.id ? suite : s)) : [suite, ...project.suites],
    },
  };
}

/** What the team wrote under App Rules, for the browser agent. Empty when there is nothing. */
export function appRulesText(project: QAProject): string {
  const kb = project.knowledgeBase;
  if (!kb) return '';
  const rules = kb.entries.filter((e) => e.enabled).slice(0, 40).map((e) => `- ${e.title}: ${e.content.slice(0, 300)}${e.routePattern ? ` (on ${e.routePattern})` : ''}`);
  return [kb.summary.trim() && `About the application: ${kb.summary.trim().slice(0, 600)}`, ...rules].filter(Boolean).join('\n');
}

const loginKeys = (tc: TestCase) => [...new Set([...JSON.stringify([tc.steps, tc.structuredSteps ?? []]).matchAll(/\{\{(?:([A-Z0-9_]+)_)?PASSWORD\}\}/g)].map((m) => m[1] ?? ''))];

/** The message that makes the browser agent run one saved test case. */
export function caseRun(project: QAProject, suiteId: string, tc: TestCase): QaCaseRun {
  const list = (title: string, lines: string[]) => (lines.length ? `\n${title}:\n${lines.map((x, i) => `${i + 1}. ${x}`).join('\n')}` : '');
  // Notes for the generated code say nothing to someone testing in a browser
  const before = tc.preconditions.filter((x) => x.trim() && !/^(Set TEST_[A-Z_]+|Uses a test login)/.test(x));
  const api = tc.apiDetails ? `\nAPI: ${tc.apiDetails.method} ${tc.apiDetails.endpoint}, expected status ${tc.apiDetails.expectedStatus}` : '';
  return {
    projectId: project.id, suiteId, caseId: tc.id, title: tc.title, rules: appRulesText(project), logins: loginKeys(tc),
    message: `Run test case ${tc.id}: ${tc.title}${list('Before you start', before)}${tc.testData.trim() ? `\nTest data: ${tc.testData.trim()}` : ''}${api}${list('Steps', tc.steps)}${list('Expected results', tc.expectedResults)}\n\nDo these steps and nothing else. Verify every expected result. If a step can't be done as written, finish with result "blocked" and say why.`,
  };
}

const RUN_STATUS: Record<string, TestRunEntry['status']> = { passed: 'Pass', failed: 'Fail' };

/** Stores browser results as test runs: one run per browser session, newest first so "last run" shows it. */
export function addCaseResults(project: QAProject, results: QaCaseResult[], runIds: Map<string, string>): QAProject {
  let runs = project.testRuns;
  let { suites, appDiscovery } = project;
  for (const r of results) {
    const tc = project.suites.find((s) => s.id === r.suiteId)?.testCases.find((t) => t.id === r.caseId);
    if (!tc) continue; // deleted while it was running
    const status = RUN_STATUS[r.result] ?? 'Blocked';
    const problems = r.steps.filter((x) => x.status === 'fail').map((x) => `${x.text}${x.detail ? `: ${x.detail}` : ''}`);
    const entry: TestRunEntry = {
      suiteId: r.suiteId, testCaseId: r.caseId, status, executionSource: 'AI Playwright',
      actualResult: [r.summary, ...problems].filter(Boolean).join('\n'), defectId: '', notes: `Run in the AI Tester on ${r.startUrl}`,
      completedSteps: status === 'Pass' ? tc.steps.map((_, i) => i) : [],
      durationMs: r.steps.reduce((n, x) => n + x.ms, 0),
      automationLogs: r.steps.map((x) => `${x.status === 'pass' ? 'PASS' : x.status === 'fail' ? 'FAIL' : 'DONE'} ${x.text}${x.detail && x.status === 'fail' ? ` (${x.detail})` : ''}`),
      executedAt: r.finishedAt,
    };
    const known = runs.find((x) => x.id === runIds.get(r.sessionId));
    const id = known?.id ?? `TR-${String(Math.max(0, ...runs.map((x) => Number(/(\d+)$/.exec(x.id)?.[1] ?? 0))) + 1).padStart(3, '0')}`;
    const run: TestRun = known
      ? { ...known, updatedAt: r.finishedAt, entries: [...known.entries.filter((e) => e.suiteId !== r.suiteId || e.testCaseId !== r.caseId), entry] }
      : {
          id, name: `AI Tester, ${new Date(r.finishedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`,
          executionMode: 'AI Playwright', executionEngine: 'playwright-local', environment: environmentOf(project, r.startUrl), browser: 'Chromium',
          buildVersion: project.releaseVersion, assignee: 'AI Tester', status: 'Completed', createdAt: r.finishedAt, updatedAt: r.finishedAt, entries: [entry],
        };
    runIds.set(r.sessionId, id);
    runs = [run, ...runs.filter((x) => x.id !== id)];

    // The first time a written test case passes, its steps are kept, so that Automation Studio can write its code
    if (status === 'Pass' && !tc.structuredSteps?.length && r.steps.some((x) => x.status === 'pass')) {
      const pages: QaBrowserPage[] = [...new Set(r.steps.filter((x) => x.locator).map((x) => x.route))].map((route) => {
        const known = appDiscovery?.pages.find((p) => p.routePattern === route);
        return { route, url: known?.sampleUrl ?? new URL(route, r.startUrl).toString(), title: known?.title ?? route, locators: [] };
      });
      const discovery = mergeQaDiscovery(appDiscovery, pages, []);
      const structuredSteps = recordSteps(discovery, r.steps.filter((x) => x.status !== 'fail'), frameworkBaseUrl(project), r.startUrl);
      appDiscovery = discovery;
      suites = suites.map((s) => (s.id === r.suiteId ? { ...s, testCases: s.testCases.map((t) => (t.id === r.caseId ? { ...t, structuredSteps } : t)) } : s));
    }
  }
  return runs === project.testRuns ? project : { ...project, suites, appDiscovery, testRuns: runs, updatedAt: new Date().toISOString() };
}

function environmentOf(project: QAProject, url: string): TestRun['environment'] {
  const name = project.automationWorkspace?.environments.find((e) => e.baseUrl && url.startsWith(e.baseUrl.replace(/\/$/, '')))?.name ?? '';
  return /live|prod/i.test(name) ? 'Production' : /stag/i.test(name) ? 'Staging' : /uat/i.test(name) ? 'UAT' : 'QA';
}

/** Everything the AI must know to avoid writing the same requirement or test case twice. */
export const reviewContext = (project: QAProject) => ({
  existingRequirements: allRequirements(project).map(({ id: reqId, title }) => ({ id: reqId, title })),
  existingCases: project.suites.flatMap((s) => s.testCases.map((t) => t.title)),
  modules: [...new Set([...(project.moduleFolders ?? []), ...(project.appDiscovery?.modules ?? []).map((m) => m.name)])],
  rules: appRulesText(project),
});

const allRequirements = (project: QAProject) => [...(project.customRequirements ?? []), ...project.suites.flatMap((s) => s.requirements)];

export function nextRequirementNumber(project: QAProject): number {
  return Math.max(0, ...allRequirements(project).map((q) => Number(/(\d+)$/.exec(q.id)?.[1] ?? 0))) + 1;
}

export function addReviewSelection(project: QAProject, { requirements, rules }: QaReviewSelection): QAProject {
  const now = new Date().toISOString();
  const kb = project.knowledgeBase ?? buildKnowledgeBaseFromProject(project);
  return {
    ...project,
    updatedAt: now,
    moduleFolders: [...new Set([...(project.moduleFolders ?? []), ...requirements.map((q) => q.moduleName || 'General')])],
    customRequirements: [...requirements, ...(project.customRequirements ?? [])],
    knowledgeBase: rules.length
      ? { ...kb, updatedAt: now, entries: [...rules.map((x) => ({ id: id('kb'), category: 'business-rule' as const, title: x.title, content: x.content, source: 'discovery-answer' as const, enabled: true, updatedAt: now })), ...kb.entries] }
      : project.knowledgeBase,
  };
}

/** An API test from a call the application made itself. Expects the success status that was really seen. */
export function apiCaseDraft(api: DiscoveredApiEndpoint): QaCaseDraft {
  let body: unknown;
  try { body = api.requestSample ? JSON.parse(api.requestSample) : undefined; } catch { body = undefined; }
  const status = api.statuses.find((s) => s >= 200 && s < 300) ?? api.statuses[0] ?? 200;
  return {
    title: `${api.method} ${api.pathPattern} returns ${status}`,
    moduleName: moduleOf(api.pathPattern.replace(/^\/(api|rest)(\/v\d+)?/, '')),
    kind: 'api',
    steps: [{ n: 1, task: 0, action: 'apiRequest', text: `API: ${api.method} ${api.pathPattern} returns ${status}`, status: 'pass', route: '/', ms: 0, api: { method: api.method, url: api.sampleUrl, body, status, loggedOut: true } }],
  };
}

/** Why a recorded call can't simply be repeated by an automated API test. Empty when it can. */
export function apiCaseProblem(api: DiscoveredApiEndpoint): string {
  if (api.thirdParty) return 'Belongs to another company, not your application';
  if (api.authenticated) return 'Needs a login. Ask in the chat, for example "check this API works"';
  if (`${api.requestSample ?? ''}${api.sampleUrl}`.includes('***')) return 'Contains hidden login data';
  return '';
}

/** An error behind the page, written as a bug. */
export const bugFromProblem = (p: QaBrowserProblem, pageUrl: string): QaBrowserBug => ({
  id: p.id,
  title: p.text.slice(0, 160),
  severity: p.serious ? 'High' : 'Low',
  expected: p.kind === 'script' || p.kind === 'console' ? 'The page works without errors in the console.' : 'The request is answered without an error.',
  actual: `${p.text}. Seen ${p.count === 1 ? 'once' : `${p.count} times`}, first during: ${p.during}.`,
  route: p.route,
  url: pageUrl,
});

export function bugReportFrom(project: QAProject, bug: QaBrowserBug, steps: QaBrowserStep[], environment: string): BugReport {
  const now = new Date().toISOString();
  const last = Math.max(0, ...(project.bugs ?? []).map((b) => Number(/(\d+)$/.exec(b.id)?.[1] ?? 0)));
  return {
    id: `BUG-${String(last + 1).padStart(3, '0')}`,
    title: bug.title,
    summary: bug.actual,
    severity: bug.severity,
    priority: ({ Critical: 'P0', High: 'P1', Medium: 'P2', Low: 'P3' } as const)[bug.severity],
    status: 'Open',
    executionSource: 'AI Playwright',
    environment,
    buildVersion: project.releaseVersion,
    stepsToReproduce: steps.map((s) => s.text),
    expectedResult: bug.expected,
    actualResult: [bug.actual, ...(bug.evidence?.length ? ['Errors behind the page:', ...bug.evidence.map((x) => `- ${x}`)] : [])].join('\n'),
    suspectedRootCause: `Seen on ${bug.url} in the AI Tester.`,
    requirementIds: [],
    assignee: 'Unassigned',
    createdAt: now,
    updatedAt: now,
  };
}

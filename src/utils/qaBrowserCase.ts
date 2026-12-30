/** Turns what happened in the QA Chat browser into the project's own pages, test cases and bug reports. */
import type { QaBrowserBug, QaBrowserPage, QaBrowserStep } from '../services/qaBrowserStore';
import type {
  BugReport, DiscoveredApiEndpoint, DiscoveredAppPage, FeatureSuite, ProjectAppDiscoveryState, QAProject, StructuredStep, TestCase,
} from '../types/qa';
import { createInitialAppDiscoveryState } from './appDiscovery';

export interface QaCaseDraft {
  title: string;
  moduleName: string;
  kind: 'functional' | 'api';
  steps: QaBrowserStep[];
}

const id = (prefix: string) => `${prefix}-${crypto.randomUUID().slice(0, 8)}`;

export function moduleOf(route: string): string {
  const part = route.replace(/^\/?#!?/, '').split('/').find((p) => p && p !== ':id') ?? 'home';
  return part.replace(/\.\w+$/, '').replace(/[-_]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

/** Adds the browser's pages and API calls to what the project already knows. Nothing known is lost. */
export function mergeQaDiscovery(existing: ProjectAppDiscoveryState | undefined, pages: QaBrowserPage[], apis: DiscoveredApiEndpoint[]): ProjectAppDiscoveryState {
  const state = createInitialAppDiscoveryState(existing);
  const now = new Date().toISOString();
  const incoming: DiscoveredAppPage[] = pages.map((p) => {
    const old = state.pages.find((x) => x.routePattern === p.route);
    const known = new Set((old?.locators ?? []).map((l) => l.selector));
    return {
      id: old?.id ?? id('page'),
      routePattern: p.route,
      sampleUrl: p.url,
      title: p.title || p.route,
      moduleName: old?.moduleName ?? moduleOf(p.route),
      depth: p.route.split('/').filter(Boolean).length,
      branchStatus: 'Discovered',
      skipByDefault: false,
      // Each selector was tested against the live page and matched exactly one element
      locators: [
        // Known ones keep their id: saved test cases point at it
        ...(old?.locators ?? []),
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
  return { ...state, pages: [...state.pages.filter((p) => !incoming.some((n) => n.id === p.id)), ...incoming].sort((a, b) => a.routePattern.localeCompare(b.routePattern)), apiEndpoints: [...byKey.values()], lastCrawledAt: now };
}

function relative(url: string, baseUrl: string): string {
  try {
    const u = new URL(url);
    return u.origin === new URL(baseUrl).origin ? `${u.pathname}${u.search}${u.hash}` : url;
  } catch {
    return url;
  }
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
    case 'element_disabled': return step.locator ? [{ ...base, action: 'custom', customCodeByLang: { ts: `await expect(page.locator(${JSON.stringify(step.locator.selector)})).toBeDisabled();` } }] : [];
    case 'back': return [{ ...base, action: 'custom', customCodeByLang: { ts: 'await page.goBack();' } }];
    case 'apiRequest': return step.api
      ? [{ ...base, action: 'apiRequest', apiSpec: { method: step.api.method as 'GET', path: relative(step.api.url, startUrl), body: step.api.body, expectedStatus: step.api.status, loggedOut: step.api.loggedOut } }]
      : [];
    default: return [];
  }
}

/** Adds one test case, and any pages and locators it needs, to the project. */
export function addCaseToProject(project: QAProject, draft: QaCaseDraft, pages: QaBrowserPage[], apis: DiscoveredApiEndpoint[], startUrl: string): { project: QAProject; suiteId: string; caseId: string } {
  const now = new Date().toISOString();
  const discovery = mergeQaDiscovery(project.appDiscovery, pages, apis);

  const locatorIdFor = (step: QaBrowserStep): string | undefined => {
    if (!step.locator) return undefined;
    const known = discovery.pages.flatMap((p) => p.locators).find((l) => l.selector === step.locator!.selector);
    if (known) return known.id;
    // Repeated controls ("Edit" in row 2) are only kept when a test uses them
    const page = discovery.pages.find((p) => p.routePattern === step.route) ?? discovery.pages[0];
    if (!page) return undefined;
    const added = { ...step.locator, id: id('loc'), verificationStatus: 'Verified' as const };
    discovery.pages = discovery.pages.map((p) => (p.id === page.id ? { ...p, locators: [...p.locators, added] } : p));
    return added.id;
  };

  // Short paths only when the generated project will use the same address (see buildCompileContext); else full addresses
  const workspace = project.automationWorkspace;
  const active = workspace?.environments.find((e) => e.id === workspace.activeEnvironmentId) ?? workspace?.environments[0];
  const codeBase = project.environmentUrls?.qaUrl || project.environmentUrls?.devUrl || active?.baseUrl || 'http://localhost:3000';
  const structuredSteps = draft.steps.flatMap((s) => toStructured(s, codeBase, locatorIdFor(s)));
  const isCheck = (s: QaBrowserStep) => s.status !== 'info';
  const usesLogin = [...new Set(draft.steps.flatMap((s) => (`${s.value ?? ''} ${JSON.stringify(s.api?.body ?? '')}`).match(/\{\{[A-Z0-9_]+\}\}/g) ?? []))].map((v) => `TEST_${v.slice(2, -2)}`);
  const firstApi = draft.steps.find((s) => s.api)?.api;
  const numbers = project.suites.flatMap((s) => s.testCases).map((t) => Number(/(\d+)$/.exec(t.id)?.[1] ?? 0));
  const caseId = `TC-${String(Math.max(0, ...numbers) + 1).padStart(3, '0')}`;
  const testCase: TestCase = {
    id: caseId,
    title: draft.title,
    category: draft.kind === 'api' ? 'api' : 'positive',
    testType: draft.kind === 'api' ? 'api' : 'functional',
    suiteTags: ['regression'],
    priority: 'P1',
    severity: 'High',
    reviewStatus: 'Draft',
    automationReadiness: 'Automate',
    requirementIds: [],
    preconditions: usesLogin.length ? [`Set ${usesLogin.join(' and ')} before running the automated test.`] : [],
    testData: usesLogin.length ? 'Saved test login' : '',
    steps: draft.steps.filter((s) => !isCheck(s)).map((s) => s.text),
    expectedResults: draft.steps.filter(isCheck).map((s) => s.text.replace(/^(Check|API): /, '')),
    structuredSteps,
    apiDetails: draft.kind === 'api' && firstApi ? { method: firstApi.method, endpoint: relative(firstApi.url, codeBase), payload: firstApi.body ? JSON.stringify(firstApi.body) : undefined, expectedStatus: String(firstApi.status) } : undefined,
    isCustom: true,
  };

  const title = `${draft.moduleName}${draft.kind === 'api' ? ' API' : ''} · QA Chat`;
  const existing = project.suites.find((s) => s.suiteTitle === title && s.sourceType === 'exploration');
  const suite: FeatureSuite = existing
    ? { ...existing, updatedAt: now, testCases: [...existing.testCases, testCase] }
    : {
        id: id('suite'), suiteTitle: title, moduleName: draft.moduleName, featureSummary: `Recorded in the QA Chat browser on ${startUrl}`, requirement: draft.title,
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
    actualResult: bug.actual,
    suspectedRootCause: `Seen on ${bug.url} in the QA Chat browser.`,
    requirementIds: [],
    assignee: 'Unassigned',
    createdAt: now,
    updatedAt: now,
  };
}

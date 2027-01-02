/** Connects test cases to the team's own Playwright tests. The code owns these tests: TestWeave follows it and never writes to it. */
import type { DiscoveredAppPage, DiscoveredLocator, FeatureSuite, ProjectRequirement, QAProject, TestCase, TestCaseRef } from '../../types/qa';
import type { ExistingScan, ExistingTest, ReportResult, WrittenScenario } from '../../services/automationProjectApi';
import { createInitialAppDiscoveryState } from '../appDiscovery';
import type { FrameworkTest } from './model';

const newId = (prefix: string) => `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
export const isLinked = (tc: TestCase) => Boolean(tc.syncMeta?.externalTitle);
const keyOf = (tc: TestCase) => `${tc.syncMeta?.externalSpecPath}|${tc.syncMeta?.externalTitle}`;
const plainTitle = (t: string) => t.replace(/(^|\s)@[\w-]+/g, ' ').replace(/\s+/g, ' ').trim();

/** A short fingerprint, to see whether something changed. */
function print(value: unknown): string {
  let h = 5381;
  for (const c of JSON.stringify(value)) h = ((h * 33) ^ c.codePointAt(0)!) >>> 0;
  return h.toString(36);
}
const textPrint = (tc: Pick<TestCase, 'title' | 'steps' | 'expectedResults'>) => print([tc.title, tc.steps, tc.expectedResults]);

const casesOf = (project: QAProject) => project.suites.flatMap((suite) => suite.testCases.map((tc) => ({ suite, tc })));

/** The team's tests as the runs and results know them. */
export function linkedTests(project: QAProject): FrameworkTest[] {
  if (!project.automationWorkspace?.existing) return [];
  return casesOf(project).filter(({ tc }) => isLinked(tc)).map(({ suite, tc }) => ({
    suiteId: suite.id, suiteTitle: suite.suiteTitle, caseId: tc.id, title: tc.title, file: tc.syncMeta!.externalSpecPath!, name: tc.syncMeta!.externalTitle!,
    todo: '', checks: tc.expectedResults.length, envNames: [], key: keyOf(tc),
  }));
}

/** How the tests of one file are named in TestWeave. */
function fileTitle(tests: ExistingTest[]): { title: string; shared: boolean } {
  const first = tests[0].titles.length > 1 ? tests[0].titles[0] : '';
  if (first && tests.every((t) => t.titles.length > 1 && t.titles[0] === first)) return { title: plainTitle(first) || first, shared: true };
  const parts = tests[0].file.replace(/\.(spec|test|e2e)?\.?[mc]?[jt]sx?$/, '').split('/');
  const words = parts.slice(parts.length > 2 ? -2 : -1).join(' ').replace(/[-_.]+/g, ' ').trim();
  return { title: words.charAt(0).toUpperCase() + words.slice(1), shared: false };
}

type CaseText = Pick<TestCase, 'title' | 'steps' | 'expectedResults'>;
function textOf(t: ExistingTest, shared: boolean): CaseText {
  const titles = shared ? t.titles.slice(1) : t.titles;
  return {
    title: plainTitle(titles.join(' › ')) || t.titles[t.titles.length - 1],
    steps: t.steps.filter((s) => !s.check).map((s) => s.text),
    expectedResults: t.steps.filter((s) => s.check).map((s) => s.text),
  };
}

export type ChangeKind = 'new' | 'changed' | 'renamed' | 'removed';
export interface TestChange {
  id: string;
  kind: ChangeKind;
  file: string;
  title: string;
  /** What someone should know before accepting it */
  note: string;
  /** Whether it is chosen to begin with */
  chosen: boolean;
  test?: ExistingTest;
  ref?: TestCaseRef;
}

const codePrint = (t: ExistingTest) => print([t.titles, t.steps, t.locators, t.tags, t.skipped]);

/** What is different between the code and the test cases. */
export function compareTests(project: QAProject, scan: ExistingScan): TestChange[] {
  const linked = new Map(casesOf(project).filter(({ tc }) => isLinked(tc)).map((x) => [keyOf(x.tc), x]));
  const shared = sharedFiles(scan);
  const fresh = scan.tests.filter((t) => !linked.has(t.key));
  const gone = [...linked].filter(([key]) => !scan.tests.some((t) => t.key === key)).map(([, x]) => x);
  const changes: TestChange[] = [];

  for (const t of scan.tests) {
    const mine = linked.get(t.key);
    if (!mine || mine.tc.syncMeta!.lastSyncedHash === codePrint(t)) continue;
    const edited = textPrint(mine.tc) !== mine.tc.syncMeta!.textHash;
    changes.push({ id: `c:${t.key}`, kind: 'changed', file: t.file, title: textOf(t, shared.has(t.file)).title, test: t, chosen: !edited, note: edited ? `You edited ${mine.tc.id} in TestWeave. Updating replaces your text.` : `Updates ${mine.tc.id}`, ref: { suiteId: mine.suite.id, testCaseId: mine.tc.id } });
  }

  // A test that disappeared while another one with the same steps or name appeared was renamed or moved, and keeps its history
  const taken = new Set<ExistingTest>();
  for (const { suite, tc } of gone) {
    const sameSteps = fresh.filter((t) => !taken.has(t) && t.steps.length > 0 && t.file === tc.syncMeta!.externalSpecPath && print(t.steps) === tc.syncMeta!.stepsHash);
    const sameName = fresh.filter((t) => !taken.has(t) && t.titles.join(' › ') === tc.syncMeta!.externalTitle);
    const now = sameName.length === 1 ? sameName[0] : sameSteps.length === 1 ? sameSteps[0] : undefined;
    const ref = { suiteId: suite.id, testCaseId: tc.id };
    if (now) {
      taken.add(now);
      changes.push({ id: `m:${now.key}`, kind: 'renamed', file: now.file, title: textOf(now, shared.has(now.file)).title, test: now, ref, chosen: true, note: now === sameName[0] ? `${tc.id} moved here from ${tc.syncMeta!.externalSpecPath}` : `${tc.id} was called "${tc.title}"` });
    } else {
      changes.push({ id: `r:${keyOf(tc)}`, kind: 'removed', file: tc.syncMeta!.externalSpecPath!, title: tc.title, ref, chosen: true, note: `${tc.id} stays as a test case without code` });
    }
  }

  const free = casesOf(project).filter(({ tc }) => !isLinked(tc));
  for (const t of fresh.filter((x) => !taken.has(x))) {
    const title = textOf(t, shared.has(t.file)).title;
    const same = free.filter(({ tc }) => tc.title.trim().toLowerCase() === title.toLowerCase() && !tc.structuredSteps?.length);
    const match = same.length === 1 && !changes.some((c) => c.ref?.testCaseId === same[0].tc.id && c.ref.suiteId === same[0].suite.id) ? same[0] : null;
    changes.push({
      id: `n:${t.key}`, kind: 'new', file: t.file, title, test: t, chosen: true, ...(match ? { ref: { suiteId: match.suite.id, testCaseId: match.tc.id } } : {}),
      note: [match && `Links to ${match.tc.id}, which has the same title`, t.skipped && 'Skipped in the code'].filter(Boolean).join('. '),
    });
  }
  return changes;
}

function sharedFiles(scan: ExistingScan): Set<string> {
  const byFile = scan.tests.reduce((m, t) => m.set(t.file, [...(m.get(t.file) ?? []), t]), new Map<string, ExistingTest[]>());
  return new Set([...byFile].filter(([, tests]) => fileTitle(tests).shared).map(([file]) => file));
}

function details(t: ExistingTest): Partial<TestCase> & Pick<TestCase, 'category' | 'priority' | 'severity'> {
  const tags = t.tags.map((x) => x.replace(/^@/, '').toLowerCase());
  const priority = (tags.find((x) => /^p[0-3]$/.test(x))?.toUpperCase() ?? (tags.includes('critical') ? 'P0' : 'P1')) as TestCase['priority'];
  const api = t.steps.length > 0 && t.steps.every((s) => s.check || /^Send /.test(s.text));
  const title = t.titles.join(' ');
  const negative = /\b(invalid|wrong|incorrect|error|errors|fails?|failed|denied|rejects?|rejected|cannot|can't|must not|not allowed|unauthori[sz]ed|forbidden|expired|missing|empty|without)\b/i.test(title);
  return {
    category: api && !negative ? 'api' : negative ? 'negative' : 'positive',
    testType: api ? 'api' : tags.includes('visual') ? 'visual' : tags.some((x) => /^a11y|accessib/.test(x)) ? 'accessibility' : 'functional',
    suiteTags: [...new Set(tags.filter((x) => !/^p[0-3]$/.test(x)))].concat(tags.some((x) => !/^p[0-3]$/.test(x)) ? [] : ['regression']),
    priority, severity: ({ P0: 'Critical', P1: 'High', P2: 'Medium', P3: 'Low' } as const)[priority],
  };
}

function linkOf(t: ExistingTest, text: CaseText): TestCase['syncMeta'] {
  return {
    externalSpecPath: t.file, externalLine: t.line, externalTitle: t.titles.join(' › '), lastSyncedAt: new Date().toISOString(),
    lastSyncedHash: codePrint(t), stepsHash: print(t.steps), textHash: textPrint(text), syncState: 'in-sync', partlyRead: t.unread.length > 0,
  };
}

/** Takes the accepted changes over into the project, together with the pages and locators of the framework. */
export function acceptChanges(project: QAProject, scan: ExistingScan, accepted: TestChange[], git?: { url: string; branch: string } | null): QAProject {
  const now = new Date().toISOString();
  const shared = sharedFiles(scan);
  let next = casesOf(project).reduce((n, { tc }) => Math.max(n, Number(/(\d+)$/.exec(tc.id)?.[1] ?? 0)), 0);
  let suites = project.suites;
  const patch = (ref: TestCaseRef, change: (tc: TestCase) => TestCase) => {
    suites = suites.map((s) => (s.id === ref.suiteId ? { ...s, updatedAt: now, testCases: s.testCases.map((tc) => (tc.id === ref.testCaseId ? change(tc) : tc)) } : s));
  };

  for (const c of accepted) {
    const { test: t, ref } = c;
    if (c.kind === 'removed') { patch(ref!, (tc) => ({ ...tc, syncMeta: undefined })); continue; }
    if (!t) continue;
    const text = textOf(t, shared.has(t.file));
    if (ref) {
      patch(ref, (tc) => {
        // A test case someone wrote themself keeps its own words. One that a run completed keeps the better steps.
        const own = c.kind === 'new' || (c.kind === 'renamed' && textPrint(tc) !== tc.syncMeta!.textHash);
        const keep = own || (tc.syncMeta?.stepsHash === print(t.steps) && t.unread.length > 0);
        const full = keep ? { title: own ? tc.title : text.title, steps: tc.steps, expectedResults: tc.expectedResults } : text;
        const { category, priority, severity, suiteTags, testType } = details(t);
        return { ...tc, ...full, ...(c.kind === 'new' ? {} : { category, priority, severity, suiteTags, testType }), automationReadiness: 'Automate', syncMeta: { ...linkOf(t, full), ...(own ? { textHash: '' } : keep ? { partlyRead: tc.syncMeta?.partlyRead } : {}) } };
      });
      continue;
    }
    next += 1;
    const tc: TestCase = {
      id: `TC-${String(next).padStart(3, '0')}`, ...text, ...details(t), reviewStatus: 'Draft', automationReadiness: 'Automate', requirementIds: [],
      preconditions: [], testData: '', isCustom: true, syncMeta: linkOf(t, text),
    };
    const home = suites.find((s) => s.testCases.some((x) => isLinked(x) && x.syncMeta!.externalSpecPath === t.file)) ?? suites.find((s) => s.featureSummary === `Imported from ${t.file}`);
    if (home) suites = suites.map((s) => (s === home ? { ...s, updatedAt: now, testCases: [...s.testCases, tc] } : s));
    else {
      const { title } = fileTitle(scan.tests.filter((x) => x.file === t.file));
      const suite: FeatureSuite = {
        id: newId('suite'), suiteTitle: title, moduleName: title, featureSummary: `Imported from ${t.file}`, requirement: title, depth: 'standard', outputStyle: 'hybrid',
        createdAt: now, updatedAt: now, requirements: [], assumptions: [], riskAreas: [], testCases: [tc],
      };
      suites = [...suites, suite];
    }
  }

  const ws = project.automationWorkspace!;
  const was = ws.existing;
  const tests = suites.reduce((n, s) => n + s.testCases.filter(isLinked).length, 0);
  return {
    ...project, suites, updatedAt: now, appDiscovery: mergePages(project, scan, now),
    moduleFolders: [...new Set([...(project.moduleFolders ?? []), ...suites.flatMap((s) => s.moduleName ?? [])])],
    automationWorkspace: {
      ...ws, updatedAt: now, framework: scan.language, localProjectPath: `${scan.folder}/testweave`,
      existing: {
        folder: scan.folder, version: scan.version, baseUrl: scan.baseUrl, projects: scan.projects, checkedAt: now, tests, seesOwn: scan.seesOwn, git: git ?? was?.git,
        previousFolder: was ? was.previousFolder : ws.localProjectPath, previousFramework: was ? was.previousFramework : ws.framework,
      },
    },
  };
}

/** Locators from code are replaced as a whole. What the AI Tester found stays. */
function mergePages(project: QAProject, scan: ExistingScan, now: string): QAProject['appDiscovery'] {
  const state = createInitialAppDiscoveryState(project.appDiscovery);
  const ids = new Map(state.pages.flatMap((p) => p.locators.flatMap((l) => (l.codeRef ? [[l.codeRef, l.id] as const] : []))));
  let pages = state.pages.map((p) => ({ ...p, locators: p.locators.filter((l) => !l.codeRef) }));
  for (const page of scan.pages) {
    const locators = page.locators.map((l): DiscoveredLocator => ({
      id: ids.get(l.ref) ?? newId('loc'), label: l.label, selector: l.code, tier: l.tier, region: 'content', elementType: l.elementType, verificationStatus: 'Discovered', codeRef: l.ref,
    }));
    const route = page.route || page.title;
    const old = pages.find((p) => p.routePattern === route);
    if (old) {
      pages = pages.map((p) => (p === old ? { ...p, locators: [...p.locators, ...locators] } : p));
      continue;
    }
    const title = page.title.replace(/ page$/i, '');
    pages.push({
      id: newId('page'), routePattern: route, sampleUrl: page.route && scan.baseUrl ? `${scan.baseUrl.replace(/\/$/, '')}${page.route}` : '', title: page.title,
      moduleName: title, depth: page.route.split('/').filter(Boolean).length, branchStatus: 'Discovered', skipByDefault: false, locators, functions: [], observedStates: [], lastDiscoveredAt: now, fromCode: true,
    } satisfies DiscoveredAppPage);
  }
  return { ...state, pages: pages.filter((p) => !p.fromCode || p.locators.length) };
}

/** Steps a run saw, for tests whose code could not be read completely. A test case someone edited is left alone. */
export function addRecordedSteps(project: QAProject, results: ReportResult[]): QAProject {
  const seen = new Map(results.flatMap((r) => (r.key && r.recorded && r.status === 'Pass' ? [[r.key, r.recorded] as const] : [])));
  if (!seen.size) return project;
  return {
    ...project,
    suites: project.suites.map((s) => (s.testCases.some((tc) => isLinked(tc) && seen.has(keyOf(tc)))
      ? {
          ...s, testCases: s.testCases.map((tc) => {
            const found = isLinked(tc) && tc.syncMeta!.partlyRead && textPrint(tc) === tc.syncMeta!.textHash ? seen.get(keyOf(tc)) : undefined;
            if (!found) return tc;
            const text = { title: tc.title, steps: found.steps.filter((x) => !x.check).map((x) => x.text), expectedResults: found.steps.filter((x) => x.check).map((x) => x.text) };
            return { ...tc, ...text, syncMeta: { ...tc.syncMeta, partlyRead: false, textHash: textPrint(text) } };
          }),
        }
      : s)),
  };
}

/** Lets go of the framework. Its test cases and locators stay. */
export function disconnectExisting(project: QAProject): QAProject {
  const ws = project.automationWorkspace!;
  const now = new Date().toISOString();
  return {
    ...project, updatedAt: now,
    suites: project.suites.map((s) => (s.testCases.some(isLinked) ? { ...s, testCases: s.testCases.map((tc) => (isLinked(tc) ? { ...tc, syncMeta: undefined } : tc)) } : s)),
    automationWorkspace: { ...ws, existing: undefined, localProjectPath: ws.existing?.previousFolder ?? ws.localProjectPath, framework: ws.existing?.previousFramework ?? ws.framework, updatedAt: now },
  };
}

/** Linked test cases that no scenario covers yet. */
export function withoutScenario(project: QAProject) {
  const known = new Set([...(project.customRequirements ?? []), ...project.suites.flatMap((s) => s.requirements)].map((r) => r.id));
  return casesOf(project).filter(({ tc }) => isLinked(tc) && !tc.requirementIds.some((id) => known.has(id))).map(({ suite, tc }) => ({ key: `${suite.id}::${tc.id}`, title: tc.title, suite: suite.suiteTitle, steps: tc.steps, checks: tc.expectedResults }));
}

export function addScenarios(project: QAProject, scenarios: WrittenScenario[]): QAProject {
  const now = new Date().toISOString();
  const byCase = new Map<string, string>();
  const known = new Set((project.customRequirements ?? []).map((r) => r.id));
  const added = scenarios.flatMap((s): ProjectRequirement[] => {
    const old = s.existingId && known.has(s.existingId) ? s.existingId : '';
    const id = old || newId('REQ');
    s.cases.forEach((c) => byCase.set(c, id));
    return old ? [] : [{ id, title: s.title, description: s.description, priority: s.priority, moduleName: s.module, acceptanceCriteria: s.acceptanceCriteria.join('\n'), reviewStatus: 'Draft', createdAt: now, updatedAt: now }];
  });
  return {
    ...project, updatedAt: now, customRequirements: [...added, ...(project.customRequirements ?? [])],
    moduleFolders: [...new Set([...(project.moduleFolders ?? []), ...added.flatMap((r) => r.moduleName ?? [])])],
    suites: project.suites.map((s) => ({ ...s, testCases: s.testCases.map((tc) => { const id = byCase.get(`${s.id}::${tc.id}`); return id && !tc.requirementIds.includes(id) ? { ...tc, requirementIds: [...tc.requirementIds, id] } : tc; }) })),
  };
}

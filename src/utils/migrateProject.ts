import {
  resolveAutomationReadiness,
  resolveSuiteTags,
  resolveTestTechnique,
  resolveTestType,
  type KnowledgeEntry,
  type ProjectKnowledgeBase,
  type QAProject,
  type SavedTestGroup,
  type TestCase,
  type TestCaseRef,
  type TestCycle,
  type TestRun,
} from '../types/qa';

export const CURRENT_PROJECT_SCHEMA_VERSION = 2 as const;

export function buildDefaultSavedGroups(now = new Date().toISOString()): SavedTestGroup[] {
  return [
    {
      id: 'group-functional-ui',
      name: 'Functional & UI',
      description: 'Core user journeys, functional behaviors, and UI/UX checks',
      kind: 'built-in',
      filter: { testTypes: ['functional', 'ui', 'e2e'] },
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'group-api-network',
      name: 'API & Network',
      description: 'REST/API contracts and network mocking or interception scenarios',
      kind: 'built-in',
      filter: { testTypes: ['api', 'network-mock'] },
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'group-quality-checks',
      name: 'Quality Checks',
      description: 'Visual regression, accessibility (a11y), and component testing',
      kind: 'built-in',
      filter: { testTypes: ['visual', 'accessibility', 'component'] },
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'group-smoke',
      name: 'Smoke Suite',
      description: 'Critical-path P0 checks executed after every deploy or build',
      kind: 'built-in',
      filter: { suiteTags: ['smoke'] },
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'group-sanity',
      name: 'Sanity Suite',
      description: 'Targeted verification around recent fixes, PRs, or changed modules',
      kind: 'built-in',
      filter: { suiteTags: ['sanity'] },
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'group-regression',
      name: 'Regression Suite',
      description: 'Full suite run repeatedly to guard existing features',
      kind: 'built-in',
      filter: { suiteTags: ['regression'] },
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function mapRememberedCategory(
  category: 'auth' | 'test-input' | 'destructive' | 'business-rule',
): KnowledgeEntry['category'] {
  switch (category) {
    case 'auth':
      return 'auth';
    case 'test-input':
      return 'test-input';
    case 'destructive':
      return 'destructive-guard';
    case 'business-rule':
    default:
      return 'business-rule';
  }
}

export function buildKnowledgeBaseFromProject(
  project: QAProject,
  now = new Date().toISOString(),
): ProjectKnowledgeBase {
  const entries: KnowledgeEntry[] = [];

  for (const rule of project.appDiscovery?.rememberedRules ?? []) {
    entries.push({
      id: `kb-rule-${rule.id}`,
      category: mapRememberedCategory(rule.category),
      title: rule.label,
      content: rule.value,
      ...(rule.routePattern ? { routePattern: rule.routePattern } : {}),
      source: 'discovery-answer',
      enabled: true,
      updatedAt: rule.savedAt || now,
    });
  }

  for (const [idx, valRule] of (
    project.appDiscovery?.repoIntelligence?.validationRules ?? []
  ).entries()) {
    entries.push({
      id: `kb-repo-val-${idx}`,
      category: 'business-rule',
      title: `${valRule.routeOrComponent}: ${valRule.field}`,
      content: valRule.errorCopy ? `${valRule.rule} ("${valRule.errorCopy}")` : valRule.rule,
      source: 'repo-scan',
      enabled: true,
      updatedAt: project.appDiscovery?.repoIntelligence?.scannedAt || now,
    });
  }

  for (const [idx, ep] of (
    project.appDiscovery?.repoIntelligence?.apiEndpoints ?? []
  ).entries()) {
    entries.push({
      id: `kb-repo-api-${idx}`,
      category: 'api-contract',
      title: `${ep.method} ${ep.path}`,
      content: `${ep.purpose}${ep.authRequired ? ' (auth required)' : ''}${
        ep.errorStatuses.length > 0 ? ` · errors: ${ep.errorStatuses.join(', ')}` : ''
      }`,
      source: 'repo-scan',
      enabled: true,
      updatedAt: project.appDiscovery?.repoIntelligence?.scannedAt || now,
    });
  }

  return {
    summary: project.description || '',
    entries,
    locatorPriority: ['data-testid', 'role', 'label', 'placeholder', 'semantic-css'],
    defaultA11yStandard: 'wcag2aa',
    defaultVisualDiffRatio: 0.01,
    codingStandards: {
      namingStyle: 'camelCase',
      bddStyle: false,
      assertionStyle: 'expect-web-first',
    },
    updatedAt: now,
  };
}

function inferCycleKind(label: string): TestCycle['kind'] {
  const lower = label.toLowerCase();
  if (lower.includes('smoke')) return 'smoke';
  if (lower.includes('sanity')) return 'sanity';
  if (lower.includes('explor')) return 'exploratory';
  if (lower.includes('release')) return 'release';
  if (lower.includes('regress')) return 'regression';
  return 'custom';
}

function buildCyclesFromLegacyRuns(
  runs: TestRun[],
  now = new Date().toISOString(),
): { cycles: TestCycle[]; updatedRuns: TestRun[] } {
  const cycleMap = new Map<string, TestCycle>();
  const updatedRuns: TestRun[] = [];

  for (const run of runs) {
    const cycleLabel =
      run.cycleName?.trim() || run.sprintOrMilestone?.trim() || run.name;
    const cycleKey = `${run.planId || 'unplanned'}::${cycleLabel.toLowerCase()}`;

    let cycle = cycleMap.get(cycleKey);
    if (!cycle) {
      const safeSlug = cycleLabel
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40);
      const cycleId = run.cycleId || `cyc-${safeSlug || run.id}`;
      cycle = {
        id: cycleId,
        name: cycleLabel,
        ...(run.sprintOrMilestone ? { sprintOrMilestone: run.sprintOrMilestone } : {}),
        ...(run.planId ? { planId: run.planId } : {}),
        kind: inferCycleKind(cycleLabel),
        testCaseRefs: [],
        matrix: {
          environments: [],
          devices: [],
          headless: true,
          retries: 1,
          workers: 2,
        },
        status: run.status === 'Completed' ? 'Completed' : 'In Progress',
        createdAt: run.createdAt || now,
        updatedAt: run.updatedAt || now,
      };
      cycleMap.set(cycleKey, cycle);
    }

    if (!cycle.matrix.environments.includes(run.environment)) {
      cycle.matrix.environments.push(run.environment);
    }
    const browser = run.browser ?? 'Chromium';
    if (!cycle.matrix.devices.some((d) => d.browser === browser)) {
      cycle.matrix.devices.push({
        name: `Desktop ${browser}`,
        browser,
        viewport: '1440x900',
      });
    }

    const existingRefKeys = new Set(
      cycle.testCaseRefs.map((ref) => `${ref.suiteId}::${ref.testCaseId}`),
    );
    for (const entry of run.entries) {
      const key = `${entry.suiteId}::${entry.testCaseId}`;
      if (!existingRefKeys.has(key)) {
        cycle.testCaseRefs.push({
          suiteId: entry.suiteId,
          testCaseId: entry.testCaseId,
        });
        existingRefKeys.add(key);
      }
    }

    if (run.status !== 'Completed') {
      cycle.status = 'In Progress';
    }

    updatedRuns.push({
      ...run,
      cycleId: run.cycleId ?? cycle.id,
      executionEngine:
        run.executionEngine ??
        (run.executionMode === 'AI Playwright' ? 'ai-simulated' : 'manual'),
    });
  }

  return {
    cycles: Array.from(cycleMap.values()),
    updatedRuns,
  };
}

/**
 * Pure, idempotent normalizer that upgrades legacy v1 QAProject objects
 * (localStorage, Supabase JSONB, or demo fixtures) to Phase 1 schema v2
 * without dropping or mutating any existing fields.
 */
export function migrateProjectToV2(project: QAProject): QAProject {
  if (project.schemaVersion === CURRENT_PROJECT_SCHEMA_VERSION) {
    return project;
  }

  const now = new Date().toISOString();

  const suites = project.suites.map((suite) => ({
    ...suite,
    testCases: suite.testCases.map((tc): TestCase => ({
      ...tc,
      testType: resolveTestType(tc),
      technique: resolveTestTechnique(tc),
      suiteTags: resolveSuiteTags(tc),
    })),
  }));

  const hasCycles = Array.isArray(project.testCycles) && project.testCycles.length > 0;
  const { cycles: migratedCycles, updatedRuns } = hasCycles
    ? {
        cycles: project.testCycles!,
        updatedRuns: project.testRuns.map((run) => ({
          ...run,
          executionEngine:
            run.executionEngine ??
            (run.executionMode === 'AI Playwright' ? 'ai-simulated' : 'manual'),
        })),
      }
    : buildCyclesFromLegacyRuns(project.testRuns, now);

  return {
    ...project,
    schemaVersion: CURRENT_PROJECT_SCHEMA_VERSION,
    knowledgeBase: project.knowledgeBase ?? buildKnowledgeBaseFromProject(project, now),
    savedGroups:
      project.savedGroups && project.savedGroups.length > 0
        ? project.savedGroups
        : buildDefaultSavedGroups(now),
    suites,
    testCycles: migratedCycles,
    testRuns: updatedRuns,
  };
}

/**
 * Evaluates a dynamic SavedTestGroup filter against a project's single-source-of-truth
 * test cases without duplicating records across suites.
 */
export function filterTestCasesByGroup(
  project: QAProject,
  group: SavedTestGroup,
): Array<TestCaseRef & { suiteTitle: string; moduleName: string; testCase: TestCase }> {
  const { filter } = group;
  const matches: Array<
    TestCaseRef & { suiteTitle: string; moduleName: string; testCase: TestCase }
  > = [];

  for (const suite of project.suites) {
    const moduleName = suite.moduleName?.trim() || suite.suiteTitle;
    if (
      filter.moduleNames &&
      filter.moduleNames.length > 0 &&
      !filter.moduleNames.includes(moduleName)
    ) {
      continue;
    }

    for (const tc of suite.testCases) {
      const testType = resolveTestType(tc);
      const technique = resolveTestTechnique(tc);
      const tags = resolveSuiteTags(tc);
      const readiness = resolveAutomationReadiness(tc);

      if (filter.testTypes?.length && !filter.testTypes.includes(testType)) continue;
      if (filter.techniques?.length && !filter.techniques.includes(technique)) continue;
      if (filter.suiteTags?.length && !filter.suiteTags.some((t) => tags.includes(t))) continue;
      if (filter.priorities?.length && !filter.priorities.includes(tc.priority)) continue;
      if (
        filter.automationReadiness?.length &&
        !filter.automationReadiness.includes(readiness)
      ) {
        continue;
      }

      matches.push({
        suiteId: suite.id,
        testCaseId: tc.id,
        suiteTitle: suite.suiteTitle,
        moduleName,
        testCase: tc,
      });
    }
  }

  return matches;
}

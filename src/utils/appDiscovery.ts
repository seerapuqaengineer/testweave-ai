import type {
  DiscoveredAppFlow,
  DiscoveredAppPage,
  DiscoveryAgentQuestion,
  DiscoveryScopeConfig,
  GeneratedTestDataset,
  ProjectAppDiscoveryState,
  ProjectRequirement,
  RecordedActionType,
  RecordedStep,
  RememberedDiscoveryRule,
} from '../types/qa';

export const DEFAULT_DISCOVERY_SCOPE: DiscoveryScopeConfig = {
  maxPages: 6,
  maxDepth: 2,
  skipDiscoveredByDefault: true,
  deltaOnly: false,
  excludePatterns: [
    '/logout',
    '/signout',
    '/admin/*',
    '/billing/*',
    'delete',
    'cancel-subscription',
    'pay-now',
  ],
};

export function createInitialAppDiscoveryState(
  existing?: ProjectAppDiscoveryState,
): ProjectAppDiscoveryState {
  if (!existing) {
    return {
      scope: {
        ...DEFAULT_DISCOVERY_SCOPE,
        excludePatterns: [...DEFAULT_DISCOVERY_SCOPE.excludePatterns],
      },
      pages: [],
      flows: [],
      questions: [],
      rememberedRules: [],
    };
  }
  return {
    scope: {
      maxPages: existing.scope?.maxPages ?? DEFAULT_DISCOVERY_SCOPE.maxPages,
      maxDepth: existing.scope?.maxDepth ?? DEFAULT_DISCOVERY_SCOPE.maxDepth,
      skipDiscoveredByDefault:
        existing.scope?.skipDiscoveredByDefault ?? DEFAULT_DISCOVERY_SCOPE.skipDiscoveredByDefault,
      deltaOnly: existing.scope?.deltaOnly ?? DEFAULT_DISCOVERY_SCOPE.deltaOnly,
      excludePatterns:
        existing.scope?.excludePatterns && existing.scope.excludePatterns.length > 0
          ? existing.scope.excludePatterns
          : [...DEFAULT_DISCOVERY_SCOPE.excludePatterns],
    },
    pages: existing.pages ?? [],
    flows: existing.flows ?? [],
    questions: existing.questions ?? [],
    rememberedRules: existing.rememberedRules ?? [],
    repoIntelligence: existing.repoIntelligence,
    agentFindings: existing.agentFindings ?? [],
    apiEndpoints: existing.apiEndpoints ?? [],
    modules: existing.modules ?? [],
    lastAgentTrace: existing.lastAgentTrace ?? [],
    lastAgentPlaywrightSpec: existing.lastAgentPlaywrightSpec,
    lastCrawledAt: existing.lastCrawledAt,
    lastEnvironmentName: existing.lastEnvironmentName,
    lastCrawlSummary: existing.lastCrawlSummary,
  };
}

export function mergeDiscoveredPages(
  existing: DiscoveredAppPage[],
  incoming: DiscoveredAppPage[],
): DiscoveredAppPage[] {
  const byRoute = new Map<string, DiscoveredAppPage>();
  for (const page of existing) {
    byRoute.set(page.routePattern, page);
  }
  for (const next of incoming) {
    const prev = byRoute.get(next.routePattern);
    if (!prev) {
      byRoute.set(next.routePattern, next);
      continue;
    }
    // Preserve user's explicit skipByDefault preference unless page just moved from Needs Input -> Discovered
    const preserveSkip =
      prev.branchStatus === 'Discovered' && next.branchStatus === 'Skipped'
        ? true
        : prev.skipByDefault;
    // Keep richer locators if the incoming entry was merely Skipped, and always preserve Locked/Verified locator states
    const mergedLocators = (() => {
      if (next.branchStatus === 'Skipped' && next.locators.length === 0) {
        return prev.locators;
      }
      if (next.locators.length === 0) {
        return prev.locators;
      }
      const prevByKey = new Map(
        prev.locators.map((l) => [`${l.label.toLowerCase()}::${l.elementType.toLowerCase()}`, l]),
      );
      const result = next.locators.map((inc) => {
        const key = `${inc.label.toLowerCase()}::${inc.elementType.toLowerCase()}`;
        const existingLoc =
          prevByKey.get(key) ?? prev.locators.find((p) => p.selector === inc.selector);
        if (!existingLoc) return inc;
        if (existingLoc.verificationStatus === 'Locked') {
          return { ...inc, ...existingLoc };
        }
        return {
          ...inc,
          id: existingLoc.id,
          verificationStatus: existingLoc.verificationStatus ?? inc.verificationStatus,
          lastHealedAt: existingLoc.lastHealedAt,
          previousSelector: existingLoc.previousSelector,
        };
      });
      // Retain any user-locked locators not seen in the partial crawl
      const resultKeys = new Set(
        result.map((l) => `${l.label.toLowerCase()}::${l.elementType.toLowerCase()}`),
      );
      for (const oldLoc of prev.locators) {
        if (
          oldLoc.verificationStatus === 'Locked' &&
          !resultKeys.has(`${oldLoc.label.toLowerCase()}::${oldLoc.elementType.toLowerCase()}`)
        ) {
          result.push(oldLoc);
        }
      }
      return result;
    })();
    const functions =
      next.branchStatus === 'Skipped' && next.functions.length === 0
        ? prev.functions
        : next.functions.length > 0
          ? next.functions
          : prev.functions;
    byRoute.set(next.routePattern, {
      ...prev,
      ...next,
      id: prev.id,
      skipByDefault: preserveSkip,
      locators: mergedLocators,
      functions,
      observedStates:
        next.observedStates.length > 0 ? next.observedStates : prev.observedStates,
    });
  }
  return Array.from(byRoute.values()).sort((a, b) =>
    a.routePattern.localeCompare(b.routePattern),
  );
}

export function mergeDiscoveredFlows(
  existing: DiscoveredAppFlow[],
  incoming: DiscoveredAppFlow[],
): DiscoveredAppFlow[] {
  const byKey = new Map<string, DiscoveredAppFlow>();
  const makeKey = (f: DiscoveredAppFlow) =>
    `${f.startRoute.toLowerCase()}::${f.title.trim().toLowerCase()}`;
  for (const flow of existing) {
    byKey.set(makeKey(flow), flow);
  }
  for (const next of incoming) {
    const key = makeKey(next);
    const prev = byKey.get(key);
    if (prev) {
      byKey.set(key, {
        ...prev,
        ...next,
        id: prev.id,
        promotedRequirementId: prev.promotedRequirementId ?? next.promotedRequirementId,
      });
    } else {
      byKey.set(key, next);
    }
  }
  return Array.from(byKey.values());
}

export function mergeDiscoveryQuestions(
  existing: DiscoveryAgentQuestion[],
  incoming: DiscoveryAgentQuestion[],
): DiscoveryAgentQuestion[] {
  const byKey = new Map<string, DiscoveryAgentQuestion>();
  const makeKey = (q: DiscoveryAgentQuestion) =>
    `${q.routePattern.toLowerCase()}::${q.category}::${q.question.trim().toLowerCase().slice(0, 64)}`;
  for (const q of existing) {
    byKey.set(makeKey(q), q);
  }
  for (const next of incoming) {
    const key = makeKey(next);
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, next);
    }
  }
  return Array.from(byKey.values());
}

export function convertFlowToRequirement(params: {
  flow: DiscoveredAppFlow;
  reqId: string;
  environmentName: string;
  baseUrl: string;
}): ProjectRequirement {
  const { flow, reqId, environmentName, baseUrl } = params;
  const now = new Date().toISOString();
  const cleanBase = baseUrl.trim().replace(/\/$/, '');
  const normalizedRoute = flow.startRoute.startsWith('/')
    ? flow.startRoute
    : `/${flow.startRoute}`;
  const fullUrl = cleanBase
    ? `${cleanBase}${normalizedRoute === '/' ? '' : normalizedRoute}`
    : undefined;

  const stepOutline = flow.steps
    .map(
      (s, i) =>
        `${i + 1}. [${s.fromRoute}] ${s.action} ${s.targetLabel}${s.locator ? ` (${s.locator})` : ''} → ${s.toRoute}: ${s.expectedOutcome}`,
    )
    .join('\n');

  const descriptionParts = [
    flow.description.trim(),
    flow.observedStates.length > 0 ? `Observed UI States: ${flow.observedStates.join(', ')}.` : '',
    stepOutline ? `Discovered Flow Graph:\n${stepOutline}` : '',
  ].filter(Boolean);

  return {
    id: reqId,
    title: flow.title.trim(),
    description: descriptionParts.join('\n\n'),
    acceptanceCriteria: flow.acceptanceCriteria.trim() || undefined,
    priority: flow.priority,
    moduleName: flow.moduleName.trim() || 'General',
    sourceType: 'discovered',
    sourceRef: `Autonomous Discover · ${environmentName} (${normalizedRoute})`,
    sourceUrl: fullUrl,
    routePath: normalizedRoute,
    reviewStatus: 'Draft · Observed',
    createdAt: now,
    updatedAt: now,
  };
}

function normalizeRecordedAction(raw: string): RecordedActionType {
  const lower = raw.toLowerCase();
  if (lower.includes('nav') || lower.includes('open') || lower.includes('visit') || lower.includes('go')) {
    return 'navigate';
  }
  if (lower.includes('fill') || lower.includes('type') || lower.includes('enter') || lower.includes('input')) {
    return 'fill';
  }
  if (lower.includes('select') || lower.includes('choose') || lower.includes('dropdown')) {
    return 'select';
  }
  if (lower.includes('check') || lower.includes('toggle')) {
    return 'check';
  }
  if (lower.includes('assert-url') || lower.includes('redirect')) {
    return 'assert-url';
  }
  if (lower.includes('assert') || lower.includes('verify') || lower.includes('expect')) {
    return 'assert-text';
  }
  if (lower.includes('api') || lower.includes('wait')) {
    return 'api-wait';
  }
  return 'click';
}

export function convertFlowToRecordedSteps(
  flow: DiscoveredAppFlow,
  baseUrl: string,
): RecordedStep[] {
  const now = new Date().toISOString();
  const cleanBase = baseUrl.trim().replace(/\/$/, '');
  const steps: RecordedStep[] = [
    {
      id: `disc-nav-${Date.now()}`,
      action: 'navigate',
      targetLabel: `Open ${flow.startRoute}`,
      selector: cleanBase ? `${cleanBase}${flow.startRoute === '/' ? '' : flow.startRoute}` : flow.startRoute,
      fallbackSelectors: [],
      value: cleanBase ? `${cleanBase}${flow.startRoute === '/' ? '' : flow.startRoute}` : flow.startRoute,
      expectedOutcome: `Loads ${flow.startRoute} (${flow.moduleName}) in default state.`,
      timestamp: now,
    },
  ];

  flow.steps.forEach((step, idx) => {
    steps.push({
      id: `disc-step-${Date.now()}-${idx}`,
      action: normalizeRecordedAction(step.action),
      targetLabel: step.targetLabel || `${step.action} on ${step.fromRoute}`,
      selector: step.locator || step.fromRoute,
      fallbackSelectors: [],
      expectedOutcome:
        step.expectedOutcome ||
        (step.toRoute !== step.fromRoute
          ? `Transitions from ${step.fromRoute} to ${step.toRoute}.`
          : `Completes ${step.action} on ${step.targetLabel}.`),
      timestamp: now,
    });
  });

  return steps;
}

export function upsertRememberedRuleIntoTestData(
  existingDatasets: GeneratedTestDataset[],
  rule: RememberedDiscoveryRule,
): GeneratedTestDataset[] {
  const DATASET_TITLE = 'Discovery Credentials & Test Inputs';
  const now = new Date().toISOString();
  const existingIdx = existingDatasets.findIndex((d) => d.title === DATASET_TITLE);

  const newEntry = {
    category: rule.category,
    label: rule.label,
    routePattern: rule.routePattern || '/',
    value: rule.value,
    savedAt: rule.savedAt,
  };

  if (existingIdx === -1) {
    const dataset: GeneratedTestDataset = {
      id: `data-discovery-${Date.now()}`,
      title: DATASET_TITLE,
      summary:
        'Reusable credentials, test inputs, and business rules saved from Autonomous App Discovery human-in-the-loop answers.',
      structure: 'category, label, routePattern, value, savedAt',
      format: 'json',
      constraint: 'valid',
      recordCount: 1,
      formattedOutput: JSON.stringify([newEntry], null, 2),
      qaNotes: [
        'Automatically reused in future Autonomous App Discovery runs and Playwright MCP executions.',
      ],
      createdAt: now,
      sourceType: 'exploration',
    };
    return [dataset, ...existingDatasets];
  }

  const target = existingDatasets[existingIdx];
  let parsed: Array<Record<string, unknown>> = [];
  try {
    const raw = JSON.parse(target.formattedOutput);
    if (Array.isArray(raw)) {
      parsed = raw;
    }
  } catch {
    parsed = [];
  }

  const filtered = parsed.filter(
    (item) =>
      !(
        String(item.label || '').toLowerCase() === newEntry.label.toLowerCase() &&
        String(item.routePattern || '') === newEntry.routePattern
      ),
  );
  const nextRecords = [...filtered, newEntry];

  const updated: GeneratedTestDataset = {
    ...target,
    recordCount: nextRecords.length,
    formattedOutput: JSON.stringify(nextRecords, null, 2),
  };

  return existingDatasets.map((d, idx) => (idx === existingIdx ? updated : d));
}

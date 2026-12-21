import {
  createDemoEcommerceProject,
  DEMO_ECOMMERCE_PROJECT_ID,
} from './demoEcommerceProject';
import type {
  BugReport,
  DiscoveredAppFlow,
  DiscoveredAppPage,
  FeatureSuite,
  GeneratedTestDataset,
  ProjectRequirement,
  QAProject,
  TestCase,
  TestCategory,
  TestPriority,
  TestRunEntry,
  TestSeverity,
} from '../types/qa';

const BASE_TS = '2026-12-16T09:00:00.000Z';
const RECENT_TS = '2026-12-18T14:30:00.000Z';
const EARLIER_TS = '2026-12-14T11:15:00.000Z';

interface ShowcaseLocatorSpec {
  id: string;
  label: string;
  selector: string;
  tier: 'data-testid' | 'role' | 'label' | 'semantic-css';
  elementType: string;
  region: 'auth' | 'nav' | 'form' | 'table' | 'search-filter' | 'crud' | 'content';
  status: 'Locked' | 'Verified' | 'Discovered';
}

interface ShowcaseCaseSpec {
  id: string;
  title: string;
  category: TestCategory;
  priority: TestPriority;
  severity: TestSeverity;
  reqId: string;
  steps: string[];
  expected: string[];
  data: string;
  runStatus: 'Pass' | 'Fail' | 'Blocked' | 'Not Run';
  actualResult?: string;
}

interface ShowcaseSuiteSpec {
  id: string;
  title: string;
  moduleName: string;
  jiraId: string;
  summary: string;
  reqId: string;
  reqTitle: string;
  reqDesc: string;
  routePath: string;
  cases: ShowcaseCaseSpec[];
}

interface ShowcaseBugSpec {
  id: string;
  title: string;
  summary: string;
  severity: TestSeverity;
  priority: TestPriority;
  status: 'Open' | 'In Progress' | 'Ready for Testing';
  source: 'Manual' | 'AI Playwright';
  suiteId: string;
  suiteTitle: string;
  testCaseId: string;
  testCaseTitle: string;
  reqId: string;
  steps: string[];
  expected: string;
  actual: string;
}

interface ShowcaseProjectSpec {
  id: string;
  key: string;
  name: string;
  description: string;
  releaseVersion: string;
  url: string;
  moduleFolders: string[];
  pages: Array<{
    id: string;
    routePattern: string;
    title: string;
    moduleName: string;
    depth: number;
    observedStates: string[];
    locators: ShowcaseLocatorSpec[];
    functionSummary: string;
  }>;
  flow: {
    id: string;
    title: string;
    moduleName: string;
    startRoute: string;
    description: string;
    acceptanceCriteria: string;
    reqId: string;
    steps: Array<{
      fromRoute: string;
      action: 'click' | 'fill' | 'select' | 'navigate';
      targetLabel: string;
      locator: string;
      toRoute: string;
      expectedOutcome: string;
    }>;
  };
  pendingQuestion: {
    id: string;
    routePattern: string;
    branchLabel: string;
    question: string;
    rationale: string;
    quickOptions: string[];
  };
  rememberedRule: {
    id: string;
    label: string;
    value: string;
    routePattern: string;
  };
  customReq: {
    id: string;
    title: string;
    description: string;
    acceptanceCriteria: string;
    moduleName: string;
    sourceRef: string;
    routePath: string;
  };
  suites: ShowcaseSuiteSpec[];
  dataset: {
    id: string;
    title: string;
    summary: string;
    structure: string;
    formattedOutput: string;
    qaNotes: string[];
    linkedSuiteId: string;
  };
  plan: {
    id: string;
    name: string;
    objective: string;
    scope: string;
  };
  run: {
    id: string;
    name: string;
    cycleName: string;
    environment: 'QA' | 'Staging' | 'UAT';
    assignee: string;
    status: 'In Progress' | 'Completed';
  };
  bugs: ShowcaseBugSpec[];
}

function buildShowcaseProject(spec: ShowcaseProjectSpec): QAProject {
  const discoveredPages: DiscoveredAppPage[] = spec.pages.map((p) => ({
    id: p.id,
    routePattern: p.routePattern,
    sampleUrl: `${spec.url.replace(/\/$/, '')}${p.routePattern.startsWith('/') ? p.routePattern : `/${p.routePattern}`}`,
    title: p.title,
    moduleName: p.moduleName,
    depth: p.depth,
    branchStatus: 'Discovered',
    skipByDefault: false,
    observedStates: p.observedStates,
    lastDiscoveredAt: BASE_TS,
    locators: p.locators.map((loc) => ({
      id: loc.id,
      label: loc.label,
      selector: loc.selector,
      tier: loc.tier,
      region: loc.region,
      elementType: loc.elementType,
      verificationStatus: loc.status,
    })),
    functions: [
      {
        region: p.locators[0]?.region ?? 'content',
        name: `${p.title} Workflow`,
        summary: p.functionSummary,
        controls: p.locators.map((l) => l.label),
      },
    ],
  }));

  const flows: DiscoveredAppFlow[] = [
    {
      id: spec.flow.id,
      title: spec.flow.title,
      moduleName: spec.flow.moduleName,
      startRoute: spec.flow.startRoute,
      description: spec.flow.description,
      acceptanceCriteria: spec.flow.acceptanceCriteria,
      priority: 'P0',
      observedStates: ['default', 'validated', 'completed'],
      promotedRequirementId: spec.flow.reqId,
      lastDiscoveredAt: BASE_TS,
      steps: spec.flow.steps,
    },
  ];

  const suites: FeatureSuite[] = spec.suites.map((s) => {
    const testCases: TestCase[] = s.cases.map((c) => ({
      id: c.id,
      title: c.title,
      category: c.category,
      priority: c.priority,
      severity: c.severity,
      reviewStatus: 'Approved',
      automationReadiness:
        c.category === 'positive' || c.category === 'api' || c.category === 'boundary'
          ? 'Automate'
          : 'Hybrid',
      requirementIds: [c.reqId],
      preconditions: [`User has access to ${spec.url}`],
      testData: c.data,
      steps: c.steps,
      expectedResults: c.expected,
    }));

    return {
      id: s.id,
      suiteTitle: s.title,
      moduleName: s.moduleName,
      featureSummary: s.summary,
      requirement: s.reqDesc,
      acceptanceCriteria: `- ${s.reqTitle} passes functional, boundary, and security checks on ${spec.url}.`,
      depth: 'comprehensive',
      outputStyle: 'hybrid',
      createdAt: EARLIER_TS,
      updatedAt: RECENT_TS,
      jiraId: s.jiraId,
      sourceType: 'exploration',
      linkedDatasetId: spec.dataset.id,
      requirements: [
        {
          id: s.reqId,
          title: s.reqTitle,
          description: s.reqDesc,
          priority: 'P0',
          sourceRef: s.jiraId,
          sourceType: 'discovered',
          routePath: s.routePath,
          reviewStatus: 'Approved',
        },
      ],
      assumptions: [
        `Testing executes against the non-destructive showcase target ${spec.url}.`,
        'Live Safe Mode prevents unintended destructive mutations on shared environments.',
      ],
      riskAreas: [
        {
          area: `${s.moduleName} Validation & Role Guards`,
          severity: 'High',
          rationale: `Missing validation or authorization checks in ${s.moduleName} directly impact client workflows.`,
          clarifyingQuestion: `Are strict RBAC assertions required for every route inside ${s.moduleName}?`,
        },
      ],
      testCases,
    };
  });

  const allCaseRefs = suites.flatMap((s) =>
    s.testCases.map((tc) => ({ suiteId: s.id, testCaseId: tc.id })),
  );

  const runEntries: TestRunEntry[] = suites.flatMap((s) =>
    s.testCases.map((tc, idx) => {
      const specCase = spec.suites
        .find((ss) => ss.id === s.id)!
        .cases.find((cc) => cc.id === tc.id)!;
      const linkedBug = spec.bugs.find((b) => b.testCaseId === tc.id);
      return {
        suiteId: s.id,
        testCaseId: tc.id,
        status: specCase.runStatus,
        executionSource: idx % 2 === 0 ? 'AI Playwright' : 'Manual',
        actualResult:
          specCase.actualResult ??
          (specCase.runStatus === 'Pass'
            ? 'Verified all expected outcomes cleanly.'
            : specCase.runStatus === 'Fail'
              ? linkedBug?.actual ?? 'Assertion mismatch observed during execution.'
              : specCase.runStatus === 'Blocked'
                ? 'Blocked pending environment approval or upstream fix.'
                : ''),
        defectId: linkedBug?.id ?? '',
        linkedBugIds: linkedBug ? [linkedBug.id] : [],
        notes:
          specCase.runStatus === 'Pass'
            ? `Validated on ${spec.url}.`
            : specCase.runStatus === 'Fail'
              ? `Tracked under ${linkedBug?.id ?? 'active defect'}.`
              : '',
        completedSteps:
          specCase.runStatus === 'Pass'
            ? tc.steps.map((_, i) => i)
            : specCase.runStatus === 'Fail'
              ? [0]
              : [],
        durationMs: specCase.runStatus === 'Not Run' ? undefined : 1400 + idx * 350,
        executedAt: specCase.runStatus === 'Not Run' ? undefined : RECENT_TS,
      };
    }),
  );

  const bugs: BugReport[] = spec.bugs.map((b) => ({
    id: b.id,
    title: b.title,
    summary: b.summary,
    severity: b.severity,
    priority: b.priority,
    status: b.status,
    executionSource: b.source,
    environment: spec.run.environment,
    buildVersion: spec.releaseVersion,
    runId: spec.run.id,
    runName: spec.run.name,
    suiteId: b.suiteId,
    suiteTitle: b.suiteTitle,
    testCaseId: b.testCaseId,
    testCaseTitle: b.testCaseTitle,
    stepsToReproduce: b.steps,
    expectedResult: b.expected,
    actualResult: b.actual,
    requirementIds: [b.reqId],
    assignee: spec.run.assignee,
    occurrenceCount: 1,
    createdAt: BASE_TS,
    updatedAt: RECENT_TS,
  }));

  const customRequirements: ProjectRequirement[] = [
    {
      id: spec.customReq.id,
      title: spec.customReq.title,
      description: spec.customReq.description,
      acceptanceCriteria: spec.customReq.acceptanceCriteria,
      priority: 'P2',
      moduleName: spec.customReq.moduleName,
      sourceRef: spec.customReq.sourceRef,
      sourceType: 'jira',
      routePath: spec.customReq.routePath,
      reviewStatus: 'Approved',
      createdAt: EARLIER_TS,
      updatedAt: RECENT_TS,
    },
  ];

  const testDataSets: GeneratedTestDataset[] = [
    {
      id: spec.dataset.id,
      title: spec.dataset.title,
      summary: spec.dataset.summary,
      structure: spec.dataset.structure,
      format: 'json',
      constraint: 'mixed',
      recordCount: 3,
      formattedOutput: spec.dataset.formattedOutput,
      qaNotes: spec.dataset.qaNotes,
      createdAt: BASE_TS,
      linkedSuiteId: spec.dataset.linkedSuiteId,
      linkedSuiteTitle:
        suites.find((s) => s.id === spec.dataset.linkedSuiteId)?.suiteTitle ?? suites[0]?.suiteTitle,
      sourceType: 'suite-sync',
    },
  ];

  const totalLocators = discoveredPages.reduce((sum, p) => sum + p.locators.length, 0);

  return {
    id: spec.id,
    key: spec.key,
    name: spec.name,
    description: spec.description,
    releaseVersion: spec.releaseVersion,
    isDemo: true,
    createdAt: EARLIER_TS,
    updatedAt: RECENT_TS,
    moduleFolders: spec.moduleFolders,
    environmentUrls: {
      devUrl: spec.url,
      qaUrl: spec.url,
      liveUrl: spec.url,
      liveSafeMode: true,
    },
    appDiscovery: {
      scope: {
        maxPages: 8,
        maxDepth: 3,
        skipDiscoveredByDefault: true,
        deltaOnly: false,
        excludePatterns: ['/logout', 'delete', 'cancel-account', 'reset-db'],
      },
      lastCrawledAt: BASE_TS,
      lastEnvironmentName: spec.run.environment,
      lastCrawlSummary: `Mapped ${discoveredPages.length} key routes, ${totalLocators} resilient locators, and end-to-end QA flows on ${spec.url}.`,
      pages: discoveredPages,
      flows,
      questions: [
        {
          id: spec.pendingQuestion.id,
          category: 'destructive',
          routePattern: spec.pendingQuestion.routePattern,
          branchLabel: spec.pendingQuestion.branchLabel,
          question: spec.pendingQuestion.question,
          rationale: spec.pendingQuestion.rationale,
          quickOptions: spec.pendingQuestion.quickOptions,
          status: 'pending',
          createdAt: BASE_TS,
        },
      ],
      rememberedRules: [
        {
          id: spec.rememberedRule.id,
          category: 'test-input',
          label: spec.rememberedRule.label,
          value: spec.rememberedRule.value,
          routePattern: spec.rememberedRule.routePattern,
          savedAt: BASE_TS,
        },
      ],
    },
    customRequirements,
    suites,
    testDataSets,
    testPlans: [
      {
        id: spec.plan.id,
        name: spec.plan.name,
        objective: spec.plan.objective,
        scope: spec.plan.scope,
        releaseTarget: spec.releaseVersion,
        entryCriteria: [
          `Target environment ${spec.url} is reachable`,
          'Smoke suite passes 100% on primary browser',
        ],
        exitCriteria: [
          'All P0 test cases executed with zero open Critical defects',
          'Requirements traceability matrix reviewed by QA Lead',
        ],
        status: 'Active',
        testCaseRefs: allCaseRefs,
        createdAt: EARLIER_TS,
        updatedAt: RECENT_TS,
      },
    ],
    testRuns: [
      {
        id: spec.run.id,
        name: spec.run.name,
        cycleName: spec.run.cycleName,
        sprintOrMilestone: spec.releaseVersion,
        planId: spec.plan.id,
        executionMode: 'Hybrid',
        environment: spec.run.environment,
        browser: 'Chromium',
        buildVersion: spec.releaseVersion,
        assignee: spec.run.assignee,
        status: spec.run.status,
        createdAt: BASE_TS,
        updatedAt: RECENT_TS,
        entries: runEntries,
      },
    ],
    bugs,
  };
}

// ============================================================================
// 9 Additional Showcase Projects (+ existing SauceDemo E-Commerce = 10 total)
// ============================================================================

function createSaasProject(): QAProject {
  return buildShowcaseProject({
    id: 'proj-demo-saas-cloud',
    key: 'SAAS',
    name: 'SaaS Project & Billing Cloud',
    description:
      'Multi-tenant SaaS workspace showcase covering onboarding, task board state persistence, subscription billing guardrails, and role-based team permissions.',
    releaseVersion: 'v4.1.0',
    url: 'https://demo.playwright.dev/todomvc',
    moduleFolders: ['Workspace & Tasks', 'Subscription Billing', 'Team & RBAC'],
    pages: [
      {
        id: 'saas-page-home',
        routePattern: '/',
        title: 'Task Workspace Board',
        moduleName: 'Workspace & Tasks',
        depth: 0,
        observedStates: ['empty-state', 'active-items', 'completed-filter'],
        functionSummary: 'Create, toggle, inline-edit, filter, and persist workspace items across reloads.',
        locators: [
          { id: 'saas-loc-input', label: 'New Task Input', selector: '.new-todo', tier: 'semantic-css', elementType: 'input', region: 'crud', status: 'Locked' },
          { id: 'saas-loc-list', label: 'Task Item List', selector: '.todo-list li', tier: 'semantic-css', elementType: 'table', region: 'content', status: 'Locked' },
          { id: 'saas-loc-count', label: 'Remaining Counter', selector: '[data-testid="todo-count"]', tier: 'data-testid', elementType: 'text', region: 'content', status: 'Verified' },
        ],
      },
      {
        id: 'saas-page-filters',
        routePattern: '/#/active',
        title: 'Filtered Active View',
        moduleName: 'Workspace & Tasks',
        depth: 1,
        observedStates: ['all-tab', 'active-tab', 'completed-tab'],
        functionSummary: 'Switches task state filters via client-side hash routing without losing draft state.',
        locators: [
          { id: 'saas-loc-active', label: 'Active Filter Link', selector: 'getByRole("link", { name: "Active" })', tier: 'role', elementType: 'link', region: 'search-filter', status: 'Locked' },
          { id: 'saas-loc-clear', label: 'Clear Completed Button', selector: 'getByRole("button", { name: "Clear completed" })', tier: 'role', elementType: 'button', region: 'crud', status: 'Verified' },
        ],
      },
    ],
    flow: {
      id: 'saas-flow-task-lifecycle',
      title: 'Create, Complete & Filter Workspace Tasks',
      moduleName: 'Workspace & Tasks',
      startRoute: '/',
      description: 'Validates core SaaS workspace CRUD mutations, local persistence, and completion filtering.',
      acceptanceCriteria: 'Created tasks persist on reload, toggle accurately, and clear from Completed without dropping Active items.',
      reqId: 'SAAS-REQ-001',
      steps: [
        { fromRoute: '/', action: 'fill', targetLabel: 'New Task Input', locator: '.new-todo', toRoute: '/', expectedOutcome: 'Task added to list and counter increments' },
        { fromRoute: '/', action: 'click', targetLabel: 'Active Filter Link', locator: 'getByRole("link", { name: "Active" })', toRoute: '/#/active', expectedOutcome: 'Only incomplete items render' },
      ],
    },
    pendingQuestion: {
      id: 'saas-q-billing',
      routePattern: '/billing',
      branchLabel: 'Plan Downgrade Confirmation',
      question: 'Should automated discovery simulate workspace plan downgrades on the staging tenant?',
      rationale: 'Downgrading a seat tier triggers prorated invoice recalculation and seat lockout warnings.',
      quickOptions: ['Skip destructive downgrade actions', 'Allow on sandbox tenant only'],
    },
    rememberedRule: {
      id: 'saas-rule-tenant',
      label: 'Sandbox Workspace Seed',
      value: '3 sample tasks · Active filter default',
      routePattern: '/',
    },
    customReq: {
      id: 'SAAS-REQ-004',
      title: 'Seat Limit Enforcement & Upgrade Prompt',
      description: 'Block inviting more members than the active subscription seat allowance.',
      acceptanceCriteria: '- Shows clear upgrade modal when seat usage reaches 100%.\n- Allows admins to remove pending invites to free seats.',
      moduleName: 'Subscription Billing',
      sourceRef: 'SAAS-214 · Planned',
      routePath: '/billing',
    },
    suites: [
      {
        id: 'saas-suite-crud',
        title: 'Task Board CRUD & Persistence',
        moduleName: 'Workspace & Tasks',
        jiraId: 'SAAS-101',
        summary: 'Validates task creation, inline edit, completion toggle, and localStorage persistence.',
        reqId: 'SAAS-REQ-001',
        reqTitle: 'Workspace Item Lifecycle & Reload Persistence',
        reqDesc: 'Users can create, toggle, filter, and retain items reliably across browser refreshes.',
        routePath: '/',
        cases: [
          { id: 'SAAS-TC-001', title: 'Create multiple tasks and verify active counter increments', category: 'positive', priority: 'P0', severity: 'Critical', reqId: 'SAAS-REQ-001', data: '{"tasks":["Audit SSO","Ship v4.1"]}', steps: ['Open workspace URL', 'Add "Audit SSO" and "Ship v4.1" via Enter'], expected: ['2 items render', 'Counter reads "2 items left"'], runStatus: 'Pass' },
          { id: 'SAAS-TC-002', title: 'Reject whitespace-only task submission', category: 'boundary', priority: 'P1', severity: 'Medium', reqId: 'SAAS-REQ-001', data: '{"task":"   "}', steps: ['Type three spaces in new task input', 'Press Enter'], expected: ['No empty row is added', 'Counter remains unchanged'], runStatus: 'Pass' },
          { id: 'SAAS-TC-003', title: 'Persist task list and completed state after full reload', category: 'positive', priority: 'P0', severity: 'High', reqId: 'SAAS-REQ-001', data: '{"persist":true}', steps: ['Add one task and mark it complete', 'Reload browser page'], expected: ['Task remains checked after reload'], runStatus: 'Pass' },
        ],
      },
      {
        id: 'saas-suite-security',
        title: 'Input Sanitization & Tenant Isolation',
        moduleName: 'Team & RBAC',
        jiraId: 'SAAS-118',
        summary: 'Ensures XSS payloads and cross-tenant parameters are safely neutralized.',
        reqId: 'SAAS-REQ-002',
        reqTitle: 'Tenant Input Escaping & Role Enforcement',
        reqDesc: 'Task titles, filters, and invite payloads must escape HTML and enforce tenant boundaries.',
        routePath: '/#/active',
        cases: [
          { id: 'SAAS-TC-004', title: 'Escape script tags entered inside task titles', category: 'security', priority: 'P0', severity: 'Critical', reqId: 'SAAS-REQ-002', data: '{"task":"<img src=x onerror=alert(1)>"}', steps: ['Paste XSS payload into task input', 'Press Enter and reload'], expected: ['Rendered literally as text; no script executes'], runStatus: 'Pass' },
          { id: 'SAAS-TC-005', title: 'Keep filter URL intact on Clear Completed action', category: 'negative', priority: 'P2', severity: 'Medium', reqId: 'SAAS-REQ-002', data: '{"route":"/#/active"}', steps: ['Navigate to /#/active', 'Click Clear completed'], expected: ['User remains on Active tab with valid state'], runStatus: 'Fail', actualResult: 'Filter footer hides unexpectedly when zero active items remain after clearing.' },
          { id: 'SAAS-TC-006', title: 'Verify viewer role cannot trigger workspace mutations', category: 'security', priority: 'P0', severity: 'High', reqId: 'SAAS-REQ-002', data: '{"role":"viewer"}', steps: ['Send simulated PATCH with viewer token'], expected: ['API returns HTTP 403 Forbidden'], runStatus: 'Blocked' },
        ],
      },
    ],
    dataset: {
      id: 'saas-ds-1',
      title: 'SaaS Tenant & Task Fixture Set',
      summary: 'Mixed valid, boundary, and XSS payloads for SaaS board testing.',
      structure: 'workspace, planTier, taskTitle, expectedStatus',
      formattedOutput: JSON.stringify([
        { workspace: 'acme-cloud', planTier: 'Enterprise', taskTitle: 'Configure SAML SSO', expectedStatus: 'accepted' },
        { workspace: 'acme-cloud', planTier: 'Starter', taskTitle: '   ', expectedStatus: 'ignored' },
        { workspace: 'beta-labs', planTier: 'Pro', taskTitle: '<script>alert(1)</script>', expectedStatus: 'escaped' },
      ], null, 2),
      qaNotes: ['Covers multi-tenant metadata plus boundary and sanitization checks.'],
      linkedSuiteId: 'saas-suite-crud',
    },
    plan: {
      id: 'saas-plan-1',
      name: 'SaaS v4.1 Release Regression Plan',
      objective: 'Verify task persistence, client routing, and tenant safety prior to v4.1 rollout.',
      scope: 'Workspace & Tasks, Team & RBAC smoke and regression coverage.',
    },
    run: {
      id: 'saas-run-1',
      name: 'Sprint 41 — SaaS Regression Run',
      cycleName: 'Release v4.1 Cycle 1',
      environment: 'Staging',
      assignee: 'QA Automation Bot',
      status: 'In Progress',
    },
    bugs: [
      {
        id: 'SAAS-BUG-001',
        title: 'Filter footer flickers after clearing the final completed item',
        summary: 'Clearing completed items while viewing /#/active temporarily collapses the status bar before empty-state transition.',
        severity: 'Medium',
        priority: 'P2',
        status: 'Open',
        source: 'AI Playwright',
        suiteId: 'saas-suite-security',
        suiteTitle: 'Input Sanitization & Tenant Isolation',
        testCaseId: 'SAAS-TC-005',
        testCaseTitle: 'Keep filter URL intact on Clear Completed action',
        reqId: 'SAAS-REQ-002',
        steps: ['Add 1 completed task', 'Switch to /#/active', 'Click Clear completed'],
        expected: 'Filter state stays deterministic and empty state renders smoothly.',
        actual: 'Footer hides abruptly while URL remains on /#/active.',
      },
    ],
  });
}

function createHealthcareProject(): QAProject {
  return buildShowcaseProject({
    id: 'proj-demo-healthcare-ehr',
    key: 'HLTH',
    name: 'Healthcare Patient Portal & EHR',
    description:
      'HIPAA-aware Electronic Health Record showcase targeting the public OpenEMR demo sandbox. Demonstrates clinical intake, appointment scheduling, and patient privacy guardrails.',
    releaseVersion: 'v7.0.2',
    url: 'https://demo.openemr.io/openemr',
    moduleFolders: ['Patient Intake', 'Appointments', 'Clinical Privacy & Auth'],
    pages: [
      {
        id: 'hlth-page-login',
        routePattern: '/interface/login/login.php',
        title: 'Clinician Sign In',
        moduleName: 'Clinical Privacy & Auth',
        depth: 0,
        observedStates: ['default', 'invalid-credentials', 'authenticated'],
        functionSummary: 'Authenticates clinicians and front-desk staff into the EHR workspace.',
        locators: [
          { id: 'hlth-loc-user', label: 'Username Field', selector: '#authUser', tier: 'semantic-css', elementType: 'input', region: 'auth', status: 'Locked' },
          { id: 'hlth-loc-pass', label: 'Password Field', selector: '#clearPass', tier: 'semantic-css', elementType: 'input', region: 'auth', status: 'Locked' },
          { id: 'hlth-loc-submit', label: 'Login Button', selector: '#login-button', tier: 'semantic-css', elementType: 'button', region: 'auth', status: 'Locked' },
        ],
      },
      {
        id: 'hlth-page-calendar',
        routePattern: '/interface/main/calendar/index.php',
        title: 'Provider Schedule Calendar',
        moduleName: 'Appointments',
        depth: 1,
        observedStates: ['day-view', 'week-view', 'slot-booking'],
        functionSummary: 'Manages provider availability, patient appointment slots, and check-in statuses.',
        locators: [
          { id: 'hlth-loc-search', label: 'Patient Finder Input', selector: 'input[placeholder*="Search"]', tier: 'semantic-css', elementType: 'input', region: 'search-filter', status: 'Verified' },
          { id: 'hlth-loc-new-appt', label: 'New Appointment Button', selector: 'getByRole("button", { name: "Add" })', tier: 'role', elementType: 'button', region: 'crud', status: 'Discovered' },
        ],
      },
    ],
    flow: {
      id: 'hlth-flow-intake',
      title: 'Clinician Login & Patient Search Lookup',
      moduleName: 'Patient Intake',
      startRoute: '/interface/login/login.php',
      description: 'Logs in as authorized clinician and searches synthetic patient chart records.',
      acceptanceCriteria: 'Invalid logins fail without revealing PHI; valid sessions open provider schedule.',
      reqId: 'HLTH-REQ-001',
      steps: [
        { fromRoute: '/interface/login/login.php', action: 'fill', targetLabel: 'Username Field', locator: '#authUser', toRoute: '/interface/login/login.php', expectedOutcome: 'Username accepted' },
        { fromRoute: '/interface/login/login.php', action: 'click', targetLabel: 'Login Button', locator: '#login-button', toRoute: '/interface/main/calendar/index.php', expectedOutcome: 'Provider calendar loads with zero console errors' },
      ],
    },
    pendingQuestion: {
      id: 'hlth-q-phi',
      routePattern: '/interface/patient_file/summary/demographics.php',
      branchLabel: 'Synthetic PHI Masking Rule',
      question: 'Should automated screenshots redact DOB and MRN fields automatically during AI runs?',
      rationale: 'Even in QA/UAT sandboxes, healthcare compliance teams often mandate masked evidence artifacts.',
      quickOptions: ['Redact DOB/MRN in artifacts', 'Use synthetic demo patients only'],
    },
    rememberedRule: {
      id: 'hlth-rule-creds',
      label: 'Public OpenEMR Sandbox Account',
      value: 'admin / pass (public demo only)',
      routePattern: '/interface/login/login.php',
    },
    customReq: {
      id: 'HLTH-REQ-003',
      title: 'Idle Session Auto-Lock After 15 Minutes (HIPAA)',
      description: 'Automatically lock clinician EHR sessions after inactivity to prevent unattended PHI exposure.',
      acceptanceCriteria: '- Displays lock modal after 15 minutes idle.\n- Re-authentication restores the active chart tab.',
      moduleName: 'Clinical Privacy & Auth',
      sourceRef: 'HLTH-309 · Compliance',
      routePath: '/interface/main/tabs/main.php',
    },
    suites: [
      {
        id: 'hlth-suite-auth',
        title: 'EHR Authentication & Session Privacy',
        moduleName: 'Clinical Privacy & Auth',
        jiraId: 'HLTH-104',
        summary: 'Validates clinician sign-in, lockout messaging, and PHI session isolation.',
        reqId: 'HLTH-REQ-001',
        reqTitle: 'Authorized Clinician Access Control',
        reqDesc: 'Only authenticated providers can access patient charts and calendar endpoints.',
        routePath: '/interface/login/login.php',
        cases: [
          { id: 'HLTH-TC-001', title: 'Authenticate clinician into EHR dashboard', category: 'positive', priority: 'P0', severity: 'Critical', reqId: 'HLTH-REQ-001', data: '{"role":"clinician"}', steps: ['Open OpenEMR login', 'Enter valid credentials', 'Click Login'], expected: ['Calendar and patient menu render'], runStatus: 'Pass' },
          { id: 'HLTH-TC-002', title: 'Block unauthenticated direct access to patient summary URL', category: 'security', priority: 'P0', severity: 'Critical', reqId: 'HLTH-REQ-001', data: '{"session":null}', steps: ['Clear cookies', 'Navigate directly to demographics route'], expected: ['Redirects to login without exposing patient data'], runStatus: 'Pass' },
          { id: 'HLTH-TC-003', title: 'Reject empty clinician credentials with neutral error', category: 'negative', priority: 'P1', severity: 'High', reqId: 'HLTH-REQ-001', data: '{"user":"","pass":""}', steps: ['Submit blank login form'], expected: ['Generic invalid login alert shown'], runStatus: 'Pass' },
        ],
      },
      {
        id: 'hlth-suite-appt',
        title: 'Appointment Scheduling & Conflict Rules',
        moduleName: 'Appointments',
        jiraId: 'HLTH-212',
        summary: 'Tests double-booking warnings, date boundaries, and status transitions.',
        reqId: 'HLTH-REQ-002',
        reqTitle: 'Provider Slot Availability Validation',
        reqDesc: 'Scheduling must flag overlapping provider slots and invalid appointment durations.',
        routePath: '/interface/main/calendar/index.php',
        cases: [
          { id: 'HLTH-TC-004', title: 'Schedule synthetic patient follow-up within clinic hours', category: 'positive', priority: 'P0', severity: 'High', reqId: 'HLTH-REQ-002', data: '{"durationMin":30}', steps: ['Open slot dialog', 'Select synthetic patient', 'Save 30m visit'], expected: ['Appointment appears on provider timeline'], runStatus: 'Pass' },
          { id: 'HLTH-TC-005', title: 'Warn when double-booking the same provider slot', category: 'boundary', priority: 'P1', severity: 'High', reqId: 'HLTH-REQ-002', data: '{"overlap":true}', steps: ['Create second visit at identical time slot'], expected: ['Conflict warning dialog displayed'], runStatus: 'Fail', actualResult: 'Warning toast disappears before clinician can review overlapping MRN.' },
          { id: 'HLTH-TC-006', title: 'Validate FHIR patient lookup API status codes', category: 'api', priority: 'P1', severity: 'Medium', reqId: 'HLTH-REQ-002', data: '{"endpoint":"/apis/default/fhir/Patient"}', steps: ['Query Patient endpoint without Bearer token'], expected: ['Returns 401 Unauthorized'], runStatus: 'Not Run' },
        ],
      },
    ],
    dataset: {
      id: 'hlth-ds-1',
      title: 'Synthetic Patient Intake Records',
      summary: 'Non-PHI synthetic demographics for EHR QA testing.',
      structure: 'mrn, fullName, visitType, durationMin',
      formattedOutput: JSON.stringify([
        { mrn: 'SYN-10042', fullName: 'Jordan Taylor', visitType: 'Annual Wellness', durationMin: 30 },
        { mrn: 'SYN-10043', fullName: 'Samira Patel', visitType: 'Follow-Up', durationMin: 15 },
        { mrn: 'SYN-10044', fullName: 'Morgan Ellis', visitType: 'Telehealth', durationMin: 0 },
      ], null, 2),
      qaNotes: ['100% synthetic records — never upload real PHI into QA environments.'],
      linkedSuiteId: 'hlth-suite-appt',
    },
    plan: {
      id: 'hlth-plan-1',
      name: 'Healthcare EHR HIPAA Smoke & Scheduling Plan',
      objective: 'Confirm clinical auth isolation, scheduling accuracy, and FHIR API security.',
      scope: 'Patient Intake, Appointments, Clinical Privacy & Auth.',
    },
    run: {
      id: 'hlth-run-1',
      name: 'OpenEMR v7.0.2 Compliance Run',
      cycleName: 'Q4 Clinical Release',
      environment: 'UAT',
      assignee: 'Clinical QA Team',
      status: 'In Progress',
    },
    bugs: [
      {
        id: 'HLTH-BUG-001',
        title: 'Double-booking conflict warning auto-dismisses after 2 seconds',
        summary: 'Overlapping appointment alerts disappear too quickly for front-desk verification.',
        severity: 'High',
        priority: 'P1',
        status: 'Open',
        source: 'Manual',
        suiteId: 'hlth-suite-appt',
        suiteTitle: 'Appointment Scheduling & Conflict Rules',
        testCaseId: 'HLTH-TC-005',
        testCaseTitle: 'Warn when double-booking the same provider slot',
        reqId: 'HLTH-REQ-002',
        steps: ['Book 10:00 AM slot for Provider A', 'Book a second visit at 10:00 AM for Provider A'],
        expected: 'Persistent modal requires explicit override confirmation.',
        actual: 'Brief toast dismisses automatically without confirmation.',
      },
    ],
  });
}

function createCrmProject(): QAProject {
  return buildShowcaseProject({
    id: 'proj-demo-crm-pipeline',
    key: 'CRM',
    name: 'CRM Sales Pipeline & Accounts',
    description:
      'B2B CRM showcase targeting the public EspoCRM demo. Covers lead qualification, opportunity stage transitions, account deduplication, and REST API permissions.',
    releaseVersion: 'v8.4.0',
    url: 'https://demo.espocrm.com',
    moduleFolders: ['Leads & Contacts', 'Opportunities', 'REST API & Roles'],
    pages: [
      {
        id: 'crm-page-login',
        routePattern: '/',
        title: 'CRM Sales Console Sign In',
        moduleName: 'REST API & Roles',
        depth: 0,
        observedStates: ['default', 'authenticated'],
        functionSummary: 'Provides access to leads, accounts, pipeline kanban, and activity streams.',
        locators: [
          { id: 'crm-loc-user', label: 'Username Select/Input', selector: '#field-userName', tier: 'semantic-css', elementType: 'input', region: 'auth', status: 'Locked' },
          { id: 'crm-loc-login', label: 'Login Button', selector: '#btn-login', tier: 'semantic-css', elementType: 'button', region: 'auth', status: 'Locked' },
        ],
      },
      {
        id: 'crm-page-opps',
        routePattern: '/#Opportunity',
        title: 'Opportunities Pipeline List',
        moduleName: 'Opportunities',
        depth: 1,
        observedStates: ['list-view', 'kanban-view', 'create-modal'],
        functionSummary: 'Tracks deal stages, close dates, revenue forecast totals, and owner assignments.',
        locators: [
          { id: 'crm-loc-create', label: 'Create Opportunity Button', selector: '[data-name="create"]', tier: 'data-testid', elementType: 'button', region: 'crud', status: 'Verified' },
          { id: 'crm-loc-search', label: 'Pipeline Search Box', selector: 'input.text-filter', tier: 'semantic-css', elementType: 'input', region: 'search-filter', status: 'Verified' },
        ],
      },
    ],
    flow: {
      id: 'crm-flow-lead-convert',
      title: 'Lead Qualification to Opportunity Pipeline',
      moduleName: 'Leads & Contacts',
      startRoute: '/#Lead',
      description: 'Validates lead creation, email format check, and opportunity stage forecasting.',
      acceptanceCriteria: 'Converted leads create linked Account and Opportunity records without duplicate contacts.',
      reqId: 'CRM-REQ-001',
      steps: [
        { fromRoute: '/#Lead', action: 'click', targetLabel: 'Create Opportunity Button', locator: '[data-name="create"]', toRoute: '/#Opportunity', expectedOutcome: 'New deal modal opens with required field markers' },
      ],
    },
    pendingQuestion: {
      id: 'crm-q-email',
      routePattern: '/#Lead/create',
      branchLabel: 'Outbound Email Suppression',
      question: 'Should automated lead assignment tests suppress outbound SMTP notifications?',
      rationale: 'Prevent sending real notification emails while executing regression cycles on shared CRM demos.',
      quickOptions: ['Suppress SMTP in QA', 'Route to mailtrap inbox'],
    },
    rememberedRule: {
      id: 'crm-rule-stage',
      label: 'Default Deal Stage',
      value: 'Prospecting -> Qualification -> Closed Won',
      routePattern: '/#Opportunity',
    },
    customReq: {
      id: 'CRM-REQ-003',
      title: 'Duplicate Account Fuzzy Matching Warning',
      description: 'Warn sales reps when creating an account with a similar domain or company name.',
      acceptanceCriteria: '- Flags existing records matching domain root.\n- Offers Merge or Continue options.',
      moduleName: 'Leads & Contacts',
      sourceRef: 'CRM-410 · Backlog',
      routePath: '/#Account/create',
    },
    suites: [
      {
        id: 'crm-suite-leads',
        title: 'Lead Capture & Conversion Accuracy',
        moduleName: 'Leads & Contacts',
        jiraId: 'CRM-112',
        summary: 'Ensures lead creation, validation, and conversion preserve contact metadata.',
        reqId: 'CRM-REQ-001',
        reqTitle: 'Lead Qualification & Account Linkage',
        reqDesc: 'Converting a qualified lead links Account, Contact, and Opportunity accurately.',
        routePath: '/#Lead',
        cases: [
          { id: 'CRM-TC-001', title: 'Create B2B lead with valid corporate email and phone', category: 'positive', priority: 'P0', severity: 'Critical', reqId: 'CRM-REQ-001', data: '{"company":"Northwind Corp"}', steps: ['Open Leads -> Create', 'Populate required fields', 'Click Save'], expected: ['Lead detail view displays Status: New'], runStatus: 'Pass' },
          { id: 'CRM-TC-002', title: 'Reject malformed lead email address', category: 'negative', priority: 'P1', severity: 'Medium', reqId: 'CRM-REQ-001', data: '{"email":"invalid@@corp"}', steps: ['Enter invalid email format', 'Click Save'], expected: ['Inline validation blocks save'], runStatus: 'Pass' },
          { id: 'CRM-TC-003', title: 'Preserve deal amount decimals up to 2 places', category: 'boundary', priority: 'P1', severity: 'High', reqId: 'CRM-REQ-001', data: '{"amount":125000.75}', steps: ['Create Opportunity with $125,000.75', 'Reload pipeline'], expected: ['Forecast displays exact $125,000.75'], runStatus: 'Pass' },
        ],
      },
      {
        id: 'crm-suite-api',
        title: 'Pipeline Stage Rules & API RBAC',
        moduleName: 'REST API & Roles',
        jiraId: 'CRM-208',
        summary: 'Covers pipeline search, API pagination, and territory access control.',
        reqId: 'CRM-REQ-002',
        reqTitle: 'Territory Scope & REST Endpoint Protection',
        reqDesc: 'Reps only see assigned territory records across UI and REST API.',
        routePath: '/#Opportunity',
        cases: [
          { id: 'CRM-TC-004', title: 'Filter opportunities by Closed Won stage', category: 'positive', priority: 'P1', severity: 'Medium', reqId: 'CRM-REQ-002', data: '{"stage":"Closed Won"}', steps: ['Apply stage filter', 'Verify returned rows'], expected: ['Every row matches Closed Won'], runStatus: 'Pass' },
          { id: 'CRM-TC-005', title: 'Validate GET /api/v1/Opportunity rejects anonymous caller', category: 'api', priority: 'P0', severity: 'Critical', reqId: 'CRM-REQ-002', data: '{"auth":false}', steps: ['Call Opportunity API without credentials'], expected: ['HTTP 401 returned'], runStatus: 'Pass' },
          { id: 'CRM-TC-006', title: 'Prevent dragging Closed Lost deal back without manager role', category: 'security', priority: 'P1', severity: 'High', reqId: 'CRM-REQ-002', data: '{"role":"rep"}', steps: ['Drag Closed Lost card to Proposal'], expected: ['Transition rejected with permission banner'], runStatus: 'Fail', actualResult: 'UI momentarily moves card before server error reverts it without explanation.' },
        ],
      },
    ],
    dataset: {
      id: 'crm-ds-1',
      title: 'CRM Leads & Opportunities Dataset',
      summary: 'Representative B2B accounts, deal sizes, and validation edge cases.',
      structure: 'account, email, stage, amount',
      formattedOutput: JSON.stringify([
        { account: 'Northwind Corp', email: 'buyer@northwind.example', stage: 'Qualification', amount: 48000 },
        { account: 'Globex Systems', email: 'invalid-email', stage: 'Prospecting', amount: 15000 },
        { account: 'Initech LLC', email: 'vp@initech.example', stage: 'Closed Won', amount: 125000.75 },
      ], null, 2),
      qaNotes: ['Covers decimal forecast precision and negative email check.'],
      linkedSuiteId: 'crm-suite-leads',
    },
    plan: {
      id: 'crm-plan-1',
      name: 'CRM v8.4 Revenue Pipeline Test Plan',
      objective: 'Ensure accurate lead conversion, deal forecasting, and RBAC security.',
      scope: 'Leads, Opportunities, REST API permission checks.',
    },
    run: {
      id: 'crm-run-1',
      name: 'Q4 Sales Pipeline Cycle',
      cycleName: 'CRM v8.4 Regression',
      environment: 'QA',
      assignee: 'RevOps QA',
      status: 'Completed',
    },
    bugs: [
      {
        id: 'CRM-BUG-001',
        title: 'Kanban card silently snaps back on unauthorized stage change',
        summary: 'Non-manager users receive no inline feedback when dragging a Closed Lost opportunity.',
        severity: 'Medium',
        priority: 'P1',
        status: 'In Progress',
        source: 'AI Playwright',
        suiteId: 'crm-suite-api',
        suiteTitle: 'Pipeline Stage Rules & API RBAC',
        testCaseId: 'CRM-TC-006',
        testCaseTitle: 'Prevent dragging Closed Lost deal back without manager role',
        reqId: 'CRM-REQ-002',
        steps: ['Sign in as standard rep', 'Drag Closed Lost card into Proposal column'],
        expected: 'Clear toast explains manager permission is required.',
        actual: 'Card reverts with no error message shown.',
      },
    ],
  });
}

function createPeopleSoftProject(): QAProject {
  return buildShowcaseProject({
    id: 'proj-demo-peoplesoft-hcm',
    key: 'PSFT',
    name: 'PeopleSoft HCM & Payroll',
    description:
      'Enterprise ERP/HCM testing showcase modeled for PeopleSoft HR, Employee Self-Service, Time & Leave, and Payroll validation (pointed at the live public OrangeHRM demo sandbox).',
    releaseVersion: 'v9.2-PUM49',
    url: 'https://opensource-demo.orangehrmlive.com',
    moduleFolders: ['Core HR & Workforce', 'Leave & Timecards', 'Payroll & Approval'],
    pages: [
      {
        id: 'psft-page-login',
        routePattern: '/web/index.php/auth/login',
        title: 'HCM Employee Portal Sign In',
        moduleName: 'Core HR & Workforce',
        depth: 0,
        observedStates: ['default', 'invalid-password', 'authenticated'],
        functionSummary: 'Authenticates HR admins, managers, and employees into self-service.',
        locators: [
          { id: 'psft-loc-user', label: 'Employee Username', selector: 'input[name="username"]', tier: 'semantic-css', elementType: 'input', region: 'auth', status: 'Locked' },
          { id: 'psft-loc-pass', label: 'Employee Password', selector: 'input[name="password"]', tier: 'semantic-css', elementType: 'input', region: 'auth', status: 'Locked' },
          { id: 'psft-loc-btn', label: 'Sign In Button', selector: 'getByRole("button", { name: "Login" })', tier: 'role', elementType: 'button', region: 'auth', status: 'Locked' },
        ],
      },
      {
        id: 'psft-page-pim',
        routePattern: '/web/index.php/pim/viewEmployeeList',
        title: 'Workforce Directory (PIM)',
        moduleName: 'Core HR & Workforce',
        depth: 1,
        observedStates: ['directory-list', 'filtered-results'],
        functionSummary: 'Searches employee job records, department hierarchy, and employment statuses.',
        locators: [
          { id: 'psft-loc-add-emp', label: 'Add Employee Button', selector: 'getByRole("button", { name: "Add" })', tier: 'role', elementType: 'button', region: 'crud', status: 'Verified' },
          { id: 'psft-loc-search-btn', label: 'Search Directory Button', selector: 'getByRole("button", { name: "Search" })', tier: 'role', elementType: 'button', region: 'search-filter', status: 'Verified' },
        ],
      },
    ],
    flow: {
      id: 'psft-flow-leave',
      title: 'Employee Leave Request & Manager Approval',
      moduleName: 'Leave & Timecards',
      startRoute: '/web/index.php/auth/login',
      description: 'Validates HCM sign-in, workforce lookup, and PTO balance deduction workflow.',
      acceptanceCriteria: 'Leave dates cannot overlap existing approved requests or exceed available accrual balance.',
      reqId: 'PSFT-REQ-001',
      steps: [
        { fromRoute: '/web/index.php/auth/login', action: 'click', targetLabel: 'Sign In Button', locator: 'getByRole("button", { name: "Login" })', toRoute: '/web/index.php/pim/viewEmployeeList', expectedOutcome: 'Workforce dashboard loads cleanly' },
      ],
    },
    pendingQuestion: {
      id: 'psft-q-payroll',
      routePattern: '/web/index.php/payroll',
      branchLabel: 'Payroll Cutoff Guardrail',
      question: 'Should PeopleSoft/HCM regression runs execute retroactive pay recalculations during UAT?',
      rationale: 'Retroactive adjustments impact historical pay period audit logs.',
      quickOptions: ['Read-only payroll audit checks', 'Run in cloned UAT pay group'],
    },
    rememberedRule: {
      id: 'psft-rule-login',
      label: 'Public HCM Demo Credentials',
      value: 'Admin / admin123 (OrangeHRM sandbox)',
      routePattern: '/web/index.php/auth/login',
    },
    customReq: {
      id: 'PSFT-REQ-003',
      title: 'Retroactive Pay Effective-Date Audit Trail',
      description: 'Log every backdated compensation change with approver ID, reason code, and timestamp.',
      acceptanceCriteria: '- Audit report reflects before/after gross rate.\n- Export matches SOX control template.',
      moduleName: 'Payroll & Approval',
      sourceRef: 'PSFT-904 · SOX Audit',
      routePath: '/web/index.php/pim/viewEmployeeList',
    },
    suites: [
      {
        id: 'psft-suite-hr',
        title: 'Core HR Records & Directory Search',
        moduleName: 'Core HR & Workforce',
        jiraId: 'PSFT-102',
        summary: 'Verifies HCM login, employee creation validation, and effective-dated lookup.',
        reqId: 'PSFT-REQ-001',
        reqTitle: 'Employee Master Data Integrity',
        reqDesc: 'HR administrators must search and maintain accurate employee IDs and departments.',
        routePath: '/web/index.php/pim/viewEmployeeList',
        cases: [
          { id: 'PSFT-TC-001', title: 'Authenticate HR admin and load Workforce Directory', category: 'positive', priority: 'P0', severity: 'Critical', reqId: 'PSFT-REQ-001', data: '{"user":"Admin"}', steps: ['Enter Admin credentials', 'Click Login', 'Navigate to PIM'], expected: ['Employee grid loads with active rows'], runStatus: 'Pass' },
          { id: 'PSFT-TC-002', title: 'Block duplicate Employee ID on new hire onboarding', category: 'negative', priority: 'P0', severity: 'High', reqId: 'PSFT-REQ-001', data: '{"employeeId":"0001"}', steps: ['Click Add Employee', 'Enter existing Employee ID', 'Save'], expected: ['Validation displays "Employee Id already exists"'], runStatus: 'Pass' },
          { id: 'PSFT-TC-003', title: 'Validate future effective date beyond payroll year', category: 'boundary', priority: 'P1', severity: 'Medium', reqId: 'PSFT-REQ-001', data: '{"effectiveDate":"2099-12-31"}', steps: ['Filter/submit extreme future date'], expected: ['Graceful validation or zero-row empty state'], runStatus: 'Pass' },
        ],
      },
      {
        id: 'psft-suite-leave',
        title: 'Leave Balances & Role Approvals',
        moduleName: 'Leave & Timecards',
        jiraId: 'PSFT-219',
        summary: 'Validates accrual rules, negative leave prevention, and manager approval routing.',
        reqId: 'PSFT-REQ-002',
        reqTitle: 'Leave Accrual & Approval Workflow',
        reqDesc: 'Employees cannot overdraw PTO and only direct managers can approve time off.',
        routePath: '/web/index.php/leave/viewLeaveList',
        cases: [
          { id: 'PSFT-TC-004', title: 'Approve pending PTO request as manager role', category: 'positive', priority: 'P0', severity: 'High', reqId: 'PSFT-REQ-002', data: '{"days":2}', steps: ['Open Leave List', 'Click Approve on pending row'], expected: ['Status updates to Scheduled and balance drops by 2'], runStatus: 'Pass' },
          { id: 'PSFT-TC-005', title: 'Prevent submitting leave request with End Date before Start Date', category: 'boundary', priority: 'P1', severity: 'High', reqId: 'PSFT-REQ-002', data: '{"start":"2026-12-20","end":"2026-12-18"}', steps: ['Select inverted date range', 'Click Apply'], expected: ['Inline error blocks submission'], runStatus: 'Fail', actualResult: 'Form permits inverted date entry until server submit returns generic error.' },
          { id: 'PSFT-TC-006', title: 'Verify non-manager cannot approve subordinate leave via API', category: 'security', priority: 'P0', severity: 'Critical', reqId: 'PSFT-REQ-002', data: '{"role":"employee"}', steps: ['Attempt approval PUT as self-service user'], expected: ['HTTP 403 Forbidden'], runStatus: 'Blocked' },
        ],
      },
    ],
    dataset: {
      id: 'psft-ds-1',
      title: 'PeopleSoft / HCM Test Employee Matrix',
      summary: 'Job codes, departments, and leave date boundaries for ERP regression.',
      structure: 'empId, dept, jobCode, ptoDays',
      formattedOutput: JSON.stringify([
        { empId: 'EMP-4010', dept: 'Finance', jobCode: 'PAYROLL_ANL', ptoDays: 12 },
        { empId: 'EMP-4011', dept: 'Engineering', jobCode: 'SR_DEV', ptoDays: 0 },
        { empId: 'EMP-4010', dept: 'Finance', jobCode: 'DUP_CHECK', ptoDays: -2 },
      ], null, 2),
      qaNotes: ['Includes duplicate ID and negative PTO boundary scenarios.'],
      linkedSuiteId: 'psft-suite-hr',
    },
    plan: {
      id: 'psft-plan-1',
      name: 'PeopleSoft PUM 49 Upgrade Validation Plan',
      objective: 'Verify Core HR, Leave approvals, and payroll-safe role isolation.',
      scope: 'Core HR, Leave & Timecards, Payroll Security.',
    },
    run: {
      id: 'psft-run-1',
      name: 'PUM 49 Enterprise HCM Regression',
      cycleName: 'Quarterly ERP Patch',
      environment: 'UAT',
      assignee: 'ERP QA Lead',
      status: 'In Progress',
    },
    bugs: [
      {
        id: 'PSFT-BUG-001',
        title: 'Leave form allows End Date earlier than Start Date before submit',
        summary: 'Client-side validation misses inverted leave date ranges prior to server round-trip.',
        severity: 'Medium',
        priority: 'P1',
        status: 'Open',
        source: 'Manual',
        suiteId: 'psft-suite-leave',
        suiteTitle: 'Leave Balances & Role Approvals',
        testCaseId: 'PSFT-TC-005',
        testCaseTitle: 'Prevent submitting leave request with End Date before Start Date',
        reqId: 'PSFT-REQ-002',
        steps: ['Open Apply Leave', 'Choose Start = Dec 20, End = Dec 18', 'Observe error timing'],
        expected: 'Immediate inline date error disables Apply button.',
        actual: 'No inline warning until server rejects submission.',
      },
    ],
  });
}

function createWebDeveloperProject(): QAProject {
  return buildShowcaseProject({
    id: 'proj-demo-webdev-portal',
    key: 'WEBD',
    name: 'Web Developer Tooling & QA Sandbox',
    description:
      'Web engineering showcase targeting Practice Software Testing (Toolshop). Demonstrates responsive UI audits, accessible form validation, catalog filtering, and API contract checks.',
    releaseVersion: 'v5.0.0',
    url: 'https://practicesoftwaretesting.com',
    moduleFolders: ['UI & Accessibility', 'Catalog & Filtering', 'API Contracts'],
    pages: [
      {
        id: 'webd-page-home',
        routePattern: '/',
        title: 'Toolshop Storefront Home',
        moduleName: 'Catalog & Filtering',
        depth: 0,
        observedStates: ['default', 'category-filtered', 'search-empty'],
        functionSummary: 'Provides live search, category/brand checkboxes, price slider, and sort controls.',
        locators: [
          { id: 'webd-loc-search', label: 'Search Query Input', selector: '[data-test="search-query"]', tier: 'data-testid', elementType: 'input', region: 'search-filter', status: 'Locked' },
          { id: 'webd-loc-sort', label: 'Sort Dropdown', selector: '[data-test="sort"]', tier: 'data-testid', elementType: 'select', region: 'search-filter', status: 'Locked' },
          { id: 'webd-loc-card', label: 'Product Card', selector: '.card', tier: 'semantic-css', elementType: 'card', region: 'content', status: 'Verified' },
        ],
      },
      {
        id: 'webd-page-contact',
        routePattern: '/contact',
        title: 'Developer Support Contact Form',
        moduleName: 'UI & Accessibility',
        depth: 1,
        observedStates: ['blank', 'validation-errors', 'submitted'],
        functionSummary: 'Validates message length, email syntax, attachment rules, and keyboard focus order.',
        locators: [
          { id: 'webd-loc-msg', label: 'Contact Message Textarea', selector: '[data-test="message"]', tier: 'data-testid', elementType: 'textarea', region: 'form', status: 'Locked' },
          { id: 'webd-loc-send', label: 'Send Message Button', selector: '[data-test="contact-submit"]', tier: 'data-testid', elementType: 'button', region: 'form', status: 'Locked' },
        ],
      },
    ],
    flow: {
      id: 'webd-flow-search',
      title: 'Keyboard-Accessible Search & Sort Flow',
      moduleName: 'Catalog & Filtering',
      startRoute: '/',
      description: 'Validates search debounce, sort order, empty-state messaging, and mobile responsiveness.',
      acceptanceCriteria: 'Search results match query case-insensitively and clear cleanly with Escape/Clear button.',
      reqId: 'WEBD-REQ-001',
      steps: [
        { fromRoute: '/', action: 'fill', targetLabel: 'Search Query Input', locator: '[data-test="search-query"]', toRoute: '/', expectedOutcome: 'Filtered product cards update cleanly' },
        { fromRoute: '/', action: 'select', targetLabel: 'Sort Dropdown', locator: '[data-test="sort"]', toRoute: '/', expectedOutcome: 'Cards reorder by selected price/name rule' },
      ],
    },
    pendingQuestion: {
      id: 'webd-q-a11y',
      routePattern: '/',
      branchLabel: 'WCAG 2.1 AA Threshold',
      question: 'Should CI fail builds on moderate color-contrast warnings or only serious/critical violations?',
      rationale: 'Defining a strict accessibility gate keeps releases accessible without blocking minor WIP tweaks.',
      quickOptions: ['Fail on Serious/Critical only', 'Fail on all AA warnings'],
    },
    rememberedRule: {
      id: 'webd-rule-viewport',
      label: 'Responsive Breakpoint Matrix',
      value: '390x844 (Mobile) · 1280x720 (Desktop)',
      routePattern: '/',
    },
    customReq: {
      id: 'WEBD-REQ-003',
      title: 'Core Web Vitals Budget Enforcement (LCP < 2.5s)',
      description: 'Keep homepage LCP under 2.5s and CLS below 0.1 on throttled 4G profiles.',
      acceptanceCriteria: '- Lighthouse CI checks pass on every PR.\n- Images declare explicit width/height.',
      moduleName: 'UI & Accessibility',
      sourceRef: 'WEBD-512 · Performance',
      routePath: '/',
    },
    suites: [
      {
        id: 'webd-suite-ui',
        title: 'Responsive UI & Contact Form Validation',
        moduleName: 'UI & Accessibility',
        jiraId: 'WEBD-101',
        summary: 'Validates form error states, keyboard navigation, and accessible labels.',
        reqId: 'WEBD-REQ-001',
        reqTitle: 'Accessible Forms & Responsive Search',
        reqDesc: 'All interactive filters and forms must be keyboard operable with clear inline feedback.',
        routePath: '/contact',
        cases: [
          { id: 'WEBD-TC-001', title: 'Search products using case-insensitive keyword', category: 'positive', priority: 'P0', severity: 'High', reqId: 'WEBD-REQ-001', data: '{"query":"hammer"}', steps: ['Enter "hammer" in search box', 'Submit search'], expected: ['Matching tools render'], runStatus: 'Pass' },
          { id: 'WEBD-TC-002', title: 'Reject contact message shorter than 50 characters', category: 'boundary', priority: 'P1', severity: 'Medium', reqId: 'WEBD-REQ-001', data: '{"message":"hi"}', steps: ['Open /contact', 'Submit short message'], expected: ['Validation displays minimum length message'], runStatus: 'Pass' },
          { id: 'WEBD-TC-003', title: 'Tab focus order stays logical across filter sidebar', category: 'positive', priority: 'P2', severity: 'Medium', reqId: 'WEBD-REQ-001', data: '{"viewport":"1280x720"}', steps: ['Press Tab through search and sort controls'], expected: ['Visible focus indicator follows reading order'], runStatus: 'Pass' },
        ],
      },
      {
        id: 'webd-suite-api',
        title: 'Catalog REST API & Negative Handling',
        moduleName: 'API Contracts',
        jiraId: 'WEBD-204',
        summary: 'Verifies JSON schema fields, pagination bounds, and invalid ID responses.',
        reqId: 'WEBD-REQ-002',
        reqTitle: 'Predictable REST Error Contracts',
        reqDesc: 'API endpoints must return consistent 400/404 JSON payloads with no stack traces.',
        routePath: '/',
        cases: [
          { id: 'WEBD-TC-004', title: 'Verify invalid product ID returns 404 JSON without stack trace', category: 'api', priority: 'P0', severity: 'High', reqId: 'WEBD-REQ-002', data: '{"id":"non-existent-999"}', steps: ['GET /products/non-existent-999'], expected: ['Status 404 and clean JSON error'], runStatus: 'Pass' },
          { id: 'WEBD-TC-005', title: 'Handle empty search query gracefully with no broken grid', category: 'negative', priority: 'P1', severity: 'Low', reqId: 'WEBD-REQ-002', data: '{"query":"zzzzzz999"}', steps: ['Search for nonexistent term'], expected: ['Friendly "No products found" message renders'], runStatus: 'Pass' },
          { id: 'WEBD-TC-006', title: 'Reject oversized file upload on contact form', category: 'security', priority: 'P1', severity: 'High', reqId: 'WEBD-REQ-002', data: '{"fileType":"exe"}', steps: ['Attempt uploading disallowed file type'], expected: ['Upload blocked with allowed-extension note'], runStatus: 'Not Run' },
        ],
      },
    ],
    dataset: {
      id: 'webd-ds-1',
      title: 'Web Dev Search & Validation Vectors',
      summary: 'Search keywords, message lengths, and API negative IDs.',
      structure: 'query, expectedMatch, messageLength',
      formattedOutput: JSON.stringify([
        { query: 'Pliers', expectedMatch: true, messageLength: 64 },
        { query: 'zzznomatch', expectedMatch: false, messageLength: 12 },
        { query: '<b>bold</b>', expectedMatch: false, messageLength: 50 },
      ], null, 2),
      qaNotes: ['Checks both happy-path search and HTML escaping.'],
      linkedSuiteId: 'webd-suite-ui',
    },
    plan: {
      id: 'webd-plan-1',
      name: 'Web Dev v5.0 Frontend & API QA Plan',
      objective: 'Verify responsive layout, keyboard accessibility, and API contract stability.',
      scope: 'UI & Accessibility, Catalog & Filtering, API Contracts.',
    },
    run: {
      id: 'webd-run-1',
      name: 'Toolshop v5.0 Cross-Browser Run',
      cycleName: 'Web Engineering Sprint 14',
      environment: 'QA',
      assignee: 'Frontend QA',
      status: 'Completed',
    },
    bugs: [],
  });
}

function createTravproMobileProject(): QAProject {
  return buildShowcaseProject({
    id: 'proj-demo-travpromobile',
    key: 'TRVP',
    name: 'Travpro Mobile Travel Hub',
    description:
      'TravelTech showcase for Travpro Mobile (https://www.travpromobile.com) covering travel agent onboarding, destination training companions, mobile viewport usability, and media-heavy itinerary pages.',
    releaseVersion: 'v6.3.0',
    url: 'https://www.travpromobile.com',
    moduleFolders: ['Destination Showcase', 'Agent Training & CTA', 'Mobile Responsiveness'],
    pages: [
      {
        id: 'trvp-page-home',
        routePattern: '/',
        title: 'Travpro Mobile Landing & Platform Overview',
        moduleName: 'Destination Showcase',
        depth: 0,
        observedStates: ['hero-loaded', 'scrolled-solutions', 'mobile-menu-open'],
        functionSummary: 'Showcases mobile sales companions, destination learning modules, and partner demos.',
        locators: [
          { id: 'trvp-loc-nav', label: 'Primary Navigation Menu', selector: 'header nav', tier: 'semantic-css', elementType: 'nav', region: 'nav', status: 'Locked' },
          { id: 'trvp-loc-cta', label: 'Request Demo / Contact Link', selector: 'getByRole("link", { name: /contact|demo/i })', tier: 'role', elementType: 'link', region: 'nav', status: 'Verified' },
          { id: 'trvp-loc-hero', label: 'Hero Heading', selector: 'h1', tier: 'semantic-css', elementType: 'heading', region: 'content', status: 'Locked' },
        ],
      },
      {
        id: 'trvp-page-mobile',
        routePattern: '/#solutions',
        title: 'Mobile Companion Solutions Section',
        moduleName: 'Mobile Responsiveness',
        depth: 1,
        observedStates: ['desktop-grid', 'tablet-stack', 'mobile-carousel'],
        functionSummary: 'Highlights destination sales apps across iOS/Android phone and tablet viewports.',
        locators: [
          { id: 'trvp-loc-media', label: 'Showcase Media Visuals', selector: 'main img', tier: 'semantic-css', elementType: 'image', region: 'content', status: 'Verified' },
        ],
      },
    ],
    flow: {
      id: 'trvp-flow-demo',
      title: 'Visitor Navigation & Demo Request Journey',
      moduleName: 'Agent Training & CTA',
      startRoute: '/',
      description: 'Validates hero load, navigation links, responsive image integrity, and partner inquiry CTA.',
      acceptanceCriteria: 'All primary navigation links resolve with HTTP 200 and zero horizontal overflow on mobile.',
      reqId: 'TRVP-REQ-001',
      steps: [
        { fromRoute: '/', action: 'navigate', targetLabel: 'Landing Page', locator: 'header nav', toRoute: '/', expectedOutcome: 'Hero, navigation, and media render cleanly' },
        { fromRoute: '/', action: 'click', targetLabel: 'Request Demo / Contact Link', locator: 'getByRole("link", { name: /contact|demo/i })', toRoute: '/contact', expectedOutcome: 'Inquiry path opens cleanly' },
      ],
    },
    pendingQuestion: {
      id: 'trvp-q-regions',
      routePattern: '/',
      branchLabel: 'Regional Partner Locale Check',
      question: 'Should scheduled smoke checks verify destination partner pages across US, EU, and APAC CDN regions?',
      rationale: 'Travel media assets and interactive training links should load fast globally.',
      quickOptions: ['Verify US + EU regions', 'Single region smoke check'],
    },
    rememberedRule: {
      id: 'trvp-rule-safe',
      label: 'Read-Only Live Marketing Safety',
      value: 'Never submit spam inquiries on live production contact form',
      routePattern: '/',
    },
    customReq: {
      id: 'TRVP-REQ-003',
      title: 'Offline Destination Training Asset Cache Audit',
      description: 'Verify downloadable sales collateral and companion guides handle slow travel Wi-Fi gracefully.',
      acceptanceCriteria: '- Clear retry banner shown when network drops.\n- No blank screen on broken asset URL.',
      moduleName: 'Mobile Responsiveness',
      sourceRef: 'TRVP-305 · Mobile UX',
      routePath: '/',
    },
    suites: [
      {
        id: 'trvp-suite-nav',
        title: 'Marketing Navigation, Links & Media Integrity',
        moduleName: 'Destination Showcase',
        jiraId: 'TRVP-101',
        summary: 'Checks top navigation, broken links, hero rendering, and image loading on travpromobile.com.',
        reqId: 'TRVP-REQ-001',
        reqTitle: 'Zero Broken Links & Crisp Brand Media',
        reqDesc: 'Every public page and CTA link must resolve cleanly with loaded images and SSL.',
        routePath: '/',
        cases: [
          { id: 'TRVP-TC-001', title: 'Verify landing page loads over HTTPS with zero console errors', category: 'positive', priority: 'P0', severity: 'Critical', reqId: 'TRVP-REQ-001', data: '{"url":"https://www.travpromobile.com"}', steps: ['Open travpromobile.com', 'Inspect network and console logs'], expected: ['HTTP 200 status and zero severe JS errors'], runStatus: 'Pass' },
          { id: 'TRVP-TC-002', title: 'Verify all primary navigation links resolve cleanly', category: 'positive', priority: 'P0', severity: 'High', reqId: 'TRVP-REQ-001', data: '{"check":"links"}', steps: ['Collect header nav hrefs', 'Verify response status'], expected: ['Zero 404 or broken redirect loops'], runStatus: 'Pass' },
          { id: 'TRVP-TC-003', title: 'Verify hero and showcase images include alt text and load', category: 'positive', priority: 'P1', severity: 'Medium', reqId: 'TRVP-REQ-001', data: '{"check":"images"}', steps: ['Inspect naturalWidth of rendered <img> tags'], expected: ['All visible images load with naturalWidth > 0'], runStatus: 'Pass' },
        ],
      },
      {
        id: 'trvp-suite-mobile',
        title: 'Mobile Viewport & Lead CTA Readiness',
        moduleName: 'Mobile Responsiveness',
        jiraId: 'TRVP-144',
        summary: 'Ensures smooth mobile layout, no horizontal scroll, and safe contact form validation.',
        reqId: 'TRVP-REQ-002',
        reqTitle: 'Mobile-First Responsiveness & Safe CTA Flow',
        reqDesc: 'Travel agents browsing on phones must see clean layouts and accessible inquiry forms.',
        routePath: '/#solutions',
        cases: [
          { id: 'TRVP-TC-004', title: 'Verify zero horizontal overflow at 390x844 mobile viewport', category: 'boundary', priority: 'P0', severity: 'High', reqId: 'TRVP-REQ-002', data: '{"viewport":"390x844"}', steps: ['Load homepage at 390x844', 'Compare scrollWidth to innerWidth'], expected: ['scrollWidth <= innerWidth'], runStatus: 'Pass' },
          { id: 'TRVP-TC-005', title: 'Verify non-existent route returns clean 404 page', category: 'negative', priority: 'P2', severity: 'Low', reqId: 'TRVP-REQ-002', data: '{"path":"/nonexistent-qa-check"}', steps: ['Visit invalid path on domain'], expected: ['Branded 404 page with Home link renders'], runStatus: 'Pass' },
          { id: 'TRVP-TC-006', title: 'Verify security headers (HSTS / X-Content-Type-Options)', category: 'security', priority: 'P1', severity: 'Medium', reqId: 'TRVP-REQ-002', data: '{"headers":["strict-transport-security"]}', steps: ['Inspect HTTPS response headers'], expected: ['Strict-Transport-Security enabled'], runStatus: 'Not Run' },
        ],
      },
    ],
    dataset: {
      id: 'trvp-ds-1',
      title: 'Travpro Mobile Viewport & Check Matrix',
      summary: 'Device presets and critical routes for mobile-first travel QA.',
      structure: 'device, width, height, targetRoute',
      formattedOutput: JSON.stringify([
        { device: 'iPhone 14', width: 390, height: 844, targetRoute: '/' },
        { device: 'iPad Air', width: 820, height: 1180, targetRoute: '/' },
        { device: 'Desktop HD', width: 1440, height: 900, targetRoute: '/' },
      ], null, 2),
      qaNotes: ['Live Safe Mode prevents submitting external demo inquiry forms.'],
      linkedSuiteId: 'trvp-suite-mobile',
    },
    plan: {
      id: 'trvp-plan-1',
      name: 'Travpro Mobile v6.3 Live Smoke & Mobile Plan',
      objective: 'Confirm brand media, HTTPS integrity, link health, and phone/tablet layouts.',
      scope: 'Destination Showcase, Agent Training CTA, Mobile Responsiveness.',
    },
    run: {
      id: 'trvp-run-1',
      name: 'Travpro Mobile — Smoke & Mobile Audit',
      cycleName: 'Live Safe Smoke Cycle',
      environment: 'Staging',
      assignee: 'Mobile QA Lead',
      status: 'Completed',
    },
    bugs: [],
  });
}

function createFintechProject(): QAProject {
  return buildShowcaseProject({
    id: 'proj-demo-fintech-banking',
    key: 'BANK',
    name: 'FinTech Retail Banking Portal',
    description:
      'Digital banking showcase targeting the public ParaBank sandbox. Demonstrates account overview, funds transfer validation, ledger precision, and OWASP security checks.',
    releaseVersion: 'v2.8.0',
    url: 'https://parabank.parasoft.com/parabank/index.htm',
    moduleFolders: ['Accounts & Balances', 'Funds Transfers', 'Security & Audit'],
    pages: [
      {
        id: 'bank-page-login',
        routePattern: '/parabank/index.htm',
        title: 'Online Banking Sign In',
        moduleName: 'Security & Audit',
        depth: 0,
        observedStates: ['default', 'locked', 'authenticated'],
        functionSummary: 'Authenticates retail customers into checking, savings, and transfer services.',
        locators: [
          { id: 'bank-loc-user', label: 'Customer Username', selector: 'input[name="username"]', tier: 'semantic-css', elementType: 'input', region: 'auth', status: 'Locked' },
          { id: 'bank-loc-pass', label: 'Customer Password', selector: 'input[name="password"]', tier: 'semantic-css', elementType: 'input', region: 'auth', status: 'Locked' },
          { id: 'bank-loc-btn', label: 'Log In Button', selector: 'input[value="Log In"]', tier: 'semantic-css', elementType: 'button', region: 'auth', status: 'Locked' },
        ],
      },
    ],
    flow: {
      id: 'bank-flow-transfer',
      title: 'Checking-to-Savings Funds Transfer',
      moduleName: 'Funds Transfers',
      startRoute: '/parabank/index.htm',
      description: 'Validates transfer amount limits, insufficient balance guard, and ledger debit/credit matching.',
      acceptanceCriteria: 'Negative/zero transfer amounts are rejected; valid transfers balance debits and credits to the penny.',
      reqId: 'BANK-REQ-001',
      steps: [
        { fromRoute: '/parabank/index.htm', action: 'click', targetLabel: 'Log In Button', locator: 'input[value="Log In"]', toRoute: '/parabank/overview.htm', expectedOutcome: 'Account balances display cleanly' },
      ],
    },
    pendingQuestion: {
      id: 'bank-q-limit',
      routePattern: '/parabank/transfer.htm',
      branchLabel: 'Daily Transfer Velocity Limit',
      question: 'Should automated security tests verify the $10,000 daily transfer threshold with mocked ACH responses?',
      rationale: 'Avoid real limit lockouts on shared sandbox accounts.',
      quickOptions: ['Mock ACH threshold response', 'Use dedicated test account'],
    },
    rememberedRule: {
      id: 'bank-rule-currency',
      label: 'Ledger Rounding Standard',
      value: 'USD · 2 decimal places · Banker rounding',
      routePattern: '/parabank/transfer.htm',
    },
    customReq: {
      id: 'BANK-REQ-003',
      title: 'Step-Up MFA Challenge for Wire Transfers > $5,000',
      description: 'Require second-factor OTP before approving high-value external transfers.',
      acceptanceCriteria: '- Prompts OTP screen for amounts over threshold.\n- Invalid OTP fails safely without debit.',
      moduleName: 'Security & Audit',
      sourceRef: 'BANK-508 · Risk',
      routePath: '/parabank/transfer.htm',
    },
    suites: [
      {
        id: 'bank-suite-transfer',
        title: 'Funds Transfer & Balance Accuracy',
        moduleName: 'Funds Transfers',
        jiraId: 'BANK-115',
        summary: 'Checks positive, zero, negative, and insufficient-fund transfers.',
        reqId: 'BANK-REQ-001',
        reqTitle: 'Exact Double-Entry Transfer Integrity',
        reqDesc: 'Every approved transfer must debit source and credit destination identically.',
        routePath: '/parabank/transfer.htm',
        cases: [
          { id: 'BANK-TC-001', title: 'Transfer valid USD amount between internal accounts', category: 'positive', priority: 'P0', severity: 'Critical', reqId: 'BANK-REQ-001', data: '{"amount":"125.50"}', steps: ['Open Transfer Funds', 'Select source & destination', 'Submit $125.50'], expected: ['Confirmation shown and both balances update accurately'], runStatus: 'Pass' },
          { id: 'BANK-TC-002', title: 'Reject negative transfer amount', category: 'negative', priority: 'P0', severity: 'Critical', reqId: 'BANK-REQ-001', data: '{"amount":"-50.00"}', steps: ['Enter -50.00', 'Click Transfer'], expected: ['Transfer blocked with validation error'], runStatus: 'Fail', actualResult: 'Negative input triggers reversal credit in sandbox demo!' },
          { id: 'BANK-TC-003', title: 'Verify non-numeric transfer payload rejected cleanly', category: 'boundary', priority: 'P1', severity: 'High', reqId: 'BANK-REQ-001', data: '{"amount":"abc"}', steps: ['Enter "abc" into Amount field', 'Submit'], expected: ['Shows numeric format error'], runStatus: 'Pass' },
        ],
      },
      {
        id: 'bank-suite-sec',
        title: 'Authentication & OWASP Security Checks',
        moduleName: 'Security & Audit',
        jiraId: 'BANK-221',
        summary: 'Validates session expiration, SQLi rejection, and API access control.',
        reqId: 'BANK-REQ-002',
        reqTitle: 'Banking Session & Injection Hardening',
        reqDesc: 'Login and account endpoints must enforce parameterized queries and auth cookies.',
        routePath: '/parabank/index.htm',
        cases: [
          { id: 'BANK-TC-004', title: 'Reject SQL injection payload in login form', category: 'security', priority: 'P0', severity: 'Critical', reqId: 'BANK-REQ-002', data: '{"user":"\' OR 1=1 --"}', steps: ['Submit SQLi string in username', 'Inspect response'], expected: ['Generic invalid login error'], runStatus: 'Pass' },
          { id: 'BANK-TC-005', title: 'Block direct account overview access after logout', category: 'security', priority: 'P0', severity: 'Critical', reqId: 'BANK-REQ-002', data: '{"afterLogout":true}', steps: ['Click Log Out', 'Press browser Back button'], expected: ['Cached balances are not accessible'], runStatus: 'Pass' },
          { id: 'BANK-TC-006', title: 'Verify accounts REST endpoint returns structured JSON', category: 'api', priority: 'P1', severity: 'Medium', reqId: 'BANK-REQ-002', data: '{"endpoint":"/services/bank/accounts"}', steps: ['Request unauthenticated customer accounts'], expected: ['401/403 status returned'], runStatus: 'Pass' },
        ],
      },
    ],
    dataset: {
      id: 'bank-ds-1',
      title: 'Banking Transfer Boundary Fixtures',
      summary: 'Valid decimals, negative amounts, and malformed string cases.',
      structure: 'amount, expectedResult, note',
      formattedOutput: JSON.stringify([
        { amount: '125.50', expectedResult: 'approved', note: 'Standard decimal transfer' },
        { amount: '-50.00', expectedResult: 'rejected', note: 'Negative transfer guard' },
        { amount: '0.00', expectedResult: 'rejected', note: 'Zero-value boundary' },
      ], null, 2),
      qaNotes: ['Always verify penny precision and negative-amount blocking.'],
      linkedSuiteId: 'bank-suite-transfer',
    },
    plan: {
      id: 'bank-plan-1',
      name: 'Retail Banking v2.8 Release Security Plan',
      objective: 'Guarantee transfer ledger precision and OWASP auth compliance.',
      scope: 'Accounts, Funds Transfers, Security & Audit.',
    },
    run: {
      id: 'bank-run-1',
      name: 'ParaBank Security & Ledger Run',
      cycleName: 'FinTech v2.8 Regression',
      environment: 'UAT',
      assignee: 'FinTech QA Team',
      status: 'In Progress',
    },
    bugs: [
      {
        id: 'BANK-BUG-001',
        title: 'Negative transfer amount accepted without validation guard',
        summary: 'Submitting -50.00 reverses funds flow instead of raising a validation error.',
        severity: 'Critical',
        priority: 'P0',
        status: 'Open',
        source: 'AI Playwright',
        suiteId: 'bank-suite-transfer',
        suiteTitle: 'Funds Transfer & Balance Accuracy',
        testCaseId: 'BANK-TC-002',
        testCaseTitle: 'Reject negative transfer amount',
        reqId: 'BANK-REQ-001',
        steps: ['Open Transfer Funds', 'Enter -50.00', 'Click Transfer'],
        expected: 'Strict positive amount check blocks submission.',
        actual: 'Negative transfer completes in demo sandbox.',
      },
    ],
  });
}

function createEdtechProject(): QAProject {
  return buildShowcaseProject({
    id: 'proj-demo-edtech-lms',
    key: 'LMS',
    name: 'EdTech Learning & Practice Portal',
    description:
      'Education/LMS showcase targeting DemoQA. Covers student registration forms, dynamic quiz/widget interactions, table pagination, and certificate/book catalog validation.',
    releaseVersion: 'v3.5.0',
    url: 'https://demoqa.com',
    moduleFolders: ['Student Forms', 'Interactive Widgets', 'Course Catalog'],
    pages: [
      {
        id: 'lms-page-form',
        routePattern: '/automation-practice-form',
        title: 'Student Registration Form',
        moduleName: 'Student Forms',
        depth: 0,
        observedStates: ['empty', 'validation-errors', 'confirmation-modal'],
        functionSummary: 'Collects student contact details, DOB, subjects, hobbies, and uploads.',
        locators: [
          { id: 'lms-loc-first', label: 'First Name Input', selector: '#firstName', tier: 'semantic-css', elementType: 'input', region: 'form', status: 'Locked' },
          { id: 'lms-loc-email', label: 'Student Email Input', selector: '#userEmail', tier: 'semantic-css', elementType: 'input', region: 'form', status: 'Locked' },
          { id: 'lms-loc-submit', label: 'Submit Registration Button', selector: '#submit', tier: 'semantic-css', elementType: 'button', region: 'form', status: 'Verified' },
        ],
      },
      {
        id: 'lms-page-books',
        routePattern: '/books',
        title: 'Course Material & Book Store',
        moduleName: 'Course Catalog',
        depth: 1,
        observedStates: ['catalog-list', 'filtered'],
        functionSummary: 'Searches and displays course books, authors, and publisher references.',
        locators: [
          { id: 'lms-loc-search', label: 'Course Search Box', selector: '#searchBox', tier: 'semantic-css', elementType: 'input', region: 'search-filter', status: 'Verified' },
        ],
      },
    ],
    flow: {
      id: 'lms-flow-enroll',
      title: 'Student Form Enrollment & Course Lookup',
      moduleName: 'Student Forms',
      startRoute: '/automation-practice-form',
      description: 'Validates required fields, email/mobile patterns, and confirmation summary modal.',
      acceptanceCriteria: 'All required fields validate before displaying the submitted enrollment summary.',
      reqId: 'LMS-REQ-001',
      steps: [
        { fromRoute: '/automation-practice-form', action: 'fill', targetLabel: 'First Name Input', locator: '#firstName', toRoute: '/automation-practice-form', expectedOutcome: 'Name populated cleanly' },
        { fromRoute: '/automation-practice-form', action: 'click', targetLabel: 'Submit Registration Button', locator: '#submit', toRoute: '/automation-practice-form', expectedOutcome: 'Confirmation summary modal displays values' },
      ],
    },
    pendingQuestion: {
      id: 'lms-q-ad-overlays',
      routePattern: '/automation-practice-form',
      branchLabel: 'Overlay Element Stability',
      question: 'Should Playwright scroll buttons into view automatically before clicking when sticky banners overlap?',
      rationale: 'Prevents flaky click interceptions on smaller laptop viewports.',
      quickOptions: ['Scroll into view before click', 'Run at 1440x900 desktop'],
    },
    rememberedRule: {
      id: 'lms-rule-phone',
      label: 'Mobile Number Rule',
      value: 'Exactly 10 digits required',
      routePattern: '/automation-practice-form',
    },
    customReq: {
      id: 'LMS-REQ-003',
      title: 'PDF Course Completion Certificate Generation',
      description: 'Generate downloadable PDF certificates once students pass all module quizzes.',
      acceptanceCriteria: '- Certificate includes student name, course title, and date.\n- QR code verifies authenticity.',
      moduleName: 'Course Catalog',
      sourceRef: 'LMS-411 · Feature',
      routePath: '/books',
    },
    suites: [
      {
        id: 'lms-suite-forms',
        title: 'Enrollment Form Validation & Summary',
        moduleName: 'Student Forms',
        jiraId: 'LMS-108',
        summary: 'Validates student registration, 10-digit phone check, and confirmation modal.',
        reqId: 'LMS-REQ-001',
        reqTitle: 'Accurate Student Registration Capture',
        reqDesc: 'Enrollment must validate required inputs and reflect submitted data accurately.',
        routePath: '/automation-practice-form',
        cases: [
          { id: 'LMS-TC-001', title: 'Complete enrollment form with valid student details', category: 'positive', priority: 'P0', severity: 'Critical', reqId: 'LMS-REQ-001', data: '{"mobile":"5551234567"}', steps: ['Fill required fields', 'Click Submit'], expected: ['Modal renders submitted student summary'], runStatus: 'Pass' },
          { id: 'LMS-TC-002', title: 'Reject mobile number with fewer than 10 digits', category: 'boundary', priority: 'P1', severity: 'Medium', reqId: 'LMS-REQ-001', data: '{"mobile":"12345"}', steps: ['Enter 5-digit mobile', 'Click Submit'], expected: ['Invalid red border prevents submission'], runStatus: 'Pass' },
          { id: 'LMS-TC-003', title: 'Reject empty required fields on enrollment form', category: 'negative', priority: 'P1', severity: 'High', reqId: 'LMS-REQ-001', data: '{}', steps: ['Click Submit immediately'], expected: ['Required fields highlighted invalid'], runStatus: 'Pass' },
        ],
      },
      {
        id: 'lms-suite-catalog',
        title: 'Course Material Search & API Integrity',
        moduleName: 'Course Catalog',
        jiraId: 'LMS-162',
        summary: 'Verifies book filtering, detail links, and API catalog contract.',
        reqId: 'LMS-REQ-002',
        reqTitle: 'Reliable Course Catalog Search',
        reqDesc: 'Search returns matching titles and handles missing results gracefully.',
        routePath: '/books',
        cases: [
          { id: 'LMS-TC-004', title: 'Filter course catalog by JavaScript keyword', category: 'positive', priority: 'P1', severity: 'Medium', reqId: 'LMS-REQ-002', data: '{"search":"JavaScript"}', steps: ['Open /books', 'Type "JavaScript"'], expected: ['Only matching titles remain visible'], runStatus: 'Pass' },
          { id: 'LMS-TC-005', title: 'Verify GET /BookStore/v1/Books returns ISBN array', category: 'api', priority: 'P1', severity: 'Medium', reqId: 'LMS-REQ-002', data: '{"endpoint":"/BookStore/v1/Books"}', steps: ['Call Books API endpoint'], expected: ['HTTP 200 with books[] schema'], runStatus: 'Pass' },
          { id: 'LMS-TC-006', title: 'Verify student notes escape HTML markup', category: 'security', priority: 'P2', severity: 'Medium', reqId: 'LMS-REQ-002', data: '{"note":"<b>test</b>"}', steps: ['Enter HTML tag in form address'], expected: ['Rendered safely as plain text'], runStatus: 'Not Run' },
        ],
      },
    ],
    dataset: {
      id: 'lms-ds-1',
      title: 'Student Enrollment Test Data',
      summary: 'Valid and boundary student registration rows.',
      structure: 'firstName, email, mobile, course',
      formattedOutput: JSON.stringify([
        { firstName: 'Maya', email: 'maya@edu.example', mobile: '5551234567', course: 'QA Automation 101' },
        { firstName: 'Leo', email: 'leo@edu.example', mobile: '1234', course: 'Invalid Phone Case' },
        { firstName: 'Ava', email: 'ava@edu.example', mobile: '5559876543', course: 'Playwright Fundamentals' },
      ], null, 2),
      qaNotes: ['Covers 10-digit mobile boundary validation.'],
      linkedSuiteId: 'lms-suite-forms',
    },
    plan: {
      id: 'lms-plan-1',
      name: 'EdTech LMS v3.5 Semester Release Plan',
      objective: 'Verify student onboarding forms, catalog search, and API uptime.',
      scope: 'Student Forms, Interactive Widgets, Course Catalog.',
    },
    run: {
      id: 'lms-run-1',
      name: 'Fall Cohort Onboarding Run',
      cycleName: 'LMS v3.5 Cycle 1',
      environment: 'QA',
      assignee: 'EdTech QA',
      status: 'Completed',
    },
    bugs: [],
  });
}

function createLogisticsProject(): QAProject {
  return buildShowcaseProject({
    id: 'proj-demo-logistics-orders',
    key: 'LOGX',
    name: 'Logistics Booking & API Order Hub',
    description:
      'Supply chain & order automation showcase targeting AutomationExercise. Demonstrates end-to-end UI + REST API testing, promo validation, catalog filtering, and order status checks.',
    releaseVersion: 'v4.0.1',
    url: 'https://automationexercise.com',
    moduleFolders: ['Order Catalog', 'Cart & Checkout', 'API Order Sync'],
    pages: [
      {
        id: 'logx-page-products',
        routePattern: '/products',
        title: 'Fulfillment Product Catalog',
        moduleName: 'Order Catalog',
        depth: 0,
        observedStates: ['all-items', 'search-results', 'item-added'],
        functionSummary: 'Lists SKUs with search, category tree, brand filter, and quick add-to-cart.',
        locators: [
          { id: 'logx-loc-search', label: 'SKU Search Input', selector: '#search_product', tier: 'semantic-css', elementType: 'input', region: 'search-filter', status: 'Locked' },
          { id: 'logx-loc-submit', label: 'Submit Search Button', selector: '#submit_search', tier: 'semantic-css', elementType: 'button', region: 'search-filter', status: 'Locked' },
        ],
      },
      {
        id: 'logx-page-api',
        routePattern: '/api_list',
        title: 'Order REST API Documentation',
        moduleName: 'API Order Sync',
        depth: 1,
        observedStates: ['endpoint-catalog'],
        functionSummary: 'Exposes endpoints for product lists, brand sync, user verification, and order search.',
        locators: [
          { id: 'logx-loc-endpoints', label: 'API Endpoint Accordions', selector: '.panel-title', tier: 'semantic-css', elementType: 'button', region: 'content', status: 'Verified' },
        ],
      },
    ],
    flow: {
      id: 'logx-flow-order',
      title: 'Search SKU, Sync API & Add to Order Cart',
      moduleName: 'Order Catalog',
      startRoute: '/products',
      description: 'Verifies catalog search matches REST API output and adds items accurately into cart.',
      acceptanceCriteria: 'UI SKU pricing and count match /api/productsList response consistently.',
      reqId: 'LOGX-REQ-001',
      steps: [
        { fromRoute: '/products', action: 'fill', targetLabel: 'SKU Search Input', locator: '#search_product', toRoute: '/products', expectedOutcome: 'Keyword entered' },
        { fromRoute: '/products', action: 'click', targetLabel: 'Submit Search Button', locator: '#submit_search', toRoute: '/products', expectedOutcome: 'Filtered SKU list matches API' },
      ],
    },
    pendingQuestion: {
      id: 'logx-q-webhook',
      routePattern: '/api_list',
      branchLabel: 'Carrier Webhook Replay',
      question: 'Should API contract tests verify idempotency when carrier status webhooks arrive twice?',
      rationale: 'Duplicate delivery events must not double-notify customers or corrupt shipment state.',
      quickOptions: ['Verify webhook idempotency', 'Defer to load test suite'],
    },
    rememberedRule: {
      id: 'logx-rule-api',
      label: 'Primary Order Sync Endpoint',
      value: 'GET /api/productsList (200 JSON)',
      routePattern: '/api_list',
    },
    customReq: {
      id: 'LOGX-REQ-003',
      title: 'Multi-Warehouse Split Shipment Tracking',
      description: 'Split orders fulfilled from separate warehouses into distinct tracking numbers.',
      acceptanceCriteria: '- Displays per-shipment ETA.\n- Partial cancellation updates only unshipped items.',
      moduleName: 'Cart & Checkout',
      sourceRef: 'LOGX-701 · Roadmap',
      routePath: '/products',
    },
    suites: [
      {
        id: 'logx-suite-catalog',
        title: 'SKU Search & Cart Quantity Rules',
        moduleName: 'Order Catalog',
        jiraId: 'LOGX-114',
        summary: 'Validates catalog search, quantity boundaries, and cart removal.',
        reqId: 'LOGX-REQ-001',
        reqTitle: 'Accurate Order Catalog & Cart Sync',
        reqDesc: 'Items selected from catalog must maintain accurate SKU prices and quantities in cart.',
        routePath: '/products',
        cases: [
          { id: 'LOGX-TC-001', title: 'Search catalog SKU and add item to order cart', category: 'positive', priority: 'P0', severity: 'Critical', reqId: 'LOGX-REQ-001', data: '{"sku":"Blue Top"}', steps: ['Search SKU', 'Click Add to cart', 'View Cart'], expected: ['Line item matches price and quantity 1'], runStatus: 'Pass' },
          { id: 'LOGX-TC-002', title: 'Reject quantity zero or negative on item detail page', category: 'boundary', priority: 'P1', severity: 'High', reqId: 'LOGX-REQ-001', data: '{"qty":0}', steps: ['Set quantity to 0', 'Add to cart'], expected: ['Validation prevents zero-quantity line item'], runStatus: 'Fail', actualResult: 'Cart permits non-positive quantity input in edge case.' },
          { id: 'LOGX-TC-003', title: 'Remove SKU cleanly from cart view', category: 'positive', priority: 'P1', severity: 'Medium', reqId: 'LOGX-REQ-001', data: '{"remove":true}', steps: ['Click delete icon on cart row'], expected: ['Row disappears and empty-cart prompt shows'], runStatus: 'Pass' },
        ],
      },
      {
        id: 'logx-suite-api',
        title: 'Order REST API Contract & Method Guards',
        moduleName: 'API Order Sync',
        jiraId: 'LOGX-218',
        summary: 'Validates GET/POST contracts and unsupported HTTP method responses.',
        reqId: 'LOGX-REQ-002',
        reqTitle: 'Consistent Order API Status Codes',
        reqDesc: 'Read-only product endpoints must return 200 on GET and 405 on unsupported POST.',
        routePath: '/api_list',
        cases: [
          { id: 'LOGX-TC-004', title: 'GET /api/productsList returns non-empty product catalog', category: 'api', priority: 'P0', severity: 'Critical', reqId: 'LOGX-REQ-002', data: '{"method":"GET"}', steps: ['Send GET to /api/productsList'], expected: ['responseCode 200 with products[] array'], runStatus: 'Pass' },
          { id: 'LOGX-TC-005', title: 'POST to /api/productsList returns 405 Method Not Allowed', category: 'negative', priority: 'P1', severity: 'Medium', reqId: 'LOGX-REQ-002', data: '{"method":"POST"}', steps: ['Send POST to read-only endpoint'], expected: ['Returns 405 unsupported method message'], runStatus: 'Pass' },
          { id: 'LOGX-TC-006', title: 'Reject unauthorized verifyLogin call without credentials', category: 'security', priority: 'P0', severity: 'High', reqId: 'LOGX-REQ-002', data: '{"email":"","password":""}', steps: ['POST empty credentials to verifyLogin'], expected: ['Returns 400 Bad Request with no token'], runStatus: 'Pass' },
        ],
      },
    ],
    dataset: {
      id: 'logx-ds-1',
      title: 'Order API & Quantity Fixtures',
      summary: 'SKU lookup and API method guard payloads.',
      structure: 'sku, method, qty, expectedCode',
      formattedOutput: JSON.stringify([
        { sku: 'Blue Top', method: 'GET', qty: 2, expectedCode: 200 },
        { sku: 'Winter Top', method: 'POST', qty: 0, expectedCode: 405 },
        { sku: 'Men Tshirt', method: 'GET', qty: 1, expectedCode: 200 },
      ], null, 2),
      qaNotes: ['Bridges UI cart validation with REST contract checks.'],
      linkedSuiteId: 'logx-suite-api',
    },
    plan: {
      id: 'logx-plan-1',
      name: 'Logistics v4.0 UI + API Sync Test Plan',
      objective: 'Confirm SKU search, cart rules, and REST API contract reliability.',
      scope: 'Order Catalog, Cart & Checkout, API Order Sync.',
    },
    run: {
      id: 'logx-run-1',
      name: 'Order Hub v4.0 Hybrid Run',
      cycleName: 'Supply Chain Cycle 2',
      environment: 'Staging',
      assignee: 'API & E2E QA',
      status: 'In Progress',
    },
    bugs: [
      {
        id: 'LOGX-BUG-001',
        title: 'Product detail form accepts zero quantity without warning',
        summary: 'Submitting qty = 0 on product detail bypasses minimum quantity check.',
        severity: 'Medium',
        priority: 'P1',
        status: 'Ready for Testing',
        source: 'Manual',
        suiteId: 'logx-suite-catalog',
        suiteTitle: 'SKU Search & Cart Quantity Rules',
        testCaseId: 'LOGX-TC-002',
        testCaseTitle: 'Reject quantity zero or negative on item detail page',
        reqId: 'LOGX-REQ-001',
        steps: ['Open product detail page', 'Set quantity to 0', 'Click Add to cart'],
        expected: 'Inline error prevents adding 0 items.',
        actual: 'Item submits with invalid quantity.',
      },
    ],
  });
}

// ============================================================================
// Portfolio Export Helpers (Total = 10 Projects including SauceDemo Demo)
// ============================================================================

export function createDemoPortfolioProjects(): QAProject[] {
  return [
    createDemoEcommerceProject(),
    createSaasProject(),
    createHealthcareProject(),
    createCrmProject(),
    createPeopleSoftProject(),
    createWebDeveloperProject(),
    createTravproMobileProject(),
    createFintechProject(),
    createEdtechProject(),
    createLogisticsProject(),
  ];
}

export const DEMO_PORTFOLIO_KEYS: string[] = [
  'SHOP',
  'SAAS',
  'HLTH',
  'CRM',
  'PSFT',
  'WEBD',
  'TRVP',
  'BANK',
  'LMS',
  'LOGX',
];

export const DEMO_PORTFOLIO_IDS: string[] = [
  DEMO_ECOMMERCE_PROJECT_ID,
  'proj-demo-saas-cloud',
  'proj-demo-healthcare-ehr',
  'proj-demo-crm-pipeline',
  'proj-demo-peoplesoft-hcm',
  'proj-demo-webdev-portal',
  'proj-demo-travpromobile',
  'proj-demo-fintech-banking',
  'proj-demo-edtech-lms',
  'proj-demo-logistics-orders',
];

export function createDemoProjectByKeyOrId(identifier?: string | null): QAProject | null {
  if (!identifier) return null;
  const upper = identifier.trim().toUpperCase();
  const lower = identifier.trim().toLowerCase();
  return (
    createDemoPortfolioProjects().find(
      (p) => p.id.toLowerCase() === lower || p.key.toUpperCase() === upper,
    ) ?? null
  );
}

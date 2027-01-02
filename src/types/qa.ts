export type TestCategory =
  | 'positive'
  | 'negative'
  | 'boundary'
  | 'api'
  | 'security';

export type TestType =
  | 'e2e'
  | 'functional'
  | 'ui'
  | 'api'
  | 'component'
  | 'visual'
  | 'accessibility'
  | 'network-mock';

export type TestTechnique = 'positive' | 'negative' | 'boundary' | 'security';

export type CoreSuiteTag = 'smoke' | 'sanity' | 'regression' | 'critical-path' | 'flaky';
export type SuiteTag = CoreSuiteTag | (string & {});

export const ALL_TEST_TYPES: TestType[] = [
  'e2e',
  'functional',
  'ui',
  'api',
  'component',
  'visual',
  'accessibility',
  'network-mock',
];

export const ALL_TEST_TECHNIQUES: TestTechnique[] = [
  'positive',
  'negative',
  'boundary',
  'security',
];

export const CORE_SUITE_TAGS: CoreSuiteTag[] = [
  'smoke',
  'sanity',
  'regression',
  'critical-path',
  'flaky',
];

export const TEST_TYPE_META: Record<
  TestType,
  { label: string; shortLabel: string; group: 'Core' | 'Technical' | 'Quality' }
> = {
  e2e: { label: 'End-to-End (E2E)', shortLabel: 'E2E', group: 'Core' },
  functional: { label: 'Functional', shortLabel: 'Functional', group: 'Core' },
  ui: { label: 'UI / UX', shortLabel: 'UI/UX', group: 'Core' },
  api: { label: 'API / Integration', shortLabel: 'API', group: 'Technical' },
  'network-mock': { label: 'Network Mock / Intercept', shortLabel: 'Mock', group: 'Technical' },
  component: { label: 'Component Testing', shortLabel: 'Component', group: 'Technical' },
  visual: { label: 'Visual Regression', shortLabel: 'Visual', group: 'Quality' },
  accessibility: { label: 'Accessibility (a11y)', shortLabel: 'A11y', group: 'Quality' },
};

export function resolveTestType(
  tc: Pick<TestCase, 'testType' | 'category' | 'apiDetails'>,
): TestType {
  if (tc.testType) return tc.testType;
  if (tc.category === 'api' || tc.apiDetails?.endpoint) return 'api';
  return 'functional';
}

/** The three kinds of testing shown to people. Every finer type belongs to one of them. */
export type BasicTestType = 'functional' | 'ui' | 'api';

export const BASIC_TEST_TYPES: Array<{ id: BasicTestType; label: string; description: string }> = [
  { id: 'functional', label: 'Functional', description: 'Does it do what it should, also with wrong input and at its limits' },
  { id: 'ui', label: 'UI', description: 'Layout, messages, buttons and forms, on desktop and phone' },
  { id: 'api', label: 'API', description: 'Requests, status codes, response data and access rights' },
];

export function basicTestType(tc: Pick<TestCase, 'testType' | 'category' | 'apiDetails'>): BasicTestType {
  switch (resolveTestType(tc)) {
    case 'api': case 'network-mock': return 'api';
    case 'ui': case 'visual': case 'accessibility': case 'component': return 'ui';
    default: return 'functional';
  }
}

export const basicTestTypeLabel = (tc: Pick<TestCase, 'testType' | 'category' | 'apiDetails'>) =>
  BASIC_TEST_TYPES.find((t) => t.id === basicTestType(tc))!.label;

/** Says when a case is not the normal path. Empty for the normal path. */
export const caseAngle = (tc: Pick<TestCase, 'category'>) =>
  ({ positive: '', api: '', negative: 'Error case', boundary: 'Edge case', security: 'Security' })[tc.category];

export const CASE_ANGLES: Array<{ id: TestTechnique; label: string }> = [
  { id: 'positive', label: 'Normal use' },
  { id: 'negative', label: 'Error case' },
  { id: 'boundary', label: 'Edge case' },
  { id: 'security', label: 'Security' },
];

/** The stored category behind a type and an angle. */
export const categoryFor = (type: BasicTestType, angle: TestTechnique): TestCategory =>
  type === 'api' && angle === 'positive' ? 'api' : angle;

export function resolveTestTechnique(
  tc: Pick<TestCase, 'technique' | 'category'>,
): TestTechnique {
  if (tc.technique) return tc.technique;
  if (tc.category === 'api') return 'positive';
  return tc.category;
}

export function resolveSuiteTags(
  tc: Pick<TestCase, 'suiteTags' | 'priority' | 'category'>,
): SuiteTag[] {
  if (tc.suiteTags && tc.suiteTags.length > 0) return tc.suiteTags;
  const tags: SuiteTag[] = ['regression'];
  if (tc.priority === 'P0' && (tc.category === 'positive' || tc.category === 'api')) {
    tags.unshift('smoke', 'critical-path');
  }
  return tags;
}

export type TestPriority = 'P0' | 'P1' | 'P2' | 'P3';

export type TestSeverity = 'Critical' | 'High' | 'Medium' | 'Low';

export type TestCaseReviewStatus = 'Draft' | 'Approved' | 'Needs Update';

export const ALL_REVIEW_STATUSES: TestCaseReviewStatus[] = [
  'Draft',
  'Approved',
  'Needs Update',
];

export type AutomationReadiness = 'Automate' | 'Hybrid' | 'Manual Only';

export const ALL_AUTOMATION_READINESS: AutomationReadiness[] = [
  'Automate',
  'Hybrid',
  'Manual Only',
];

export function resolveAutomationReadiness(
  tc: Pick<TestCase, 'automationReadiness' | 'category'>,
): AutomationReadiness {
  if (tc.automationReadiness) return tc.automationReadiness;
  if (tc.category === 'positive' || tc.category === 'api' || tc.category === 'boundary') {
    return 'Automate';
  }
  return 'Hybrid';
}

export type ExecutionStatus = 'Not Run' | 'Pass' | 'Fail' | 'Blocked' | 'Retest';

export type StepExecutionStatus =
  | 'Not Run'
  | 'Pass'
  | 'Fail'
  | 'Blocked'
  | 'Retest'
  | 'N/A'
  | 'Skipped';

export interface StepExecutionResult {
  status: StepExecutionStatus;
  actualResult?: string;
}

export type GenerationDepth = 'standard' | 'comprehensive' | 'deep';

export type OutputStyle = 'hybrid' | 'manual' | 'checklist';

export type RunEnvironment = 'QA' | 'Staging' | 'UAT' | 'Production';

export type TestPlanStatus = 'Draft' | 'Active' | 'Completed';

export type ExecutionMode = 'Manual' | 'AI Playwright' | 'Hybrid';

export type ExecutionSource = 'Manual' | 'AI Playwright';

export type BugStatus =
  | 'Open'
  | 'In Progress'
  | 'Blocked'
  | 'Ready for Testing'
  | 'Completed'
  | 'Closed';

export const ALL_BUG_STATUSES: BugStatus[] = [
  'Open',
  'In Progress',
  'Blocked',
  'Ready for Testing',
  'Completed',
  'Closed',
];

export function isBugActive(status: BugStatus): boolean {
  return status !== 'Closed' && status !== 'Completed';
}

export function formatExecutionSource(source?: ExecutionSource): string {
  return source === 'AI Playwright' ? 'Automated' : 'Manual QA';
}

export function formatExecutionMode(mode?: ExecutionMode): string {
  if (mode === 'AI Playwright') return 'Automated';
  if (mode === 'Hybrid') return 'AI + Manual';
  return 'Manual QA';
}

export function inferModuleName(title: string, jiraId?: string): string {
  const combined = `${title} ${jiraId ?? ''}`.toLowerCase();
  if (/auth|login|mfa|totp|sso|password|oauth|session/.test(combined)) {
    return 'Authentication & Access';
  }
  if (/emoji|reaction|event|attendee|session|stage|evt-/.test(combined)) {
    return 'Live Events';
  }
  if (/checkout|cart|promo|refund|payment|billing|invoice|order/.test(combined)) {
    return 'Checkout & Billing';
  }
  if (/upload|document|file|download|rbac|workspace|storage/.test(combined)) {
    return 'Documents & Storage';
  }
  if (/wallet|transfer|fx|currency|limit|ledger|payout/.test(combined)) {
    return 'Wallets & Transfers';
  }
  const cleaned = title.trim().split(/[:—–-]/)[0]?.trim() ?? '';
  if (cleaned.length >= 3 && cleaned.length <= 32) {
    return cleaned;
  }
  return 'General';
}

export type ReleaseReadinessVerdict = 'Go' | 'Conditional Go' | 'No-Go';

export interface ApiDetails {
  method?: string;
  endpoint?: string;
  headers?: string;
  payload?: string;
  expectedStatus?: string;
}

export type RequirementSourceType = 'manual' | 'jira' | 'pr' | 'spec' | 'discovered' | 'figma';

export type RequirementReviewStatus = 'Approved' | 'Draft · Observed' | 'Draft · Figma' | 'Draft';

export interface RequirementItem {
  id: string;
  title: string;
  description: string;
  priority: TestPriority;
  sourceRef?: string;
  sourceType?: RequirementSourceType;
  sourceUrl?: string;
  routePath?: string;
  reviewStatus?: RequirementReviewStatus;
  acceptanceCriteria?: string;
  needsUpdate?: boolean;
  updatedAt?: string;
}

export interface ProjectRequirement extends RequirementItem {
  moduleName?: string;
  jiraId?: string;
  prReference?: string;
  createdAt: string;
}

export type StructuredStepAction =
  | 'navigate'
  | 'click'
  | 'fill'
  | 'select'
  | 'check'
  | 'hover'
  | 'press'
  | 'assertVisible'
  | 'assertText'
  | 'assertUrl'
  | 'assertScreenshot'
  | 'apiRequest'
  | 'mockRoute'
  | 'waitForApi'
  | 'axeAudit'
  | 'custom';

export interface StructuredStepApiSpec {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  headers?: Record<string, string>;
  body?: unknown;
  expectedStatus?: number;
  jsonAssertions?: Array<{
    path: string;
    operator: 'eq' | 'exists' | 'contains' | 'matches';
    value?: unknown;
  }>;
  mockResponse?: { status: number; body?: unknown; delayMs?: number };
  /** Send it without the browser's login, to prove the API is protected. */
  loggedOut?: boolean;
}

export interface StructuredStepVisualSpec {
  baselineName: string;
  fullPage?: boolean;
  maxDiffPixelRatio?: number;
  maskLocatorIds?: string[];
}

export interface StructuredStepA11ySpec {
  standard: 'wcag2a' | 'wcag2aa' | 'wcag21aa' | 'wcag22aa';
  includeLocatorId?: string;
  excludeLocatorIds?: string[];
  failOnImpact: Array<'critical' | 'serious' | 'moderate' | 'minor'>;
}

export interface StructuredStep {
  id: string;
  intent: string;
  action: StructuredStepAction;
  pageId?: string;
  locatorId?: string;
  value?: string;
  dataRef?: string;
  apiSpec?: StructuredStepApiSpec;
  visualSpec?: StructuredStepVisualSpec;
  a11ySpec?: StructuredStepA11ySpec;
  expected?: string;
  customCodeByLang?: Partial<Record<'ts' | 'python' | 'java' | 'csharp', string>>;
}

export interface TestCaseSyncMeta {
  externalSpecPath?: string;
  externalLine?: number;
  /** Full title of the team's own test this case belongs to. Set only for tests that live in their code. */
  externalTitle?: string;
  /** Fingerprints of the steps in the code, and of the text of the case, when it was last taken over */
  stepsHash?: string;
  textHash?: string;
  /** The code could not be read completely. A run that passes fills in the steps. */
  partlyRead?: boolean;
  lastSyncedAt?: string;
  lastSyncedHash?: string;
  syncState?: 'in-sync' | 'studio-ahead' | 'repo-ahead' | 'conflict';
}

export interface TestCase {
  id: string;
  title: string;
  category: TestCategory;
  testType?: TestType;
  technique?: TestTechnique;
  suiteTags?: SuiteTag[];
  priority: TestPriority;
  severity: TestSeverity;
  reviewStatus?: TestCaseReviewStatus;
  automationReadiness?: AutomationReadiness;
  requirementIds: string[];
  preconditions: string[];
  testData: string;
  steps: string[];
  expectedResults: string[];
  structuredSteps?: StructuredStep[];
  apiDetails?: ApiDetails;
  isCustom?: boolean;
  syncMeta?: TestCaseSyncMeta;
}

export interface RiskArea {
  area: string;
  severity: TestSeverity;
  rationale: string;
  clarifyingQuestion: string;
}

export interface FeatureSuite {
  id: string;
  suiteTitle: string;
  moduleName?: string;
  featureSummary: string;
  requirement: string;
  acceptanceCriteria?: string;
  apiContext?: string;
  depth: GenerationDepth;
  outputStyle: OutputStyle;
  createdAt: string;
  updatedAt: string;
  requirements: RequirementItem[];
  assumptions: string[];
  riskAreas: RiskArea[];
  testCases: TestCase[];
  isSample?: boolean;
  jiraId?: string;
  prReference?: string;
  sourceType?: 'manual-prompt' | 'jira-pr' | 'document' | 'exploration';
  linkedDatasetId?: string;
  linkedFlowId?: string;
}

export interface TestCaseRef {
  suiteId: string;
  testCaseId: string;
}

export interface TestPlan {
  id: string;
  name: string;
  sprintOrMilestone?: string;
  createdBy?: 'Manual' | 'AI';
  objective: string;
  scope: string;
  releaseTarget: string;
  entryCriteria: string[];
  exitCriteria: string[];
  riskNotes?: string[];
  status: TestPlanStatus;
  testCaseRefs: TestCaseRef[];
  createdAt: string;
  updatedAt: string;
}

export interface TestRunEntry {
  suiteId: string;
  testCaseId: string;
  status: ExecutionStatus;
  executionSource?: ExecutionSource;
  actualResult: string;
  defectId: string;
  linkedBugIds?: string[];
  notes: string;
  completedSteps: number[];
  stepResults?: Record<number, StepExecutionResult>;
  durationMs?: number;
  automationLogs?: string[];
  healedSelectorNote?: string;
  executedAt?: string;
}

export interface TestGroupFilter {
  moduleNames?: string[];
  testTypes?: TestType[];
  techniques?: TestTechnique[];
  suiteTags?: SuiteTag[];
  priorities?: TestPriority[];
  automationReadiness?: AutomationReadiness[];
  changedSinceRef?: string;
}

export interface SavedTestGroup {
  id: string;
  name: string;
  description: string;
  kind: 'built-in' | 'custom';
  filter: TestGroupFilter;
  createdAt: string;
  updatedAt: string;
}

export type KnowledgeEntryCategory =
  | 'auth'
  | 'role-permission'
  | 'test-input'
  | 'destructive-guard'
  | 'business-rule'
  | 'api-contract'
  | 'ui-convention'
  | 'accessibility-standard'
  | 'visual-baseline'
  | 'automation-standard'
  | 'glossary';

export interface KnowledgeEntry {
  id: string;
  category: KnowledgeEntryCategory;
  title: string;
  content: string;
  routePattern?: string;
  moduleName?: string;
  source: 'manual' | 'discovery-answer' | 'repo-scan' | 'openapi' | 'figma';
  enabled: boolean;
  updatedAt: string;
}

export interface ProjectKnowledgeBase {
  summary: string;
  entries: KnowledgeEntry[];
  locatorPriority: DiscoveryLocatorTier[];
  defaultA11yStandard: 'wcag2a' | 'wcag2aa' | 'wcag21aa' | 'wcag22aa';
  defaultVisualDiffRatio: number;
  openApiSpec?: {
    sourceUrl?: string;
    rawJsonOrYaml?: string;
    lastImportedAt: string;
    endpointCount: number;
  };
  codingStandards: {
    namingStyle: 'camelCase' | 'snake_case' | 'PascalCase';
    bddStyle: boolean;
    assertionStyle: 'expect-web-first' | 'soft-assertions';
    customPromptNotes?: string;
  };
  updatedAt: string;
}

export interface DeviceProfile {
  name: string;
  browser: AutomationBrowser;
  viewport: string;
  isMobile?: boolean;
  hasTouch?: boolean;
  locale?: string;
  timezoneId?: string;
}

export interface ExecutionMatrix {
  environments: RunEnvironment[];
  devices: DeviceProfile[];
  headless: boolean;
  retries: number;
  workers: number;
}

export interface TestCycle {
  id: string;
  name: string;
  sprintOrMilestone?: string;
  planId?: string;
  kind: 'smoke' | 'sanity' | 'regression' | 'exploratory' | 'release' | 'custom';
  groupId?: string;
  testCaseRefs: TestCaseRef[];
  matrix: ExecutionMatrix;
  status: 'Planned' | 'In Progress' | 'Completed' | 'Archived';
  startDate?: string;
  endDate?: string;
  createdAt: string;
  updatedAt: string;
}

export type ExecutionEngine =
  | 'manual'
  | 'ai-simulated'
  | 'playwright-local'
  | 'playwright-ci';

export interface TestRunArtifacts {
  htmlReportUrl?: string;
  traceZipUrl?: string;
  jsonReportPath?: string;
  visualDiffCount?: number;
  a11yViolationCount?: number;
}

export interface TestRun {
  id: string;
  name: string;
  cycleId?: string;
  cycleName?: string;
  sprintOrMilestone?: string;
  planId?: string;
  executionMode?: ExecutionMode;
  executionEngine?: ExecutionEngine;
  environment: RunEnvironment;
  browser?: AutomationBrowser;
  deviceProfile?: DeviceProfile;
  buildVersion: string;
  assignee: string;
  status: 'In Progress' | 'Completed';
  linkedAutomationRunId?: string;
  artifacts?: TestRunArtifacts;
  createdAt: string;
  updatedAt: string;
  entries: TestRunEntry[];
}

export interface BugRunEvidence {
  id: string;
  runId?: string;
  runName?: string;
  environment: string;
  buildVersion: string;
  failedStepIndex?: number;
  failedStepText?: string;
  expectedResult: string;
  actualResult: string;
  errorMessage?: string;
  playwrightTrace?: string;
  domSnippet?: string;
  screenshotUrl?: string;
  capturedAt: string;
}

export interface BugReport {
  id: string;
  title: string;
  summary: string;
  severity: TestSeverity;
  priority: TestPriority;
  status: BugStatus;
  executionSource: ExecutionSource;
  environment: string;
  buildVersion: string;
  runId?: string;
  runName?: string;
  suiteId?: string;
  suiteTitle?: string;
  testCaseId?: string;
  testCaseTitle?: string;
  failedStepIndex?: number;
  failedStepText?: string;
  stepsToReproduce: string[];
  expectedResult: string;
  actualResult: string;
  suspectedRootCause?: string;
  playwrightTrace?: string;
  requirementIds: string[];
  assignee: string;
  occurrenceCount?: number;
  userEdited?: boolean;
  userEditedAt?: string;
  evidenceHistory?: BugRunEvidence[];
  createdAt: string;
  updatedAt: string;
}

export interface ReleaseReportBrief {
  verdict: ReleaseReadinessVerdict;
  headline: string;
  executiveSummary: string;
  keyHighlights: string[];
  releaseRisks: string[];
  recommendedActions: string[];
  scopeLabel: string;
  generatedAt: string;
}

export type TestDataFormat = 'json' | 'csv' | 'sql' | 'xml' | 'yaml' | 'form';

export type TestDataConstraint = 'valid' | 'invalid' | 'boundary' | 'security' | 'mixed';

export interface GeneratedTestDataset {
  id: string;
  title: string;
  summary: string;
  structure: string;
  sample?: string;
  format: TestDataFormat;
  constraint: TestDataConstraint;
  recordCount: number;
  formattedOutput: string;
  qaNotes: string[];
  createdAt: string;
  linkedSuiteId?: string;
  linkedSuiteTitle?: string;
  linkedTestCaseRefs?: TestCaseRef[];
  jiraId?: string;
  sourceType?: 'manual' | 'ai-generated' | 'suite-sync' | 'exploration';
}

export interface GenerateTestDataRequest {
  structure: string;
  sample?: string;
  format: TestDataFormat;
  constraint: TestDataConstraint;
  recordCount: number;
  projectName?: string;
}

export type AutomationFrameworkKind =
  | 'playwright-ts'
  | 'playwright-js'
  | 'playwright-python'
  | 'playwright-java'
  | 'playwright-dotnet'
  | 'cypress-ts'
  | 'selenium-java'
  | 'selenium-python'
  | 'webdriverio-ts'
  | 'api-playwright';

export interface GitSyncConfig {
  provider: 'github' | 'gitlab' | 'azure-devops' | 'local-git';
  repoUrl?: string;
  defaultBranch: string;
  targetBranch?: string;
  rootSubdir?: string;
  lastSyncedCommitSha?: string;
  lastSyncedAt?: string;
  syncMode: 'pr' | 'direct-branch' | 'local-folder';
}

export interface SyncConflictRecord {
  testCaseId: string;
  filePath: string;
  studioSummary: string;
  repoSummary: string;
  detectedAt: string;
}

export type FrameworkArchitecture = 'pom' | 'screenplay' | 'hybrid';

export type AutomationBrowser = 'Chromium' | 'Firefox' | 'WebKit';

export interface CustomEnvironmentUrl {
  id: string;
  name: string;
  url: string;
}

export interface ProjectEnvironmentUrls {
  devUrl?: string;
  qaUrl?: string;
  liveUrl?: string;
  liveSafeMode?: boolean;
  customEnvironments?: CustomEnvironmentUrl[];
}

export interface ProjectEnvironmentConfig {
  id: string;
  name: RunEnvironment | 'Demo' | 'Dev' | 'Live' | 'Local' | (string & {});
  baseUrl: string;
  apiBaseUrl: string;
  browser: AutomationBrowser;
  viewport: string;
  headless: boolean;
  safeMode?: boolean;
  configuredAtProjectLevel?: boolean;
  notes?: string;
}

export interface AutomationFrameworkFile {
  path: string;
  moduleName: string;
  kind: 'config' | 'page-object' | 'spec' | 'fixture' | 'helper' | 'readme';
  language:
    | 'typescript'
    | 'javascript'
    | 'java'
    | 'python'
    | 'csharp'
    | 'json'
    | 'xml'
    | 'yaml'
    | 'markdown';
  content: string;
  linkedTestCaseIds: string[];
  updatedAt: string;
}

export type RecordedActionType =
  | 'navigate'
  | 'click'
  | 'fill'
  | 'select'
  | 'check'
  | 'assert-text'
  | 'assert-url'
  | 'api-wait';

export interface RecordedStep {
  id: string;
  action: RecordedActionType;
  targetLabel: string;
  selector: string;
  fallbackSelectors: string[];
  value?: string;
  expectedOutcome: string;
  timestamp: string;
}

export interface RecordedFlow {
  id: string;
  name: string;
  environmentName: string;
  startUrl: string;
  linkedSuiteId?: string;
  linkedTestCaseId?: string;
  jiraId?: string;
  prReference?: string;
  explorationGoal?: string;
  steps: RecordedStep[];
  createdAt: string;
  updatedAt: string;
}

export interface SelfHealEvent {
  id: string;
  runId?: string;
  testCaseId: string;
  filePath: string;
  stepDescription: string;
  brokenSelector: string;
  healedSelector: string;
  fallbackSelectors: string[];
  /** Only on events that were estimated instead of measured in a real run */
  confidence?: number;
  /** The App Map locator this event is about */
  locatorId?: string;
  rootCause: string;
  domSnippet?: string;
  status: 'Pending' | 'Applied' | 'Dismissed';
  createdAt: string;
}

export interface AutomationScenarioResult {
  testCaseId: string;
  title: string;
  moduleName: string;
  filePath: string;
  status: 'Pass' | 'Fail' | 'Healed' | 'Skipped';
  durationMs: number;
  errorMessage?: string;
  healedEventId?: string;
  logs: string[];
  /** File and full title, for the team's own tests */
  key?: string;
}

export interface AutomationRunRecord {
  id: string;
  name: string;
  framework: AutomationFrameworkKind;
  environmentName: string;
  baseUrl: string;
  browser: AutomationBrowser;
  viewport: string;
  headless: boolean;
  buildVersion: string;
  triggeredBy: string;
  selfHealingEnabled: boolean;
  executionMode?: 'real-local' | 'real-ci-import' | 'simulated';
  reportFormat?: 'playwright-json' | 'junit-xml' | 'trx-xml';
  startedAt: string;
  completedAt: string;
  totalDurationMs: number;
  passed: number;
  failed: number;
  healed: number;
  skipped: number;
  results: AutomationScenarioResult[];
}

export interface ProjectAutomationWorkspace {
  framework: AutomationFrameworkKind;
  architecture: FrameworkArchitecture;
  localProjectPath: string;
  /** The team's own Playwright project */
  existing?: {
    folder: string;
    version: string;
    baseUrl: string;
    /** Names under projects in playwright.config */
    projects: string[];
    checkedAt: string;
    tests: number;
    /** Their config also picks up the tests TestWeave writes into their folder */
    seesOwn?: boolean;
    /** Set when TestWeave downloaded it from a repository. Checking for changes then gets the newest commits first. */
    git?: { url: string; branch: string };
    previousFolder: string;
    previousFramework: AutomationFrameworkKind;
  };
  lastSyncedAt?: string;
  lastManualSyncAt?: string;
  syncMethod?: 'local-folder' | 'bundle-export' | 'vscode-uri';
  gitSync?: GitSyncConfig;
  syncConflicts?: SyncConflictRecord[];
  autoSelfHeal: boolean;
  activeEnvironmentId: string;
  environments: ProjectEnvironmentConfig[];
  files: AutomationFrameworkFile[];
  recordedFlows: RecordedFlow[];
  runs: AutomationRunRecord[];
  healEvents: SelfHealEvent[];
  updatedAt: string;
}

export type DiscoveryLocatorTier =
  | 'data-testid'
  | 'role'
  | 'label'
  | 'placeholder'
  | 'semantic-css';

export type DiscoveryRegionKind =
  | 'nav'
  | 'form'
  | 'table'
  | 'modal'
  | 'auth'
  | 'search-filter'
  | 'crud'
  | 'content';

export type DiscoveryBranchStatus = 'Discovered' | 'Needs Input' | 'Skipped' | 'Excluded';

export type DiscoveryQuestionCategory =
  | 'auth'
  | 'test-input'
  | 'destructive'
  | 'business-rule';

export type LocatorVerificationStatus = 'Discovered' | 'Verified' | 'Locked';

export interface DiscoveredLocator {
  id: string;
  label: string;
  selector: string;
  tier: DiscoveryLocatorTier;
  region: DiscoveryRegionKind;
  elementType: string;
  fallbackSelectors?: string[];
  verificationStatus?: LocatorVerificationStatus;
  lastHealedAt?: string;
  previousSelector?: string;
  /** Where it is in the team's own code, e.g. pages/login.page.ts#LoginPage.email */
  codeRef?: string;
}

export interface DiscoveredFunctionGroup {
  region: DiscoveryRegionKind;
  name: string;
  summary: string;
  controls: string[];
}

export interface DiscoveredAppPage {
  id: string;
  routePattern: string;
  sampleUrl: string;
  title: string;
  moduleName: string;
  depth: number;
  branchStatus: DiscoveryBranchStatus;
  skipByDefault: boolean;
  locators: DiscoveredLocator[];
  functions: DiscoveredFunctionGroup[];
  observedStates: string[];
  notes?: string;
  contentHash?: string;
  lastDiscoveredAt: string;
  /** Made from the team's own code, not by looking at the application */
  fromCode?: boolean;
}

export interface DiscoveredFlowStep {
  fromRoute: string;
  action: string;
  targetLabel: string;
  locator: string;
  toRoute: string;
  expectedOutcome: string;
}

export interface DiscoveredAppFlow {
  id: string;
  title: string;
  moduleName: string;
  startRoute: string;
  description: string;
  acceptanceCriteria: string;
  priority: TestPriority;
  observedStates: string[];
  steps: DiscoveredFlowStep[];
  promotedRequirementId?: string;
  lastDiscoveredAt: string;
}

export interface DiscoveryAgentQuestion {
  id: string;
  category: DiscoveryQuestionCategory;
  routePattern: string;
  branchLabel: string;
  question: string;
  rationale: string;
  quickOptions: string[];
  status: 'pending' | 'answered' | 'dismissed';
  answer?: string;
  rememberedToProject?: boolean;
  createdAt: string;
  answeredAt?: string;
}

export interface RememberedDiscoveryRule {
  id: string;
  category: DiscoveryQuestionCategory;
  label: string;
  value: string;
  routePattern?: string;
  savedAt: string;
}

export interface DiscoveryScopeConfig {
  maxPages: number;
  maxDepth: number;
  skipDiscoveredByDefault: boolean;
  deltaOnly: boolean;
  excludePatterns: string[];
}

export type RepoSourceType = 'local-folder' | 'github-url' | 'git-diff' | 'uploaded-index';

export interface RepoApiEndpoint {
  method: string;
  path: string;
  purpose: string;
  authRequired: boolean;
  errorStatuses: string[];
}

export interface RepoValidationRule {
  routeOrComponent: string;
  field: string;
  rule: string;
  errorCopy?: string;
}

export interface ProjectRepoIntelligence {
  sourceType: RepoSourceType;
  repoLabel: string;
  repoUrl?: string;
  branch?: string;
  scannedAt: string;
  scannedFilesCount: number;
  summary: string;
  apiEndpoints: RepoApiEndpoint[];
  validationRules: RepoValidationRule[];
  impactSummary?: string[];
}

export type AgentViewportPreset = 'desktop' | 'tablet' | 'mobile';

export type AgentBugCategory =
  | 'broken-link'
  | 'http-error'
  | 'security-header'
  | 'accessibility'
  | 'form-validation'
  | 'seo-meta'
  | 'ux-safety'
  | 'functional'
  | 'console-error'
  | 'network-error'
  | 'performance';

export type AgentRunnerMode = 'cdp' | 'local-playwright' | 'http-audit';

export interface AgentConsoleEntry {
  type: 'error' | 'warning' | 'pageerror';
  text: string;
  location?: string;
}

export interface AgentNetworkEntry {
  url: string;
  method: string;
  status: number;
  resourceType: string;
  durationMs?: number;
  failed: boolean;
  failureText?: string;
}

export interface AgentPerformanceMetrics {
  ttfbMs: number;
  domContentLoadedMs: number;
  loadEventMs: number;
  fcpMs: number | null;
  transferBytes: number;
  requestCount: number;
}

export interface AgentCookieAudit {
  name: string;
  domain: string;
  httpOnly: boolean;
  secure: boolean;
  sameSite: string;
}

export interface AgentBugFinding {
  id: string;
  title: string;
  description: string;
  category: AgentBugCategory;
  severity: TestSeverity;
  priority: TestPriority;
  routePattern: string;
  sampleUrl?: string;
  selector?: string;
  httpStatus?: number;
  evidence: string;
  recommendation: string;
  status: 'open' | 'logged' | 'dismissed';
  loggedBugId?: string;
  detectedAt: string;
}

export interface AgentSnapshotElement {
  ref: string;
  role: string;
  label: string;
  selector: string;
  tier: DiscoveryLocatorTier;
  region: DiscoveryRegionKind;
  redacted?: boolean;
  href?: string;
  inputType?: string;
  required?: boolean;
}

export interface AgentPageSnapshot {
  url: string;
  routePattern: string;
  title: string;
  httpStatus: number;
  contentType: string;
  viewport: AgentViewportPreset;
  runnerMode?: AgentRunnerMode;
  rawHtmlBytes: number;
  snapshotBytes: number;
  estimatedTokensSaved: number;
  textTree: string;
  elements: AgentSnapshotElement[];
  headings: string[];
  internalLinks: string[];
  externalLinks: string[];
  hasAuthGate: boolean;
  hasDestructiveAction: boolean;
  missingHeaders: string[];
  screenshotDataUrl?: string;
  consoleErrors?: AgentConsoleEntry[];
  networkEntries?: AgentNetworkEntry[];
  performanceMetrics?: AgentPerformanceMetrics;
  cookieAudit?: AgentCookieAudit[];
  capturedAt: string;
}

export type AgentTraceKind =
  | 'status'
  | 'tool_call'
  | 'tool_result'
  | 'snapshot'
  | 'thought'
  | 'bug'
  | 'flow'
  | 'approval'
  | 'warning'
  | 'done';

export interface AgentTraceStep {
  id: string;
  kind: AgentTraceKind;
  title: string;
  detail?: string;
  toolName?: string;
  routePattern?: string;
  timestamp: string;
}

/** One API call the application made while it was used in the AI Tester. Samples have secrets removed. */
export interface DiscoveredApiEndpoint {
  id: string;
  method: string;
  origin: string;
  pathPattern: string;
  sampleUrl: string;
  queryKeys: string[];
  statuses: number[];
  count: number;
  avgMs: number;
  requestSample?: string;
  responseSample?: string;
  authenticated: boolean;
  thirdParty: boolean;
  triggeredBy: string;
}

/** A main area of the application and what a user can do there, as the AI Tester saw it */
export interface DiscoveredModule {
  name: string;
  purpose: string;
  routes: string[];
  features: string[];
}

export interface ProjectAppDiscoveryState {
  scope: DiscoveryScopeConfig;
  pages: DiscoveredAppPage[];
  flows: DiscoveredAppFlow[];
  questions: DiscoveryAgentQuestion[];
  rememberedRules: RememberedDiscoveryRule[];
  repoIntelligence?: ProjectRepoIntelligence;
  agentFindings?: AgentBugFinding[];
  apiEndpoints?: DiscoveredApiEndpoint[];
  modules?: DiscoveredModule[];
  lastAgentTrace?: AgentTraceStep[];
  lastAgentPlaywrightSpec?: string;
  lastCrawledAt?: string;
  lastEnvironmentName?: string;
  lastCrawlSummary?: string;
}

export interface QAProject {
  id: string;
  key: string;
  name: string;
  description: string;
  releaseVersion: string;
  schemaVersion?: 1 | 2;
  isDemo?: boolean;
  createdAt: string;
  updatedAt: string;
  moduleFolders?: string[];
  environmentUrls?: ProjectEnvironmentUrls;
  knowledgeBase?: ProjectKnowledgeBase;
  savedGroups?: SavedTestGroup[];
  customRequirements?: ProjectRequirement[];
  suites: FeatureSuite[];
  testPlans: TestPlan[];
  testCycles?: TestCycle[];
  testRuns: TestRun[];
  bugs?: BugReport[];
  releaseBrief?: ReleaseReportBrief;
  testDataSets?: GeneratedTestDataset[];
  automationWorkspace?: ProjectAutomationWorkspace;
  appDiscovery?: ProjectAppDiscoveryState;
}

export interface GenerateSuiteRequest {
  requirement: string;
  acceptanceCriteria?: string;
  apiContext?: string;
  moduleName?: string;
  jiraId?: string;
  prReference?: string;
  includeSyncedTestData?: boolean;
  categories: TestCategory[];
  /** What to test: the cases are only written for these. */
  testTypes?: BasicTestType[];
  depth: GenerationDepth;
  outputStyle: OutputStyle;
  projectName?: string;
  knowledgeBaseContext?: string;
}

export interface ExpandCategoryRequest {
  requirement: string;
  suiteTitle: string;
  category: TestCategory;
  existingTitles: string[];
  requirements?: Array<{ id: string; title: string }>;
  apiContext?: string;
  count?: number;
}

export const CATEGORY_META: Record<
  TestCategory,
  { label: string; shortLabel: string; description: string }
> = {
  positive: {
    label: 'Positive',
    shortLabel: 'Positive',
    description: 'Valid workflows, happy paths, and expected user outcomes',
  },
  negative: {
    label: 'Negative',
    shortLabel: 'Negative',
    description: 'Invalid inputs, rejected actions, and graceful error handling',
  },
  boundary: {
    label: 'Boundary & Edge',
    shortLabel: 'Boundary',
    description: 'Min/max limits, nulls, concurrency, timeouts, and localization',
  },
  api: {
    label: 'API Testing',
    shortLabel: 'API',
    description: 'HTTP contracts, status codes, schema validation, and idempotency',
  },
  security: {
    label: 'Security',
    shortLabel: 'Security',
    description: 'Injection, auth bypass, IDOR, CSRF, rate limits, and data leaks',
  },
};

export const ALL_CATEGORIES: TestCategory[] = [
  'positive',
  'negative',
  'boundary',
  'api',
  'security',
];

export const STEP_EXECUTION_STATUSES: StepExecutionStatus[] = [
  'Not Run',
  'Pass',
  'Fail',
  'Blocked',
  'Retest',
  'N/A',
  'Skipped',
];

export const AUTOMATION_FRAMEWORK_META: Record<
  AutomationFrameworkKind,
  { label: string; language: string; runnerCmd: string; fileExt: string }
> = {
  'playwright-ts': {
    label: 'Playwright (TypeScript)',
    language: 'TypeScript',
    runnerCmd: 'npx playwright test',
    fileExt: 'ts',
  },
  'playwright-js': {
    label: 'Playwright (JavaScript)',
    language: 'JavaScript',
    runnerCmd: 'npx playwright test',
    fileExt: 'js',
  },
  'playwright-python': {
    label: 'Playwright (Python + Pytest)',
    language: 'Python',
    runnerCmd: 'pytest -v',
    fileExt: 'py',
  },
  'playwright-java': {
    label: 'Playwright (Java + JUnit 5)',
    language: 'Java',
    runnerCmd: 'mvn test',
    fileExt: 'java',
  },
  'playwright-dotnet': {
    label: 'Playwright (.NET + NUnit)',
    language: 'C#',
    runnerCmd: 'dotnet test',
    fileExt: 'cs',
  },
  'cypress-ts': {
    label: 'Cypress (TypeScript)',
    language: 'TypeScript',
    runnerCmd: 'npx cypress run',
    fileExt: 'ts',
  },
  'selenium-java': {
    label: 'Selenium (Java + TestNG)',
    language: 'Java',
    runnerCmd: 'mvn test',
    fileExt: 'java',
  },
  'selenium-python': {
    label: 'Selenium (Python + Pytest)',
    language: 'Python',
    runnerCmd: 'pytest -v',
    fileExt: 'py',
  },
  'webdriverio-ts': {
    label: 'WebdriverIO (TypeScript)',
    language: 'TypeScript',
    runnerCmd: 'npx wdio run wdio.conf.ts',
    fileExt: 'ts',
  },
  'api-playwright': {
    label: 'Playwright API Suite (TypeScript)',
    language: 'TypeScript',
    runnerCmd: 'npx playwright test --project=api',
    fileExt: 'ts',
  },
};

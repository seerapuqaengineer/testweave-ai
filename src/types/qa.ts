export type TestCategory =
  | 'positive'
  | 'negative'
  | 'boundary'
  | 'api'
  | 'security';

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
  return source === 'AI Playwright' ? 'AI Testing' : 'Manual QA';
}

export function formatExecutionMode(mode?: ExecutionMode): string {
  if (mode === 'AI Playwright') return 'AI Testing';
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

export interface TestCase {
  id: string;
  title: string;
  category: TestCategory;
  priority: TestPriority;
  severity: TestSeverity;
  reviewStatus?: TestCaseReviewStatus;
  automationReadiness?: AutomationReadiness;
  requirementIds: string[];
  preconditions: string[];
  testData: string;
  steps: string[];
  expectedResults: string[];
  apiDetails?: ApiDetails;
  isCustom?: boolean;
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

export interface TestRun {
  id: string;
  name: string;
  cycleName?: string;
  sprintOrMilestone?: string;
  planId?: string;
  executionMode?: ExecutionMode;
  environment: RunEnvironment;
  browser?: AutomationBrowser;
  buildVersion: string;
  assignee: string;
  status: 'In Progress' | 'Completed';
  linkedAutomationRunId?: string;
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

export interface ActivityEvent {
  id: string;
  projectId: string;
  projectKey: string;
  projectName: string;
  type: 'project' | 'suite' | 'case' | 'plan' | 'run' | 'data' | 'automation' | 'bug' | 'report';
  title: string;
  detail: string;
  timestamp: string;
}

export type AutomationFrameworkKind =
  | 'playwright-ts'
  | 'cypress-ts'
  | 'selenium-java'
  | 'selenium-python'
  | 'webdriverio-ts'
  | 'api-playwright';

export type FrameworkArchitecture = 'pom' | 'screenplay' | 'hybrid';

export type AutomationBrowser = 'Chromium' | 'Firefox' | 'WebKit';

export interface ProjectEnvironmentUrls {
  devUrl?: string;
  qaUrl?: string;
  liveUrl?: string;
  liveSafeMode?: boolean;
}

export interface ProjectEnvironmentConfig {
  id: string;
  name: RunEnvironment | 'Demo' | 'Dev' | 'Live' | 'Local';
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
  language: 'typescript' | 'javascript' | 'java' | 'python' | 'json' | 'markdown';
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
  confidence: number;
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
  lastSyncedAt?: string;
  lastManualSyncAt?: string;
  syncMethod?: 'local-folder' | 'bundle-export' | 'vscode-uri';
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

export interface ProjectAppDiscoveryState {
  scope: DiscoveryScopeConfig;
  pages: DiscoveredAppPage[];
  flows: DiscoveredAppFlow[];
  questions: DiscoveryAgentQuestion[];
  rememberedRules: RememberedDiscoveryRule[];
  repoIntelligence?: ProjectRepoIntelligence;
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
  isDemo?: boolean;
  createdAt: string;
  updatedAt: string;
  moduleFolders?: string[];
  environmentUrls?: ProjectEnvironmentUrls;
  customRequirements?: ProjectRequirement[];
  suites: FeatureSuite[];
  testPlans: TestPlan[];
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
  depth: GenerationDepth;
  outputStyle: OutputStyle;
  projectName?: string;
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

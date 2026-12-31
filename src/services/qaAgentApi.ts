import type {
  DiscoveredAppFlow,
  DiscoveredAppPage,
  DiscoveryAgentQuestion,
  ExpandCategoryRequest,
  GenerateSuiteRequest,
  GenerateTestDataRequest,
  RememberedDiscoveryRule,
  RequirementItem,
  RiskArea,
  TestCase,
  TestDataConstraint,
  TestDataFormat,
} from '../types/qa';
import { authorizedFetch } from './authorizedFetch';

export interface SyncedTestDataPayload {
  title: string;
  summary: string;
  structure: string;
  format: TestDataFormat;
  constraint: TestDataConstraint;
  recordCount: number;
  formattedOutput: string;
  qaNotes: string[];
}

export interface GenerateSuiteResponse {
  suiteTitle: string;
  featureSummary: string;
  requirements: RequirementItem[];
  assumptions: string[];
  riskAreas: RiskArea[];
  testCases: TestCase[];
  syncedTestData?: SyncedTestDataPayload;
}

export interface ExpandCategoryResponse {
  testCases: TestCase[];
}

export interface GenerateTestDataResponse {
  title: string;
  summary: string;
  formattedOutput: string;
  qaNotes: string[];
  format: TestDataFormat;
  constraint: TestDataConstraint;
  recordCount: number;
}

async function parseJsonResponse<T>(response: Response): Promise<T> {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message =
      typeof payload?.error === 'string' && payload.error.trim()
        ? payload.error
        : `Request failed with HTTP ${response.status}`;
    throw new Error(message);
  }
  return payload as T;
}

async function fetchAgentJson<T>(
  url: string,
  init: RequestInit,
  maxRetriesOnOverload = 1,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetriesOnOverload; attempt++) {
    try {
      const response = await authorizedFetch(url, init);
      if (
        (response.status === 503 || response.status === 502 || response.status === 504) &&
        attempt < maxRetriesOnOverload
      ) {
        await new Promise((resolve) => setTimeout(resolve, 2500));
        continue;
      }
      return await parseJsonResponse<T>(response);
    } catch (err) {
      lastError = err;
      const isNetworkError = err instanceof TypeError;
      if (isNetworkError && attempt < maxRetriesOnOverload) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        continue;
      }
      throw err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('AI request failed after retry.');
}

export async function generateTestSuite(
  request: GenerateSuiteRequest,
): Promise<GenerateSuiteResponse> {
  return fetchAgentJson<GenerateSuiteResponse>('/api/agent/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
}

export async function expandCategoryTests(
  request: ExpandCategoryRequest,
): Promise<ExpandCategoryResponse> {
  return fetchAgentJson<ExpandCategoryResponse>('/api/agent/expand', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
}

export async function generateTestData(
  request: GenerateTestDataRequest,
): Promise<GenerateTestDataResponse> {
  return fetchAgentJson<GenerateTestDataResponse>('/api/agent/generate-data', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
}

export interface GenerateFrameworkRequest {
  projectKey: string;
  projectName: string;
  framework: string;
  architecture: string;
  baseUrl: string;
  apiBaseUrl: string;
  modules: Array<{
    suiteTitle: string;
    testCases: Array<{
      id: string;
      title: string;
      category: string;
      priority: string;
      steps: string[];
      expectedResults: string[];
      testData?: string;
    }>;
  }>;
}

export interface GenerateFrameworkResponse {
  summary: string;
  files: Array<{
    path: string;
    moduleName: string;
    kind: 'config' | 'page-object' | 'spec' | 'fixture' | 'helper' | 'readme';
    language: 'typescript' | 'javascript' | 'java' | 'python' | 'json' | 'markdown';
    content: string;
    linkedTestCaseIds: string[];
  }>;
}

export async function generateAutomationFramework(
  request: GenerateFrameworkRequest,
): Promise<GenerateFrameworkResponse> {
  return fetchAgentJson<GenerateFrameworkResponse>('/api/automation/generate-framework', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
}

export interface SelfHealLocatorRequest {
  framework: string;
  brokenSelector: string;
  stepDescription: string;
  domSnippet: string;
  filePath?: string;
  currentCodeLine?: string;
  knowledgeBaseContext?: string;
}

export interface SelfHealLocatorResponse {
  healedSelector: string;
  fallbackSelectors: string[];
  confidence: number;
  rootCause: string;
  explanation: string;
  suggestedCodeSnippet: string;
}

export async function diagnoseAndHealLocator(
  request: SelfHealLocatorRequest,
): Promise<SelfHealLocatorResponse> {
  return fetchAgentJson<SelfHealLocatorResponse>('/api/automation/self-heal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
}

export interface FlowConvertRequest {
  flowName: string;
  framework: string;
  startUrl: string;
  existingTestCaseTitle?: string;
  steps: Array<{
    action: string;
    targetLabel: string;
    selector: string;
    value?: string;
    expectedOutcome: string;
  }>;
}

export interface FlowConvertResponse {
  manualSteps: string[];
  expectedResults: string[];
  testData: string;
  specFilePath: string;
  specCode: string;
}

export async function convertRecordedFlow(
  request: FlowConvertRequest,
): Promise<FlowConvertResponse> {
  return fetchAgentJson<FlowConvertResponse>('/api/automation/convert-flow', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
}

export interface ParsedDocumentResponse {
  fileName: string;
  documentType: string;
  documentTitle: string;
  featureDescription: string;
  acceptanceCriteria: string;
  apiContext: string;
  extractedHighlights: string[];
}

export async function parseRequirementDocument(
  file: File,
): Promise<ParsedDocumentResponse> {
  const formData = new FormData();
  formData.append('file', file);
  return fetchAgentJson<ParsedDocumentResponse>('/api/agent/parse-document', {
    method: 'POST',
    body: formData,
  });
}

export interface LiveRecorderSessionStep {
  id: string;
  action:
    | 'navigate'
    | 'click'
    | 'fill'
    | 'select'
    | 'check'
    | 'assert-text'
    | 'assert-url'
    | 'api-wait';
  targetLabel: string;
  selector: string;
  fallbackSelectors: string[];
  value?: string;
  expectedOutcome: string;
  timestamp: string;
  eventKind?: 'action' | 'route' | 'screen-scan' | 'validation-error' | 'flow-marker';
  pageUrl?: string;
  routePath?: string;
  pageTitle?: string;
  playwrightLocator?: string;
  locatorTier?: 'data-testid' | 'role' | 'label' | 'placeholder' | 'semantic-css';
  region?: 'nav' | 'form' | 'table' | 'modal' | 'auth' | 'search-filter' | 'crud' | 'content';
  elementType?: string;
  inputType?: string;
  required?: boolean;
  options?: string[];
  flowLabel?: string;
  scannedControls?: Array<{
    label: string;
    selector: string;
    playwrightLocator: string;
    tier: 'data-testid' | 'role' | 'label' | 'placeholder' | 'semantic-css';
    region: 'nav' | 'form' | 'table' | 'modal' | 'auth' | 'search-filter' | 'crud' | 'content';
    elementType: string;
    inputType?: string;
    required?: boolean;
    options?: string[];
  }>;
}

export interface LiveRecorderSessionResponse {
  sessionId: string;
  flowName: string;
  startUrl: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  steps: LiveRecorderSessionStep[];
}

export async function createLiveRecorderSession(params: {
  flowName: string;
  startUrl: string;
}): Promise<LiveRecorderSessionResponse> {
  const response = await fetch('/api/recorder/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return parseJsonResponse<LiveRecorderSessionResponse>(response);
}

export async function fetchLiveRecorderSession(
  sessionId: string,
): Promise<LiveRecorderSessionResponse> {
  const response = await fetch(`/api/recorder/sessions/${encodeURIComponent(sessionId)}`);
  return parseJsonResponse<LiveRecorderSessionResponse>(response);
}

export async function closeLiveRecorderSession(sessionId: string): Promise<void> {
  await fetch(`/api/recorder/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
  });
}

export interface SynthesizeExplorationRequest {
  flowName: string;
  startUrl: string;
  featureGoal?: string;
  jiraId?: string;
  prReference?: string;
  explorationNotes?: string;
  framework: string;
  projectName?: string;
  dataFormat?: TestDataFormat;
  steps: Array<{
    action: string;
    targetLabel: string;
    selector: string;
    fallbackSelectors?: string[];
    value?: string;
    expectedOutcome: string;
  }>;
}

export interface SynthesizeExplorationResponse {
  suiteTitle: string;
  featureSummary: string;
  requirements: RequirementItem[];
  assumptions: string[];
  riskAreas: RiskArea[];
  testCases: TestCase[];
  syncedTestData: SyncedTestDataPayload;
  pageObjectFilePath: string;
  pageObjectCode: string;
  specFilePath: string;
  specCode: string;
  capturedLocatorSummary: Array<{
    label: string;
    selector: string;
    fallbackSelectors: string[];
    usedInCaseIds: string[];
  }>;
}

export async function synthesizeExplorationSuite(
  request: SynthesizeExplorationRequest,
): Promise<SynthesizeExplorationResponse> {
  return fetchAgentJson<SynthesizeExplorationResponse>('/api/agent/synthesize-exploration', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
}

// --- AI Sprint & Milestone Planning ---

export interface PlanSprintRequest {
  projectName: string;
  projectKey: string;
  sprintOrMilestone: string;
  releaseTarget: string;
  sprintGoal: string;
  environment: 'QA' | 'Staging' | 'UAT' | 'Production';
  executionStrategy: 'hybrid' | 'playwright-first' | 'manual-first';
  availableCases: Array<{
    suiteId: string;
    suiteTitle: string;
    testCaseId: string;
    title: string;
    category: string;
    priority: string;
    severity: string;
    requirementIds: string[];
  }>;
  requirements: Array<{
    id: string;
    title: string;
    priority: string;
    suiteTitle: string;
  }>;
}

export interface PlannedCycleProposal {
  cycleName: string;
  executionMode: 'Manual' | 'AI Playwright' | 'Hybrid';
  focusSummary: string;
  recommendedBrowser: 'Chromium' | 'Firefox' | 'WebKit';
  testCaseRefs: Array<{ suiteId: string; testCaseId: string }>;
}

export interface PlanSprintResponse {
  planName: string;
  objective: string;
  scope: string;
  entryCriteria: string[];
  exitCriteria: string[];
  riskNotes: string[];
  cycles: PlannedCycleProposal[];
}

export async function planSprintWithAI(
  request: PlanSprintRequest,
): Promise<PlanSprintResponse> {
  return fetchAgentJson<PlanSprintResponse>('/api/agent/plan-sprint', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
}

// --- AI Playwright Execution Engine ---

export interface ExecutePlaywrightRequest {
  projectName: string;
  runName: string;
  environmentName: string;
  baseUrl: string;
  browser: 'Chromium' | 'Firefox' | 'WebKit';
  viewport: string;
  selfHealingEnabled: boolean;
  discoveredAppMap?: Array<{
    routePattern: string;
    title: string;
    locators: Array<{
      label: string;
      selector: string;
      tier: string;
      region: string;
    }>;
  }>;
  cases: Array<{
    suiteId: string;
    suiteTitle: string;
    testCaseId: string;
    title: string;
    category: string;
    priority: string;
    steps: string[];
    expectedResults: string[];
    testData?: string;
    specSnippet?: string;
  }>;
}

export interface PlaywrightCaseExecutionResult {
  suiteId: string;
  testCaseId: string;
  status: 'Pass' | 'Fail' | 'Healed' | 'Blocked';
  durationMs: number;
  actualResult: string;
  failedStepIndex?: number;
  errorMessage?: string;
  playwrightTrace?: string;
  logs: string[];
  stepResults: Array<{
    stepIndex: number;
    status: 'Pass' | 'Fail' | 'Blocked' | 'Skipped';
    actualResult: string;
  }>;
  healedEvent?: {
    stepDescription: string;
    brokenSelector: string;
    healedSelector: string;
    fallbackSelectors: string[];
    confidence: number;
    rootCause: string;
    filePath: string;
  };
}

export interface ExecutePlaywrightResponse {
  executionMode?: 'simulated' | 'real-local' | 'real-ci-import';
  disclaimer?: string;
  summary: string;
  results: PlaywrightCaseExecutionResult[];
}

export async function executePlaywrightWithAI(
  request: ExecutePlaywrightRequest,
): Promise<ExecutePlaywrightResponse> {
  return fetchAgentJson<ExecutePlaywrightResponse>('/api/agent/execute-playwright', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
}

// --- AI Bug Report Drafting ---

export interface DraftBugRequest {
  projectName: string;
  environment: string;
  buildVersion: string;
  executionSource: 'Manual' | 'AI Playwright';
  suiteTitle?: string;
  testCaseId?: string;
  testCaseTitle?: string;
  currentTitle?: string;
  currentSummary?: string;
  mode?: 'draft' | 'polish';
  priority?: string;
  severity?: string;
  steps: string[];
  expectedResults: string[];
  failedStepIndex?: number;
  failedStepText?: string;
  actualResult: string;
  playwrightTrace?: string;
  notes?: string;
}

export interface DraftBugResponse {
  title: string;
  summary: string;
  severity: 'Critical' | 'High' | 'Medium' | 'Low';
  priority: 'P0' | 'P1' | 'P2' | 'P3';
  stepsToReproduce: string[];
  expectedResult: string;
  actualResult: string;
  suspectedRootCause: string;
}

export async function draftBugWithAI(
  request: DraftBugRequest,
): Promise<DraftBugResponse> {
  return fetchAgentJson<DraftBugResponse>('/api/agent/draft-bug', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
}

// --- AI Unified Release Readiness Brief ---

export interface ReleaseBriefRequest {
  projectName: string;
  projectKey: string;
  releaseVersion: string;
  scopeLabel: string;
  metrics: {
    totalCases: number;
    executedCases: number;
    passedCases: number;
    failedCases: number;
    blockedCases: number;
    manualPassed: number;
    manualFailed: number;
    playwrightPassed: number;
    playwrightFailed: number;
    requirementTotal: number;
    requirementVerified: number;
    openCriticalHighBugs: number;
    totalOpenBugs: number;
  };
  cycleSummaries: Array<{
    cycleName: string;
    executionMode: string;
    environment: string;
    passed: number;
    failed: number;
    total: number;
  }>;
  openBugs: Array<{
    id: string;
    title: string;
    severity: string;
    status: string;
    executionSource: string;
  }>;
}

export interface ReleaseBriefResponse {
  verdict: 'Go' | 'Conditional Go' | 'No-Go';
  headline: string;
  executiveSummary: string;
  keyHighlights: string[];
  releaseRisks: string[];
  recommendedActions: string[];
}

export async function generateReleaseBriefWithAI(
  request: ReleaseBriefRequest,
): Promise<ReleaseBriefResponse> {
  return fetchAgentJson<ReleaseBriefResponse>('/api/agent/release-brief', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
}

// --- Live App Discovery -> Draft Observed Requirements ---

export interface DiscoverRequirementsRequest {
  projectName: string;
  environmentName: string;
  baseUrl: string;
  safeMode: boolean;
  moduleName?: string;
  routePath?: string;
  observedControls?: string;
  observedValidations?: string;
  userNotes?: string;
  recordedSteps?: Array<{
    action: string;
    targetLabel: string;
    selector?: string;
    value?: string;
    expectedOutcome?: string;
  }>;
}

export interface DiscoveredRequirementDraft {
  title: string;
  description: string;
  acceptanceCriteria: string;
  priority: 'P0' | 'P1' | 'P2' | 'P3';
  moduleName: string;
  routePath: string;
}

export interface DiscoverRequirementsResponse {
  sessionSummary: string;
  requirements: DiscoveredRequirementDraft[];
}

export async function discoverRequirementsFromApp(
  request: DiscoverRequirementsRequest,
): Promise<DiscoverRequirementsResponse> {
  return fetchAgentJson<DiscoverRequirementsResponse>('/api/agent/discover-requirements', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
}

// --- Figma Workflow Import -> Draft Figma Requirements ---

export interface ImportedFigmaRequirementDraft {
  title: string;
  description: string;
  acceptanceCriteria: string;
  priority: 'P0' | 'P1' | 'P2' | 'P3';
  moduleName: string;
  screenName: string;
  figmaFrameUrl?: string;
}

export interface ImportFigmaRequirementsResponse {
  importSummary: string;
  requirements: ImportedFigmaRequirementDraft[];
}

export async function importRequirementsFromFigma(params: {
  projectName: string;
  figmaUrl?: string;
  moduleName?: string;
  flowNotes?: string;
  screenshots?: File[];
}): Promise<ImportFigmaRequirementsResponse> {
  const formData = new FormData();
  formData.append('projectName', params.projectName);
  if (params.figmaUrl) formData.append('figmaUrl', params.figmaUrl);
  if (params.moduleName) formData.append('moduleName', params.moduleName);
  if (params.flowNotes) formData.append('flowNotes', params.flowNotes);
  (params.screenshots ?? []).slice(0, 6).forEach((file) => {
    formData.append('screenshots', file);
  });

  return fetchAgentJson<ImportFigmaRequirementsResponse>('/api/agent/import-figma', {
    method: 'POST',
    body: formData,
  });
}

// --- Autonomous AI App Discover (Crawler + Locator Inventory + Non-Blocking Questions) ---

export interface AutonomousDiscoverRequest {
  projectName: string;
  environmentName: string;
  baseUrl: string;
  safeMode: boolean;
  roleHint?: string;
  credentialsSummary?: string;
  focusNotes?: string;
  maxPages: number;
  maxDepth: number;
  skipDiscoveredByDefault: boolean;
  deltaOnly: boolean;
  excludePatterns: string[];
  previouslyDiscoveredPages?: Array<{
    routePattern: string;
    contentHash?: string;
    skipByDefault?: boolean;
  }>;
  rememberedRules?: RememberedDiscoveryRule[];
  knowledgeBaseContext?: string;
}

export interface AutonomousDiscoverResponse {
  crawlSummary: string;
  crawlStats: {
    reachable: boolean;
    livePagesCrawled: number;
    skippedCount: number;
    excludedCount: number;
  };
  pages: DiscoveredAppPage[];
  flows: DiscoveredAppFlow[];
  questions: DiscoveryAgentQuestion[];
}

export async function runAutonomousAppDiscovery(
  request: AutonomousDiscoverRequest,
): Promise<AutonomousDiscoverResponse> {
  return fetchAgentJson<AutonomousDiscoverResponse>('/api/agent/autonomous-discover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
}

export interface ResumeDiscoveryBranchRequest {
  projectName: string;
  environmentName: string;
  baseUrl: string;
  safeMode: boolean;
  question: DiscoveryAgentQuestion;
  answer: string;
  existingRoutes: string[];
  rememberedRules?: RememberedDiscoveryRule[];
  knowledgeBaseContext?: string;
}

export interface ResumeDiscoveryBranchResponse {
  resumeSummary: string;
  pages: DiscoveredAppPage[];
  flows: DiscoveredAppFlow[];
}

export async function resumeDiscoveryBranch(
  request: ResumeDiscoveryBranchRequest,
): Promise<ResumeDiscoveryBranchResponse> {
  return fetchAgentJson<ResumeDiscoveryBranchResponse>('/api/agent/autonomous-discover/resume', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
}

export interface GuidedExploreDetectedField {
  fieldName: string;
  routePath: string;
  inputType: string;
  required: boolean;
  sampleValue: string;
}

export interface GuidedExploreAnalyzeRequest {
  projectName: string;
  environmentName: string;
  baseUrl: string;
  focusNotes?: string;
  events: LiveRecorderSessionStep[];
  rememberedRules?: RememberedDiscoveryRule[];
  repoIntelligence?: import('../types/qa').ProjectRepoIntelligence;
}

export interface GuidedExploreAnalyzeResponse {
  summary: string;
  pages: DiscoveredAppPage[];
  flows: DiscoveredAppFlow[];
  questions: DiscoveryAgentQuestion[];
  detectedFields: GuidedExploreDetectedField[];
}

export async function analyzeGuidedExploreCapture(
  request: GuidedExploreAnalyzeRequest,
): Promise<GuidedExploreAnalyzeResponse> {
  return fetchAgentJson<GuidedExploreAnalyzeResponse>('/api/agent/guided-explore/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
}

export interface GuidedExploreSynthesizeRequest {
  projectName: string;
  projectKey: string;
  environmentName: string;
  baseUrl: string;
  pages: DiscoveredAppPage[];
  flows: DiscoveredAppFlow[];
  detectedFields: GuidedExploreDetectedField[];
  qaAnswers: Array<{
    questionId: string;
    category: string;
    routePattern: string;
    question: string;
    answer: string;
  }>;
}

export interface GuidedExploreSynthesizeResponse {
  summary: string;
  flows: DiscoveredAppFlow[];
  requirements: import('../types/qa').ProjectRequirement[];
  testDataSet: import('../types/qa').GeneratedTestDataset;
}

export async function synthesizeGuidedExploreArtifacts(
  request: GuidedExploreSynthesizeRequest,
): Promise<GuidedExploreSynthesizeResponse> {
  return fetchAgentJson<GuidedExploreSynthesizeResponse>('/api/agent/guided-explore/synthesize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
}

export interface FetchGitHubRepoResponse {
  repoLabel: string;
  repoUrl: string;
  branch: string;
  totalFilesVisited: number;
  files: import('../utils/repoExplorer').RepoFileDigest[];
}

export async function fetchGitHubRepoDigest(params: {
  repoUrl: string;
  branch?: string;
}): Promise<FetchGitHubRepoResponse> {
  return fetchAgentJson<FetchGitHubRepoResponse>('/api/agent/repo-explore/fetch-github', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
}

export interface AnalyzeGitRepoRequest {
  projectName: string;
  projectKey: string;
  environmentName: string;
  baseUrl: string;
  sourceType: import('../types/qa').RepoSourceType;
  repoLabel: string;
  repoUrl?: string;
  branch?: string;
  focusNotes?: string;
  files?: import('../utils/repoExplorer').RepoFileDigest[];
  diffText?: string;
  existingRoutes?: string[];
  rememberedRules?: RememberedDiscoveryRule[];
  knowledgeBaseContext?: string;
}

export interface AnalyzeGitRepoResponse {
  repoIntelligence: import('../types/qa').ProjectRepoIntelligence;
  pages: DiscoveredAppPage[];
  flows: DiscoveredAppFlow[];
  detectedFields: GuidedExploreDetectedField[];
  questions: DiscoveryAgentQuestion[];
}

export async function analyzeGitRepoForExplore(
  request: AnalyzeGitRepoRequest,
): Promise<AnalyzeGitRepoResponse> {
  return fetchAgentJson<AnalyzeGitRepoResponse>('/api/agent/repo-explore/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
}

export interface ExecuteLocalPlaywrightRequest {
  framework: 'playwright-ts' | 'playwright-python' | 'playwright-java' | 'playwright-dotnet';
  localProjectPath: string;
  tagFilter?: string;
}

export interface ExecuteLocalPlaywrightResponse {
  exitCode: number;
  timedOut: boolean;
  command: string;
  cwd: string;
  durationMs: number;
  passed: number;
  failed: number;
  skipped: number;
  reportFormat?: 'playwright-json' | 'junit-xml' | 'trx-xml';
  results: Array<{
    title: string;
    file: string;
    status: 'Pass' | 'Fail' | 'Skipped';
    durationMs: number;
    errorMessage?: string;
  }>;
  stdout: string;
  stderr: string;
}

export async function executeLocalPlaywright(
  request: ExecuteLocalPlaywrightRequest,
): Promise<ExecuteLocalPlaywrightResponse> {
  return fetchAgentJson<ExecuteLocalPlaywrightResponse>('/api/automation/execute-local', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
}
export interface AgenticBrowserRunRequest {
  projectName: string;
  environmentName: string;
  baseUrl: string;
  goal: string;
  viewport: import('../types/qa').AgentViewportPreset;
  safeMode: boolean;
  maxPages: number;
  excludePatterns: string[];
  knowledgeBaseContext?: string;
  storageState?: Record<string, unknown>;
}

export interface RunnerCapabilitiesResponse {
  mode: import('../types/qa').AgentRunnerMode;
  localPlaywrightAvailable: boolean;
  cdpConfigured: boolean;
  cdpProviderHint: string | null;
  realBrowserReady: boolean;
  capabilities: {
    ariaSnapshot: boolean;
    screenshots: boolean;
    consoleErrors: boolean;
    networkFailures: boolean;
    performanceVitals: boolean;
    cookieAudit: boolean;
    authStorageState: boolean;
  };
  setupNote: string;
}

export async function fetchRunnerCapabilities(): Promise<RunnerCapabilitiesResponse> {
  return fetchAgentJson<RunnerCapabilitiesResponse>('/api/agent/runner-capabilities', {
    method: 'GET',
  }, 0);
}

export async function resumeAgenticQaBranch(request: {
  projectName: string;
  environmentName: string;
  baseUrl: string;
  safeMode: boolean;
  question: DiscoveryAgentQuestion;
  answer: string;
  existingRoutes: string[];
  knowledgeBaseContext?: string;
  storageState?: Record<string, unknown>;
}): Promise<{
  resumeSummary: string;
  runnerMode: import('../types/qa').AgentRunnerMode;
  pages: DiscoveredAppPage[];
  flows: DiscoveredAppFlow[];
  bugs: import('../types/qa').AgentBugFinding[];
  snapshot: import('../types/qa').AgentPageSnapshot;
}> {
  return fetchAgentJson('/api/agent/qa-browser/resume', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
}

export interface ImportedAutomationReportResponse {
  executionMode: 'real-ci-import';
  reportFormat: 'playwright-json' | 'junit-xml' | 'trx-xml';
  passed: number;
  failed: number;
  skipped: number;
  totalDurationMs: number;
  results: Array<{
    title: string;
    file: string;
    status: 'Pass' | 'Fail' | 'Skipped';
    durationMs: number;
    errorMessage?: string;
  }>;
}

export async function importAutomationReport(request: {
  rawContent: string;
  format?: 'auto' | 'playwright-json' | 'junit-xml' | 'trx-xml';
  fileName?: string;
}): Promise<ImportedAutomationReportResponse> {
  return fetchAgentJson<ImportedAutomationReportResponse>('/api/automation/import-report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
}

export async function downloadPlaywrightZip(request: {
  projectKey: string;
  framework: string;
  files: Array<{ path: string; content: string }>;
  includeCiWorkflow?: boolean;
}): Promise<string> {
  const response = await authorizedFetch('/api/automation/export-zip', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
  if (!response.ok) {
    const errBody = await response.json().catch(() => ({}));
    throw new Error(
      typeof errBody?.error === 'string' && errBody.error.trim()
        ? errBody.error
        : `ZIP export failed (HTTP ${response.status})`,
    );
  }
  const blob = await response.blob();
  const safeName = `${request.projectKey.toLowerCase().replace(/[^a-z0-9-_]+/g, '-') || 'qa'}-${request.framework}.zip`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  a.click();
  URL.revokeObjectURL(url);
  return safeName;
}

export interface AgenticBrowserDonePayload {
  summary: string;
  pages: DiscoveredAppPage[];
  flows: DiscoveredAppFlow[];
  bugs: import('../types/qa').AgentBugFinding[];
  questions: DiscoveryAgentQuestion[];
  playwrightSpec: string;
  stats: {
    pagesVisited: number;
    locatorsCaptured: number;
    flowsMapped: number;
    bugsFound: number;
    approvalsPending: number;
    estimatedTokensSaved: number;
  };
}

export interface AgenticBrowserCallbacks {
  onTrace?: (step: import('../types/qa').AgentTraceStep) => void;
  onSnapshot?: (snapshot: import('../types/qa').AgentPageSnapshot) => void;
  onBug?: (bug: import('../types/qa').AgentBugFinding) => void;
  onFlow?: (flow: DiscoveredAppFlow) => void;
  onApproval?: (question: DiscoveryAgentQuestion) => void;
  onDone?: (payload: AgenticBrowserDonePayload) => void;
  onError?: (errorMessage: string) => void;
}

export async function runAgenticQaBrowser(
  request: AgenticBrowserRunRequest,
  callbacks: AgenticBrowserCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  const response = await authorizedFetch('/api/agent/qa-browser/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
    signal,
  });

  if (!response.ok) {
    const errBody = await response.json().catch(() => ({}));
    const msg =
      typeof errBody?.error === 'string' && errBody.error.trim()
        ? errBody.error
        : `Agent run failed with HTTP ${response.status}`;
    throw new Error(msg);
  }

  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error('Streaming response is not available in this browser.');
  }

  const decoder = new TextDecoder();
  let buffer = '';

  const dispatchEvent = (rawBlock: string) => {
    const lines = rawBlock.split('\n');
    let eventName = 'message';
    let dataLine = '';
    for (const line of lines) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLine += line.slice(5).trim();
      }
    }
    if (!dataLine) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(dataLine);
    } catch {
      return;
    }

    if (eventName === 'trace') {
      callbacks.onTrace?.(parsed as import('../types/qa').AgentTraceStep);
    } else if (eventName === 'snapshot') {
      callbacks.onSnapshot?.(parsed as import('../types/qa').AgentPageSnapshot);
    } else if (eventName === 'bug') {
      callbacks.onBug?.(parsed as import('../types/qa').AgentBugFinding);
    } else if (eventName === 'flow') {
      callbacks.onFlow?.(parsed as DiscoveredAppFlow);
    } else if (eventName === 'approval') {
      callbacks.onApproval?.(parsed as DiscoveryAgentQuestion);
    } else if (eventName === 'done') {
      callbacks.onDone?.(parsed as AgenticBrowserDonePayload);
    } else if (eventName === 'error') {
      const e = parsed as { error?: string };
      callbacks.onError?.(e.error || 'Agent encountered an unexpected error.');
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sepIdx = buffer.indexOf('\n\n');
    while (sepIdx !== -1) {
      const block = buffer.slice(0, sepIdx).trim();
      buffer = buffer.slice(sepIdx + 2);
      if (block) dispatchEvent(block);
      sepIdx = buffer.indexOf('\n\n');
    }
  }
  if (buffer.trim()) {
    dispatchEvent(buffer.trim());
  }
}

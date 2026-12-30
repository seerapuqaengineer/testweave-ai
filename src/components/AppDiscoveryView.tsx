import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Compass,
  Copy,
  Crosshair,
  Database,
  FileText,
  Filter,
  FolderGit2,
  Globe,
  HelpCircle,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  Map as MapIcon,
  Pencil,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Route,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  resumeDiscoveryBranch,
  runAutonomousAppDiscovery,
} from '../services/qaAgentApi';
import type {
  BugReport,
  DiscoveredAppFlow,
  DiscoveredAppPage,
  DiscoveredFunctionGroup,
  DiscoveredLocator,
  DiscoveryAgentQuestion,
  DiscoveryBranchStatus,
  DiscoveryLocatorTier,
  DiscoveryQuestionCategory,
  DiscoveryRegionKind,
  GeneratedTestDataset,
  LocatorVerificationStatus,
  ProjectAppDiscoveryState,
  ProjectEnvironmentConfig,
  ProjectRequirement,
  QAProject,
  RememberedDiscoveryRule,
  TestPriority,
} from '../types/qa';
import {
  convertFlowToRequirement,
  createInitialAppDiscoveryState,
  mergeDiscoveredFlows,
  mergeDiscoveredPages,
  mergeDiscoveryQuestions,
} from '../utils/appDiscovery';
import { formatKnowledgeBaseContext } from '../utils/knowledgeBasePrompt';
import { getProjectConfiguredEnvironments } from '../utils/automationWorkspace';
import { AgenticBrowserPanel } from './AgenticBrowserPanel';
import { GuidedExplorePanel } from './GuidedExplorePanel';
import { RepoExplorePanel } from './RepoExplorePanel';

interface AppDiscoveryViewProps {
  project: QAProject;
  activeTab?: DiscoveryTab;
  onChangeTab?: (tab: DiscoveryTab) => void;
  initialOpenSetup?: boolean;
  onConsumeInitialSetup?: () => void;
  onUpdateAppDiscovery: (nextState: ProjectAppDiscoveryState) => void;
  onSaveRememberedRuleToTestData: (rule: RememberedDiscoveryRule) => void;
  onSaveTestDataSet?: (dataset: GeneratedTestDataset) => void;
  onPromoteRequirements: (
    reqs: ProjectRequirement[],
    options?: { alsoGenerateTestCases?: boolean; sourceLabel?: string },
  ) => void;
  onOpenProjectEnvironments: () => void;
  onJumpToRequirements: () => void;
  onJumpToCases: () => void;
  onJumpToTestData: () => void;
  onOpenAutomationStudio?: () => void;
  onOpenFlowInExplore: (flow: DiscoveredAppFlow, baseUrl: string) => void;
  onLogBug?: (bug: BugReport) => void;
  onJumpToBugs?: () => void;
}

export type DiscoveryTab = 'agent' | 'live' | 'repo' | 'map' | 'locators' | 'flows' | 'questions';

const VERIFICATION_STATUSES: LocatorVerificationStatus[] = ['Discovered', 'Verified', 'Locked'];
const BRANCH_STATUSES: DiscoveryBranchStatus[] = ['Discovered', 'Needs Input', 'Skipped', 'Excluded'];
const LOCATOR_TIERS: DiscoveryLocatorTier[] = [
  'data-testid',
  'role',
  'label',
  'placeholder',
  'semantic-css',
];
const REGION_KINDS: DiscoveryRegionKind[] = [
  'nav',
  'form',
  'table',
  'modal',
  'auth',
  'search-filter',
  'crud',
  'content',
];
const FLOW_PRIORITIES: TestPriority[] = ['P0', 'P1', 'P2', 'P3'];
const QUESTION_CATEGORIES: DiscoveryQuestionCategory[] = [
  'auth',
  'test-input',
  'destructive',
  'business-rule',
];

function getLocatorVerificationStatus(status?: LocatorVerificationStatus): LocatorVerificationStatus {
  return status ?? 'Discovered';
}

function getVerificationTone(status: LocatorVerificationStatus): string {
  switch (status) {
    case 'Locked':
      return 'text-emerald-800 font-semibold';
    case 'Verified':
      return 'text-blue-700 font-semibold';
    case 'Discovered':
    default:
      return 'text-slate-500 font-medium';
  }
}

const TIER_META: Record<DiscoveryLocatorTier, { label: string; tone: string }> = {
  'data-testid': { label: 'data-testid · Best', tone: 'text-emerald-700 font-semibold' },
  role: { label: 'getByRole · High', tone: 'text-blue-700 font-semibold' },
  label: { label: 'getByLabel · High', tone: 'text-indigo-700 font-medium' },
  placeholder: { label: 'Placeholder · Med', tone: 'text-amber-700 font-medium' },
  'semantic-css': { label: 'Semantic CSS', tone: 'text-slate-600' },
};

const QUESTION_CATEGORY_META: Record<
  DiscoveryQuestionCategory,
  { label: string; tone: string; icon: typeof KeyRound }
> = {
  auth: { label: 'Auth / MFA Wall', tone: 'text-amber-700', icon: KeyRound },
  'test-input': { label: 'Required Test Input', tone: 'text-blue-700', icon: Database },
  destructive: { label: 'Destructive Guard', tone: 'text-red-700', icon: ShieldAlert },
  'business-rule': { label: 'Business Rule', tone: 'text-indigo-700', icon: HelpCircle },
};

function getBranchTone(status: DiscoveredAppPage['branchStatus']): string {
  switch (status) {
    case 'Discovered':
      return 'text-emerald-700 font-semibold';
    case 'Needs Input':
      return 'text-amber-700 font-semibold';
    case 'Excluded':
      return 'text-red-700 font-medium';
    case 'Skipped':
    default:
      return 'text-slate-500 font-medium';
  }
}

export function AppDiscoveryView({
  project,
  activeTab: controlledTab,
  onChangeTab,
  initialOpenSetup = false,
  onConsumeInitialSetup,
  onUpdateAppDiscovery,
  onSaveRememberedRuleToTestData,
  onSaveTestDataSet,
  onPromoteRequirements,
  onOpenProjectEnvironments,
  onJumpToRequirements,
  onJumpToCases,
  onJumpToTestData,
  onOpenAutomationStudio,
  onOpenFlowInExplore,
  onLogBug,
  onJumpToBugs,
}: AppDiscoveryViewProps) {
  const discoveryState = useMemo(
    () => createInitialAppDiscoveryState(project.appDiscovery),
    [project.appDiscovery],
  );

  const environments = useMemo<ProjectEnvironmentConfig[]>(
    () => getProjectConfiguredEnvironments(project),
    [project],
  );
  const hasConfiguredEnvironments = environments.length > 0;

  const defaultEnv = useMemo<ProjectEnvironmentConfig | null>(() => {
    if (environments.length === 0) return null;
    return (
      environments.find((e) => e.name === 'QA') ??
      environments.find((e) => e.name === 'Dev') ??
      environments[0] ??
      null
    );
  }, [environments]);

  const [selectedEnvId, setSelectedEnvId] = useState<string>(defaultEnv?.id ?? '');
  useEffect(() => {
    if (!environments.some((e) => e.id === selectedEnvId)) {
      setSelectedEnvId(defaultEnv?.id ?? '');
    }
  }, [environments, defaultEnv, selectedEnvId]);

  const activeEnv = environments.find((e) => e.id === selectedEnvId) ?? defaultEnv ?? null;
  const targetUrl = activeEnv?.baseUrl ?? '';
  const isSafeMode = Boolean(
    activeEnv?.safeMode || activeEnv?.name === 'Live' || activeEnv?.name === 'Production',
  );

  // Setup panel open state
  const [setupOpen, setSetupOpen] = useState<boolean>(initialOpenSetup);
  useEffect(() => {
    if (initialOpenSetup) {
      setSetupOpen(true);
      onConsumeInitialSetup?.();
    }
  }, [initialOpenSetup, onConsumeInitialSetup]);

  // Scope controls
  const [maxPages, setMaxPages] = useState<number>(discoveryState.scope.maxPages);
  const [maxDepth, setMaxDepth] = useState<number>(discoveryState.scope.maxDepth);
  const [skipDiscoveredByDefault, setSkipDiscoveredByDefault] = useState<boolean>(
    discoveryState.scope.skipDiscoveredByDefault,
  );
  const [deltaOnly, setDeltaOnly] = useState<boolean>(discoveryState.scope.deltaOnly);
  const [excludePatterns, setExcludePatterns] = useState<string[]>(
    discoveryState.scope.excludePatterns,
  );
  const [newExcludeInput, setNewExcludeInput] = useState('');
  const [showExcludeRules, setShowExcludeRules] = useState(false);

  // Role & Test Data context
  const [selectedTestDataId, setSelectedTestDataId] = useState<string>('');
  const [roleHint, setRoleHint] = useState('');
  const [focusNotes, setFocusNotes] = useState('');

  // Crawl & UI state
  const [internalTab, setInternalTab] = useState<DiscoveryTab>(controlledTab ?? 'map');
  const activeTab = controlledTab ?? internalTab;
  const setActiveTab = (next: DiscoveryTab) => {
    setInternalTab(next);
    onChangeTab?.(next);
  };
  const [isCrawling, setIsCrawling] = useState(false);
  const [crawlError, setCrawlError] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<{
    text: string;
    promotedToReqs?: boolean;
  } | null>(null);

  // App Map & Locator Registry filtering & inspector
  const [searchQuery, setSearchQuery] = useState('');
  const [branchFilter, setBranchFilter] = useState<
    'all' | DiscoveredAppPage['branchStatus']
  >('all');
  const [locatorSearch, setLocatorSearch] = useState('');
  const [locatorStatusFilter, setLocatorStatusFilter] = useState<'all' | LocatorVerificationStatus>(
    'all',
  );
  const [locatorTierFilter, setLocatorTierFilter] = useState<'all' | DiscoveryLocatorTier>('all');
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);

  // Route inline edit state
  const [editingRouteId, setEditingRouteId] = useState<string | null>(null);
  const [routeDraft, setRouteDraft] = useState<{
    routePattern: string;
    title: string;
    moduleName: string;
    branchStatus: DiscoveryBranchStatus;
    observedStates: string;
  }>({
    routePattern: '',
    title: '',
    moduleName: '',
    branchStatus: 'Discovered',
    observedStates: '',
  });

  // Locator inline edit state (shared between Route Inspector and Global Locator Registry)
  const [editingLocatorKey, setEditingLocatorKey] = useState<string | null>(null);
  const [locatorDraft, setLocatorDraft] = useState<{
    label: string;
    elementType: string;
    region: DiscoveryRegionKind;
    tier: DiscoveryLocatorTier;
    selector: string;
  }>({
    label: '',
    elementType: 'button',
    region: 'content',
    tier: 'semantic-css',
    selector: '',
  });

  // Detected Function inline edit state
  const [editingFunctionKey, setEditingFunctionKey] = useState<string | null>(null);
  const [functionDraft, setFunctionDraft] = useState<{
    name: string;
    region: DiscoveryRegionKind;
    summary: string;
    controls: string;
  }>({
    name: '',
    region: 'content',
    summary: '',
    controls: '',
  });

  // Remembered Rule inline edit state
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [ruleDraft, setRuleDraft] = useState<{
    label: string;
    routePattern: string;
    value: string;
  }>({
    label: '',
    routePattern: '',
    value: '',
  });

  // Flow inline edit state
  const [editingFlowId, setEditingFlowId] = useState<string | null>(null);
  const [flowDraft, setFlowDraft] = useState<{
    title: string;
    moduleName: string;
    startRoute: string;
    priority: TestPriority;
    description: string;
    observedStates: string;
  }>({
    title: '',
    moduleName: '',
    startRoute: '',
    priority: 'P1',
    description: '',
    observedStates: '',
  });

  // Agent Question inline edit state
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(null);
  const [questionDraft, setQuestionDraft] = useState<{
    category: DiscoveryQuestionCategory;
    routePattern: string;
    branchLabel: string;
    question: string;
    rationale: string;
    answer: string;
  }>({
    category: 'business-rule',
    routePattern: '',
    branchLabel: '',
    question: '',
    rationale: '',
    answer: '',
  });

  const [selectedPageId, setSelectedPageId] = useState<string | null>(
    discoveryState.pages[0]?.id ?? null,
  );
  const [copiedSelector, setCopiedSelector] = useState<string | null>(null);

  // Flows selection
  const [selectedFlowIds, setSelectedFlowIds] = useState<string[]>([]);

  // Question answering
  const [answerDrafts, setAnswerDrafts] = useState<Record<string, string>>({});
  const [rememberDrafts, setRememberDrafts] = useState<Record<string, boolean>>({});
  const [resumingQuestionId, setResumingQuestionId] = useState<string | null>(null);

  const testDataSets = project.testDataSets ?? [];
  const selectedDataset = useMemo(
    () => testDataSets.find((d) => d.id === selectedTestDataId) ?? null,
    [testDataSets, selectedTestDataId],
  );

  const nextReqSequenceStart = useMemo(() => {
    const existingIds = [
      ...(project.customRequirements ?? []).map((r) => r.id),
      ...project.suites.flatMap((s) => s.requirements.map((r) => r.id)),
    ];
    let maxNum = 0;
    for (const id of existingIds) {
      const m = /^REQ-(\d+)$/i.exec(id.trim());
      if (m) {
        const n = Number(m[1]);
        if (n > maxNum) maxNum = n;
      }
    }
    return maxNum + 1;
  }, [project.customRequirements, project.suites]);

  const pendingQuestions = useMemo(
    () => discoveryState.questions.filter((q) => q.status === 'pending'),
    [discoveryState.questions],
  );

  const totalLocators = useMemo(
    () => discoveryState.pages.reduce((sum, p) => sum + p.locators.length, 0),
    [discoveryState.pages],
  );

  const filteredPages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return discoveryState.pages.filter((page) => {
      if (branchFilter !== 'all' && page.branchStatus !== branchFilter) return false;
      if (!q) return true;
      return (
        page.routePattern.toLowerCase().includes(q) ||
        page.title.toLowerCase().includes(q) ||
        page.moduleName.toLowerCase().includes(q) ||
        page.locators.some(
          (l) => l.label.toLowerCase().includes(q) || l.selector.toLowerCase().includes(q),
        )
      );
    });
  }, [discoveryState.pages, searchQuery, branchFilter]);

  const activePage =
    filteredPages.find((p) => p.id === selectedPageId) ?? filteredPages[0] ?? null;

  const relatedFlowsForActivePage = useMemo(() => {
    if (!activePage) return [];
    return discoveryState.flows.filter(
      (f) =>
        f.startRoute === activePage.routePattern ||
        f.steps.some(
          (s) =>
            s.fromRoute === activePage.routePattern || s.toRoute === activePage.routePattern,
        ),
    );
  }, [activePage, discoveryState.flows]);

  const hasInventory =
    discoveryState.pages.length > 0 ||
    discoveryState.flows.length > 0 ||
    discoveryState.questions.length > 0;

  const persistScope = (nextExcludes: string[]) => {
    onUpdateAppDiscovery({
      ...discoveryState,
      scope: {
        maxPages,
        maxDepth,
        skipDiscoveredByDefault,
        deltaOnly,
        excludePatterns: nextExcludes,
      },
    });
  };

  const handleAddExcludePattern = () => {
    const clean = newExcludeInput.trim();
    if (!clean) return;
    if (!excludePatterns.includes(clean)) {
      const next = [...excludePatterns, clean];
      setExcludePatterns(next);
      persistScope(next);
    }
    setNewExcludeInput('');
  };

  const handleRemoveExcludePattern = (pattern: string) => {
    const next = excludePatterns.filter((p) => p !== pattern);
    setExcludePatterns(next);
    persistScope(next);
  };

  const handleRunAutonomousDiscovery = async () => {
    if (!hasConfiguredEnvironments || !activeEnv) {
      setSetupOpen(true);
      setCrawlError(
        'Configure at least one project environment URL (Dev, QA, or Live) in Project Settings before running discovery.',
      );
      return;
    }
    setCrawlError(null);
    setStatusBanner(null);
    setIsCrawling(true);

    try {
      const credentialsSummary = selectedDataset
        ? `${selectedDataset.title} (${selectedDataset.format}): ${selectedDataset.formattedOutput.slice(0, 600)}`
        : undefined;

      const response = await runAutonomousAppDiscovery({
        projectName: project.name,
        environmentName: activeEnv.name,
        baseUrl: targetUrl.trim(),
        safeMode: isSafeMode,
        roleHint: roleHint.trim() || undefined,
        credentialsSummary,
        focusNotes: focusNotes.trim() || undefined,
        maxPages,
        maxDepth,
        skipDiscoveredByDefault,
        deltaOnly,
        excludePatterns,
        previouslyDiscoveredPages: discoveryState.pages.map((p) => ({
          routePattern: p.routePattern,
          contentHash: p.contentHash,
          skipByDefault: p.skipByDefault,
        })),
        rememberedRules: discoveryState.rememberedRules,
        knowledgeBaseContext: formatKnowledgeBaseContext(project),
      });

      const mergedPages = mergeDiscoveredPages(discoveryState.pages, response.pages);
      const mergedFlows = mergeDiscoveredFlows(discoveryState.flows, response.flows);
      const mergedQuestions = mergeDiscoveryQuestions(
        discoveryState.questions,
        response.questions,
      );

      onUpdateAppDiscovery({
        ...discoveryState,
        scope: {
          maxPages,
          maxDepth,
          skipDiscoveredByDefault,
          deltaOnly,
          excludePatterns,
        },
        pages: mergedPages,
        flows: mergedFlows,
        questions: mergedQuestions,
        lastCrawledAt: new Date().toISOString(),
        lastEnvironmentName: activeEnv.name,
        lastCrawlSummary: response.crawlSummary,
      });

      if (mergedPages.length > 0 && !selectedPageId) {
        setSelectedPageId(mergedPages[0].id);
      }
      setSelectedFlowIds(mergedFlows.filter((f) => !f.promotedRequirementId).map((f) => f.id));

      const newPending = mergedQuestions.filter((q) => q.status === 'pending').length;
      setStatusBanner({
        text: `${response.crawlSummary}${
          newPending > 0
            ? ` · ${newPending} branch${newPending === 1 ? '' : 'es'} parked in Agent Questions.`
            : ''
        }`,
      });
      setSetupOpen(false);
    } catch (err) {
      setCrawlError(
        err instanceof Error ? err.message : 'Autonomous discovery run failed.',
      );
    } finally {
      setIsCrawling(false);
    }
  };

  const handleAnswerAndResume = async (question: DiscoveryAgentQuestion) => {
    const answerText = (answerDrafts[question.id] ?? '').trim();
    if (!answerText || !activeEnv) return;

    const shouldRemember = rememberDrafts[question.id] ?? true;
    setResumingQuestionId(question.id);
    setCrawlError(null);

    try {
      const now = new Date().toISOString();
      const newRule: RememberedDiscoveryRule | null = shouldRemember
        ? {
            id: `rule-${Date.now()}`,
            category: question.category,
            label: question.branchLabel || question.routePattern,
            value: answerText,
            routePattern: question.routePattern,
            savedAt: now,
          }
        : null;

      const updatedRules = newRule
        ? [
            ...discoveryState.rememberedRules.filter(
              (r) =>
                !(
                  r.routePattern === newRule.routePattern &&
                  r.label.toLowerCase() === newRule.label.toLowerCase()
                ),
            ),
            newRule,
          ]
        : discoveryState.rememberedRules;

      const resumeRes = await resumeDiscoveryBranch({
        projectName: project.name,
        environmentName: activeEnv.name,
        baseUrl: targetUrl.trim(),
        safeMode: isSafeMode,
        question,
        answer: answerText,
        existingRoutes: discoveryState.pages.map((p) => p.routePattern),
        rememberedRules: updatedRules,
      });

      const mergedPages = mergeDiscoveredPages(discoveryState.pages, resumeRes.pages);
      const mergedFlows = mergeDiscoveredFlows(discoveryState.flows, resumeRes.flows);
      const updatedQuestions = discoveryState.questions.map((q) =>
        q.id === question.id
          ? {
              ...q,
              status: 'answered' as const,
              answer: answerText,
              rememberedToProject: shouldRemember,
              answeredAt: now,
            }
          : q,
      );

      onUpdateAppDiscovery({
        ...discoveryState,
        pages: mergedPages,
        flows: mergedFlows,
        questions: updatedQuestions,
        rememberedRules: updatedRules,
        lastCrawlSummary: resumeRes.resumeSummary,
      });

      if (newRule) {
        onSaveRememberedRuleToTestData(newRule);
      }

      if (resumeRes.flows.length > 0) {
        setSelectedFlowIds((prev) => [
          ...new Set([...prev, ...resumeRes.flows.map((f) => f.id)]),
        ]);
      }

      setStatusBanner({
        text: `${resumeRes.resumeSummary}${shouldRemember ? ' · Saved to Test Data for future runs.' : ''}`,
      });
    } catch (err) {
      setCrawlError(
        err instanceof Error ? err.message : 'Unable to resume parked discovery branch.',
      );
    } finally {
      setResumingQuestionId(null);
    }
  };

  const handleDismissQuestion = (questionId: string) => {
    const targetQ = discoveryState.questions.find((q) => q.id === questionId);
    onUpdateAppDiscovery({
      ...discoveryState,
      pages: targetQ
        ? discoveryState.pages.map((p) =>
            p.routePattern === targetQ.routePattern && p.branchStatus === 'Needs Input'
              ? { ...p, branchStatus: 'Skipped' as const }
              : p,
          )
        : discoveryState.pages,
      questions: discoveryState.questions.map((q) =>
        q.id === questionId
          ? { ...q, status: 'dismissed' as const, answeredAt: new Date().toISOString() }
          : q,
      ),
    });
  };

  const handleToggleSkipPage = (pageId: string) => {
    onUpdateAppDiscovery({
      ...discoveryState,
      pages: discoveryState.pages.map((p) =>
        p.id === pageId ? { ...p, skipByDefault: !p.skipByDefault } : p,
      ),
    });
  };

  const handleRemoveRule = (ruleId: string) => {
    onUpdateAppDiscovery({
      ...discoveryState,
      rememberedRules: discoveryState.rememberedRules.filter((r) => r.id !== ruleId),
    });
  };

  const handlePromoteFlows = (
    flowsToPromote: DiscoveredAppFlow[],
    alsoGenerateTestCases: boolean,
  ) => {
    if (flowsToPromote.length === 0) return;
    const reqIdByFlowId = new Map<string, string>();
    const createdReqs: ProjectRequirement[] = flowsToPromote.map((flow, idx) => {
      const reqId = `REQ-${String(nextReqSequenceStart + idx).padStart(3, '0')}`;
      reqIdByFlowId.set(flow.id, reqId);
      return convertFlowToRequirement({
        flow,
        reqId,
        environmentName: activeEnv?.name ?? discoveryState.lastEnvironmentName ?? 'QA',
        baseUrl: targetUrl,
      });
    });

    onUpdateAppDiscovery({
      ...discoveryState,
      flows: discoveryState.flows.map((f) =>
        reqIdByFlowId.has(f.id) ? { ...f, promotedRequirementId: reqIdByFlowId.get(f.id) } : f,
      ),
    });
    onPromoteRequirements(createdReqs, {
      alsoGenerateTestCases,
      sourceLabel: 'AI App Discovery',
    });
    setSelectedFlowIds((prev) => prev.filter((id) => !reqIdByFlowId.has(id)));
    if (!alsoGenerateTestCases) {
      setStatusBanner({
        text: `Promoted ${createdReqs.length} flow${createdReqs.length === 1 ? '' : 's'} (${createdReqs.map((r) => r.id).join(', ')}) to AI App Discovery / Requirements as Source: Discovered (Draft · Observed).`,
        promotedToReqs: true,
      });
    }
  };

  // Locator Verification Gate (Discovered -> Verified -> Locked) & inline selector edit
  const verifiedLocatorsCount = useMemo(
    () =>
      discoveryState.pages.reduce(
        (sum, p) =>
          sum +
          p.locators.filter((l) => getLocatorVerificationStatus(l.verificationStatus) === 'Verified')
            .length,
        0,
      ),
    [discoveryState.pages],
  );
  const lockedLocatorsCount = useMemo(
    () =>
      discoveryState.pages.reduce(
        (sum, p) =>
          sum +
          p.locators.filter((l) => getLocatorVerificationStatus(l.verificationStatus) === 'Locked')
            .length,
        0,
      ),
    [discoveryState.pages],
  );
  const approvedLocatorsCount = verifiedLocatorsCount + lockedLocatorsCount;

  const flatLocatorRows = useMemo(() => {
    const q = locatorSearch.trim().toLowerCase();
    const rows: Array<{
      page: DiscoveredAppPage;
      locator: DiscoveredAppPage['locators'][number];
      status: LocatorVerificationStatus;
    }> = [];
    for (const page of discoveryState.pages) {
      for (const locator of page.locators) {
        const status = getLocatorVerificationStatus(locator.verificationStatus);
        if (locatorStatusFilter !== 'all' && status !== locatorStatusFilter) continue;
        if (locatorTierFilter !== 'all' && locator.tier !== locatorTierFilter) continue;
        if (q) {
          const hay = `${page.routePattern} ${page.moduleName} ${locator.label} ${locator.selector} ${locator.elementType} ${locator.region}`.toLowerCase();
          if (!hay.includes(q)) continue;
        }
        rows.push({ page, locator, status });
      }
    }
    return rows;
  }, [discoveryState.pages, locatorSearch, locatorStatusFilter, locatorTierFilter]);

  // --- Route Edit & Delete ---
  const startEditRoute = (page: DiscoveredAppPage) => {
    setConfirmDeleteKey(null);
    setSelectedPageId(page.id);
    setEditingRouteId(page.id);
    setRouteDraft({
      routePattern: page.routePattern,
      title: page.title,
      moduleName: page.moduleName,
      branchStatus: page.branchStatus,
      observedStates: page.observedStates.join(', '),
    });
  };

  const handleSaveRoute = (pageId: string) => {
    const nextRoute = routeDraft.routePattern.trim();
    const nextTitle = routeDraft.title.trim();
    if (!nextRoute) {
      setEditingRouteId(null);
      return;
    }
    const nextModule = routeDraft.moduleName.trim() || 'Main';
    const nextStates = routeDraft.observedStates
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    onUpdateAppDiscovery({
      ...discoveryState,
      pages: discoveryState.pages.map((p) =>
        p.id === pageId
          ? {
              ...p,
              routePattern: nextRoute,
              title: nextTitle || nextRoute,
              moduleName: nextModule,
              branchStatus: routeDraft.branchStatus,
              observedStates: nextStates,
            }
          : p,
      ),
    });
    setEditingRouteId(null);
    setStatusBanner({ text: `Updated route ${nextRoute}.` });
  };

  const handleDeleteRoute = (pageId: string) => {
    const target = discoveryState.pages.find((p) => p.id === pageId);
    const remaining = discoveryState.pages.filter((p) => p.id !== pageId);
    onUpdateAppDiscovery({
      ...discoveryState,
      pages: remaining,
    });
    if (selectedPageId === pageId) {
      setSelectedPageId(remaining[0]?.id ?? null);
    }
    if (editingRouteId === pageId) setEditingRouteId(null);
    setConfirmDeleteKey(null);
    if (target) {
      setStatusBanner({ text: `Deleted route ${target.routePattern} from App Map.` });
    }
  };

  // --- Locator Edit & Delete ---
  const startEditLocator = (pageId: string, locator: DiscoveredLocator) => {
    setConfirmDeleteKey(null);
    setEditingLocatorKey(`${pageId}::${locator.id}`);
    setLocatorDraft({
      label: locator.label,
      elementType: locator.elementType,
      region: locator.region,
      tier: locator.tier,
      selector: locator.selector,
    });
  };

  const handleSaveLocator = (pageId: string, locatorId: string) => {
    const trimmedSelector = locatorDraft.selector.trim();
    const trimmedLabel = locatorDraft.label.trim();
    if (!trimmedSelector) {
      setEditingLocatorKey(null);
      return;
    }
    onUpdateAppDiscovery({
      ...discoveryState,
      pages: discoveryState.pages.map((p) =>
        p.id === pageId
          ? {
              ...p,
              locators: p.locators.map((l) =>
                l.id === locatorId
                  ? {
                      ...l,
                      label: trimmedLabel || l.label,
                      elementType: locatorDraft.elementType.trim() || l.elementType,
                      region: locatorDraft.region,
                      tier: locatorDraft.tier,
                      previousSelector:
                        l.selector !== trimmedSelector ? l.selector : l.previousSelector,
                      selector: trimmedSelector,
                      verificationStatus:
                        getLocatorVerificationStatus(l.verificationStatus) === 'Discovered'
                          ? 'Verified'
                          : l.verificationStatus,
                    }
                  : l,
              ),
            }
          : p,
      ),
    });
    setEditingLocatorKey(null);
  };

  const handleDeleteLocator = (pageId: string, locatorId: string) => {
    const page = discoveryState.pages.find((p) => p.id === pageId);
    const loc = page?.locators.find((l) => l.id === locatorId);
    onUpdateAppDiscovery({
      ...discoveryState,
      pages: discoveryState.pages.map((p) =>
        p.id === pageId
          ? { ...p, locators: p.locators.filter((l) => l.id !== locatorId) }
          : p,
      ),
    });
    if (editingLocatorKey === `${pageId}::${locatorId}`) setEditingLocatorKey(null);
    setConfirmDeleteKey(null);
    if (loc) {
      setStatusBanner({ text: `Deleted locator "${loc.label}" from ${page?.routePattern ?? 'route'}.` });
    }
  };

  // --- Detected Function Edit & Delete ---
  const startEditFunction = (pageId: string, idx: number, fn: DiscoveredFunctionGroup) => {
    setConfirmDeleteKey(null);
    setEditingFunctionKey(`${pageId}::${idx}`);
    setFunctionDraft({
      name: fn.name,
      region: fn.region,
      summary: fn.summary,
      controls: fn.controls.join(', '),
    });
  };

  const handleSaveFunction = (pageId: string, idx: number) => {
    const trimmedName = functionDraft.name.trim();
    if (!trimmedName) {
      setEditingFunctionKey(null);
      return;
    }
    const nextControls = functionDraft.controls
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    onUpdateAppDiscovery({
      ...discoveryState,
      pages: discoveryState.pages.map((p) =>
        p.id === pageId
          ? {
              ...p,
              functions: p.functions.map((f, i) =>
                i === idx
                  ? {
                      ...f,
                      name: trimmedName,
                      region: functionDraft.region,
                      summary: functionDraft.summary.trim(),
                      controls: nextControls,
                    }
                  : f,
              ),
            }
          : p,
      ),
    });
    setEditingFunctionKey(null);
  };

  const handleDeleteFunction = (pageId: string, idx: number) => {
    onUpdateAppDiscovery({
      ...discoveryState,
      pages: discoveryState.pages.map((p) =>
        p.id === pageId
          ? { ...p, functions: p.functions.filter((_, i) => i !== idx) }
          : p,
      ),
    });
    if (editingFunctionKey === `${pageId}::${idx}`) setEditingFunctionKey(null);
    setConfirmDeleteKey(null);
  };

  // --- Remembered Rule Edit ---
  const startEditRule = (rule: RememberedDiscoveryRule) => {
    setConfirmDeleteKey(null);
    setEditingRuleId(rule.id);
    setRuleDraft({
      label: rule.label,
      routePattern: rule.routePattern ?? '',
      value: rule.value,
    });
  };

  const handleSaveRule = (ruleId: string) => {
    const trimmedLabel = ruleDraft.label.trim();
    const trimmedValue = ruleDraft.value.trim();
    if (!trimmedLabel || !trimmedValue) {
      setEditingRuleId(null);
      return;
    }
    onUpdateAppDiscovery({
      ...discoveryState,
      rememberedRules: discoveryState.rememberedRules.map((r) =>
        r.id === ruleId
          ? {
              ...r,
              label: trimmedLabel,
              routePattern: ruleDraft.routePattern.trim() || undefined,
              value: trimmedValue,
            }
          : r,
      ),
    });
    setEditingRuleId(null);
  };

  // --- Flow Edit & Delete ---
  const startEditFlow = (flow: DiscoveredAppFlow) => {
    setConfirmDeleteKey(null);
    setEditingFlowId(flow.id);
    setFlowDraft({
      title: flow.title,
      moduleName: flow.moduleName,
      startRoute: flow.startRoute,
      priority: flow.priority,
      description: flow.description,
      observedStates: flow.observedStates.join(', '),
    });
  };

  const handleSaveFlow = (flowId: string) => {
    const trimmedTitle = flowDraft.title.trim();
    if (!trimmedTitle) {
      setEditingFlowId(null);
      return;
    }
    const nextStates = flowDraft.observedStates
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    onUpdateAppDiscovery({
      ...discoveryState,
      flows: discoveryState.flows.map((f) =>
        f.id === flowId
          ? {
              ...f,
              title: trimmedTitle,
              moduleName: flowDraft.moduleName.trim() || f.moduleName,
              startRoute: flowDraft.startRoute.trim() || f.startRoute,
              priority: flowDraft.priority,
              description: flowDraft.description.trim(),
              observedStates: nextStates,
            }
          : f,
      ),
    });
    setEditingFlowId(null);
    setStatusBanner({ text: `Updated flow "${trimmedTitle}".` });
  };

  const handleDeleteFlow = (flowId: string) => {
    const target = discoveryState.flows.find((f) => f.id === flowId);
    onUpdateAppDiscovery({
      ...discoveryState,
      flows: discoveryState.flows.filter((f) => f.id !== flowId),
    });
    setSelectedFlowIds((prev) => prev.filter((id) => id !== flowId));
    if (editingFlowId === flowId) setEditingFlowId(null);
    setConfirmDeleteKey(null);
    if (target) {
      setStatusBanner({ text: `Deleted flow "${target.title}".` });
    }
  };

  const handleBulkDeleteFlows = () => {
    if (selectedFlowIds.length === 0) return;
    const count = selectedFlowIds.length;
    const toRemove = new Set(selectedFlowIds);
    onUpdateAppDiscovery({
      ...discoveryState,
      flows: discoveryState.flows.filter((f) => !toRemove.has(f.id)),
    });
    setSelectedFlowIds([]);
    if (editingFlowId && toRemove.has(editingFlowId)) setEditingFlowId(null);
    setConfirmDeleteKey(null);
    setStatusBanner({ text: `Deleted ${count} discovered flow${count === 1 ? '' : 's'}.` });
  };

  // --- Agent Question Edit & Delete ---
  const startEditQuestion = (q: DiscoveryAgentQuestion) => {
    setConfirmDeleteKey(null);
    setEditingQuestionId(q.id);
    setQuestionDraft({
      category: q.category,
      routePattern: q.routePattern,
      branchLabel: q.branchLabel,
      question: q.question,
      rationale: q.rationale,
      answer: q.answer ?? '',
    });
  };

  const handleSaveQuestion = (questionId: string) => {
    const trimmedQ = questionDraft.question.trim();
    if (!trimmedQ) {
      setEditingQuestionId(null);
      return;
    }
    onUpdateAppDiscovery({
      ...discoveryState,
      questions: discoveryState.questions.map((q) =>
        q.id === questionId
          ? {
              ...q,
              category: questionDraft.category,
              routePattern: questionDraft.routePattern.trim() || q.routePattern,
              branchLabel: questionDraft.branchLabel.trim() || q.branchLabel,
              question: trimmedQ,
              rationale: questionDraft.rationale.trim(),
              answer: questionDraft.answer.trim() ? questionDraft.answer.trim() : q.answer,
            }
          : q,
      ),
    });
    setEditingQuestionId(null);
    setStatusBanner({ text: 'Updated agent question.' });
  };

  const handleDeleteQuestion = (questionId: string) => {
    onUpdateAppDiscovery({
      ...discoveryState,
      questions: discoveryState.questions.filter((q) => q.id !== questionId),
    });
    setAnswerDrafts((prev) => {
      const next = { ...prev };
      delete next[questionId];
      return next;
    });
    if (editingQuestionId === questionId) setEditingQuestionId(null);
    setConfirmDeleteKey(null);
    setStatusBanner({ text: 'Deleted agent question from queue.' });
  };

  const handleSetLocatorStatus = (
    pageId: string,
    locatorId: string,
    nextStatus: LocatorVerificationStatus,
  ) => {
    onUpdateAppDiscovery({
      ...discoveryState,
      pages: discoveryState.pages.map((p) =>
        p.id === pageId
          ? {
              ...p,
              locators: p.locators.map((l) =>
                l.id === locatorId ? { ...l, verificationStatus: nextStatus } : l,
              ),
            }
          : p,
      ),
    });
  };

  const handleBulkVerifyHighStability = (onlyPageId?: string) => {
    let updatedCount = 0;
    const nextPages = discoveryState.pages.map((p) => {
      if (onlyPageId && p.id !== onlyPageId) return p;
      return {
        ...p,
        locators: p.locators.map((l) => {
          const current = getLocatorVerificationStatus(l.verificationStatus);
          const isHighStability =
            l.tier === 'data-testid' || l.tier === 'role' || l.tier === 'label';
          if (current === 'Discovered' && isHighStability) {
            updatedCount += 1;
            return { ...l, verificationStatus: 'Verified' as const };
          }
          return l;
        }),
      };
    });
    onUpdateAppDiscovery({ ...discoveryState, pages: nextPages });
    setStatusBanner({
      text:
        updatedCount > 0
          ? `Verified ${updatedCount} high-stability locator${updatedCount === 1 ? '' : 's'} (data-testid, getByRole, getByLabel) for Automation Studio Page Object scaffolding.`
          : 'All high-stability locators are already Verified or Locked.',
    });
  };

  const handleLockAllVerified = () => {
    let lockedCount = 0;
    const nextPages = discoveryState.pages.map((p) => ({
      ...p,
      locators: p.locators.map((l) => {
        if (getLocatorVerificationStatus(l.verificationStatus) === 'Verified') {
          lockedCount += 1;
          return { ...l, verificationStatus: 'Locked' as const };
        }
        return l;
      }),
    }));
    onUpdateAppDiscovery({ ...discoveryState, pages: nextPages });
    setStatusBanner({
      text:
        lockedCount > 0
          ? `Locked ${lockedCount} verified locator${lockedCount === 1 ? '' : 's'} so future crawls preserve your approved selectors.`
          : 'Verify locators first before locking them.',
    });
  };

  const handleCopySelector = (selector: string) => {
    navigator.clipboard?.writeText(selector).catch(() => {});
    setCopiedSelector(selector);
    window.setTimeout(() => setCopiedSelector(null), 1500);
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      {/* Header */}
      <div className="border-b border-slate-200 bg-white px-6 py-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <div className="font-mono text-xs text-slate-500">
              {project.key} · {project.releaseVersion} · Explore System
            </div>
            <h1 className="mt-1 font-display text-xl font-bold tracking-tight text-slate-900">
              {activeTab === 'locators' ? 'Locators' : 'Explore System'}
            </h1>
            <p className="mt-1 text-sm leading-relaxed text-slate-600">
              {activeTab === 'locators'
                ? 'Verify and lock Playwright locators (Discovered → Verified → Locked) captured from Guided Walkthrough or Autonomous Crawl before scaffolding Page Objects.'
                : 'Capture routes, verified Playwright locators, forms, and user flows by navigating your target system—or run an autonomous crawl.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onJumpToRequirements}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <FileText className="h-3.5 w-3.5 text-slate-500" />
              <span>Requirements</span>
            </button>
            <button
              type="button"
              onClick={onJumpToCases}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Layers className="h-3.5 w-3.5 text-slate-500" />
              <span>Test Cases</span>
            </button>
            {onOpenAutomationStudio && hasInventory && (
              <button
                type="button"
                onClick={onOpenAutomationStudio}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Code2 className="h-3.5 w-3.5 text-blue-700" />
                <span>Scaffold POM</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setSetupOpen((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Compass className="h-3.5 w-3.5 text-slate-600" />
              <span>Autonomous Crawl</span>
              {setupOpen ? (
                <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setSetupOpen(false);
                setActiveTab('live');
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
            >
              <Radio className="h-3.5 w-3.5" />
              <span>Guided Walkthrough</span>
            </button>
          </div>
        </div>

        {/* Hairline Summary Counters */}
        <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-slate-100 pt-3.5 text-xs tabular-nums">
          <div className="flex items-baseline gap-1.5">
            <span className="text-slate-500">Mapped Routes</span>
            <span className="font-mono font-semibold text-slate-900">
              {discoveryState.pages.length}
            </span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-slate-500">Locators</span>
            <span className="font-mono font-semibold text-slate-900">{totalLocators}</span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-blue-700">Verified</span>
            <span className="font-mono font-semibold text-blue-700">{verifiedLocatorsCount}</span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-emerald-700">Locked</span>
            <span className="font-mono font-semibold text-emerald-700">{lockedLocatorsCount}</span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-slate-500">Discovered Flows</span>
            <span className="font-mono font-semibold text-slate-900">
              {discoveryState.flows.length}
            </span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className={pendingQuestions.length > 0 ? 'text-amber-700' : 'text-slate-500'}>
              Agent Questions
            </span>
            <span
              className={`font-mono font-semibold ${
                pendingQuestions.length > 0 ? 'text-amber-700' : 'text-slate-900'
              }`}
            >
              {pendingQuestions.length}
            </span>
          </div>
          {discoveryState.lastEnvironmentName && (
            <div className="flex items-baseline gap-1.5">
              <span className="text-slate-500">Last Target</span>
              <span className="font-mono font-medium text-slate-700">
                {discoveryState.lastEnvironmentName}
              </span>
            </div>
          )}
        </div>

        {/* Workspace Tabs */}
        <div className="mt-4 -mb-5 flex items-center gap-6 border-t border-slate-100 pt-3 text-xs overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab('agent')}
            className={`inline-flex items-center gap-1.5 border-b-2 pb-2.5 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'agent'
                ? 'border-blue-700 font-semibold text-blue-700'
                : 'border-transparent font-medium text-slate-600 hover:text-slate-900'
            }`}
          >
            <Bot className="h-3.5 w-3.5" />
            <span>AI QA Agent</span>
            {(discoveryState.agentFindings?.filter((f) => f.status === 'open').length ?? 0) > 0 && (
              <span className="font-mono text-[10px] font-semibold text-red-700 tabular-nums">
                ({discoveryState.agentFindings?.filter((f) => f.status === 'open').length} bugs)
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('live')}
            className={`inline-flex items-center gap-1.5 border-b-2 pb-2.5 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'live'
                ? 'border-blue-700 font-semibold text-blue-700'
                : 'border-transparent font-medium text-slate-600 hover:text-slate-900'
            }`}
          >
            <Radio className="h-3.5 w-3.5" />
            <span>Guided Walkthrough</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('repo')}
            className={`inline-flex items-center gap-1.5 border-b-2 pb-2.5 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'repo'
                ? 'border-blue-700 font-semibold text-blue-700'
                : 'border-transparent font-medium text-slate-600 hover:text-slate-900'
            }`}
          >
            <FolderGit2 className="h-3.5 w-3.5" />
            <span>Connect Git Repo</span>
            {discoveryState.repoIntelligence && (
              <span className="font-mono text-[11px] font-medium text-emerald-700">· Linked</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('map')}
            className={`inline-flex items-center gap-1.5 border-b-2 pb-2.5 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'map'
                ? 'border-blue-700 font-semibold text-blue-700'
                : 'border-transparent font-medium text-slate-600 hover:text-slate-900'
            }`}
          >
            <MapIcon className="h-3.5 w-3.5" />
            <span>App Map &amp; Routes ({discoveryState.pages.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('locators')}
            className={`inline-flex items-center gap-1.5 border-b-2 pb-2.5 transition-colors whitespace-nowrap shrink-0 tabular-nums ${
              activeTab === 'locators'
                ? 'border-blue-700 font-semibold text-blue-700'
                : 'border-transparent font-medium text-slate-600 hover:text-slate-900'
            }`}
          >
            <Crosshair className="h-3.5 w-3.5" />
            <span>
              Locators ({approvedLocatorsCount}/{totalLocators} approved)
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('flows')}
            className={`inline-flex items-center gap-1.5 border-b-2 pb-2.5 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'flows'
                ? 'border-blue-700 font-semibold text-blue-700'
                : 'border-transparent font-medium text-slate-600 hover:text-slate-900'
            }`}
          >
            <Route className="h-3.5 w-3.5" />
            <span>Discovered Flows ({discoveryState.flows.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('questions')}
            className={`inline-flex items-center gap-1.5 border-b-2 pb-2.5 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'questions'
                ? 'border-blue-700 font-semibold text-blue-700'
                : 'border-transparent font-medium text-slate-600 hover:text-slate-900'
            }`}
          >
            <HelpCircle
              className={`h-3.5 w-3.5 ${pendingQuestions.length > 0 ? 'text-amber-600' : ''}`}
            />
            <span>
              Agent Questions
              {pendingQuestions.length > 0 ? (
                <span className="ml-1 font-mono font-bold text-amber-700 tabular-nums">
                  ({pendingQuestions.length} pending)
                </span>
              ) : (
                ` (${discoveryState.questions.length})`
              )}
            </span>
          </button>
        </div>
      </div>

      {/* Collapsible Autonomous Discovery Run Setup & Scope Controls */}
      {setupOpen && (
        <div className="border-b border-slate-200 bg-slate-50/90 px-6 py-4 space-y-3.5">
          {!hasConfiguredEnvironments ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3.5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                    <AlertCircle className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                    <span>No project environments configured for {project.name}</span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-amber-800/90">
                    Environment URLs (Dev, QA, or Live) are managed at the project level so
                    Autonomous Discovery always crawls the right target with Safe mode on Live.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenProjectEnvironments}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
                >
                  <Settings2 className="h-3.5 w-3.5" />
                  <span>Configure Project Environments</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                <div className="sm:col-span-3">
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Target Environment
                  </label>
                  <select
                    value={activeEnv?.id ?? ''}
                    onChange={(e) => setSelectedEnvId(e.target.value)}
                    disabled={isCrawling}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  >
                    {environments.map((env) => (
                      <option key={env.id} value={env.id}>
                        {env.name}
                        {env.safeMode ? ' (Safe)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-[11px] font-semibold text-slate-600">
                      Start URL (Project Level)
                    </label>
                    <button
                      type="button"
                      onClick={onOpenProjectEnvironments}
                      className="text-[11px] font-medium text-blue-700 hover:underline whitespace-nowrap"
                    >
                      Edit Project URLs
                    </button>
                  </div>
                  <input
                    type="url"
                    value={targetUrl}
                    readOnly
                    className="mt-1 w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-700"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Max Pages
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={maxPages}
                    onChange={(e) =>
                      setMaxPages(Math.max(1, Math.min(10, Number(e.target.value) || 1)))
                    }
                    disabled={isCrawling}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Max Depth
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={3}
                    value={maxDepth}
                    onChange={(e) =>
                      setMaxDepth(Math.max(1, Math.min(3, Number(e.target.value) || 1)))
                    }
                    disabled={isCrawling}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums"
                  />
                </div>
              </div>

              {isSafeMode && (
                <div className="flex items-start gap-2 rounded-md border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-800">
                  <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
                  <span>
                    <strong>Safe mode active ({activeEnv?.name}):</strong> Read-only discovery.
                    Destructive actions (Delete, Cancel Subscription, Pay Now) are blocked and
                    routed to Agent Questions.
                  </span>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                <div className="sm:col-span-4">
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Credentials from Test Data{' '}
                    <span className="font-normal text-slate-400">(optional)</span>
                  </label>
                  <select
                    value={selectedTestDataId}
                    onChange={(e) => setSelectedTestDataId(e.target.value)}
                    disabled={isCrawling}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                  >
                    <option value="">None attached (queue auth question if gated)</option>
                    {testDataSets.map((ds) => (
                      <option key={ds.id} value={ds.id}>
                        {ds.title} ({ds.recordCount} records)
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-4">
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Role / Account Hint{' '}
                    <span className="font-normal text-slate-400">(optional)</span>
                  </label>
                  <input
                    type="text"
                    value={roleHint}
                    onChange={(e) => setRoleHint(e.target.value)}
                    placeholder="e.g. Standard Buyer, Admin, Organizer"
                    disabled={isCrawling}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  />
                </div>

                <div className="sm:col-span-4">
                  <label className="block text-[11px] font-semibold text-slate-600">
                    Focus Area <span className="font-normal text-slate-400">(optional)</span>
                  </label>
                  <input
                    type="text"
                    value={focusNotes}
                    onChange={(e) => setFocusNotes(e.target.value)}
                    placeholder="e.g. Login, Dashboard, Surveys & Settings"
                    disabled={isCrawling}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 pt-3">
                <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={skipDiscoveredByDefault}
                      onChange={(e) => setSkipDiscoveredByDefault(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                    />
                    <span>Skip already-discovered pages</span>
                  </label>

                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={deltaOnly}
                      onChange={(e) => setDeltaOnly(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                    />
                    <span>Delta discovery (new/changed only)</span>
                  </label>

                  <button
                    type="button"
                    onClick={() => setShowExcludeRules((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
                  >
                    <Filter className="h-3 w-3" />
                    <span>Excluded paths ({excludePatterns.length})</span>
                  </button>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setSetupOpen(false)}
                    disabled={isCrawling}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Hide Setup
                  </button>
                  <button
                    type="button"
                    onClick={handleRunAutonomousDiscovery}
                    disabled={isCrawling}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    {isCrawling ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Crawling Routes &amp; Locators...</span>
                      </>
                    ) : (
                      <>
                        {deltaOnly ? (
                          <RefreshCw className="h-3.5 w-3.5" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5" />
                        )}
                        <span>
                          {deltaOnly ? 'Run Delta Discovery' : 'Start Autonomous Discovery'}
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {showExcludeRules && (
                <div className="rounded-md border border-slate-200 bg-white p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold text-slate-700">
                      Excluded Routes &amp; Destructive Keywords
                    </span>
                    <span className="text-slate-500">
                      Skipped automatically during autonomous crawls
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {excludePatterns.map((pat) => (
                      <span
                        key={pat}
                        className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-700"
                      >
                        <span>{pat}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveExcludePattern(pat)}
                          aria-label={`Remove ${pat}`}
                          className="text-slate-400 hover:text-red-700"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={newExcludeInput}
                      onChange={(e) => setNewExcludeInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddExcludePattern();
                        }
                      }}
                      placeholder="Add path glob or keyword (e.g. /admin/*, /logout, refund)"
                      className="flex-1 rounded-md border border-slate-300 px-2.5 py-1 font-mono text-xs text-slate-800"
                    />
                    <button
                      type="button"
                      onClick={handleAddExcludePattern}
                      disabled={!newExcludeInput.trim()}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <Plus className="h-3 w-3" />
                      <span>Add</span>
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Alerts */}
      {(crawlError || statusBanner) && (
        <div className="border-b border-slate-200 bg-white px-6 py-3 space-y-2">
          {crawlError && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-700"
            >
              <div className="flex items-start gap-2 min-w-0 flex-1">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{crawlError}</span>
              </div>
              {hasConfiguredEnvironments && !isCrawling && (
                <button
                  type="button"
                  onClick={handleRunAutonomousDiscovery}
                  className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-white px-2.5 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Retry</span>
                </button>
              )}
            </div>
          )}

          {statusBanner && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-200 bg-emerald-50/70 px-3.5 py-2 text-xs text-emerald-800">
              <div className="flex items-start gap-2 min-w-0 flex-1">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
                <span>{statusBanner.text}</span>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                {statusBanner.promotedToReqs && (
                  <button
                    type="button"
                    onClick={onJumpToRequirements}
                    className="inline-flex items-center gap-1 font-semibold text-emerald-900 hover:underline whitespace-nowrap"
                  >
                    <span>Open Requirements</span>
                    <ArrowRight className="h-3 w-3" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setStatusBanner(null)}
                  aria-label="Dismiss notice"
                  className="text-emerald-700 hover:text-emerald-900"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Main Content */}
      {activeTab === 'agent' ? (
        <div className="min-h-0 flex-1 overflow-y-auto bg-slate-50/70 px-6 py-5">
          <AgenticBrowserPanel
            project={project}
            discoveryState={discoveryState}
            environments={environments}
            activeEnv={activeEnv}
            onSelectEnvId={setSelectedEnvId}
            onOpenProjectEnvironments={onOpenProjectEnvironments}
            onUpdateAppDiscovery={onUpdateAppDiscovery}
            onPromoteRequirements={onPromoteRequirements}
            onLogBug={onLogBug}
            onSwitchTab={setActiveTab}
            onJumpToBugs={onJumpToBugs}
            onJumpToRequirements={onJumpToRequirements}
          />
        </div>
      ) : activeTab === 'live' ? (
        <div className="min-h-0 flex-1 overflow-y-auto bg-slate-50/70 px-6 py-5">
          <GuidedExplorePanel
            project={project}
            discoveryState={discoveryState}
            environments={environments}
            activeEnv={activeEnv}
            onSelectEnvId={setSelectedEnvId}
            onOpenProjectEnvironments={onOpenProjectEnvironments}
            onUpdateAppDiscovery={onUpdateAppDiscovery}
            onSaveRememberedRuleToTestData={onSaveRememberedRuleToTestData}
            onSaveTestDataSet={onSaveTestDataSet}
            onPromoteRequirements={onPromoteRequirements}
            onSwitchTab={setActiveTab}
            onJumpToRequirements={onJumpToRequirements}
            onJumpToCases={onJumpToCases}
            onJumpToTestData={onJumpToTestData}
            onOpenAutomationStudio={onOpenAutomationStudio}
          />
        </div>
      ) : activeTab === 'repo' ? (
        <div className="min-h-0 flex-1 overflow-y-auto bg-slate-50/70 px-6 py-5">
          <RepoExplorePanel
            project={project}
            discoveryState={discoveryState}
            activeEnv={activeEnv}
            onUpdateAppDiscovery={onUpdateAppDiscovery}
            onSaveRememberedRuleToTestData={onSaveRememberedRuleToTestData}
            onSaveTestDataSet={onSaveTestDataSet}
            onPromoteRequirements={onPromoteRequirements}
            onSwitchTab={setActiveTab}
            onJumpToRequirements={onJumpToRequirements}
            onJumpToCases={onJumpToCases}
            onJumpToTestData={onJumpToTestData}
            onOpenAutomationStudio={onOpenAutomationStudio}
          />
        </div>
      ) : !hasInventory ? (
        <div className="flex flex-1 flex-col items-center justify-center bg-white px-6 py-16 text-center">
          <MapIcon className="h-9 w-9 text-slate-300" />
          <h2 className="mt-3 font-display text-base font-semibold text-slate-900">
            No App Map or Locator Inventory yet
          </h2>
          <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500">
            Navigate your real application with <strong>Guided Walkthrough</strong>, connect your{' '}
            <strong>Git Repository</strong> to extract routes and validation schemas directly from
            source code, or run an <strong>Autonomous Crawl</strong> for a quick public-page sweep.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => setActiveTab('live')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap"
            >
              <Radio className="h-3.5 w-3.5" />
              <span>Start Guided Walkthrough</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('repo')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <FolderGit2 className="h-3.5 w-3.5" />
              <span>Connect Git Repo</span>
            </button>
            <button
              type="button"
              onClick={() => setSetupOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Compass className="h-3.5 w-3.5" />
              <span>Run Autonomous Crawl</span>
            </button>
          </div>
        </div>
      ) : activeTab === 'map' ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* App Map Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-6 py-3">
            <div className="flex flex-wrap items-center gap-3 flex-1 min-w-0">
              <div className="relative w-full max-w-xs">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search routes, locators, data-testid..."
                  className="w-full rounded-md border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <select
                value={branchFilter}
                onChange={(e) =>
                  setBranchFilter(e.target.value as 'all' | DiscoveredAppPage['branchStatus'])
                }
                aria-label="Filter route status"
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
              >
                <option value="all">All Routes ({discoveryState.pages.length})</option>
                <option value="Discovered">Discovered</option>
                <option value="Needs Input">Needs Input</option>
                <option value="Skipped">Skipped</option>
                <option value="Excluded">Excluded</option>
              </select>

              {pendingQuestions.length > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveTab('questions')}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 hover:underline whitespace-nowrap"
                >
                  <HelpCircle className="h-3.5 w-3.5" />
                  <span>
                    {pendingQuestions.length} pending Agent Question
                    {pendingQuestions.length === 1 ? '' : 's'}
                  </span>
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setSetupOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Run / Delta Discover</span>
            </button>
          </div>

          {/* Split Pane: Routes List + Selected Route Inspector */}
          <div className="flex min-h-0 flex-1 overflow-hidden">
            <div className="w-80 shrink-0 overflow-y-auto border-r border-slate-200 bg-white">
              <div className="divide-y divide-slate-100">
                {filteredPages.map((page) => {
                  const isSelected = activePage?.id === page.id;
                  const deleteKey = `route:${page.id}`;
                  const isConfirmingDelete = confirmDeleteKey === deleteKey;
                  return (
                    <div
                      key={page.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedPageId(page.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedPageId(page.id);
                        }
                      }}
                      className={`group flex w-full cursor-pointer flex-col gap-1 px-4 py-3 text-left transition-colors ${
                        isSelected
                          ? 'bg-blue-50/60 border-l-2 border-l-blue-700'
                          : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-xs font-semibold text-slate-900">
                          {page.routePattern}
                        </span>
                        <span className={`text-[11px] shrink-0 ${getBranchTone(page.branchStatus)}`}>
                          {page.branchStatus}
                        </span>
                      </div>
                      <div className="truncate text-xs text-slate-600">{page.title}</div>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400 tabular-nums">
                        <span className="truncate">
                          {page.moduleName} · {page.locators.length} locators
                          {page.skipByDefault ? ' · Skip' : ''}
                        </span>
                        <div
                          className="flex items-center gap-1 shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {isConfirmingDelete ? (
                            <>
                              <button
                                type="button"
                                onClick={() => handleDeleteRoute(page.id)}
                                className="rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-red-700 whitespace-nowrap"
                              >
                                Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteKey(null)}
                                className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap"
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => startEditRoute(page)}
                                title={`Edit route ${page.routePattern}`}
                                aria-label={`Edit route ${page.routePattern}`}
                                className="rounded p-1 text-slate-400 hover:bg-blue-50 hover:text-blue-700 transition-colors"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteKey(deleteKey)}
                                title={`Delete route ${page.routePattern}`}
                                aria-label={`Delete route ${page.routePattern}`}
                                className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700 transition-colors"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto bg-white p-6 space-y-6">
              {activePage ? (
                <>
                  {/* Route Header (with inline Edit & Delete) */}
                  <div className="border-b border-slate-200 pb-4">
                    {editingRouteId === activePage.id ? (
                      <div className="rounded-lg border border-blue-200 bg-blue-50/30 p-4 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900">Edit Route Details</span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingRouteId(null)}
                              className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveRoute(activePage.id)}
                              className="rounded-md bg-blue-700 px-3 py-1 text-xs font-medium text-white hover:bg-blue-800"
                            >
                              Save Route
                            </button>
                          </div>
                        </div>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                          <div className="sm:col-span-4">
                            <label className="block text-[11px] font-semibold text-slate-600">
                              Route Pattern
                            </label>
                            <input
                              type="text"
                              value={routeDraft.routePattern}
                              onChange={(e) =>
                                setRouteDraft((prev) => ({ ...prev, routePattern: e.target.value }))
                              }
                              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                            />
                          </div>
                          <div className="sm:col-span-4">
                            <label className="block text-[11px] font-semibold text-slate-600">
                              Page Title
                            </label>
                            <input
                              type="text"
                              value={routeDraft.title}
                              onChange={(e) =>
                                setRouteDraft((prev) => ({ ...prev, title: e.target.value }))
                              }
                              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="block text-[11px] font-semibold text-slate-600">
                              Module
                            </label>
                            <input
                              type="text"
                              value={routeDraft.moduleName}
                              onChange={(e) =>
                                setRouteDraft((prev) => ({ ...prev, moduleName: e.target.value }))
                              }
                              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="block text-[11px] font-semibold text-slate-600">
                              Status
                            </label>
                            <select
                              value={routeDraft.branchStatus}
                              onChange={(e) =>
                                setRouteDraft((prev) => ({
                                  ...prev,
                                  branchStatus: e.target.value as DiscoveryBranchStatus,
                                }))
                              }
                              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                            >
                              {BRANCH_STATUSES.map((st) => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600">
                            Observed UI States (comma-separated)
                          </label>
                          <input
                            type="text"
                            value={routeDraft.observedStates}
                            onChange={(e) =>
                              setRouteDraft((prev) => ({ ...prev, observedStates: e.target.value }))
                            }
                            placeholder="default, loading, empty, validation-error"
                            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div>
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                            <Globe className="h-3.5 w-3.5 text-blue-700" />
                            <span className="font-mono font-semibold text-slate-900">
                              {activePage.routePattern}
                            </span>
                            <span>·</span>
                            <span>{activePage.moduleName}</span>
                            <span>·</span>
                            <span className="tabular-nums">Depth {activePage.depth}</span>
                            <span>·</span>
                            <span className={getBranchTone(activePage.branchStatus)}>
                              {activePage.branchStatus}
                            </span>
                          </div>
                          <h2 className="mt-1 font-display text-lg font-bold text-slate-900">
                            {activePage.title}
                          </h2>
                          {activePage.observedStates.length > 0 && (
                            <p className="mt-1 text-xs text-slate-500">
                              Observed UI States:{' '}
                              <span className="text-slate-700">
                                {activePage.observedStates.join(', ')}
                              </span>
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <label className="inline-flex items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 cursor-pointer whitespace-nowrap">
                            <input
                              type="checkbox"
                              checked={activePage.skipByDefault}
                              onChange={() => handleToggleSkipPage(activePage.id)}
                              className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                            />
                            <span>Skip in future runs</span>
                          </label>
                          <button
                            type="button"
                            onClick={() => startEditRoute(activePage)}
                            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                          >
                            <Pencil className="h-3.5 w-3.5 text-slate-500" />
                            <span>Edit</span>
                          </button>
                          {confirmDeleteKey === `route-header:${activePage.id}` ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleDeleteRoute(activePage.id)}
                                className="rounded-md bg-red-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-red-700 whitespace-nowrap"
                              >
                                Confirm Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteKey(null)}
                                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteKey(`route-header:${activePage.id}`)}
                              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:border-red-200 hover:bg-red-50 whitespace-nowrap"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Delete</span>
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Resilient Locator Table with Verification Gate + Edit & Delete */}
                  <section className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-xs font-semibold text-slate-700">
                          Resilient Playwright Locators ({activePage.locators.length})
                        </h3>
                        <span className="text-[11px] text-slate-400">
                          Ranked: data-testid → getByRole → getByLabel → placeholder → semantic CSS
                        </span>
                      </div>
                      {activePage.locators.length > 0 && (
                        <button
                          type="button"
                          onClick={() => handleBulkVerifyHighStability(activePage.id)}
                          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          <ShieldCheck className="h-3.5 w-3.5 text-emerald-700" />
                          <span>Verify High-Stability</span>
                        </button>
                      )}
                    </div>

                    {activePage.locators.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        No interactive locators captured for this route yet.
                      </p>
                    ) : (
                      <div className="overflow-x-auto rounded-lg border border-slate-200">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                            <tr>
                              <th className="px-3 py-2">Control</th>
                              <th className="px-3 py-2">Priority Tier</th>
                              <th className="px-3 py-2">Playwright Locator</th>
                              <th className="px-3 py-2">Gate Status</th>
                              <th className="px-3 py-2 text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {activePage.locators.map((loc) => {
                              const rowKey = `${activePage.id}::${loc.id}`;
                              const deleteKey = `locator:${rowKey}`;
                              const meta = TIER_META[loc.tier] ?? TIER_META['semantic-css'];
                              const status = getLocatorVerificationStatus(loc.verificationStatus);
                              const isEditing = editingLocatorKey === rowKey;
                              const isConfirmingDelete = confirmDeleteKey === deleteKey;
                              return (
                                <tr key={loc.id} className="hover:bg-slate-50/70">
                                  <td className="px-3 py-2 align-top font-medium text-slate-900">
                                    {isEditing ? (
                                      <div className="space-y-1.5 min-w-[140px]">
                                        <input
                                          type="text"
                                          value={locatorDraft.label}
                                          onChange={(e) =>
                                            setLocatorDraft((prev) => ({
                                              ...prev,
                                              label: e.target.value,
                                            }))
                                          }
                                          placeholder="Control label"
                                          className="w-full rounded border border-blue-500 bg-white px-2 py-1 text-xs text-slate-900 focus:outline-none"
                                        />
                                        <input
                                          type="text"
                                          value={locatorDraft.elementType}
                                          onChange={(e) =>
                                            setLocatorDraft((prev) => ({
                                              ...prev,
                                              elementType: e.target.value,
                                            }))
                                          }
                                          placeholder="Element type (button, input...)"
                                          className="w-full rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-[11px] text-slate-700 focus:border-blue-500 focus:outline-none"
                                        />
                                      </div>
                                    ) : (
                                      <>
                                        {loc.label}
                                        <span className="ml-1.5 font-mono text-[10px] text-slate-400">
                                          {loc.elementType}
                                        </span>
                                      </>
                                    )}
                                  </td>
                                  <td className={`px-3 py-2 align-top whitespace-nowrap ${meta.tone}`}>
                                    {isEditing ? (
                                      <select
                                        value={locatorDraft.tier}
                                        onChange={(e) =>
                                          setLocatorDraft((prev) => ({
                                            ...prev,
                                            tier: e.target.value as DiscoveryLocatorTier,
                                          }))
                                        }
                                        className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-900 focus:border-blue-500 focus:outline-none"
                                      >
                                        {LOCATOR_TIERS.map((tier) => (
                                          <option key={tier} value={tier}>
                                            {TIER_META[tier].label}
                                          </option>
                                        ))}
                                      </select>
                                    ) : (
                                      meta.label
                                    )}
                                  </td>
                                  <td className="px-3 py-2 align-top font-mono text-[11px] text-slate-700">
                                    {isEditing ? (
                                      <div className="space-y-1.5 min-w-[200px]">
                                        <input
                                          type="text"
                                          value={locatorDraft.selector}
                                          onChange={(e) =>
                                            setLocatorDraft((prev) => ({
                                              ...prev,
                                              selector: e.target.value,
                                            }))
                                          }
                                          onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                              e.preventDefault();
                                              handleSaveLocator(activePage.id, loc.id);
                                            } else if (e.key === 'Escape') {
                                              setEditingLocatorKey(null);
                                            }
                                          }}
                                          className="w-full rounded border border-blue-500 bg-white px-2 py-1 font-mono text-[11px] text-slate-900 focus:outline-none"
                                        />
                                        <div className="flex items-center gap-1.5 font-sans">
                                          <button
                                            type="button"
                                            onClick={() => handleSaveLocator(activePage.id, loc.id)}
                                            className="rounded bg-blue-700 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-blue-800"
                                          >
                                            Save
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setEditingLocatorKey(null)}
                                            className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                                          >
                                            Cancel
                                          </button>
                                        </div>
                                      </div>
                                    ) : (
                                      <>
                                        <div>{loc.selector}</div>
                                        {loc.lastHealedAt && (
                                          <div className="mt-0.5 text-[10px] font-sans text-emerald-700">
                                            Self-healed from {loc.previousSelector ?? 'prior selector'}
                                          </div>
                                        )}
                                      </>
                                    )}
                                  </td>
                                  <td className="px-3 py-2 align-top whitespace-nowrap">
                                    <div className="inline-flex items-center rounded-md bg-slate-100 p-0.5">
                                      {VERIFICATION_STATUSES.map((st) => (
                                        <button
                                          key={st}
                                          type="button"
                                          onClick={() =>
                                            handleSetLocatorStatus(activePage.id, loc.id, st)
                                          }
                                          className={`rounded px-2 py-0.5 text-[11px] transition-colors whitespace-nowrap ${
                                            status === st
                                              ? `bg-white shadow-xs ${getVerificationTone(st)}`
                                              : 'text-slate-500 hover:text-slate-900'
                                          }`}
                                        >
                                          {st}
                                        </button>
                                      ))}
                                    </div>
                                  </td>
                                  <td className="px-3 py-2 align-top text-right whitespace-nowrap">
                                    <div className="inline-flex items-center justify-end gap-1">
                                      {isConfirmingDelete ? (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() => handleDeleteLocator(activePage.id, loc.id)}
                                            className="rounded bg-red-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-red-700"
                                          >
                                            Delete
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setConfirmDeleteKey(null)}
                                            className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-50"
                                          >
                                            Cancel
                                          </button>
                                        </>
                                      ) : (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() => handleCopySelector(loc.selector)}
                                            title="Copy Playwright selector"
                                            aria-label={`Copy selector for ${loc.label}`}
                                            className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-blue-700"
                                          >
                                            {copiedSelector === loc.selector ? (
                                              <Check className="h-3.5 w-3.5 text-emerald-700" />
                                            ) : (
                                              <Copy className="h-3.5 w-3.5" />
                                            )}
                                          </button>
                                          <button
                                            type="button"
                                            disabled={status === 'Locked'}
                                            onClick={() => startEditLocator(activePage.id, loc)}
                                            title={
                                              status === 'Locked'
                                                ? 'Unlock locator to edit'
                                                : `Edit locator ${loc.label}`
                                            }
                                            aria-label={`Edit locator ${loc.label}`}
                                            className="rounded p-1 text-slate-500 hover:bg-blue-50 hover:text-blue-700 disabled:opacity-35 disabled:hover:bg-transparent"
                                          >
                                            <Pencil className="h-3.5 w-3.5" />
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setConfirmDeleteKey(deleteKey)}
                                            title={`Delete locator ${loc.label}`}
                                            aria-label={`Delete locator ${loc.label}`}
                                            className="rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-700"
                                          >
                                            <Trash2 className="h-3.5 w-3.5" />
                                          </button>
                                        </>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>

                  {/* Detected Functional Regions (with Edit & Delete) */}
                  {activePage.functions.length > 0 && (
                    <section className="space-y-2.5">
                      <h3 className="text-xs font-semibold text-slate-700">
                        Detected Functions &amp; Regions ({activePage.functions.length})
                      </h3>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        {activePage.functions.map((fn, idx) => {
                          const fnKey = `${activePage.id}::${idx}`;
                          const deleteKey = `fn:${fnKey}`;
                          const isEditing = editingFunctionKey === fnKey;
                          const isConfirmingDelete = confirmDeleteKey === deleteKey;
                          return (
                            <div
                              key={idx}
                              className="rounded-lg border border-slate-200 bg-slate-50/40 p-3 space-y-2"
                            >
                              {isEditing ? (
                                <div className="space-y-2">
                                  <div className="grid grid-cols-2 gap-2">
                                    <input
                                      type="text"
                                      value={functionDraft.name}
                                      onChange={(e) =>
                                        setFunctionDraft((prev) => ({
                                          ...prev,
                                          name: e.target.value,
                                        }))
                                      }
                                      placeholder="Function name"
                                      className="rounded border border-blue-500 bg-white px-2 py-1 text-xs text-slate-900 focus:outline-none"
                                    />
                                    <select
                                      value={functionDraft.region}
                                      onChange={(e) =>
                                        setFunctionDraft((prev) => ({
                                          ...prev,
                                          region: e.target.value as DiscoveryRegionKind,
                                        }))
                                      }
                                      className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px] text-slate-800 focus:border-blue-500 focus:outline-none"
                                    >
                                      {REGION_KINDS.map((rk) => (
                                        <option key={rk} value={rk}>
                                          {rk}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                  <textarea
                                    rows={2}
                                    value={functionDraft.summary}
                                    onChange={(e) =>
                                      setFunctionDraft((prev) => ({
                                        ...prev,
                                        summary: e.target.value,
                                      }))
                                    }
                                    placeholder="Summary"
                                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-800 focus:border-blue-500 focus:outline-none"
                                  />
                                  <input
                                    type="text"
                                    value={functionDraft.controls}
                                    onChange={(e) =>
                                      setFunctionDraft((prev) => ({
                                        ...prev,
                                        controls: e.target.value,
                                      }))
                                    }
                                    placeholder="Controls (comma-separated)"
                                    className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-800 focus:border-blue-500 focus:outline-none"
                                  />
                                  <div className="flex items-center justify-end gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => setEditingFunctionKey(null)}
                                      className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleSaveFunction(activePage.id, idx)}
                                      className="rounded bg-blue-700 px-2.5 py-0.5 text-[11px] font-medium text-white hover:bg-blue-800"
                                    >
                                      Save
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <>
                                  <div className="flex items-center justify-between gap-2 text-xs">
                                    <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 min-w-0 truncate">
                                      <Layers className="h-3.5 w-3.5 text-blue-700 shrink-0" />
                                      <span className="truncate">{fn.name}</span>
                                    </span>
                                    <div className="flex items-center gap-1 shrink-0">
                                      <span className="font-mono text-[11px] text-slate-500 mr-1">
                                        {fn.region}
                                      </span>
                                      {isConfirmingDelete ? (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() => handleDeleteFunction(activePage.id, idx)}
                                            className="rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-red-700"
                                          >
                                            Delete
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setConfirmDeleteKey(null)}
                                            className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-50"
                                          >
                                            Cancel
                                          </button>
                                        </>
                                      ) : (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() => startEditFunction(activePage.id, idx, fn)}
                                            title={`Edit ${fn.name}`}
                                            aria-label={`Edit function ${fn.name}`}
                                            className="rounded p-1 text-slate-400 hover:bg-blue-50 hover:text-blue-700"
                                          >
                                            <Pencil className="h-3 w-3" />
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setConfirmDeleteKey(deleteKey)}
                                            title={`Delete ${fn.name}`}
                                            aria-label={`Delete function ${fn.name}`}
                                            className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700"
                                          >
                                            <Trash2 className="h-3 w-3" />
                                          </button>
                                        </>
                                      )}
                                    </div>
                                  </div>
                                  <p className="text-[11px] leading-relaxed text-slate-600">
                                    {fn.summary}
                                  </p>
                                  {fn.controls.length > 0 && (
                                    <div className="text-[11px] text-slate-500 pt-0.5">
                                      Controls: {fn.controls.join(', ')}
                                    </div>
                                  )}
                                </>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* Flows touching this route (with Edit & Delete) */}
                  {relatedFlowsForActivePage.length > 0 && (
                    <section className="space-y-2.5">
                      <h3 className="text-xs font-semibold text-slate-700">
                        Flows Touching This Route ({relatedFlowsForActivePage.length})
                      </h3>
                      <div className="space-y-2.5">
                        {relatedFlowsForActivePage.map((flow) => {
                          const deleteKey = `route-flow:${flow.id}`;
                          const isEditing = editingFlowId === flow.id;
                          const isConfirmingDelete = confirmDeleteKey === deleteKey;
                          return (
                            <div
                              key={flow.id}
                              className="rounded-lg border border-slate-200 p-3.5 space-y-2.5"
                            >
                              {isEditing ? (
                                <div className="space-y-2.5">
                                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                                    <div className="sm:col-span-5">
                                      <label className="block text-[11px] font-semibold text-slate-600">
                                        Flow Title
                                      </label>
                                      <input
                                        type="text"
                                        value={flowDraft.title}
                                        onChange={(e) =>
                                          setFlowDraft((prev) => ({ ...prev, title: e.target.value }))
                                        }
                                        className="mt-1 w-full rounded border border-blue-500 bg-white px-2.5 py-1 text-xs text-slate-900 focus:outline-none"
                                      />
                                    </div>
                                    <div className="sm:col-span-3">
                                      <label className="block text-[11px] font-semibold text-slate-600">
                                        Start Route
                                      </label>
                                      <input
                                        type="text"
                                        value={flowDraft.startRoute}
                                        onChange={(e) =>
                                          setFlowDraft((prev) => ({
                                            ...prev,
                                            startRoute: e.target.value,
                                          }))
                                        }
                                        className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs text-slate-900"
                                      />
                                    </div>
                                    <div className="sm:col-span-2">
                                      <label className="block text-[11px] font-semibold text-slate-600">
                                        Module
                                      </label>
                                      <input
                                        type="text"
                                        value={flowDraft.moduleName}
                                        onChange={(e) =>
                                          setFlowDraft((prev) => ({
                                            ...prev,
                                            moduleName: e.target.value,
                                          }))
                                        }
                                        className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900"
                                      />
                                    </div>
                                    <div className="sm:col-span-2">
                                      <label className="block text-[11px] font-semibold text-slate-600">
                                        Priority
                                      </label>
                                      <select
                                        value={flowDraft.priority}
                                        onChange={(e) =>
                                          setFlowDraft((prev) => ({
                                            ...prev,
                                            priority: e.target.value as TestPriority,
                                          }))
                                        }
                                        className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
                                      >
                                        {FLOW_PRIORITIES.map((p) => (
                                          <option key={p} value={p}>
                                            {p}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                  </div>
                                  <div>
                                    <label className="block text-[11px] font-semibold text-slate-600">
                                      Description
                                    </label>
                                    <textarea
                                      rows={2}
                                      value={flowDraft.description}
                                      onChange={(e) =>
                                        setFlowDraft((prev) => ({
                                          ...prev,
                                          description: e.target.value,
                                        }))
                                      }
                                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900"
                                    />
                                  </div>
                                  <div className="flex items-center justify-end gap-2">
                                    <button
                                      type="button"
                                      onClick={() => setEditingFlowId(null)}
                                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleSaveFlow(flow.id)}
                                      className="rounded-md bg-blue-700 px-3 py-1 text-xs font-medium text-white hover:bg-blue-800"
                                    >
                                      Save Flow
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <div className="flex flex-wrap items-start justify-between gap-3">
                                  <div className="space-y-1 min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-2 text-xs">
                                      <Route className="h-3.5 w-3.5 text-blue-700 shrink-0" />
                                      <span className="font-semibold text-slate-900">
                                        {flow.title}
                                      </span>
                                      <span className="font-mono text-[11px] text-slate-500">
                                        {flow.priority}
                                      </span>
                                      {flow.promotedRequirementId && (
                                        <button
                                          type="button"
                                          onClick={onJumpToRequirements}
                                          className="font-mono text-[11px] font-semibold text-emerald-700 hover:underline"
                                        >
                                          {flow.promotedRequirementId} ↗
                                        </button>
                                      )}
                                    </div>
                                    <p className="text-xs text-slate-600">{flow.description}</p>
                                  </div>

                                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => onOpenFlowInExplore(flow, targetUrl)}
                                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                                    >
                                      Explore Flow
                                    </button>
                                    {!flow.promotedRequirementId && (
                                      <button
                                        type="button"
                                        onClick={() => handlePromoteFlows([flow], false)}
                                        className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                                      >
                                        Promote to Requirements
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => handlePromoteFlows([flow], true)}
                                      className="inline-flex items-center gap-1 rounded-md bg-blue-700 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-blue-800 whitespace-nowrap"
                                    >
                                      <Sparkles className="h-3 w-3" />
                                      <span>Generate Test Cases</span>
                                    </button>
                                    {isConfirmingDelete ? (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => handleDeleteFlow(flow.id)}
                                          className="rounded-md bg-red-600 px-2 py-1.5 text-[11px] font-medium text-white hover:bg-red-700 whitespace-nowrap"
                                        >
                                          Delete
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmDeleteKey(null)}
                                          className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap"
                                        >
                                          Cancel
                                        </button>
                                      </>
                                    ) : (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => startEditFlow(flow)}
                                          title={`Edit flow ${flow.title}`}
                                          aria-label={`Edit flow ${flow.title}`}
                                          className="rounded p-1.5 text-slate-500 hover:bg-blue-50 hover:text-blue-700"
                                        >
                                          <Pencil className="h-3.5 w-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmDeleteKey(deleteKey)}
                                          title={`Delete flow ${flow.title}`}
                                          aria-label={`Delete flow ${flow.title}`}
                                          className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700"
                                        >
                                          <Trash2 className="h-3.5 w-3.5" />
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* Remembered Rules (with Edit & Delete) */}
                  {discoveryState.rememberedRules.length > 0 && (
                    <section className="space-y-2.5 border-t border-slate-200 pt-4">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                          <Database className="h-3.5 w-3.5 text-blue-700" />
                          <span>
                            Remembered Discovery Answers ({discoveryState.rememberedRules.length})
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={onJumpToTestData}
                          className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
                        >
                          View in Test Data →
                        </button>
                      </div>
                      <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                        {discoveryState.rememberedRules.map((rule) => {
                          const deleteKey = `rule:${rule.id}`;
                          const isEditing = editingRuleId === rule.id;
                          const isConfirmingDelete = confirmDeleteKey === deleteKey;
                          return (
                            <div
                              key={rule.id}
                              className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 text-xs"
                            >
                              {isEditing ? (
                                <div className="flex flex-1 flex-wrap items-center gap-2">
                                  <input
                                    type="text"
                                    value={ruleDraft.label}
                                    onChange={(e) =>
                                      setRuleDraft((prev) => ({ ...prev, label: e.target.value }))
                                    }
                                    placeholder="Label"
                                    className="w-36 rounded border border-blue-500 bg-white px-2 py-1 text-xs text-slate-900 focus:outline-none"
                                  />
                                  <input
                                    type="text"
                                    value={ruleDraft.routePattern}
                                    onChange={(e) =>
                                      setRuleDraft((prev) => ({
                                        ...prev,
                                        routePattern: e.target.value,
                                      }))
                                    }
                                    placeholder="Route (optional)"
                                    className="w-32 rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px] text-slate-800"
                                  />
                                  <input
                                    type="text"
                                    value={ruleDraft.value}
                                    onChange={(e) =>
                                      setRuleDraft((prev) => ({ ...prev, value: e.target.value }))
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        handleSaveRule(rule.id);
                                      } else if (e.key === 'Escape') {
                                        setEditingRuleId(null);
                                      }
                                    }}
                                    placeholder="Answer value"
                                    className="flex-1 min-w-[160px] rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleSaveRule(rule.id)}
                                    className="rounded bg-blue-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-800"
                                  >
                                    Save
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingRuleId(null)}
                                    className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <>
                                  <div className="min-w-0 flex-1">
                                    <span className="font-medium text-slate-900">{rule.label}</span>
                                    {rule.routePattern && (
                                      <span className="ml-2 font-mono text-[11px] text-slate-500">
                                        {rule.routePattern}
                                      </span>
                                    )}
                                    <span className="mx-2 text-slate-300">→</span>
                                    <span className="text-slate-700">{rule.value}</span>
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    {isConfirmingDelete ? (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            handleRemoveRule(rule.id);
                                            setConfirmDeleteKey(null);
                                          }}
                                          className="rounded bg-red-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-red-700"
                                        >
                                          Delete
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmDeleteKey(null)}
                                          className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-50"
                                        >
                                          Cancel
                                        </button>
                                      </>
                                    ) : (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => startEditRule(rule)}
                                          aria-label={`Edit saved rule ${rule.label}`}
                                          title={`Edit ${rule.label}`}
                                          className="rounded p-1 text-slate-400 hover:bg-blue-50 hover:text-blue-700"
                                        >
                                          <Pencil className="h-3.5 w-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setConfirmDeleteKey(deleteKey)}
                                          aria-label={`Remove saved rule ${rule.label}`}
                                          title={`Delete ${rule.label}`}
                                          className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700"
                                        >
                                          <Trash2 className="h-3.5 w-3.5" />
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}
                </>
              ) : (
                <p className="text-xs text-slate-500">No routes match your search filter.</p>
              )}
            </div>
          </div>
        </div>
      ) : activeTab === 'locators' ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-white">
          {/* Locator Verification Gate Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-6 py-3">
            <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
              <div className="relative w-full max-w-xs">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={locatorSearch}
                  onChange={(e) => setLocatorSearch(e.target.value)}
                  placeholder="Filter route, control, selector..."
                  className="w-full rounded-md border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div className="inline-flex rounded-lg bg-slate-200/70 p-0.5 text-xs">
                {(['all', 'Discovered', 'Verified', 'Locked'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setLocatorStatusFilter(st)}
                    className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                      locatorStatusFilter === st
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {st === 'all' ? 'All' : st}
                  </button>
                ))}
              </div>

              <select
                value={locatorTierFilter}
                onChange={(e) =>
                  setLocatorTierFilter(e.target.value as 'all' | DiscoveryLocatorTier)
                }
                aria-label="Filter locator stability tier"
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
              >
                <option value="all">All Stability Tiers</option>
                <option value="data-testid">data-testid</option>
                <option value="role">getByRole</option>
                <option value="label">getByLabel</option>
                <option value="placeholder">Placeholder</option>
                <option value="semantic-css">Semantic CSS</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleBulkVerifyHighStability()}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-blue-700" />
                <span>Verify High-Stability</span>
              </button>
              <button
                type="button"
                onClick={handleLockAllVerified}
                disabled={verifiedLocatorsCount === 0}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap"
              >
                <Lock className="h-3.5 w-3.5 text-emerald-700" />
                <span>Lock Verified ({verifiedLocatorsCount})</span>
              </button>
              {onOpenAutomationStudio && (
                <button
                  type="button"
                  onClick={onOpenAutomationStudio}
                  className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap"
                >
                  <Code2 className="h-3.5 w-3.5" />
                  <span>Scaffold POM ({approvedLocatorsCount})</span>
                </button>
              )}
            </div>
          </div>

          {/* Single Locator Registry Table */}
          <div className="flex-1 overflow-auto">
            {flatLocatorRows.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                <Crosshair className="h-7 w-7 text-slate-300" />
                <p className="mt-3 text-sm font-semibold text-slate-900">
                  No locators match the current filters
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Adjust the search or gate filter, or run Autonomous App Discovery to scan routes.
                </p>
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                  <tr>
                    <th className="px-6 py-2.5">Route &amp; Module</th>
                    <th className="px-3 py-2.5">Control</th>
                    <th className="px-3 py-2.5">Stability Tier</th>
                    <th className="px-3 py-2.5">Playwright Selector</th>
                    <th className="px-3 py-2.5">Verification Gate</th>
                    <th className="px-6 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {flatLocatorRows.map(({ page, locator, status }) => {
                    const rowKey = `${page.id}::${locator.id}`;
                    const deleteKey = `global-locator:${rowKey}`;
                    const meta = TIER_META[locator.tier] ?? TIER_META['semantic-css'];
                    const isEditing = editingLocatorKey === rowKey;
                    const isConfirmingDelete = confirmDeleteKey === deleteKey;
                    return (
                      <tr key={rowKey} className="hover:bg-slate-50/70">
                        <td className="px-6 py-2.5 align-top">
                          <div className="font-mono font-semibold text-slate-900">
                            {page.routePattern}
                          </div>
                          <div className="text-[11px] text-slate-500">{page.moduleName}</div>
                        </td>
                        <td className="px-3 py-2.5 align-top">
                          {isEditing ? (
                            <div className="space-y-1.5 min-w-[150px]">
                              <input
                                type="text"
                                value={locatorDraft.label}
                                onChange={(e) =>
                                  setLocatorDraft((prev) => ({ ...prev, label: e.target.value }))
                                }
                                placeholder="Control label"
                                className="w-full rounded border border-blue-500 bg-white px-2 py-1 text-xs text-slate-900 focus:outline-none"
                              />
                              <div className="flex items-center gap-1">
                                <input
                                  type="text"
                                  value={locatorDraft.elementType}
                                  onChange={(e) =>
                                    setLocatorDraft((prev) => ({
                                      ...prev,
                                      elementType: e.target.value,
                                    }))
                                  }
                                  placeholder="Type"
                                  className="w-20 rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-700"
                                />
                                <select
                                  value={locatorDraft.region}
                                  onChange={(e) =>
                                    setLocatorDraft((prev) => ({
                                      ...prev,
                                      region: e.target.value as DiscoveryRegionKind,
                                    }))
                                  }
                                  className="rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-700"
                                >
                                  {REGION_KINDS.map((rk) => (
                                    <option key={rk} value={rk}>
                                      {rk}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>
                          ) : (
                            <>
                              <div className="font-medium text-slate-900">{locator.label}</div>
                              <div className="font-mono text-[10px] text-slate-400">
                                {locator.elementType} · {locator.region}
                              </div>
                            </>
                          )}
                        </td>
                        <td className={`px-3 py-2.5 align-top whitespace-nowrap ${meta.tone}`}>
                          {isEditing ? (
                            <select
                              value={locatorDraft.tier}
                              onChange={(e) =>
                                setLocatorDraft((prev) => ({
                                  ...prev,
                                  tier: e.target.value as DiscoveryLocatorTier,
                                }))
                              }
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-900 focus:border-blue-500 focus:outline-none"
                            >
                              {LOCATOR_TIERS.map((tier) => (
                                <option key={tier} value={tier}>
                                  {TIER_META[tier].label}
                                </option>
                              ))}
                            </select>
                          ) : (
                            meta.label
                          )}
                        </td>
                        <td className="px-3 py-2.5 align-top font-mono text-[11px] text-slate-800 max-w-md">
                          {isEditing ? (
                            <div className="space-y-1.5">
                              <input
                                type="text"
                                value={locatorDraft.selector}
                                onChange={(e) =>
                                  setLocatorDraft((prev) => ({ ...prev, selector: e.target.value }))
                                }
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleSaveLocator(page.id, locator.id);
                                  } else if (e.key === 'Escape') {
                                    setEditingLocatorKey(null);
                                  }
                                }}
                                autoFocus
                                className="w-full rounded border border-blue-500 bg-white px-2 py-1 font-mono text-[11px] text-slate-900 focus:outline-none"
                              />
                              <div className="flex items-center gap-1.5 font-sans">
                                <button
                                  type="button"
                                  onClick={() => handleSaveLocator(page.id, locator.id)}
                                  className="rounded bg-blue-700 px-2.5 py-0.5 text-[11px] font-medium text-white hover:bg-blue-800"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingLocatorKey(null)}
                                  className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={status === 'Locked'}
                              title={
                                status === 'Locked'
                                  ? 'Unlock locator to edit selector'
                                  : 'Click to edit locator'
                              }
                              onClick={() => startEditLocator(page.id, locator)}
                              className={`text-left break-all ${
                                status === 'Locked'
                                  ? 'cursor-default text-slate-800'
                                  : 'hover:text-blue-700 hover:underline'
                              }`}
                            >
                              {locator.selector}
                            </button>
                          )}
                          {locator.lastHealedAt && (
                            <div className="mt-0.5 font-sans text-[10px] text-emerald-700">
                              Auto-synced from Self-Healing
                              {locator.previousSelector ? ` (was ${locator.previousSelector})` : ''}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 align-top whitespace-nowrap">
                          <div className="inline-flex items-center rounded-md bg-slate-100 p-0.5">
                            {VERIFICATION_STATUSES.map((st) => (
                              <button
                                key={st}
                                type="button"
                                onClick={() => handleSetLocatorStatus(page.id, locator.id, st)}
                                className={`rounded px-2 py-0.5 text-[11px] transition-colors whitespace-nowrap ${
                                  status === st
                                    ? `bg-white shadow-xs ${getVerificationTone(st)}`
                                    : 'text-slate-500 hover:text-slate-900'
                                }`}
                              >
                                {st}
                              </button>
                            ))}
                          </div>
                        </td>
                        <td className="px-6 py-2.5 align-top text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1">
                            {isConfirmingDelete ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteLocator(page.id, locator.id)}
                                  className="rounded bg-red-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-red-700"
                                >
                                  Delete
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteKey(null)}
                                  className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-50"
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleCopySelector(locator.selector)}
                                  title="Copy Playwright selector"
                                  aria-label={`Copy selector for ${locator.label}`}
                                  className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-blue-700"
                                >
                                  {copiedSelector === locator.selector ? (
                                    <Check className="h-3.5 w-3.5 text-emerald-700" />
                                  ) : (
                                    <Copy className="h-3.5 w-3.5" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  disabled={status === 'Locked'}
                                  onClick={() => startEditLocator(page.id, locator)}
                                  title={
                                    status === 'Locked'
                                      ? 'Unlock locator to edit'
                                      : `Edit locator ${locator.label}`
                                  }
                                  aria-label={`Edit locator ${locator.label}`}
                                  className="rounded p-1 text-slate-500 hover:bg-blue-50 hover:text-blue-700 disabled:opacity-35 disabled:hover:bg-transparent"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteKey(deleteKey)}
                                  title={`Delete locator ${locator.label}`}
                                  aria-label={`Delete locator ${locator.label}`}
                                  className="rounded p-1 text-slate-500 hover:bg-red-50 hover:text-red-700"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      ) : activeTab === 'flows' ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-white">
          {/* Bulk Promotion & Delete Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-6 py-3">
            <div className="text-xs text-slate-600">
              Select discovered flows to promote one-way into{' '}
              <button
                type="button"
                onClick={onJumpToRequirements}
                className="font-semibold text-blue-700 hover:underline"
              >
                AI App Discovery / Requirements
              </button>{' '}
              tagged <strong>Source: Discovered</strong> (<strong>Draft · Observed</strong>).
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {selectedFlowIds.length > 0 &&
                (confirmDeleteKey === 'bulk-flows' ? (
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleBulkDeleteFlows}
                      className="rounded-md bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 whitespace-nowrap"
                    >
                      Confirm Delete ({selectedFlowIds.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteKey(null)}
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteKey('bulk-flows')}
                    className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Delete Selected ({selectedFlowIds.length})</span>
                  </button>
                ))}
              <button
                type="button"
                disabled={selectedFlowIds.length === 0}
                onClick={() =>
                  handlePromoteFlows(
                    discoveryState.flows.filter((f) => selectedFlowIds.includes(f.id)),
                    false,
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap"
              >
                <Check className="h-3.5 w-3.5 text-blue-700" />
                <span>
                  Promote {selectedFlowIds.length > 0 ? `${selectedFlowIds.length} ` : ''}to
                  Requirements
                </span>
              </button>
              <button
                type="button"
                disabled={selectedFlowIds.length === 0}
                onClick={() =>
                  handlePromoteFlows(
                    discoveryState.flows.filter((f) => selectedFlowIds.includes(f.id)),
                    true,
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-45 whitespace-nowrap"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Promote &amp; Generate Test Cases</span>
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-6 space-y-3">
            {discoveryState.flows.length === 0 ? (
              <p className="py-10 text-center text-xs text-slate-500">
                No user flows detected yet. Run Autonomous App Discovery or answer parked Agent
                Questions to unlock gated flows.
              </p>
            ) : (
              discoveryState.flows.map((flow) => {
                const isChecked = selectedFlowIds.includes(flow.id);
                const deleteKey = `flow:${flow.id}`;
                const isEditing = editingFlowId === flow.id;
                const isConfirmingDelete = confirmDeleteKey === deleteKey;
                return (
                  <div
                    key={flow.id}
                    className={`rounded-lg border p-4 space-y-2.5 transition-colors ${
                      isChecked ? 'border-blue-200 bg-blue-50/20' : 'border-slate-200 bg-white'
                    }`}
                  >
                    {isEditing ? (
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900">
                            Edit Discovered Flow
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingFlowId(null)}
                              className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveFlow(flow.id)}
                              className="rounded-md bg-blue-700 px-3 py-1 text-xs font-medium text-white hover:bg-blue-800"
                            >
                              Save Flow
                            </button>
                          </div>
                        </div>
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                          <div className="sm:col-span-5">
                            <label className="block text-[11px] font-semibold text-slate-600">
                              Flow Title
                            </label>
                            <input
                              type="text"
                              value={flowDraft.title}
                              onChange={(e) =>
                                setFlowDraft((prev) => ({ ...prev, title: e.target.value }))
                              }
                              className="mt-1 w-full rounded-md border border-blue-500 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none"
                            />
                          </div>
                          <div className="sm:col-span-3">
                            <label className="block text-[11px] font-semibold text-slate-600">
                              Start Route
                            </label>
                            <input
                              type="text"
                              value={flowDraft.startRoute}
                              onChange={(e) =>
                                setFlowDraft((prev) => ({ ...prev, startRoute: e.target.value }))
                              }
                              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="block text-[11px] font-semibold text-slate-600">
                              Module
                            </label>
                            <input
                              type="text"
                              value={flowDraft.moduleName}
                              onChange={(e) =>
                                setFlowDraft((prev) => ({ ...prev, moduleName: e.target.value }))
                              }
                              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="block text-[11px] font-semibold text-slate-600">
                              Priority
                            </label>
                            <select
                              value={flowDraft.priority}
                              onChange={(e) =>
                                setFlowDraft((prev) => ({
                                  ...prev,
                                  priority: e.target.value as TestPriority,
                                }))
                              }
                              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                            >
                              {FLOW_PRIORITIES.map((p) => (
                                <option key={p} value={p}>
                                  {p}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600">
                            Description
                          </label>
                          <textarea
                            rows={2}
                            value={flowDraft.description}
                            onChange={(e) =>
                              setFlowDraft((prev) => ({ ...prev, description: e.target.value }))
                            }
                            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600">
                            Observed UI States (comma-separated)
                          </label>
                          <input
                            type="text"
                            value={flowDraft.observedStates}
                            onChange={(e) =>
                              setFlowDraft((prev) => ({ ...prev, observedStates: e.target.value }))
                            }
                            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                          />
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="flex items-start gap-2.5 min-w-0 flex-1">
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={(e) =>
                                setSelectedFlowIds((prev) =>
                                  e.target.checked
                                    ? [...prev, flow.id]
                                    : prev.filter((id) => id !== flow.id),
                                )
                              }
                              aria-label={`Select ${flow.title}`}
                              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-700"
                            />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2 text-xs">
                                <span className="font-semibold text-slate-900">{flow.title}</span>
                                <span className="font-mono text-[11px] text-slate-500">
                                  {flow.startRoute}
                                </span>
                                <span className="text-slate-300">·</span>
                                <span className="text-[11px] text-slate-600">{flow.moduleName}</span>
                                <span className="font-mono text-[11px] font-semibold text-slate-700">
                                  {flow.priority}
                                </span>
                                {flow.promotedRequirementId && (
                                  <button
                                    type="button"
                                    onClick={onJumpToRequirements}
                                    className="font-mono text-[11px] font-semibold text-emerald-700 hover:underline"
                                  >
                                    Promoted ({flow.promotedRequirementId}) ↗
                                  </button>
                                )}
                              </div>
                              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                                {flow.description}
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => onOpenFlowInExplore(flow, targetUrl)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                            >
                              <Play className="h-3 w-3 text-blue-700" />
                              <span>Load in Explore</span>
                            </button>
                            {!flow.promotedRequirementId && (
                              <button
                                type="button"
                                onClick={() => handlePromoteFlows([flow], false)}
                                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                              >
                                Promote to Requirements
                              </button>
                            )}
                            {isConfirmingDelete ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteFlow(flow.id)}
                                  className="rounded-md bg-red-600 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-red-700 whitespace-nowrap"
                                >
                                  Delete
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteKey(null)}
                                  className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap"
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => startEditFlow(flow)}
                                  title={`Edit flow ${flow.title}`}
                                  aria-label={`Edit flow ${flow.title}`}
                                  className="rounded p-1.5 text-slate-500 hover:bg-blue-50 hover:text-blue-700"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteKey(deleteKey)}
                                  title={`Delete flow ${flow.title}`}
                                  aria-label={`Delete flow ${flow.title}`}
                                  className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>

                        {flow.steps.length > 0 && (
                          <div className="rounded-md border border-slate-100 bg-slate-50/70 px-3 py-2 space-y-1">
                            {flow.steps.map((step, sIdx) => (
                              <div
                                key={sIdx}
                                className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[11px] text-slate-700"
                              >
                                <span className="font-mono text-slate-400 tabular-nums">
                                  {sIdx + 1}.
                                </span>
                                <span className="font-mono text-slate-600">{step.fromRoute}</span>
                                <span className="font-semibold text-blue-700">{step.action}</span>
                                <span className="font-medium text-slate-900">{step.targetLabel}</span>
                                {step.locator && (
                                  <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-600 border border-slate-200">
                                    {step.locator}
                                  </code>
                                )}
                                {step.toRoute && step.toRoute !== step.fromRoute && (
                                  <span className="font-mono text-emerald-700">
                                    → {step.toRoute}
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                          <span>
                            Observed UI States:{' '}
                            <span className="text-slate-700">{flow.observedStates.join(', ')}</span>
                          </span>
                        </div>
                      </>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : (
        /* TAB 3: Non-Blocking Human-in-the-Loop Agent Questions (with Edit & Delete) */
        <div className="flex-1 overflow-y-auto bg-white p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Non-Blocking Discovery Questions Queue
              </h2>
              <p className="text-xs text-slate-500">
                Gated branches (auth walls, required inputs, destructive actions, or ambiguous
                rules) pause here while other routes finish. Answer to resume immediately.
              </p>
            </div>
            {discoveryState.rememberedRules.length > 0 && (
              <button
                type="button"
                onClick={onJumpToTestData}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
              >
                <Database className="h-3.5 w-3.5" />
                <span>View Saved Answers in Test Data</span>
              </button>
            )}
          </div>

          {discoveryState.questions.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50/50 px-6 py-10 text-center text-xs text-slate-500">
              No pending agent questions. All reachable routes were discovered cleanly.
            </div>
          ) : (
            <div className="space-y-3">
              {discoveryState.questions.map((q) => {
                const meta =
                  QUESTION_CATEGORY_META[q.category] ?? QUESTION_CATEGORY_META['business-rule'];
                const Icon = meta.icon;
                const draftAnswer = answerDrafts[q.id] ?? '';
                const rememberChecked = rememberDrafts[q.id] ?? true;
                const isResuming = resumingQuestionId === q.id;
                const deleteKey = `question:${q.id}`;
                const isEditing = editingQuestionId === q.id;
                const isConfirmingDelete = confirmDeleteKey === deleteKey;

                return (
                  <div
                    key={q.id}
                    className={`rounded-lg border p-4 space-y-3 ${
                      q.status === 'pending'
                        ? 'border-amber-200 bg-amber-50/25'
                        : 'border-slate-200 bg-slate-50/60'
                    }`}
                  >
                    {isEditing ? (
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900">
                            Edit Agent Question
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingQuestionId(null)}
                              className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveQuestion(q.id)}
                              className="rounded-md bg-blue-700 px-3 py-1 text-xs font-medium text-white hover:bg-blue-800"
                            >
                              Save Question
                            </button>
                          </div>
                        </div>
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
                          <div className="sm:col-span-4">
                            <label className="block text-[11px] font-semibold text-slate-600">
                              Category
                            </label>
                            <select
                              value={questionDraft.category}
                              onChange={(e) =>
                                setQuestionDraft((prev) => ({
                                  ...prev,
                                  category: e.target.value as DiscoveryQuestionCategory,
                                }))
                              }
                              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                            >
                              {QUESTION_CATEGORIES.map((cat) => (
                                <option key={cat} value={cat}>
                                  {QUESTION_CATEGORY_META[cat].label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="sm:col-span-4">
                            <label className="block text-[11px] font-semibold text-slate-600">
                              Route Pattern
                            </label>
                            <input
                              type="text"
                              value={questionDraft.routePattern}
                              onChange={(e) =>
                                setQuestionDraft((prev) => ({
                                  ...prev,
                                  routePattern: e.target.value,
                                }))
                              }
                              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
                            />
                          </div>
                          <div className="sm:col-span-4">
                            <label className="block text-[11px] font-semibold text-slate-600">
                              Branch Label
                            </label>
                            <input
                              type="text"
                              value={questionDraft.branchLabel}
                              onChange={(e) =>
                                setQuestionDraft((prev) => ({
                                  ...prev,
                                  branchLabel: e.target.value,
                                }))
                              }
                              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                            />
                          </div>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600">
                            Question
                          </label>
                          <input
                            type="text"
                            value={questionDraft.question}
                            onChange={(e) =>
                              setQuestionDraft((prev) => ({ ...prev, question: e.target.value }))
                            }
                            className="mt-1 w-full rounded-md border border-blue-500 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600">
                            Rationale / Context
                          </label>
                          <textarea
                            rows={2}
                            value={questionDraft.rationale}
                            onChange={(e) =>
                              setQuestionDraft((prev) => ({ ...prev, rationale: e.target.value }))
                            }
                            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                          />
                        </div>
                        {q.status !== 'pending' && (
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600">
                              Saved Answer
                            </label>
                            <input
                              type="text"
                              value={questionDraft.answer}
                              onChange={(e) =>
                                setQuestionDraft((prev) => ({ ...prev, answer: e.target.value }))
                              }
                              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                            />
                          </div>
                        )}
                      </div>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="space-y-0.5 min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <Icon className={`h-3.5 w-3.5 shrink-0 ${meta.tone}`} />
                              <span className={`font-semibold ${meta.tone}`}>{meta.label}</span>
                              <span className="font-mono text-[11px] text-slate-600">
                                {q.routePattern}
                              </span>
                              <span className="text-slate-300">·</span>
                              <span className="text-[11px] font-medium text-slate-700">
                                {q.branchLabel}
                              </span>
                            </div>
                            <p className="text-xs font-semibold text-slate-900 pt-1">
                              {q.question}
                            </p>
                            <p className="text-[11px] text-slate-600">{q.rationale}</p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`text-[11px] font-semibold whitespace-nowrap ${
                                q.status === 'pending'
                                  ? 'text-amber-700'
                                  : q.status === 'answered'
                                    ? 'text-emerald-700'
                                    : 'text-slate-500'
                              }`}
                            >
                              {q.status === 'pending'
                                ? 'Needs Input'
                                : q.status === 'answered'
                                  ? 'Resumed'
                                  : 'Skipped'}
                            </span>
                            {isConfirmingDelete ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleDeleteQuestion(q.id)}
                                  className="rounded bg-red-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-red-700"
                                >
                                  Delete
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteKey(null)}
                                  className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-600 hover:bg-slate-50"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-0.5">
                                <button
                                  type="button"
                                  onClick={() => startEditQuestion(q)}
                                  title="Edit question"
                                  aria-label={`Edit question for ${q.routePattern}`}
                                  className="rounded p-1 text-slate-400 hover:bg-blue-50 hover:text-blue-700"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteKey(deleteKey)}
                                  title="Delete question"
                                  aria-label={`Delete question for ${q.routePattern}`}
                                  className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        </div>

                        {q.status === 'pending' ? (
                          <div className="space-y-2.5">
                            {q.quickOptions.length > 0 && (
                              <div className="flex flex-wrap gap-2">
                                {q.quickOptions.map((opt) => (
                                  <button
                                    key={opt}
                                    type="button"
                                    disabled={isResuming}
                                    onClick={() =>
                                      setAnswerDrafts((prev) => ({ ...prev, [q.id]: opt }))
                                    }
                                    className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                                      draftAnswer === opt
                                        ? 'border-blue-600 bg-blue-50 text-blue-800'
                                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                                    }`}
                                  >
                                    {opt}
                                  </button>
                                ))}
                              </div>
                            )}

                            <div className="flex flex-col gap-2 sm:flex-row">
                              <input
                                type="text"
                                value={draftAnswer}
                                onChange={(e) =>
                                  setAnswerDrafts((prev) => ({ ...prev, [q.id]: e.target.value }))
                                }
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && draftAnswer.trim()) {
                                    e.preventDefault();
                                    handleAnswerAndResume(q);
                                  }
                                }}
                                placeholder="Provide test credentials hint, input value, or rule — or choose a quick option above..."
                                disabled={isResuming}
                                className="flex-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                              />
                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  disabled={isResuming || !draftAnswer.trim()}
                                  onClick={() => handleAnswerAndResume(q)}
                                  className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-45 whitespace-nowrap"
                                >
                                  {isResuming ? (
                                    <>
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      <span>Resuming...</span>
                                    </>
                                  ) : (
                                    <>
                                      <Play className="h-3 w-3" />
                                      <span>Answer &amp; Resume</span>
                                    </>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  disabled={isResuming}
                                  onClick={() => handleDismissQuestion(q.id)}
                                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap"
                                >
                                  Skip Branch
                                </button>
                              </div>
                            </div>

                            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={rememberChecked}
                                onChange={(e) =>
                                  setRememberDrafts((prev) => ({
                                    ...prev,
                                    [q.id]: e.target.checked,
                                  }))
                                }
                                className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                              />
                              <span>
                                Save answer into Test Data &amp; remember for future discovery runs
                              </span>
                            </label>
                          </div>
                        ) : (
                          q.answer && (
                            <div className="text-[11px] text-slate-600">
                              <span className="font-semibold text-slate-700">Answer:</span>{' '}
                              {q.answer}
                              {q.rememberedToProject && (
                                <span className="ml-2 font-medium text-emerald-700">
                                  · Saved to Test Data
                                </span>
                              )}
                            </div>
                          )
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

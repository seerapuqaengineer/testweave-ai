import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  Database,
  Filter,
  Globe,
  HelpCircle,
  KeyRound,
  Layers,
  Loader2,
  Map as MapIcon,
  Play,
  Plus,
  RefreshCw,
  Route,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import {
  resumeDiscoveryBranch,
  runAutonomousAppDiscovery,
} from '../services/qaAgentApi';
import type {
  DiscoveredAppFlow,
  DiscoveredAppPage,
  DiscoveryAgentQuestion,
  DiscoveryLocatorTier,
  DiscoveryQuestionCategory,
  ProjectAppDiscoveryState,
  ProjectEnvironmentConfig,
  ProjectRequirement,
  QAProject,
  RememberedDiscoveryRule,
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

interface AutonomousDiscoverPanelProps {
  project: QAProject;
  nextReqSequenceStart?: number;
  compact?: boolean;
  onUpdateAppDiscovery: (nextState: ProjectAppDiscoveryState) => void;
  onSaveRememberedRuleToTestData: (rule: RememberedDiscoveryRule) => void;
  onPromoteRequirements?: (
    reqs: ProjectRequirement[],
    options?: { alsoGenerateTestCases?: boolean; sourceLabel?: string },
  ) => void;
  onLoadFlowIntoExploration?: (flow: DiscoveredAppFlow, baseUrl: string) => void;
  onOpenProjectEnvironments?: () => void;
  onCompleteAndClose?: () => void;
}

type ResultsTab = 'flows' | 'pages' | 'questions';

const LOCATOR_TIER_LABEL: Record<DiscoveryLocatorTier, { label: string; tone: string }> = {
  'data-testid': { label: 'data-testid · Best', tone: 'text-emerald-700 font-semibold' },
  role: { label: 'getByRole · High', tone: 'text-blue-700 font-semibold' },
  label: { label: 'getByLabel · High', tone: 'text-indigo-700 font-medium' },
  placeholder: { label: 'Placeholder · Med', tone: 'text-amber-700 font-medium' },
  'semantic-css': { label: 'Semantic CSS', tone: 'text-slate-600 font-medium' },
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

export function AutonomousDiscoverPanel({
  project,
  nextReqSequenceStart = 1,
  compact = false,
  onUpdateAppDiscovery,
  onSaveRememberedRuleToTestData,
  onPromoteRequirements,
  onLoadFlowIntoExploration,
  onOpenProjectEnvironments,
  onCompleteAndClose,
}: AutonomousDiscoverPanelProps) {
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
  const [showAdvancedScope, setShowAdvancedScope] = useState(false);

  // Role & Test Data context
  const [selectedTestDataId, setSelectedTestDataId] = useState<string>('');
  const [roleHint, setRoleHint] = useState('');
  const [focusNotes, setFocusNotes] = useState('');

  // Execution state
  const [isCrawling, setIsCrawling] = useState(false);
  const [crawlError, setCrawlError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [resultsTab, setResultsTab] = useState<ResultsTab>('flows');
  const [selectedFlowIds, setSelectedFlowIds] = useState<string[]>([]);
  const [copiedSelector, setCopiedSelector] = useState<string | null>(null);

  // Question answering state
  const [answerDrafts, setAnswerDrafts] = useState<Record<string, string>>({});
  const [rememberDrafts, setRememberDrafts] = useState<Record<string, boolean>>({});
  const [resumingQuestionId, setResumingQuestionId] = useState<string | null>(null);

  const testDataSets = project.testDataSets ?? [];
  const pendingQuestions = useMemo(
    () => discoveryState.questions.filter((q) => q.status === 'pending'),
    [discoveryState.questions],
  );

  const selectedDataset = useMemo(
    () => testDataSets.find((d) => d.id === selectedTestDataId) ?? null,
    [testDataSets, selectedTestDataId],
  );

  // Sync default selected flows when new flows arrive
  useEffect(() => {
    if (discoveryState.flows.length > 0 && selectedFlowIds.length === 0) {
      setSelectedFlowIds(
        discoveryState.flows.filter((f) => !f.promotedRequirementId).map((f) => f.id),
      );
    }
  }, [discoveryState.flows, selectedFlowIds.length]);

  const handleAddExcludePattern = () => {
    const clean = newExcludeInput.trim();
    if (!clean) return;
    if (!excludePatterns.includes(clean)) {
      const next = [...excludePatterns, clean];
      setExcludePatterns(next);
      onUpdateAppDiscovery({
        ...discoveryState,
        scope: {
          maxPages,
          maxDepth,
          skipDiscoveredByDefault,
          deltaOnly,
          excludePatterns: next,
        },
      });
    }
    setNewExcludeInput('');
  };

  const handleRemoveExcludePattern = (pattern: string) => {
    const next = excludePatterns.filter((p) => p !== pattern);
    setExcludePatterns(next);
    onUpdateAppDiscovery({
      ...discoveryState,
      scope: {
        maxPages,
        maxDepth,
        skipDiscoveredByDefault,
        deltaOnly,
        excludePatterns: next,
      },
    });
  };

  const handleStartAutonomousDiscovery = async () => {
    if (!hasConfiguredEnvironments || !activeEnv) {
      setCrawlError(
        'Configure at least one project environment URL (Dev, QA, or Live) before running autonomous discovery.',
      );
      return;
    }
    setCrawlError(null);
    setStatusNotice(null);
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

      const nextState: ProjectAppDiscoveryState = {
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
      };

      onUpdateAppDiscovery(nextState);
      setSelectedFlowIds(mergedFlows.filter((f) => !f.promotedRequirementId).map((f) => f.id));

      const newPendingCount = mergedQuestions.filter((q) => q.status === 'pending').length;
      setStatusNotice(
        `${response.crawlSummary}${
          newPendingCount > 0
            ? ` · ${newPendingCount} branch${newPendingCount === 1 ? '' : 'es'} parked in Agent Questions while other routes finished.`
            : ''
        }`,
      );
      if (mergedFlows.length > 0) {
        setResultsTab('flows');
      } else if (newPendingCount > 0) {
        setResultsTab('questions');
      } else {
        setResultsTab('pages');
      }
    } catch (err) {
      setCrawlError(
        err instanceof Error ? err.message : 'Autonomous discovery run failed.',
      );
    } finally {
      setIsCrawling(false);
    }
  };

  const handleAnswerAndResume = async (question: DiscoveryAgentQuestion, overrideAnswer?: string) => {
    const answerText = (overrideAnswer ?? answerDrafts[question.id] ?? '').trim();
    if (!answerText) return;
    if (!activeEnv) return;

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
      setStatusNotice(
        `${resumeRes.resumeSummary}${shouldRemember ? ' · Answer saved to project Test Data.' : ''}`,
      );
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
    const updatedQuestions = discoveryState.questions.map((q) =>
      q.id === questionId
        ? { ...q, status: 'dismissed' as const, answeredAt: new Date().toISOString() }
        : q,
    );
    const updatedPages = targetQ
      ? discoveryState.pages.map((p) =>
          p.routePattern === targetQ.routePattern && p.branchStatus === 'Needs Input'
            ? { ...p, branchStatus: 'Skipped' as const }
            : p,
        )
      : discoveryState.pages;

    onUpdateAppDiscovery({
      ...discoveryState,
      pages: updatedPages,
      questions: updatedQuestions,
    });
  };

  const handleToggleSkipPage = (pageId: string) => {
    const updatedPages = discoveryState.pages.map((p) =>
      p.id === pageId ? { ...p, skipByDefault: !p.skipByDefault } : p,
    );
    onUpdateAppDiscovery({
      ...discoveryState,
      pages: updatedPages,
    });
  };

  const handlePromoteSelectedFlows = (alsoGenerateTestCases: boolean) => {
    if (!onPromoteRequirements) return;
    const chosen = discoveryState.flows.filter((f) => selectedFlowIds.includes(f.id));
    if (chosen.length === 0) return;

    const reqIdByFlowId = new Map<string, string>();
    const createdReqs: ProjectRequirement[] = chosen.map((flow, idx) => {
      const reqId = `REQ-${String(nextReqSequenceStart + idx).padStart(3, '0')}`;
      reqIdByFlowId.set(flow.id, reqId);
      return convertFlowToRequirement({
        flow,
        reqId,
        environmentName: activeEnv?.name ?? discoveryState.lastEnvironmentName ?? 'QA',
        baseUrl: targetUrl,
      });
    });

    const updatedFlows = discoveryState.flows.map((f) =>
      reqIdByFlowId.has(f.id) ? { ...f, promotedRequirementId: reqIdByFlowId.get(f.id) } : f,
    );
    onUpdateAppDiscovery({
      ...discoveryState,
      flows: updatedFlows,
    });
    onPromoteRequirements(createdReqs, {
      alsoGenerateTestCases,
      sourceLabel: 'Autonomous App Discovery',
    });
    setSelectedFlowIds([]);
    if (onCompleteAndClose) {
      onCompleteAndClose();
    }
  };

  const handleCopySelector = (selector: string) => {
    navigator.clipboard?.writeText(selector).catch(() => {});
    setCopiedSelector(selector);
    window.setTimeout(() => setCopiedSelector(null), 1500);
  };

  const discoveredPagesCount = discoveryState.pages.filter(
    (p) => p.branchStatus === 'Discovered',
  ).length;
  const totalLocatorsCount = discoveryState.pages.reduce((sum, p) => sum + p.locators.length, 0);

  return (
    <div className="space-y-4">
      {crawlError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700"
        >
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{crawlError}</span>
          </div>
          {hasConfiguredEnvironments && !isCrawling && (
            <button
              type="button"
              onClick={handleStartAutonomousDiscovery}
              className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-white px-2.5 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="h-3 w-3" />
              <span>Retry</span>
            </button>
          )}
        </div>
      )}

      {statusNotice && (
        <div className="flex items-start gap-2 rounded-md border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-800">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
          <span>{statusNotice}</span>
        </div>
      )}

      {/* Setup & Scope Bar */}
      <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
            <Compass className="h-3.5 w-3.5 text-blue-700 shrink-0" />
            <span>Autonomous AI App Discover (Playwright MCP Graph)</span>
          </div>
          <div className="flex items-center gap-3 text-[11px] text-slate-500 tabular-nums">
            <span>{discoveredPagesCount} routes mapped</span>
            <span>·</span>
            <span>{totalLocatorsCount} locators</span>
            {pendingQuestions.length > 0 && (
              <>
                <span>·</span>
                <button
                  type="button"
                  onClick={() => setResultsTab('questions')}
                  className="inline-flex items-center gap-1 font-semibold text-amber-700 hover:underline"
                >
                  <HelpCircle className="h-3 w-3" />
                  <span>{pendingQuestions.length} Agent Question{pendingQuestions.length === 1 ? '' : 's'}</span>
                </button>
              </>
            )}
          </div>
        </div>

        {!hasConfiguredEnvironments ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3.5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                  <AlertCircle className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                  <span>No project environments configured for {project.name}</span>
                </div>
                <p className="text-[11px] leading-relaxed text-amber-800/90">
                  Autonomous Discovery crawls from your project-level Dev, QA, or Live URL. Add at
                  least one environment URL in Project Settings to begin mapping routes and locators.
                </p>
              </div>
              {onOpenProjectEnvironments && (
                <button
                  type="button"
                  onClick={onOpenProjectEnvironments}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
                >
                  <Settings2 className="h-3.5 w-3.5" />
                  <span>Configure Environments</span>
                </button>
              )}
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
                  {onOpenProjectEnvironments && (
                    <button
                      type="button"
                      onClick={onOpenProjectEnvironments}
                      className="text-[11px] font-medium text-blue-700 hover:underline whitespace-nowrap"
                    >
                      Edit URLs
                    </button>
                  )}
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
                  onChange={(e) => setMaxPages(Math.max(1, Math.min(10, Number(e.target.value) || 1)))}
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
                  onChange={(e) => setMaxDepth(Math.max(1, Math.min(3, Number(e.target.value) || 1)))}
                  disabled={isCrawling}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums"
                />
              </div>
            </div>

            {isSafeMode && (
              <div className="flex items-start gap-2 rounded-md border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-800">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
                <span>
                  <strong>Safe Mode enforced ({activeEnv?.name}):</strong> Read-only crawling. Any
                  destructive mutation (Delete, Cancel Subscription, Pay Now) is automatically
                  parked in Agent Questions for explicit confirmation.
                </span>
              </div>
            )}

            {/* Role / Credentials + Scope Checkboxes */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
              <div className="sm:col-span-4">
                <label className="block text-[11px] font-semibold text-slate-600">
                  Credentials from Test Data <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <select
                  value={selectedTestDataId}
                  onChange={(e) => setSelectedTestDataId(e.target.value)}
                  disabled={isCrawling}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-blue-600 focus:outline-none"
                >
                  <option value="">No Test Data attached (ask if auth wall hit)</option>
                  {testDataSets.map((ds) => (
                    <option key={ds.id} value={ds.id}>
                      {ds.title} ({ds.recordCount} records)
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-4">
                <label className="block text-[11px] font-semibold text-slate-600">
                  Role / Account Hint <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  type="text"
                  value={roleHint}
                  onChange={(e) => setRoleHint(e.target.value)}
                  placeholder="e.g. Standard Buyer, Organizer, Admin"
                  disabled={isCrawling}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div className="sm:col-span-4">
                <label className="block text-[11px] font-semibold text-slate-600">
                  Discovery Focus <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  type="text"
                  value={focusNotes}
                  onChange={(e) => setFocusNotes(e.target.value)}
                  placeholder="e.g. Checkout, Login & Dashboard nav"
                  disabled={isCrawling}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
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
                  onClick={() => setShowAdvancedScope((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  <Filter className="h-3 w-3" />
                  <span>Exclude rules ({excludePatterns.length})</span>
                </button>
              </div>

              <button
                type="button"
                onClick={handleStartAutonomousDiscovery}
                disabled={isCrawling}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {isCrawling ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Crawling App Graph &amp; Locators...</span>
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

            {showAdvancedScope && (
              <div className="rounded-md border border-slate-200 bg-white p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-700">
                    Excluded Routes &amp; Destructive Action Keywords
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Skipped automatically unless explicitly approved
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
                    placeholder="Add route glob or keyword (e.g. /settings/danger/* or refund)"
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

      {/* Results & Human-in-the-Loop Question Queue */}
      {(discoveryState.pages.length > 0 ||
        discoveryState.flows.length > 0 ||
        discoveryState.questions.length > 0) && (
        <div className="space-y-3">
          {/* Segmented Results Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-2">
            <div className="flex items-center gap-5 text-xs">
              <button
                type="button"
                onClick={() => setResultsTab('flows')}
                className={`inline-flex items-center gap-1.5 border-b-2 pb-2 -mb-2.5 transition-colors whitespace-nowrap ${
                  resultsTab === 'flows'
                    ? 'border-blue-700 font-semibold text-blue-700'
                    : 'border-transparent font-medium text-slate-600 hover:text-slate-900'
                }`}
              >
                <Route className="h-3.5 w-3.5" />
                <span>Discovered Flows ({discoveryState.flows.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setResultsTab('pages')}
                className={`inline-flex items-center gap-1.5 border-b-2 pb-2 -mb-2.5 transition-colors whitespace-nowrap ${
                  resultsTab === 'pages'
                    ? 'border-blue-700 font-semibold text-blue-700'
                    : 'border-transparent font-medium text-slate-600 hover:text-slate-900'
                }`}
              >
                <MapIcon className="h-3.5 w-3.5" />
                <span>App Map &amp; Locators ({discoveryState.pages.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setResultsTab('questions')}
                className={`inline-flex items-center gap-1.5 border-b-2 pb-2 -mb-2.5 transition-colors whitespace-nowrap ${
                  resultsTab === 'questions'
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

            {resultsTab === 'flows' && onPromoteRequirements && discoveryState.flows.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={selectedFlowIds.length === 0}
                  onClick={() => handlePromoteSelectedFlows(false)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap"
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
                  onClick={() => handlePromoteSelectedFlows(true)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-45 whitespace-nowrap"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Promote &amp; Generate Cases</span>
                </button>
              </div>
            )}
          </div>

          {/* Inline Non-Blocking Banner if Questions Pending while on another tab */}
          {resultsTab !== 'questions' && pendingQuestions.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs">
              <div className="flex items-center gap-2 text-amber-900">
                <HelpCircle className="h-4 w-4 text-amber-700 shrink-0" />
                <span>
                  <strong>
                    {pendingQuestions.length} parked branch
                    {pendingQuestions.length === 1 ? '' : 'es'} need your input
                  </strong>{' '}
                  (other accessible routes finished automatically). Answer to unlock gated flows.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setResultsTab('questions')}
                className="inline-flex items-center gap-1 font-semibold text-amber-900 hover:underline whitespace-nowrap"
              >
                <span>Open Agent Questions</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* TAB 1: Discovered Flows */}
          {resultsTab === 'flows' && (
            <div className={`space-y-3 ${compact ? 'max-h-[42vh] overflow-y-auto pr-1' : ''}`}>
              {discoveryState.flows.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500">
                  No screen-to-screen flows mapped yet. Start Autonomous Discovery or answer parked
                  Agent Questions to unlock gated flows.
                </p>
              ) : (
                discoveryState.flows.map((flow) => {
                  const isChecked = selectedFlowIds.includes(flow.id);
                  return (
                    <div
                      key={flow.id}
                      className={`rounded-lg border p-3.5 space-y-2.5 transition-colors ${
                        isChecked
                          ? 'border-blue-200 bg-blue-50/20'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5 min-w-0">
                          {onPromoteRequirements && (
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={(e) => {
                                setSelectedFlowIds((prev) =>
                                  e.target.checked
                                    ? [...prev, flow.id]
                                    : prev.filter((id) => id !== flow.id),
                                );
                              }}
                              aria-label={`Select ${flow.title}`}
                              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-700"
                            />
                          )}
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
                                <span className="font-mono text-[11px] font-semibold text-emerald-700">
                                  Promoted ({flow.promotedRequirementId})
                                </span>
                              )}
                            </div>
                            <p className="mt-1 text-xs leading-relaxed text-slate-600">
                              {flow.description}
                            </p>
                          </div>
                        </div>

                        {onLoadFlowIntoExploration && (
                          <button
                            type="button"
                            onClick={() => onLoadFlowIntoExploration(flow, targetUrl)}
                            className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-white px-2.5 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-50 whitespace-nowrap shrink-0"
                          >
                            <Play className="h-3 w-3" />
                            <span>Load into Exploration</span>
                          </button>
                        )}
                      </div>

                      {/* Flow Transition Chain */}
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
                          States observed:{' '}
                          <span className="text-slate-700">
                            {flow.observedStates.join(', ')}
                          </span>
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* TAB 2: App Map & Locator Inventory */}
          {resultsTab === 'pages' && (
            <div className={`space-y-3 ${compact ? 'max-h-[42vh] overflow-y-auto pr-1' : ''}`}>
              {discoveryState.pages.map((page) => (
                <div
                  key={page.id}
                  className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-2.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <Globe className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        <span className="font-mono font-semibold text-slate-900">
                          {page.routePattern}
                        </span>
                        <span className="text-slate-700 font-medium">{page.title}</span>
                        <span className={`text-[11px] ${getBranchTone(page.branchStatus)}`}>
                          {page.branchStatus}
                        </span>
                        <span className="text-[11px] text-slate-400">
                          {page.moduleName} · depth {page.depth}
                        </span>
                      </div>
                      {page.notes && (
                        <p className="mt-1 text-[11px] text-slate-500">{page.notes}</p>
                      )}
                    </div>

                    <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer whitespace-nowrap">
                      <input
                        type="checkbox"
                        checked={page.skipByDefault}
                        onChange={() => handleToggleSkipPage(page.id)}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                      />
                      <span>Skip in future runs</span>
                    </label>
                  </div>

                  {/* Functional Groups */}
                  {page.functions.length > 0 && (
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600">
                      {page.functions.map((fn, fIdx) => (
                        <span key={fIdx} className="inline-flex items-center gap-1">
                          <Layers className="h-3 w-3 text-slate-400" />
                          <strong className="text-slate-800">{fn.name}</strong>
                          <span className="text-slate-400">({fn.region})</span>
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Prioritized Resilient Locators */}
                  {page.locators.length > 0 && (
                    <div className="divide-y divide-slate-100 rounded-md border border-slate-100 bg-slate-50/50">
                      {page.locators.slice(0, 8).map((loc) => {
                        const tierMeta = LOCATOR_TIER_LABEL[loc.tier] ?? LOCATOR_TIER_LABEL['semantic-css'];
                        return (
                          <div
                            key={loc.id}
                            className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 text-[11px]"
                          >
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              <span className={tierMeta.tone}>{tierMeta.label}</span>
                              <span className="font-medium text-slate-800">{loc.label}</span>
                              <code className="truncate font-mono text-[10px] text-slate-600">
                                {loc.selector}
                              </code>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleCopySelector(loc.selector)}
                              className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500 hover:text-blue-700 shrink-0"
                            >
                              {copiedSelector === loc.selector ? (
                                <>
                                  <Check className="h-3 w-3 text-emerald-700" />
                                  <span className="text-emerald-700">Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3 w-3" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* TAB 3: Non-Blocking Human-in-the-Loop Agent Questions */}
          {resultsTab === 'questions' && (
            <div className={`space-y-3 ${compact ? 'max-h-[42vh] overflow-y-auto pr-1' : ''}`}>
              {discoveryState.questions.length === 0 ? (
                <div className="rounded-lg border border-slate-200 bg-slate-50/50 px-4 py-6 text-center text-xs text-slate-500">
                  No pending agent questions. All reachable branches were mapped cleanly.
                </div>
              ) : (
                discoveryState.questions.map((q) => {
                  const meta = QUESTION_CATEGORY_META[q.category] ?? QUESTION_CATEGORY_META['business-rule'];
                  const Icon = meta.icon;
                  const draftAnswer = answerDrafts[q.id] ?? '';
                  const rememberChecked = rememberDrafts[q.id] ?? true;
                  const isResuming = resumingQuestionId === q.id;

                  return (
                    <div
                      key={q.id}
                      className={`rounded-lg border p-4 space-y-3 ${
                        q.status === 'pending'
                          ? 'border-amber-200 bg-amber-50/25'
                          : 'border-slate-200 bg-slate-50/60'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-0.5">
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
                          <p className="text-xs font-semibold text-slate-900 pt-1">{q.question}</p>
                          <p className="text-[11px] text-slate-600">{q.rationale}</p>
                        </div>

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
                      </div>

                      {q.status === 'pending' ? (
                        <div className="space-y-2.5">
                          {/* Quick-Reply Choices */}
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
                              placeholder="Type credentials hint, test input, business rule, or choose a quick option above..."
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
                              Remember for this project (saves to Test Data for future discovery
                              &amp; Playwright runs)
                            </span>
                          </label>
                        </div>
                      ) : (
                        q.answer && (
                          <div className="text-[11px] text-slate-600">
                            <span className="font-semibold text-slate-700">Answer:</span> {q.answer}
                            {q.rememberedToProject && (
                              <span className="ml-2 font-medium text-emerald-700">
                                · Saved to project Test Data
                              </span>
                            )}
                          </div>
                        )
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

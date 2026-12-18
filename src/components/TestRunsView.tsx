import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bug,
  Check,
  Download,
  Loader2,
  MessageSquare,
  Play,
  Plus,
  Search,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { executePlaywrightWithAI } from '../services/qaAgentApi';
import {
  CATEGORY_META,
  STEP_EXECUTION_STATUSES,
  formatExecutionMode,
  formatExecutionSource,
  type AutomationBrowser,
  type AutomationRunRecord,
  type BugReport,
  type ExecutionStatus,
  type QAProject,
  type RunEnvironment,
  type SelfHealEvent,
  type StepExecutionResult,
  type StepExecutionStatus,
  type TestCaseRef,
  type TestPlan,
  type TestRun,
  type TestRunEntry,
} from '../types/qa';
import {
  upsertFailureBugs,
  type IncomingBugFailureDraft,
} from '../utils/bugDeduplication';
import {
  exportTestRunToCsv,
  slugifyFilename,
  triggerFileDownload,
} from '../utils/exportSuite';
import { BugReportModal, type BugDraftContext } from './BugReportModal';

interface TestRunsViewProps {
  project: QAProject;
  activeRunId: string | null;
  onSelectRun: (runId: string | null) => void;
  initialCreateFromPlan?: TestPlan | null;
  initialCreateRefs?: TestCaseRef[] | null;
  initialCreateName?: string;
  initialOpenCreate?: boolean;
  onClearInitialCreate: () => void;
  onCreateRun: (run: TestRun) => void;
  onUpdateRun: (run: TestRun) => void;
  onDeleteRun: (runId: string) => void;
  onCreateBug?: (bug: BugReport) => void;
  onOpenBug?: (bugId: string) => void;
  onOpenCycles?: () => void;
  onSyncPlaywrightExecution?: (payload: {
    run: TestRun;
    automationRun: AutomationRunRecord;
    healEvents: SelfHealEvent[];
    draftedBugs: BugReport[];
    updatedBugs?: BugReport[];
    mergedBugs?: BugReport[];
    summary: string;
  }) => void;
  onOpenAppDiscovery?: (openSetup?: boolean) => void;
  onOpenGenerator: () => void;
}

const RUN_STATUSES: ExecutionStatus[] = ['Not Run', 'Pass', 'Fail', 'Blocked', 'Retest'];
const ENVIRONMENTS: RunEnvironment[] = ['QA', 'Staging', 'UAT', 'Production'];

function refKey(ref: TestCaseRef): string {
  return `${ref.suiteId}::${ref.testCaseId}`;
}

function getStatusColor(status: ExecutionStatus): string {
  switch (status) {
    case 'Pass':
      return 'text-emerald-700 font-semibold';
    case 'Fail':
      return 'text-red-700 font-semibold';
    case 'Blocked':
    case 'Retest':
      return 'text-amber-700 font-semibold';
    default:
      return 'text-slate-500';
  }
}

function getStatusButtonClass(status: ExecutionStatus, active: boolean): string {
  if (!active) return 'text-slate-600 hover:text-slate-900 hover:bg-white/70';
  switch (status) {
    case 'Pass':
      return 'bg-white text-emerald-700 font-semibold shadow-xs';
    case 'Fail':
      return 'bg-white text-red-700 font-semibold shadow-xs';
    case 'Blocked':
    case 'Retest':
      return 'bg-white text-amber-700 font-semibold shadow-xs';
    default:
      return 'bg-white text-slate-900 font-semibold shadow-xs';
  }
}

function getStepStatus(entry: TestRunEntry, stepIdx: number): StepExecutionStatus {
  const explicit = entry.stepResults?.[stepIdx]?.status;
  if (explicit) return explicit;
  return entry.completedSteps.includes(stepIdx) ? 'Pass' : 'Not Run';
}

function getStepActualResult(entry: TestRunEntry, stepIdx: number): string {
  return entry.stepResults?.[stepIdx]?.actualResult ?? '';
}

function getStepSelectClass(status: StepExecutionStatus): string {
  switch (status) {
    case 'Pass':
      return 'border-emerald-300 bg-emerald-50/70 text-emerald-800 font-semibold';
    case 'Fail':
      return 'border-red-300 bg-red-50/70 text-red-800 font-semibold';
    case 'Blocked':
    case 'Retest':
      return 'border-amber-300 bg-amber-50/70 text-amber-800 font-semibold';
    case 'N/A':
    case 'Skipped':
      return 'border-slate-300 bg-slate-100 text-slate-600 font-medium';
    default:
      return 'border-slate-300 bg-white text-slate-600';
  }
}

function getStepIndexBadgeClass(status: StepExecutionStatus): string {
  switch (status) {
    case 'Pass':
      return 'border-emerald-600 bg-emerald-600 text-white';
    case 'Fail':
      return 'border-red-600 bg-red-600 text-white';
    case 'Blocked':
    case 'Retest':
      return 'border-amber-500 bg-amber-50 text-amber-800 font-semibold';
    case 'N/A':
    case 'Skipped':
      return 'border-slate-300 bg-slate-100 text-slate-500';
    default:
      return 'border-slate-300 bg-white text-slate-500';
  }
}

function summarizeSteps(entry: TestRunEntry, totalSteps: number) {
  const counts: Record<StepExecutionStatus, number> = {
    'Not Run': 0,
    Pass: 0,
    Fail: 0,
    Blocked: 0,
    Retest: 0,
    'N/A': 0,
    Skipped: 0,
  };
  for (let i = 0; i < totalSteps; i += 1) {
    counts[getStepStatus(entry, i)] += 1;
  }
  const executed = totalSteps - counts['Not Run'];
  let suggestedVerdict: ExecutionStatus | null = null;
  if (counts.Fail > 0) {
    suggestedVerdict = 'Fail';
  } else if (counts.Blocked > 0) {
    suggestedVerdict = 'Blocked';
  } else if (counts.Retest > 0) {
    suggestedVerdict = 'Retest';
  } else if (totalSteps > 0 && counts['Not Run'] === 0 && counts.Pass > 0) {
    suggestedVerdict = 'Pass';
  }
  return { counts, executed, totalSteps, suggestedVerdict };
}

export function TestRunsView({
  project,
  activeRunId,
  onSelectRun,
  initialCreateFromPlan,
  initialCreateRefs,
  initialCreateName,
  initialOpenCreate,
  onClearInitialCreate,
  onCreateRun,
  onUpdateRun,
  onDeleteRun,
  onCreateBug,
  onOpenBug,
  onOpenCycles,
  onSyncPlaywrightExecution,
  onOpenAppDiscovery,
  onOpenGenerator,
}: TestRunsViewProps) {
  const [selectedEntryKey, setSelectedEntryKey] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | ExecutionStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedStepNoteKey, setExpandedStepNoteKey] = useState<string | null>(null);

  // AI Playwright Execution Modal state
  const [pwModalOpen, setPwModalOpen] = useState(false);
  const [pwScope, setPwScope] = useState<'all' | 'remaining' | 'selected'>('remaining');
  const [pwBrowser, setPwBrowser] = useState<AutomationBrowser>('Chromium');
  const [pwEnvId, setPwEnvId] = useState<string>(
    () =>
      project.automationWorkspace?.activeEnvironmentId ||
      project.automationWorkspace?.environments[0]?.id ||
      '',
  );
  const [pwSelfHeal, setPwSelfHeal] = useState<boolean>(
    () => project.automationWorkspace?.autoSelfHeal ?? true,
  );
  const [pwUseAppMap, setPwUseAppMap] = useState<boolean>(true);
  const [pwAutoDraftBugs, setPwAutoDraftBugs] = useState(true);

  const discoveredAppPages = useMemo(
    () =>
      (project.appDiscovery?.pages ?? []).filter(
        (p) => p.branchStatus !== 'Excluded' && p.branchStatus !== 'Skipped',
      ),
    [project.appDiscovery?.pages],
  );
  const discoveredLocatorTotal = useMemo(
    () => discoveredAppPages.reduce((sum, p) => sum + p.locators.length, 0),
    [discoveredAppPages],
  );
  const [isRunningPw, setIsRunningPw] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSummaryBanner, setPwSummaryBanner] = useState<string | null>(null);

  // Inline Bug Report Modal state & Auto-AI Bug trigger on Manual Fail
  const [autoAiBugOnFail, setAutoAiBugOnFail] = useState(true);
  const [bugModalState, setBugModalState] = useState<{
    open: boolean;
    context: BugDraftContext | null;
    autoDraft: boolean;
  }>({ open: false, context: null, autoDraft: true });

  // Create Run Modal state
  const [createOpen, setCreateOpen] = useState(
    Boolean(initialOpenCreate || initialCreateFromPlan || initialCreateRefs),
  );
  const [runName, setRunName] = useState(
    initialCreateName ||
      (initialCreateFromPlan
        ? `${initialCreateFromPlan.name} — Run`
        : `${project.releaseVersion} Manual Test Run`),
  );
  const [linkedPlanId, setLinkedPlanId] = useState<string>(initialCreateFromPlan?.id || '');
  const [environment, setEnvironment] = useState<RunEnvironment>('Staging');
  const [buildVersion, setBuildVersion] = useState(`${project.releaseVersion}-rc1`);
  const [assignee, setAssignee] = useState('QA Engineer');
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => {
    if (initialCreateFromPlan) {
      return new Set(initialCreateFromPlan.testCaseRefs.map(refKey));
    }
    if (initialCreateRefs) {
      return new Set(initialCreateRefs.map(refKey));
    }
    const all = new Set<string>();
    project.suites.forEach((s) =>
      s.testCases.forEach((tc) => all.add(refKey({ suiteId: s.id, testCaseId: tc.id }))),
    );
    return all;
  });
  const [formError, setFormError] = useState<string | null>(null);

  const totalProjectCases = useMemo(
    () => project.suites.reduce((sum, s) => sum + s.testCases.length, 0),
    [project.suites],
  );

  const activeRun = useMemo(
    () => project.testRuns.find((r) => r.id === activeRunId) ?? project.testRuns[0] ?? null,
    [project.testRuns, activeRunId],
  );

  const nextRunId = useMemo(() => {
    let maxNum = project.testRuns.length;
    for (const r of project.testRuns) {
      const m = r.id.match(/(\d+)$/);
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    }
    return `TR-${String(maxNum + 1).padStart(3, '0')}`;
  }, [project.testRuns]);

  const resolvedEntries = useMemo(() => {
    if (!activeRun) return [];
    return activeRun.entries
      .map((entry) => {
        const suite = project.suites.find((s) => s.id === entry.suiteId);
        const tc = suite?.testCases.find((c) => c.id === entry.testCaseId);
        return suite && tc ? { entry, suite, tc, key: refKey(entry) } : null;
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
  }, [activeRun, project.suites]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return resolvedEntries.filter(({ entry, tc, suite }) => {
      if (statusFilter !== 'all' && entry.status !== statusFilter) return false;
      if (!q) return true;
      return (
        tc.id.toLowerCase().includes(q) ||
        tc.title.toLowerCase().includes(q) ||
        suite.suiteTitle.toLowerCase().includes(q) ||
        entry.defectId.toLowerCase().includes(q)
      );
    });
  }, [resolvedEntries, statusFilter, searchQuery]);

  const selectedItem = useMemo(
    () => resolvedEntries.find((item) => item.key === selectedEntryKey) ?? resolvedEntries[0] ?? null,
    [resolvedEntries, selectedEntryKey],
  );

  const runStats = useMemo(() => {
    const counts = { Pass: 0, Fail: 0, Blocked: 0, Retest: 0, 'Not Run': 0 };
    resolvedEntries.forEach(({ entry }) => {
      counts[entry.status] += 1;
    });
    const total = resolvedEntries.length;
    const executed = total - counts['Not Run'];
    const pct = total > 0 ? Math.round((executed / total) * 100) : 0;
    return { counts, total, executed, pct };
  }, [resolvedEntries]);

  const openCreateModal = () => {
    setRunName(`${project.releaseVersion} QA Verification Run`);
    setLinkedPlanId(project.testPlans[0]?.id || '');
    setEnvironment('Staging');
    setBuildVersion(`${project.releaseVersion}-rc1`);
    setAssignee('QA Engineer');
    const sourceRefs = project.testPlans[0]
      ? project.testPlans[0].testCaseRefs
      : project.suites.flatMap((s) =>
          s.testCases.map((tc) => ({ suiteId: s.id, testCaseId: tc.id })),
        );
    setSelectedKeys(new Set(sourceRefs.map(refKey)));
    setFormError(null);
    setCreateOpen(true);
  };

  const closeCreateModal = () => {
    setCreateOpen(false);
    onClearInitialCreate();
  };

  const handlePlanChange = (planId: string) => {
    setLinkedPlanId(planId);
    if (!planId) return;
    const plan = project.testPlans.find((p) => p.id === planId);
    if (plan) {
      setSelectedKeys(new Set(plan.testCaseRefs.map(refKey)));
    }
  };

  const toggleKey = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleCreateSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (runName.trim().length < 2) {
      setFormError('Enter a name for this test run.');
      return;
    }
    if (selectedKeys.size === 0) {
      setFormError('Select at least one test case to execute in this run.');
      return;
    }

    const entries: TestRunEntry[] = [];
    project.suites.forEach((s) => {
      s.testCases.forEach((tc) => {
        const key = refKey({ suiteId: s.id, testCaseId: tc.id });
        if (selectedKeys.has(key)) {
          entries.push({
            suiteId: s.id,
            testCaseId: tc.id,
            status: 'Not Run',
            actualResult: '',
            defectId: '',
            notes: '',
            completedSteps: [],
          });
        }
      });
    });

    const now = new Date().toISOString();
    const newRun: TestRun = {
      id: nextRunId,
      name: runName.trim(),
      planId: linkedPlanId || undefined,
      environment,
      buildVersion: buildVersion.trim() || project.releaseVersion,
      assignee: assignee.trim() || 'QA Engineer',
      status: 'In Progress',
      createdAt: now,
      updatedAt: now,
      entries,
    };

    onCreateRun(newRun);
    onSelectRun(newRun.id);
    if (entries[0]) {
      setSelectedEntryKey(refKey(entries[0]));
    }
    closeCreateModal();
  };

  const updateEntry = (suiteId: string, testCaseId: string, patch: Partial<TestRunEntry>) => {
    if (!activeRun) return;
    const now = new Date().toISOString();
    const updatedEntries = activeRun.entries.map((entry) => {
      if (entry.suiteId !== suiteId || entry.testCaseId !== testCaseId) return entry;
      const nextStatus = patch.status ?? entry.status;
      return {
        ...entry,
        ...patch,
        executionSource:
          patch.executionSource ??
          (patch.status && patch.status !== 'Not Run'
            ? entry.executionSource || 'Manual'
            : entry.executionSource),
        executedAt:
          nextStatus !== 'Not Run' ? entry.executedAt || now : undefined,
      };
    });

    const allExecuted =
      updatedEntries.length > 0 && updatedEntries.every((e) => e.status !== 'Not Run');

    onUpdateRun({
      ...activeRun,
      status: allExecuted ? 'Completed' : 'In Progress',
      updatedAt: now,
      entries: updatedEntries,
    });
  };

  const openBugModalForItem = (
    item: NonNullable<typeof selectedItem>,
    failedStepIdx?: number,
    autoDraft = true,
  ) => {
    if (!activeRun) return;
    const stepText =
      typeof failedStepIdx === 'number' ? item.tc.steps[failedStepIdx] : undefined;
    const stepObserved =
      typeof failedStepIdx === 'number'
        ? getStepActualResult(item.entry, failedStepIdx)
        : '';
    const traceFromLogs = item.entry.automationLogs?.length
      ? item.entry.automationLogs.join('\n')
      : undefined;

    setBugModalState({
      open: true,
      autoDraft,
      context: {
        executionSource: item.entry.executionSource ?? 'Manual',
        environment: activeRun.environment,
        buildVersion: activeRun.buildVersion,
        runId: activeRun.id,
        runName: activeRun.name,
        suiteId: item.suite.id,
        suiteTitle: item.suite.suiteTitle,
        testCaseId: item.tc.id,
        testCaseTitle: item.tc.title,
        priority: item.tc.priority,
        severity: item.tc.severity,
        steps: item.tc.steps,
        expectedResults: item.tc.expectedResults,
        failedStepIndex: failedStepIdx,
        failedStepText: stepText,
        actualResult:
          stepObserved ||
          item.entry.actualResult ||
          (typeof failedStepIdx === 'number'
            ? `Step ${failedStepIdx + 1} failed during execution.`
            : 'Test case failed during execution.'),
        playwrightTrace: traceFromLogs,
        notes: item.entry.notes,
        requirementIds: item.tc.requirementIds,
      },
    });
  };

  const handleRunWithAiPlaywright = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeRun) return;

    const targetItems = resolvedEntries.filter((item) => {
      if (pwScope === 'selected') return item.key === selectedItem?.key;
      if (pwScope === 'remaining') {
        return item.entry.status === 'Not Run' || item.entry.status === 'Fail' || item.entry.status === 'Retest';
      }
      return true;
    });

    if (targetItems.length === 0) {
      setPwError('No test cases match the selected scope. Choose "All Cases in Cycle".');
      return;
    }

    const ws = project.automationWorkspace;
    const envConfig =
      ws?.environments.find((env) => env.id === pwEnvId) ??
      ws?.environments.find((env) => env.id === ws.activeEnvironmentId) ??
      ws?.environments[0];
    const envName = envConfig?.name ?? activeRun.environment;
    const baseUrl = envConfig?.baseUrl ?? 'https://eventhub.rahulshettyacademy.com';
    const viewport = envConfig?.viewport ?? '1440x900';

    setIsRunningPw(true);
    setPwError(null);

    try {
      const discoveredAppMapPayload =
        pwUseAppMap && discoveredAppPages.length > 0
          ? discoveredAppPages.slice(0, 25).map((p) => ({
              routePattern: p.routePattern,
              title: p.title,
              locators: p.locators.slice(0, 12).map((l) => ({
                label: l.label,
                selector: l.selector,
                tier: l.tier,
                region: l.region,
              })),
            }))
          : undefined;

      const response = await executePlaywrightWithAI({
        projectName: project.name,
        runName: activeRun.cycleName || activeRun.name,
        environmentName: envName,
        baseUrl,
        browser: pwBrowser,
        viewport,
        selfHealingEnabled: pwSelfHeal,
        discoveredAppMap: discoveredAppMapPayload,
        cases: targetItems.map((item) => {
          const matchingSpec = ws?.files.find(
            (f) => f.kind === 'spec' && f.linkedTestCaseIds.includes(item.tc.id),
          );
          return {
            suiteId: item.suite.id,
            suiteTitle: item.suite.suiteTitle,
            testCaseId: item.tc.id,
            title: item.tc.title,
            category: item.tc.category,
            priority: item.tc.priority,
            steps: item.tc.steps,
            expectedResults: item.tc.expectedResults,
            testData: item.tc.testData,
            specSnippet: matchingSpec?.content.slice(0, 800),
          };
        }),
      });

      const now = new Date().toISOString();
      const autoRunId = `AUTO-${String((ws?.runs.length ?? 0) + 1).padStart(3, '0')}`;
      const resultMap = new Map(
        response.results.map((r) => [`${r.suiteId}::${r.testCaseId}`, r]),
      );

      const newHealEvents: SelfHealEvent[] = [];
      const incomingBugDrafts: Array<{ key: string; draft: IncomingBugFailureDraft }> = [];

      if (pwAutoDraftBugs) {
        for (const item of targetItems) {
          const pwRes = resultMap.get(item.key);
          if (!pwRes) continue;
          const firstFailedStep = pwRes.stepResults.find((sr) => sr.status === 'Fail');
          const hasFailure = pwRes.status === 'Fail' || Boolean(firstFailedStep);
          if (!hasFailure) continue;

          const failStepIdx =
            typeof pwRes.failedStepIndex === 'number'
              ? pwRes.failedStepIndex
              : firstFailedStep?.stepIndex;
          const failStepText =
            typeof failStepIdx === 'number' ? item.tc.steps[failStepIdx] : undefined;
          const stepExpected =
            typeof failStepIdx === 'number' && item.tc.expectedResults[failStepIdx]
              ? item.tc.expectedResults[failStepIdx]
              : item.tc.expectedResults.join('; ');
          const stepObserved =
            typeof failStepIdx === 'number'
              ? pwRes.stepResults.find((sr) => sr.stepIndex === failStepIdx)?.actualResult
              : undefined;
          const traceText =
            pwRes.playwrightTrace ||
            (pwRes.logs.length > 0 ? pwRes.logs.join('\n') : undefined);
          const domLogLine = pwRes.logs.find((line) =>
            /dom|selector|locator|<[a-z]+|role=|testid/i.test(line),
          );

          incomingBugDrafts.push({
            key: item.key,
            draft: {
              title:
                typeof failStepIdx === 'number'
                  ? `${item.tc.id} Step ${failStepIdx + 1} failed: ${item.tc.title}`
                  : `${item.tc.id} failed in AI Testing: ${item.tc.title}`,
              summary: pwRes.errorMessage || stepObserved || pwRes.actualResult,
              severity: item.tc.severity,
              priority: item.tc.priority,
              executionSource: 'AI Playwright',
              environment: envName,
              buildVersion: activeRun.buildVersion,
              runId: activeRun.id,
              runName: activeRun.name,
              suiteId: item.suite.id,
              suiteTitle: item.suite.suiteTitle,
              testCaseId: item.tc.id,
              testCaseTitle: item.tc.title,
              failedStepIndex: failStepIdx,
              failedStepText: failStepText,
              stepsToReproduce: item.tc.steps.slice(
                0,
                typeof failStepIdx === 'number' ? failStepIdx + 1 : item.tc.steps.length,
              ),
              expectedResult: stepExpected,
              actualResult: stepObserved || pwRes.actualResult,
              suspectedRootCause: pwRes.errorMessage,
              playwrightTrace: traceText,
              domSnippet: domLogLine,
              requirementIds: item.tc.requirementIds,
              assignee: 'Engineering Team',
            },
          });
        }
      }

      const bugMerge = upsertFailureBugs(project.bugs ?? [], incomingBugDrafts, now);

      const updatedEntries: TestRunEntry[] = activeRun.entries.map((entry) => {
        const key = `${entry.suiteId}::${entry.testCaseId}`;
        const pwRes = resultMap.get(key);
        if (!pwRes) return entry;

        const hasFailedStep = pwRes.stepResults.some((sr) => sr.status === 'Fail');
        const mappedStatus: ExecutionStatus =
          pwRes.status === 'Fail' || hasFailedStep
            ? 'Fail'
            : pwRes.status === 'Pass' || pwRes.status === 'Healed'
              ? 'Pass'
              : pwRes.status === 'Blocked'
                ? 'Blocked'
                : 'Fail';

        const stepResultsRecord: Record<number, StepExecutionResult> = {};
        const completedSteps: number[] = [];
        pwRes.stepResults.forEach((sr) => {
          stepResultsRecord[sr.stepIndex] = {
            status: sr.status,
            ...(sr.actualResult ? { actualResult: sr.actualResult } : {}),
          };
          if (sr.status === 'Pass') completedSteps.push(sr.stepIndex);
        });

        let healedNote: string | undefined;
        if (pwRes.status === 'Healed' && pwRes.healedEvent) {
          const healId = `HEAL-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
          newHealEvents.push({
            id: healId,
            runId: autoRunId,
            testCaseId: entry.testCaseId,
            filePath: pwRes.healedEvent.filePath,
            stepDescription: pwRes.healedEvent.stepDescription,
            brokenSelector: pwRes.healedEvent.brokenSelector,
            healedSelector: pwRes.healedEvent.healedSelector,
            fallbackSelectors: pwRes.healedEvent.fallbackSelectors,
            confidence: pwRes.healedEvent.confidence,
            rootCause: pwRes.healedEvent.rootCause,
            status: 'Applied',
            createdAt: now,
          });
          healedNote = `Self-healed selector: ${pwRes.healedEvent.brokenSelector} -> ${pwRes.healedEvent.healedSelector} (${pwRes.healedEvent.confidence}% confidence)`;
        }

        const mergedBugId = bugMerge.bugIdByKey.get(key);
        const linkedBugIds = mergedBugId
          ? Array.from(new Set([...(entry.linkedBugIds ?? []), mergedBugId]))
          : [...(entry.linkedBugIds ?? [])];
        const nextDefectId = mergedBugId ?? entry.defectId;

        return {
          ...entry,
          status: mappedStatus,
          executionSource: 'AI Playwright',
          actualResult: pwRes.actualResult,
          defectId: nextDefectId,
          linkedBugIds,
          completedSteps,
          stepResults: stepResultsRecord,
          durationMs: pwRes.durationMs,
          automationLogs: [
            ...pwRes.logs,
            ...(pwRes.playwrightTrace ? [pwRes.playwrightTrace] : []),
          ],
          healedSelectorNote: healedNote,
          executedAt: now,
        };
      });

      const allExecuted =
        updatedEntries.length > 0 && updatedEntries.every((en) => en.status !== 'Not Run');
      const hasManual = updatedEntries.some((en) => en.executionSource === 'Manual');

      const updatedRun: TestRun = {
        ...activeRun,
        executionMode: hasManual ? 'Hybrid' : 'AI Playwright',
        browser: pwBrowser,
        linkedAutomationRunId: autoRunId,
        status: allExecuted ? 'Completed' : 'In Progress',
        updatedAt: now,
        entries: updatedEntries,
      };

      const totalDurationMs = response.results.reduce((sum, r) => sum + r.durationMs, 0);
      const automationRun: AutomationRunRecord = {
        id: autoRunId,
        name: `${activeRun.cycleName || activeRun.name} (AI Testing)`,
        framework: ws?.framework ?? 'playwright-ts',
        environmentName: envName,
        baseUrl,
        browser: pwBrowser,
        viewport,
        headless: true,
        buildVersion: activeRun.buildVersion,
        triggeredBy: `AI Testing · ${activeRun.id}`,
        selfHealingEnabled: pwSelfHeal,
        startedAt: now,
        completedAt: now,
        totalDurationMs,
        passed: response.results.filter((r) => r.status === 'Pass').length,
        failed: response.results.filter((r) => r.status === 'Fail').length,
        healed: response.results.filter((r) => r.status === 'Healed').length,
        skipped: response.results.filter((r) => r.status === 'Blocked').length,
        results: response.results.map((r) => {
          const item = targetItems.find((i) => i.key === `${r.suiteId}::${r.testCaseId}`);
          return {
            testCaseId: r.testCaseId,
            title: item?.tc.title ?? r.testCaseId,
            moduleName: item?.suite.suiteTitle ?? 'Suite',
            filePath: `specs/${r.testCaseId.toLowerCase()}.spec.ts`,
            status: r.status === 'Blocked' ? 'Skipped' : r.status,
            durationMs: r.durationMs,
            errorMessage: r.errorMessage,
            logs: r.logs,
          };
        }),
      };

      if (onSyncPlaywrightExecution) {
        onSyncPlaywrightExecution({
          run: updatedRun,
          automationRun,
          healEvents: newHealEvents,
          draftedBugs: bugMerge.createdBugs,
          updatedBugs: bugMerge.updatedBugs,
          mergedBugs: bugMerge.mergedBugs,
          summary: response.summary,
        });
      } else {
        onUpdateRun(updatedRun);
      }

      const bugBannerParts: string[] = [];
      if (bugMerge.createdBugs.length > 0) {
        bugBannerParts.push(
          `${bugMerge.createdBugs.length} new bug${bugMerge.createdBugs.length === 1 ? '' : 's'} drafted`,
        );
      }
      if (bugMerge.updatedBugs.length > 0) {
        bugBannerParts.push(
          `${bugMerge.updatedBugs.length} open bug${bugMerge.updatedBugs.length === 1 ? '' : 's'} updated with new run evidence`,
        );
      }
      setPwSummaryBanner(
        `${response.summary}${bugBannerParts.length > 0 ? ` · ${bugBannerParts.join(' & ')} in Bug Reporting.` : ''}`,
      );
      setPwModalOpen(false);
    } catch (err) {
      setPwError(err instanceof Error ? err.message : 'Unable to execute AI test run.');
    } finally {
      setIsRunningPw(false);
    }
  };

  const buildNormalizedStepResults = (
    entry: TestRunEntry,
    totalSteps: number,
  ): Record<number, StepExecutionResult> => {
    const next: Record<number, StepExecutionResult> = {};
    for (let i = 0; i < totalSteps; i += 1) {
      const existing = entry.stepResults?.[i];
      const status = existing?.status ?? (entry.completedSteps.includes(i) ? 'Pass' : 'Not Run');
      if (status !== 'Not Run' || existing?.actualResult) {
        next[i] = {
          status,
          ...(existing?.actualResult ? { actualResult: existing.actualResult } : {}),
        };
      }
    }
    return next;
  };

  const updateStepStatus = (
    item: NonNullable<typeof selectedItem>,
    stepIdx: number,
    nextStatus: StepExecutionStatus,
  ) => {
    const totalSteps = item.tc.steps.length;
    const nextStepResults = buildNormalizedStepResults(item.entry, totalSteps);
    const prevActual = nextStepResults[stepIdx]?.actualResult;

    if (nextStatus === 'Not Run' && !prevActual) {
      delete nextStepResults[stepIdx];
    } else {
      nextStepResults[stepIdx] = {
        status: nextStatus,
        ...(prevActual ? { actualResult: prevActual } : {}),
      };
    }

    const nextCompletedSteps: number[] = [];
    for (let i = 0; i < totalSteps; i += 1) {
      if (nextStepResults[i]?.status === 'Pass') nextCompletedSteps.push(i);
    }

    const draftEntry: TestRunEntry = {
      ...item.entry,
      completedSteps: nextCompletedSteps,
      stepResults: nextStepResults,
    };
    const { suggestedVerdict } = summarizeSteps(draftEntry, totalSteps);

    const patch: Partial<TestRunEntry> = {
      completedSteps: nextCompletedSteps,
      stepResults: nextStepResults,
    };

    if (item.entry.status === 'Not Run' && suggestedVerdict) {
      patch.status = suggestedVerdict;
    }

    updateEntry(item.entry.suiteId, item.entry.testCaseId, patch);

    if (nextStatus === 'Fail' && autoAiBugOnFail) {
      openBugModalForItem(
        {
          ...item,
          entry: { ...item.entry, ...patch },
        },
        stepIdx,
        true,
      );
    }
  };

  const updateStepActualResult = (
    item: NonNullable<typeof selectedItem>,
    stepIdx: number,
    actualResult: string,
  ) => {
    const totalSteps = item.tc.steps.length;
    const nextStepResults = buildNormalizedStepResults(item.entry, totalSteps);
    const currentStatus = getStepStatus(item.entry, stepIdx);

    if (currentStatus === 'Not Run' && !actualResult.trim()) {
      delete nextStepResults[stepIdx];
    } else {
      nextStepResults[stepIdx] = {
        status: currentStatus,
        actualResult,
      };
    }

    updateEntry(item.entry.suiteId, item.entry.testCaseId, {
      stepResults: nextStepResults,
    });
  };

  const setAllStepsStatus = (
    item: NonNullable<typeof selectedItem>,
    targetStatus: StepExecutionStatus,
  ) => {
    const totalSteps = item.tc.steps.length;
    const nextStepResults: Record<number, StepExecutionResult> = {};
    const nextCompletedSteps: number[] = [];

    for (let i = 0; i < totalSteps; i += 1) {
      const prevActual = item.entry.stepResults?.[i]?.actualResult;
      if (targetStatus !== 'Not Run' || prevActual) {
        nextStepResults[i] = {
          status: targetStatus,
          ...(prevActual ? { actualResult: prevActual } : {}),
        };
      }
      if (targetStatus === 'Pass') nextCompletedSteps.push(i);
    }

    const patch: Partial<TestRunEntry> = {
      completedSteps: nextCompletedSteps,
      stepResults: nextStepResults,
    };

    if (targetStatus === 'Pass' && item.entry.status === 'Not Run') {
      patch.status = 'Pass';
    }

    updateEntry(item.entry.suiteId, item.entry.testCaseId, patch);
  };

  const goToNextCase = () => {
    if (!selectedItem || filteredEntries.length <= 1) return;
    const idx = filteredEntries.findIndex((item) => item.key === selectedItem.key);
    const next = filteredEntries[(idx + 1) % filteredEntries.length];
    if (next) setSelectedEntryKey(next.key);
  };

  const activePlanName = activeRun?.planId
    ? project.testPlans.find((p) => p.id === activeRun.planId)?.name
    : undefined;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      {/* Top Run Selector & Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-6 py-4">
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <h1 className="font-display text-lg font-bold text-slate-900 whitespace-nowrap">
            Test Runs
          </h1>
          {project.testRuns.length > 0 && (
            <select
              aria-label="Select active test run"
              value={activeRun?.id ?? ''}
              onChange={(e) => {
                onSelectRun(e.target.value);
                setSelectedEntryKey(null);
                setPwSummaryBanner(null);
              }}
              className="max-w-xs sm:max-w-md rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-900 focus:border-blue-600 focus:outline-none"
            >
              {project.testRuns.map((run) => (
                <option key={run.id} value={run.id}>
                  {run.id} · {run.cycleName || run.name} ({run.environment})
                </option>
              ))}
            </select>
          )}
          {onOpenCycles && (
            <button
              type="button"
              onClick={onOpenCycles}
              className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
            >
              All Cycles
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {activeRun && (
            <>
              <button
                type="button"
                onClick={() => {
                  setPwError(null);
                  setPwModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
              >
                <Play className="h-3.5 w-3.5" />
                <span>Run with AI</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  triggerFileDownload(
                    `${slugifyFilename(activeRun.name)}-results.csv`,
                    exportTestRunToCsv(project, activeRun),
                    'text/csv;charset=utf-8',
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export CSV</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onDeleteRun(activeRun.id);
                  setSelectedEntryKey(null);
                }}
                aria-label="Delete active test run"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-500 hover:bg-red-50 hover:text-red-700"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </>
          )}
          <button
            type="button"
            disabled={totalProjectCases === 0}
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Cycle</span>
          </button>
        </div>
      </div>

      {!activeRun ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 py-20 text-center">
          <h2 className="font-display text-lg font-bold text-slate-900">
            No test runs started in {project.name}
          </h2>
          <p className="mt-1.5 max-w-md text-sm text-slate-600">
            Launch a Test Run from a Test Plan or existing Test Cases to execute steps, record
            Pass/Fail/Blocked verdicts, and log defects per release build.
          </p>
          {totalProjectCases > 0 ? (
            <button
              type="button"
              onClick={openCreateModal}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
            >
              <Plus className="h-4 w-4" />
              <span>Start First Test Run</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenGenerator}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
            >
              <Plus className="h-4 w-4" />
              <span>Generate Test Cases First</span>
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Run Metadata + Execution Progress Strip */}
          <div className="border-b border-slate-200 bg-slate-50/70 px-6 py-3">
            {pwSummaryBanner && (
              <div className="mb-2.5 flex items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50/70 px-3.5 py-2 text-xs text-blue-950">
                <span>{pwSummaryBanner}</span>
                <button
                  type="button"
                  onClick={() => setPwSummaryBanner(null)}
                  className="text-blue-700 hover:text-blue-900 font-medium whitespace-nowrap"
                >
                  Dismiss
                </button>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                <span className="font-mono font-semibold text-slate-900">{activeRun.id}</span>
                <span aria-hidden="true">·</span>
                <span className="font-medium text-blue-700">
                  {formatExecutionMode(activeRun.executionMode)}
                </span>
                <span aria-hidden="true">·</span>
                <span>Env: {activeRun.environment}</span>
                {activeRun.browser && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{activeRun.browser}</span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span className="font-mono">Build {activeRun.buildVersion}</span>
                <span aria-hidden="true">·</span>
                <span>Assignee: {activeRun.assignee}</span>
                {activePlanName && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>Plan: {activePlanName}</span>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums">
                <span className="font-mono font-semibold text-slate-900">
                  {runStats.pct}% executed ({runStats.executed}/{runStats.total})
                </span>
                <span className="text-emerald-700 font-medium">{runStats.counts.Pass} Pass</span>
                <span className="text-red-700 font-medium">{runStats.counts.Fail} Fail</span>
                <span className="text-amber-700 font-medium">
                  {runStats.counts.Blocked + runStats.counts.Retest} Blocked/Retest
                </span>
                <span className="text-slate-500">{runStats.counts['Not Run']} Not Run</span>
              </div>
            </div>

            <div className="mt-2.5 flex h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
              {runStats.total > 0 && (
                <>
                  <div
                    className="bg-emerald-600 transition-all"
                    style={{ width: `${(runStats.counts.Pass / runStats.total) * 100}%` }}
                  />
                  <div
                    className="bg-red-600 transition-all"
                    style={{ width: `${(runStats.counts.Fail / runStats.total) * 100}%` }}
                  />
                  <div
                    className="bg-amber-500 transition-all"
                    style={{
                      width: `${((runStats.counts.Blocked + runStats.counts.Retest) / runStats.total) * 100}%`,
                    }}
                  />
                </>
              )}
            </div>
          </div>

          {/* Main Execution Split View */}
          <div className="flex min-h-0 flex-1 overflow-hidden">
            {/* Left Execution Queue */}
            <div className="flex min-w-0 flex-1 flex-col border-r border-slate-200 bg-white overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-2.5">
                <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-0.5">
                  <button
                    type="button"
                    onClick={() => setStatusFilter('all')}
                    className={`rounded-md px-2 py-1 text-xs font-medium whitespace-nowrap ${
                      statusFilter === 'all'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    All {runStats.total}
                  </button>
                  {RUN_STATUSES.map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStatusFilter(st)}
                      className={`rounded-md px-2 py-1 text-xs font-medium whitespace-nowrap tabular-nums ${
                        statusFilter === st
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {st} {runStats.counts[st]}
                    </button>
                  ))}
                </div>

                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter run..."
                    className="w-44 rounded-md border border-slate-300 bg-white py-1 pl-8 pr-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
                {filteredEntries.map((item) => {
                  const isSelected = item.key === selectedItem?.key;
                  const stepSummary = summarizeSteps(item.entry, item.tc.steps.length);
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setSelectedEntryKey(item.key)}
                      className={`flex w-full items-start justify-between gap-3 px-5 py-3 text-left transition-colors ${
                        isSelected ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                          <span className="font-mono font-semibold text-slate-700">
                            {item.tc.id}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{CATEGORY_META[item.tc.category].shortLabel}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{item.tc.priority}</span>
                          {stepSummary.executed > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono text-[11px] tabular-nums text-slate-500">
                                Steps {stepSummary.executed}/{stepSummary.totalSteps}
                                {stepSummary.counts.Fail > 0 && (
                                  <span className="text-red-700"> ({stepSummary.counts.Fail}F)</span>
                                )}
                                {stepSummary.counts.Fail === 0 && stepSummary.counts.Blocked > 0 && (
                                  <span className="text-amber-700">
                                    {' '}
                                    ({stepSummary.counts.Blocked}B)
                                  </span>
                                )}
                              </span>
                            </>
                          )}
                          {item.entry.executionSource && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-[11px] font-medium text-blue-700">
                                {formatExecutionSource(item.entry.executionSource)}
                              </span>
                            </>
                          )}
                          {item.entry.defectId && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono text-red-700">
                                {item.entry.defectId}
                              </span>
                            </>
                          )}
                        </div>
                        <div className="mt-0.5 text-sm font-medium leading-snug text-slate-900">
                          {item.tc.title}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 text-xs whitespace-nowrap ${getStatusColor(
                          item.entry.status,
                        )}`}
                      >
                        {item.entry.status}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Right Interactive Runner Pane */}
            {selectedItem && (
              <div className="flex w-full max-w-[540px] shrink-0 flex-col bg-white overflow-hidden">
                <div className="border-b border-slate-200 px-6 py-4">
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                    <span className="font-mono font-semibold text-slate-900">
                      {selectedItem.tc.id} · {CATEGORY_META[selectedItem.tc.category].label} ·{' '}
                      {selectedItem.tc.priority}
                    </span>
                    <button
                      type="button"
                      onClick={goToNextCase}
                      className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline whitespace-nowrap"
                    >
                      <span>Next Case</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <h2 className="mt-1 font-display text-base font-bold text-slate-900">
                    {selectedItem.tc.title}
                  </h2>
                </div>

                {/* Verdict Controls */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-6 py-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-medium text-slate-600">Verdict</span>
                      {selectedItem.entry.executionSource && (
                        <span className="text-[11px] font-medium text-blue-700">
                          · {formatExecutionSource(selectedItem.entry.executionSource)}
                        </span>
                      )}
                    </div>
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={autoAiBugOnFail}
                        onChange={(e) => setAutoAiBugOnFail(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                      />
                      <span>Auto-draft AI bug on Fail</span>
                    </label>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex rounded-lg bg-slate-200/70 p-0.5">
                      {RUN_STATUSES.map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => {
                            const wasFail = selectedItem.entry.status === 'Fail';
                            updateEntry(selectedItem.entry.suiteId, selectedItem.entry.testCaseId, {
                              status: st,
                              executionSource: 'Manual',
                            });
                            if (st === 'Fail' && !wasFail && autoAiBugOnFail) {
                              openBugModalForItem(
                                {
                                  ...selectedItem,
                                  entry: {
                                    ...selectedItem.entry,
                                    status: 'Fail',
                                    executionSource: 'Manual',
                                  },
                                },
                                undefined,
                                true,
                              );
                            }
                          }}
                          className={`rounded-md px-2.5 py-1 text-xs transition-colors whitespace-nowrap shrink-0 ${getStatusButtonClass(
                            st,
                            selectedItem.entry.status === st,
                          )}`}
                        >
                          {st}
                        </button>
                      ))}
                    </div>

                    {selectedItem.entry.status === 'Fail' && (
                      <>
                        <button
                          type="button"
                          onClick={() => openBugModalForItem(selectedItem, undefined, true)}
                          className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-100 whitespace-nowrap"
                        >
                          <Bug className="h-3.5 w-3.5" />
                          <span>AI Bug Report</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openBugModalForItem(selectedItem, undefined, false)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          <span>Manual Bug</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Runner Details */}
                <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
                  {selectedItem.tc.preconditions.length > 0 && (
                    <section>
                      <h3 className="text-xs font-semibold text-slate-500">Preconditions</h3>
                      <ul className="mt-1.5 space-y-1 text-xs text-slate-700 list-disc pl-4">
                        {selectedItem.tc.preconditions.map((p, idx) => (
                          <li key={idx}>{p}</li>
                        ))}
                      </ul>
                    </section>
                  )}

                  {selectedItem.tc.testData && (
                    <section className="pt-4 border-t border-slate-200">
                      <h3 className="text-xs font-semibold text-slate-500">Test Data</h3>
                      <pre className="mt-1.5 overflow-x-auto rounded-md border border-slate-200 bg-slate-50 p-2.5 font-mono text-xs text-slate-800 whitespace-pre-wrap">
                        {selectedItem.tc.testData}
                      </pre>
                    </section>
                  )}

                  {selectedItem.tc.apiDetails?.endpoint && (
                    <section className="pt-4 border-t border-slate-200">
                      <h3 className="text-xs font-semibold text-slate-500">API Request</h3>
                      <div className="mt-1.5 rounded-md border border-slate-200 bg-slate-50 p-2.5 font-mono text-xs space-y-1.5">
                        <div>
                          <span className="font-semibold text-blue-700">
                            {selectedItem.tc.apiDetails.method || 'GET'}
                          </span>{' '}
                          <span className="text-slate-900">
                            {selectedItem.tc.apiDetails.endpoint}
                          </span>
                        </div>
                        {selectedItem.tc.apiDetails.expectedStatus && (
                          <div className="text-slate-600">
                            Expect: {selectedItem.tc.apiDetails.expectedStatus}
                          </div>
                        )}
                        {selectedItem.tc.apiDetails.payload && (
                          <pre className="overflow-x-auto border-t border-slate-200 pt-1.5 text-slate-800 whitespace-pre-wrap">
                            {selectedItem.tc.apiDetails.payload}
                          </pre>
                        )}
                      </div>
                    </section>
                  )}

                  {/* Interactive Per-Step Execution Statuses */}
                  {(() => {
                    const stepSummary = summarizeSteps(
                      selectedItem.entry,
                      selectedItem.tc.steps.length,
                    );
                    const verdictMismatch =
                      stepSummary.suggestedVerdict !== null &&
                      stepSummary.suggestedVerdict !== selectedItem.entry.status;

                    return (
                      <section className="pt-4 border-t border-slate-200">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <h3 className="text-xs font-semibold text-slate-500">
                              Execution Steps
                            </h3>
                            <span className="font-mono text-xs tabular-nums text-slate-500">
                              {stepSummary.executed}/{stepSummary.totalSteps}
                            </span>
                          </div>

                          <div className="flex items-center gap-2.5 text-[11px]">
                            {stepSummary.counts.Pass < stepSummary.totalSteps && (
                              <button
                                type="button"
                                onClick={() => setAllStepsStatus(selectedItem, 'Pass')}
                                className="font-medium text-emerald-700 hover:underline whitespace-nowrap"
                              >
                                Pass all
                              </button>
                            )}
                            {stepSummary.executed > 0 && (
                              <button
                                type="button"
                                onClick={() => setAllStepsStatus(selectedItem, 'Not Run')}
                                className="font-medium text-slate-500 hover:text-slate-800 hover:underline whitespace-nowrap"
                              >
                                Reset
                              </button>
                            )}
                          </div>
                        </div>

                        {stepSummary.executed > 0 && (
                          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-[11px] tabular-nums">
                            {stepSummary.counts.Pass > 0 && (
                              <span className="text-emerald-700">
                                {stepSummary.counts.Pass} Pass
                              </span>
                            )}
                            {stepSummary.counts.Fail > 0 && (
                              <span className="text-red-700">{stepSummary.counts.Fail} Fail</span>
                            )}
                            {stepSummary.counts.Blocked > 0 && (
                              <span className="text-amber-700">
                                {stepSummary.counts.Blocked} Blocked
                              </span>
                            )}
                            {stepSummary.counts.Retest > 0 && (
                              <span className="text-amber-700">
                                {stepSummary.counts.Retest} Retest
                              </span>
                            )}
                            {stepSummary.counts['N/A'] > 0 && (
                              <span className="text-slate-500">
                                {stepSummary.counts['N/A']} N/A
                              </span>
                            )}
                            {stepSummary.counts.Skipped > 0 && (
                              <span className="text-slate-500">
                                {stepSummary.counts.Skipped} Skipped
                              </span>
                            )}
                          </div>
                        )}

                        {verdictMismatch && stepSummary.suggestedVerdict && (
                          <div className="mt-2.5 flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs">
                            <span className="text-slate-600">
                              Step results suggest{' '}
                              <span className={getStatusColor(stepSummary.suggestedVerdict)}>
                                {stepSummary.suggestedVerdict}
                              </span>
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                updateEntry(
                                  selectedItem.entry.suiteId,
                                  selectedItem.entry.testCaseId,
                                  { status: stepSummary.suggestedVerdict! },
                                )
                              }
                              className="font-medium text-blue-700 hover:underline whitespace-nowrap"
                            >
                              Apply to Verdict
                            </button>
                          </div>
                        )}

                        <ol className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
                          {selectedItem.tc.steps.map((step, idx) => {
                            const stepStatus = getStepStatus(selectedItem.entry, idx);
                            const stepActual = getStepActualResult(selectedItem.entry, idx);
                            const noteKey = `${selectedItem.key}::${idx}`;
                            const isNoteOpen = expandedStepNoteKey === noteKey;

                            return (
                              <li key={idx} className="px-3 py-2.5">
                                <div className="flex items-start gap-2.5">
                                  <button
                                    type="button"
                                    title={
                                      stepStatus === 'Pass'
                                        ? 'Mark step as Not Run'
                                        : 'Quick-mark step as Pass'
                                    }
                                    onClick={() =>
                                      updateStepStatus(
                                        selectedItem,
                                        idx,
                                        stepStatus === 'Pass' ? 'Not Run' : 'Pass',
                                      )
                                    }
                                    className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border text-[11px] font-mono transition-colors ${getStepIndexBadgeClass(
                                      stepStatus,
                                    )}`}
                                  >
                                    {stepStatus === 'Pass' ? (
                                      <Check className="h-3 w-3" />
                                    ) : stepStatus === 'Fail' ? (
                                      <X className="h-3 w-3" />
                                    ) : (
                                      idx + 1
                                    )}
                                  </button>

                                  <div className="min-w-0 flex-1">
                                    <p
                                      className={`text-sm leading-relaxed ${
                                        stepStatus === 'N/A' || stepStatus === 'Skipped'
                                          ? 'text-slate-400'
                                          : 'text-slate-800'
                                      }`}
                                    >
                                      {step}
                                    </p>

                                    {!isNoteOpen && stepActual.trim() && (
                                      <button
                                        type="button"
                                        onClick={() => setExpandedStepNoteKey(noteKey)}
                                        className="mt-1 block text-left text-xs text-slate-600 hover:text-slate-900"
                                      >
                                        <span className="font-medium text-slate-500">Observed:</span>{' '}
                                        {stepActual}
                                      </button>
                                    )}
                                  </div>

                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <select
                                      aria-label={`Step ${idx + 1} status`}
                                      value={stepStatus}
                                      onChange={(e) =>
                                        updateStepStatus(
                                          selectedItem,
                                          idx,
                                          e.target.value as StepExecutionStatus,
                                        )
                                      }
                                      className={`rounded-md border px-2 py-1 text-xs focus:border-blue-600 focus:outline-none ${getStepSelectClass(
                                        stepStatus,
                                      )}`}
                                    >
                                      {STEP_EXECUTION_STATUSES.map((st) => (
                                        <option key={st} value={st}>
                                          {st}
                                        </option>
                                      ))}
                                    </select>

                                    {stepStatus === 'Fail' && (
                                      <button
                                        type="button"
                                        title={`Draft AI bug report for Step ${idx + 1}`}
                                        onClick={() => openBugModalForItem(selectedItem, idx)}
                                        className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-red-50 px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-100 whitespace-nowrap"
                                      >
                                        <Bug className="h-3 w-3" />
                                        <span>Bug</span>
                                      </button>
                                    )}

                                    <button
                                      type="button"
                                      aria-label={`Add or edit note for step ${idx + 1}`}
                                      title="Add step observation or failure reason"
                                      onClick={() =>
                                        setExpandedStepNoteKey(isNoteOpen ? null : noteKey)
                                      }
                                      className={`inline-flex h-7 w-7 items-center justify-center rounded-md border transition-colors ${
                                        isNoteOpen || stepActual.trim()
                                          ? 'border-blue-200 bg-blue-50 text-blue-700'
                                          : 'border-slate-200 bg-white text-slate-400 hover:text-slate-700'
                                      }`}
                                    >
                                      <MessageSquare className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </div>

                                {isNoteOpen && (
                                  <div className="mt-2 pl-7">
                                    <input
                                      type="text"
                                      value={stepActual}
                                      onChange={(e) =>
                                        updateStepActualResult(selectedItem, idx, e.target.value)
                                      }
                                      placeholder={`Actual result or reason for Step ${idx + 1}...`}
                                      className="block w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                                    />
                                  </div>
                                )}
                              </li>
                            );
                          })}
                        </ol>
                      </section>
                    );
                  })()}

                  {/* Expected Results */}
                  <section className="pt-4 border-t border-slate-200">
                    <h3 className="text-xs font-semibold text-slate-500">Expected Results</h3>
                    <ul className="mt-2 space-y-1.5">
                      {selectedItem.tc.expectedResults.map((res, idx) => (
                        <li
                          key={idx}
                          className="flex items-start gap-2 text-sm leading-relaxed text-slate-900"
                        >
                          <span className="font-mono text-xs text-emerald-700 mt-0.5 shrink-0">
                            {String(idx + 1).padStart(2, '0')}.
                          </span>
                          <span>{res}</span>
                        </li>
                      ))}
                    </ul>
                  </section>

                  {/* Actual Result & Defect Logging */}
                  <section className="pt-4 border-t border-slate-200 space-y-3">
                    <h3 className="text-xs font-semibold text-slate-500">Execution Evidence</h3>
                    <div>
                      <label className="block text-xs font-medium text-slate-700">
                        Actual Result
                      </label>
                      <textarea
                        rows={2}
                        value={selectedItem.entry.actualResult}
                        onChange={(e) =>
                          updateEntry(selectedItem.entry.suiteId, selectedItem.entry.testCaseId, {
                            actualResult: e.target.value,
                          })
                        }
                        placeholder="Observed HTTP status, UI feedback, or behavior..."
                        className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <div className="flex items-center justify-between">
                          <label className="block text-xs font-medium text-slate-700">
                            Defect / Bug ID
                          </label>
                          {selectedItem.entry.defectId && onOpenBug && (
                            <button
                              type="button"
                              onClick={() => onOpenBug(selectedItem.entry.defectId)}
                              className="text-[11px] font-medium text-blue-700 hover:underline"
                            >
                              Open in Bug Reporting
                            </button>
                          )}
                        </div>
                        <input
                          type="text"
                          value={selectedItem.entry.defectId}
                          onChange={(e) =>
                            updateEntry(selectedItem.entry.suiteId, selectedItem.entry.testCaseId, {
                              defectId: e.target.value,
                            })
                          }
                          placeholder="BUG-001"
                          className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700">
                          Notes
                        </label>
                        <input
                          type="text"
                          value={selectedItem.entry.notes}
                          onChange={(e) =>
                            updateEntry(selectedItem.entry.suiteId, selectedItem.entry.testCaseId, {
                              notes: e.target.value,
                            })
                          }
                          placeholder="Browser, device, logs..."
                          className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                        />
                      </div>
                    </div>
                  </section>

                  {/* AI Execution Trace & Self-Healing Log */}
                  {(selectedItem.entry.automationLogs?.length ||
                    selectedItem.entry.healedSelectorNote) && (
                    <section className="pt-4 border-t border-slate-200 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                          <Terminal className="h-3.5 w-3.5 text-blue-700" />
                          <span>AI Execution Trace</span>
                        </span>
                        {selectedItem.entry.durationMs && (
                          <span className="font-mono text-slate-500 tabular-nums">
                            {(selectedItem.entry.durationMs / 1000).toFixed(2)}s
                          </span>
                        )}
                      </div>
                      {selectedItem.entry.healedSelectorNote && (
                        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                          {selectedItem.entry.healedSelectorNote}
                        </p>
                      )}
                      {selectedItem.entry.automationLogs &&
                        selectedItem.entry.automationLogs.length > 0 && (
                          <pre className="max-h-48 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-100">
                            <code>{selectedItem.entry.automationLogs.join('\n')}</code>
                          </pre>
                        )}
                    </section>
                  )}
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* Create Test Run Modal */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-run-title"
        >
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h2 id="create-run-title" className="font-display text-base font-bold text-slate-900">
                  Start New Test Run ({nextRunId})
                </h2>
                <p className="text-xs text-slate-500">
                  Select a Test Plan or pick existing Test Cases from {project.name}
                </p>
              </div>
              <button
                type="button"
                onClick={closeCreateModal}
                aria-label="Close modal"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="overflow-y-auto px-6 py-5 space-y-4">
              {formError && (
                <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {formError}
                </p>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700">Run Name</label>
                <input
                  type="text"
                  value={runName}
                  onChange={(e) => setRunName(e.target.value)}
                  placeholder="Staging Regression — Build 2.4.19"
                  className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Environment</label>
                  <select
                    value={environment}
                    onChange={(e) => setEnvironment(e.target.value as RunEnvironment)}
                    className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900"
                  >
                    {ENVIRONMENTS.map((env) => (
                      <option key={env} value={env}>
                        {env}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Build Version</label>
                  <input
                    type="text"
                    value={buildVersion}
                    onChange={(e) => setBuildVersion(e.target.value)}
                    placeholder="2.4.19-rc1"
                    className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Assignee</label>
                  <input
                    type="text"
                    value={assignee}
                    onChange={(e) => setAssignee(e.target.value)}
                    placeholder="QA Lead"
                    className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900"
                  />
                </div>
              </div>

              {project.testPlans.length > 0 && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Load From Test Plan{' '}
                    <span className="font-normal text-slate-400">(optional)</span>
                  </label>
                  <select
                    value={linkedPlanId}
                    onChange={(e) => handlePlanChange(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900"
                  >
                    <option value="">Custom Test Case Selection</option>
                    {project.testPlans.map((plan) => (
                      <option key={plan.id} value={plan.id}>
                        {plan.id} · {plan.name} ({plan.testCaseRefs.length} cases)
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="pt-2 border-t border-slate-200">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-slate-800 tabular-nums">
                    Test Cases to Execute ({selectedKeys.size} selected)
                  </span>
                </div>

                <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-200">
                  {project.suites.map((suite) => (
                    <div key={suite.id}>
                      <div className="bg-slate-50 px-3.5 py-1.5 text-xs font-semibold text-slate-700">
                        {suite.suiteTitle}
                      </div>
                      <div className="divide-y divide-slate-100">
                        {suite.testCases.map((tc) => {
                          const key = refKey({ suiteId: suite.id, testCaseId: tc.id });
                          const checked = selectedKeys.has(key);
                          return (
                            <button
                              key={key}
                              type="button"
                              onClick={() => toggleKey(key)}
                              className="flex w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-xs hover:bg-slate-50"
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <span
                                  className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border ${
                                    checked
                                      ? 'border-blue-600 bg-blue-600 text-white'
                                      : 'border-slate-300 bg-white'
                                  }`}
                                >
                                  {checked && <Check className="h-2.5 w-2.5" />}
                                </span>
                                <span className="font-mono text-slate-500">{tc.id}</span>
                                <span className="truncate text-slate-800">{tc.title}</span>
                              </span>
                              <span className="shrink-0 font-mono text-[11px] text-slate-500">
                                {tc.priority}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={closeCreateModal}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
                >
                  Start Test Run
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* AI-Driven Execution Modal */}
      {pwModalOpen && activeRun && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pw-runner-modal-title"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h2
                  id="pw-runner-modal-title"
                  className="font-display text-base font-bold text-slate-900"
                >
                  AI-Driven Test Execution
                </h2>
                <p className="text-xs text-slate-500">
                  Autonomously runs your planned test cases against the target environment and syncs step results back to {activeRun.id}.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPwModalOpen(false)}
                aria-label="Close AI runner"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleRunWithAiPlaywright} className="p-6 space-y-4">
              {pwError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  <span>{pwError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-800">Execution Scope</label>
                <div className="mt-1.5 grid grid-cols-3 gap-2 text-xs">
                  {(
                    [
                      { id: 'remaining', label: 'Not Run & Failed' },
                      { id: 'all', label: `All ${resolvedEntries.length} Cases` },
                      { id: 'selected', label: 'Selected Case' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPwScope(opt.id)}
                      className={`rounded-lg border px-2.5 py-2 font-medium transition-colors ${
                        pwScope === opt.id
                          ? 'border-blue-600 bg-blue-50/50 text-blue-800'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-800">Environment</label>
                  <select
                    value={pwEnvId}
                    onChange={(e) => setPwEnvId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                  >
                    {(project.automationWorkspace?.environments ?? []).map((env) => (
                      <option key={env.id} value={env.id}>
                        {env.name} ({env.baseUrl.replace(/^https?:\/\//, '').slice(0, 26)})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-800">Browser Engine</label>
                  <select
                    value={pwBrowser}
                    onChange={(e) => setPwBrowser(e.target.value as AutomationBrowser)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                  >
                    <option value="Chromium">Chromium</option>
                    <option value="Firefox">Firefox</option>
                    <option value="WebKit">WebKit</option>
                  </select>
                </div>
              </div>

              <div className="space-y-2 pt-1">
                {discoveredAppPages.length > 0 ? (
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={pwUseAppMap}
                        onChange={(e) => setPwUseAppMap(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-blue-700"
                      />
                      <span className="tabular-nums">
                        Use App Discovery routes &amp; resilient Playwright locators (
                        {discoveredAppPages.length}{' '}
                        {discoveredAppPages.length === 1 ? 'route' : 'routes'} ·{' '}
                        {discoveredLocatorTotal} locators)
                      </span>
                    </label>
                    {onOpenAppDiscovery && (
                      <button
                        type="button"
                        onClick={() => {
                          setPwModalOpen(false);
                          onOpenAppDiscovery(false);
                        }}
                        className="text-[11px] font-medium text-teal-700 hover:underline whitespace-nowrap shrink-0"
                      >
                        View App Map
                      </button>
                    )}
                  </div>
                ) : (
                  onOpenAppDiscovery && (
                    <div className="flex items-center justify-between gap-2 rounded-md border border-dashed border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                      <span>
                        No App Discovery locators captured yet. Crawl your app to feed resilient
                        locators into AI runs.
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setPwModalOpen(false);
                          onOpenAppDiscovery(true);
                        }}
                        className="font-semibold text-blue-700 hover:underline whitespace-nowrap shrink-0"
                      >
                        App Discovery
                      </button>
                    </div>
                  )
                )}
                <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pwSelfHeal}
                    onChange={(e) => setPwSelfHeal(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-700"
                  />
                  <span>Enable AI locator self-healing &amp; sync updates to Test Automation Studio</span>
                </label>
                <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pwAutoDraftBugs}
                    onChange={(e) => setPwAutoDraftBugs(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-700"
                  />
                  <span>Automatically create AI Bug Reports in Bug Reporting for any failed step or case</span>
                </label>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setPwModalOpen(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isRunningPw}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap"
                >
                  {isRunningPw ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Running AI Tests...</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5" />
                      <span>Start AI Execution</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Inline AI Bug Report Modal */}
      {bugModalState.open && (
        <BugReportModal
          project={project}
          context={bugModalState.context}
          autoDraftWithAI={bugModalState.autoDraft}
          onSaveBug={(bug) => {
            if (onCreateBug) onCreateBug(bug);
            if (bug.suiteId && bug.testCaseId) {
              const existingEntry = activeRun?.entries.find(
                (en) => en.suiteId === bug.suiteId && en.testCaseId === bug.testCaseId,
              );
              updateEntry(bug.suiteId, bug.testCaseId, {
                defectId: bug.id,
                linkedBugIds: [...(existingEntry?.linkedBugIds ?? []), bug.id],
              });
            }
          }}
          onClose={() => setBugModalState({ open: false, context: null, autoDraft: false })}
        />
      )}
    </div>
  );
}

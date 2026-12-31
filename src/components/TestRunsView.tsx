import { useMemo, useState, type FormEvent } from 'react';
import {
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
import { isRunning, stopAutomationRun, useAutomationRun } from '../services/automationRunStore';
import {
  basicTestTypeLabel,
  STEP_EXECUTION_STATUSES,
  formatExecutionMode,
  formatExecutionSource,
  type BugReport,
  type ExecutionStatus,
  type QAProject,
  type RunEnvironment,
  type StepExecutionResult,
  type StepExecutionStatus,
  type TestCaseRef,
  type TestPlan,
  type TestRun,
  type TestRunEntry,
} from '../types/qa';
import { isInventedEntry } from '../utils/framework/results';
import {
  exportTestRunToCsv,
  slugifyFilename,
  triggerFileDownload,
} from '../utils/exportSuite';
import type { AutomationSubTab } from './AutomationStudioView';
import { BugReportModal, type BugDraftContext } from './BugReportModal';
import { RunAutomatedTestsModal } from './RunAutomatedTestsModal';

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
  onRecordCases: (refs: TestCaseRef[]) => void;
  onOpenAutomation: (tab: AutomationSubTab) => void;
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
  onRecordCases,
  onOpenAutomation,
  onOpenGenerator,
}: TestRunsViewProps) {
  const [selectedEntryKey, setSelectedEntryKey] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | ExecutionStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedStepNoteKey, setExpandedStepNoteKey] = useState<string | null>(null);

  const [automatedOpen, setAutomatedOpen] = useState(false);
  const automated = useAutomationRun();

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
                onClick={() => setAutomatedOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
              >
                <Play className="h-3.5 w-3.5" />
                <span>Run automated tests</span>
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
            <AutomatedRunStatus state={automated} projectId={project.id} run={activeRun} onOpenReport={() => onOpenAutomation('runs')} />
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
                          <span>{basicTestTypeLabel(item.tc)}</span>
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
                      {selectedItem.tc.id} · {basicTestTypeLabel(selectedItem.tc)} ·{' '}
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

      {automatedOpen && activeRun && (
        <RunAutomatedTestsModal
          project={project}
          run={activeRun}
          selected={selectedItem ? { suiteId: selectedItem.suite.id, testCaseId: selectedItem.tc.id } : null}
          onRecordCases={onRecordCases}
          onOpenStudio={() => onOpenAutomation('framework')}
          onClose={() => setAutomatedOpen(false)}
        />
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

function AutomatedRunStatus({ state, projectId, run, onOpenReport }: { state: ReturnType<typeof useAutomationRun>; projectId: string; run: TestRun; onOpenReport: () => void }) {
  const invented = run.entries.filter(isInventedEntry).length;
  const mine = state.projectId === projectId && state.target?.testRunId === run.id ? state.run : null;
  const results = mine?.report?.results ?? [];
  const text = !mine ? '' : {
    installing: 'Preparing the automated tests…',
    running: 'Running the automated tests…',
    done: `Automated tests finished: ${results.filter((r) => r.status === 'Pass').length} passed, ${results.filter((r) => r.status === 'Fail').length} failed.`,
    stopped: mine.error ?? 'Automated tests stopped. No result was saved.',
    error: mine.error ?? 'The automated tests could not run.',
  }[mine.status];
  return (
    <>
      {mine && (
        <div role="status" className="mb-2.5 flex flex-wrap items-center gap-3 rounded-lg border border-blue-200 bg-blue-50/70 px-3.5 py-2 text-xs text-blue-950">
          {isRunning(mine) && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          <span className="flex-1">{text}</span>
          {isRunning(mine) && <button type="button" className="font-semibold text-blue-700 hover:underline" onClick={() => void stopAutomationRun()}>Stop</button>}
          <button type="button" className="font-semibold text-blue-700 hover:underline" onClick={onOpenReport}>{isRunning(mine) || mine.status === 'error' ? 'Open log' : 'Open report'}</button>
        </div>
      )}
      {invented > 0 && (
        <p className="mb-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-900">
          {invented} result{invented === 1 ? '' : 's'} in this run {invented === 1 ? 'was' : 'were'} simulated by an older version of TestWeave. No browser was opened, so don’t rely on {invented === 1 ? 'it' : 'them'}. Run the tests again to replace {invented === 1 ? 'it' : 'them'}.
        </p>
      )}
    </>
  );
}

import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Bug,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Flag,
  Link2,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Search,
  Terminal,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { draftBugWithAI } from '../services/qaAgentApi';
import {
  ALL_BUG_STATUSES,
  formatExecutionSource,
  isBugActive,
  type BugReport,
  type BugRunEvidence,
  type BugStatus,
  type ExecutionSource,
  type QAProject,
  type TestPriority,
  type TestSeverity,
} from '../types/qa';
import {
  exportBugsToCsv,
  exportBugsToMarkdown,
  slugifyFilename,
  triggerFileDownload,
} from '../utils/exportSuite';
import { BugReportModal } from './BugReportModal';

interface BugTrackerViewProps {
  project: QAProject;
  initialSelectedBugId?: string | null;
  onSaveBug: (bug: BugReport) => void;
  onUpdateBug: (bug: BugReport) => void;
  onDeleteBug: (bugId: string) => void;
  onOpenRun: (runId: string) => void;
  onOpenTestCase: (suiteId: string, testCaseId: string) => void;
  onOpenRequirement?: (reqId: string) => void;
}

const BUG_STATUSES: BugStatus[] = ALL_BUG_STATUSES;
const SEVERITIES: TestSeverity[] = ['Critical', 'High', 'Medium', 'Low'];
const PRIORITIES: TestPriority[] = ['P0', 'P1', 'P2', 'P3'];
const DEFAULT_ENVIRONMENTS = ['Dev', 'QA', 'Staging', 'UAT', 'Live', 'Production'];

type InlineField =
  | 'title'
  | 'summary'
  | 'expectedResult'
  | 'actualResult'
  | 'suspectedRootCause'
  | null;

function getSeverityTextClass(severity: TestSeverity): string {
  switch (severity) {
    case 'Critical':
      return 'text-red-700 font-semibold';
    case 'High':
      return 'text-amber-700 font-semibold';
    case 'Medium':
      return 'text-slate-700 font-medium';
    default:
      return 'text-slate-500';
  }
}

function getBugStatusTextClass(status: BugStatus): string {
  switch (status) {
    case 'Open':
      return 'text-red-700 font-semibold';
    case 'In Progress':
      return 'text-blue-700 font-semibold';
    case 'Blocked':
      return 'text-rose-700 font-semibold';
    case 'Ready for Testing':
      return 'text-amber-700 font-semibold';
    case 'Completed':
    case 'Closed':
      return 'text-emerald-700 font-semibold';
  }
}

function buildFallbackEvidence(bug: BugReport): BugRunEvidence[] {
  if (bug.evidenceHistory && bug.evidenceHistory.length > 0) {
    return bug.evidenceHistory;
  }
  const hasAnyExecutionContext =
    bug.executionSource === 'AI Playwright' ||
    Boolean(bug.playwrightTrace) ||
    Boolean(bug.runId) ||
    typeof bug.failedStepIndex === 'number';

  if (!hasAnyExecutionContext) return [];
  return [
    {
      id: `EV-ORIG-${bug.id}`,
      runId: bug.runId,
      runName: bug.runName,
      environment: bug.environment,
      buildVersion: bug.buildVersion,
      failedStepIndex: bug.failedStepIndex,
      failedStepText: bug.failedStepText,
      expectedResult: bug.expectedResult,
      actualResult: bug.actualResult,
      errorMessage: bug.suspectedRootCause,
      playwrightTrace: bug.playwrightTrace,
      capturedAt: bug.createdAt,
    },
  ];
}

export function BugTrackerView({
  project,
  initialSelectedBugId,
  onSaveBug,
  onUpdateBug,
  onDeleteBug,
  onOpenRun,
  onOpenTestCase,
  onOpenRequirement,
}: BugTrackerViewProps) {
  const bugs = project.bugs ?? [];
  const [selectedBugId, setSelectedBugId] = useState<string | null>(
    () => initialSelectedBugId ?? bugs[0]?.id ?? null,
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | BugStatus>('all');
  const [sourceFilter, setSourceFilter] = useState<'all' | ExecutionSource>('all');
  const [severityFilter, setSeverityFilter] = useState<'all' | TestSeverity>('all');
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Editing & AI polish state for the selected bug
  const [isEditingAll, setIsEditingAll] = useState(false);
  const [editingField, setEditingField] = useState<InlineField>(null);
  const [titleDraft, setTitleDraft] = useState('');
  const [summaryDraft, setSummaryDraft] = useState('');
  const [expectedDraft, setExpectedDraft] = useState('');
  const [actualDraft, setActualDraft] = useState('');
  const [rootCauseDraft, setRootCauseDraft] = useState('');

  // Ordered steps inline editing state
  const [editingStepIdx, setEditingStepIdx] = useState<number | null>(null);
  const [stepDraft, setStepDraft] = useState('');
  const [newStepText, setNewStepText] = useState('');
  const [addingStep, setAddingStep] = useState(false);

  // Collapsible evidence & AI regenerate state
  const [evidenceExpanded, setEvidenceExpanded] = useState(true);
  const [isPolishingAi, setIsPolishingAi] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiNotice, setAiNotice] = useState<string | null>(null);

  const environmentOptions = useMemo(() => {
    const names = new Set<string>();
    project.automationWorkspace?.environments.forEach((env) => {
      if (env.name) names.add(env.name);
    });
    if (project.environmentUrls?.devUrl) names.add('Dev');
    if (project.environmentUrls?.qaUrl) names.add('QA');
    if (project.environmentUrls?.liveUrl) names.add('Live');
    DEFAULT_ENVIRONMENTS.forEach((e) => names.add(e));
    bugs.forEach((b) => {
      if (b.environment) names.add(b.environment);
    });
    return Array.from(names);
  }, [project.automationWorkspace?.environments, project.environmentUrls, bugs]);

  const stats = useMemo(() => {
    const byStatus: Record<BugStatus, number> = {
      Open: 0,
      'In Progress': 0,
      Blocked: 0,
      'Ready for Testing': 0,
      Completed: 0,
      Closed: 0,
    };
    let blocking = 0;
    let fromManual = 0;
    let fromAi = 0;

    for (const b of bugs) {
      if (byStatus[b.status] !== undefined) byStatus[b.status] += 1;
      if (isBugActive(b.status) && (b.severity === 'Critical' || b.severity === 'High')) {
        blocking += 1;
      }
      if (b.executionSource === 'AI Playwright') fromAi += 1;
      else fromManual += 1;
    }

    return {
      byStatus,
      activeCount: bugs.filter((b) => isBugActive(b.status)).length,
      blocking,
      fromManual,
      fromAi,
    };
  }, [bugs]);

  const filteredBugs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return bugs.filter((b) => {
      if (statusFilter !== 'all' && b.status !== statusFilter) return false;
      if (sourceFilter !== 'all' && b.executionSource !== sourceFilter) return false;
      if (severityFilter !== 'all' && b.severity !== severityFilter) return false;
      if (!q) return true;
      return (
        b.id.toLowerCase().includes(q) ||
        b.title.toLowerCase().includes(q) ||
        b.summary.toLowerCase().includes(q) ||
        b.expectedResult.toLowerCase().includes(q) ||
        b.actualResult.toLowerCase().includes(q) ||
        b.environment.toLowerCase().includes(q) ||
        (b.runId && b.runId.toLowerCase().includes(q)) ||
        (b.testCaseId && b.testCaseId.toLowerCase().includes(q)) ||
        b.requirementIds.some((r) => r.toLowerCase().includes(q))
      );
    });
  }, [bugs, searchQuery, statusFilter, sourceFilter, severityFilter]);

  const activeBug =
    filteredBugs.find((b) => b.id === selectedBugId) ??
    bugs.find((b) => b.id === selectedBugId) ??
    filteredBugs[0] ??
    null;

  // Reset inline editor drafts when switching bugs
  useEffect(() => {
    setIsEditingAll(false);
    setEditingField(null);
    setEditingStepIdx(null);
    setAddingStep(false);
    setNewStepText('');
    setAiError(null);
    setAiNotice(null);
    if (activeBug) {
      setTitleDraft(activeBug.title);
      setSummaryDraft(activeBug.summary);
      setExpectedDraft(activeBug.expectedResult);
      setActualDraft(activeBug.actualResult);
      setRootCauseDraft(activeBug.suspectedRootCause ?? '');
    }
  }, [activeBug?.id]);

  // Keep draft inputs in sync when activeBug updates externally (e.g., AI regenerate)
  const syncDraftsFromBug = (bug: BugReport) => {
    setTitleDraft(bug.title);
    setSummaryDraft(bug.summary);
    setExpectedDraft(bug.expectedResult);
    setActualDraft(bug.actualResult);
    setRootCauseDraft(bug.suspectedRootCause ?? '');
  };

  /**
   * Commits any content edit to a bug.
   * - Preserves original execution evidence before modifying fields so Playwright MCP
   *   evidence is never lost.
   * - Flags AI-generated bugs with `userEdited: true` so future failed re-runs
   *   append new evidence without overwriting user-edited text/severity/steps.
   */
  const commitContentPatch = (
    bug: BugReport,
    patch: Partial<BugReport>,
    markAsHumanEdit = true,
  ) => {
    const now = new Date().toISOString();
    const preservedEvidence =
      bug.evidenceHistory && bug.evidenceHistory.length > 0
        ? bug.evidenceHistory
        : buildFallbackEvidence(bug);

    const shouldFlagEdited =
      markAsHumanEdit && (bug.executionSource === 'AI Playwright' || Boolean(bug.userEdited));

    onUpdateBug({
      ...bug,
      ...patch,
      evidenceHistory: preservedEvidence.length > 0 ? preservedEvidence : bug.evidenceHistory,
      ...(shouldFlagEdited
        ? {
            userEdited: true,
            userEditedAt: now,
          }
        : {}),
      updatedAt: now,
    });
  };

  const toggleEditAll = () => {
    if (!activeBug) return;
    if (isEditingAll) {
      // Save any pending edits across form fields on Done
      const cleanedTitle = titleDraft.trim() || activeBug.title;
      const changed =
        cleanedTitle !== activeBug.title ||
        summaryDraft.trim() !== activeBug.summary ||
        expectedDraft.trim() !== activeBug.expectedResult ||
        actualDraft.trim() !== activeBug.actualResult ||
        rootCauseDraft.trim() !== (activeBug.suspectedRootCause ?? '');

      if (changed) {
        commitContentPatch(activeBug, {
          title: cleanedTitle,
          summary: summaryDraft.trim(),
          expectedResult: expectedDraft.trim(),
          actualResult: actualDraft.trim(),
          suspectedRootCause: rootCauseDraft.trim() || undefined,
        });
      }
      setIsEditingAll(false);
      setEditingField(null);
      setEditingStepIdx(null);
    } else {
      syncDraftsFromBug(activeBug);
      setEditingField(null);
      setIsEditingAll(true);
    }
  };

  const startInlineField = (field: Exclude<InlineField, null>) => {
    if (!activeBug) return;
    syncDraftsFromBug(activeBug);
    setEditingField(field);
  };

  const commitInlineField = (field: Exclude<InlineField, null>) => {
    if (!activeBug) return;
    if (field === 'title') {
      const next = titleDraft.trim();
      if (next && next !== activeBug.title) {
        commitContentPatch(activeBug, { title: next });
      } else {
        setTitleDraft(activeBug.title);
      }
    } else if (field === 'summary') {
      const next = summaryDraft.trim();
      if (next !== activeBug.summary) {
        commitContentPatch(activeBug, { summary: next });
      }
    } else if (field === 'expectedResult') {
      const next = expectedDraft.trim();
      if (next !== activeBug.expectedResult) {
        commitContentPatch(activeBug, { expectedResult: next });
      }
    } else if (field === 'actualResult') {
      const next = actualDraft.trim();
      if (next !== activeBug.actualResult) {
        commitContentPatch(activeBug, { actualResult: next });
      }
    } else if (field === 'suspectedRootCause') {
      const next = rootCauseDraft.trim();
      if (next !== (activeBug.suspectedRootCause ?? '')) {
        commitContentPatch(activeBug, { suspectedRootCause: next || undefined });
      }
    }
    setEditingField(null);
  };

  // Ordered Steps to Reproduce mutations
  const commitStepEdit = (idx: number) => {
    if (!activeBug) return;
    const trimmed = stepDraft.trim();
    const nextSteps = [...activeBug.stepsToReproduce];
    if (!trimmed) {
      setEditingStepIdx(null);
      return;
    }
    if (nextSteps[idx] !== trimmed) {
      nextSteps[idx] = trimmed;
      const patch: Partial<BugReport> = { stepsToReproduce: nextSteps };
      if (activeBug.failedStepIndex === idx) {
        patch.failedStepText = trimmed;
      }
      commitContentPatch(activeBug, patch);
    }
    setEditingStepIdx(null);
  };

  const handleAddStep = () => {
    if (!activeBug) return;
    const trimmed = newStepText.trim();
    if (!trimmed) return;
    commitContentPatch(activeBug, {
      stepsToReproduce: [...activeBug.stepsToReproduce, trimmed],
    });
    setNewStepText('');
    setAddingStep(false);
  };

  const handleMoveStep = (idx: number, direction: -1 | 1) => {
    if (!activeBug) return;
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= activeBug.stepsToReproduce.length) return;
    const nextSteps = [...activeBug.stepsToReproduce];
    const [moved] = nextSteps.splice(idx, 1);
    nextSteps.splice(targetIdx, 0, moved);

    let nextFailedIdx = activeBug.failedStepIndex;
    if (typeof nextFailedIdx === 'number') {
      if (nextFailedIdx === idx) nextFailedIdx = targetIdx;
      else if (nextFailedIdx === targetIdx) nextFailedIdx = idx;
    }

    commitContentPatch(activeBug, {
      stepsToReproduce: nextSteps,
      failedStepIndex: nextFailedIdx,
      failedStepText:
        typeof nextFailedIdx === 'number' ? nextSteps[nextFailedIdx] : activeBug.failedStepText,
    });
  };

  const handleDeleteStep = (idx: number) => {
    if (!activeBug) return;
    const nextSteps = activeBug.stepsToReproduce.filter((_, i) => i !== idx);
    let nextFailedIdx = activeBug.failedStepIndex;
    let nextFailedText = activeBug.failedStepText;

    if (typeof nextFailedIdx === 'number') {
      if (nextFailedIdx === idx) {
        nextFailedIdx = undefined;
        nextFailedText = undefined;
      } else if (nextFailedIdx > idx) {
        nextFailedIdx -= 1;
        nextFailedText = nextSteps[nextFailedIdx];
      }
    }

    commitContentPatch(activeBug, {
      stepsToReproduce: nextSteps,
      failedStepIndex: nextFailedIdx,
      failedStepText: nextFailedText,
    });
    if (editingStepIdx === idx) setEditingStepIdx(null);
  };

  const handleToggleFailedStep = (idx: number) => {
    if (!activeBug) return;
    const isCurrentlyFailed = activeBug.failedStepIndex === idx;
    commitContentPatch(activeBug, {
      failedStepIndex: isCurrentlyFailed ? undefined : idx,
      failedStepText: isCurrentlyFailed ? undefined : activeBug.stepsToReproduce[idx],
    });
  };

  const handleRegenerateWithAI = async () => {
    if (!activeBug || isPolishingAi) return;
    setIsPolishingAi(true);
    setAiError(null);
    setAiNotice(null);

    const latestEvidence =
      activeBug.evidenceHistory?.[0] ?? buildFallbackEvidence(activeBug)[0];

    try {
      const polished = await draftBugWithAI({
        projectName: project.name,
        environment: activeBug.environment,
        buildVersion: activeBug.buildVersion,
        executionSource: activeBug.executionSource,
        suiteTitle: activeBug.suiteTitle,
        testCaseId: activeBug.testCaseId,
        testCaseTitle: activeBug.testCaseTitle || activeBug.title,
        currentTitle: activeBug.title,
        currentSummary: activeBug.summary,
        mode: 'polish',
        priority: activeBug.priority,
        severity: activeBug.severity,
        steps: activeBug.stepsToReproduce,
        expectedResults: activeBug.expectedResult
          ? [activeBug.expectedResult]
          : latestEvidence?.expectedResult
            ? [latestEvidence.expectedResult]
            : [],
        failedStepIndex: activeBug.failedStepIndex ?? latestEvidence?.failedStepIndex,
        failedStepText: activeBug.failedStepText ?? latestEvidence?.failedStepText,
        actualResult: activeBug.actualResult || latestEvidence?.actualResult || '',
        playwrightTrace: latestEvidence?.playwrightTrace || activeBug.playwrightTrace,
        notes: activeBug.suspectedRootCause,
      });

      const nextSteps =
        polished.stepsToReproduce.length > 0
          ? polished.stepsToReproduce
          : activeBug.stepsToReproduce;
      const clampedFailedIdx =
        typeof activeBug.failedStepIndex === 'number' && activeBug.failedStepIndex < nextSteps.length
          ? activeBug.failedStepIndex
          : activeBug.failedStepIndex;

      const updatedPatch: Partial<BugReport> = {
        title: polished.title || activeBug.title,
        summary: polished.summary || activeBug.summary,
        severity: polished.severity,
        priority: polished.priority,
        stepsToReproduce: nextSteps,
        failedStepIndex: clampedFailedIdx,
        failedStepText:
          typeof clampedFailedIdx === 'number'
            ? nextSteps[clampedFailedIdx] ?? activeBug.failedStepText
            : activeBug.failedStepText,
        expectedResult: polished.expectedResult || activeBug.expectedResult,
        actualResult: polished.actualResult || activeBug.actualResult,
        suspectedRootCause: polished.suspectedRootCause || activeBug.suspectedRootCause,
      };

      // AI polish preserves evidence history and keeps existing userEdited state intact
      commitContentPatch(activeBug, updatedPatch, false);
      setTitleDraft(updatedPatch.title ?? activeBug.title);
      setSummaryDraft(updatedPatch.summary ?? activeBug.summary);
      setExpectedDraft(updatedPatch.expectedResult ?? activeBug.expectedResult);
      setActualDraft(updatedPatch.actualResult ?? activeBug.actualResult);
      setRootCauseDraft(updatedPatch.suspectedRootCause ?? '');
      setAiNotice('Refreshed bug summary, steps, and assertions with AI.');
      setTimeout(() => setAiNotice(null), 3200);
    } catch (err) {
      setAiError(
        err instanceof Error ? err.message : 'Unable to regenerate bug details with AI.',
      );
    } finally {
      setIsPolishingAi(false);
    }
  };

  const handleCopyBugMarkdown = async (bug: BugReport) => {
    const md = exportBugsToMarkdown(project, [bug]);
    await navigator.clipboard.writeText(md);
    setCopiedId(bug.id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const activeEvidence = activeBug ? buildFallbackEvidence(activeBug) : [];

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-slate-50/40">
      {/* Header & KPI Strip */}
      <div className="shrink-0 border-b border-slate-200 bg-white px-6 py-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-lg font-bold tracking-tight text-slate-900">
              Bug Reporting
            </h1>
            <p className="text-xs text-slate-500">
              Auto-drafted from failed AI Testing runs with deduplication and full inline editing for both AI and manual defects.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {bugs.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    triggerFileDownload(
                      `${slugifyFilename(project.name)}-bugs-jira.csv`,
                      exportBugsToCsv(project, filteredBugs),
                      'text/csv;charset=utf-8',
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Export Jira CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    triggerFileDownload(
                      `${slugifyFilename(project.name)}-bugs.md`,
                      exportBugsToMarkdown(project, filteredBugs),
                      'text/markdown;charset=utf-8',
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Export MD</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setCreateModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Create Bug</span>
            </button>
          </div>
        </div>

        {/* Tabular KPI Strip */}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-slate-100 pt-3 text-xs tabular-nums">
          <div className="flex items-baseline gap-1.5">
            <span className="text-slate-500">Total</span>
            <span className="font-mono font-semibold text-slate-900">{bugs.length}</span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-slate-500">Active</span>
            <span className="font-mono font-semibold text-red-700">{stats.activeCount}</span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-slate-500">Blocking (Critical/High)</span>
            <span className="font-mono font-semibold text-red-700">{stats.blocking}</span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-slate-500">Ready for Testing</span>
            <span className="font-mono font-semibold text-amber-700">
              {stats.byStatus['Ready for Testing']}
            </span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-slate-500">Completed / Closed</span>
            <span className="font-mono font-semibold text-emerald-700">
              {stats.byStatus.Completed + stats.byStatus.Closed}
            </span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-slate-500">AI Testing / Manual QA</span>
            <span className="font-mono font-semibold text-slate-900">
              {stats.fromAi} / {stats.fromManual}
            </span>
          </div>
        </div>

        {/* Status Tabs + Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="tablist"
              aria-label="Filter bugs by status"
              className="inline-flex flex-wrap rounded-lg bg-slate-100 p-0.5 text-xs"
            >
              <button
                type="button"
                role="tab"
                aria-selected={statusFilter === 'all'}
                onClick={() => setStatusFilter('all')}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  statusFilter === 'all'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All ({bugs.length})
              </button>
              {BUG_STATUSES.map((st) => (
                <button
                  key={st}
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === st}
                  onClick={() => setStatusFilter(st)}
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                    statusFilter === st
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {st} ({stats.byStatus[st]})
                </button>
              ))}
            </div>

            <select
              aria-label="Filter by execution source"
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value as 'all' | ExecutionSource)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
            >
              <option value="all">All Sources</option>
              <option value="AI Playwright">AI Testing</option>
              <option value="Manual">Manual QA</option>
            </select>

            <select
              aria-label="Filter by severity"
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value as 'all' | TestSeverity)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
            >
              <option value="all">All Severities</option>
              {SEVERITIES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search bug ID, case, requirement..."
              className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Main Split Workspace */}
      {bugs.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 py-20 text-center">
          <Bug className="h-8 w-8 text-slate-300" />
          <h2 className="mt-3 font-display text-lg font-bold text-slate-900">
            No defects logged yet
          </h2>
          <p className="mt-1 max-w-md text-sm text-slate-600">
            Run AI Testing in Agentic Execution (or mark a step as Fail) to automatically draft and
            deduplicate developer-ready bug reports, or log one manually now.
          </p>
          <button
            type="button"
            onClick={() => setCreateModalOpen(true)}
            className="mt-5 inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
          >
            <Plus className="h-4 w-4" />
            <span>Log First Bug</span>
          </button>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left Bug List */}
          <div className="w-full max-w-[420px] shrink-0 overflow-y-auto border-r border-slate-200 bg-white divide-y divide-slate-100">
            {filteredBugs.length === 0 ? (
              <div className="px-6 py-10 text-center text-xs text-slate-500">
                No bugs match the active filters.
              </div>
            ) : (
              filteredBugs.map((bug) => {
                const isSelected = bug.id === activeBug?.id;
                const occurrences = bug.occurrenceCount ?? 1;
                return (
                  <button
                    key={bug.id}
                    type="button"
                    onClick={() => setSelectedBugId(bug.id)}
                    className={`flex w-full flex-col items-start px-5 py-3.5 text-left transition-colors ${
                      isSelected
                        ? 'bg-blue-50/50 border-l-2 border-l-blue-700'
                        : 'hover:bg-slate-50 border-l-2 border-l-transparent'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-mono font-semibold text-slate-900">{bug.id}</span>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className={getSeverityTextClass(bug.severity)}>{bug.severity}</span>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className="font-mono text-slate-500">{bug.priority}</span>
                        {occurrences > 1 && (
                          <>
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                            <span className="font-mono text-[11px] font-semibold text-red-700 tabular-nums">
                              {occurrences}×
                            </span>
                          </>
                        )}
                      </div>
                      <span className={`shrink-0 text-xs ${getBugStatusTextClass(bug.status)}`}>
                        {bug.status}
                      </span>
                    </div>
                    <div className="mt-1 text-sm font-medium leading-snug text-slate-900">
                      {bug.title}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                      <span>{formatExecutionSource(bug.executionSource)}</span>
                      <span>·</span>
                      <span>{bug.environment}</span>
                      {bug.testCaseId && (
                        <>
                          <span>·</span>
                          <span className="font-mono text-slate-700">
                            {bug.testCaseId}
                            {typeof bug.failedStepIndex === 'number'
                              ? ` (Step ${bug.failedStepIndex + 1})`
                              : ''}
                          </span>
                        </>
                      )}
                      {bug.userEdited && (
                        <>
                          <span>·</span>
                          <span className="inline-flex items-center gap-0.5 font-medium text-amber-700">
                            <Pencil className="h-2.5 w-2.5" />
                            Edited
                          </span>
                        </>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Right Detail Panel */}
          <div className="flex-1 overflow-y-auto bg-white">
            {activeBug ? (
              <div className="mx-auto max-w-4xl px-7 py-6 space-y-6">
                {/* Top Metadata + Actions Row */}
                <div className="border-b border-slate-200 pb-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    {/* Interactive Header Metadata Controls */}
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                      <span className="font-mono font-bold text-slate-900">{activeBug.id}</span>
                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>

                      <label className="inline-flex items-center gap-1">
                        <span className="sr-only">Severity</span>
                        <select
                          aria-label="Bug severity"
                          value={activeBug.severity}
                          onChange={(e) =>
                            commitContentPatch(activeBug, {
                              severity: e.target.value as TestSeverity,
                            })
                          }
                          className={`rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs hover:border-slate-300 focus:border-blue-600 focus:outline-none ${getSeverityTextClass(activeBug.severity)}`}
                        >
                          {SEVERITIES.map((sev) => (
                            <option key={sev} value={sev} className="text-slate-900 font-normal">
                              {sev}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="inline-flex items-center gap-1">
                        <span className="sr-only">Priority</span>
                        <select
                          aria-label="Bug priority"
                          value={activeBug.priority}
                          onChange={(e) =>
                            commitContentPatch(activeBug, {
                              priority: e.target.value as TestPriority,
                            })
                          }
                          className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-xs font-semibold text-slate-800 hover:border-slate-300 focus:border-blue-600 focus:outline-none"
                        >
                          {PRIORITIES.map((pri) => (
                            <option key={pri} value={pri}>
                              {pri}
                            </option>
                          ))}
                        </select>
                      </label>

                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-medium text-slate-700 whitespace-nowrap">
                        {formatExecutionSource(activeBug.executionSource)}
                      </span>

                      <span className="text-slate-300" aria-hidden="true">
                        ·
                      </span>
                      <label className="inline-flex items-center gap-1">
                        <span className="sr-only">Environment</span>
                        <select
                          aria-label="Bug environment"
                          value={activeBug.environment}
                          onChange={(e) =>
                            commitContentPatch(activeBug, { environment: e.target.value })
                          }
                          className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-800 hover:border-slate-300 focus:border-blue-600 focus:outline-none"
                        >
                          {environmentOptions.map((env) => (
                            <option key={env} value={env}>
                              {env}
                            </option>
                          ))}
                        </select>
                      </label>

                      <span className="font-mono text-[11px] text-slate-500">
                        ({activeBug.buildVersion})
                      </span>

                      {activeBug.userEdited && (
                        <span
                          title="Modified by a QA engineer — subsequent failed runs will attach fresh execution evidence without overwriting your edits."
                          className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 whitespace-nowrap"
                        >
                          <Lock className="h-3 w-3" />
                          <span>Edited</span>
                        </span>
                      )}

                      {(activeBug.occurrenceCount ?? 1) > 1 && (
                        <span className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-red-700 tabular-nums whitespace-nowrap">
                          Seen {activeBug.occurrenceCount}×
                        </span>
                      )}
                    </div>

                    {/* Right Action Buttons */}
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={toggleEditAll}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                          isEditingAll
                            ? 'border-blue-700 bg-blue-700 text-white hover:bg-blue-800'
                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {isEditingAll ? (
                          <>
                            <Check className="h-3.5 w-3.5" />
                            <span>Done Editing</span>
                          </>
                        ) : (
                          <>
                            <Pencil className="h-3.5 w-3.5" />
                            <span>Edit</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        disabled={isPolishingAi}
                        onClick={() => void handleRegenerateWithAI()}
                        title="Tighten rough notes or refresh steps and assertions using AI"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50/60 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100/70 disabled:opacity-50 whitespace-nowrap"
                      >
                        {isPolishingAi ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            <span>Polishing...</span>
                          </>
                        ) : (
                          <>
                            <Wand2 className="h-3.5 w-3.5" />
                            <span>Regenerate with AI</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleCopyBugMarkdown(activeBug)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        {copiedId === activeBug.id ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-700" />
                            <span className="text-emerald-700">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            <span>Copy MD</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          onDeleteBug(activeBug.id);
                          setSelectedBugId(null);
                        }}
                        aria-label={`Delete bug ${activeBug.id}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-500 hover:bg-red-50 hover:text-red-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Feedback Banners */}
                  {aiError && (
                    <div
                      role="alert"
                      className="flex items-start justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-800"
                    >
                      <span className="flex items-center gap-2">
                        <AlertCircle className="h-3.5 w-3.5 shrink-0 text-red-600" />
                        {aiError}
                      </span>
                      <button
                        type="button"
                        onClick={() => setAiError(null)}
                        aria-label="Dismiss error"
                        className="text-red-500 hover:text-red-800"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}

                  {aiNotice && (
                    <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs text-emerald-800">
                      <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                      <span>{aiNotice}</span>
                    </div>
                  )}

                  {/* Full-Width Inline-Editable Title */}
                  <div className="w-full pt-1">
                    {isEditingAll || editingField === 'title' ? (
                      <div>
                        <label className="sr-only" htmlFor="bug-title-input">
                          Bug title
                        </label>
                        <input
                          id="bug-title-input"
                          type="text"
                          autoFocus={editingField === 'title'}
                          value={titleDraft}
                          onChange={(e) => setTitleDraft(e.target.value)}
                          onBlur={() => {
                            if (!isEditingAll) commitInlineField('title');
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !isEditingAll) {
                              e.preventDefault();
                              commitInlineField('title');
                            } else if (e.key === 'Escape' && !isEditingAll) {
                              setTitleDraft(activeBug.title);
                              setEditingField(null);
                            }
                          }}
                          placeholder="Enter concise bug title..."
                          className="w-full rounded-lg border border-blue-500 bg-white px-3 py-1.5 font-display text-xl font-bold tracking-tight text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                        />
                        {!isEditingAll && (
                          <div className="mt-1 text-[11px] text-slate-400">
                            Press Enter or click outside to save · Esc to cancel
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="group/title flex w-full items-start gap-2">
                        <h2
                          onClick={() => startInlineField('title')}
                          title="Click to edit bug title"
                          className="flex-1 cursor-text font-display text-xl font-bold tracking-tight text-slate-900 hover:text-blue-800 transition-colors"
                        >
                          {activeBug.title}
                        </h2>
                        <button
                          type="button"
                          onClick={() => startInlineField('title')}
                          aria-label="Edit bug title"
                          className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-400 opacity-0 group-hover/title:opacity-100 hover:bg-slate-100 hover:text-blue-700 transition-all"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Full-Width Inline-Editable Description / Summary */}
                  <div className="w-full">
                    {isEditingAll || editingField === 'summary' ? (
                      <div>
                        <label
                          htmlFor="bug-summary-input"
                          className={
                            isEditingAll
                              ? 'mb-1 block text-xs font-semibold text-slate-500'
                              : 'sr-only'
                          }
                        >
                          Description
                        </label>
                        <textarea
                          id="bug-summary-input"
                          rows={3}
                          autoFocus={editingField === 'summary'}
                          value={summaryDraft}
                          onChange={(e) => setSummaryDraft(e.target.value)}
                          onBlur={() => {
                            if (!isEditingAll) commitInlineField('summary');
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !isEditingAll) {
                              e.preventDefault();
                              commitInlineField('summary');
                            } else if (e.key === 'Escape' && !isEditingAll) {
                              setSummaryDraft(activeBug.summary);
                              setEditingField(null);
                            }
                          }}
                          placeholder="Describe the failure impact, context, or reproduction summary..."
                          className="w-full rounded-lg border border-blue-500 bg-white px-3 py-2 text-sm leading-relaxed text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                        />
                        {!isEditingAll && (
                          <div className="mt-1 text-[11px] text-slate-400">
                            Click outside or press Ctrl/Cmd+Enter to save · Esc to cancel
                          </div>
                        )}
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => startInlineField('summary')}
                        className="group/desc flex w-full items-start gap-2 rounded-md -mx-1.5 px-1.5 py-1 text-left text-sm leading-relaxed hover:bg-slate-50 transition-colors"
                      >
                        {activeBug.summary?.trim() ? (
                          <span className="flex-1 whitespace-pre-wrap text-slate-600 group-hover/desc:text-slate-900">
                            {activeBug.summary}
                          </span>
                        ) : (
                          <span className="flex-1 italic text-slate-400 group-hover/desc:text-blue-700">
                            + Add description or impact summary...
                          </span>
                        )}
                        <Pencil className="mt-1 h-3.5 w-3.5 shrink-0 text-slate-400 opacity-0 group-hover/desc:opacity-100 transition-opacity" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Status Bar */}
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-slate-500">Status</span>
                    <div className="inline-flex flex-wrap rounded-lg bg-slate-100 p-0.5 text-xs">
                      {BUG_STATUSES.map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() =>
                            onUpdateBug({
                              ...activeBug,
                              status: st,
                              updatedAt: new Date().toISOString(),
                            })
                          }
                          className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                            activeBug.status === st
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Traceability & Run Links Bar */}
                {(activeBug.runId ||
                  activeBug.testCaseId ||
                  activeBug.requirementIds.length > 0 ||
                  typeof activeBug.failedStepIndex === 'number') && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      {activeBug.requirementIds.map((reqId) => (
                        <button
                          key={reqId}
                          type="button"
                          onClick={() => onOpenRequirement?.(reqId)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 font-mono font-medium text-blue-700 hover:border-blue-300 hover:bg-blue-50 transition-colors whitespace-nowrap"
                        >
                          <Link2 className="h-3 w-3" />
                          <span>{reqId}</span>
                        </button>
                      ))}

                      {activeBug.suiteId && activeBug.testCaseId && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenTestCase(activeBug.suiteId!, activeBug.testCaseId!)
                          }
                          className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-800 hover:border-blue-300 hover:text-blue-700 transition-colors whitespace-nowrap"
                        >
                          <FileText className="h-3 w-3 text-slate-500" />
                          <span className="font-mono">{activeBug.testCaseId}</span>
                          {activeBug.testCaseTitle && (
                            <span className="max-w-[260px] truncate text-slate-500 font-normal">
                              · {activeBug.testCaseTitle}
                            </span>
                          )}
                        </button>
                      )}

                      {typeof activeBug.failedStepIndex === 'number' && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2.5 py-1 font-medium text-red-700 whitespace-nowrap">
                          <Flag className="h-3 w-3" />
                          <span>Failed Step #{activeBug.failedStepIndex + 1}</span>
                        </span>
                      )}

                      {activeBug.runId && (
                        <button
                          type="button"
                          onClick={() => onOpenRun(activeBug.runId!)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium text-blue-700 hover:border-blue-300 hover:bg-blue-50 transition-colors whitespace-nowrap"
                        >
                          <ExternalLink className="h-3 w-3" />
                          <span>
                            Run <span className="font-mono">{activeBug.runId}</span>
                          </span>
                        </button>
                      )}

                      {(activeBug.occurrenceCount ?? 1) > 1 && (
                        <span className="ml-auto font-mono text-[11px] font-medium text-slate-600 tabular-nums">
                          Seen across {activeBug.occurrenceCount} runs
                        </span>
                      )}
                    </div>

                    {typeof activeBug.failedStepIndex === 'number' && activeBug.failedStepText && (
                      <div className="border-t border-slate-200/80 pt-2.5 text-slate-700">
                        <span className="font-semibold text-red-700">
                          Step #{activeBug.failedStepIndex + 1}:
                        </span>{' '}
                        {activeBug.failedStepText}
                      </div>
                    )}
                  </div>
                )}

                {/* Expected vs Actual Results (Editable Textareas) */}
                <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <h3 className="text-xs font-semibold text-slate-600">Expected Result</h3>
                      {!isEditingAll && editingField !== 'expectedResult' && (
                        <button
                          type="button"
                          onClick={() => startInlineField('expectedResult')}
                          className="text-[11px] font-medium text-slate-400 hover:text-blue-700"
                        >
                          Edit
                        </button>
                      )}
                    </div>
                    {isEditingAll || editingField === 'expectedResult' ? (
                      <textarea
                        rows={4}
                        autoFocus={editingField === 'expectedResult'}
                        value={expectedDraft}
                        onChange={(e) => setExpectedDraft(e.target.value)}
                        onBlur={() => {
                          if (!isEditingAll) commitInlineField('expectedResult');
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape' && !isEditingAll) {
                            setExpectedDraft(activeBug.expectedResult);
                            setEditingField(null);
                          }
                        }}
                        placeholder="Describe what should happen according to the requirement or test assertion..."
                        className="w-full rounded-lg border border-blue-500 bg-white px-3 py-2 text-sm leading-relaxed text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => startInlineField('expectedResult')}
                        className="group/exp block w-full rounded-lg border border-slate-200 bg-slate-50/40 px-3.5 py-2.5 text-left text-sm leading-relaxed hover:border-slate-300 hover:bg-slate-50 transition-colors min-h-[76px]"
                      >
                        {activeBug.expectedResult?.trim() ? (
                          <span className="whitespace-pre-wrap text-slate-800">
                            {activeBug.expectedResult}
                          </span>
                        ) : (
                          <span className="italic text-slate-400 group-hover/exp:text-blue-700">
                            + Add expected result...
                          </span>
                        )}
                      </button>
                    )}
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <h3 className="text-xs font-semibold text-red-700">Actual Result</h3>
                      {!isEditingAll && editingField !== 'actualResult' && (
                        <button
                          type="button"
                          onClick={() => startInlineField('actualResult')}
                          className="text-[11px] font-medium text-slate-400 hover:text-blue-700"
                        >
                          Edit
                        </button>
                      )}
                    </div>
                    {isEditingAll || editingField === 'actualResult' ? (
                      <textarea
                        rows={4}
                        autoFocus={editingField === 'actualResult'}
                        value={actualDraft}
                        onChange={(e) => setActualDraft(e.target.value)}
                        onBlur={() => {
                          if (!isEditingAll) commitInlineField('actualResult');
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape' && !isEditingAll) {
                            setActualDraft(activeBug.actualResult);
                            setEditingField(null);
                          }
                        }}
                        placeholder="Describe what was actually observed when the defect occurred..."
                        className="w-full rounded-lg border border-blue-500 bg-white px-3 py-2 text-sm leading-relaxed text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => startInlineField('actualResult')}
                        className="group/act block w-full rounded-lg border border-red-200/80 bg-red-50/25 px-3.5 py-2.5 text-left text-sm leading-relaxed hover:border-red-300 hover:bg-red-50/40 transition-colors min-h-[76px]"
                      >
                        {activeBug.actualResult?.trim() ? (
                          <span className="whitespace-pre-wrap text-slate-900">
                            {activeBug.actualResult}
                          </span>
                        ) : (
                          <span className="italic text-slate-400 group-hover/act:text-blue-700">
                            + Add actual observed result...
                          </span>
                        )}
                      </button>
                    )}
                  </div>
                </div>

                {/* Ordered Editable Steps to Reproduce */}
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <h3 className="text-xs font-semibold text-slate-600">
                      Steps to Reproduce{' '}
                      <span className="font-mono font-normal text-slate-400 tabular-nums">
                        ({activeBug.stepsToReproduce.length})
                      </span>
                    </h3>
                    <button
                      type="button"
                      onClick={() => setAddingStep(true)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add Step</span>
                    </button>
                  </div>

                  {activeBug.stepsToReproduce.length === 0 && !addingStep ? (
                    <button
                      type="button"
                      onClick={() => setAddingStep(true)}
                      className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-slate-50/50 px-4 py-4 text-xs font-medium text-slate-500 hover:border-blue-400 hover:bg-blue-50/30 hover:text-blue-700 transition-colors"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>No steps documented yet — click to add Step 1</span>
                    </button>
                  ) : (
                    <ol className="space-y-1.5">
                      {activeBug.stepsToReproduce.map((step, idx) => {
                        const isFailedStep = activeBug.failedStepIndex === idx;
                        const isEditingThisStep = editingStepIdx === idx;
                        return (
                          <li
                            key={idx}
                            className={`group/step flex items-start gap-2.5 rounded-lg border px-3 py-2 text-sm transition-colors ${
                              isFailedStep
                                ? 'border-red-200 border-l-4 border-l-red-500 bg-red-50/40'
                                : 'border-slate-200 bg-white hover:border-slate-300'
                            }`}
                          >
                            <span
                              className={`mt-0.5 w-5 shrink-0 font-mono text-xs font-semibold tabular-nums ${
                                isFailedStep ? 'text-red-700' : 'text-slate-400'
                              }`}
                            >
                              {idx + 1}.
                            </span>

                            <div className="min-w-0 flex-1">
                              {isEditingThisStep ? (
                                <input
                                  type="text"
                                  autoFocus
                                  value={stepDraft}
                                  onChange={(e) => setStepDraft(e.target.value)}
                                  onBlur={() => commitStepEdit(idx)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      commitStepEdit(idx);
                                    } else if (e.key === 'Escape') {
                                      setEditingStepIdx(null);
                                    }
                                  }}
                                  aria-label={`Edit step ${idx + 1}`}
                                  className="w-full rounded border border-blue-500 bg-white px-2 py-0.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                                />
                              ) : (
                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingStepIdx(idx);
                                      setStepDraft(step);
                                    }}
                                    className="flex-1 text-left text-slate-800 hover:text-blue-800"
                                  >
                                    {step}
                                  </button>
                                  {isFailedStep && (
                                    <span className="shrink-0 font-mono text-[10px] font-semibold uppercase tracking-wide text-red-700">
                                      Failed Step
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>

                            {/* Step Controls: Flag, Reorder, Delete */}
                            <div
                              className={`flex shrink-0 items-center gap-0.5 transition-opacity ${
                                isEditingAll || isFailedStep
                                  ? 'opacity-100'
                                  : 'opacity-0 group-hover/step:opacity-100 focus-within:opacity-100'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => handleToggleFailedStep(idx)}
                                title={
                                  isFailedStep
                                    ? 'Unmark as failing step'
                                    : 'Mark as failing step'
                                }
                                aria-label={
                                  isFailedStep
                                    ? `Unmark step ${idx + 1} as failing step`
                                    : `Mark step ${idx + 1} as failing step`
                                }
                                className={`inline-flex h-6 w-6 items-center justify-center rounded ${
                                  isFailedStep
                                    ? 'text-red-700 hover:bg-red-100'
                                    : 'text-slate-400 hover:bg-slate-100 hover:text-red-700'
                                }`}
                              >
                                <Flag className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => handleMoveStep(idx, -1)}
                                title="Move step up"
                                aria-label={`Move step ${idx + 1} up`}
                                className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-30"
                              >
                                <ArrowUp className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === activeBug.stepsToReproduce.length - 1}
                                onClick={() => handleMoveStep(idx, 1)}
                                title="Move step down"
                                aria-label={`Move step ${idx + 1} down`}
                                className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-30"
                              >
                                <ArrowDown className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteStep(idx)}
                                title="Delete step"
                                aria-label={`Delete step ${idx + 1}`}
                                className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-red-50 hover:text-red-700"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ol>
                  )}

                  {addingStep && (
                    <div className="mt-2 flex items-center gap-2">
                      <span className="w-5 text-right font-mono text-xs font-semibold text-slate-400 tabular-nums">
                        {activeBug.stepsToReproduce.length + 1}.
                      </span>
                      <input
                        type="text"
                        autoFocus
                        value={newStepText}
                        onChange={(e) => setNewStepText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddStep();
                          } else if (e.key === 'Escape') {
                            setNewStepText('');
                            setAddingStep(false);
                          }
                        }}
                        placeholder="Enter reproduction step and press Enter..."
                        className="flex-1 rounded-lg border border-blue-500 bg-white px-3 py-1.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                      />
                      <button
                        type="button"
                        onClick={handleAddStep}
                        className="rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-800"
                      >
                        Add
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setNewStepText('');
                          setAddingStep(false);
                        }}
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>

                {/* Editable Suspected Root Cause */}
                <div className="pt-4 border-t border-slate-200">
                  <div className="flex items-center justify-between mb-1.5">
                    <h3 className="text-xs font-semibold text-slate-600">Suspected Root Cause</h3>
                    {!isEditingAll && editingField !== 'suspectedRootCause' && (
                      <button
                        type="button"
                        onClick={() => startInlineField('suspectedRootCause')}
                        className="text-[11px] font-medium text-slate-400 hover:text-blue-700"
                      >
                        Edit
                      </button>
                    )}
                  </div>
                  {isEditingAll || editingField === 'suspectedRootCause' ? (
                    <textarea
                      rows={2}
                      autoFocus={editingField === 'suspectedRootCause'}
                      value={rootCauseDraft}
                      onChange={(e) => setRootCauseDraft(e.target.value)}
                      onBlur={() => {
                        if (!isEditingAll) commitInlineField('suspectedRootCause');
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape' && !isEditingAll) {
                          setRootCauseDraft(activeBug.suspectedRootCause ?? '');
                          setEditingField(null);
                        }
                      }}
                      placeholder="Add root-cause hypothesis, selector mismatch notes, or engineering triage details..."
                      className="w-full rounded-lg border border-blue-500 bg-white px-3 py-2 text-sm leading-relaxed text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => startInlineField('suspectedRootCause')}
                      className="group/rc block w-full rounded-md -mx-1.5 px-1.5 py-1 text-left text-sm leading-relaxed hover:bg-slate-50 transition-colors"
                    >
                      {activeBug.suspectedRootCause?.trim() ? (
                        <span className="whitespace-pre-wrap text-slate-700 group-hover/rc:text-slate-900">
                          {activeBug.suspectedRootCause}
                        </span>
                      ) : (
                        <span className="italic text-slate-400 group-hover/rc:text-blue-700">
                          + Add suspected root cause or engineering notes...
                        </span>
                      )}
                    </button>
                  )}
                </div>

                {/* Collapsible Preserved AI / Execution Evidence Block */}
                {activeEvidence.length > 0 && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50/50 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setEvidenceExpanded((prev) => !prev)}
                      aria-expanded={evidenceExpanded}
                      className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-slate-100/70 transition-colors"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {evidenceExpanded ? (
                          <ChevronDown className="h-4 w-4 shrink-0 text-slate-500" />
                        ) : (
                          <ChevronRight className="h-4 w-4 shrink-0 text-slate-500" />
                        )}
                        <Terminal className="h-3.5 w-3.5 shrink-0 text-slate-600" />
                        <span className="text-xs font-semibold text-slate-800">
                          Execution Evidence ({activeEvidence.length}{' '}
                          {activeEvidence.length === 1 ? 'run' : 'runs'})
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-500 hidden sm:inline">
                        Preserved raw Playwright MCP output — unaffected by manual edits
                      </span>
                    </button>

                    {evidenceExpanded && (
                      <div className="border-t border-slate-200 divide-y divide-slate-200 bg-white">
                        {activeEvidence.map((ev, evIdx) => (
                          <div key={ev.id} className="p-4 space-y-3 text-xs">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-slate-500">
                              <div className="flex flex-wrap items-center gap-2">
                                {evIdx === 0 && activeEvidence.length > 1 && (
                                  <span className="font-semibold text-blue-700">Latest Run</span>
                                )}
                                {ev.runId ? (
                                  <button
                                    type="button"
                                    onClick={() => onOpenRun(ev.runId!)}
                                    className="font-mono font-semibold text-blue-700 hover:underline"
                                  >
                                    {ev.runId}
                                  </button>
                                ) : (
                                  <span className="font-mono font-medium text-slate-700">
                                    Captured Snapshot
                                  </span>
                                )}
                                <span>·</span>
                                <span>
                                  {ev.environment} ({ev.buildVersion})
                                </span>
                                {typeof ev.failedStepIndex === 'number' && (
                                  <>
                                    <span>·</span>
                                    <span className="font-medium text-red-700">
                                      Step #{ev.failedStepIndex + 1}
                                    </span>
                                  </>
                                )}
                              </div>
                              <span className="font-mono text-[11px] tabular-nums text-slate-400">
                                {new Date(ev.capturedAt).toLocaleString()}
                              </span>
                            </div>

                            {ev.failedStepText && (
                              <div className="text-slate-700">
                                <span className="font-medium text-slate-500">Failed Step: </span>
                                {ev.failedStepText}
                              </div>
                            )}

                            {(ev.expectedResult || ev.actualResult) && (
                              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                {ev.expectedResult && (
                                  <div className="rounded border border-slate-200 bg-slate-50 px-3 py-2">
                                    <div className="text-[11px] font-semibold text-slate-500">
                                      Observed Expected Assertion
                                    </div>
                                    <p className="mt-0.5 text-slate-700">{ev.expectedResult}</p>
                                  </div>
                                )}
                                {ev.actualResult && (
                                  <div className="rounded border border-red-200/70 bg-red-50/40 px-3 py-2">
                                    <div className="text-[11px] font-semibold text-red-700">
                                      Observed Actual Output
                                    </div>
                                    <p className="mt-0.5 text-slate-800">{ev.actualResult}</p>
                                  </div>
                                )}
                              </div>
                            )}

                            {ev.domSnippet && (
                              <div>
                                <div className="mb-1 text-[11px] font-semibold text-slate-500">
                                  DOM / Locator Snapshot
                                </div>
                                <pre className="overflow-x-auto rounded-md border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-[11px] text-slate-800">
                                  <code>{ev.domSnippet}</code>
                                </pre>
                              </div>
                            )}

                            {ev.screenshotUrl && (
                              <div>
                                <div className="mb-1 text-[11px] font-semibold text-slate-500">
                                  Captured Screenshot
                                </div>
                                <img
                                  src={ev.screenshotUrl}
                                  alt={`Failure screenshot for ${activeBug.id}`}
                                  className="max-h-64 rounded-lg border border-slate-200 object-contain"
                                />
                              </div>
                            )}

                            {ev.playwrightTrace && (
                              <div>
                                <div className="mb-1 text-[11px] font-semibold text-slate-500">
                                  Playwright MCP Trace / Console Log
                                </div>
                                <pre className="overflow-x-auto rounded-lg bg-slate-950 p-3.5 font-mono text-[11px] leading-relaxed text-slate-100">
                                  <code>{ev.playwrightTrace}</code>
                                </pre>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Assignee & Audit Footer */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-200 text-xs text-slate-500">
                  <div className="flex items-center gap-2">
                    <span>Assignee:</span>
                    <input
                      type="text"
                      value={activeBug.assignee}
                      onChange={(e) =>
                        onUpdateBug({
                          ...activeBug,
                          assignee: e.target.value,
                          updatedAt: new Date().toISOString(),
                        })
                      }
                      className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-800 focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                    {activeBug.userEditedAt && (
                      <span className="text-amber-700">
                        Edited {new Date(activeBug.userEditedAt).toLocaleString()}
                      </span>
                    )}
                    <span>Updated {new Date(activeBug.updatedAt).toLocaleString()}</span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-slate-500">
                Select a bug report to inspect details.
              </div>
            )}
          </div>
        </div>
      )}

      {createModalOpen && (
        <BugReportModal
          project={project}
          onSaveBug={(bug) => {
            onSaveBug(bug);
            setSelectedBugId(bug.id);
          }}
          onClose={() => setCreateModalOpen(false)}
        />
      )}
    </div>
  );
}

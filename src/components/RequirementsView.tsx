import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Compass,
  ExternalLink,
  Figma,
  FileText,
  GitPullRequest,
  Pencil,
  PlayCircle,
  Plus,
  Search,
  Sparkles,
  Ticket,
  Trash2,
  X,
} from 'lucide-react';
import {
  inferModuleName,
  type ProjectRequirement,
  type QAProject,
  type RequirementItem,
  type RequirementReviewStatus,
  type RequirementSourceType,
  type TestCase,
  type TestCaseRef,
  type TestPriority,
} from '../types/qa';
import { caseKey, latestResults } from '../utils/latestResults';
import { ImportFigmaModal } from './ImportFigmaModal';

export interface GenerateFromRequirementPayload {
  requirementId: string;
  title: string;
  requirement: string;
  acceptanceCriteria?: string;
  moduleName?: string;
  jiraId?: string;
  prReference?: string;
}

interface RequirementsViewProps {
  project: QAProject;
  /** Shows only this scenario at first */
  initialSearch?: string;
  onOpenRun: (runId: string, ref: TestCaseRef) => void;
  onStartRun: (refs: TestCaseRef[], name: string) => void;
  onAddRequirement: (req: ProjectRequirement) => void;
  onAddRequirementsBatch: (
    reqs: ProjectRequirement[],
    options?: {
      alsoGenerateTestCases?: boolean;
      destinationModule?: string;
      sourceLabel?: string;
    },
  ) => void;
  onUpdateSuiteRequirement: (suiteId: string, req: RequirementItem) => void;
  onUpdateCustomRequirement: (req: ProjectRequirement) => void;
  onDeleteCustomRequirement: (reqId: string) => void;
  onGenerateCasesForRequirement: (payload: GenerateFromRequirementPayload) => void;
  onJumpToTestCase: (suiteId: string, testCaseId: string) => void;
  onOpenAppDiscovery: (openSetup?: boolean) => void;
  /** Opens the Smart Browser with this text ready in the chat */
  onTestInBrowser: (message: string) => void;
}

type CoverageState = 'Covered' | 'Uncovered' | 'Needs Update';
type StatusFilter = 'all' | CoverageState;

interface UnifiedRequirementRow {
  key: string;
  origin: 'suite' | 'custom';
  suiteId?: string;
  suiteTitle?: string;
  moduleName: string;
  req: RequirementItem;
  sourceType: RequirementSourceType;
  sourceRef: string;
  sourceUrl?: string;
  routePath?: string;
  reviewStatus: RequirementReviewStatus;
  jiraId?: string;
  prReference?: string;
  linkedCases: Array<{ suiteId: string; tc: TestCase }>;
  coverageState: CoverageState;
}

function getCoverageTone(state: CoverageState): string {
  switch (state) {
    case 'Covered':
      return 'text-emerald-700 font-semibold';
    case 'Uncovered':
      return 'text-red-700 font-semibold';
    case 'Needs Update':
      return 'text-amber-700 font-semibold';
  }
}

function getPriorityTone(priority: TestPriority): string {
  switch (priority) {
    case 'P0':
      return 'text-red-700 font-semibold';
    case 'P1':
      return 'text-amber-700 font-medium';
    default:
      return 'text-slate-600';
  }
}

function inferSourceType(
  explicit?: RequirementSourceType,
  sourceRef?: string,
  jiraId?: string,
  prReference?: string,
): RequirementSourceType {
  if (explicit) return explicit;
  const combined = `${sourceRef || ''} ${jiraId || ''} ${prReference || ''}`.toLowerCase();
  if (combined.includes('figma')) return 'figma';
  if (combined.includes('live app') || combined.includes('discovered')) return 'discovered';
  if (jiraId || /\b[A-Z]{2,10}-\d+\b/.test(sourceRef || '')) return 'jira';
  if (prReference || /\bpr\s*#?\d+/i.test(sourceRef || '')) return 'pr';
  return 'spec';
}

function getSourceMeta(sourceType: RequirementSourceType): {
  label: string;
  toneClass: string;
} {
  switch (sourceType) {
    case 'discovered':
      return { label: 'Discovered · Live App', toneClass: 'text-teal-700 font-medium' };
    case 'figma':
      return { label: 'Figma', toneClass: 'text-purple-700 font-medium' };
    case 'jira':
      return { label: 'JIRA', toneClass: 'text-blue-700 font-medium' };
    case 'pr':
      return { label: 'PR', toneClass: 'text-indigo-700 font-medium' };
    default:
      return { label: 'Spec', toneClass: 'text-slate-600 font-medium' };
  }
}

function getReviewStatusTone(status: RequirementReviewStatus): string {
  switch (status) {
    case 'Approved':
      return 'text-emerald-700';
    case 'Draft · Observed':
      return 'text-amber-700 font-medium';
    case 'Draft · Figma':
      return 'text-purple-700 font-medium';
    default:
      return 'text-slate-500';
  }
}

function isSafeHttpUrl(url?: string): boolean {
  return Boolean(url && /^https?:\/\//i.test(url.trim()));
}

export function RequirementsView({
  project,
  initialSearch = '',
  onOpenRun,
  onStartRun,
  onAddRequirement,
  onAddRequirementsBatch,
  onUpdateSuiteRequirement,
  onUpdateCustomRequirement,
  onDeleteCustomRequirement,
  onGenerateCasesForRequirement,
  onTestInBrowser,
  onJumpToTestCase,
  onOpenAppDiscovery,
}: RequirementsViewProps) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | TestPriority>('all');
  const [moduleFilter, setModuleFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState(initialSearch);
  const results = useMemo(() => latestResults(project), [project]);

  // Import / Capture dropdown menus (header & empty state)
  const [headerCaptureOpen, setHeaderCaptureOpen] = useState(false);
  const [emptyCaptureOpen, setEmptyCaptureOpen] = useState(false);

  // Import from Figma modal
  const [figmaModalOpen, setFigmaModalOpen] = useState(false);

  // Create / Edit Requirement Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRow, setEditingRow] = useState<UnifiedRequirementRow | null>(null);
  const [draftId, setDraftId] = useState('');
  const [draftTitle, setDraftTitle] = useState('');
  const [draftDescription, setDraftDescription] = useState('');
  const [draftAcceptanceCriteria, setDraftAcceptanceCriteria] = useState('');
  const [draftPriority, setDraftPriority] = useState<TestPriority>('P0');
  const [draftModule, setDraftModule] = useState('');
  const [draftSourceRef, setDraftSourceRef] = useState('');
  const [draftSourceUrl, setDraftSourceUrl] = useState('');
  const [draftRoutePath, setDraftRoutePath] = useState('');
  const [draftReviewStatus, setDraftReviewStatus] = useState<RequirementReviewStatus>('Approved');
  const [draftNeedsUpdate, setDraftNeedsUpdate] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDeleteReqId, setConfirmDeleteReqId] = useState<string | null>(null);

  const unifiedRows = useMemo<UnifiedRequirementRow[]>(() => {
    const rows: UnifiedRequirementRow[] = [];

    for (const suite of project.suites) {
      const mod = suite.moduleName?.trim() || inferModuleName(suite.suiteTitle, suite.jiraId);
      const suiteSource =
        [suite.jiraId, suite.prReference].filter(Boolean).join(' · ') || suite.suiteTitle;

      for (const req of suite.requirements) {
        const linkedCases = suite.testCases
          .filter((tc) => tc.requirementIds.includes(req.id))
          .map((tc) => ({ suiteId: suite.id, tc }));

        const hasCaseNeedingUpdate = linkedCases.some(
          ({ tc }) => tc.reviewStatus === 'Needs Update',
        );
        const coverageState: CoverageState =
          linkedCases.length === 0
            ? 'Uncovered'
            : req.needsUpdate || hasCaseNeedingUpdate
              ? 'Needs Update'
              : 'Covered';

        const resolvedSourceRef = req.sourceRef?.trim() || suiteSource;
        const sourceType = inferSourceType(
          req.sourceType,
          resolvedSourceRef,
          suite.jiraId,
          suite.prReference,
        );

        rows.push({
          key: `suite::${suite.id}::${req.id}`,
          origin: 'suite',
          suiteId: suite.id,
          suiteTitle: suite.suiteTitle,
          moduleName: mod,
          req,
          sourceType,
          sourceRef: resolvedSourceRef,
          sourceUrl: req.sourceUrl,
          routePath: req.routePath,
          reviewStatus: req.reviewStatus ?? 'Approved',
          jiraId: suite.jiraId,
          prReference: suite.prReference,
          linkedCases,
          coverageState,
        });
      }
    }

    for (const custom of project.customRequirements ?? []) {
      const linkedCases: Array<{ suiteId: string; tc: TestCase }> = [];
      for (const suite of project.suites) {
        for (const tc of suite.testCases) {
          if (tc.requirementIds.includes(custom.id)) {
            linkedCases.push({ suiteId: suite.id, tc });
          }
        }
      }

      const hasCaseNeedingUpdate = linkedCases.some(
        ({ tc }) => tc.reviewStatus === 'Needs Update',
      );
      const coverageState: CoverageState =
        linkedCases.length === 0
          ? 'Uncovered'
          : custom.needsUpdate || hasCaseNeedingUpdate
            ? 'Needs Update'
            : 'Covered';

      const resolvedSourceRef =
        custom.sourceRef?.trim() ||
        [custom.jiraId, custom.prReference].filter(Boolean).join(' · ') ||
        'Project Specification';
      const sourceType = inferSourceType(
        custom.sourceType,
        resolvedSourceRef,
        custom.jiraId,
        custom.prReference,
      );

      rows.push({
        key: `custom::${custom.id}`,
        origin: 'custom',
        moduleName: custom.moduleName?.trim() || 'General',
        req: custom,
        sourceType,
        sourceRef: resolvedSourceRef,
        sourceUrl: custom.sourceUrl,
        routePath: custom.routePath,
        reviewStatus:
          custom.reviewStatus ??
          (sourceType === 'discovered'
            ? 'Draft · Observed'
            : sourceType === 'figma'
              ? 'Draft · Figma'
              : 'Approved'),
        jiraId: custom.jiraId,
        prReference: custom.prReference,
        linkedCases,
        coverageState,
      });
    }

    return rows;
  }, [project.suites, project.customRequirements]);

  const moduleOptions = useMemo(() => {
    const set = new Set<string>(project.moduleFolders ?? []);
    unifiedRows.forEach((r) => set.add(r.moduleName));
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [project.moduleFolders, unifiedRows]);

  const nextReqSequenceStart = useMemo(() => {
    let maxNum = unifiedRows.length;
    for (const row of unifiedRows) {
      const match = row.req.id.match(/(\d+)$/);
      if (match) maxNum = Math.max(maxNum, Number(match[1]));
    }
    return maxNum + 1;
  }, [unifiedRows]);

  const nextReqId = `REQ-${String(nextReqSequenceStart).padStart(3, '0')}`;

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return unifiedRows.filter((row) => {
      if (statusFilter !== 'all' && row.coverageState !== statusFilter) return false;
      if (priorityFilter !== 'all' && row.req.priority !== priorityFilter) return false;
      if (moduleFilter !== 'all' && row.moduleName !== moduleFilter) return false;
      if (!q) return true;
      return (
        row.req.id.toLowerCase().includes(q) ||
        row.req.title.toLowerCase().includes(q) ||
        row.req.description.toLowerCase().includes(q) ||
        row.sourceRef.toLowerCase().includes(q) ||
        row.moduleName.toLowerCase().includes(q) ||
        (row.routePath || '').toLowerCase().includes(q) ||
        (row.req.acceptanceCriteria || '').toLowerCase().includes(q)
      );
    });
  }, [unifiedRows, statusFilter, priorityFilter, moduleFilter, searchQuery]);

  const summary = useMemo(() => {
    const total = unifiedRows.length;
    const covered = unifiedRows.filter((r) => r.coverageState === 'Covered').length;
    const uncovered = unifiedRows.filter((r) => r.coverageState === 'Uncovered').length;
    const needsUpdate = unifiedRows.filter((r) => r.coverageState === 'Needs Update').length;
    const pendingReview = unifiedRows.filter((r) => r.reviewStatus !== 'Approved').length;
    return { total, covered, uncovered, needsUpdate, pendingReview };
  }, [unifiedRows]);

  const openCreateModal = () => {
    setEditingRow(null);
    setDraftId(nextReqId);
    setDraftTitle('');
    setDraftDescription('');
    setDraftAcceptanceCriteria('');
    setDraftPriority('P0');
    setDraftModule(moduleOptions[0] || 'General');
    setDraftSourceRef('');
    setDraftSourceUrl('');
    setDraftRoutePath('');
    setDraftReviewStatus('Approved');
    setDraftNeedsUpdate(false);
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (row: UnifiedRequirementRow) => {
    setEditingRow(row);
    setDraftId(row.req.id);
    setDraftTitle(row.req.title);
    setDraftDescription(row.req.description);
    setDraftAcceptanceCriteria(row.req.acceptanceCriteria || '');
    setDraftPriority(row.req.priority);
    setDraftModule(row.moduleName);
    setDraftSourceRef(row.req.sourceRef || row.sourceRef);
    setDraftSourceUrl(row.sourceUrl || '');
    setDraftRoutePath(row.routePath || '');
    setDraftReviewStatus(row.reviewStatus);
    setDraftNeedsUpdate(Boolean(row.req.needsUpdate));
    setFormError(null);
    setModalOpen(true);
  };

  const handleQuickApprove = (row: UnifiedRequirementRow) => {
    const now = new Date().toISOString();
    if (row.origin === 'suite' && row.suiteId) {
      onUpdateSuiteRequirement(row.suiteId, {
        ...row.req,
        reviewStatus: 'Approved',
        updatedAt: now,
      });
    } else {
      onUpdateCustomRequirement({
        ...(row.req as ProjectRequirement),
        reviewStatus: 'Approved',
        updatedAt: now,
      });
    }
  };

  const handleSaveRequirement = (e: FormEvent) => {
    e.preventDefault();
    if (draftTitle.trim().length < 3) {
      setFormError('Enter a clear title for this scenario.');
      return;
    }

    const now = new Date().toISOString();
    const cleanedSource = draftSourceRef.trim();
    const cleanedUrl = draftSourceUrl.trim();
    const cleanedRoute = draftRoutePath.trim();
    const jiraMatch = cleanedSource.match(/\b([A-Z]{2,10}-\d+)\b/);

    if (editingRow) {
      const contentChanged =
        draftTitle.trim() !== editingRow.req.title ||
        draftDescription.trim() !== editingRow.req.description ||
        draftAcceptanceCriteria.trim() !== (editingRow.req.acceptanceCriteria || '');

      const markNeedsUpdate =
        draftNeedsUpdate || (contentChanged && editingRow.linkedCases.length > 0);

      if (editingRow.origin === 'suite' && editingRow.suiteId) {
        onUpdateSuiteRequirement(editingRow.suiteId, {
          ...editingRow.req,
          title: draftTitle.trim(),
          description: draftDescription.trim(),
          acceptanceCriteria: draftAcceptanceCriteria.trim() || undefined,
          priority: draftPriority,
          sourceRef: cleanedSource || undefined,
          sourceUrl: cleanedUrl || undefined,
          routePath: cleanedRoute || undefined,
          reviewStatus: draftReviewStatus,
          needsUpdate: markNeedsUpdate,
          updatedAt: now,
        });
      } else {
        onUpdateCustomRequirement({
          ...(editingRow.req as ProjectRequirement),
          title: draftTitle.trim(),
          description: draftDescription.trim(),
          acceptanceCriteria: draftAcceptanceCriteria.trim() || undefined,
          priority: draftPriority,
          moduleName: draftModule.trim() || 'General',
          sourceRef: cleanedSource || undefined,
          sourceUrl: cleanedUrl || undefined,
          routePath: cleanedRoute || undefined,
          reviewStatus: draftReviewStatus,
          jiraId: jiraMatch ? jiraMatch[1] : editingRow.jiraId,
          needsUpdate: markNeedsUpdate,
          updatedAt: now,
        });
      }
    } else {
      const inferredType = inferSourceType(undefined, cleanedSource, jiraMatch?.[1]);
      const newReq: ProjectRequirement = {
        id: draftId.trim() || nextReqId,
        title: draftTitle.trim(),
        description: draftDescription.trim(),
        acceptanceCriteria: draftAcceptanceCriteria.trim() || undefined,
        priority: draftPriority,
        moduleName: draftModule.trim() || 'General',
        sourceType: inferredType,
        sourceRef: cleanedSource || undefined,
        sourceUrl: cleanedUrl || undefined,
        routePath: cleanedRoute || undefined,
        reviewStatus: draftReviewStatus,
        jiraId: jiraMatch ? jiraMatch[1] : undefined,
        createdAt: now,
        updatedAt: now,
      };
      onAddRequirement(newReq);
    }

    setModalOpen(false);
    setEditingRow(null);
  };

  const triggerGenerateForRow = (row: UnifiedRequirementRow) => {
    const jiraMatch = row.sourceRef.match(/\b([A-Z]{2,10}-\d+)\b/);
    onGenerateCasesForRequirement({
      requirementId: row.req.id,
      title: row.req.title,
      requirement: `${row.req.id}: ${row.req.title}\n\n${row.req.description}`.trim(),
      acceptanceCriteria: row.req.acceptanceCriteria,
      moduleName: row.moduleName,
      jiraId: row.jiraId || (jiraMatch ? jiraMatch[1] : undefined),
      prReference: row.prReference || (row.sourceType === 'figma' ? row.sourceUrl : undefined),
    });
  };

  const renderSourceIcon = (sourceType: RequirementSourceType) => {
    switch (sourceType) {
      case 'discovered':
        return <Compass className="h-3.5 w-3.5 shrink-0 text-teal-700" />;
      case 'figma':
        return <Figma className="h-3.5 w-3.5 shrink-0 text-purple-700" />;
      case 'jira':
        return <Ticket className="h-3.5 w-3.5 shrink-0 text-blue-700" />;
      case 'pr':
        return <GitPullRequest className="h-3.5 w-3.5 shrink-0 text-indigo-700" />;
      default:
        return <FileText className="h-3.5 w-3.5 shrink-0 text-slate-500" />;
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      {/* Header */}
      <div className="border-b border-slate-200 bg-white px-6 py-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <div className="font-mono text-xs text-slate-500">
              {project.key} · {project.releaseVersion} · AI Explore
            </div>
            <h1 className="mt-1 font-display text-xl font-bold tracking-tight text-slate-900">
              Test Scenarios
            </h1>
            <p className="mt-1 text-sm leading-relaxed text-slate-600">
              What your application should do. The Smart Browser writes these, or you add them. Each one
              leads to test cases.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Secondary dropdown: Import / Capture */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setHeaderCaptureOpen((prev) => !prev)}
                aria-expanded={headerCaptureOpen}
                aria-haspopup="menu"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Compass className="h-3.5 w-3.5 text-blue-700" />
                <span>Import / Capture</span>
                <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
              </button>

              {headerCaptureOpen && (
                <>
                  <div
                    className="fixed inset-0 z-20"
                    onClick={() => setHeaderCaptureOpen(false)}
                    aria-hidden="true"
                  />
                  <div
                    role="menu"
                    className="absolute right-0 z-30 mt-1.5 w-64 rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setHeaderCaptureOpen(false);
                        onOpenAppDiscovery(true);
                      }}
                      className="flex w-full items-start gap-2.5 px-3.5 py-2.5 text-left hover:bg-slate-50"
                    >
                      <Compass className="mt-0.5 h-4 w-4 text-teal-700 shrink-0" />
                      <div>
                        <div className="text-xs font-semibold text-slate-900">
                          Find with Smart Browser
                        </div>
                        <div className="mt-0.5 text-[11px] leading-snug text-slate-500">
                          Test by chatting; it writes the scenarios for you to review
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setHeaderCaptureOpen(false);
                        setFigmaModalOpen(true);
                      }}
                      className="flex w-full items-start gap-2.5 border-t border-slate-100 px-3.5 py-2.5 text-left hover:bg-slate-50"
                    >
                      <Figma className="mt-0.5 h-4 w-4 text-purple-700 shrink-0" />
                      <div>
                        <div className="text-xs font-semibold text-slate-900">
                          Import from Figma
                        </div>
                        <div className="mt-0.5 text-[11px] leading-snug text-slate-500">
                          Parse Figma frame URLs or flow screenshots into draft
                          test scenarios
                        </div>
                      </div>
                    </button>
                  </div>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add Scenario</span>
            </button>
          </div>
        </div>

        {/* Hairline Summary */}
        <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-slate-100 pt-3.5 text-xs tabular-nums">
          <div className="flex items-baseline gap-1.5">
            <span className="text-slate-500">Total Scenarios</span>
            <span className="font-mono font-semibold text-slate-900">{summary.total}</span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-emerald-700">Covered</span>
            <span className="font-mono font-semibold text-emerald-700">{summary.covered}</span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-red-700">Uncovered / Gaps</span>
            <span className="font-mono font-semibold text-red-700">{summary.uncovered}</span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-amber-700">Needs Update</span>
            <span className="font-mono font-semibold text-amber-700">{summary.needsUpdate}</span>
          </div>
          {summary.pendingReview > 0 && (
            <div className="flex items-baseline gap-1.5">
              <span className="text-purple-700">Drafts Pending Review</span>
              <span className="font-mono font-semibold text-purple-700">
                {summary.pendingReview}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-6 py-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/60 p-0.5">
          {(
            [
              ['all', `All (${summary.total})`],
              ['Uncovered', `Uncovered (${summary.uncovered})`],
              ['Needs Update', `Needs Update (${summary.needsUpdate})`],
              ['Covered', `Covered (${summary.covered})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setStatusFilter(id)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                statusFilter === id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search ID, title, route, Figma..."
              className="w-52 rounded-md border border-slate-300 bg-white py-1.5 pl-8 pr-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <select
            value={moduleFilter}
            onChange={(e) => setModuleFilter(e.target.value)}
            aria-label="Filter by module"
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
          >
            <option value="all">All Modules</option>
            {moduleOptions.map((mod) => (
              <option key={mod} value={mod}>
                {mod}
              </option>
            ))}
          </select>

          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value as 'all' | TestPriority)}
            aria-label="Filter by priority"
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
          >
            <option value="all">All Priorities</option>
            <option value="P0">P0</option>
            <option value="P1">P1</option>
            <option value="P2">P2</option>
            <option value="P3">P3</option>
          </select>
        </div>
      </div>

      {/* Requirements Table */}
      <div className="flex-1 overflow-auto bg-white">
        {unifiedRows.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
            <FileText className="h-7 w-7 text-slate-300" />
            <p className="mt-3 font-display text-base font-bold text-slate-900">
              No test scenarios yet
            </p>
            <p className="mt-1 max-w-md text-sm text-slate-500">
              Test your application in the Smart Browser and it writes them for you, or add one yourself.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add First Scenario</span>
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setEmptyCaptureOpen((prev) => !prev)}
                  aria-expanded={emptyCaptureOpen}
                  aria-haspopup="menu"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Compass className="h-3.5 w-3.5 text-blue-700" />
                  <span>Import / Capture</span>
                  <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                </button>

                {emptyCaptureOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-20"
                      onClick={() => setEmptyCaptureOpen(false)}
                      aria-hidden="true"
                    />
                    <div
                      role="menu"
                      className="absolute left-1/2 z-30 mt-1.5 w-64 -translate-x-1/2 rounded-lg border border-slate-200 bg-white py-1 text-left shadow-lg"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setEmptyCaptureOpen(false);
                          onOpenAppDiscovery(true);
                        }}
                        className="flex w-full items-start gap-2.5 px-3.5 py-2.5 text-left hover:bg-slate-50"
                      >
                        <Compass className="mt-0.5 h-4 w-4 text-teal-700 shrink-0" />
                        <div>
                          <div className="text-xs font-semibold text-slate-900">
                            Find with Smart Browser
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            Test by chatting; it writes them for you
                          </div>
                        </div>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setEmptyCaptureOpen(false);
                          setFigmaModalOpen(true);
                        }}
                        className="flex w-full items-start gap-2.5 border-t border-slate-100 px-3.5 py-2.5 text-left hover:bg-slate-50"
                      >
                        <Figma className="mt-0.5 h-4 w-4 text-purple-700 shrink-0" />
                        <div>
                          <div className="text-xs font-semibold text-slate-900">
                            Import from Figma
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            Figma frame URL or flow screenshots
                          </div>
                        </div>
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <p className="text-sm font-semibold text-slate-900">
              No test scenarios match your current filters
            </p>
            <button
              type="button"
              onClick={() => {
                setStatusFilter('all');
                setPriorityFilter('all');
                setModuleFilter('all');
                setSearchQuery('');
              }}
              className="mt-3 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Reset Filters
            </button>
          </div>
        ) : (
          <table className="w-full border-collapse text-left">
            <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
              <tr>
                <th className="w-24 py-2.5 pl-6 pr-3 font-medium">ID</th>
                <th className="py-2.5 px-3 font-medium">Test Scenario &amp; Acceptance Criteria</th>
                <th className="hidden lg:table-cell w-56 py-2.5 px-3 font-medium">
                  Source &amp; Review
                </th>
                <th className="w-36 py-2.5 px-3 font-medium">Linked Cases</th>
                <th className="w-32 py-2.5 px-3 font-medium">Coverage</th>
                <th className="w-64 py-2.5 pl-3 pr-6 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filteredRows.map((row) => {
                const sourceMeta = getSourceMeta(row.sourceType);
                const isDraftReview = row.reviewStatus !== 'Approved';

                return (
                  <tr
                    key={row.key}
                    className={`transition-colors ${
                      row.coverageState === 'Uncovered'
                        ? 'bg-red-50/25 hover:bg-red-50/45'
                        : row.coverageState === 'Needs Update'
                          ? 'bg-amber-50/25 hover:bg-amber-50/45'
                          : 'hover:bg-slate-50/70'
                    }`}
                  >
                    <td className="py-3.5 pl-6 pr-3 align-top whitespace-nowrap">
                      <div className="font-mono text-xs font-semibold text-blue-700">
                        {row.req.id}
                      </div>
                      <div
                        className={`mt-0.5 font-mono text-[11px] ${getPriorityTone(row.req.priority)}`}
                      >
                        {row.req.priority}
                      </div>
                    </td>

                    <td className="py-3.5 px-3 align-top">
                      <div className="font-medium text-slate-900">{row.req.title}</div>
                      {row.req.description && (
                        <p className="mt-0.5 max-w-xl text-xs leading-relaxed text-slate-600">
                          {row.req.description}
                        </p>
                      )}
                      {row.req.acceptanceCriteria && (
                        <p className="mt-1 max-w-xl whitespace-pre-line border-l-2 border-slate-200 pl-2.5 text-[11px] leading-relaxed text-slate-500">
                          {row.req.acceptanceCriteria}
                        </p>
                      )}
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400">
                        <span>{row.moduleName}</span>
                        {row.routePath && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono text-slate-600">{row.routePath}</span>
                          </>
                        )}
                        {row.suiteTitle && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{row.suiteTitle}</span>
                          </>
                        )}
                      </div>
                    </td>

                    <td className="hidden lg:table-cell py-3.5 px-3 align-top">
                      <div className="flex items-center gap-1.5 text-xs">
                        {renderSourceIcon(row.sourceType)}
                        <span className={sourceMeta.toneClass}>{sourceMeta.label}</span>
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-slate-600 break-words">
                        {isSafeHttpUrl(row.sourceUrl) ? (
                          <a
                            href={row.sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-blue-700 hover:underline"
                          >
                            <span className="truncate max-w-[180px]">{row.sourceRef}</span>
                            <ExternalLink className="h-3 w-3 shrink-0" />
                          </a>
                        ) : (
                          row.sourceRef
                        )}
                      </div>
                      <div className="mt-1.5 flex items-center gap-2 text-[11px]">
                        <span className={getReviewStatusTone(row.reviewStatus)}>
                          {row.reviewStatus}
                        </span>
                        {isDraftReview && (
                          <button
                            type="button"
                            onClick={() => handleQuickApprove(row)}
                            className="inline-flex items-center gap-0.5 font-medium text-emerald-700 hover:text-emerald-800 hover:underline whitespace-nowrap"
                          >
                            <Check className="h-3 w-3" />
                            <span>Approve</span>
                          </button>
                        )}
                      </div>
                    </td>

                    <td className="py-3.5 px-3 align-top">
                      <div className="font-mono text-xs font-semibold tabular-nums text-slate-800">
                        {row.linkedCases.length}{' '}
                        <span className="font-sans font-normal text-slate-500">
                          {row.linkedCases.length === 1 ? 'case' : 'cases'}
                        </span>
                      </div>
                      {row.linkedCases.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 font-mono text-[11px]">
                          {row.linkedCases.slice(0, 4).map(({ suiteId, tc }) => {
                            const last = results.get(caseKey({ suiteId, testCaseId: tc.id }));
                            return <span key={`${suiteId}-${tc.id}`} className="whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => onJumpToTestCase(suiteId, tc.id)}
                              className="text-blue-700 hover:underline"
                            >
                              {tc.id}
                            </button>
                            {last && (
                              <button type="button" title={`Open ${last.runName}`} onClick={() => onOpenRun(last.runId, { suiteId, testCaseId: tc.id })} className={`ml-1 hover:underline ${last.status === 'Pass' ? 'text-emerald-700' : last.status === 'Fail' ? 'text-red-700' : 'text-amber-700'}`}>{last.status}</button>
                            )}
                            </span>;
                          })}
                          {row.linkedCases.length > 4 && (
                            <span className="text-slate-400">+{row.linkedCases.length - 4}</span>
                          )}
                        </div>
                      )}
                      {row.linkedCases.length > 0 && (
                        <button type="button" onClick={() => onStartRun(row.linkedCases.map(({ suiteId, tc }) => ({ suiteId, testCaseId: tc.id })), `${row.req.id} ${row.req.title}`)} className="mt-1.5 text-[11px] font-medium text-blue-700 hover:underline">Start test run</button>
                      )}
                    </td>

                    <td className="py-3.5 px-3 align-top whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1 text-xs ${getCoverageTone(row.coverageState)}`}
                      >
                        {row.coverageState === 'Covered' ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        ) : (
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span>
                          {row.coverageState === 'Uncovered'
                            ? 'Uncovered / Gap'
                            : row.coverageState}
                        </span>
                      </span>
                    </td>

                    <td className="py-3.5 pl-3 pr-6 align-top text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          title="Test this scenario in the Smart Browser"
                          onClick={() => onTestInBrowser(`Test this scenario: ${row.req.title}${row.req.description ? `\n${row.req.description}` : ''}${row.req.acceptanceCriteria ? `\n${row.req.acceptanceCriteria}` : ''}`)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          <PlayCircle className="h-3 w-3" />
                          <span>Test</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => triggerGenerateForRow(row)}
                          className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                            row.coverageState === 'Uncovered'
                              ? 'bg-blue-700 text-white hover:bg-blue-800'
                              : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <Sparkles className="h-3 w-3" />
                          <span>
                            {row.coverageState === 'Needs Update'
                              ? 'Regenerate'
                              : 'Generate Cases'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => openEditModal(row)}
                          title={`Edit scenario ${row.req.id}`}
                          aria-label={`Edit scenario ${row.req.id}`}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-900"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>

                        {confirmDeleteReqId === row.req.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                onDeleteCustomRequirement(row.req.id);
                                setConfirmDeleteReqId(null);
                              }}
                              className="rounded-md bg-red-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-red-700 whitespace-nowrap"
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteReqId(null)}
                              className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteReqId(row.req.id)}
                            title={`Delete scenario ${row.req.id}`}
                            aria-label={`Delete scenario ${row.req.id}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-500 hover:bg-red-50 hover:text-red-700"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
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

      {/* Add / Edit Requirement Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="req-modal-title"
        >
          <div className="flex max-h-[90vh] w-full max-w-xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h2 id="req-modal-title" className="font-display text-base font-bold text-slate-900">
                  {editingRow
                    ? `Edit Test Scenario (${editingRow.req.id})`
                    : 'Add Test Scenario'}
                </h2>
                <p className="text-xs text-slate-500">
                  {editingRow
                    ? 'Changing a covered scenario marks it as Needs Update in Coverage & Traceability.'
                    : 'Say what the application should do. Test cases are made from it.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close modal"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveRequirement} className="overflow-y-auto px-6 py-5 space-y-4">
              {formError && (
                <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {formError}
                </p>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">ID</label>
                  <input
                    type="text"
                    value={draftId}
                    disabled={Boolean(editingRow)}
                    onChange={(e) => setDraftId(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 disabled:bg-slate-50 disabled:text-slate-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Priority</label>
                  <select
                    value={draftPriority}
                    onChange={(e) => setDraftPriority(e.target.value as TestPriority)}
                    className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
                  >
                    <option value="P0">P0</option>
                    <option value="P1">P1</option>
                    <option value="P2">P2</option>
                    <option value="P3">P3</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Review</label>
                  <select
                    value={draftReviewStatus}
                    onChange={(e) =>
                      setDraftReviewStatus(e.target.value as RequirementReviewStatus)
                    }
                    className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-2 text-xs text-slate-900"
                  >
                    <option value="Approved">Approved</option>
                    <option value="Draft · Observed">Draft · Observed</option>
                    <option value="Draft · Figma">Draft · Figma</option>
                    <option value="Draft">Draft</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Module</label>
                  <input
                    type="text"
                    list="req-module-options"
                    value={draftModule}
                    disabled={editingRow?.origin === 'suite'}
                    onChange={(e) => setDraftModule(e.target.value)}
                    placeholder="Auth & Access"
                    className="mt-1 block w-full rounded-md border border-slate-300 px-2.5 py-2 text-xs text-slate-900 disabled:bg-slate-50 disabled:text-slate-500"
                  />
                  <datalist id="req-module-options">
                    {moduleOptions.map((mod) => (
                      <option key={mod} value={mod} />
                    ))}
                  </datalist>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Scenario Title
                </label>
                <input
                  type="text"
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  placeholder="e.g. Organizer custom emoji reaction picker & role guard"
                  className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Source Reference (JIRA ID, PR, or Spec)
                  </label>
                  <input
                    type="text"
                    value={draftSourceRef}
                    onChange={(e) => setDraftSourceRef(e.target.value)}
                    placeholder="e.g. EVT-418 · PR #214"
                    className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Route / Screen Link <span className="font-normal text-slate-400">(optional)</span>
                  </label>
                  <input
                    type="text"
                    value={draftSourceUrl || draftRoutePath}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (/^https?:\/\//i.test(val.trim())) {
                        setDraftSourceUrl(val);
                      } else {
                        setDraftRoutePath(val);
                        if (!val.trim()) setDraftSourceUrl('');
                      }
                    }}
                    placeholder="/checkout/shipping or https://figma.com/..."
                    className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Description
                </label>
                <textarea
                  rows={3}
                  value={draftDescription}
                  onChange={(e) => setDraftDescription(e.target.value)}
                  placeholder="Describe expected system behavior, user roles, and business rules..."
                  className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Acceptance Criteria <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <textarea
                  rows={3}
                  value={draftAcceptanceCriteria}
                  onChange={(e) => setDraftAcceptanceCriteria(e.target.value)}
                  placeholder="- Given ... When ... Then ..."
                  className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              {editingRow && editingRow.linkedCases.length > 0 && (
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draftNeedsUpdate}
                    onChange={(e) => setDraftNeedsUpdate(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-amber-600"
                  />
                  <span>Flag linked test cases as &quot;Needs Update&quot; in Coverage &amp; Traceability</span>
                </label>
              )}

              <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 pt-3">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
                >
                  {editingRow ? 'Save Scenario' : 'Add Scenario'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Import from Figma Modal */}
      {figmaModalOpen && (
        <ImportFigmaModal
          project={project}
          moduleOptions={moduleOptions}
          nextReqSequenceStart={nextReqSequenceStart}
          onSaveFigmaRequirements={(reqs, options) =>
            onAddRequirementsBatch(reqs, {
              alsoGenerateTestCases: options.alsoGenerateTestCases,
              destinationModule: options.destinationModule,
              sourceLabel: 'Figma Import',
            })
          }
          onClose={() => setFigmaModalOpen(false)}
        />
      )}
    </div>
  );
}

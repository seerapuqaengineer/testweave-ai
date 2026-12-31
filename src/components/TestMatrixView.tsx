import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  GripVertical,
  Layers,
  Loader2,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  PlayCircle,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  BASIC_TEST_TYPES,
  basicTestType,
  basicTestTypeLabel,
  caseAngle,
  type BasicTestType,
  ALL_AUTOMATION_READINESS,
  ALL_REVIEW_STATUSES,
  CORE_SUITE_TAGS,
  inferModuleName,
  resolveAutomationReadiness,
  resolveSuiteTags,
  type AutomationReadiness,
  type ExecutionStatus,
  type FeatureSuite,
  type QAProject,
  type SuiteTag,
  type TestCase,
  type TestCaseRef,
  type TestCaseReviewStatus,
  type TestCategory,
  type TestPriority,
} from '../types/qa';
import { AddTestCaseModal } from './AddTestCaseModal';
import { RiskAnalysisView } from './RiskAnalysisView';
import { TestCaseInspector } from './TestCaseInspector';

interface TestMatrixViewProps {
  project: QAProject;
  suite: FeatureSuite | null;
  selectedCaseId: string | null;
  onSelectSuite: (suiteId: string | null) => void;
  /** The AI runs these cases in a real browser */
  onRunInBrowser: (refs: TestCaseRef[]) => void;
  onUpdateSuiteMeta: (
    suiteId: string,
    patch: { suiteTitle?: string; featureSummary?: string },
  ) => void;
  onDuplicateSuite: (suiteId: string) => void;
  onDeleteSuite: (suiteId: string) => void;
  onCreateModuleFolder: (folderName: string) => void;
  onRenameModuleFolder: (oldName: string, newName: string) => void;
  onDeleteModuleFolder: (folderName: string) => void;
  onMoveSuiteToModule: (suiteId: string, moduleName: string) => void;
  onBulkUpdateTestCasesReview: (
    refs: TestCaseRef[],
    reviewStatus: TestCaseReviewStatus,
  ) => void;
  onMoveTestCasesToSuite: (refs: TestCaseRef[], targetSuiteId: string) => void;
  onMoveTestCasesToFolder: (refs: TestCaseRef[], folderName: string) => void;
  onSelectCase: (id: string | null) => void;
  onUpdateTestCase: (suiteId: string, updated: TestCase) => void;
  onAddTestCase: (suiteId: string, newCase: TestCase) => void;
  onDeleteTestCase: (suiteId: string, id: string) => void;
  onExpandCategory: (suite: FeatureSuite, category: TestCategory) => Promise<void>;
  expandingCategory: TestCategory | null;
  expandError: string | null;
  onClearExpandError: () => void;
  onRefineRequirement: (suite: FeatureSuite) => void;
  onOpenGenerator: (moduleName?: string) => void;
  onOpenSmartBrowser: () => void;
  onOpenScenarios: () => void;
  onOpenRuns?: () => void;
  onCreatePlanFromSuite: (suite: FeatureSuite) => void;
  onStartRunFromSuite: (suite: FeatureSuite) => void;
  onCreatePlanFromRefs: (refs: TestCaseRef[], defaultName: string) => void;
  onStartRunFromRefs: (refs: TestCaseRef[], defaultName: string) => void;
}

type FolderScope =
  | { kind: 'all' }
  | { kind: 'module'; moduleName: string }
  | { kind: 'suite'; suiteId: string };

type DragPayload =
  | { kind: 'suite'; suiteId: string }
  | { kind: 'cases'; refs: TestCaseRef[] };

const DRAG_MIME = 'application/x-qa-matrix-drag';

function getStatusTextColor(status: ExecutionStatus | 'Unrun'): string {
  switch (status) {
    case 'Pass':
      return 'text-emerald-700 font-medium';
    case 'Fail':
      return 'text-red-700 font-medium';
    case 'Blocked':
    case 'Retest':
      return 'text-amber-700 font-medium';
    default:
      return 'text-slate-400';
  }
}

function getPriorityTextColor(priority: TestPriority): string {
  switch (priority) {
    case 'P0':
      return 'text-red-700 font-semibold';
    case 'P1':
      return 'text-amber-700 font-medium';
    default:
      return 'text-slate-600';
  }
}

function getSuiteModule(suite: FeatureSuite): string {
  return suite.moduleName?.trim() || inferModuleName(suite.suiteTitle, suite.jiraId);
}

const SECONDARY =
  'inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-700 hover:bg-slate-50';
const BULK_SELECT = 'rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50';

export function TestMatrixView({
  project,
  suite,
  selectedCaseId,
  onSelectSuite,
  onUpdateSuiteMeta,
  onRunInBrowser,
  onDuplicateSuite,
  onDeleteSuite,
  onCreateModuleFolder,
  onRenameModuleFolder,
  onDeleteModuleFolder,
  onMoveSuiteToModule,
  onBulkUpdateTestCasesReview,
  onMoveTestCasesToSuite,
  onMoveTestCasesToFolder,
  onSelectCase,
  onUpdateTestCase,
  onAddTestCase,
  onDeleteTestCase,
  onExpandCategory,
  expandingCategory,
  expandError,
  onClearExpandError,
  onRefineRequirement,
  onOpenGenerator,
  onOpenSmartBrowser,
  onOpenScenarios,
  onOpenRuns,
  onCreatePlanFromSuite,
  onStartRunFromSuite,
  onCreatePlanFromRefs,
  onStartRunFromRefs,
}: TestMatrixViewProps) {
  const [scope, setScope] = useState<FolderScope>(() =>
    suite ? { kind: 'suite', suiteId: suite.id } : { kind: 'all' },
  );
  const [subTab, setSubTab] = useState<'cases' | 'risks'>('cases');
  const [typeFilter, setTypeFilter] = useState<'all' | BasicTestType>('all');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [suiteTagFilter, setSuiteTagFilter] = useState<'all' | SuiteTag>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | TestPriority>('all');
  const [reviewFilter, setReviewFilter] = useState<'all' | TestCaseReviewStatus>('all');
  const [automationFilter, setAutomationFilter] = useState<'all' | AutomationReadiness>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [addModalOpen, setAddModalOpen] = useState(false);

  // Module Folder Tree UI state
  const [foldersOpen, setFoldersOpen] = useState(true);
  const [mobileFoldersOpen, setMobileFoldersOpen] = useState(false);
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renamingFolder, setRenamingFolder] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  // Suite row inline rename & `...` action menu in Module Folders
  const [suiteMenuId, setSuiteMenuId] = useState<string | null>(null);
  const [suiteMoveSubmenuId, setSuiteMoveSubmenuId] = useState<string | null>(null);
  const [renamingTreeSuiteId, setRenamingTreeSuiteId] = useState<string | null>(null);
  const [treeSuiteRenameDraft, setTreeSuiteRenameDraft] = useState('');

  // Inline-editable header Suite Title & Goal / Objective
  const [editingHeaderTitle, setEditingHeaderTitle] = useState(false);
  const [headerTitleDraft, setHeaderTitleDraft] = useState('');
  const [editingHeaderGoal, setEditingHeaderGoal] = useState(false);
  const [headerGoalDraft, setHeaderGoalDraft] = useState('');

  // Bulk selection state keyed by `${suiteId}::${testCaseId}`
  const [selectedRowKeys, setSelectedRowKeys] = useState<Set<string>>(() => new Set());
  const [bulkMoveTargetId, setBulkMoveTargetId] = useState('');
  const selectAllRef = useRef<HTMLInputElement | null>(null);

  // Drag-and-drop state
  const [activeDrag, setActiveDrag] = useState<DragPayload | null>(null);
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);

  // Keep suite scope synchronized when user navigates directly to a suite/case from RTM, Bugs, or Generator
  useEffect(() => {
    if (suite && selectedCaseId) {
      setScope({ kind: 'suite', suiteId: suite.id });
    } else if (scope.kind === 'suite' && suite && scope.suiteId !== suite.id) {
      setScope({ kind: 'suite', suiteId: suite.id });
    } else if (scope.kind === 'suite' && !project.suites.some((s) => s.id === scope.suiteId)) {
      setScope(suite ? { kind: 'suite', suiteId: suite.id } : { kind: 'all' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suite?.id, selectedCaseId, project.id, project.suites.length]);

  // Reset inline header editing & bulk selection when switching scope/project
  useEffect(() => {
    setEditingHeaderTitle(false);
    setEditingHeaderGoal(false);
    setSelectedRowKeys(new Set());
    setBulkMoveTargetId('');
  }, [
    scope.kind,
    scope.kind === 'suite'
      ? scope.suiteId
      : scope.kind === 'module'
        ? scope.moduleName
        : '',
    project.id,
  ]);

  // Compute sorted list of module folders and suites grouped under each module
  const moduleGroups = useMemo(() => {
    const folderMap = new Map<string, FeatureSuite[]>();
    for (const f of project.moduleFolders ?? []) {
      const trimmed = f.trim();
      if (trimmed && !folderMap.has(trimmed)) {
        folderMap.set(trimmed, []);
      }
    }
    for (const s of project.suites) {
      const mod = getSuiteModule(s);
      const list = folderMap.get(mod) ?? [];
      list.push(s);
      folderMap.set(mod, list);
    }

    const entries = Array.from(folderMap.entries()).sort(([a], [b]) => {
      if (a === 'General') return 1;
      if (b === 'General') return -1;
      return a.localeCompare(b);
    });

    return entries.map(([name, suites]) => ({
      name,
      suites,
      caseCount: suites.reduce((sum, s) => sum + s.testCases.length, 0),
      reqCount: suites.reduce((sum, s) => sum + s.requirements.length, 0),
    }));
  }, [project.moduleFolders, project.suites]);

  const allModuleNames = useMemo(() => moduleGroups.map((g) => g.name), [moduleGroups]);

  const totalProjectCases = useMemo(
    () => project.suites.reduce((sum, s) => sum + s.testCases.length, 0),
    [project.suites],
  );

  // Active suite (only when scope is a specific suite)
  const activeSuite = useMemo(() => {
    if (scope.kind !== 'suite') return null;
    return project.suites.find((s) => s.id === scope.suiteId) ?? suite ?? null;
  }, [scope, project.suites, suite]);

  // Suites included in the current view scope
  const scopedSuites = useMemo(() => {
    if (scope.kind === 'suite') return activeSuite ? [activeSuite] : [];
    if (scope.kind === 'module') {
      return project.suites.filter((s) => getSuiteModule(s) === scope.moduleName);
    }
    return project.suites;
  }, [scope, activeSuite, project.suites]);

  // Latest execution status lookup across the entire project keyed by `${suiteId}::${testCaseId}`
  const latestStatusByKey = useMemo(() => {
    const map = new Map<string, { runName: string; status: ExecutionStatus }>();
    for (const run of project.testRuns) {
      for (const entry of run.entries) {
        const key = `${entry.suiteId}::${entry.testCaseId}`;
        if (!map.has(key)) {
          map.set(key, { runName: run.name, status: entry.status });
        }
      }
    }
    return map;
  }, [project.testRuns]);

  const planNamesByKey = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const plan of project.testPlans) {
      for (const ref of plan.testCaseRefs) {
        const key = `${ref.suiteId}::${ref.testCaseId}`;
        const existing = map.get(key) ?? [];
        existing.push(plan.name);
        map.set(key, existing);
      }
    }
    return map;
  }, [project.testPlans]);

  // Active suite inline metadata summary (linked requirements + last run stats)
  const activeSuiteMeta = useMemo(() => {
    if (!activeSuite) return null;
    let pass = 0;
    let fail = 0;
    let blocked = 0;
    let executed = 0;
    for (const tc of activeSuite.testCases) {
      const latest = latestStatusByKey.get(`${activeSuite.id}::${tc.id}`);
      if (!latest || latest.status === 'Not Run') continue;
      executed += 1;
      if (latest.status === 'Pass') pass += 1;
      else if (latest.status === 'Fail') fail += 1;
      else blocked += 1;
    }
    return {
      pass,
      fail,
      blocked,
      executed,
    };
  }, [activeSuite, latestStatusByKey]);

  // Flattened case rows for current scope
  const scopedCaseRows = useMemo(() => {
    const rows: Array<{ suite: FeatureSuite; moduleName: string; tc: TestCase }> = [];
    for (const s of scopedSuites) {
      const mod = getSuiteModule(s);
      for (const tc of s.testCases) {
        rows.push({ suite: s, moduleName: mod, tc });
      }
    }
    return rows;
  }, [scopedSuites]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedCaseRows.filter(({ suite: s, moduleName, tc }) => {
      if (typeFilter !== 'all' && basicTestType(tc) !== typeFilter) return false;
      if (suiteTagFilter !== 'all' && !resolveSuiteTags(tc).includes(suiteTagFilter)) return false;
      if (priorityFilter !== 'all' && tc.priority !== priorityFilter) return false;
      const reviewStatus: TestCaseReviewStatus = tc.reviewStatus ?? 'Draft';
      if (reviewFilter !== 'all' && reviewStatus !== reviewFilter) return false;
      const readiness = resolveAutomationReadiness(tc);
      if (automationFilter !== 'all' && readiness !== automationFilter) return false;
      if (!q) return true;
      return (
        tc.id.toLowerCase().includes(q) ||
        tc.title.toLowerCase().includes(q) ||
        tc.testData.toLowerCase().includes(q) ||
        s.suiteTitle.toLowerCase().includes(q) ||
        moduleName.toLowerCase().includes(q) ||
        basicTestTypeLabel(tc).toLowerCase().includes(q) ||
        caseAngle(tc).toLowerCase().includes(q) ||
        resolveSuiteTags(tc).some((t) => t.toLowerCase().includes(q)) ||
        tc.requirementIds.some((r) => r.toLowerCase().includes(q)) ||
        tc.steps.some((st) => st.toLowerCase().includes(q)) ||
        tc.expectedResults.some((r) => r.toLowerCase().includes(q))
      );
    });
  }, [
    scopedCaseRows,
    typeFilter,
    suiteTagFilter,
    priorityFilter,
    reviewFilter,
    automationFilter,
    searchQuery,
  ]);

  // Bulk selection derived helpers
  const visibleRowKeys = useMemo(
    () => filteredRows.map(({ suite: s, tc }) => `${s.id}::${tc.id}`),
    [filteredRows],
  );
  const validScopedKeySet = useMemo(
    () => new Set(scopedCaseRows.map(({ suite: s, tc }) => `${s.id}::${tc.id}`)),
    [scopedCaseRows],
  );

  // Prune stale selected keys when test cases move or get deleted
  useEffect(() => {
    setSelectedRowKeys((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      prev.forEach((k) => {
        if (validScopedKeySet.has(k)) next.add(k);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [validScopedKeySet]);

  const selectedRefs = useMemo<TestCaseRef[]>(() => {
    const refs: TestCaseRef[] = [];
    for (const row of scopedCaseRows) {
      if (selectedRowKeys.has(`${row.suite.id}::${row.tc.id}`)) {
        refs.push({ suiteId: row.suite.id, testCaseId: row.tc.id });
      }
    }
    return refs;
  }, [scopedCaseRows, selectedRowKeys]);

  const visibleSelectedCount = useMemo(
    () => visibleRowKeys.filter((k) => selectedRowKeys.has(k)).length,
    [visibleRowKeys, selectedRowKeys],
  );
  const allVisibleSelected =
    visibleRowKeys.length > 0 && visibleSelectedCount === visibleRowKeys.length;
  const someVisibleSelected =
    visibleSelectedCount > 0 && visibleSelectedCount < visibleRowKeys.length;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someVisibleSelected;
    }
  }, [someVisibleSelected]);

  const toggleSelectAllVisible = () => {
    setSelectedRowKeys((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        visibleRowKeys.forEach((k) => next.delete(k));
      } else {
        visibleRowKeys.forEach((k) => next.add(k));
      }
      return next;
    });
  };

  const toggleRowSelection = (rowKey: string) => {
    setSelectedRowKeys((prev) => {
      const next = new Set(prev);
      if (next.has(rowKey)) next.delete(rowKey);
      else next.add(rowKey);
      return next;
    });
  };

  // Suites available as destination targets in bulk Move to Suite dropdown
  const movableDestinationSuites = useMemo(() => {
    const selectedSuiteIds = new Set(selectedRefs.map((r) => r.suiteId));
    return project.suites.filter((s) => !(selectedSuiteIds.size === 1 && selectedSuiteIds.has(s.id)));
  }, [project.suites, selectedRefs]);

  // Selected case + its owning suite (works in Suite view, Module Folder view, and All Modules view!)
  const selectedRow = useMemo(() => {
    if (!selectedCaseId) return null;
    if (activeSuite) {
      const match = activeSuite.testCases.find((tc) => tc.id === selectedCaseId);
      if (match) return { suite: activeSuite, tc: match };
    }
    for (const row of scopedCaseRows) {
      if (row.tc.id === selectedCaseId) return { suite: row.suite, tc: row.tc };
    }
    return null;
  }, [selectedCaseId, activeSuite, scopedCaseRows]);

  /** A suite's own scenarios plus the project's: the Smart Browser stores its scenarios on the project. */
  const scenariosFor = (s: FeatureSuite) => {
    const own = new Set(s.requirements.map((r) => r.id));
    return [...s.requirements, ...(project.customRequirements ?? []).filter((r) => !own.has(r.id))];
  };

  /** What the suite checks least. The AI is asked for that, so nobody has to count categories. */
  const weakestCategory = (s: FeatureSuite): TestCategory => {
    const count = (c: TestCategory) => s.testCases.filter((tc) => tc.category === c).length;
    const usesApi = Boolean(s.apiContext?.trim()) || s.testCases.some((tc) => basicTestType(tc) === 'api');
    const order: TestCategory[] = ['positive', 'negative', 'boundary', 'security', ...(usesApi ? ['api' as const] : [])];
    return order.reduce((least, c) => (count(c) < count(least) ? c : least));
  };

  const nextCaseId = useMemo(() => {
    if (!activeSuite) return 'TC-001';
    let maxNum = activeSuite.testCases.length;
    for (const tc of activeSuite.testCases) {
      const match = tc.id.match(/(\d+)$/);
      if (match) {
        const num = Number(match[1]);
        if (num > maxNum) maxNum = num;
      }
    }
    return `TC-${String(maxNum + 1).padStart(3, '0')}`;
  }, [activeSuite]);

  // Inline header title & goal commit helpers
  const startEditingHeaderTitle = () => {
    if (!activeSuite) return;
    setHeaderTitleDraft(activeSuite.suiteTitle);
    setEditingHeaderTitle(true);
  };

  const commitHeaderTitle = () => {
    if (!activeSuite) return;
    const trimmed = headerTitleDraft.trim();
    if (trimmed && trimmed !== activeSuite.suiteTitle) {
      onUpdateSuiteMeta(activeSuite.id, { suiteTitle: trimmed });
    }
    setEditingHeaderTitle(false);
  };

  const startEditingHeaderGoal = () => {
    if (!activeSuite) return;
    setHeaderGoalDraft(activeSuite.featureSummary || '');
    setEditingHeaderGoal(true);
  };

  const commitHeaderGoal = () => {
    if (!activeSuite) return;
    const trimmed = headerGoalDraft.trim();
    if (trimmed !== (activeSuite.featureSummary || '').trim()) {
      onUpdateSuiteMeta(activeSuite.id, { featureSummary: trimmed });
    }
    setEditingHeaderGoal(false);
  };

  const commitTreeSuiteRename = (suiteId: string, originalTitle: string) => {
    const trimmed = treeSuiteRenameDraft.trim();
    if (trimmed && trimmed !== originalTitle) {
      onUpdateSuiteMeta(suiteId, { suiteTitle: trimmed });
    }
    setRenamingTreeSuiteId(null);
    setTreeSuiteRenameDraft('');
  };

  const handleSubmitNewFolder = () => {
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    onCreateModuleFolder(trimmed);
    setNewFolderName('');
    setCreatingFolder(false);
    setCollapsedFolders((prev) => ({ ...prev, [trimmed]: false }));
    onSelectSuite(null);
    setScope({ kind: 'module', moduleName: trimmed });
    setSubTab('cases');
    onSelectCase(null);
  };

  const handleCommitRenameFolder = (oldName: string) => {
    const trimmed = renameDraft.trim();
    if (trimmed && trimmed !== oldName) {
      onRenameModuleFolder(oldName, trimmed);
      if (scope.kind === 'module' && scope.moduleName === oldName) {
        setScope({ kind: 'module', moduleName: trimmed });
      }
    }
    setRenamingFolder(null);
    setRenameDraft('');
  };

  const handleRemoveFolder = (folderName: string) => {
    onDeleteModuleFolder(folderName);
    if (scope.kind === 'module' && scope.moduleName === folderName) {
      onSelectSuite(null);
      setScope({ kind: 'all' });
    }
  };

  // Drag-and-drop helpers
  const readDragPayload = (e: DragEvent): DragPayload | null => {
    if (activeDrag) return activeDrag;
    try {
      const raw = e.dataTransfer.getData(DRAG_MIME) || e.dataTransfer.getData('text/plain');
      if (!raw) return null;
      const parsed = JSON.parse(raw) as DragPayload;
      if (parsed && (parsed.kind === 'suite' || parsed.kind === 'cases')) {
        return parsed;
      }
    } catch {
      // Ignore non-JSON drag payloads
    }
    return null;
  };

  const handleDragStartSuite = (e: DragEvent, suiteId: string) => {
    const payload: DragPayload = { kind: 'suite', suiteId };
    setActiveDrag(payload);
    e.dataTransfer.effectAllowed = 'move';
    try {
      e.dataTransfer.setData(DRAG_MIME, JSON.stringify(payload));
      e.dataTransfer.setData('text/plain', JSON.stringify(payload));
    } catch {
      // Fallback to component state
    }
  };

  const handleDragStartCases = (e: DragEvent, rowSuiteId: string, tcId: string) => {
    const key = `${rowSuiteId}::${tcId}`;
    const refs: TestCaseRef[] =
      selectedRowKeys.has(key) && selectedRefs.length > 0
        ? selectedRefs
        : [{ suiteId: rowSuiteId, testCaseId: tcId }];
    const payload: DragPayload = { kind: 'cases', refs };
    setActiveDrag(payload);
    e.dataTransfer.effectAllowed = 'move';
    try {
      e.dataTransfer.setData(DRAG_MIME, JSON.stringify(payload));
      e.dataTransfer.setData('text/plain', JSON.stringify(payload));
    } catch {
      // Fallback to component state
    }
  };

  const handleDragEnd = () => {
    setActiveDrag(null);
    setDropTargetKey(null);
  };

  const handleDropOnFolder = (e: DragEvent, folderName: string) => {
    e.preventDefault();
    e.stopPropagation();
    const payload = readDragPayload(e);
    setDropTargetKey(null);
    setActiveDrag(null);
    if (!payload) return;

    if (payload.kind === 'suite') {
      onMoveSuiteToModule(payload.suiteId, folderName);
      setCollapsedFolders((prev) => ({ ...prev, [folderName]: false }));
    } else if (payload.kind === 'cases') {
      onMoveTestCasesToFolder(payload.refs, folderName);
      setSelectedRowKeys(new Set());
      setCollapsedFolders((prev) => ({ ...prev, [folderName]: false }));
    }
  };

  const handleDropOnSuite = (e: DragEvent, targetSuiteId: string, targetFolderName: string) => {
    e.preventDefault();
    e.stopPropagation();
    const payload = readDragPayload(e);
    setDropTargetKey(null);
    setActiveDrag(null);
    if (!payload) return;

    if (payload.kind === 'cases') {
      onMoveTestCasesToSuite(payload.refs, targetSuiteId);
      setSelectedRowKeys(new Set());
    } else if (payload.kind === 'suite' && payload.suiteId !== targetSuiteId) {
      onMoveSuiteToModule(payload.suiteId, targetFolderName);
    }
  };

  const extraFilterCount = [suiteTagFilter, priorityFilter, reviewFilter, automationFilter].filter((f) => f !== 'all').length;
  const hasActiveFilters =
    typeFilter !== 'all' ||
    extraFilterCount > 0 ||
    searchQuery.trim().length > 0;

  const clearFilters = () => {
    setTypeFilter('all');
    setSuiteTagFilter('all');
    setPriorityFilter('all');
    setReviewFilter('all');
    setAutomationFilter('all');
    setSearchQuery('');
  };

  const folderTreeContent = (
    <div className="flex h-full w-[264px] shrink-0 flex-col border-r border-slate-200 bg-slate-50/60">
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-3.5 py-3">
        <div className="flex items-center gap-1.5 min-w-0">
          <Folder className="h-3.5 w-3.5 shrink-0 text-blue-700" />
          <span className="text-xs font-semibold text-slate-800 truncate">Folders</span>
          <span className="font-mono text-[11px] tabular-nums text-slate-400">
            {moduleGroups.length}
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              setCreatingFolder((prev) => !prev);
              setNewFolderName('');
            }}
            title="New module folder"
            aria-label="Create new module folder"
            className="inline-flex h-6 items-center gap-1 rounded border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
          >
            <FolderPlus className="h-3 w-3 text-blue-700" />
            <span>New</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setFoldersOpen(false);
              setMobileFoldersOpen(false);
            }}
            aria-label="Hide module folders panel"
            className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
          >
            <PanelLeftClose className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Inline Create Folder Form */}
      {creatingFolder && (
        <div className="border-b border-slate-200 bg-white px-3 py-2.5">
          <label htmlFor="new-module-folder-input" className="sr-only">
            Module folder name
          </label>
          <input
            id="new-module-folder-input"
            type="text"
            autoFocus
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleSubmitNewFolder();
              } else if (e.key === 'Escape') {
                setCreatingFolder(false);
                setNewFolderName('');
              }
            }}
            placeholder="e.g. Payments, User Profile..."
            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
          />
          <div className="mt-2 flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => {
                setCreatingFolder(false);
                setNewFolderName('');
              }}
              className="rounded px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!newFolderName.trim()}
              onClick={handleSubmitNewFolder}
              className="rounded bg-blue-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-800 disabled:opacity-50"
            >
              Create
            </button>
          </div>
        </div>
      )}

      {/* Drag Helper Hint while dragging */}
      {activeDrag && (
        <div className="border-b border-blue-200 bg-blue-50/80 px-3 py-1.5 text-[11px] font-medium text-blue-800">
          {activeDrag.kind === 'suite'
            ? 'Drop onto any module folder to move suite'
            : `Drop ${activeDrag.refs.length} case${activeDrag.refs.length === 1 ? '' : 's'} onto a suite or folder`}
        </div>
      )}

      {/* Folder Tree */}
      <div className="flex-1 overflow-y-auto px-2 py-2.5 space-y-1">
        {/* All Modules Root */}
        <button
          type="button"
          onClick={() => {
            onSelectSuite(null);
            setScope({ kind: 'all' });
            setSubTab('cases');
            onSelectCase(null);
            setMobileFoldersOpen(false);
          }}
          className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
            scope.kind === 'all'
              ? 'bg-white text-slate-900 font-semibold shadow-xs border border-slate-200'
              : 'text-slate-700 hover:bg-slate-200/50'
          }`}
        >
          <span className="flex items-center gap-2 truncate">
            <Layers
              className={`h-3.5 w-3.5 shrink-0 ${
                scope.kind === 'all' ? 'text-blue-700' : 'text-slate-400'
              }`}
            />
            <span className="truncate">All Test Cases</span>
          </span>
          <span className="font-mono text-[11px] tabular-nums text-slate-500">
            {totalProjectCases}
          </span>
        </button>

        {/* Module Folders */}
        <div className="pt-2 space-y-1">
          {moduleGroups.length === 0 ? (
            <div className="px-2.5 py-4 text-center text-xs text-slate-500">
              No module folders yet. Create a folder or generate a test suite.
            </div>
          ) : (
            moduleGroups.map((group) => {
              const isCollapsed = Boolean(collapsedFolders[group.name]);
              const isModuleSelected =
                scope.kind === 'module' && scope.moduleName === group.name;
              const isRenaming = renamingFolder === group.name;
              const folderDropKey = `folder::${group.name}`;
              const isFolderDropTarget = dropTargetKey === folderDropKey;

              return (
                <div
                  key={group.name}
                  className="select-none"
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dropTargetKey !== folderDropKey) setDropTargetKey(folderDropKey);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      if (dropTargetKey === folderDropKey) setDropTargetKey(null);
                    }
                  }}
                  onDrop={(e) => handleDropOnFolder(e, group.name)}
                >
                  {isRenaming ? (
                    <div className="flex items-center gap-1 rounded-md border border-blue-300 bg-white px-2 py-1">
                      <input
                        type="text"
                        autoFocus
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onBlur={() => handleCommitRenameFolder(group.name)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleCommitRenameFolder(group.name);
                          if (e.key === 'Escape') {
                            setRenamingFolder(null);
                            setRenameDraft('');
                          }
                        }}
                        className="min-w-0 flex-1 bg-transparent text-xs text-slate-900 focus:outline-none"
                      />
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => handleCommitRenameFolder(group.name)}
                        aria-label="Save module name"
                        className="inline-flex h-5 w-5 items-center justify-center rounded text-emerald-700 hover:bg-emerald-50"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          setRenamingFolder(null);
                          setRenameDraft('');
                        }}
                        aria-label="Cancel rename"
                        className="inline-flex h-5 w-5 items-center justify-center rounded text-slate-400 hover:bg-slate-100"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div
                      className={`group flex items-center justify-between gap-1 rounded-md px-1.5 py-1.5 transition-colors ${
                        isFolderDropTarget
                          ? 'bg-blue-50 text-blue-900 ring-1 ring-blue-500'
                          : isModuleSelected
                            ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                            : 'text-slate-700 hover:bg-slate-200/50'
                      }`}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setCollapsedFolders((prev) => ({
                              ...prev,
                              [group.name]: !prev[group.name],
                            }))
                          }
                          aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} ${group.name}`}
                          className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
                        >
                          {isCollapsed ? (
                            <ChevronRight className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onSelectSuite(null);
                            setScope({ kind: 'module', moduleName: group.name });
                            setSubTab('cases');
                            onSelectCase(null);
                            setMobileFoldersOpen(false);
                          }}
                          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                        >
                          {isCollapsed ? (
                            <Folder className="h-3.5 w-3.5 shrink-0 text-blue-700" />
                          ) : (
                            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-blue-700" />
                          )}
                          <span
                            className={`truncate text-xs ${
                              isModuleSelected ? 'font-semibold text-slate-900' : 'font-medium'
                            }`}
                            title={group.name}
                          >
                            {group.name}
                          </span>
                        </button>
                      </div>

                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onOpenGenerator(group.name)}
                          title={`Generate test suite in ${group.name}`}
                          aria-label={`Generate test suite in ${group.name}`}
                          className="hidden group-hover:inline-flex h-5 w-5 items-center justify-center rounded text-slate-400 hover:bg-blue-50 hover:text-blue-700"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingFolder(group.name);
                            setRenameDraft(group.name);
                          }}
                          title={`Rename ${group.name}`}
                          aria-label={`Rename ${group.name}`}
                          className="hidden group-hover:inline-flex h-5 w-5 items-center justify-center rounded text-slate-400 hover:bg-slate-200 hover:text-slate-700"
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        {group.name !== 'General' && (
                          <button
                            type="button"
                            onClick={() => handleRemoveFolder(group.name)}
                            title={
                              group.suites.length > 0
                                ? `Delete folder (moves suites to General)`
                                : `Delete empty folder ${group.name}`
                            }
                            aria-label={`Delete folder ${group.name}`}
                            className="hidden group-hover:inline-flex h-5 w-5 items-center justify-center rounded text-slate-400 hover:bg-red-50 hover:text-red-700"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                        <span className="pl-1 pr-1 font-mono text-[11px] tabular-nums text-slate-500">
                          {group.caseCount}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Suites nested inside this Module Folder */}
                  {!isCollapsed && (
                    <div className="ml-3.5 mt-0.5 space-y-0.5 border-l border-slate-200 pl-2">
                      {group.suites.length === 0 ? (
                        <div className="flex items-center justify-between px-2 py-1.5 text-[11px] text-slate-400">
                          <span>Empty folder</span>
                          <button
                            type="button"
                            onClick={() => onOpenGenerator(group.name)}
                            className="font-medium text-blue-700 hover:underline"
                          >
                            + Generate
                          </button>
                        </div>
                      ) : (
                        group.suites.map((s) => {
                          const isSuiteSelected =
                            scope.kind === 'suite' && scope.suiteId === s.id;
                          const isRenamingThisSuite = renamingTreeSuiteId === s.id;
                          const isMenuOpen = suiteMenuId === s.id;
                          const suiteDropKey = `suite::${s.id}`;
                          const isSuiteDropTarget = dropTargetKey === suiteDropKey;

                          if (isRenamingThisSuite) {
                            return (
                              <div
                                key={s.id}
                                className="flex items-center gap-1 rounded-md border border-blue-400 bg-white px-2 py-1"
                              >
                                <input
                                  type="text"
                                  autoFocus
                                  value={treeSuiteRenameDraft}
                                  onChange={(e) => setTreeSuiteRenameDraft(e.target.value)}
                                  onBlur={() => commitTreeSuiteRename(s.id, s.suiteTitle)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      commitTreeSuiteRename(s.id, s.suiteTitle);
                                    } else if (e.key === 'Escape') {
                                      setRenamingTreeSuiteId(null);
                                      setTreeSuiteRenameDraft('');
                                    }
                                  }}
                                  className="min-w-0 flex-1 bg-transparent text-xs font-medium text-slate-900 focus:outline-none"
                                />
                                <button
                                  type="button"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={() => commitTreeSuiteRename(s.id, s.suiteTitle)}
                                  aria-label="Save suite name"
                                  className="inline-flex h-5 w-5 items-center justify-center rounded text-emerald-700 hover:bg-emerald-50"
                                >
                                  <Check className="h-3 w-3" />
                                </button>
                              </div>
                            );
                          }

                          return (
                            <div
                              key={s.id}
                              draggable
                              onDragStart={(e) => handleDragStartSuite(e, s.id)}
                              onDragEnd={handleDragEnd}
                              onDragOver={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                e.dataTransfer.dropEffect = 'move';
                                if (dropTargetKey !== suiteDropKey) {
                                  setDropTargetKey(suiteDropKey);
                                }
                              }}
                              onDragLeave={(e) => {
                                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                                  if (dropTargetKey === suiteDropKey) setDropTargetKey(null);
                                }
                              }}
                              onDrop={(e) => handleDropOnSuite(e, s.id, group.name)}
                              className={`group/suite relative flex items-center justify-between gap-1 rounded-md px-2 py-1.5 transition-colors ${
                                isSuiteDropTarget
                                  ? 'bg-blue-50 text-blue-900 ring-1 ring-blue-500'
                                  : isSuiteSelected
                                    ? 'bg-blue-50/80 text-blue-900 font-semibold'
                                    : 'text-slate-600 hover:bg-slate-200/50 hover:text-slate-900'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  onSelectSuite(s.id);
                                  setScope({ kind: 'suite', suiteId: s.id });
                                  onSelectCase(null);
                                  setMobileFoldersOpen(false);
                                }}
                                className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                              >
                                <FileText
                                  className={`h-3 w-3 shrink-0 ${
                                    isSuiteSelected ? 'text-blue-700' : 'text-slate-400'
                                  }`}
                                />
                                <span className="truncate text-xs" title={s.suiteTitle}>
                                  {s.suiteTitle}
                                </span>
                              </button>

                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSuiteMoveSubmenuId(null);
                                    setSuiteMenuId(isMenuOpen ? null : s.id);
                                  }}
                                  aria-label={`Actions for suite ${s.suiteTitle}`}
                                  aria-expanded={isMenuOpen}
                                  className={`${
                                    isMenuOpen
                                      ? 'inline-flex bg-slate-200/80 text-slate-900'
                                      : 'hidden group-hover/suite:inline-flex text-slate-400 hover:bg-slate-200/70 hover:text-slate-800'
                                  } h-5 w-5 items-center justify-center rounded`}
                                >
                                  <MoreHorizontal className="h-3.5 w-3.5" />
                                </button>
                                <span className="font-mono text-[11px] tabular-nums text-slate-400">
                                  {s.testCases.length}
                                </span>
                              </div>

                              {/* Suite `...` Popover Menu */}
                              {isMenuOpen && (
                                <>
                                  <div
                                    className="fixed inset-0 z-30"
                                    onClick={() => {
                                      setSuiteMenuId(null);
                                      setSuiteMoveSubmenuId(null);
                                    }}
                                    aria-hidden="true"
                                  />
                                  <div
                                    role="menu"
                                    className="absolute right-0 top-full z-40 mt-1 w-48 rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
                                  >
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => {
                                        setSuiteMenuId(null);
                                        setRenamingTreeSuiteId(s.id);
                                        setTreeSuiteRenameDraft(s.suiteTitle);
                                      }}
                                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-50 hover:text-slate-900"
                                    >
                                      <Pencil className="h-3.5 w-3.5 text-slate-400" />
                                      <span>Rename</span>
                                    </button>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => {
                                        setSuiteMenuId(null);
                                        onSelectSuite(s.id);
                                        setScope({ kind: 'suite', suiteId: s.id });
                                        setSubTab('cases');
                                        setHeaderGoalDraft(s.featureSummary || '');
                                        setTimeout(() => setEditingHeaderGoal(true), 0);
                                        setMobileFoldersOpen(false);
                                      }}
                                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-50 hover:text-slate-900"
                                    >
                                      <FileText className="h-3.5 w-3.5 text-slate-400" />
                                      <span>Edit Goal</span>
                                    </button>
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() =>
                                        setSuiteMoveSubmenuId((prev) =>
                                          prev === s.id ? null : s.id,
                                        )
                                      }
                                      className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-50 hover:text-slate-900"
                                    >
                                      <span className="flex items-center gap-2">
                                        <FolderInput className="h-3.5 w-3.5 text-slate-400" />
                                        <span>Move to Folder</span>
                                      </span>
                                      <ChevronDown
                                        className={`h-3 w-3 text-slate-400 transition-transform ${
                                          suiteMoveSubmenuId === s.id ? 'rotate-180' : ''
                                        }`}
                                      />
                                    </button>
                                    {suiteMoveSubmenuId === s.id && (
                                      <div className="mx-2 my-1 rounded-md border border-slate-100 bg-slate-50/80 py-1">
                                        {allModuleNames.map((folderOption) => {
                                          const isCurrent = getSuiteModule(s) === folderOption;
                                          return (
                                            <button
                                              key={folderOption}
                                              type="button"
                                              onClick={() => {
                                                onMoveSuiteToModule(s.id, folderOption);
                                                setSuiteMenuId(null);
                                                setSuiteMoveSubmenuId(null);
                                              }}
                                              className="flex w-full items-center justify-between gap-2 px-2.5 py-1 text-left text-[11px] text-slate-700 hover:bg-white hover:text-slate-900"
                                            >
                                              <span className="truncate">{folderOption}</span>
                                              {isCurrent && (
                                                <Check className="h-3 w-3 shrink-0 text-blue-700" />
                                              )}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    )}
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => {
                                        setSuiteMenuId(null);
                                        onDuplicateSuite(s.id);
                                      }}
                                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-50 hover:text-slate-900"
                                    >
                                      <Copy className="h-3.5 w-3.5 text-slate-400" />
                                      <span>Duplicate</span>
                                    </button>
                                    <div className="my-1 border-t border-slate-100" />
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => {
                                        setSuiteMenuId(null);
                                        onDeleteSuite(s.id);
                                      }}
                                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-red-700 hover:bg-red-50"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                      <span>Delete Suite</span>
                                    </button>
                                  </div>
                                </>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

    </div>
  );

  // Empty project state (no suites and no custom folders)
  if (project.suites.length === 0 && moduleGroups.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-6 py-24 text-center">
        <h1 className="font-display text-xl font-bold text-slate-900">
          No test cases in {project.name} yet
        </h1>
        <p className="mt-2 max-w-md text-sm text-slate-600">
          Test your application in the Smart Browser and it writes the cases for you. Or generate them from a
          description or document.
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={onOpenSmartBrowser}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
          >
            <Sparkles className="h-4 w-4" />
            <span>Open Smart Browser</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenGenerator()}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <FileText className="h-4 w-4 text-blue-700" />
            <span>Generate from a description</span>
          </button>
        </div>
      </div>
    );
  }

  const scopedRefs: TestCaseRef[] = scopedCaseRows.map((r) => ({
    suiteId: r.suite.id,
    testCaseId: r.tc.id,
  }));

  const currentModuleName = activeSuite
    ? getSuiteModule(activeSuite)
    : scope.kind === 'module'
      ? scope.moduleName
      : 'All Test Cases';

  return (
    <div className="flex h-full min-h-0 flex-1 overflow-hidden">
      {/* Desktop Module Folders Pane */}
      {foldersOpen && <div className="hidden md:flex h-full">{folderTreeContent}</div>}

      {/* Mobile / Tablet Module Folders Drawer */}
      {mobileFoldersOpen && (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <div
            className="fixed inset-0 bg-slate-900/35"
            onClick={() => setMobileFoldersOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full shadow-xl">{folderTreeContent}</div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Header: Full-Width Breadcrumb, Inline-Editable Suite Title & Goal, and Action Bar */}
        <div className="border-b border-slate-200 bg-white px-6 py-4">
          {/* Row 1: Interactive Breadcrumb (left) + Inline Suite Metadata (right) */}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-slate-500">
            {/* Breadcrumb Navigation */}
            <nav aria-label="Test cases breadcrumb" className="flex min-w-0 flex-wrap items-center gap-1.5">
              {!foldersOpen && (
                <button
                  type="button"
                  onClick={() => setFoldersOpen(true)}
                  className="hidden md:inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap mr-1"
                >
                  <PanelLeftOpen className="h-3 w-3 text-blue-700" />
                  <span>Folders</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setMobileFoldersOpen(true)}
                className="md:hidden inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap mr-1"
              >
                <Folder className="h-3 w-3 text-blue-700" />
                <span>Folders</span>
              </button>

              {(activeSuite || scope.kind !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  onSelectSuite(null);
                  setScope({ kind: 'all' });
                  onSelectCase(null);
                }}
                className="whitespace-nowrap font-medium text-slate-500 transition-colors hover:text-blue-700 hover:underline"
              >
                All Test Cases
              </button>
              )}

              {activeSuite ? (
                <>
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-300" aria-hidden="true" />
                  <label className="inline-flex items-center gap-1 text-xs text-slate-600">
                    <Folder className="h-3.5 w-3.5 text-blue-700 shrink-0" />
                    <span className="sr-only">Move suite to module folder</span>
                    <select
                      value={getSuiteModule(activeSuite)}
                      onChange={(e) => onMoveSuiteToModule(activeSuite.id, e.target.value)}
                      aria-label="Module folder"
                      className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-800 hover:border-slate-300 focus:border-blue-600 focus:outline-none"
                    >
                      {allModuleNames.map((modName) => (
                        <option key={modName} value={modName}>
                          {modName}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              ) : scope.kind === 'module' ? (
                <>
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-300" aria-hidden="true" />
                  <span className="inline-flex items-center gap-1 font-semibold text-slate-900">
                    <Folder className="h-3.5 w-3.5 text-blue-700 shrink-0" />
                    <span>{scope.moduleName}</span>
                  </span>
                </>
              ) : null}
            </nav>

            {activeSuiteMeta && activeSuiteMeta.executed > 0 && (
              <button
                type="button"
                onClick={() => onOpenRuns?.()}
                className="inline-flex items-center gap-1.5 whitespace-nowrap font-medium tabular-nums hover:underline"
              >
                <span>Last run:</span>
                {activeSuiteMeta.pass > 0 && <span className="text-emerald-700">{activeSuiteMeta.pass} passed</span>}
                {activeSuiteMeta.fail > 0 && <span className="text-red-700">{activeSuiteMeta.fail} failed</span>}
                {activeSuiteMeta.blocked > 0 && <span className="text-amber-700">{activeSuiteMeta.blocked} blocked</span>}
              </button>
            )}
          </div>

          {/* Row 2: Full-Width Suite Title & Editable Goal / Description */}
          <div className="mt-2 w-full">
            {activeSuite ? (
              editingHeaderTitle ? (
                <div className="w-full">
                  <input
                    type="text"
                    autoFocus
                    value={headerTitleDraft}
                    onChange={(e) => setHeaderTitleDraft(e.target.value)}
                    onBlur={commitHeaderTitle}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitHeaderTitle();
                      } else if (e.key === 'Escape') {
                        setEditingHeaderTitle(false);
                      }
                    }}
                    placeholder="Enter suite name..."
                    aria-label="Edit suite title"
                    className="w-full rounded-lg border border-blue-500 bg-white px-3 py-1.5 font-display text-xl font-bold tracking-tight text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                  <div className="mt-1 text-[11px] text-slate-400">
                    Press Enter to save · Esc to cancel
                  </div>
                </div>
              ) : (
                <div className="group/title flex w-full items-center gap-2 min-w-0">
                  <h1
                    onClick={startEditingHeaderTitle}
                    title="Click to rename suite"
                    className="cursor-text font-display text-xl font-bold tracking-tight text-slate-900 hover:text-blue-800 transition-colors"
                  >
                    {activeSuite.suiteTitle}
                  </h1>
                  <button
                    type="button"
                    onClick={startEditingHeaderTitle}
                    aria-label="Rename suite"
                    title="Rename suite"
                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-400 opacity-75 hover:bg-slate-100 hover:text-blue-700 hover:opacity-100 transition-colors"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                </div>
              )
            ) : (
              <h1 className="font-display text-xl font-bold tracking-tight text-slate-900">
                {scope.kind === 'module' ? scope.moduleName : 'Test Cases'}
              </h1>
            )}

            {/* Full-Width Editable Suite Goal / Objective */}
            {activeSuite ? (
              editingHeaderGoal ? (
                <div className="mt-2 w-full">
                  <textarea
                    rows={3}
                    autoFocus
                    value={headerGoalDraft}
                    onChange={(e) => setHeaderGoalDraft(e.target.value)}
                    onBlur={commitHeaderGoal}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        commitHeaderGoal();
                      } else if (e.key === 'Escape') {
                        setEditingHeaderGoal(false);
                      }
                    }}
                    placeholder="Describe what this suite verifies and what is out of scope..."
                    aria-label="Edit suite goal or testing objective"
                    className="w-full rounded-lg border border-blue-500 bg-white px-3 py-2 text-sm leading-relaxed text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                  <div className="mt-1 text-[11px] text-slate-400">
                    Press Enter to save · Shift+Enter for new line · Esc to cancel
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={startEditingHeaderGoal}
                  className="group/goal mt-1.5 flex w-full items-start gap-2 rounded-md -mx-1.5 px-1.5 py-1 text-left text-sm leading-relaxed hover:bg-slate-50 transition-colors"
                >
                  {activeSuite.featureSummary?.trim() ? (
                    <span className="flex-1 text-slate-600 group-hover/goal:text-slate-900">
                      {activeSuite.featureSummary}
                    </span>
                  ) : (
                    <span className="flex-1 italic text-slate-400 group-hover/goal:text-blue-700">
                      + Add suite goal or testing objective...
                    </span>
                  )}
                  <Pencil className="mt-1 h-3.5 w-3.5 shrink-0 text-slate-400 opacity-0 group-hover/goal:opacity-100 transition-opacity" />
                </button>
              )
            ) : (
              <p className="mt-1 text-sm text-slate-600 tabular-nums">
                {scopedCaseRows.length} test case{scopedCaseRows.length === 1 ? '' : 's'} in {scopedSuites.length} suite
                {scopedSuites.length === 1 ? '' : 's'}
              </p>
            )}
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs font-medium">
            {activeSuite && activeSuite.testCases.length > 0 && (
              <button
                type="button"
                onClick={() => onRunInBrowser(scopedRefs)}
                title="The AI runs every case of this suite in a real browser"
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-blue-700 px-3 py-2 text-white hover:bg-blue-800"
              >
                <PlayCircle className="h-3.5 w-3.5" />
                <span>Run all in browser</span>
              </button>
            )}
            <div className="relative">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={addMenuOpen}
                disabled={Boolean(expandingCategory)}
                onClick={() => setAddMenuOpen((prev) => !prev)}
                className={`${activeSuite && activeSuite.testCases.length > 0 ? SECONDARY : 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-blue-700 px-3 py-2 text-white hover:bg-blue-800'} disabled:opacity-60`}
              >
                {expandingCategory ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                <span>{expandingCategory ? 'Finding missing cases…' : 'Add test cases'}</span>
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
              {addMenuOpen && (
                <>
                  <div className="fixed inset-0 z-20" onClick={() => setAddMenuOpen(false)} aria-hidden="true" />
                  <div role="menu" className="absolute left-0 z-30 mt-1.5 w-72 rounded-lg border border-slate-200 bg-white py-1.5 shadow-lg">
                    {([
                      ['Test in Smart Browser', 'Writes cases from what really happened', onOpenSmartBrowser],
                      ['Generate from a description', 'Or from a document or user story', () => onOpenGenerator(activeSuite || scope.kind === 'module' ? currentModuleName : undefined)],
                      ...(activeSuite
                        ? ([
                            ['Find missing cases with AI', 'Adds 3 cases for what is checked least', () => void onExpandCategory(activeSuite, weakestCategory(activeSuite))],
                            ['Write one yourself', 'Title, steps and expected result', () => setAddModalOpen(true)],
                          ] as const)
                        : []),
                    ] as Array<readonly [string, string, () => void]>).map(([label, help, action]) => (
                      <button
                        key={label}
                        type="button"
                        role="menuitem"
                        onClick={() => { setAddMenuOpen(false); action(); }}
                        className="block w-full px-3.5 py-2 text-left hover:bg-slate-50"
                      >
                        <span className="block text-slate-900">{label}</span>
                        <span className="block font-normal text-slate-500">{help}</span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
            {scopedRefs.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => (activeSuite ? onStartRunFromSuite(activeSuite) : onStartRunFromRefs(scopedRefs, `${currentModuleName} — Test Cycle`))}
                  title="Run by hand and record the results"
                  className={SECONDARY}
                >
                  <span>Start test run</span>
                </button>
                <button
                  type="button"
                  onClick={() => (activeSuite ? onCreatePlanFromSuite(activeSuite) : onCreatePlanFromRefs(scopedRefs, `${currentModuleName} — Test Plan`))}
                  className={SECONDARY}
                >
                  <span>Create test plan</span>
                </button>
              </>
            )}
            {activeSuite && (activeSuite.requirements.length > 0 || activeSuite.riskAreas.length > 0) && (
              <button
                type="button"
                onClick={() => { setSubTab(subTab === 'risks' ? 'cases' : 'risks'); onSelectCase(null); }}
                className="ml-auto whitespace-nowrap font-semibold text-blue-700 hover:underline"
              >
                {subTab === 'risks' ? 'Back to test cases' : 'Scenarios and risks'}
              </button>
            )}
          </div>
        </div>

        {activeSuite && subTab === 'risks' ? (
          <div className="flex-1 overflow-y-auto bg-slate-50/50">
            <RiskAnalysisView
              suite={activeSuite}
              onRefineRequirement={() => onRefineRequirement(activeSuite)}
            />
          </div>
        ) : (
          <>
            {/* Filter Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-6 py-3">
              <div role="group" aria-label="Kind of testing" className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/60 p-0.5">
                {[{ id: 'all' as const, label: 'All' }, ...BASIC_TEST_TYPES].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={typeFilter === t.id}
                    onClick={() => setTypeFilter(t.id)}
                    className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      typeFilter === t.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {t.label}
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
                    placeholder="Search test cases"
                    aria-label="Search test cases"
                    className="w-56 rounded-md border border-slate-300 bg-white py-1.5 pl-8 pr-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>

                <button
                  type="button"
                  aria-expanded={filtersOpen}
                  onClick={() => setFiltersOpen((prev) => !prev)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Filters{extraFilterCount > 0 ? ` (${extraFilterCount})` : ''}
                </button>
              </div>

              {filtersOpen && <div className="flex w-full flex-wrap items-center gap-2">
                <select
                  value={suiteTagFilter}
                  onChange={(e) => setSuiteTagFilter(e.target.value as 'all' | SuiteTag)}
                  aria-label="Filter by suite tag"
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
                >
                  <option value="all">Any tag</option>
                  {CORE_SUITE_TAGS.map((tag) => (
                    <option key={tag} value={tag}>
                      {tag}
                    </option>
                  ))}
                </select>

                <select
                  value={reviewFilter}
                  onChange={(e) =>
                    setReviewFilter(e.target.value as 'all' | TestCaseReviewStatus)
                  }
                  aria-label="Filter by review status"
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
                >
                  <option value="all">Any review status</option>
                  {ALL_REVIEW_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>

                <select
                  value={automationFilter}
                  onChange={(e) =>
                    setAutomationFilter(e.target.value as 'all' | AutomationReadiness)
                  }
                  aria-label="Filter by automation readiness"
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
                >
                  <option value="all">Any automation</option>
                  {ALL_AUTOMATION_READINESS.map((mode) => (
                    <option key={mode} value={mode}>
                      {mode}
                    </option>
                  ))}
                </select>

                <select
                  value={priorityFilter}
                  onChange={(e) => setPriorityFilter(e.target.value as 'all' | TestPriority)}
                  aria-label="Filter by priority"
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
                >
                  <option value="all">Any priority</option>
                  <option value="P0">P0</option>
                  <option value="P1">P1</option>
                  <option value="P2">P2</option>
                  <option value="P3">P3</option>
                </select>
                {hasActiveFilters && (
                  <button type="button" onClick={clearFilters} className="text-xs font-medium text-blue-700 hover:underline">Clear all</button>
                )}
              </div>}
            </div>

            {/* Bulk Selection Action Bar */}
            {selectedRefs.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-blue-200 bg-blue-50/75 px-6 py-2.5 text-xs">
                <div className="flex items-center gap-3">
                  <span className="font-semibold text-blue-900 tabular-nums">
                    {selectedRefs.length} test case{selectedRefs.length === 1 ? '' : 's'} selected
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedRowKeys(new Set())}
                    className="font-medium text-blue-700 hover:underline"
                  >
                    Clear
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onRunInBrowser(selectedRefs)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap"
                  >
                    <PlayCircle className="h-3.5 w-3.5" />
                    <span>Run in browser</span>
                  </button>
                  <select
                    value=""
                    aria-label="Set review status of the selected test cases"
                    onChange={(e) => {
                      onBulkUpdateTestCasesReview(selectedRefs, e.target.value as TestCaseReviewStatus);
                      setSelectedRowKeys(new Set());
                    }}
                    className={BULK_SELECT}
                  >
                    <option value="" disabled>Set review…</option>
                    {ALL_REVIEW_STATUSES.map((st) => <option key={st}>{st}</option>)}
                  </select>
                  <select
                    value=""
                    aria-label="Set automation of the selected test cases"
                    onChange={(e) => {
                      for (const ref of selectedRefs) {
                        const tc = project.suites.find((item) => item.id === ref.suiteId)?.testCases.find((item) => item.id === ref.testCaseId);
                        if (tc) onUpdateTestCase(ref.suiteId, { ...tc, automationReadiness: e.target.value as AutomationReadiness });
                      }
                      setSelectedRowKeys(new Set());
                    }}
                    className={BULK_SELECT}
                  >
                    <option value="" disabled>Set automation…</option>
                    {ALL_AUTOMATION_READINESS.map((mode) => <option key={mode}>{mode}</option>)}
                  </select>

                  {/* Move Selected to Another Suite */}
                  {movableDestinationSuites.length > 0 && (
                    <div className="inline-flex items-center gap-1.5">
                      <select
                        value={bulkMoveTargetId}
                        onChange={(e) => {
                          const targetId = e.target.value;
                          if (!targetId) return;
                          onMoveTestCasesToSuite(selectedRefs, targetId);
                          setBulkMoveTargetId('');
                          setSelectedRowKeys(new Set());
                        }}
                        aria-label="Move selected test cases to suite"
                        className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none"
                      >
                        <option value="">Move to suite…</option>
                        {moduleGroups.map((group) => {
                          const targets = group.suites.filter((s) =>
                            movableDestinationSuites.some((m) => m.id === s.id),
                          );
                          if (targets.length === 0) return null;
                          return (
                            <optgroup key={group.name} label={group.name}>
                              {targets.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.suiteTitle}
                                </option>
                              ))}
                            </optgroup>
                          );
                        })}
                      </select>
                    </div>
                  )}

                  {/* Start Targeted Run */}
                  <button
                    type="button"
                    onClick={() => {
                      const label = activeSuite
                        ? `${activeSuite.suiteTitle} (${selectedRefs.length} Selected)`
                        : `Targeted Run (${selectedRefs.length} Cases)`;
                      onStartRunFromRefs(selectedRefs, label);
                      setSelectedRowKeys(new Set());
                    }}
                    className={BULK_SELECT}
                  >
                    <span>Start test run</span>
                  </button>
                </div>
              </div>
            )}

            {expandError && (
              <div className="flex items-center justify-between gap-3 border-b border-red-200 bg-red-50 px-6 py-2.5 text-xs text-red-800">
                <div className="flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
                  <span>{expandError}</span>
                </div>
                <button
                  type="button"
                  onClick={onClearExpandError}
                  className="font-medium underline hover:text-red-950"
                >
                  Dismiss
                </button>
              </div>
            )}

            {/* Data Grid */}
            <div className="flex-1 overflow-auto bg-white">
              {filteredRows.length === 0 ? (
                <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
                  <p className="font-display text-base font-semibold text-slate-900">
                    {hasActiveFilters
                      ? 'No matching test cases'
                      : scope.kind === 'module'
                        ? `No test cases in "${scope.moduleName}" yet`
                        : 'No test cases in this suite yet'}
                  </p>
                  <p className="mt-1 max-w-sm text-sm text-slate-500">
                    {hasActiveFilters
                      ? 'Nothing matches your search or filters.'
                      : 'Use "Add test cases" above, or drag a suite into this folder.'}
                  </p>
                  {hasActiveFilters ? (
                    <button
                      type="button"
                      onClick={clearFilters}
                      className="mt-4 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Clear Filters
                    </button>
                  ) : activeSuite ? (
                    <button
                      type="button"
                      onClick={() => setAddModalOpen(true)}
                      className="mt-4 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800"
                    >
                      Add First Test Case
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenGenerator(scope.kind === 'module' ? scope.moduleName : undefined)
                      }
                      className="mt-4 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800"
                    >
                      Generate Test Suite
                    </button>
                  )}
                </div>
              ) : (
                <table className="w-full border-collapse text-left">
                  <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <tr>
                      <th className="w-12 py-2.5 pl-4 pr-1 font-medium">
                        <input
                          ref={selectAllRef}
                          type="checkbox"
                          checked={allVisibleSelected}
                          onChange={toggleSelectAllVisible}
                          aria-label="Select all visible test cases"
                          className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600/20"
                        />
                      </th>
                      <th className="w-24 py-2.5 pl-1 pr-3 font-medium">ID</th>
                      <th className="py-2.5 px-3 font-medium">Test case</th>
                      {!activeSuite && (
                        <th className="hidden lg:table-cell w-48 py-2.5 px-3 font-medium">
                          Suite
                        </th>
                      )}
                      <th className="w-20 py-2.5 px-3 font-medium">Priority</th>
                      <th className="w-28 py-2.5 pl-3 pr-6 font-medium text-right">
                        Last run
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {filteredRows.map(({ suite: rowSuite, moduleName, tc }) => {
                      const rowKey = `${rowSuite.id}::${tc.id}`;
                      const isInspected =
                        selectedRow?.suite.id === rowSuite.id && selectedRow?.tc.id === tc.id;
                      const isChecked = selectedRowKeys.has(rowKey);
                      const latest = latestStatusByKey.get(rowKey);
                      const statusLabel = latest && latest.status !== 'Not Run' ? latest.status : 'Unrun';
                      const reviewStatus: TestCaseReviewStatus = tc.reviewStatus ?? 'Draft';
                      const angle = caseAngle(tc);

                      return (
                        <tr
                          key={rowKey}
                          draggable
                          onDragStart={(e) => handleDragStartCases(e, rowSuite.id, tc.id)}
                          onDragEnd={handleDragEnd}
                          onClick={() => {
                            if (rowSuite.id !== suite?.id) {
                              onSelectSuite(rowSuite.id);
                            }
                            onSelectCase(tc.id);
                          }}
                          className={`group/row cursor-pointer transition-colors ${
                            isChecked
                              ? 'bg-blue-50/45'
                              : isInspected
                                ? 'bg-blue-50/60'
                                : 'hover:bg-slate-50'
                          }`}
                        >
                          <td
                            className="py-3 pl-4 pr-1 align-top whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="flex items-center gap-1">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => toggleRowSelection(rowKey)}
                                aria-label={`Select test case ${tc.id}`}
                                className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700 focus:ring-blue-600/20"
                              />
                              <span
                                title="Drag to move to another suite or folder"
                                className="cursor-grab text-slate-300 opacity-0 group-hover/row:opacity-100 transition-opacity active:cursor-grabbing"
                              >
                                <GripVertical className="h-3.5 w-3.5" />
                              </span>
                            </div>
                          </td>
                          <td className="py-3 pl-1 pr-3 align-top font-mono text-xs font-medium tabular-nums text-slate-600 whitespace-nowrap">
                            {tc.id}
                          </td>
                          <td className="py-3 px-3 align-top">
                            <div className="font-medium leading-snug text-slate-900">
                              {tc.title}
                            </div>
                            <div className="mt-0.5 text-xs text-slate-500">
                              {basicTestTypeLabel(tc)}
                              {angle && ` · ${angle}`}
                              {reviewStatus === 'Needs Update' && <span className="text-amber-700"> · Needs update</span>}
                            </div>
                          </td>
                          {!activeSuite && (
                            <td className="hidden lg:table-cell py-3 px-3 align-top text-xs">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectSuite(rowSuite.id);
                                  setScope({ kind: 'suite', suiteId: rowSuite.id });
                                }}
                                title={`${moduleName} / ${rowSuite.suiteTitle}`}
                                className="block truncate max-w-[180px] text-xs text-blue-700 hover:underline text-left"
                              >
                                {rowSuite.suiteTitle}
                              </button>
                            </td>
                          )}
                          <td
                            className={`py-3 px-3 align-top font-mono text-xs tabular-nums whitespace-nowrap ${getPriorityTextColor(
                              tc.priority,
                            )}`}
                          >
                            {tc.priority}
                          </td>
                          <td
                            className={`py-3 pl-3 pr-6 align-top text-right text-xs whitespace-nowrap ${getStatusTextColor(
                              statusLabel,
                            )}`}
                          >
                            {statusLabel === 'Unrun' ? 'Not run' : statusLabel}
                            <button
                              type="button"
                              aria-label={`Run ${tc.id} in browser`}
                              title="The AI runs this case in a real browser"
                              onClick={(e) => {
                                e.stopPropagation();
                                onRunInBrowser([{ suiteId: rowSuite.id, testCaseId: tc.id }]);
                              }}
                              className="ml-auto mt-1 flex items-center gap-1 font-medium text-blue-700 hover:underline"
                            >
                              <PlayCircle className="h-3.5 w-3.5" />
                              <span>Run</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}

                    {expandingCategory &&
                      [0, 1, 2].map((row) => (
                        <tr key={`skeleton-${row}`} className="animate-pulse">
                          <td className="py-3.5 pl-4 pr-1">
                            <div className="h-3.5 w-3.5 rounded bg-slate-200" />
                          </td>
                          <td className="py-3.5 pl-1 pr-3">
                            <div className="h-3.5 w-14 rounded bg-slate-200" />
                          </td>
                          <td className="py-3.5 px-3">
                            <div className="h-4 w-3/4 rounded bg-slate-200" />
                            <div className="mt-1.5 h-3 w-1/3 rounded bg-slate-100" />
                          </td>
                          {!activeSuite && (
                            <td className="hidden lg:table-cell py-3.5 px-3">
                              <div className="h-3.5 w-28 rounded bg-slate-200" />
                            </td>
                          )}
                          <td className="py-3.5 px-3">
                            <div className="h-3.5 w-8 rounded bg-slate-200" />
                          </td>
                          <td className="py-3.5 pl-3 pr-6">
                            <div className="ml-auto h-3.5 w-14 rounded bg-slate-200" />
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}
      </div>

      {/* Desktop Split Inspector */}
      {selectedRow && subTab === 'cases' && (
        <div className="hidden xl:block w-[460px] 2xl:w-[520px] shrink-0 h-full overflow-hidden">
          <TestCaseInspector
            testCase={selectedRow.tc}
            onOpenScenarios={onOpenScenarios}
            requirements={scenariosFor(selectedRow.suite)}
            linkedPlanNames={
              planNamesByKey.get(`${selectedRow.suite.id}::${selectedRow.tc.id}`) ?? []
            }
            latestRunSummary={
              latestStatusByKey.get(`${selectedRow.suite.id}::${selectedRow.tc.id}`) ?? null
            }
            onRunInBrowser={() => onRunInBrowser([{ suiteId: selectedRow.suite.id, testCaseId: selectedRow.tc.id }])}
            onUpdate={(updated) => onUpdateTestCase(selectedRow.suite.id, updated)}
            onDelete={(id) => {
              onDeleteTestCase(selectedRow.suite.id, id);
              onSelectCase(null);
            }}
            onClose={() => onSelectCase(null)}
          />
        </div>
      )}

      {/* Tablet / Mobile Overlay Inspector */}
      {selectedRow && subTab === 'cases' && (
        <div className="fixed inset-0 z-40 flex justify-end xl:hidden">
          <div
            className="fixed inset-0 bg-slate-900/35"
            onClick={() => onSelectCase(null)}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full w-full max-w-xl shadow-xl">
            <TestCaseInspector
              testCase={selectedRow.tc}
              onOpenScenarios={onOpenScenarios}
            requirements={scenariosFor(selectedRow.suite)}
              linkedPlanNames={
                planNamesByKey.get(`${selectedRow.suite.id}::${selectedRow.tc.id}`) ?? []
              }
              latestRunSummary={
                latestStatusByKey.get(`${selectedRow.suite.id}::${selectedRow.tc.id}`) ?? null
              }
              onRunInBrowser={() => onRunInBrowser([{ suiteId: selectedRow.suite.id, testCaseId: selectedRow.tc.id }])}
            onUpdate={(updated) => onUpdateTestCase(selectedRow.suite.id, updated)}
              onDelete={(id) => {
                onDeleteTestCase(selectedRow.suite.id, id);
                onSelectCase(null);
              }}
              onClose={() => onSelectCase(null)}
            />
          </div>
        </div>
      )}

      {addModalOpen && activeSuite && (
        <AddTestCaseModal
          nextId={nextCaseId}
          requirements={scenariosFor(activeSuite)}
          onAdd={(newCase) => {
            onAddTestCase(activeSuite.id, newCase);
            onSelectCase(newCase.id);
          }}
          onClose={() => setAddModalOpen(false)}
        />
      )}
    </div>
  );
}

import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardList,
  Download,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react';
import {
  ALL_CATEGORIES,
  CATEGORY_META,
  inferModuleName,
  type ExecutionStatus,
  type QAProject,
  type TestCase,
  type TestCaseRef,
  type TestCategory,
} from '../types/qa';
import {
  exportTraceabilityToCsv,
  slugifyFilename,
  triggerFileDownload,
  type TraceabilityExportRow,
} from '../utils/exportSuite';
import type { GenerateFromRequirementPayload } from './RequirementsView';

interface TraceabilityViewProps {
  project: QAProject;
  onJumpToTestCase: (suiteId: string, testCaseId: string) => void;
  onCreatePlanFromRefs: (refs: TestCaseRef[], defaultName: string) => void;
  onGenerateCasesForRequirement: (payload: GenerateFromRequirementPayload) => void;
  onOpenGenerator: () => void;
}

type CoverageState = 'Covered' | 'Uncovered' | 'Needs Update';
type MatrixFilter =
  | 'all'
  | 'Uncovered'
  | 'Needs Update'
  | 'Covered'
  | 'Fail'
  | 'Pass'
  | 'Unrun';

interface LinkedCaseRef {
  suiteId: string;
  testCase: TestCase;
}

interface MatrixRow {
  key: string;
  scopeId: string; // suiteId or '__standalone__'
  scopeTitle: string;
  moduleName: string;
  requirementId: string;
  requirementTitle: string;
  requirementDescription: string;
  acceptanceCriteria?: string;
  sourceRef: string;
  jiraId?: string;
  prReference?: string;
  priority: string;
  linkedCases: LinkedCaseRef[];
  categories: TestCategory[];
  planNames: string[];
  coverageState: CoverageState;
  verdict: 'Pass' | 'Fail' | 'Blocked' | 'Partial' | 'Unrun';
  latestRawStatus: ExecutionStatus | 'Unrun';
}

function getVerdictColor(verdict: MatrixRow['verdict']): string {
  switch (verdict) {
    case 'Pass':
      return 'text-emerald-700 font-semibold';
    case 'Fail':
      return 'text-red-700 font-semibold';
    case 'Blocked':
    case 'Partial':
      return 'text-amber-700 font-medium';
    default:
      return 'text-slate-500';
  }
}

/** Plain words for what the linked cases check, and what nobody checks yet. */
const checksOf = (categories: TestCategory[]) => {
  const has = (c: TestCategory) => categories.includes(c);
  const parts = [(has('positive') || has('api')) && 'Normal use', has('negative') && 'Error cases', has('boundary') && 'Edge cases', has('security') && 'Security'].filter(Boolean);
  return (
    <>
      {parts.join(', ')}
      {!has('negative') && !has('boundary') && <span className="mt-0.5 block text-amber-700">No error or edge cases yet</span>}
    </>
  );
};

export function TraceabilityView({
  project,
  onJumpToTestCase,
  onCreatePlanFromRefs,
  onGenerateCasesForRequirement,
  onOpenGenerator,
}: TraceabilityViewProps) {
  const [suiteFilter, setSuiteFilter] = useState<string>('all');
  const [matrixFilter, setMatrixFilter] = useState<MatrixFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Latest execution status per (suiteId::testCaseId)
  const latestStatusMap = useMemo(() => {
    const map = new Map<string, ExecutionStatus>();
    for (const run of project.testRuns) {
      for (const entry of run.entries) {
        const k = `${entry.suiteId}::${entry.testCaseId}`;
        if (!map.has(k)) {
          map.set(k, entry.status);
        }
      }
    }
    return map;
  }, [project.testRuns]);

  // Plans covering each (suiteId::testCaseId)
  const planMap = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const plan of project.testPlans) {
      for (const ref of plan.testCaseRefs) {
        const k = `${ref.suiteId}::${ref.testCaseId}`;
        const list = map.get(k) ?? [];
        if (!list.includes(plan.id)) list.push(plan.id);
        map.set(k, list);
      }
    }
    return map;
  }, [project.testPlans]);

  const rows: MatrixRow[] = useMemo(() => {
    const result: MatrixRow[] = [];

    const buildMetrics = (
      linkedCases: LinkedCaseRef[],
      needsUpdateFlag?: boolean,
    ): {
      categories: TestCategory[];
      planNames: string[];
      coverageState: CoverageState;
      verdict: MatrixRow['verdict'];
      latestRawStatus: ExecutionStatus | 'Unrun';
    } => {
      const categorySet = new Set<TestCategory>();
      const planSet = new Set<string>();
      const statuses: Array<ExecutionStatus | 'Unrun'> = [];

      for (const item of linkedCases) {
        categorySet.add(item.testCase.category);
        const k = `${item.suiteId}::${item.testCase.id}`;
        const plansForCase = planMap.get(k) ?? [];
        plansForCase.forEach((p) => planSet.add(p));
        statuses.push(latestStatusMap.get(k) ?? 'Unrun');
      }

      let verdict: MatrixRow['verdict'] = 'Unrun';
      let latestRawStatus: ExecutionStatus | 'Unrun' = 'Unrun';
      if (statuses.includes('Fail')) {
        verdict = 'Fail';
        latestRawStatus = 'Fail';
      } else if (statuses.includes('Blocked') || statuses.includes('Retest')) {
        verdict = 'Blocked';
        latestRawStatus = statuses.includes('Blocked') ? 'Blocked' : 'Retest';
      } else if (statuses.length > 0 && statuses.every((s) => s === 'Pass')) {
        verdict = 'Pass';
        latestRawStatus = 'Pass';
      } else if (statuses.includes('Pass')) {
        verdict = 'Partial';
        latestRawStatus = 'Not Run';
      }

      let coverageState: CoverageState = 'Covered';
      if (linkedCases.length === 0) {
        coverageState = 'Uncovered';
      } else if (
        needsUpdateFlag ||
        linkedCases.some((item) => item.testCase.reviewStatus === 'Needs Update')
      ) {
        coverageState = 'Needs Update';
      }

      return {
        categories: ALL_CATEGORIES.filter((c) => categorySet.has(c)),
        planNames: Array.from(planSet),
        coverageState,
        verdict,
        latestRawStatus,
      };
    };

    for (const suite of project.suites) {
      const moduleName = suite.moduleName?.trim() || inferModuleName(suite.suiteTitle, suite.jiraId);
      const suiteSource =
        [suite.jiraId, suite.prReference].filter(Boolean).join(' · ') || suite.suiteTitle;

      for (const req of suite.requirements) {
        const linkedCases: LinkedCaseRef[] = suite.testCases
          .filter((tc) => tc.requirementIds.includes(req.id))
          .map((testCase) => ({ suiteId: suite.id, testCase }));

        const metrics = buildMetrics(linkedCases, req.needsUpdate);

        result.push({
          key: `${suite.id}::${req.id}`,
          scopeId: suite.id,
          scopeTitle: suite.suiteTitle,
          moduleName,
          requirementId: req.id,
          requirementTitle: req.title,
          requirementDescription: req.description,
          acceptanceCriteria: req.acceptanceCriteria || suite.acceptanceCriteria,
          sourceRef: req.sourceRef || suiteSource,
          jiraId: suite.jiraId,
          prReference: suite.prReference,
          priority: req.priority,
          linkedCases,
          ...metrics,
        });
      }
    }

    for (const req of project.customRequirements ?? []) {
      const linkedCases: LinkedCaseRef[] = [];
      for (const suite of project.suites) {
        for (const tc of suite.testCases) {
          if (tc.requirementIds.includes(req.id)) {
            linkedCases.push({ suiteId: suite.id, testCase: tc });
          }
        }
      }

      const metrics = buildMetrics(linkedCases, req.needsUpdate);
      const sourceRef =
        req.sourceRef ||
        [req.jiraId, req.prReference].filter(Boolean).join(' · ') ||
        'Standalone Specification';

      result.push({
        key: `custom::${req.id}`,
        scopeId: '__standalone__',
        scopeTitle: 'Standalone Specification',
        moduleName: req.moduleName?.trim() || 'General',
        requirementId: req.id,
        requirementTitle: req.title,
        requirementDescription: req.description,
        acceptanceCriteria: req.acceptanceCriteria,
        sourceRef,
        jiraId: req.jiraId,
        prReference: req.prReference,
        priority: req.priority,
        linkedCases,
        ...metrics,
      });
    }

    return result;
  }, [project.suites, project.customRequirements, latestStatusMap, planMap]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((row) => {
      if (suiteFilter !== 'all' && row.scopeId !== suiteFilter) return false;
      if (matrixFilter === 'Uncovered' && row.coverageState !== 'Uncovered') return false;
      if (matrixFilter === 'Needs Update' && row.coverageState !== 'Needs Update') return false;
      if (matrixFilter === 'Covered' && row.coverageState !== 'Covered') return false;
      if (
        (matrixFilter === 'Fail' || matrixFilter === 'Pass' || matrixFilter === 'Unrun') &&
        row.verdict !== matrixFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        row.requirementId.toLowerCase().includes(q) ||
        row.requirementTitle.toLowerCase().includes(q) ||
        row.scopeTitle.toLowerCase().includes(q) ||
        row.sourceRef.toLowerCase().includes(q) ||
        row.linkedCases.some((item) => item.testCase.id.toLowerCase().includes(q))
      );
    });
  }, [rows, suiteFilter, matrixFilter, searchQuery]);

  const summary = useMemo(() => {
    const totalReqs = rows.length;
    const covered = rows.filter((r) => r.coverageState === 'Covered').length;
    const uncovered = rows.filter((r) => r.coverageState === 'Uncovered').length;
    const needsUpdate = rows.filter((r) => r.coverageState === 'Needs Update').length;
    const passing = rows.filter((r) => r.verdict === 'Pass').length;
    const failing = rows.filter((r) => r.verdict === 'Fail').length;
    return { totalReqs, covered, uncovered, needsUpdate, passing, failing };
  }, [rows]);

  const handleExportCsv = () => {
    const exportRows: TraceabilityExportRow[] = filteredRows.map((row) => ({
      suiteTitle: row.scopeTitle,
      requirementId: row.requirementId,
      requirementTitle: row.requirementTitle,
      priority: row.priority,
      linkedCaseIds: row.linkedCases.map((item) => item.testCase.id),
      categoriesCovered: row.categories.map((c) => CATEGORY_META[c].label),
      planNames: row.planNames,
      latestStatus: row.latestRawStatus,
    }));
    triggerFileDownload(
      `${slugifyFilename(project.name)}-traceability-matrix.csv`,
      exportTraceabilityToCsv(project, exportRows),
      'text/csv;charset=utf-8',
    );
  };

  const handleCreatePlanFromMatrix = () => {
    const dedup = new Map<string, TestCaseRef>();
    filteredRows.forEach((row) => {
      row.linkedCases.forEach((item) => {
        const k = `${item.suiteId}::${item.testCase.id}`;
        if (!dedup.has(k)) {
          dedup.set(k, { suiteId: item.suiteId, testCaseId: item.testCase.id });
        }
      });
    });
    const refs = Array.from(dedup.values());
    if (refs.length === 0) return;
    const label =
      matrixFilter === 'Fail'
        ? `${project.releaseVersion} Defect Retest Plan`
        : `${project.releaseVersion} Traceability Verification Plan`;
    onCreatePlanFromRefs(refs, label);
  };

  const filteredRefCount = useMemo(() => {
    const set = new Set<string>();
    filteredRows.forEach((row) => {
      row.linkedCases.forEach((item) => set.add(`${item.suiteId}::${item.testCase.id}`));
    });
    return set.size;
  }, [filteredRows]);

  const hasStandaloneSpecs = (project.customRequirements?.length ?? 0) > 0;

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
      {/* Header */}
      <div className="border-b border-slate-200 bg-white px-6 py-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <h1 className="font-display text-xl font-bold tracking-tight text-slate-900">
              Coverage &amp; Traceability
            </h1>
            <p className="mt-1 text-sm leading-relaxed text-slate-600">
              Which test scenarios have test cases, which are missing, and how they did in the latest run.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={filteredRefCount === 0}
              onClick={handleCreatePlanFromMatrix}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <ClipboardList className="h-3.5 w-3.5" />
              <span>Create Plan ({filteredRefCount} cases)</span>
            </button>

            <button
              type="button"
              disabled={filteredRows.length === 0}
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {/* Hairline Traceability Summary */}
        <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-slate-100 pt-3.5 text-xs tabular-nums">
          <div className="flex items-baseline gap-1.5">
            <span className="text-slate-500">Test Scenarios</span>
            <span className="font-mono font-semibold text-slate-900">{summary.totalReqs}</span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-emerald-700">Covered</span>
            <span className="font-mono font-semibold text-emerald-700">{summary.covered}</span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className={summary.uncovered > 0 ? 'text-red-700' : 'text-slate-500'}>
              Uncovered / Gaps
            </span>
            <span
              className={`font-mono font-semibold ${
                summary.uncovered > 0 ? 'text-red-700' : 'text-slate-900'
              }`}
            >
              {summary.uncovered}
            </span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className={summary.needsUpdate > 0 ? 'text-amber-700' : 'text-slate-500'}>
              Needs Update
            </span>
            <span
              className={`font-mono font-semibold ${
                summary.needsUpdate > 0 ? 'text-amber-700' : 'text-slate-900'
              }`}
            >
              {summary.needsUpdate}
            </span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-emerald-700">Verified Pass</span>
            <span className="font-mono font-semibold text-emerald-700">{summary.passing}</span>
          </div>
          <div className="flex items-baseline gap-1.5">
            <span className={summary.failing > 0 ? 'text-red-700' : 'text-slate-500'}>Failing</span>
            <span
              className={`font-mono font-semibold ${
                summary.failing > 0 ? 'text-red-700' : 'text-slate-900'
              }`}
            >
              {summary.failing}
            </span>
          </div>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-6 py-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/60 p-0.5">
          {(
            [
              ['all', 'All'],
              ['Uncovered', 'Uncovered / Gaps'],
              ['Needs Update', 'Needs Update'],
              ['Covered', 'Covered'],
              ['Fail', 'Failing'],
              ['Pass', 'Verified Pass'],
              ['Unrun', 'Unrun'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setMatrixFilter(id)}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                matrixFilter === id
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
              placeholder="Search ID, title, source..."
              className="w-48 rounded-md border border-slate-300 bg-white py-1.5 pl-8 pr-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <select
            value={suiteFilter}
            onChange={(e) => setSuiteFilter(e.target.value)}
            aria-label="Filter by feature suite"
            className="max-w-[220px] rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
          >
            <option value="all">All Suites &amp; Specs</option>
            {hasStandaloneSpecs && (
              <option value="__standalone__">Standalone Specifications</option>
            )}
            {project.suites.map((suite) => (
              <option key={suite.id} value={suite.id}>
                {suite.suiteTitle}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* RTM Data Table */}
      <div className="flex-1 overflow-auto bg-white">
        {rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
            <p className="font-display text-base font-bold text-slate-900">
              No test scenarios yet
            </p>
            <p className="mt-1 max-w-md text-sm text-slate-500">
              Test your application in the Smart Browser, add test scenarios yourself, or generate test
              cases from a description.
            </p>
            <button
              type="button"
              onClick={onOpenGenerator}
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Generate Test Cases</span>
            </button>
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <p className="text-sm font-semibold text-slate-900">
              No test scenarios match these filters
            </p>
            <button
              type="button"
              onClick={() => {
                setSuiteFilter('all');
                setMatrixFilter('all');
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
                <th className="py-2.5 px-3 font-medium">Test Scenario &amp; Source</th>
                <th className="w-36 py-2.5 px-3 font-medium">Coverage</th>
                <th className="w-56 py-2.5 px-3 font-medium">Linked Test Cases</th>
                <th className="hidden lg:table-cell w-44 py-2.5 px-3 font-medium">
                  Checks
                </th>
                <th className="hidden md:table-cell w-28 py-2.5 px-3 font-medium">Test Plans</th>
                <th className="w-36 py-2.5 pl-3 pr-6 font-medium text-right">Latest Run</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filteredRows.map((row) => {
                const rowTone =
                  row.coverageState === 'Uncovered'
                    ? 'bg-red-50/30 hover:bg-red-50/50'
                    : row.coverageState === 'Needs Update'
                      ? 'bg-amber-50/25 hover:bg-amber-50/45'
                      : 'hover:bg-slate-50/70';

                return (
                  <tr key={row.key} className={rowTone}>
                    <td className="py-3.5 pl-6 pr-3 align-top whitespace-nowrap">
                      <div className="font-mono text-xs font-semibold text-blue-700">
                        {row.requirementId}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                        {row.priority}
                      </div>
                    </td>

                    <td className="py-3.5 px-3 align-top">
                      <div className="font-medium text-slate-900">{row.requirementTitle}</div>
                      {row.requirementDescription && (
                        <p className="mt-0.5 text-xs leading-relaxed text-slate-500 max-w-xl">
                          {row.requirementDescription}
                        </p>
                      )}
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-400">
                        <span>{row.moduleName}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-slate-500">{row.sourceRef}</span>
                      </div>
                    </td>

                    <td className="py-3.5 px-3 align-top whitespace-nowrap">
                      {row.coverageState === 'Covered' && (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          <span>Covered</span>
                        </span>
                      )}
                      {row.coverageState === 'Uncovered' && (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700">
                          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                          <span>Uncovered / Gap</span>
                        </span>
                      )}
                      {row.coverageState === 'Needs Update' && (
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
                          <RefreshCw className="h-3.5 w-3.5 shrink-0" />
                          <span>Needs Update</span>
                        </span>
                      )}
                    </td>

                    <td className="py-3.5 px-3 align-top">
                      {row.linkedCases.length === 0 ? (
                        <span className="text-xs font-medium text-red-700">0 linked cases</span>
                      ) : (
                        <div className="flex flex-wrap gap-x-2.5 gap-y-1 font-mono text-xs">
                          {row.linkedCases.map((item) => (
                            <button
                              key={`${item.suiteId}-${item.testCase.id}`}
                              type="button"
                              onClick={() => onJumpToTestCase(item.suiteId, item.testCase.id)}
                              title={`${item.testCase.id}: ${item.testCase.title}`}
                              className="text-slate-700 underline decoration-slate-300 underline-offset-2 hover:text-blue-700 hover:decoration-blue-600"
                            >
                              {item.testCase.id}
                            </button>
                          ))}
                        </div>
                      )}
                    </td>

                    <td className="hidden lg:table-cell py-3.5 px-3 align-top text-xs text-slate-600">
                      {row.categories.length === 0 ? (
                        <span className="text-slate-400">—</span>
                      ) : (
                        checksOf(row.categories)
                      )}
                    </td>

                    <td className="hidden md:table-cell py-3.5 px-3 align-top font-mono text-xs text-slate-600">
                      {row.planNames.length === 0 ? (
                        <span className="font-sans text-amber-700">Unplanned</span>
                      ) : (
                        row.planNames.join(', ')
                      )}
                    </td>

                    <td className="py-3.5 pl-3 pr-6 align-top text-right whitespace-nowrap">
                      {row.coverageState === 'Uncovered' ? (
                        <button
                          type="button"
                          onClick={() =>
                            onGenerateCasesForRequirement({
                              requirementId: row.requirementId,
                              title: row.requirementTitle,
                              requirement: [
                                `${row.requirementId}: ${row.requirementTitle}`,
                                row.requirementDescription,
                              ]
                                .filter(Boolean)
                                .join('\n\n'),
                              acceptanceCriteria: row.acceptanceCriteria,
                              moduleName: row.moduleName,
                              jiraId: row.jiraId,
                              prReference: row.prReference,
                            })
                          }
                          className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          <span>Generate Cases</span>
                        </button>
                      ) : (
                        <div className="flex flex-col items-end gap-1">
                          <span className={`text-xs ${getVerdictColor(row.verdict)}`}>
                            {row.verdict}
                          </span>
                          {row.coverageState === 'Needs Update' && (
                            <button
                              type="button"
                              onClick={() =>
                                onGenerateCasesForRequirement({
                                  requirementId: row.requirementId,
                                  title: row.requirementTitle,
                                  requirement: [
                                    `${row.requirementId}: ${row.requirementTitle}`,
                                    row.requirementDescription,
                                  ]
                                    .filter(Boolean)
                                    .join('\n\n'),
                                  acceptanceCriteria: row.acceptanceCriteria,
                                  moduleName: row.moduleName,
                                  jiraId: row.jiraId,
                                  prReference: row.prReference,
                                })
                              }
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 hover:text-amber-900 hover:underline whitespace-nowrap"
                            >
                              <RefreshCw className="h-3 w-3" />
                              <span>Regenerate</span>
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

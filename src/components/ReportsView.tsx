import { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  Bug,
  CheckCircle2,
  Download,
  FileCode2,
  Loader2,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { generateReleaseBriefWithAI } from '../services/qaAgentApi';
import {
  formatExecutionMode,
  formatExecutionSource,
  isBugActive,
  type BugReport,
  type ExecutionSource,
  type ExecutionStatus,
  type QAProject,
  type ReleaseReadinessVerdict,
  type ReleaseReportBrief,
  type RunEnvironment,
  type TestRun,
} from '../types/qa';
import {
  exportUnifiedReportToCsv,
  exportUnifiedReportToHtml,
  slugifyFilename,
  triggerFileDownload,
  type UnifiedReportExportRow,
} from '../utils/exportSuite';

interface ReportsViewProps {
  project: QAProject;
  onSaveReleaseBrief: (brief: ReleaseReportBrief) => void;
  onOpenRun: (runId: string) => void;
  onOpenBug: (bugId: string) => void;
  onOpenPlans: () => void;
}

type SourceViewFilter = 'combined' | 'manual' | 'playwright';

const ENVIRONMENTS: Array<'all' | RunEnvironment> = [
  'all',
  'QA',
  'Staging',
  'UAT',
  'Production',
];

function getEntrySource(source?: ExecutionSource): ExecutionSource {
  return source === 'AI Playwright' ? 'AI Playwright' : 'Manual';
}

function getStatusTextClass(status: string): string {
  if (status === 'Pass' || status === 'Verified') return 'text-emerald-700 font-semibold';
  if (status === 'Fail') return 'text-red-700 font-semibold';
  if (status === 'Blocked' || status === 'Retest' || status === 'Partial') {
    return 'text-amber-700 font-semibold';
  }
  return 'text-slate-500';
}

function getVerdictVisual(verdict: ReleaseReadinessVerdict): {
  label: string;
  textClass: string;
  surfaceClass: string;
  Icon: typeof CheckCircle2;
} {
  switch (verdict) {
    case 'Go':
      return {
        label: 'GO · READY FOR RELEASE',
        textClass: 'text-emerald-800',
        surfaceClass: 'border-emerald-200 bg-emerald-50/70',
        Icon: CheckCircle2,
      };
    case 'Conditional Go':
      return {
        label: 'CONDITIONAL GO · REVIEW RISKS',
        textClass: 'text-amber-800',
        surfaceClass: 'border-amber-200 bg-amber-50/70',
        Icon: AlertTriangle,
      };
    default:
      return {
        label: 'NO-GO · RELEASE BLOCKED',
        textClass: 'text-red-800',
        surfaceClass: 'border-red-200 bg-red-50/70',
        Icon: XCircle,
      };
  }
}

function aggregateStatuses(statuses: ExecutionStatus[]): string {
  const executed = statuses.filter((s) => s !== 'Not Run');
  if (executed.length === 0) return 'Not Run';
  if (executed.includes('Fail')) return 'Fail';
  if (executed.includes('Blocked')) return 'Blocked';
  if (executed.includes('Retest')) return 'Retest';
  if (executed.length < statuses.length) return 'Partial';
  return 'Pass';
}

export function ReportsView({
  project,
  onSaveReleaseBrief,
  onOpenRun,
  onOpenBug,
  onOpenPlans,
}: ReportsViewProps) {
  const [planFilter, setPlanFilter] = useState<string>('all');
  const [cycleFilter, setCycleFilter] = useState<string>('all');
  const [envFilter, setEnvFilter] = useState<'all' | RunEnvironment>('all');
  const [sourceFilter, setSourceFilter] = useState<SourceViewFilter>('combined');

  const [isGeneratingBrief, setIsGeneratingBrief] = useState(false);
  const [briefError, setBriefError] = useState<string | null>(null);

  const selectedPlan = useMemo(
    () => project.testPlans.find((p) => p.id === planFilter) ?? null,
    [project.testPlans, planFilter],
  );

  // Cycles available under the chosen plan/env filters
  const filteredRuns = useMemo(() => {
    const runs = project.testRuns.filter((run) => {
      if (planFilter !== 'all' && run.planId !== planFilter) return false;
      if (cycleFilter !== 'all' && run.id !== cycleFilter) return false;
      if (envFilter !== 'all' && run.environment !== envFilter) return false;
      return true;
    });
    return [...runs].sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
    );
  }, [project.testRuns, planFilter, cycleFilter, envFilter]);

  const scopeLabel = useMemo(() => {
    const parts: string[] = [];
    if (selectedPlan) {
      parts.push(selectedPlan.sprintOrMilestone || selectedPlan.name);
    } else {
      parts.push(`All Sprints (${project.releaseVersion})`);
    }
    if (cycleFilter !== 'all') {
      const matched = project.testRuns.find((r) => r.id === cycleFilter);
      if (matched) parts.push(matched.cycleName || matched.id);
    }
    if (envFilter !== 'all') parts.push(envFilter);
    if (sourceFilter === 'manual') parts.push('Manual QA Only');
    if (sourceFilter === 'playwright') parts.push('AI Testing Only');
    return parts.join(' · ');
  }, [selectedPlan, project.releaseVersion, project.testRuns, cycleFilter, envFilter, sourceFilter]);

  // All bugs in scope
  const scopedBugs = useMemo(() => {
    const allBugs = project.bugs ?? [];
    const filteredRunIds = new Set(filteredRuns.map((r) => r.id));
    return allBugs.filter((bug) => {
      if (sourceFilter === 'manual' && bug.executionSource !== 'Manual') return false;
      if (sourceFilter === 'playwright' && bug.executionSource !== 'AI Playwright') return false;
      if (envFilter !== 'all' && bug.environment !== envFilter) return false;
      if ((planFilter !== 'all' || cycleFilter !== 'all') && bug.runId) {
        return filteredRunIds.has(bug.runId);
      }
      return true;
    });
  }, [project.bugs, filteredRuns, sourceFilter, envFilter, planFilter, cycleFilter]);

  const openScopedBugs = useMemo(
    () => scopedBugs.filter((b) => isBugActive(b.status)),
    [scopedBugs],
  );

  const blockingBugs = useMemo(
    () =>
      openScopedBugs.filter((b) => b.severity === 'Critical' || b.severity === 'High'),
    [openScopedBugs],
  );

  // Reconcile execution status per unique Test Case (Single Source of Truth)
  const reportData = useMemo(() => {
    // Latest entry status per unique case key across filtered runs (runs already sorted newest first)
    const latestCombinedByCase = new Map<string, ExecutionStatus>();
    const latestManualByCase = new Map<string, ExecutionStatus>();
    const latestPlaywrightByCase = new Map<string, ExecutionStatus>();

    let manualExecutedCount = 0;
    let manualPassedCount = 0;
    let manualFailedCount = 0;
    let playwrightExecutedCount = 0;
    let playwrightPassedCount = 0;
    let playwrightFailedCount = 0;

    const cycleBreakdown: Array<{
      run: TestRun;
      total: number;
      manualExecuted: number;
      playwrightExecuted: number;
      pass: number;
      fail: number;
      blocked: number;
      notRun: number;
      openBugsCount: number;
    }> = [];

    for (const run of filteredRuns) {
      let cManual = 0;
      let cPlaywright = 0;
      let cPass = 0;
      let cFail = 0;
      let cBlocked = 0;
      let cNotRun = 0;

      for (const entry of run.entries) {
        const src = getEntrySource(entry.executionSource);
        const matchesSource =
          sourceFilter === 'combined' ||
          (sourceFilter === 'manual' && src === 'Manual') ||
          (sourceFilter === 'playwright' && src === 'AI Playwright');

        const key = `${entry.suiteId}::${entry.testCaseId}`;

        if (entry.status !== 'Not Run') {
          if (src === 'Manual') {
            cManual += 1;
            if (!latestManualByCase.has(key)) latestManualByCase.set(key, entry.status);
          } else {
            cPlaywright += 1;
            if (!latestPlaywrightByCase.has(key)) latestPlaywrightByCase.set(key, entry.status);
          }
        }

        if (matchesSource) {
          if (!latestCombinedByCase.has(key) && entry.status !== 'Not Run') {
            latestCombinedByCase.set(key, entry.status);
          }
          if (entry.status === 'Pass') cPass += 1;
          else if (entry.status === 'Fail') cFail += 1;
          else if (entry.status === 'Blocked' || entry.status === 'Retest') cBlocked += 1;
          else cNotRun += 1;
        }
      }

      const runOpenBugs = openScopedBugs.filter((b) => b.runId === run.id).length;

      cycleBreakdown.push({
        run,
        total: run.entries.length,
        manualExecuted: cManual,
        playwrightExecuted: cPlaywright,
        pass: cPass,
        fail: cFail,
        blocked: cBlocked,
        notRun: cNotRun,
        openBugsCount: runOpenBugs,
      });
    }

    // Count unique cases executed per source
    for (const status of latestManualByCase.values()) {
      manualExecutedCount += 1;
      if (status === 'Pass') manualPassedCount += 1;
      if (status === 'Fail') manualFailedCount += 1;
    }
    for (const status of latestPlaywrightByCase.values()) {
      playwrightExecutedCount += 1;
      if (status === 'Pass') playwrightPassedCount += 1;
      if (status === 'Fail') playwrightFailedCount += 1;
    }

    // Determine case universe (either plan's linked cases or all project cases)
    const planRefSet = selectedPlan
      ? new Set(selectedPlan.testCaseRefs.map((r) => `${r.suiteId}::${r.testCaseId}`))
      : null;

    let totalUniqueCases = 0;
    let executedUniqueCases = 0;
    let passedUniqueCases = 0;
    let failedUniqueCases = 0;
    let blockedUniqueCases = 0;

    for (const suite of project.suites) {
      for (const tc of suite.testCases) {
        const key = `${suite.id}::${tc.id}`;
        if (planRefSet && !planRefSet.has(key)) continue;
        totalUniqueCases += 1;
        const st = latestCombinedByCase.get(key) ?? 'Not Run';
        if (st !== 'Not Run') executedUniqueCases += 1;
        if (st === 'Pass') passedUniqueCases += 1;
        else if (st === 'Fail') failedUniqueCases += 1;
        else if (st === 'Blocked' || st === 'Retest') blockedUniqueCases += 1;
      }
    }

    const effectivePassRate =
      executedUniqueCases > 0 ? Math.round((passedUniqueCases / executedUniqueCases) * 100) : 0;

    // Unified Requirement Traceability Matrix rows
    const rtmRows: Array<
      UnifiedReportExportRow & {
        suiteId: string;
        openBugList: BugReport[];
      }
    > = [];

    let totalReqs = 0;
    let verifiedReqs = 0;

    for (const suite of project.suites) {
      for (const req of suite.requirements) {
        const linkedCases = suite.testCases.filter((tc) => {
          if (!tc.requirementIds.includes(req.id)) return false;
          if (planRefSet && !planRefSet.has(`${suite.id}::${tc.id}`)) return false;
          return true;
        });

        if (planRefSet && linkedCases.length === 0) continue;

        totalReqs += 1;
        const manualStatuses: ExecutionStatus[] = linkedCases.map(
          (tc) => latestManualByCase.get(`${suite.id}::${tc.id}`) ?? 'Not Run',
        );
        const pwStatuses: ExecutionStatus[] = linkedCases.map(
          (tc) => latestPlaywrightByCase.get(`${suite.id}::${tc.id}`) ?? 'Not Run',
        );
        const combinedStatuses: ExecutionStatus[] = linkedCases.map(
          (tc) => latestCombinedByCase.get(`${suite.id}::${tc.id}`) ?? 'Not Run',
        );

        const manualStatus = linkedCases.length > 0 ? aggregateStatuses(manualStatuses) : 'Unlinked';
        const playwrightStatus =
          linkedCases.length > 0 ? aggregateStatuses(pwStatuses) : 'Unlinked';
        const reconciledStatus =
          linkedCases.length > 0 ? aggregateStatuses(combinedStatuses) : 'Uncovered';

        if (reconciledStatus === 'Pass') verifiedReqs += 1;

        const linkedOpenBugs = openScopedBugs.filter(
          (b) =>
            b.requirementIds.includes(req.id) ||
            linkedCases.some((tc) => b.suiteId === suite.id && b.testCaseId === tc.id),
        );

        rtmRows.push({
          suiteId: suite.id,
          suiteTitle: suite.suiteTitle,
          requirementId: req.id,
          requirementTitle: req.title,
          priority: req.priority,
          linkedCases: linkedCases.length,
          manualStatus,
          playwrightStatus,
          reconciledStatus,
          openBugs: linkedOpenBugs.map((b) => b.id).join(', '),
          openBugList: linkedOpenBugs,
        });
      }
    }

    const requirementCoveragePct =
      totalReqs > 0 ? Math.round((verifiedReqs / totalReqs) * 100) : 0;

    return {
      totalUniqueCases,
      executedUniqueCases,
      passedUniqueCases,
      failedUniqueCases,
      blockedUniqueCases,
      effectivePassRate,
      manualExecutedCount,
      manualPassedCount,
      manualFailedCount,
      playwrightExecutedCount,
      playwrightPassedCount,
      playwrightFailedCount,
      totalReqs,
      verifiedReqs,
      requirementCoveragePct,
      cycleBreakdown,
      rtmRows,
    };
  }, [project.suites, filteredRuns, sourceFilter, selectedPlan, openScopedBugs]);

  const handleGenerateBrief = async () => {
    setIsGeneratingBrief(true);
    setBriefError(null);
    try {
      const response = await generateReleaseBriefWithAI({
        projectName: project.name,
        projectKey: project.key,
        releaseVersion: project.releaseVersion,
        scopeLabel,
        metrics: {
          totalCases: reportData.totalUniqueCases,
          executedCases: reportData.executedUniqueCases,
          passedCases: reportData.passedUniqueCases,
          failedCases: reportData.failedUniqueCases,
          blockedCases: reportData.blockedUniqueCases,
          manualPassed: reportData.manualPassedCount,
          manualFailed: reportData.manualFailedCount,
          playwrightPassed: reportData.playwrightPassedCount,
          playwrightFailed: reportData.playwrightFailedCount,
          requirementTotal: reportData.totalReqs,
          requirementVerified: reportData.verifiedReqs,
          openCriticalHighBugs: blockingBugs.length,
          totalOpenBugs: openScopedBugs.length,
        },
        cycleSummaries: reportData.cycleBreakdown.map((c) => ({
          cycleName: c.run.cycleName || c.run.name,
          executionMode: c.run.executionMode || 'Manual',
          environment: c.run.environment,
          passed: c.pass,
          failed: c.fail,
          total: c.total,
        })),
        openBugs: openScopedBugs.slice(0, 12).map((b) => ({
          id: b.id,
          title: b.title,
          severity: b.severity,
          status: b.status,
          executionSource: b.executionSource,
        })),
      });

      onSaveReleaseBrief({
        ...response,
        scopeLabel,
        generatedAt: new Date().toISOString(),
      });
    } catch (err) {
      setBriefError(
        err instanceof Error ? err.message : 'Unable to generate AI Release Readiness Brief.',
      );
    } finally {
      setIsGeneratingBrief(false);
    }
  };

  const handleExportHtml = () => {
    const html = exportUnifiedReportToHtml({
      project,
      scopeLabel,
      effectivePassRate: reportData.effectivePassRate,
      requirementCoveragePct: reportData.requirementCoveragePct,
      manualExecuted: reportData.manualExecutedCount,
      playwrightExecuted: reportData.playwrightExecutedCount,
      openBugsCount: openScopedBugs.length,
      blockingBugsCount: blockingBugs.length,
      rows: reportData.rtmRows,
      bugs: openScopedBugs,
      brief: project.releaseBrief,
    });
    triggerFileDownload(
      `${slugifyFilename(`${project.key}-qa-report-${project.releaseVersion}`)}.html`,
      html,
      'text/html;charset=utf-8',
    );
  };

  const handleExportCsv = () => {
    const csv = exportUnifiedReportToCsv(project, scopeLabel, reportData.rtmRows);
    triggerFileDownload(
      `${slugifyFilename(`${project.key}-qa-report-${project.releaseVersion}`)}.csv`,
      csv,
      'text/csv;charset=utf-8',
    );
  };

  const brief = project.releaseBrief;
  const verdictVisual = brief ? getVerdictVisual(brief.verdict) : null;

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 space-y-6">
        {/* Header Row */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="flex items-center gap-2 text-xs text-slate-500 font-mono">
              <span>{project.key}</span>
              <span aria-hidden="true">·</span>
              <span>{project.releaseVersion}</span>
              <span aria-hidden="true">·</span>
              <span>Single Source of Truth</span>
            </div>
            <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-900">
              QA Reports &amp; Release Readiness
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Reconciles Manual QA and AI Testing execution against Requirements, Test Cases, and Active Bugs.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={handleExportHtml}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <FileCode2 className="h-3.5 w-3.5" />
              <span>Export HTML Report</span>
            </button>
            <button
              type="button"
              onClick={handleGenerateBrief}
              disabled={isGeneratingBrief}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
            >
              {isGeneratingBrief ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Analyzing Release...</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>{brief ? 'Refresh AI Release Brief' : 'Generate AI Release Brief'}</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Scope Filter Bar */}
        <section
          aria-label="Report filters"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3"
        >
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <label htmlFor="report-plan-filter" className="text-xs font-medium text-slate-500">
                Plan / Sprint
              </label>
              <select
                id="report-plan-filter"
                value={planFilter}
                onChange={(e) => {
                  setPlanFilter(e.target.value);
                  setCycleFilter('all');
                }}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-blue-600 focus:outline-none"
              >
                <option value="all">All Plans &amp; Sprints</option>
                {project.testPlans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.id} · {p.sprintOrMilestone || p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="report-cycle-filter" className="text-xs font-medium text-slate-500">
                Test Cycle
              </label>
              <select
                id="report-cycle-filter"
                value={cycleFilter}
                onChange={(e) => setCycleFilter(e.target.value)}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-blue-600 focus:outline-none"
              >
                <option value="all">All Cycles ({project.testRuns.length})</option>
                {project.testRuns
                  .filter((r) => planFilter === 'all' || r.planId === planFilter)
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.id} · {r.cycleName || r.name}
                    </option>
                  ))}
              </select>
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="report-env-filter" className="text-xs font-medium text-slate-500">
                Environment
              </label>
              <select
                id="report-env-filter"
                value={envFilter}
                onChange={(e) => setEnvFilter(e.target.value as 'all' | RunEnvironment)}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-blue-600 focus:outline-none"
              >
                {ENVIRONMENTS.map((env) => (
                  <option key={env} value={env}>
                    {env === 'all' ? 'All Environments' : env}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Execution source view"
            className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs shrink-0"
          >
            {(
              [
                { id: 'combined', label: 'Combined' },
                { id: 'manual', label: 'Manual QA' },
                { id: 'playwright', label: 'AI Testing' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={sourceFilter === tab.id}
                onClick={() => setSourceFilter(tab.id)}
                className={`rounded-md px-3 py-1 font-medium transition-colors whitespace-nowrap shrink-0 ${
                  sourceFilter === tab.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </section>

        {/* Top KPI Strip (Flat 4-Column Hairline Strip) */}
        <section
          aria-label="Unified QA release KPIs"
          className="grid grid-cols-1 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white sm:grid-cols-2 sm:divide-y-0 sm:divide-x lg:grid-cols-4"
        >
          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">Reconciled Pass Rate</div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span
                className={`font-display text-2xl font-bold tabular-nums ${
                  reportData.failedUniqueCases > 0
                    ? 'text-red-700'
                    : reportData.effectivePassRate >= 90
                      ? 'text-emerald-700'
                      : 'text-slate-900'
                }`}
              >
                {reportData.effectivePassRate}%
              </span>
              <span className="text-xs text-slate-500 tabular-nums">
                {reportData.passedUniqueCases}/{reportData.executedUniqueCases} executed
              </span>
            </div>
            <div className="mt-2 font-mono text-[11px] tabular-nums text-slate-500">
              <span className="text-emerald-700">Pass {reportData.passedUniqueCases}</span>
              {' · '}
              <span className="text-red-700">Fail {reportData.failedUniqueCases}</span>
              {' · '}
              <span className="text-amber-700">Blk {reportData.blockedUniqueCases}</span>
              {' · '}
              <span>Total {reportData.totalUniqueCases}</span>
            </div>
          </div>

          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">Requirements Verified</div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="font-display text-2xl font-bold tabular-nums text-slate-900">
                {reportData.requirementCoveragePct}%
              </span>
              <span className="text-xs text-slate-500 tabular-nums">
                {reportData.verifiedReqs}/{reportData.totalReqs} passing
              </span>
            </div>
            <div className="mt-2 text-xs text-slate-500">
              Across {project.suites.length} feature suites · single RTM
            </div>
          </div>

          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">Manual QA vs. AI Testing</div>
            <div className="mt-1.5 flex items-baseline gap-2 font-display text-2xl font-bold tabular-nums text-slate-900">
              <span>{reportData.manualExecutedCount}</span>
              <span className="text-sm font-normal text-slate-400">/</span>
              <span className="text-blue-700">{reportData.playwrightExecutedCount}</span>
            </div>
            <div className="mt-2 font-mono text-[11px] tabular-nums text-slate-500">
              Manual ({reportData.manualPassedCount}P / {reportData.manualFailedCount}F) · AI (
              {reportData.playwrightPassedCount}P / {reportData.playwrightFailedCount}F)
            </div>
          </div>

          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">Open &amp; Blocking Bugs</div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span
                className={`font-display text-2xl font-bold tabular-nums ${
                  blockingBugs.length > 0
                    ? 'text-red-700'
                    : openScopedBugs.length > 0
                      ? 'text-amber-700'
                      : 'text-emerald-700'
                }`}
              >
                {openScopedBugs.length}
              </span>
              <span className="text-xs text-slate-500 tabular-nums">
                {blockingBugs.length} Critical / High
              </span>
            </div>
            <div className="mt-2 text-xs text-slate-500 tabular-nums">
              {scopedBugs.length} total bugs logged in scope
            </div>
          </div>
        </section>

        {/* AI Release Readiness Brief */}
        <section
          aria-labelledby="ai-brief-heading"
          className="rounded-xl border border-slate-200 bg-white overflow-hidden"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-blue-700 shrink-0" />
              <h2 id="ai-brief-heading" className="font-display text-sm font-semibold text-slate-900">
                AI Release Readiness Brief
              </h2>
              <span className="text-xs text-slate-400">·</span>
              <span className="font-mono text-xs text-slate-500">{scopeLabel}</span>
            </div>
            {brief && (
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                Generated {new Date(brief.generatedAt).toLocaleString()}
              </span>
            )}
          </div>

          {briefError && (
            <div className="flex items-center gap-2 border-b border-red-200 bg-red-50 px-5 py-3 text-xs text-red-700">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{briefError}</span>
            </div>
          )}

          {brief && verdictVisual ? (
            <div className="p-5 space-y-5">
              <div
                className={`flex flex-col gap-2 rounded-lg border px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between ${verdictVisual.surfaceClass}`}
              >
                <div className="flex items-start gap-2.5">
                  <verdictVisual.Icon className={`mt-0.5 h-5 w-5 shrink-0 ${verdictVisual.textClass}`} />
                  <div>
                    <div className={`font-mono text-xs font-bold tracking-wide ${verdictVisual.textClass}`}>
                      {verdictVisual.label}
                    </div>
                    <div className="mt-0.5 text-sm font-semibold text-slate-900">
                      {brief.headline}
                    </div>
                  </div>
                </div>
                <span className="font-mono text-[11px] text-slate-600 shrink-0">
                  Scope: {brief.scopeLabel}
                </span>
              </div>

              <p className="text-sm leading-relaxed text-slate-700">{brief.executiveSummary}</p>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-4">
                  <div className="text-xs font-semibold text-slate-900">Key Highlights</div>
                  <ul className="mt-2 space-y-1.5 text-xs text-slate-700">
                    {brief.keyHighlights.map((item, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-600" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-4">
                  <div className="text-xs font-semibold text-slate-900">Release Risks</div>
                  <ul className="mt-2 space-y-1.5 text-xs text-slate-700">
                    {brief.releaseRisks.map((item, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-red-600" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-4">
                  <div className="text-xs font-semibold text-slate-900">Recommended Actions</div>
                  <ul className="mt-2 space-y-1.5 text-xs text-slate-700">
                    {brief.recommendedActions.map((item, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-blue-700" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-start justify-between gap-4 px-5 py-6 sm:flex-row sm:items-center">
              <div>
                <div className="text-sm font-medium text-slate-900">
                  No AI Release Readiness Brief generated yet
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Synthesize Manual QA + AI Testing execution outcomes, requirement verification, and open defects into an executive Go / Conditional Go / No-Go recommendation.
                </p>
              </div>
              <button
                type="button"
                onClick={handleGenerateBrief}
                disabled={isGeneratingBrief}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Sparkles className="h-3.5 w-3.5 text-blue-700" />
                <span>Generate Brief Now</span>
              </button>
            </div>
          )}
        </section>

        {/* Execution Breakdown by Test Cycle */}
        <section
          aria-labelledby="cycle-breakdown-heading"
          className="rounded-xl border border-slate-200 bg-white overflow-hidden"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-blue-700 shrink-0" />
              <h2
                id="cycle-breakdown-heading"
                className="font-display text-sm font-semibold text-slate-900"
              >
                Execution Breakdown by Test Cycle
              </h2>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                ({reportData.cycleBreakdown.length})
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenPlans}
              className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
            >
              Open Sprint &amp; Test Plans
            </button>
          </div>

          {reportData.cycleBreakdown.length === 0 ? (
            <div className="px-5 py-8 text-center text-xs text-slate-500">
              No test cycles match the current filters. Generate a sprint plan with AI or start a test cycle to populate results.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-medium text-slate-500">
                    <th className="px-5 py-2.5">Test Cycle</th>
                    <th className="px-4 py-2.5">Mode &amp; Environment</th>
                    <th className="px-4 py-2.5">Manual QA / AI Testing</th>
                    <th className="px-4 py-2.5 w-48">Pass / Fail / Blocked</th>
                    <th className="px-4 py-2.5">Open Bugs</th>
                    <th className="px-5 py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {reportData.cycleBreakdown.map((row) => {
                    const total = row.total || 1;
                    return (
                      <tr key={row.run.id} className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 align-top">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold text-blue-700">
                              {row.run.id}
                            </span>
                            <span className="font-medium text-slate-900">
                              {row.run.cycleName || row.run.name}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {row.run.sprintOrMilestone ? `${row.run.sprintOrMilestone} · ` : ''}
                            {row.run.buildVersion} · {row.run.status}
                          </div>
                        </td>
                        <td className="px-4 py-3 align-top text-slate-700">
                          <div className="font-medium">
                            {formatExecutionMode(row.run.executionMode)}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {row.run.environment}
                            {row.run.browser ? ` · ${row.run.browser}` : ''}
                          </div>
                        </td>
                        <td className="px-4 py-3 align-top font-mono tabular-nums text-slate-700">
                          <span>Manual {row.manualExecuted}</span>
                          <span className="text-slate-300"> · </span>
                          <span className="text-blue-700">AI {row.playwrightExecuted}</span>
                        </td>
                        <td className="px-4 py-3 align-top">
                          <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                            <span className="text-emerald-700">{row.pass}P</span>
                            <span className="text-red-700">{row.fail}F</span>
                            <span className="text-amber-700">{row.blocked}B</span>
                            <span className="text-slate-500">{row.notRun}N</span>
                          </div>
                          <div className="mt-1.5 flex h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                            <div
                              className="bg-emerald-600"
                              style={{ width: `${(row.pass / total) * 100}%` }}
                            />
                            <div
                              className="bg-red-600"
                              style={{ width: `${(row.fail / total) * 100}%` }}
                            />
                            <div
                              className="bg-amber-500"
                              style={{ width: `${(row.blocked / total) * 100}%` }}
                            />
                          </div>
                        </td>
                        <td className="px-4 py-3 align-top font-mono tabular-nums">
                          <span
                            className={
                              row.openBugsCount > 0
                                ? 'font-semibold text-red-700'
                                : 'text-slate-500'
                            }
                          >
                            {row.openBugsCount}
                          </span>
                        </td>
                        <td className="px-5 py-3 align-top text-right">
                          <button
                            type="button"
                            onClick={() => onOpenRun(row.run.id)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                          >
                            <span>Inspect</span>
                            <ArrowUpRight className="h-3.5 w-3.5 text-slate-400" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Unified Requirement Traceability & Verification Matrix */}
        <section
          aria-labelledby="unified-rtm-heading"
          className="rounded-xl border border-slate-200 bg-white overflow-hidden"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
            <div>
              <h2
                id="unified-rtm-heading"
                className="font-display text-sm font-semibold text-slate-900"
              >
                Unified Requirement Coverage Matrix (Manual QA + AI Testing)
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Single source of truth reconciling latest Manual QA and AI Testing verdicts for every requirement.
              </p>
            </div>
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {reportData.verifiedReqs}/{reportData.totalReqs} verified
            </span>
          </div>

          {reportData.rtmRows.length === 0 ? (
            <div className="px-5 py-8 text-center text-xs text-slate-500">
              No requirements found in this scope.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-medium text-slate-500">
                    <th className="px-5 py-2.5">Req ID</th>
                    <th className="px-4 py-2.5">Requirement &amp; Feature Suite</th>
                    <th className="px-4 py-2.5">Priority</th>
                    <th className="px-4 py-2.5">Cases</th>
                    <th className="px-4 py-2.5">Manual QA</th>
                    <th className="px-4 py-2.5">AI Testing</th>
                    <th className="px-4 py-2.5">Combined Status</th>
                    <th className="px-5 py-2.5">Open Bugs</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {reportData.rtmRows.map((row) => (
                    <tr key={`${row.suiteId}-${row.requirementId}`} className="hover:bg-slate-50/60">
                      <td className="px-5 py-3 align-top font-mono font-semibold text-slate-800 whitespace-nowrap">
                        {row.requirementId}
                      </td>
                      <td className="px-4 py-3 align-top">
                        <div className="font-medium text-slate-900">{row.requirementTitle}</div>
                        <div className="mt-0.5 text-[11px] text-slate-500">{row.suiteTitle}</div>
                      </td>
                      <td className="px-4 py-3 align-top font-mono text-slate-700">
                        {row.priority}
                      </td>
                      <td className="px-4 py-3 align-top font-mono tabular-nums text-slate-700">
                        {row.linkedCases}
                      </td>
                      <td className={`px-4 py-3 align-top whitespace-nowrap ${getStatusTextClass(row.manualStatus)}`}>
                        {row.manualStatus}
                      </td>
                      <td
                        className={`px-4 py-3 align-top whitespace-nowrap ${getStatusTextClass(row.playwrightStatus)}`}
                      >
                        {row.playwrightStatus}
                      </td>
                      <td
                        className={`px-4 py-3 align-top whitespace-nowrap ${getStatusTextClass(row.reconciledStatus)}`}
                      >
                        {row.reconciledStatus}
                      </td>
                      <td className="px-5 py-3 align-top">
                        {row.openBugList.length === 0 ? (
                          <span className="text-slate-400">None</span>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {row.openBugList.map((bug) => (
                              <button
                                key={bug.id}
                                type="button"
                                onClick={() => onOpenBug(bug.id)}
                                className="font-mono text-xs font-semibold text-red-700 underline decoration-red-300 underline-offset-2 hover:text-red-900"
                              >
                                {bug.id}
                              </button>
                            ))}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Open Defects Impacting Release */}
        <section
          aria-labelledby="open-defects-heading"
          className="rounded-xl border border-slate-200 bg-white overflow-hidden"
        >
          <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <Bug className="h-4 w-4 text-red-700 shrink-0" />
              <h2
                id="open-defects-heading"
                className="font-display text-sm font-semibold text-slate-900"
              >
                Open Defects Impacting Release
              </h2>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                ({openScopedBugs.length})
              </span>
            </div>
          </div>

          {openScopedBugs.length === 0 ? (
            <div className="flex items-center gap-2 px-5 py-5 text-xs text-emerald-700">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>Zero open bugs logged in the selected report scope.</span>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {openScopedBugs.map((bug) => (
                <div
                  key={bug.id}
                  className="flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between hover:bg-slate-50/70"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      <span className="font-mono font-semibold text-red-700">{bug.id}</span>
                      <span className="text-slate-300">·</span>
                      <span className="font-semibold text-slate-900">{bug.title}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                      <span
                        className={
                          bug.severity === 'Critical' || bug.severity === 'High'
                            ? 'font-semibold text-red-700'
                            : 'text-slate-600'
                        }
                      >
                        {bug.severity} · {bug.priority}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{bug.status}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatExecutionSource(bug.executionSource)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{bug.environment}</span>
                      {bug.testCaseId && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">
                            {bug.testCaseId}
                            {typeof bug.failedStepIndex === 'number'
                              ? ` Step ${bug.failedStepIndex + 1}`
                              : ''}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenBug(bug.id)}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    <span>Open Bug</span>
                    <ArrowUpRight className="h-3.5 w-3.5 text-slate-400" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

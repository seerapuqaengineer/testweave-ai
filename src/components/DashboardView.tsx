import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  FolderKanban,
  PlayCircle,
  Plus,
  ShieldAlert,
} from 'lucide-react';
import type {
  ActivityEvent,
  QAProject,
  RiskArea,
  TestCategory,
  TestRun,
  TestRunEntry,
} from '../types/qa';
import { ALL_CATEGORIES, CATEGORY_META, isBugActive } from '../types/qa';
import { EmptyWorkspaceView } from './AccessDeniedView';
import { AiTestingDashboardSection } from './AiTestingDashboardSection';
import { AutomationDashboardSection } from './AutomationDashboardSection';
import type { AutomationSubTab } from './AutomationStudioView';

interface DashboardViewProps {
  projects: QAProject[];
  activeProjectId: string;
  activities: ActivityEvent[];
  onOpenProject: (projectId: string) => void;
  onOpenProjectRun: (projectId: string, runId: string) => void;
  onOpenProjectAutomation: (projectId: string, tab?: AutomationSubTab) => void;
  onOpenProjectReports?: (projectId: string) => void;
  onOpenProjectBugs?: (projectId: string) => void;
  onOpenCreateProject: () => void;
  onOpenTestDataGenerator: () => void;
  onOpenRequirements?: () => void;
  onOpenTraceability?: () => void;
}

interface RunStats {
  total: number;
  pass: number;
  fail: number;
  blocked: number;
  retest: number;
  notRun: number;
  executed: number;
  executionRate: number;
}

function computeRunStats(entries: TestRunEntry[]): RunStats {
  const counts = entries.reduce(
    (acc, e) => {
      if (e.status === 'Pass') acc.pass += 1;
      else if (e.status === 'Fail') acc.fail += 1;
      else if (e.status === 'Blocked') acc.blocked += 1;
      else if (e.status === 'Retest') acc.retest += 1;
      else acc.notRun += 1;
      return acc;
    },
    { pass: 0, fail: 0, blocked: 0, retest: 0, notRun: 0 },
  );
  const total = entries.length;
  const executed = total - counts.notRun;
  const executionRate = total > 0 ? Math.round((executed / total) * 100) : 0;
  return { total, ...counts, executed, executionRate };
}

function formatShortTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function getReleaseReadiness(project: QAProject): {
  label: string;
  toneClass: string;
} {
  const latestRun = project.testRuns[0];
  if (!latestRun || latestRun.entries.length === 0) {
    return { label: 'Not Executed', toneClass: 'text-slate-500' };
  }
  const stats = computeRunStats(latestRun.entries);
  if (stats.fail > 0) {
    return {
      label: `At Risk · ${stats.fail} Fail`,
      toneClass: 'text-red-700 font-semibold',
    };
  }
  if (stats.blocked > 0) {
    return {
      label: `Blocked · ${stats.blocked}`,
      toneClass: 'text-amber-700 font-semibold',
    };
  }
  if (stats.retest > 0) {
    return {
      label: `Retest · ${stats.retest}`,
      toneClass: 'text-amber-700 font-medium',
    };
  }
  if (stats.notRun === 0 && stats.pass === stats.total) {
    return {
      label: 'Ready for Sign-Off',
      toneClass: 'text-emerald-700 font-semibold',
    };
  }
  return {
    label: `In Progress · ${stats.executionRate}%`,
    toneClass: 'text-blue-700 font-medium',
  };
}

const ACTIVITY_TYPE_LABEL: Record<ActivityEvent['type'], string> = {
  project: 'Project',
  suite: 'Feature Suite',
  case: 'Test Case',
  plan: 'Test Plan',
  run: 'Test Run',
  data: 'Test Data',
  automation: 'Automation',
  bug: 'Bug Report',
  report: 'QA Report',
};

export function DashboardView({
  projects,
  activeProjectId,
  activities,
  onOpenProject,
  onOpenProjectRun,
  onOpenProjectAutomation,
  onOpenProjectReports,
  onOpenProjectBugs,
  onOpenCreateProject,
  onOpenTestDataGenerator,
  onOpenRequirements,
  onOpenTraceability,
}: DashboardViewProps) {
  const [dashboardSection, setDashboardSection] = useState<
    'qa-management' | 'ai-testing' | 'automation'
  >('qa-management');
  const [runFilter, setRunFilter] = useState<'all' | 'In Progress' | 'Completed'>('all');
  const [activityProjectFilter, setActivityProjectFilter] = useState<string>('all');

  const portfolio = useMemo(() => {
    let totalSuites = 0;
    let totalCases = 0;
    let totalPlans = 0;
    let totalRuns = 0;
    let activeRuns = 0;
    let totalReqs = 0;
    let coveredReqs = 0;
    let totalDatasets = 0;

    const categoryCounts: Record<TestCategory, number> = {
      positive: 0,
      negative: 0,
      boundary: 0,
      api: 0,
      security: 0,
    };

    const allRunEntries: TestRunEntry[] = [];
    const flattenedRuns: Array<{ project: QAProject; run: TestRun; stats: RunStats }> = [];
    const openIssues: Array<{
      project: QAProject;
      run: TestRun;
      entry: TestRunEntry;
      testCaseTitle: string;
    }> = [];
    const highRisks: Array<{ project: QAProject; suiteTitle: string; risk: RiskArea }> = [];

    for (const project of projects) {
      totalSuites += project.suites.length;
      totalPlans += project.testPlans.length;
      totalRuns += project.testRuns.length;
      totalDatasets += project.testDataSets?.length ?? 0;

      const caseLookup = new Map<string, string>();

      for (const suite of project.suites) {
        totalCases += suite.testCases.length;
        totalReqs += suite.requirements.length;

        const coveredIds = new Set<string>();
        for (const tc of suite.testCases) {
          categoryCounts[tc.category] = (categoryCounts[tc.category] ?? 0) + 1;
          caseLookup.set(`${suite.id}::${tc.id}`, tc.title);
          for (const reqId of tc.requirementIds) {
            coveredIds.add(reqId);
          }
        }
        for (const req of suite.requirements) {
          if (coveredIds.has(req.id)) coveredReqs += 1;
        }

        for (const risk of suite.riskAreas) {
          if (risk.severity === 'Critical' || risk.severity === 'High') {
            highRisks.push({ project, suiteTitle: suite.suiteTitle, risk });
          }
        }
      }

      const customReqs = project.customRequirements ?? [];
      if (customReqs.length > 0) {
        totalReqs += customReqs.length;
        const allProjectCoveredIds = new Set<string>();
        for (const suite of project.suites) {
          for (const tc of suite.testCases) {
            for (const reqId of tc.requirementIds) allProjectCoveredIds.add(reqId);
          }
        }
        for (const req of customReqs) {
          if (allProjectCoveredIds.has(req.id)) coveredReqs += 1;
        }
      }

      for (const run of project.testRuns) {
        if (run.status === 'In Progress') activeRuns += 1;
        const stats = computeRunStats(run.entries);
        flattenedRuns.push({ project, run, stats });

        for (const entry of run.entries) {
          allRunEntries.push(entry);
          if (entry.status === 'Fail' || entry.status === 'Blocked') {
            openIssues.push({
              project,
              run,
              entry,
              testCaseTitle:
                caseLookup.get(`${entry.suiteId}::${entry.testCaseId}`) ?? entry.testCaseId,
            });
          }
        }
      }
    }

    flattenedRuns.sort(
      (a, b) => new Date(b.run.updatedAt).getTime() - new Date(a.run.updatedAt).getTime(),
    );

    highRisks.sort((a, b) => {
      if (a.risk.severity === b.risk.severity) return 0;
      return a.risk.severity === 'Critical' ? -1 : 1;
    });

    const overallExec = computeRunStats(allRunEntries);
    const traceabilityPct = totalReqs > 0 ? Math.round((coveredReqs / totalReqs) * 100) : 0;

    return {
      totalSuites,
      totalCases,
      totalPlans,
      totalRuns,
      activeRuns,
      totalReqs,
      coveredReqs,
      traceabilityPct,
      totalDatasets,
      categoryCounts,
      overallExec,
      flattenedRuns,
      openIssues,
      highRisks,
    };
  }, [projects]);

  const filteredRuns = useMemo(() => {
    if (runFilter === 'all') return portfolio.flattenedRuns;
    return portfolio.flattenedRuns.filter((item) => item.run.status === runFilter);
  }, [portfolio.flattenedRuns, runFilter]);

  const filteredActivities = useMemo(() => {
    const sorted = [...activities].sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
    );
    if (activityProjectFilter === 'all') return sorted.slice(0, 14);
    return sorted.filter((ev) => ev.projectId === activityProjectFilter).slice(0, 14);
  }, [activities, activityProjectFilter]);

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null;

  if (!activeProject) {
    return <EmptyWorkspaceView onOpenCreateProject={onOpenCreateProject} />;
  }

  const dashboardHeading = `${activeProject.name} Dashboard`;

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 space-y-6">
        {/* Header Row + QA Management / AI Testing / Automation Studio Switcher */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
              {dashboardHeading}
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Executive views for QA Management, AI Testing, and Automation Studio for{' '}
              <span className="font-medium text-slate-800">{activeProject.name}</span>.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div
              role="tablist"
              aria-label="Dashboard track"
              className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs"
            >
              <button
                type="button"
                role="tab"
                aria-selected={dashboardSection === 'qa-management'}
                onClick={() => setDashboardSection('qa-management')}
                className={`rounded-md px-3 py-1.5 font-medium transition-colors whitespace-nowrap shrink-0 ${
                  dashboardSection === 'qa-management'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                QA Management
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={dashboardSection === 'ai-testing'}
                onClick={() => setDashboardSection('ai-testing')}
                className={`rounded-md px-3 py-1.5 font-medium transition-colors whitespace-nowrap shrink-0 ${
                  dashboardSection === 'ai-testing'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                AI Testing
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={dashboardSection === 'automation'}
                onClick={() => setDashboardSection('automation')}
                className={`rounded-md px-3 py-1.5 font-medium transition-colors whitespace-nowrap shrink-0 ${
                  dashboardSection === 'automation'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Automation Studio
              </button>
            </div>

            <button
              type="button"
              onClick={onOpenCreateProject}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-800 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Project</span>
            </button>
          </div>
        </div>

        {dashboardSection === 'automation' ? (
          <AutomationDashboardSection
            projects={projects}
            activeProjectId={activeProjectId}
            onOpenProjectAutomation={onOpenProjectAutomation}
          />
        ) : dashboardSection === 'ai-testing' ? (
          <AiTestingDashboardSection
            projects={projects}
            activeProjectId={activeProjectId}
            activities={activities}
            onOpenDesignTestCases={onOpenProject}
            onOpenProjectRun={onOpenProjectRun}
            onOpenProjectAutomation={onOpenProjectAutomation}
            onOpenProjectReports={onOpenProjectReports}
            onOpenProjectBugs={onOpenProjectBugs}
            onOpenTestDataGenerator={onOpenTestDataGenerator}
            onOpenRequirements={onOpenRequirements}
            onOpenTraceability={onOpenTraceability}
          />
        ) : (
          <>
        {/* Portfolio KPI Strip (Flat hairline row) */}
        <section
          aria-label="Portfolio summary metrics"
          className="grid grid-cols-1 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white sm:grid-cols-2 sm:divide-y-0 sm:divide-x lg:grid-cols-4"
        >
          <div className="p-5">
            <div className="text-xs font-medium text-slate-500">Open Projects</div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="font-display text-2xl font-bold tabular-nums text-slate-900">
                {projects.length}
              </span>
              <span className="text-xs text-slate-500 tabular-nums">
                {portfolio.totalSuites} suites · {portfolio.totalPlans} plans
              </span>
            </div>
            <div className="mt-2 text-xs text-slate-500 tabular-nums">
              {portfolio.totalDatasets} saved test datasets
            </div>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>AI Test Cases</span>
              <button
                type="button"
                onClick={() => onOpenProject(activeProjectId)}
                className="font-medium text-blue-700 hover:underline whitespace-nowrap"
              >
                Open Test Cases
              </button>
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="font-display text-2xl font-bold tabular-nums text-slate-900">
                {portfolio.totalCases}
              </span>
              <span className="text-xs text-slate-500">generated test cases</span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] tabular-nums text-slate-600">
              {ALL_CATEGORIES.map((cat, idx) => (
                <span key={cat}>
                  {CATEGORY_META[cat].shortLabel.slice(0, 3)} {portfolio.categoryCounts[cat]}
                  {idx < ALL_CATEGORIES.length - 1 ? ' ·' : ''}
                </span>
              ))}
            </div>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Test Execution Status</span>
              <span className="font-mono tabular-nums text-slate-700">
                {portfolio.overallExec.executed}/{portfolio.overallExec.total}
              </span>
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="font-display text-2xl font-bold tabular-nums text-slate-900">
                {portfolio.overallExec.executionRate}%
              </span>
              <span className="text-xs text-slate-500 tabular-nums">
                across {portfolio.totalRuns} runs
              </span>
            </div>
            <div className="mt-2 flex items-center gap-2 font-mono text-[11px] tabular-nums">
              <span className="text-emerald-700">Pass {portfolio.overallExec.pass}</span>
              <span className="text-slate-300">·</span>
              <span className="text-red-700">Fail {portfolio.overallExec.fail}</span>
              <span className="text-slate-300">·</span>
              <span className="text-amber-700">
                Blk {portfolio.overallExec.blocked + portfolio.overallExec.retest}
              </span>
            </div>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500">
              <span>Stakeholder Watch &amp; Traceability</span>
              {onOpenTraceability && (
                <button
                  type="button"
                  onClick={onOpenTraceability}
                  className="font-medium text-blue-700 hover:underline whitespace-nowrap"
                >
                  Open RTM
                </button>
              )}
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span
                className={`font-display text-2xl font-bold tabular-nums ${
                  portfolio.openIssues.length > 0 ? 'text-red-700' : 'text-emerald-700'
                }`}
              >
                {portfolio.openIssues.length}
              </span>
              <span className="text-xs text-slate-500">open fail / blocked cases</span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600 tabular-nums">
              <span>
                RTM coverage:{' '}
                <span className="font-mono font-medium text-slate-900">
                  {portfolio.traceabilityPct}%
                </span>{' '}
                ({portfolio.coveredReqs}/{portfolio.totalReqs} reqs)
              </span>
              {onOpenRequirements && (
                <>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <button
                    type="button"
                    onClick={onOpenRequirements}
                    className="font-medium text-blue-700 hover:underline whitespace-nowrap"
                  >
                    Requirements
                  </button>
                </>
              )}
            </div>
          </div>
        </section>

        {/* Open Projects Portfolio Table */}
        <section
          aria-labelledby="open-projects-heading"
          className="rounded-xl border border-slate-200 bg-white overflow-hidden"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <FolderKanban className="h-4 w-4 text-blue-700 shrink-0" />
              <h2
                id="open-projects-heading"
                className="font-display text-sm font-semibold text-slate-900"
              >
                Open Projects
              </h2>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                ({projects.length})
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-medium text-slate-500">
                  <th className="px-5 py-2.5">Project & Target Release</th>
                  <th className="px-4 py-2.5">Suites & Cases</th>
                  <th className="px-4 py-2.5">Plans & Runs</th>
                  <th className="px-4 py-2.5 w-52">Latest Run Execution</th>
                  <th className="px-4 py-2.5">Release Readiness</th>
                  <th className="px-5 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {projects.map((project) => {
                  const isCurrent = project.id === activeProjectId;
                  const caseCount = project.suites.reduce(
                    (sum, s) => sum + s.testCases.length,
                    0,
                  );
                  const reqCount =
                    project.suites.reduce((sum, s) => sum + s.requirements.length, 0) +
                    (project.customRequirements?.length ?? 0);
                  const latestRun = project.testRuns[0];
                  const latestStats = latestRun ? computeRunStats(latestRun.entries) : null;
                  const readiness = getReleaseReadiness(project);

                  return (
                    <tr
                      key={project.id}
                      onClick={() => onOpenProject(project.id)}
                      className={`cursor-pointer transition-colors ${
                        isCurrent ? 'bg-blue-50/35 hover:bg-blue-50/60' : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <td className="px-5 py-3.5 align-top">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-blue-700">
                            {project.key}
                          </span>
                          <span className="font-semibold text-slate-900">{project.name}</span>
                          {isCurrent && (
                            <span className="text-[11px] text-slate-500">· Active</span>
                          )}
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-500">
                          <span className="font-mono">{project.releaseVersion}</span>
                          {project.description && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="max-w-xs truncate">{project.description}</span>
                            </>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-3.5 align-top font-mono tabular-nums text-slate-700">
                        <div>{caseCount} cases</div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {project.suites.length} suites · {reqCount} reqs
                        </div>
                      </td>

                      <td className="px-4 py-3.5 align-top font-mono tabular-nums text-slate-700">
                        <div>{project.testRuns.length} runs</div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {project.testPlans.length} test plans
                        </div>
                      </td>

                      <td className="px-4 py-3.5 align-top">
                        {latestRun && latestStats ? (
                          <div>
                            <div className="flex items-center justify-between font-mono text-[11px] tabular-nums text-slate-600">
                              <span className="truncate max-w-[125px]" title={latestRun.name}>
                                {latestRun.id} · {latestRun.environment}
                              </span>
                              <span>{latestStats.executionRate}%</span>
                            </div>
                            <div className="mt-1.5 flex h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                              {latestStats.total > 0 && (
                                <>
                                  <div
                                    className="bg-emerald-600"
                                    style={{
                                      width: `${(latestStats.pass / latestStats.total) * 100}%`,
                                    }}
                                  />
                                  <div
                                    className="bg-red-600"
                                    style={{
                                      width: `${(latestStats.fail / latestStats.total) * 100}%`,
                                    }}
                                  />
                                  <div
                                    className="bg-amber-500"
                                    style={{
                                      width: `${((latestStats.blocked + latestStats.retest) / latestStats.total) * 100}%`,
                                    }}
                                  />
                                </>
                              )}
                            </div>
                            <div className="mt-1 font-mono text-[11px] tabular-nums text-slate-500">
                              <span className="text-emerald-700">{latestStats.pass}P</span>
                              {' · '}
                              <span className="text-red-700">{latestStats.fail}F</span>
                              {' · '}
                              <span className="text-amber-700">
                                {latestStats.blocked + latestStats.retest}B
                              </span>
                              {' · '}
                              <span>{latestStats.notRun}N</span>
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400">No runs started</span>
                        )}
                      </td>

                      <td className="px-4 py-3.5 align-top">
                        <span className={`text-xs ${readiness.toneClass}`}>{readiness.label}</span>
                        <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                          {(() => {
                            const openBugs = (project.bugs ?? []).filter((b) =>
                              isBugActive(b.status),
                            ).length;
                            return openBugs > 0 ? (
                              <span className="font-medium text-red-700">
                                {openBugs} open bug{openBugs === 1 ? '' : 's'} ·{' '}
                              </span>
                            ) : null;
                          })()}
                          Updated {formatShortTimestamp(project.updatedAt)}
                        </div>
                      </td>

                      <td className="px-5 py-3.5 align-top text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {onOpenProjectReports && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenProjectReports(project.id);
                              }}
                              className="inline-flex items-center rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-50 whitespace-nowrap"
                            >
                              Reports
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenProject(project.id);
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-50 whitespace-nowrap"
                          >
                            <span>Test Cases</span>
                            <ArrowUpRight className="h-3.5 w-3.5 text-slate-400" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Two-Column Operational Section: Test Runs + Stakeholder Highlights */}
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          {/* Active & Recent Test Runs */}
          <section
            aria-labelledby="runs-overview-heading"
            className="xl:col-span-7 rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
              <div className="flex items-center gap-2">
                <PlayCircle className="h-4 w-4 text-blue-700 shrink-0" />
                <h2
                  id="runs-overview-heading"
                  className="font-display text-sm font-semibold text-slate-900"
                >
                  Test Runs & Execution Status
                </h2>
              </div>

              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
                {(['all', 'In Progress', 'Completed'] as const).map((status) => (
                  <button
                    key={status}
                    type="button"
                    onClick={() => setRunFilter(status)}
                    className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                      runFilter === status
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {status === 'all' ? 'All Runs' : status}
                  </button>
                ))}
              </div>
            </div>

            {filteredRuns.length === 0 ? (
              <div className="px-5 py-12 text-center text-xs text-slate-500">
                No test runs match this filter yet. Launch a run from any project&apos;s Test Plans or Test Cases.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {filteredRuns.map(({ project, run, stats }) => (
                  <div
                    key={`${project.id}-${run.id}`}
                    className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between hover:bg-slate-50/70 transition-colors"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-mono text-xs font-semibold text-blue-700">
                          {project.key}
                        </span>
                        <span className="font-mono text-xs text-slate-500">{run.id}</span>
                        <span className="truncate text-sm font-medium text-slate-900">
                          {run.name}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                        <span>{run.environment}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{run.buildVersion}</span>
                        <span aria-hidden="true">·</span>
                        <span>{run.assignee}</span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            run.status === 'Completed'
                              ? 'text-emerald-700 font-medium'
                              : 'text-blue-700 font-medium'
                          }
                        >
                          {run.status}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-4 shrink-0">
                      <div className="w-40">
                        <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                          <span className="text-emerald-700">{stats.pass}P</span>
                          <span className="text-red-700">{stats.fail}F</span>
                          <span className="text-amber-700">{stats.blocked + stats.retest}B</span>
                          <span className="text-slate-500">{stats.notRun}N</span>
                        </div>
                        <div className="mt-1 flex h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                          {stats.total > 0 && (
                            <>
                              <div
                                className="bg-emerald-600"
                                style={{ width: `${(stats.pass / stats.total) * 100}%` }}
                              />
                              <div
                                className="bg-red-600"
                                style={{ width: `${(stats.fail / stats.total) * 100}%` }}
                              />
                              <div
                                className="bg-amber-500"
                                style={{
                                  width: `${((stats.blocked + stats.retest) / stats.total) * 100}%`,
                                }}
                              />
                            </>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => onOpenProjectRun(project.id, run.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <span>Inspect</span>
                        <ArrowUpRight className="h-3.5 w-3.5 text-slate-400" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Stakeholder Alerts: Open Defects / Failures & Critical Risks */}
          <section
            aria-labelledby="stakeholder-watch-heading"
            className="xl:col-span-5 rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col"
          >
            <div className="border-b border-slate-200 px-5 py-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4 text-red-700 shrink-0" />
                  <h2
                    id="stakeholder-watch-heading"
                    className="font-display text-sm font-semibold text-slate-900"
                  >
                    Stakeholder Watchlist
                  </h2>
                </div>
                {onOpenProjectBugs && (
                  <button
                    type="button"
                    onClick={() => onOpenProjectBugs(activeProjectId)}
                    className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
                  >
                    Bug Reporting
                  </button>
                )}
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Failing or blocked test cases and high-severity QA risks requiring alignment.
              </p>
            </div>

            {/* Part A: Failing & Blocked Cases */}
            <div className="border-b border-slate-200">
              <div className="flex items-center justify-between bg-slate-50/70 px-5 py-2 text-[11px] font-medium text-slate-600">
                <span>Open Failures & Blockers</span>
                <span className="font-mono tabular-nums">{portfolio.openIssues.length}</span>
              </div>

              {portfolio.openIssues.length === 0 ? (
                <div className="flex items-center gap-2 px-5 py-4 text-xs text-emerald-700">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>No failing or blocked cases logged across open projects.</span>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto">
                  {portfolio.openIssues.map((issue, index) => (
                    <button
                      key={`${issue.project.id}-${issue.run.id}-${issue.entry.testCaseId}-${index}`}
                      type="button"
                      onClick={() => onOpenProjectRun(issue.project.id, issue.run.id)}
                      className="flex w-full flex-col px-5 py-3 text-left transition-colors hover:bg-slate-50"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-mono text-slate-600">
                          {issue.project.key} · {issue.run.id} · {issue.entry.testCaseId}
                        </span>
                        <span
                          className={
                            issue.entry.status === 'Fail'
                              ? 'font-semibold text-red-700'
                              : 'font-semibold text-amber-700'
                          }
                        >
                          {issue.entry.status}
                          {issue.entry.defectId ? ` · ${issue.entry.defectId}` : ''}
                        </span>
                      </div>
                      <div className="mt-1 text-xs font-medium text-slate-900 line-clamp-1">
                        {issue.testCaseTitle}
                      </div>
                      {issue.entry.actualResult && (
                        <div className="mt-0.5 text-[11px] text-slate-600 line-clamp-2">
                          {issue.entry.actualResult}
                        </div>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Part B: Critical & High QA Risk Areas */}
            <div className="flex-1">
              <div className="flex items-center justify-between bg-slate-50/70 px-5 py-2 text-[11px] font-medium text-slate-600">
                <span>Critical & High QA Risk Areas</span>
                <span className="font-mono tabular-nums">{portfolio.highRisks.length}</span>
              </div>

              {portfolio.highRisks.length === 0 ? (
                <div className="px-5 py-4 text-xs text-slate-500">
                  No Critical or High risk areas recorded across projects.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
                  {portfolio.highRisks.slice(0, 6).map((item, idx) => (
                    <div key={`${item.project.id}-${item.risk.area}-${idx}`} className="px-5 py-3">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="flex items-center gap-1.5 font-medium text-slate-900 min-w-0">
                          <AlertTriangle
                            className={`h-3.5 w-3.5 shrink-0 ${
                              item.risk.severity === 'Critical'
                                ? 'text-red-700'
                                : 'text-amber-600'
                            }`}
                          />
                          <span className="truncate">{item.risk.area}</span>
                        </span>
                        <span
                          className={`font-mono text-[11px] shrink-0 ${
                            item.risk.severity === 'Critical'
                              ? 'font-semibold text-red-700'
                              : 'font-medium text-amber-700'
                          }`}
                        >
                          {item.project.key} · {item.risk.severity}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                        {item.risk.clarifyingQuestion}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>

        {/* Recent Updates & Activity Log */}
        <section
          aria-labelledby="recent-updates-heading"
          className="rounded-xl border border-slate-200 bg-white overflow-hidden"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-slate-500 shrink-0" />
              <h2
                id="recent-updates-heading"
                className="font-display text-sm font-semibold text-slate-900"
              >
                Recent Updates
              </h2>
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="activity-project-filter" className="sr-only">
                Filter updates by project
              </label>
              <select
                id="activity-project-filter"
                value={activityProjectFilter}
                onChange={(e) => setActivityProjectFilter(e.target.value)}
                className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
              >
                <option value="all">All Open Projects</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.key} · {p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {filteredActivities.length === 0 ? (
            <div className="px-5 py-8 text-center text-xs text-slate-500">
              No recent activity recorded yet. Generate a test suite, launch a run, or generate test data to see live updates here.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filteredActivities.map((event) => (
                <div
                  key={event.id}
                  className="flex flex-col gap-1 px-5 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      <span className="font-mono font-semibold text-blue-700">
                        {event.projectKey}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="font-medium text-slate-500">
                        {ACTIVITY_TYPE_LABEL[event.type]}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="font-medium text-slate-900">{event.title}</span>
                    </div>
                    {event.detail && (
                      <p className="mt-0.5 text-[11px] text-slate-600">{event.detail}</p>
                    )}
                  </div>
                  <span className="font-mono text-[11px] text-slate-400 shrink-0 tabular-nums">
                    {formatShortTimestamp(event.timestamp)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
          </>
        )}
      </div>
    </div>
  );
}

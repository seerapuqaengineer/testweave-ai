import { useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  ClipboardCheck,
  Clock,
  Code2,
  FolderKanban,
  PlayCircle,
  Sparkles,
} from 'lucide-react';
import type {
  ActivityEvent,
  QAProject,
  TestCategory,
  TestRun,
  TestRunEntry,
} from '../types/qa';
import {
  ALL_CATEGORIES,
  AUTOMATION_FRAMEWORK_META,
  CATEGORY_META,
  isBugActive,
} from '../types/qa';
import { createInitialAutomationWorkspace } from '../utils/automationWorkspace';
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
  onStartAiTester: () => void;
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
  onStartAiTester,
}: DashboardViewProps) {
  const [dashboardSection, setDashboardSection] = useState<
    'overview' | 'manual-qa' | 'ai-testing' | 'automation'
  >('overview');
  const [runFilter, setRunFilter] = useState<'all' | 'In Progress' | 'Completed'>('all');

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null;

  const projectSummary = useMemo(() => {
    const categoryCounts: Record<TestCategory, number> = {
      positive: 0,
      negative: 0,
      boundary: 0,
      api: 0,
      security: 0,
    };

    if (!activeProject) {
      return {
        totalSuites: 0,
        totalCases: 0,
        totalPlans: 0,
        aiPlansCount: 0,
        totalRuns: 0,
        aiRunsCount: 0,
        totalReqs: 0,
        totalDatasets: 0,
        automatedCases: 0,
        automationCoveragePct: 0,
        automationFilesCount: 0,
        recordedFlowsCount: 0,
        automationRunsCount: 0,
        automationPassed: 0,
        automationHealed: 0,
        automationFailed: 0,
        automationPassRate: 0,
        pendingHealsCount: 0,
        frameworkLabel: 'Playwright',
        categoryCounts,
        overallExec: computeRunStats([]),
        flattenedRuns: [] as Array<{ project: QAProject; run: TestRun; stats: RunStats }>,
      };
    }

    const ws =
      activeProject.automationWorkspace ?? createInitialAutomationWorkspace(activeProject, false);
    const totalSuites = activeProject.suites.length;
    const totalPlans = activeProject.testPlans.length;
    const aiPlansCount = activeProject.testPlans.filter((p) => p.createdBy === 'AI').length;
    const totalRuns = activeProject.testRuns.length;
    const totalDatasets = activeProject.testDataSets?.length ?? 0;

    let totalCases = 0;
    let totalReqs = activeProject.customRequirements?.length ?? 0;
    for (const suite of activeProject.suites) {
      totalCases += suite.testCases.length;
      totalReqs += suite.requirements.length;
      for (const tc of suite.testCases) {
        categoryCounts[tc.category] = (categoryCounts[tc.category] ?? 0) + 1;
      }
    }

    const linkedAutoIds = new Set<string>();
    ws.files.forEach((f) => f.linkedTestCaseIds.forEach((id) => linkedAutoIds.add(id)));
    const automatedCases = Math.min(totalCases, linkedAutoIds.size);
    const automationCoveragePct =
      totalCases > 0 ? Math.round((automatedCases / totalCases) * 100) : 0;

    const aiRunsCount = activeProject.testRuns.filter(
      (run) =>
        run.executionMode === 'AI Playwright' ||
        run.executionMode === 'Hybrid' ||
        run.entries.some((e) => e.executionSource === 'AI Playwright'),
    ).length;

    let automationPassed = 0;
    let automationHealed = 0;
    let automationFailed = 0;
    for (const run of ws.runs) {
      automationPassed += run.passed;
      automationHealed += run.healed;
      automationFailed += run.failed;
    }
    const autoExecuted = automationPassed + automationHealed + automationFailed;
    const automationPassRate =
      autoExecuted > 0
        ? Math.round(((automationPassed + automationHealed) / autoExecuted) * 100)
        : 0;
    const pendingHealsCount = ws.healEvents.filter((h) => h.status === 'Pending').length;

    const allRunEntries: TestRunEntry[] = [];
    const flattenedRuns: Array<{ project: QAProject; run: TestRun; stats: RunStats }> = [];
    for (const run of activeProject.testRuns) {
      const stats = computeRunStats(run.entries);
      flattenedRuns.push({ project: activeProject, run, stats });
      for (const entry of run.entries) {
        allRunEntries.push(entry);
      }
    }

    flattenedRuns.sort(
      (a, b) => new Date(b.run.updatedAt).getTime() - new Date(a.run.updatedAt).getTime(),
    );

    const overallExec = computeRunStats(allRunEntries);

    return {
      totalSuites,
      totalCases,
      totalPlans,
      aiPlansCount,
      totalRuns,
      aiRunsCount,
      totalReqs,
      totalDatasets,
      automatedCases,
      automationCoveragePct,
      automationFilesCount: ws.files.length,
      recordedFlowsCount: ws.recordedFlows.length,
      automationRunsCount: ws.runs.length,
      automationPassed,
      automationHealed,
      automationFailed,
      automationPassRate,
      pendingHealsCount,
      frameworkLabel: AUTOMATION_FRAMEWORK_META[ws.framework].label,
      categoryCounts,
      overallExec,
      flattenedRuns,
    };
  }, [activeProject]);

  const filteredRuns = useMemo(() => {
    if (runFilter === 'all') return projectSummary.flattenedRuns;
    return projectSummary.flattenedRuns.filter((item) => item.run.status === runFilter);
  }, [projectSummary.flattenedRuns, runFilter]);

  const filteredActivities = useMemo(() => {
    if (!activeProject) return [];
    return [...activities]
      .filter((ev) => ev.projectId === activeProject.id)
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, 14);
  }, [activities, activeProject]);

  if (!activeProject) {
    return <EmptyWorkspaceView onOpenCreateProject={onOpenCreateProject} />;
  }

  const dashboardHeading =
    dashboardSection === 'manual-qa'
      ? `${activeProject.name} Manual QA Dashboard`
      : dashboardSection === 'ai-testing'
        ? `${activeProject.name} AI Testing Dashboard`
        : dashboardSection === 'automation'
          ? `${activeProject.name} Automation Studio Dashboard`
          : `${activeProject.name} QA Management Dashboard`;

  const latestRun = activeProject.testRuns[0];
  const latestStats = latestRun ? computeRunStats(latestRun.entries) : null;
  const readiness = getReleaseReadiness(activeProject);
  const openBugsCount = (activeProject.bugs ?? []).filter((b) => isBugActive(b.status)).length;

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 space-y-6">
        {/* Header Row + Overview / Manual QA / AI Testing / Automation Studio Switcher */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
              {dashboardHeading}
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Overview across Manual QA, AI Testing, and Automation Studio for{' '}
              <span className="font-medium text-slate-800">{activeProject.name}</span>.
            </p>
            <button
              type="button"
              onClick={onStartAiTester}
              className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
            >
              <Sparkles className="h-4 w-4 shrink-0" />
              <span>Start AI Tester</span>
            </button>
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
                aria-selected={dashboardSection === 'overview'}
                onClick={() => setDashboardSection('overview')}
                className={`rounded-md px-3 py-1.5 font-medium transition-colors whitespace-nowrap shrink-0 ${
                  dashboardSection === 'overview'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Overview
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={dashboardSection === 'manual-qa'}
                onClick={() => setDashboardSection('manual-qa')}
                className={`rounded-md px-3 py-1.5 font-medium transition-colors whitespace-nowrap shrink-0 ${
                  dashboardSection === 'manual-qa'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Manual QA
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
          </div>
        </div>

        {dashboardSection === 'automation' ? (
          <AutomationDashboardSection
            projects={[activeProject]}
            activeProjectId={activeProject.id}
            onOpenProjectAutomation={onOpenProjectAutomation}
          />
        ) : dashboardSection === 'ai-testing' ? (
          <AiTestingDashboardSection
            projects={[activeProject]}
            activeProjectId={activeProject.id}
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
        ) : dashboardSection === 'overview' ? (
          <>
            {/* Combined Project Overview KPI Strip */}
            <section
              aria-label="Project overview summary metrics"
              className="grid grid-cols-1 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white sm:grid-cols-2 sm:divide-y-0 sm:divide-x lg:grid-cols-4"
            >
              <div className="p-5">
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Release Readiness</span>
                  <span className="font-mono text-slate-600">{activeProject.releaseVersion}</span>
                </div>
                <div className="mt-1.5">
                  <span className={`font-display text-lg font-bold ${readiness.toneClass}`}>
                    {readiness.label}
                  </span>
                </div>
                <div className="mt-2 text-xs text-slate-500 tabular-nums">
                  {openBugsCount > 0 ? (
                    <span className="font-medium text-red-700">
                      {openBugsCount} open {openBugsCount === 1 ? 'bug' : 'bugs'} ·{' '}
                    </span>
                  ) : null}
                  {projectSummary.totalSuites} {projectSummary.totalSuites === 1 ? 'suite' : 'suites'} ·{' '}
                  {projectSummary.totalReqs} reqs
                </div>
              </div>

              <div className="p-5">
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Test Cases &amp; Coverage</span>
                  <span className="font-mono text-blue-700 tabular-nums">
                    {projectSummary.automationCoveragePct}% linked
                  </span>
                </div>
                <div className="mt-1.5 flex items-baseline gap-2">
                  <span className="font-display text-2xl font-bold tabular-nums text-slate-900">
                    {projectSummary.totalCases}
                  </span>
                  <span className="text-xs text-slate-500">total test cases</span>
                </div>
                <div className="mt-2 text-xs text-slate-500 tabular-nums">
                  {projectSummary.automatedCases} linked to specs · {projectSummary.totalDatasets} datasets
                </div>
              </div>

              <div className="p-5">
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Execution Rate</span>
                  <span className="font-mono tabular-nums text-slate-700">
                    {projectSummary.overallExec.executed}/{projectSummary.overallExec.total}
                  </span>
                </div>
                <div className="mt-1.5 flex items-baseline gap-2">
                  <span className="font-display text-2xl font-bold tabular-nums text-slate-900">
                    {projectSummary.overallExec.executionRate}%
                  </span>
                  <span className="text-xs text-slate-500 tabular-nums">
                    across {projectSummary.totalRuns} {projectSummary.totalRuns === 1 ? 'run' : 'runs'}
                  </span>
                </div>
                <div className="mt-2 flex items-center gap-2 font-mono text-[11px] tabular-nums">
                  <span className="text-emerald-700">Pass {projectSummary.overallExec.pass}</span>
                  <span className="text-slate-300">·</span>
                  <span className="text-red-700">Fail {projectSummary.overallExec.fail}</span>
                  <span className="text-slate-300">·</span>
                  <span className="text-amber-700">
                    Blk {projectSummary.overallExec.blocked + projectSummary.overallExec.retest}
                  </span>
                </div>
              </div>

              <div className="p-5">
                <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                  <span>Automation Health</span>
                  <span className="font-mono text-slate-600 tabular-nums">
                    {projectSummary.automationPassRate}% pass
                  </span>
                </div>
                <div className="mt-1.5 flex items-baseline gap-2">
                  <span className="font-display text-2xl font-bold tabular-nums text-slate-900">
                    {projectSummary.automationFilesCount}
                  </span>
                  <span className="text-xs text-slate-500">framework files</span>
                </div>
                <div className="mt-2 text-xs text-slate-500 tabular-nums">
                  {projectSummary.recordedFlowsCount} recorded flows ·{' '}
                  {projectSummary.pendingHealsCount} pending heals
                </div>
              </div>
            </section>

            {/* Track Breakdown Cards */}
            <section
              aria-label="Testing tracks overview"
              className="grid grid-cols-1 gap-4 md:grid-cols-3"
            >
              <button
                type="button"
                onClick={() => setDashboardSection('manual-qa')}
                className="group rounded-xl border border-slate-200 bg-white p-5 text-left transition-colors hover:border-blue-300 hover:bg-blue-50/20"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <ClipboardCheck className="h-4 w-4 text-blue-700 shrink-0" />
                    <span>Manual QA</span>
                  </span>
                  <ArrowRight className="h-4 w-4 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-blue-700" />
                </div>
                <p className="mt-2 text-xs text-slate-600">
                  Suites, test plans, manual runs, and release sign-off status.
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums text-slate-600">
                  <span>{projectSummary.totalSuites} suites</span>
                  <span className="text-slate-300">·</span>
                  <span>{projectSummary.totalPlans} plans</span>
                  <span className="text-slate-300">·</span>
                  <span>{projectSummary.totalRuns} runs</span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setDashboardSection('ai-testing')}
                className="group rounded-xl border border-slate-200 bg-white p-5 text-left transition-colors hover:border-blue-300 hover:bg-blue-50/20"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <Sparkles className="h-4 w-4 text-blue-700 shrink-0" />
                    <span>AI Testing</span>
                  </span>
                  <ArrowRight className="h-4 w-4 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-blue-700" />
                </div>
                <p className="mt-2 text-xs text-slate-600">
                  AI-generated cases, AI sprint plans, synced datasets, and AI runs.
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums text-slate-600">
                  <span>{projectSummary.totalCases} cases</span>
                  <span className="text-slate-300">·</span>
                  <span>{projectSummary.aiPlansCount} AI plans</span>
                  <span className="text-slate-300">·</span>
                  <span>{projectSummary.aiRunsCount + projectSummary.automationRunsCount} AI runs</span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setDashboardSection('automation')}
                className="group rounded-xl border border-slate-200 bg-white p-5 text-left transition-colors hover:border-blue-300 hover:bg-blue-50/20"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <Code2 className="h-4 w-4 text-blue-700 shrink-0" />
                    <span>Automation Studio</span>
                  </span>
                  <ArrowRight className="h-4 w-4 text-slate-400 transition-transform group-hover:translate-x-0.5 group-hover:text-blue-700" />
                </div>
                <p className="mt-2 text-xs text-slate-600">
                  {projectSummary.frameworkLabel} framework, VS Code sync, recorded flows, and self-healing.
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums text-slate-600">
                  <span>{projectSummary.automationFilesCount} files</span>
                  <span className="text-slate-300">·</span>
                  <span>{projectSummary.recordedFlowsCount} flows</span>
                  <span className="text-slate-300">·</span>
                  <span>{projectSummary.automationRunsCount} auto runs</span>
                </div>
              </button>
            </section>

            {/* Recent Test Runs & Execution Status */}
            <section
              aria-labelledby="overview-runs-heading"
              className="rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
                <div className="flex items-center gap-2">
                  <PlayCircle className="h-4 w-4 text-blue-700 shrink-0" />
                  <h2
                    id="overview-runs-heading"
                    className="font-display text-sm font-semibold text-slate-900"
                  >
                    Test Runs &amp; Execution Status
                  </h2>
                </div>
                {onOpenProjectReports && (
                  <button
                    type="button"
                    onClick={() => onOpenProjectReports(activeProject.id)}
                    className="inline-flex items-center rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-50 whitespace-nowrap"
                  >
                    Reports
                  </button>
                )}
              </div>

              {projectSummary.flattenedRuns.length === 0 ? (
                <div className="px-5 py-12 text-center text-xs text-slate-500">
                  No test runs started yet for {activeProject.name}. Launch a run from this project&apos;s Test Plans or Test Cases.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {projectSummary.flattenedRuns.slice(0, 6).map(({ project, run, stats }) => (
                    <div
                      key={`${project.id}-${run.id}`}
                      className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between hover:bg-slate-50/70 transition-colors"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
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

            {/* Recent Updates */}
            <section
              aria-labelledby="overview-updates-heading"
              className="rounded-xl border border-slate-200 bg-white overflow-hidden"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
                <div className="flex items-center gap-2">
                  <Clock className="h-4 w-4 text-slate-500 shrink-0" />
                  <h2
                    id="overview-updates-heading"
                    className="font-display text-sm font-semibold text-slate-900"
                  >
                    Recent Updates
                  </h2>
                </div>
                <span className="font-mono text-xs text-slate-500">
                  {activeProject.key} · {activeProject.name}
                </span>
              </div>

              {filteredActivities.length === 0 ? (
                <div className="px-5 py-8 text-center text-xs text-slate-500">
                  No recent activity recorded for {activeProject.name} yet. Generate a test suite, launch a run, or generate test data to see live updates here.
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
        ) : (
          <>
        {/* Project KPI Strip (Flat hairline row) */}
        <section
          aria-label="Project summary metrics"
          className="grid grid-cols-1 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white sm:grid-cols-3 sm:divide-y-0 sm:divide-x"
        >
          <div className="p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Suites &amp; Test Plans</span>
              <span className="font-mono text-slate-600">{activeProject.releaseVersion}</span>
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="font-display text-2xl font-bold tabular-nums text-slate-900">
                {projectSummary.totalSuites}
              </span>
              <span className="text-xs text-slate-500 tabular-nums">
                {projectSummary.totalSuites === 1 ? 'suite' : 'suites'} · {projectSummary.totalPlans}{' '}
                {projectSummary.totalPlans === 1 ? 'plan' : 'plans'}
              </span>
            </div>
            <div className="mt-2 text-xs text-slate-500 tabular-nums">
              {projectSummary.totalDatasets} saved test datasets · {projectSummary.totalReqs} reqs
            </div>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>AI Test Cases</span>
              <button
                type="button"
                onClick={() => onOpenProject(activeProject.id)}
                className="font-medium text-blue-700 hover:underline whitespace-nowrap"
              >
                Open Test Cases
              </button>
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="font-display text-2xl font-bold tabular-nums text-slate-900">
                {projectSummary.totalCases}
              </span>
              <span className="text-xs text-slate-500">generated test cases</span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] tabular-nums text-slate-600">
              {ALL_CATEGORIES.map((cat, idx) => (
                <span key={cat}>
                  {CATEGORY_META[cat].shortLabel.slice(0, 3)} {projectSummary.categoryCounts[cat]}
                  {idx < ALL_CATEGORIES.length - 1 ? ' ·' : ''}
                </span>
              ))}
            </div>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Test Execution Status</span>
              <span className="font-mono tabular-nums text-slate-700">
                {projectSummary.overallExec.executed}/{projectSummary.overallExec.total}
              </span>
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="font-display text-2xl font-bold tabular-nums text-slate-900">
                {projectSummary.overallExec.executionRate}%
              </span>
              <span className="text-xs text-slate-500 tabular-nums">
                across {projectSummary.totalRuns} {projectSummary.totalRuns === 1 ? 'run' : 'runs'}
              </span>
            </div>
            <div className="mt-2 flex items-center gap-2 font-mono text-[11px] tabular-nums">
              <span className="text-emerald-700">Pass {projectSummary.overallExec.pass}</span>
              <span className="text-slate-300">·</span>
              <span className="text-red-700">Fail {projectSummary.overallExec.fail}</span>
              <span className="text-slate-300">·</span>
              <span className="text-amber-700">
                Blk {projectSummary.overallExec.blocked + projectSummary.overallExec.retest}
              </span>
            </div>
          </div>
        </section>

        {/* Project Release Summary */}
        <section
          aria-labelledby="project-summary-heading"
          className="rounded-xl border border-slate-200 bg-white overflow-hidden"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <FolderKanban className="h-4 w-4 text-blue-700 shrink-0" />
              <h2
                id="project-summary-heading"
                className="font-display text-sm font-semibold text-slate-900"
              >
                Release Summary
              </h2>
            </div>
            <span className="font-mono text-xs text-slate-500">
              {activeProject.key} · {activeProject.releaseVersion}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-medium text-slate-500">
                  <th className="px-5 py-2.5">Target Release</th>
                  <th className="px-4 py-2.5">Suites &amp; Cases</th>
                  <th className="px-4 py-2.5">Plans &amp; Runs</th>
                  <th className="px-4 py-2.5 w-52">Latest Run Execution</th>
                  <th className="px-4 py-2.5">Release Readiness</th>
                  {onOpenProjectReports && <th className="px-5 py-2.5 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr className="bg-blue-50/20">
                  <td className="px-5 py-3.5 align-top">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-blue-700">
                        {activeProject.key}
                      </span>
                      <span className="font-semibold text-slate-900">{activeProject.name}</span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-500">
                      <span className="font-mono">{activeProject.releaseVersion}</span>
                      {activeProject.description && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="max-w-xs truncate">{activeProject.description}</span>
                        </>
                      )}
                    </div>
                  </td>

                  <td className="px-4 py-3.5 align-top font-mono tabular-nums text-slate-700">
                    <div>{projectSummary.totalCases} cases</div>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      {projectSummary.totalSuites} suites · {projectSummary.totalReqs} reqs
                    </div>
                  </td>

                  <td className="px-4 py-3.5 align-top font-mono tabular-nums text-slate-700">
                    <div>{projectSummary.totalRuns} runs</div>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      {projectSummary.totalPlans} test plans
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
                      {openBugsCount > 0 ? (
                        <span className="font-medium text-red-700">
                          {openBugsCount} open bug{openBugsCount === 1 ? '' : 's'} ·{' '}
                        </span>
                      ) : null}
                      Updated {formatShortTimestamp(activeProject.updatedAt)}
                    </div>
                  </td>

                  {onOpenProjectReports && (
                    <td className="px-5 py-3.5 align-top text-right">
                      <button
                        type="button"
                        onClick={() => onOpenProjectReports(activeProject.id)}
                        className="inline-flex items-center rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-50 whitespace-nowrap"
                      >
                        Reports
                      </button>
                    </td>
                  )}
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        {/* Active & Recent Test Runs */}
        <section
          aria-labelledby="runs-overview-heading"
          className="rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <PlayCircle className="h-4 w-4 text-blue-700 shrink-0" />
              <h2
                id="runs-overview-heading"
                className="font-display text-sm font-semibold text-slate-900"
              >
                Test Runs &amp; Execution Status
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
              No test runs match this filter yet. Launch a run from this project&apos;s Test Plans or Test Cases.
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
            <span className="font-mono text-xs text-slate-500">
              {activeProject.key} · {activeProject.name}
            </span>
          </div>

          {filteredActivities.length === 0 ? (
            <div className="px-5 py-8 text-center text-xs text-slate-500">
              No recent activity recorded for {activeProject.name} yet. Generate a test suite, launch a run, or generate test data to see live updates here.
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

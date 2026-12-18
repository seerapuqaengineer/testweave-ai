import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  PlayCircle,
  ShieldAlert,
  Sparkles,
  Wrench,
} from 'lucide-react';
import type {
  ActivityEvent,
  AutomationRunRecord,
  BugReport,
  QAProject,
  SelfHealEvent,
  TestCategory,
  TestRun,
  TestRunEntry,
} from '../types/qa';
import {
  ALL_CATEGORIES,
  CATEGORY_META,
  formatExecutionMode,
  isBugActive,
} from '../types/qa';
import { createInitialAutomationWorkspace } from '../utils/automationWorkspace';
import type { AutomationSubTab } from './AutomationStudioView';

interface AiTestingDashboardSectionProps {
  projects: QAProject[];
  activeProjectId: string;
  activities: ActivityEvent[];
  onOpenDesignTestCases: (projectId: string) => void;
  onOpenProjectRun: (projectId: string, runId: string) => void;
  onOpenProjectAutomation: (projectId: string, tab?: AutomationSubTab) => void;
  onOpenProjectReports?: (projectId: string) => void;
  onOpenProjectBugs?: (projectId: string) => void;
  onOpenTestDataGenerator: () => void;
  onOpenRequirements?: () => void;
  onOpenTraceability?: () => void;
}

interface AiRunRow {
  id: string;
  project: QAProject;
  kind: 'cycle' | 'automation';
  runId: string;
  name: string;
  environment: string;
  buildVersion: string;
  modeLabel: string;
  status: 'In Progress' | 'Completed';
  pass: number;
  fail: number;
  healedOrBlocked: number;
  notRun: number;
  total: number;
  updatedAt: string;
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

function computeAiEntryStats(entries: TestRunEntry[]) {
  const counts = entries.reduce(
    (acc, e) => {
      if (e.status === 'Pass') acc.pass += 1;
      else if (e.status === 'Fail') acc.fail += 1;
      else if (e.status === 'Blocked' || e.status === 'Retest') acc.blocked += 1;
      else acc.notRun += 1;
      return acc;
    },
    { pass: 0, fail: 0, blocked: 0, notRun: 0 },
  );
  const total = entries.length;
  const executed = total - counts.notRun;
  const rate = total > 0 ? Math.round((executed / total) * 100) : 0;
  return { total, executed, rate, ...counts };
}

const AI_ACTIVITY_LABELS: Record<ActivityEvent['type'], string> = {
  project: 'Project',
  suite: 'AI Suite',
  case: 'Test Case',
  plan: 'AI Plan',
  run: 'Test Cycle',
  data: 'Test Data',
  automation: 'AI Testing',
  bug: 'Bug Report',
  report: 'AI Report',
};

export function AiTestingDashboardSection({
  projects,
  activeProjectId,
  activities,
  onOpenDesignTestCases,
  onOpenProjectRun,
  onOpenProjectAutomation,
  onOpenProjectReports,
  onOpenProjectBugs,
  onOpenTestDataGenerator,
  onOpenRequirements,
  onOpenTraceability,
}: AiTestingDashboardSectionProps) {
  const [runFilter, setRunFilter] = useState<'all' | 'In Progress' | 'Completed'>('all');
  const [activityProjectFilter, setActivityProjectFilter] = useState<string>('all');

  const portfolio = useMemo(() => {
    let totalSuites = 0;
    let totalCases = 0;
    let automatedCases = 0;
    let aiPlansCount = 0;
    let aiDatasetsCount = 0;
    let totalReqs = 0;
    let coveredReqs = 0;

    let totalAiExecuted = 0;
    let totalAiScenarios = 0;
    let totalAiPass = 0;
    let totalAiFail = 0;
    let totalAiHealedOrBlocked = 0;

    const categoryCounts: Record<TestCategory, number> = {
      positive: 0,
      negative: 0,
      boundary: 0,
      api: 0,
      security: 0,
    };

    const aiRuns: AiRunRow[] = [];
    const aiWatchItems: Array<{
      project: QAProject;
      runId?: string;
      bugId?: string;
      caseId: string;
      title: string;
      statusLabel: string;
      detail: string;
    }> = [];
    const healAndRiskItems: Array<{
      project: QAProject;
      kind: 'heal' | 'risk';
      title: string;
      severityLabel: string;
      detail: string;
    }> = [];

    const projectSummaries = projects.map((project) => {
      const ws = project.automationWorkspace ?? createInitialAutomationWorkspace(project, false);
      totalSuites += project.suites.length;
      aiDatasetsCount += project.testDataSets?.length ?? 0;

      const projectAiPlans = project.testPlans.filter((p) => p.createdBy === 'AI').length;
      aiPlansCount += projectAiPlans;

      let projCases = 0;
      let projReqs = 0;
      const caseLookup = new Map<string, string>();
      const linkedAutoIds = new Set<string>();
      ws.files.forEach((f) => f.linkedTestCaseIds.forEach((id) => linkedAutoIds.add(id)));

      for (const suite of project.suites) {
        projCases += suite.testCases.length;
        projReqs += suite.requirements.length;
        const coveredIds = new Set<string>();
        for (const tc of suite.testCases) {
          categoryCounts[tc.category] = (categoryCounts[tc.category] ?? 0) + 1;
          caseLookup.set(`${suite.id}::${tc.id}`, tc.title);
          for (const reqId of tc.requirementIds) coveredIds.add(reqId);
        }
        for (const req of suite.requirements) {
          if (coveredIds.has(req.id)) coveredReqs += 1;
        }
        for (const risk of suite.riskAreas) {
          if (risk.severity === 'Critical' || risk.severity === 'High') {
            healAndRiskItems.push({
              project,
              kind: 'risk',
              title: risk.area,
              severityLabel: `${project.key} · ${risk.severity}`,
              detail: risk.clarifyingQuestion,
            });
          }
        }
      }

      const customReqs = project.customRequirements ?? [];
      if (customReqs.length > 0) {
        projReqs += customReqs.length;
        const allCoveredIds = new Set<string>();
        for (const suite of project.suites) {
          for (const tc of suite.testCases) {
            for (const reqId of tc.requirementIds) allCoveredIds.add(reqId);
          }
        }
        for (const req of customReqs) {
          if (allCoveredIds.has(req.id)) coveredReqs += 1;
        }
      }

      totalCases += projCases;
      totalReqs += projReqs;
      const projAutomated = Math.min(projCases, linkedAutoIds.size);
      automatedCases += projAutomated;

      // AI Playwright / Hybrid test cycles
      const aiCycles: TestRun[] = project.testRuns.filter(
        (run) =>
          run.executionMode === 'AI Playwright' ||
          run.executionMode === 'Hybrid' ||
          run.entries.some((e) => e.executionSource === 'AI Playwright'),
      );

      for (const run of aiCycles) {
        const stats = computeAiEntryStats(run.entries);
        totalAiScenarios += stats.total;
        totalAiExecuted += stats.executed;
        totalAiPass += stats.pass;
        totalAiFail += stats.fail;
        totalAiHealedOrBlocked += stats.blocked;

        aiRuns.push({
          id: `${project.id}-cycle-${run.id}`,
          project,
          kind: 'cycle',
          runId: run.id,
          name: run.cycleName || run.name,
          environment: run.environment,
          buildVersion: run.buildVersion,
          modeLabel: `${formatExecutionMode(run.executionMode || 'AI Playwright')}${run.browser ? ` · ${run.browser}` : ''}`,
          status: run.status,
          pass: stats.pass,
          fail: stats.fail,
          healedOrBlocked: stats.blocked,
          notRun: stats.notRun,
          total: stats.total,
          updatedAt: run.updatedAt,
        });

        for (const entry of run.entries) {
          if (
            entry.executionSource === 'AI Playwright' &&
            (entry.status === 'Fail' || entry.status === 'Blocked')
          ) {
            aiWatchItems.push({
              project,
              runId: run.id,
              caseId: `${run.id} · ${entry.testCaseId}`,
              title: caseLookup.get(`${entry.suiteId}::${entry.testCaseId}`) ?? entry.testCaseId,
              statusLabel: entry.defectId ? `${entry.status} · ${entry.defectId}` : entry.status,
              detail: entry.actualResult || 'AI Testing assertion failure detected.',
            });
          }
        }
      }

      // Automation Studio direct runs (not already represented as a linked cycle)
      const linkedAutoRunIds = new Set(
        project.testRuns.map((r) => r.linkedAutomationRunId).filter(Boolean),
      );
      for (const autoRun of ws.runs as AutomationRunRecord[]) {
        if (linkedAutoRunIds.has(autoRun.id)) continue;
        const total = autoRun.passed + autoRun.failed + autoRun.healed + autoRun.skipped;
        const executed = autoRun.passed + autoRun.failed + autoRun.healed;
        totalAiScenarios += total;
        totalAiExecuted += executed;
        totalAiPass += autoRun.passed;
        totalAiFail += autoRun.failed;
        totalAiHealedOrBlocked += autoRun.healed;

        aiRuns.push({
          id: `${project.id}-auto-${autoRun.id}`,
          project,
          kind: 'automation',
          runId: autoRun.id,
          name: autoRun.name,
          environment: autoRun.environmentName,
          buildVersion: autoRun.buildVersion,
          modeLabel: `AI Studio · ${autoRun.browser}`,
          status: 'Completed',
          pass: autoRun.passed,
          fail: autoRun.failed,
          healedOrBlocked: autoRun.healed,
          notRun: autoRun.skipped,
          total,
          updatedAt: autoRun.completedAt,
        });
      }

      // Open AI-detected bugs
      const openAiBugs: BugReport[] = (project.bugs ?? []).filter((b) => isBugActive(b.status));
      const pendingHeals: SelfHealEvent[] = ws.healEvents.filter((h) => h.status === 'Pending');
      for (const heal of pendingHeals) {
        healAndRiskItems.unshift({
          project,
          kind: 'heal',
          title: `${heal.testCaseId}: ${heal.stepDescription}`,
          severityLabel: `${project.key} · ${heal.confidence}% Heal`,
          detail: `${heal.brokenSelector} -> ${heal.healedSelector}`,
        });
      }

      // Latest AI run for this project
      const latestAutoRun = ws.runs[0];
      const latestAiCycle = aiCycles[0];
      let latestPass = 0;
      let latestFail = 0;
      let latestOther = 0;
      let latestNotRun = 0;
      let latestTotal = 0;
      let latestLabel = '';

      if (latestAiCycle) {
        const st = computeAiEntryStats(latestAiCycle.entries);
        latestPass = st.pass;
        latestFail = st.fail;
        latestOther = st.blocked;
        latestNotRun = st.notRun;
        latestTotal = st.total;
        latestLabel = `${latestAiCycle.id} · ${latestAiCycle.environment}`;
      } else if (latestAutoRun) {
        latestPass = latestAutoRun.passed;
        latestFail = latestAutoRun.failed;
        latestOther = latestAutoRun.healed;
        latestNotRun = latestAutoRun.skipped;
        latestTotal = latestPass + latestFail + latestOther + latestNotRun;
        latestLabel = `${latestAutoRun.id} · ${latestAutoRun.environmentName}`;
      }

      const execRate =
        latestTotal > 0 ? Math.round(((latestTotal - latestNotRun) / latestTotal) * 100) : 0;

      let readinessLabel = 'Ready to Run AI';
      let readinessClass = 'text-slate-500';
      if (latestTotal > 0) {
        if (latestFail > 0) {
          readinessLabel = `At Risk · ${latestFail} Fail`;
          readinessClass = 'text-red-700 font-semibold';
        } else if (pendingHeals.length > 0) {
          readinessLabel = `Review Heals · ${pendingHeals.length}`;
          readinessClass = 'text-amber-700 font-semibold';
        } else if (latestNotRun === 0) {
          readinessLabel = 'AI Verified';
          readinessClass = 'text-emerald-700 font-semibold';
        } else {
          readinessLabel = `AI In Progress · ${execRate}%`;
          readinessClass = 'text-blue-700 font-medium';
        }
      }

      return {
        project,
        projCases,
        projAutomated,
        projReqs,
        aiCycleCount: aiCycles.length + ws.runs.length,
        aiPlanCount: projectAiPlans,
        openBugsCount: openAiBugs.length,
        pendingHealsCount: pendingHeals.length,
        latestLabel,
        latestPass,
        latestFail,
        latestOther,
        latestNotRun,
        latestTotal,
        execRate,
        readinessLabel,
        readinessClass,
      };
    });

    aiRuns.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

    const aiExecRate =
      totalAiScenarios > 0 ? Math.round((totalAiExecuted / totalAiScenarios) * 100) : 0;
    const autoCoveragePct = totalCases > 0 ? Math.round((automatedCases / totalCases) * 100) : 0;
    const traceabilityPct = totalReqs > 0 ? Math.round((coveredReqs / totalReqs) * 100) : 0;
    const pendingHealsTotal = healAndRiskItems.filter((i) => i.kind === 'heal').length;

    return {
      totalSuites,
      totalCases,
      automatedCases,
      autoCoveragePct,
      aiPlansCount,
      aiDatasetsCount,
      totalReqs,
      coveredReqs,
      traceabilityPct,
      totalAiExecuted,
      totalAiScenarios,
      totalAiPass,
      totalAiFail,
      totalAiHealedOrBlocked,
      aiExecRate,
      pendingHealsTotal,
      categoryCounts,
      projectSummaries,
      aiRuns,
      aiWatchItems,
      healAndRiskItems,
    };
  }, [projects]);

  const filteredRuns = useMemo(() => {
    if (runFilter === 'all') return portfolio.aiRuns;
    return portfolio.aiRuns.filter((r) => r.status === runFilter);
  }, [portfolio.aiRuns, runFilter]);

  const filteredActivities = useMemo(() => {
    const aiTypes = new Set<ActivityEvent['type']>([
      'suite',
      'plan',
      'automation',
      'data',
      'bug',
      'report',
      'run',
    ]);
    const sorted = [...activities]
      .filter((ev) => aiTypes.has(ev.type))
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    if (activityProjectFilter === 'all') return sorted.slice(0, 14);
    return sorted.filter((ev) => ev.projectId === activityProjectFilter).slice(0, 14);
  }, [activities, activityProjectFilter]);

  return (
    <>
      {/* AI Testing KPI Strip (Mirrors QA Management 4-column flat hairline strip) */}
      <section
        aria-label="AI Testing summary metrics"
        className="grid grid-cols-1 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white sm:grid-cols-2 sm:divide-y-0 sm:divide-x lg:grid-cols-4"
      >
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">AI-Enabled Projects</div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="font-display text-2xl font-bold tabular-nums text-slate-900">
              {projects.length}
            </span>
            <span className="text-xs text-slate-500 tabular-nums">
              {portfolio.totalSuites} suites · {portfolio.aiPlansCount} AI plans
            </span>
          </div>
          <div className="mt-2 text-xs text-slate-500 tabular-nums">
            {portfolio.aiDatasetsCount} AI test datasets synced
          </div>
        </div>

        <div className="p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Generated Test Cases (AI Synced)</span>
            <span className="font-mono text-blue-700 tabular-nums">
              {portfolio.autoCoveragePct}%
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="font-display text-2xl font-bold tabular-nums text-slate-900">
              {portfolio.totalCases}
            </span>
            <span className="text-xs text-slate-500 tabular-nums">
              {portfolio.automatedCases} linked to specs
            </span>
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
            <span>AI Testing Execution</span>
            <span className="font-mono tabular-nums text-slate-700">
              {portfolio.totalAiExecuted}/{portfolio.totalAiScenarios}
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="font-display text-2xl font-bold tabular-nums text-slate-900">
              {portfolio.aiExecRate}%
            </span>
            <span className="text-xs text-slate-500 tabular-nums">
              across {portfolio.aiRuns.length} AI runs
            </span>
          </div>
          <div className="mt-2 flex items-center gap-2 font-mono text-[11px] tabular-nums">
            <span className="text-emerald-700">Pass {portfolio.totalAiPass}</span>
            <span className="text-slate-300">·</span>
            <span className="text-red-700">Fail {portfolio.totalAiFail}</span>
            <span className="text-slate-300">·</span>
            <span className="text-amber-700">Heal/Blk {portfolio.totalAiHealedOrBlocked}</span>
          </div>
        </div>

        <div className="p-5">
          <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500">
            <span>AI Watch &amp; Traceability</span>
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
                portfolio.aiWatchItems.length > 0 ? 'text-red-700' : 'text-emerald-700'
              }`}
            >
              {portfolio.aiWatchItems.length}
            </span>
            <span className="text-xs text-slate-500 tabular-nums">
              AI failures · {portfolio.pendingHealsTotal} pending heals
            </span>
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

      {/* Open Projects — AI Testing Portfolio Table */}
      <section
        aria-labelledby="ai-open-projects-heading"
        className="rounded-xl border border-slate-200 bg-white overflow-hidden"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-blue-700 shrink-0" />
            <h2
              id="ai-open-projects-heading"
              className="font-display text-sm font-semibold text-slate-900"
            >
              Open Projects · AI Testing
            </h2>
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              ({projects.length})
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onOpenDesignTestCases(activeProjectId)}
              className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
            >
              Open AI Test Cases
            </button>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <button
              type="button"
              onClick={onOpenTestDataGenerator}
              className="text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
            >
              Test Data &amp; Datasets
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-medium text-slate-500">
                <th className="px-5 py-2.5">Project &amp; Target Release</th>
                <th className="px-4 py-2.5">AI Test Cases</th>
                <th className="px-4 py-2.5">AI Plans &amp; Cycles</th>
                <th className="px-4 py-2.5 w-52">Latest AI Execution</th>
                <th className="px-4 py-2.5">AI Release Readiness</th>
                <th className="px-5 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {portfolio.projectSummaries.map((row) => {
                const { project } = row;
                const isCurrent = project.id === activeProjectId;
                return (
                  <tr
                    key={project.id}
                    onClick={() => onOpenDesignTestCases(project.id)}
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
                      <div>{row.projCases} cases</div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        {row.projAutomated} AI-linked · {row.projReqs} reqs
                      </div>
                    </td>

                    <td className="px-4 py-3.5 align-top font-mono tabular-nums text-slate-700">
                      <div>{row.aiCycleCount} AI runs</div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        {row.aiPlanCount} AI sprint plan{row.aiPlanCount === 1 ? '' : 's'}
                      </div>
                    </td>

                    <td className="px-4 py-3.5 align-top">
                      {row.latestTotal > 0 ? (
                        <div>
                          <div className="flex items-center justify-between font-mono text-[11px] tabular-nums text-slate-600">
                            <span className="truncate max-w-[130px]" title={row.latestLabel}>
                              {row.latestLabel}
                            </span>
                            <span>{row.execRate}%</span>
                          </div>
                          <div className="mt-1.5 flex h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                            <div
                              className="bg-emerald-600"
                              style={{ width: `${(row.latestPass / row.latestTotal) * 100}%` }}
                            />
                            <div
                              className="bg-red-600"
                              style={{ width: `${(row.latestFail / row.latestTotal) * 100}%` }}
                            />
                            <div
                              className="bg-amber-500"
                              style={{ width: `${(row.latestOther / row.latestTotal) * 100}%` }}
                            />
                          </div>
                          <div className="mt-1 font-mono text-[11px] tabular-nums text-slate-500">
                            <span className="text-emerald-700">{row.latestPass}P</span>
                            {' · '}
                            <span className="text-red-700">{row.latestFail}F</span>
                            {' · '}
                            <span className="text-amber-700">{row.latestOther}H/B</span>
                            {' · '}
                            <span>{row.latestNotRun}N</span>
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-400">No AI runs yet</span>
                      )}
                    </td>

                    <td className="px-4 py-3.5 align-top">
                      <span className={`text-xs ${row.readinessClass}`}>{row.readinessLabel}</span>
                      <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                        {row.openBugsCount > 0 && (
                          <span className="font-medium text-red-700">
                            {row.openBugsCount} open bug{row.openBugsCount === 1 ? '' : 's'} ·{' '}
                          </span>
                        )}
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
                            onOpenDesignTestCases(project.id);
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

      {/* Two-Column Operational Section: AI Test Runs + AI Stakeholder Watchlist */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* AI Playwright Test Cycles & Runs */}
        <section
          aria-labelledby="ai-runs-overview-heading"
          className="xl:col-span-7 rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <PlayCircle className="h-4 w-4 text-blue-700 shrink-0" />
              <h2
                id="ai-runs-overview-heading"
                className="font-display text-sm font-semibold text-slate-900"
              >
                AI Test Cycles &amp; Execution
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
              No AI test runs match this filter yet. Launch an AI run from Agentic Execution (Test Cycles &amp; Manual Runs) or Automation Studio.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filteredRuns.map((row) => {
                const denom = row.total || 1;
                return (
                  <div
                    key={row.id}
                    className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between hover:bg-slate-50/70 transition-colors"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-mono text-xs font-semibold text-blue-700">
                          {row.project.key}
                        </span>
                        <span className="font-mono text-xs text-slate-500">{row.runId}</span>
                        <span className="truncate text-sm font-medium text-slate-900">
                          {row.name}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                        <span>{row.environment}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{row.buildVersion}</span>
                        <span aria-hidden="true">·</span>
                        <span>{row.modeLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            row.status === 'Completed'
                              ? 'text-emerald-700 font-medium'
                              : 'text-blue-700 font-medium'
                          }
                        >
                          {row.status}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-4 shrink-0">
                      <div className="w-40">
                        <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                          <span className="text-emerald-700">{row.pass}P</span>
                          <span className="text-red-700">{row.fail}F</span>
                          <span className="text-amber-700">{row.healedOrBlocked}H</span>
                          <span className="text-slate-500">{row.notRun}N</span>
                        </div>
                        <div className="mt-1 flex h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                          <div
                            className="bg-emerald-600"
                            style={{ width: `${(row.pass / denom) * 100}%` }}
                          />
                          <div
                            className="bg-red-600"
                            style={{ width: `${(row.fail / denom) * 100}%` }}
                          />
                          <div
                            className="bg-amber-500"
                            style={{ width: `${(row.healedOrBlocked / denom) * 100}%` }}
                          />
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          if (row.kind === 'cycle') {
                            onOpenProjectRun(row.project.id, row.runId);
                          } else {
                            onOpenProjectAutomation(row.project.id, 'runs');
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <span>Inspect</span>
                        <ArrowUpRight className="h-3.5 w-3.5 text-slate-400" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* AI Stakeholder Watchlist: AI Failures & Self-Healing / High Risks */}
        <section
          aria-labelledby="ai-watchlist-heading"
          className="xl:col-span-5 rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col"
        >
          <div className="border-b border-slate-200 px-5 py-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-red-700 shrink-0" />
                <h2
                  id="ai-watchlist-heading"
                  className="font-display text-sm font-semibold text-slate-900"
                >
                  AI Testing Watchlist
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
              AI Testing failures, pending self-healing selectors, and high-severity risks.
            </p>
          </div>

          <div className="border-b border-slate-200">
            <div className="flex items-center justify-between bg-slate-50/70 px-5 py-2 text-[11px] font-medium text-slate-600">
              <span>AI Testing Failures &amp; Blockers</span>
              <span className="font-mono tabular-nums">{portfolio.aiWatchItems.length}</span>
            </div>

            {portfolio.aiWatchItems.length === 0 ? (
              <div className="flex items-center gap-2 px-5 py-4 text-xs text-emerald-700">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>No failing AI Testing cases logged across open projects.</span>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto">
                {portfolio.aiWatchItems.map((issue, idx) => (
                  <button
                    key={`${issue.project.id}-${issue.caseId}-${idx}`}
                    type="button"
                    onClick={() => {
                      if (issue.runId) onOpenProjectRun(issue.project.id, issue.runId);
                    }}
                    className="flex w-full flex-col px-5 py-3 text-left transition-colors hover:bg-slate-50"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono text-slate-600">
                        {issue.project.key} · {issue.caseId}
                      </span>
                      <span className="font-semibold text-red-700">{issue.statusLabel}</span>
                    </div>
                    <div className="mt-1 text-xs font-medium text-slate-900 line-clamp-1">
                      {issue.title}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-600 line-clamp-2">
                      {issue.detail}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex-1">
            <div className="flex items-center justify-between bg-slate-50/70 px-5 py-2 text-[11px] font-medium text-slate-600">
              <span>Self-Healing Alerts &amp; High Risks</span>
              <span className="font-mono tabular-nums">{portfolio.healAndRiskItems.length}</span>
            </div>

            {portfolio.healAndRiskItems.length === 0 ? (
              <div className="px-5 py-4 text-xs text-slate-500">
                No pending self-heals or Critical/High risks recorded.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
                {portfolio.healAndRiskItems.slice(0, 6).map((item, idx) => (
                  <button
                    key={`${item.project.id}-${item.title}-${idx}`}
                    type="button"
                    onClick={() => {
                      if (item.kind === 'heal') {
                        onOpenProjectAutomation(item.project.id, 'self-healing');
                      } else {
                        onOpenDesignTestCases(item.project.id);
                      }
                    }}
                    className="flex w-full flex-col px-5 py-3 text-left hover:bg-slate-50"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="flex items-center gap-1.5 font-medium text-slate-900 min-w-0">
                        {item.kind === 'heal' ? (
                          <Wrench className="h-3.5 w-3.5 shrink-0 text-blue-700" />
                        ) : (
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                        )}
                        <span className="truncate">{item.title}</span>
                      </span>
                      <span className="font-mono text-[11px] font-medium text-slate-600 shrink-0">
                        {item.severityLabel}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-600 line-clamp-2">
                      {item.detail}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Recent AI Testing Updates */}
      <section
        aria-labelledby="ai-recent-updates-heading"
        className="rounded-xl border border-slate-200 bg-white overflow-hidden"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-slate-500 shrink-0" />
            <h2
              id="ai-recent-updates-heading"
              className="font-display text-sm font-semibold text-slate-900"
            >
              Recent AI Testing Updates
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="ai-activity-project-filter" className="sr-only">
              Filter AI testing updates by project
            </label>
            <select
              id="ai-activity-project-filter"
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
            No AI testing activity recorded yet. Generate test cases, plan a sprint with AI, or run AI Testing on a cycle.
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
                      {AI_ACTIVITY_LABELS[event.type]}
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
  );
}

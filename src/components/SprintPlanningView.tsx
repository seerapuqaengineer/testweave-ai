import { useMemo, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  Bug,
  CalendarRange,
  ClipboardList,
  PlayCircle,
  Plus,
  Repeat,
  Wand2,
} from 'lucide-react';
import {
  formatExecutionMode,
  isBugActive,
  type QAProject,
  type TestPlan,
  type TestRun,
} from '../types/qa';
import { AiSprintPlannerModal } from './AiSprintPlannerModal';

interface SprintPlanningViewProps {
  project: QAProject;
  onSavePlanWithCycles: (plan: TestPlan, cycles: TestRun[]) => void;
  onOpenPlan: (planId: string) => void;
  onOpenPlans: () => void;
  onOpenCyclesForSprint: (sprintName: string) => void;
  onOpenRun: (runId: string) => void;
  onOpenReports: () => void;
  onOpenGenerator: () => void;
}

interface SprintGroup {
  name: string;
  releaseTarget: string;
  plans: TestPlan[];
  cycles: TestRun[];
  uniqueCaseCount: number;
  totalExecuted: number;
  totalPassed: number;
  totalFailed: number;
  totalEntries: number;
  passRate: number;
  activeBugs: number;
  readinessLabel: 'Ready' | 'At Risk' | 'In Progress' | 'Not Started';
  readinessTone: string;
}

export function SprintPlanningView({
  project,
  onSavePlanWithCycles,
  onOpenPlan,
  onOpenPlans,
  onOpenCyclesForSprint,
  onOpenRun,
  onOpenReports,
  onOpenGenerator,
}: SprintPlanningViewProps) {
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiModalSeedSprint, setAiModalSeedSprint] = useState<string | undefined>(undefined);
  const [selectedSprintName, setSelectedSprintName] = useState<string | null>(null);

  const totalProjectCases = useMemo(
    () => project.suites.reduce((sum, s) => sum + s.testCases.length, 0),
    [project.suites],
  );

  const sprintGroups = useMemo<SprintGroup[]>(() => {
    const map = new Map<
      string,
      { releaseTarget: string; plans: TestPlan[]; cycles: TestRun[] }
    >();

    const ensure = (label: string, releaseTarget: string) => {
      const existing = map.get(label);
      if (existing) return existing;
      const created = { releaseTarget, plans: [], cycles: [] };
      map.set(label, created);
      return created;
    };

    for (const plan of project.testPlans) {
      const label = plan.sprintOrMilestone?.trim() || `${plan.releaseTarget} Milestone`;
      ensure(label, plan.releaseTarget).plans.push(plan);
    }

    for (const run of project.testRuns) {
      const linkedPlan = run.planId
        ? project.testPlans.find((p) => p.id === run.planId)
        : undefined;
      const label =
        run.sprintOrMilestone?.trim() ||
        linkedPlan?.sprintOrMilestone?.trim() ||
        `${linkedPlan?.releaseTarget || project.releaseVersion} Milestone`;
      ensure(label, linkedPlan?.releaseTarget || project.releaseVersion).cycles.push(run);
    }

    const activeProjectBugs = (project.bugs ?? []).filter((b) => isBugActive(b.status));

    return Array.from(map.entries()).map(([name, group]) => {
      const caseSet = new Set<string>();
      for (const p of group.plans) {
        for (const ref of p.testCaseRefs) {
          caseSet.add(`${ref.suiteId}::${ref.testCaseId}`);
        }
      }
      let totalEntries = 0;
      let totalExecuted = 0;
      let totalPassed = 0;
      let totalFailed = 0;
      const runIds = new Set<string>();

      for (const c of group.cycles) {
        runIds.add(c.id);
        for (const e of c.entries) {
          caseSet.add(`${e.suiteId}::${e.testCaseId}`);
          totalEntries += 1;
          if (e.status !== 'Not Run') totalExecuted += 1;
          if (e.status === 'Pass') totalPassed += 1;
          else if (e.status === 'Fail') totalFailed += 1;
        }
      }

      const activeBugs = activeProjectBugs.filter((b) => b.runId && runIds.has(b.runId)).length;
      const passRate = totalExecuted > 0 ? Math.round((totalPassed / totalExecuted) * 100) : 0;

      let readinessLabel: SprintGroup['readinessLabel'] = 'Not Started';
      let readinessTone = 'text-slate-500';
      if (totalFailed > 0 || activeBugs > 0) {
        readinessLabel = 'At Risk';
        readinessTone = 'text-red-700';
      } else if (totalEntries > 0 && totalExecuted === totalEntries && totalPassed === totalEntries) {
        readinessLabel = 'Ready';
        readinessTone = 'text-emerald-700';
      } else if (totalExecuted > 0) {
        readinessLabel = 'In Progress';
        readinessTone = 'text-blue-700';
      }

      return {
        name,
        releaseTarget: group.releaseTarget,
        plans: group.plans,
        cycles: group.cycles,
        uniqueCaseCount: caseSet.size,
        totalExecuted,
        totalPassed,
        totalFailed,
        totalEntries,
        passRate,
        activeBugs,
        readinessLabel,
        readinessTone,
      };
    });
  }, [project.testPlans, project.testRuns, project.bugs, project.releaseVersion]);

  const activeSprint = useMemo(() => {
    if (selectedSprintName) {
      const matched = sprintGroups.find((g) => g.name === selectedSprintName);
      if (matched) return matched;
    }
    return sprintGroups[0] ?? null;
  }, [sprintGroups, selectedSprintName]);

  const summary = useMemo(() => {
    const totalPlans = project.testPlans.length;
    const totalCycles = project.testRuns.length;
    let totalExec = 0;
    let totalPass = 0;
    for (const r of project.testRuns) {
      for (const e of r.entries) {
        if (e.status !== 'Not Run') totalExec += 1;
        if (e.status === 'Pass') totalPass += 1;
      }
    }
    const overallPassRate = totalExec > 0 ? Math.round((totalPass / totalExec) * 100) : 0;
    const activeBugs = (project.bugs ?? []).filter((b) => isBugActive(b.status)).length;
    return { totalPlans, totalCycles, overallPassRate, activeBugs };
  }, [project.testPlans, project.testRuns, project.bugs]);

  return (
    <div className="flex-1 overflow-y-auto bg-slate-50/50">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 space-y-6">
        {/* Header */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="flex items-center gap-2 font-mono text-xs text-slate-500">
              <span>{project.key}</span>
              <span aria-hidden="true">·</span>
              <span>{project.releaseVersion}</span>
              <span aria-hidden="true">·</span>
              <span>Agentic QA Workspace</span>
            </div>
            <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-900">
              Sprint &amp; Milestone Planning
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Plan release sprints and milestones with AI, align Test Plans and Test Cycles, and
              track sprint-level exit readiness.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenPlans}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <ClipboardList className="h-3.5 w-3.5" />
              <span>Test Plans</span>
            </button>
            <button
              type="button"
              disabled={totalProjectCases === 0}
              onClick={() => {
                setAiModalSeedSprint(undefined);
                setAiModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Wand2 className="h-3.5 w-3.5" />
              <span>AI Plan Sprint &amp; Cycles</span>
            </button>
          </div>
        </div>

        {/* Flat Hairline KPI Strip */}
        <section
          aria-label="Sprint planning metrics"
          className="grid grid-cols-2 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white sm:grid-cols-5 sm:divide-x sm:divide-y-0"
        >
          <div className="px-4 py-3.5">
            <div className="text-xs font-medium text-slate-500">Sprints &amp; Milestones</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900">
              {sprintGroups.length}
            </div>
          </div>
          <div className="px-4 py-3.5">
            <div className="text-xs font-medium text-slate-500">Test Plans</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900">
              {summary.totalPlans}
            </div>
          </div>
          <div className="px-4 py-3.5">
            <div className="text-xs font-medium text-slate-500">Scheduled Cycles</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900">
              {summary.totalCycles}
            </div>
          </div>
          <div className="px-4 py-3.5">
            <div className="text-xs font-medium text-slate-500">Overall Pass Rate</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-emerald-700">
              {summary.overallPassRate}%
            </div>
          </div>
          <div className="px-4 py-3.5 col-span-2 sm:col-span-1">
            <div className="text-xs font-medium text-slate-500">Active Bugs</div>
            <div
              className={`mt-1 font-mono text-xl font-bold tabular-nums ${
                summary.activeBugs > 0 ? 'text-red-700' : 'text-slate-900'
              }`}
            >
              {summary.activeBugs}
            </div>
          </div>
        </section>

        {/* Empty State or Sprint Split Workspace */}
        {sprintGroups.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white px-6 py-16 text-center">
            <CalendarRange className="mx-auto h-7 w-7 text-slate-400" />
            <h2 className="mt-3 font-display text-base font-bold text-slate-900">
              No Sprints or Milestones Planned Yet
            </h2>
            <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-600">
              Let AI build your Sprint Test Plan and prioritized Test Cycles directly from your
              designed Test Cases and Requirements.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              {totalProjectCases > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setAiModalSeedSprint(undefined);
                    setAiModalOpen(true);
                  }}
                  className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 whitespace-nowrap"
                >
                  <Wand2 className="h-4 w-4" />
                  <span>AI Plan First Sprint</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onOpenGenerator}
                  className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 whitespace-nowrap"
                >
                  <Plus className="h-4 w-4" />
                  <span>Generate Test Cases First</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Sprint List Column */}
            <div className="lg:col-span-4 space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-xs font-semibold text-slate-500">
                  Active Sprints &amp; Milestones
                </h2>
                <span className="font-mono text-xs tabular-nums text-slate-400">
                  {sprintGroups.length}
                </span>
              </div>

              <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white overflow-hidden">
                {sprintGroups.map((sprint) => {
                  const isSelected = activeSprint?.name === sprint.name;
                  const pctExec =
                    sprint.totalEntries > 0
                      ? Math.round((sprint.totalExecuted / sprint.totalEntries) * 100)
                      : 0;
                  return (
                    <button
                      key={sprint.name}
                      type="button"
                      onClick={() => setSelectedSprintName(sprint.name)}
                      className={`flex w-full flex-col items-start px-4 py-3.5 text-left transition-colors ${
                        isSelected ? 'bg-blue-50/50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-2 text-xs">
                        <span className="font-mono text-slate-500">{sprint.releaseTarget}</span>
                        <span className={`font-semibold ${sprint.readinessTone}`}>
                          {sprint.readinessLabel}
                        </span>
                      </div>
                      <div className="mt-1 text-sm font-semibold text-slate-900 leading-snug">
                        {sprint.name}
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-500 tabular-nums">
                        <span>
                          {sprint.plans.length} {sprint.plans.length === 1 ? 'plan' : 'plans'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {sprint.cycles.length}{' '}
                          {sprint.cycles.length === 1 ? 'cycle' : 'cycles'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{sprint.uniqueCaseCount} cases</span>
                      </div>
                      <div className="mt-2.5 w-full">
                        <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                          {sprint.totalEntries > 0 && (
                            <>
                              <div
                                className="bg-emerald-600"
                                style={{
                                  width: `${(sprint.totalPassed / sprint.totalEntries) * 100}%`,
                                }}
                              />
                              <div
                                className="bg-red-600"
                                style={{
                                  width: `${(sprint.totalFailed / sprint.totalEntries) * 100}%`,
                                }}
                              />
                            </>
                          )}
                        </div>
                        <div className="mt-1 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500">
                          <span>{pctExec}% executed</span>
                          <span>{sprint.passRate}% pass</span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Selected Sprint Detail Panel */}
            {activeSprint && (
              <div className="lg:col-span-8 space-y-5">
                <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="font-mono font-semibold text-slate-800">
                          {activeSprint.releaseTarget}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className={`font-semibold ${activeSprint.readinessTone}`}>
                          {activeSprint.readinessLabel}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {activeSprint.uniqueCaseCount} unique test cases
                        </span>
                      </div>
                      <h2 className="mt-1 font-display text-xl font-bold text-slate-900">
                        {activeSprint.name}
                      </h2>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={totalProjectCases === 0}
                        onClick={() => {
                          setAiModalSeedSprint(activeSprint.name);
                          setAiModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                      >
                        <Wand2 className="h-3.5 w-3.5 text-blue-700" />
                        <span>Add AI Plan &amp; Cycles</span>
                      </button>
                      <button
                        type="button"
                        onClick={onOpenReports}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <BarChart3 className="h-3.5 w-3.5" />
                        <span>QA Reports</span>
                      </button>
                    </div>
                  </div>

                  {/* Sprint Progress Summary */}
                  <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs tabular-nums">
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-slate-500">Executed</span>
                      <span className="font-mono font-semibold text-slate-900">
                        {activeSprint.totalExecuted}/{activeSprint.totalEntries}
                      </span>
                    </div>
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-emerald-700">Passed</span>
                      <span className="font-mono font-semibold text-emerald-700">
                        {activeSprint.totalPassed}
                      </span>
                    </div>
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-red-700">Failed</span>
                      <span className="font-mono font-semibold text-red-700">
                        {activeSprint.totalFailed}
                      </span>
                    </div>
                    <div className="flex items-baseline gap-1.5">
                      <Bug className="h-3.5 w-3.5 text-slate-400 self-center" />
                      <span className="text-slate-500">Active Bugs</span>
                      <span
                        className={`font-mono font-semibold ${
                          activeSprint.activeBugs > 0 ? 'text-red-700' : 'text-slate-900'
                        }`}
                      >
                        {activeSprint.activeBugs}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Test Plans in Sprint */}
                <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
                    <div className="flex items-center gap-2">
                      <ClipboardList className="h-4 w-4 text-blue-700" />
                      <h3 className="font-display text-sm font-bold text-slate-900">
                        Sprint Test Plans ({activeSprint.plans.length})
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={onOpenPlans}
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
                    >
                      <span>Open Test Plans</span>
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </div>

                  {activeSprint.plans.length === 0 ? (
                    <div className="px-5 py-6 text-xs text-slate-500">
                      No formal Test Plans attached to this milestone yet.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {activeSprint.plans.map((plan) => (
                        <div
                          key={plan.id}
                          className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 hover:bg-slate-50/70"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 text-xs">
                              <span className="font-mono font-semibold text-slate-600">
                                {plan.id}
                              </span>
                              <span aria-hidden="true" className="text-slate-300">
                                ·
                              </span>
                              <span className="font-semibold text-slate-900">{plan.name}</span>
                              {plan.createdBy === 'AI' && (
                                <>
                                  <span aria-hidden="true" className="text-slate-300">
                                    ·
                                  </span>
                                  <span className="font-medium text-blue-700">AI Planned</span>
                                </>
                              )}
                            </div>
                            {plan.objective && (
                              <p className="mt-1 line-clamp-1 text-xs text-slate-500">
                                {plan.objective}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-4 text-xs tabular-nums shrink-0">
                            <span className="text-slate-500">
                              {plan.testCaseRefs.length} cases
                            </span>
                            <span
                              className={`font-medium ${
                                plan.status === 'Completed'
                                  ? 'text-emerald-700'
                                  : plan.status === 'Active'
                                    ? 'text-blue-700'
                                    : 'text-slate-500'
                              }`}
                            >
                              {plan.status}
                            </span>
                            <button
                              type="button"
                              onClick={() => onOpenPlan(plan.id)}
                              className="font-medium text-blue-700 hover:underline whitespace-nowrap"
                            >
                              View Plan
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* Test Cycles in Sprint */}
                <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
                    <div className="flex items-center gap-2">
                      <Repeat className="h-4 w-4 text-blue-700" />
                      <h3 className="font-display text-sm font-bold text-slate-900">
                        Scheduled Test Cycles ({activeSprint.cycles.length})
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenCyclesForSprint(activeSprint.name)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
                    >
                      <span>Manage Test Cycles</span>
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </div>

                  {activeSprint.cycles.length === 0 ? (
                    <div className="px-5 py-6 text-xs text-slate-500">
                      No Test Cycles created for this sprint yet.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {activeSprint.cycles.map((cycle) => {
                        const passed = cycle.entries.filter((e) => e.status === 'Pass').length;
                        const failed = cycle.entries.filter((e) => e.status === 'Fail').length;
                        const executed = cycle.entries.filter((e) => e.status !== 'Not Run').length;
                        return (
                          <div
                            key={cycle.id}
                            className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 hover:bg-slate-50/70"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-x-2 text-xs">
                                <span className="font-mono font-semibold text-slate-600">
                                  {cycle.id}
                                </span>
                                <span aria-hidden="true" className="text-slate-300">
                                  ·
                                </span>
                                <span className="font-semibold text-slate-900">
                                  {cycle.cycleName || cycle.name}
                                </span>
                                <span aria-hidden="true" className="text-slate-300">
                                  ·
                                </span>
                                <span className="font-medium text-blue-700">
                                  {formatExecutionMode(cycle.executionMode)}
                                </span>
                              </div>
                              <div className="mt-1 text-xs text-slate-500 tabular-nums">
                                {cycle.environment} ({cycle.buildVersion}) · {executed}/
                                {cycle.entries.length} executed · {cycle.status}
                              </div>
                            </div>
                            <div className="flex items-center gap-4 text-xs tabular-nums shrink-0">
                              <span className="text-emerald-700 font-medium">{passed} Pass</span>
                              <span className="text-red-700 font-medium">{failed} Fail</span>
                              <button
                                type="button"
                                onClick={() => onOpenRun(cycle.id)}
                                className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline whitespace-nowrap"
                              >
                                <PlayCircle className="h-3.5 w-3.5" />
                                <span>Open Run</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>
            )}
          </div>
        )}
      </div>

      {aiModalOpen && (
        <AiSprintPlannerModal
          project={project}
          initialSprintName={aiModalSeedSprint}
          onClose={() => setAiModalOpen(false)}
          onApprove={(plan, cycles) => {
            onSavePlanWithCycles(plan, cycles);
            if (plan.sprintOrMilestone) {
              setSelectedSprintName(plan.sprintOrMilestone);
            }
          }}
        />
      )}
    </div>
  );
}

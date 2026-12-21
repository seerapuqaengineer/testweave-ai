import { useMemo, useState } from 'react';
import {
  Bug,
  CheckCircle2,
  PlayCircle,
  Plus,
  Repeat,
  RotateCcw,
  Search,
  Trash2,
  Wand2,
} from 'lucide-react';
import {
  formatExecutionMode,
  isBugActive,
  type DeviceProfile,
  type ExecutionMode,
  type QAProject,
  type RunEnvironment,
  type TestCycle,
  type TestPlan,
  type TestRun,
} from '../types/qa';
import { buildDefaultSavedGroups, filterTestCasesByGroup } from '../utils/migrateProject';
import { AiSprintPlannerModal } from './AiSprintPlannerModal';

interface TestCyclesViewProps {
  project: QAProject;
  initialSprintFilter?: string | null;
  onClearInitialSprintFilter?: () => void;
  onOpenRun: (runId: string) => void;
  onCreateNewCycle: () => void;
  onUpdateRun: (run: TestRun) => void;
  onDeleteRun: (runId: string) => void;
  onSavePlanWithCycles: (plan: TestPlan, cycles: TestRun[]) => void;
  onSaveMatrixCycle?: (cycle: TestCycle) => void;
  onDeleteMatrixCycle?: (cycleId: string) => void;
  onLaunchMatrixRuns?: (cycle: TestCycle, runs: TestRun[]) => void;
  onOpenGenerator: () => void;
}

const DEFAULT_DEVICE_PROFILES: DeviceProfile[] = [
  { name: 'Desktop Chrome', browser: 'Chromium', viewport: '1440x900' },
  { name: 'Desktop Firefox', browser: 'Firefox', viewport: '1440x900' },
  { name: 'Desktop Safari', browser: 'WebKit', viewport: '1440x900' },
  { name: 'Mobile Chrome', browser: 'Chromium', viewport: '390x844', isMobile: true, hasTouch: true },
];

const ENVIRONMENTS: Array<'all' | RunEnvironment> = ['all', 'QA', 'Staging', 'UAT', 'Production'];

export function TestCyclesView({
  project,
  initialSprintFilter,
  onClearInitialSprintFilter,
  onOpenRun,
  onCreateNewCycle,
  onUpdateRun,
  onDeleteRun,
  onSavePlanWithCycles,
  onSaveMatrixCycle,
  onDeleteMatrixCycle,
  onLaunchMatrixRuns,
  onOpenGenerator,
}: TestCyclesViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [sprintFilter, setSprintFilter] = useState<string>(initialSprintFilter || 'all');
  const [planFilter, setPlanFilter] = useState<string>('all');
  const [envFilter, setEnvFilter] = useState<'all' | RunEnvironment>('all');
  const [modeFilter, setModeFilter] = useState<'all' | ExecutionMode>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'In Progress' | 'Completed'>('all');
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [matrixModalOpen, setMatrixModalOpen] = useState(false);
  const [matrixName, setMatrixName] = useState(`${project.releaseVersion} Regression Matrix`);
  const [matrixKind, setMatrixKind] = useState<TestCycle['kind']>('regression');
  const [matrixGroupId, setMatrixGroupId] = useState<string>('all');
  const [matrixEnvs, setMatrixEnvs] = useState<RunEnvironment[]>(['QA']);
  const [matrixDevices, setMatrixDevices] = useState<string[]>(['Desktop Chrome']);

  const savedGroups = useMemo(
    () =>
      project.savedGroups && project.savedGroups.length > 0
        ? project.savedGroups
        : buildDefaultSavedGroups(),
    [project.savedGroups],
  );
  const matrixCycles = project.testCycles ?? [];

  const handleCreateMatrixCycle = () => {
    if (!onSaveMatrixCycle || !matrixName.trim() || matrixEnvs.length === 0 || matrixDevices.length === 0) {
      return;
    }
    const now = new Date().toISOString();
    const selectedGroup = savedGroups.find((g) => g.id === matrixGroupId);
    const testCaseRefs = selectedGroup
      ? filterTestCasesByGroup(project, selectedGroup).map((m) => ({
          suiteId: m.suiteId,
          testCaseId: m.testCaseId,
        }))
      : project.suites.flatMap((s) =>
          s.testCases.map((tc) => ({ suiteId: s.id, testCaseId: tc.id })),
        );
    const devices = DEFAULT_DEVICE_PROFILES.filter((d) => matrixDevices.includes(d.name));
    const cycle: TestCycle = {
      id: `cyc-${Date.now()}`,
      name: matrixName.trim(),
      kind: matrixKind,
      ...(selectedGroup ? { groupId: selectedGroup.id } : {}),
      testCaseRefs,
      matrix: {
        environments: matrixEnvs,
        devices,
        headless: true,
        retries: 1,
        workers: 2,
      },
      status: 'Planned',
      createdAt: now,
      updatedAt: now,
    };
    onSaveMatrixCycle(cycle);
    setMatrixModalOpen(false);
  };

  const handleLaunchCycleMatrix = (cycle: TestCycle) => {
    if (!onLaunchMatrixRuns) return;
    const now = new Date().toISOString();
    const runs: TestRun[] = [];
    for (const env of cycle.matrix.environments) {
      for (const device of cycle.matrix.devices) {
        runs.push({
          id: `RUN-${Date.now()}-${runs.length + 1}`,
          name: `${cycle.name} — ${env} / ${device.name}`,
          cycleId: cycle.id,
          cycleName: cycle.name,
          sprintOrMilestone: cycle.sprintOrMilestone,
          planId: cycle.planId,
          executionMode: 'Manual',
          executionEngine: 'manual',
          environment: env,
          browser: device.browser,
          deviceProfile: device,
          buildVersion: project.releaseVersion,
          assignee: 'Unassigned',
          status: 'In Progress',
          createdAt: now,
          updatedAt: now,
          entries: cycle.testCaseRefs.map((ref) => ({
            suiteId: ref.suiteId,
            testCaseId: ref.testCaseId,
            status: 'Not Run',
            actualResult: '',
            defectId: '',
            notes: '',
            completedSteps: [],
          })),
        });
      }
    }
    if (runs.length > 0) {
      onLaunchMatrixRuns(cycle, runs);
    }
  };

  const totalProjectCases = useMemo(
    () => project.suites.reduce((sum, s) => sum + s.testCases.length, 0),
    [project.suites],
  );

  const planLookup = useMemo(() => {
    const map = new Map<string, TestPlan>();
    project.testPlans.forEach((p) => map.set(p.id, p));
    return map;
  }, [project.testPlans]);

  const sprintOptions = useMemo(() => {
    const set = new Set<string>();
    project.testRuns.forEach((run) => {
      const linkedPlan = run.planId ? planLookup.get(run.planId) : undefined;
      const label =
        run.sprintOrMilestone?.trim() ||
        linkedPlan?.sprintOrMilestone?.trim() ||
        `${linkedPlan?.releaseTarget || project.releaseVersion} Milestone`;
      if (label) set.add(label);
    });
    return Array.from(set);
  }, [project.testRuns, planLookup, project.releaseVersion]);

  const activeBugsByRun = useMemo(() => {
    const map = new Map<string, number>();
    for (const bug of project.bugs ?? []) {
      if (!isBugActive(bug.status) || !bug.runId) continue;
      map.set(bug.runId, (map.get(bug.runId) ?? 0) + 1);
    }
    return map;
  }, [project.bugs]);

  const filteredCycles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return project.testRuns.filter((run) => {
      const linkedPlan = run.planId ? planLookup.get(run.planId) : undefined;
      const resolvedSprint =
        run.sprintOrMilestone?.trim() ||
        linkedPlan?.sprintOrMilestone?.trim() ||
        `${linkedPlan?.releaseTarget || project.releaseVersion} Milestone`;

      if (sprintFilter !== 'all' && resolvedSprint !== sprintFilter) return false;
      if (planFilter !== 'all' && run.planId !== planFilter) return false;
      if (envFilter !== 'all' && run.environment !== envFilter) return false;
      if (modeFilter !== 'all' && (run.executionMode || 'Manual') !== modeFilter) return false;
      if (statusFilter !== 'all' && run.status !== statusFilter) return false;

      if (q) {
        const hay = [
          run.id,
          run.name,
          run.cycleName || '',
          resolvedSprint,
          linkedPlan?.name || '',
          run.environment,
          run.buildVersion,
          run.assignee,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    project.testRuns,
    project.releaseVersion,
    planLookup,
    sprintFilter,
    planFilter,
    envFilter,
    modeFilter,
    statusFilter,
    searchQuery,
  ]);

  const kpis = useMemo(() => {
    const total = project.testRuns.length;
    const inProgress = project.testRuns.filter((r) => r.status === 'In Progress').length;
    const completed = project.testRuns.filter((r) => r.status === 'Completed').length;
    let totalExec = 0;
    let totalPass = 0;
    let cyclesWithFailures = 0;
    for (const run of project.testRuns) {
      let hasFail = false;
      for (const e of run.entries) {
        if (e.status !== 'Not Run') totalExec += 1;
        if (e.status === 'Pass') totalPass += 1;
        if (e.status === 'Fail') hasFail = true;
      }
      if (hasFail) cyclesWithFailures += 1;
    }
    const passRate = totalExec > 0 ? Math.round((totalPass / totalExec) * 100) : 0;
    return { total, inProgress, completed, passRate, cyclesWithFailures };
  }, [project.testRuns]);

  const toggleCycleStatus = (run: TestRun) => {
    onUpdateRun({
      ...run,
      status: run.status === 'Completed' ? 'In Progress' : 'Completed',
      updatedAt: new Date().toISOString(),
    });
  };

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
              Test Cycles
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Organize and monitor AI Testing, Hybrid, and Manual QA cycles across sprints,
              environments, and release builds.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onSaveMatrixCycle && (
              <button
                type="button"
                disabled={totalProjectCases === 0}
                onClick={() => setMatrixModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-medium text-blue-800 hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Repeat className="h-3.5 w-3.5" />
                <span>New Matrix Campaign</span>
              </button>
            )}
            <button
              type="button"
              disabled={totalProjectCases === 0}
              onClick={() => setAiModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Wand2 className="h-3.5 w-3.5 text-blue-700" />
              <span>AI Generate Cycles</span>
            </button>
            <button
              type="button"
              disabled={totalProjectCases === 0}
              onClick={onCreateNewCycle}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Test Cycle</span>
            </button>
          </div>
        </div>

        {/* Flat Hairline KPI Strip */}
        <section
          aria-label="Test cycles summary"
          className="grid grid-cols-2 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white sm:grid-cols-5 sm:divide-x sm:divide-y-0"
        >
          <div className="px-4 py-3.5">
            <div className="text-xs font-medium text-slate-500">Total Cycles</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900">
              {kpis.total}
            </div>
          </div>
          <div className="px-4 py-3.5">
            <div className="text-xs font-medium text-slate-500">In Progress</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-blue-700">
              {kpis.inProgress}
            </div>
          </div>
          <div className="px-4 py-3.5">
            <div className="text-xs font-medium text-slate-500">Completed</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-emerald-700">
              {kpis.completed}
            </div>
          </div>
          <div className="px-4 py-3.5">
            <div className="text-xs font-medium text-slate-500">Execution Pass Rate</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900">
              {kpis.passRate}%
            </div>
          </div>
          <div className="px-4 py-3.5 col-span-2 sm:col-span-1">
            <div className="text-xs font-medium text-slate-500">Cycles with Failures</div>
            <div
              className={`mt-1 font-mono text-xl font-bold tabular-nums ${
                kpis.cyclesWithFailures > 0 ? 'text-red-700' : 'text-slate-900'
              }`}
            >
              {kpis.cyclesWithFailures}
            </div>
          </div>
        </section>

        {/* Matrix Campaigns (Parent TestCycle entities distinct from individual TestRuns) */}
        {matrixCycles.length > 0 && (
          <section
            aria-label="Matrix campaigns"
            className="rounded-xl border border-slate-200 bg-white overflow-hidden"
          >
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/70 px-4 py-2.5">
              <div className="text-xs font-semibold text-slate-800">
                Matrix Campaigns ({matrixCycles.length})
              </div>
              <div className="text-[11px] text-slate-500">
                Launch concrete Test Runs across Environment × Browser / Device
              </div>
            </div>
            <div className="divide-y divide-slate-100">
              {matrixCycles.map((cycle) => {
                const runCount =
                  cycle.matrix.environments.length * Math.max(1, cycle.matrix.devices.length);
                return (
                  <div
                    key={cycle.id}
                    className="flex flex-col gap-2.5 px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-900">{cycle.name}</span>
                        <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-blue-700">
                          {cycle.kind}
                        </span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                          {cycle.status}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        {cycle.testCaseRefs.length} cases · {cycle.matrix.environments.join(', ')} ×{' '}
                        {cycle.matrix.devices.map((d) => d.name).join(', ')} ({runCount} runs)
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {onLaunchMatrixRuns && (
                        <button
                          type="button"
                          onClick={() => handleLaunchCycleMatrix(cycle)}
                          className="inline-flex items-center gap-1 rounded-md bg-blue-700 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-blue-800 whitespace-nowrap"
                        >
                          <PlayCircle className="h-3.5 w-3.5" />
                          <span>Launch {runCount} Matrix Runs</span>
                        </button>
                      )}
                      {onDeleteMatrixCycle && (
                        <button
                          type="button"
                          onClick={() => onDeleteMatrixCycle(cycle.id)}
                          aria-label={`Delete campaign ${cycle.name}`}
                          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 text-slate-500 hover:bg-red-50 hover:text-red-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Filter Bar */}
        <section
          aria-label="Filter test cycles"
          className="flex flex-wrap items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-4 py-3"
        >
          <div className="relative flex-1 min-w-[200px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search cycle name, ID, build, assignee..."
              className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter by sprint or milestone"
            value={sprintFilter}
            onChange={(e) => {
              setSprintFilter(e.target.value);
              if (e.target.value === 'all') onClearInitialSprintFilter?.();
            }}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
          >
            <option value="all">All Sprints &amp; Milestones</option>
            {sprintOptions.map((sp) => (
              <option key={sp} value={sp}>
                {sp}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by test plan"
            value={planFilter}
            onChange={(e) => setPlanFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
          >
            <option value="all">All Test Plans</option>
            {project.testPlans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.id} · {p.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by environment"
            value={envFilter}
            onChange={(e) => setEnvFilter(e.target.value as 'all' | RunEnvironment)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
          >
            {ENVIRONMENTS.map((env) => (
              <option key={env} value={env}>
                {env === 'all' ? 'All Environments' : env}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by execution mode"
            value={modeFilter}
            onChange={(e) => setModeFilter(e.target.value as 'all' | ExecutionMode)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
          >
            <option value="all">All Execution Modes</option>
            <option value="AI Playwright">AI Testing</option>
            <option value="Hybrid">AI + Manual</option>
            <option value="Manual">Manual QA</option>
          </select>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as 'all' | 'In Progress' | 'Completed')
            }
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
          >
            <option value="all">All Statuses</option>
            <option value="In Progress">In Progress</option>
            <option value="Completed">Completed</option>
          </select>
        </section>

        {/* Cycles List */}
        {project.testRuns.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white px-6 py-16 text-center">
            <Repeat className="mx-auto h-7 w-7 text-slate-400" />
            <h2 className="mt-3 font-display text-base font-bold text-slate-900">
              No Test Cycles Scheduled Yet
            </h2>
            <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-600">
              Create a cycle manually or let AI group your Test Cases into prioritized Smoke,
              Regression, and Release Sign-Off cycles.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              {totalProjectCases > 0 ? (
                <>
                  <button
                    type="button"
                    onClick={() => setAiModalOpen(true)}
                    className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 whitespace-nowrap"
                  >
                    <Wand2 className="h-4 w-4" />
                    <span>AI Generate Cycles</span>
                  </button>
                  <button
                    type="button"
                    onClick={onCreateNewCycle}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Plus className="h-4 w-4" />
                    <span>Create Manual Cycle</span>
                  </button>
                </>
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
        ) : filteredCycles.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center">
            <p className="text-sm font-medium text-slate-700">
              No test cycles match the current filters.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSprintFilter('all');
                setPlanFilter('all');
                setEnvFilter('all');
                setModeFilter('all');
                setStatusFilter('all');
                onClearInitialSprintFilter?.();
              }}
              className="mt-2 text-xs font-medium text-blue-700 hover:underline"
            >
              Reset all filters
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <tr>
                  <th className="py-3 pl-5 pr-3 font-medium">Cycle</th>
                  <th className="py-3 px-3 font-medium">Sprint &amp; Plan</th>
                  <th className="py-3 px-3 font-medium">Mode &amp; Env</th>
                  <th className="py-3 px-3 font-medium min-w-[200px]">Execution Progress</th>
                  <th className="py-3 px-3 font-medium">Status</th>
                  <th className="py-3 pl-3 pr-5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCycles.map((run) => {
                  const total = run.entries.length;
                  const pass = run.entries.filter((e) => e.status === 'Pass').length;
                  const fail = run.entries.filter((e) => e.status === 'Fail').length;
                  const blocked = run.entries.filter(
                    (e) => e.status === 'Blocked' || e.status === 'Retest',
                  ).length;
                  const executed = run.entries.filter((e) => e.status !== 'Not Run').length;
                  const linkedPlan = run.planId ? planLookup.get(run.planId) : undefined;
                  const sprintLabel =
                    run.sprintOrMilestone?.trim() ||
                    linkedPlan?.sprintOrMilestone?.trim() ||
                    `${linkedPlan?.releaseTarget || project.releaseVersion} Milestone`;
                  const openBugCount = activeBugsByRun.get(run.id) ?? 0;

                  return (
                    <tr key={run.id} className="hover:bg-slate-50/70 align-top">
                      <td className="py-3.5 pl-5 pr-3">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-mono font-semibold text-slate-600">{run.id}</span>
                          {openBugCount > 0 && (
                            <>
                              <span aria-hidden="true" className="text-slate-300">
                                ·
                              </span>
                              <span className="inline-flex items-center gap-1 font-mono text-red-700 font-semibold tabular-nums">
                                <Bug className="h-3 w-3" />
                                {openBugCount}
                              </span>
                            </>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => onOpenRun(run.id)}
                          className="mt-0.5 text-left font-semibold text-slate-900 hover:text-blue-700"
                        >
                          {run.cycleName || run.name}
                        </button>
                        <div className="mt-0.5 text-xs text-slate-500">
                          Owner: {run.assignee}
                        </div>
                      </td>

                      <td className="py-3.5 px-3 text-xs">
                        <div className="font-medium text-slate-800">{sprintLabel}</div>
                        <div className="mt-0.5 text-slate-500">
                          {linkedPlan ? `${linkedPlan.id} · ${linkedPlan.name}` : 'Ad-hoc cycle'}
                        </div>
                      </td>

                      <td className="py-3.5 px-3 text-xs whitespace-nowrap">
                        <div className="font-medium text-blue-700">
                          {formatExecutionMode(run.executionMode)}
                        </div>
                        <div className="mt-0.5 font-mono text-slate-500">
                          {run.environment} · {run.buildVersion}
                        </div>
                      </td>

                      <td className="py-3.5 px-3">
                        <div className="flex items-center justify-between text-xs font-mono tabular-nums text-slate-600">
                          <span>
                            {executed}/{total} run
                          </span>
                          <span>
                            {executed > 0 ? `${Math.round((pass / executed) * 100)}% pass` : '0%'}
                          </span>
                        </div>
                        <div className="mt-1.5 flex h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                          {total > 0 && (
                            <>
                              <div
                                className="bg-emerald-600"
                                style={{ width: `${(pass / total) * 100}%` }}
                              />
                              <div
                                className="bg-red-600"
                                style={{ width: `${(fail / total) * 100}%` }}
                              />
                              <div
                                className="bg-amber-500"
                                style={{ width: `${(blocked / total) * 100}%` }}
                              />
                            </>
                          )}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 text-[11px] font-mono tabular-nums">
                          <span className="text-emerald-700">{pass} Pass</span>
                          <span className="text-red-700">{fail} Fail</span>
                          <span className="text-amber-700">{blocked} Blocked</span>
                        </div>
                      </td>

                      <td className="py-3.5 px-3 text-xs whitespace-nowrap">
                        <span
                          className={`font-semibold ${
                            run.status === 'Completed' ? 'text-emerald-700' : 'text-blue-700'
                          }`}
                        >
                          {run.status}
                        </span>
                      </td>

                      <td className="py-3.5 pl-3 pr-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenRun(run.id)}
                            className="inline-flex items-center gap-1 rounded-md bg-blue-700 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap"
                          >
                            <PlayCircle className="h-3.5 w-3.5" />
                            <span>Open Run</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleCycleStatus(run)}
                            title={
                              run.status === 'Completed' ? 'Reopen cycle' : 'Mark cycle completed'
                            }
                            aria-label={
                              run.status === 'Completed' ? 'Reopen cycle' : 'Mark cycle completed'
                            }
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                          >
                            {run.status === 'Completed' ? (
                              <RotateCcw className="h-3.5 w-3.5" />
                            ) : (
                              <CheckCircle2 className="h-3.5 w-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteRun(run.id)}
                            title="Delete test cycle"
                            aria-label={`Delete test cycle ${run.id}`}
                            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-300 bg-white text-slate-500 hover:bg-red-50 hover:text-red-700"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {matrixModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="border-b border-slate-200 px-5 py-3.5">
              <h2 className="text-sm font-semibold text-slate-900">New Matrix Campaign</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Creates a parent TestCycle spanning environments × browsers/devices.
              </p>
            </div>
            <div className="space-y-3.5 px-5 py-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700">Campaign Name</label>
                <input
                  type="text"
                  value={matrixName}
                  onChange={(e) => setMatrixName(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-slate-900"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700">Cycle Kind</label>
                  <select
                    value={matrixKind}
                    onChange={(e) => setMatrixKind(e.target.value as TestCycle['kind'])}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                  >
                    <option value="smoke">Smoke</option>
                    <option value="sanity">Sanity</option>
                    <option value="regression">Regression</option>
                    <option value="release">Release</option>
                    <option value="exploratory">Exploratory</option>
                    <option value="custom">Custom</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700">Test Group Scope</label>
                  <select
                    value={matrixGroupId}
                    onChange={(e) => setMatrixGroupId(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-slate-900"
                  >
                    <option value="all">All Cases ({totalProjectCases})</option>
                    {savedGroups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <span className="block font-medium text-slate-700">Environments</span>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {(['QA', 'Staging', 'UAT', 'Production'] as RunEnvironment[]).map((env) => {
                    const checked = matrixEnvs.includes(env);
                    return (
                      <label key={env} className="inline-flex items-center gap-1.5 text-slate-700">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setMatrixEnvs((prev) =>
                              checked ? prev.filter((x) => x !== env) : [...prev, env],
                            )
                          }
                          className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                        />
                        <span>{env}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
              <div>
                <span className="block font-medium text-slate-700">Browsers &amp; Devices</span>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  {DEFAULT_DEVICE_PROFILES.map((d) => {
                    const checked = matrixDevices.includes(d.name);
                    return (
                      <label key={d.name} className="inline-flex items-center gap-1.5 text-slate-700">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setMatrixDevices((prev) =>
                              checked ? prev.filter((x) => x !== d.name) : [...prev, d.name],
                            )
                          }
                          className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                        />
                        <span>
                          {d.name} ({d.viewport})
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3">
              <button
                type="button"
                onClick={() => setMatrixModalOpen(false)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  !matrixName.trim() || matrixEnvs.length === 0 || matrixDevices.length === 0
                }
                onClick={handleCreateMatrixCycle}
                className="rounded-md bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50"
              >
                Save Campaign ({matrixEnvs.length * matrixDevices.length} Runs)
              </button>
            </div>
          </div>
        </div>
      )}

      {aiModalOpen && (
        <AiSprintPlannerModal
          project={project}
          onClose={() => setAiModalOpen(false)}
          onApprove={(plan, cycles) => {
            onSavePlanWithCycles(plan, cycles);
          }}
        />
      )}
    </div>
  );
}

import { useMemo, useState, type FormEvent } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Minus,
  Pencil,
  PlayCircle,
  Plus,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import {
  ALL_CATEGORIES,
  CATEGORY_META,
  formatExecutionMode,
  type QAProject,
  type TestCaseRef,
  type TestCategory,
  type TestPlan,
  type TestPlanStatus,
  type TestRun,
} from '../types/qa';
import {
  exportTestPlanToMarkdown,
  slugifyFilename,
  triggerFileDownload,
} from '../utils/exportSuite';
import { AiSprintPlannerModal } from './AiSprintPlannerModal';

interface TestPlansViewProps {
  project: QAProject;
  initialSelectedPlanId?: string | null;
  initialModalRefs?: TestCaseRef[] | null;
  initialModalName?: string;
  onClearInitialModal: () => void;
  onSavePlan: (plan: TestPlan) => void;
  onSavePlanWithCycles?: (plan: TestPlan, cycles: TestRun[]) => void;
  onDeletePlan: (planId: string) => void;
  onStartRunFromPlan: (plan: TestPlan) => void;
  onOpenRun: (runId: string) => void;
  onOpenGenerator: () => void;
}

function refKey(ref: TestCaseRef): string {
  return `${ref.suiteId}::${ref.testCaseId}`;
}

export function TestPlansView({
  project,
  initialSelectedPlanId,
  initialModalRefs,
  initialModalName,
  onClearInitialModal,
  onSavePlan,
  onSavePlanWithCycles,
  onDeletePlan,
  onStartRunFromPlan,
  onOpenRun,
  onOpenGenerator,
}: TestPlansViewProps) {
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(
    () => initialSelectedPlanId ?? project.testPlans[0]?.id ?? null,
  );
  const [modalOpen, setModalOpen] = useState(Boolean(initialModalRefs));
  const [editingPlan, setEditingPlan] = useState<TestPlan | null>(null);
  const [aiModalOpen, setAiModalOpen] = useState(false);

  // Modal form state
  const [name, setName] = useState(initialModalName || '');
  const [planSprint, setPlanSprint] = useState('');
  const [releaseTarget, setReleaseTarget] = useState(project.releaseVersion || 'v1.0.0');
  const [status, setStatus] = useState<TestPlanStatus>('Active');
  const [objective, setObjective] = useState('');
  const [scope, setScope] = useState('');
  const [entryCriteria, setEntryCriteria] = useState(
    'Staging build deployed and smoke checks passed\nTest accounts and seed data available',
  );
  const [exitCriteria, setExitCriteria] = useState(
    '100% of P0 test cases executed with zero open Critical defects\nAll linked requirements verified with documented actual results',
  );
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => {
    if (initialModalRefs && initialModalRefs.length > 0) {
      return new Set(initialModalRefs.map(refKey));
    }
    return new Set();
  });
  const [collapsedModalSuites, setCollapsedModalSuites] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    if (project.suites.length > 1) {
      const seededSuiteIds = new Set(initialModalRefs?.map((r) => r.suiteId) ?? []);
      project.suites.forEach((s, idx) => {
        if (seededSuiteIds.size > 0) {
          initial[s.id] = !seededSuiteIds.has(s.id);
        } else {
          initial[s.id] = idx > 0;
        }
      });
    }
    return initial;
  });
  const [formError, setFormError] = useState<string | null>(null);

  const totalProjectCases = useMemo(
    () => project.suites.reduce((sum, s) => sum + s.testCases.length, 0),
    [project.suites],
  );

  const selectedPlan = useMemo(
    () =>
      project.testPlans.find((p) => p.id === selectedPlanId) ?? project.testPlans[0] ?? null,
    [project.testPlans, selectedPlanId],
  );

  const nextPlanId = useMemo(() => {
    let maxNum = project.testPlans.length;
    for (const p of project.testPlans) {
      const m = p.id.match(/(\d+)$/);
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    }
    return `TP-${String(maxNum + 1).padStart(3, '0')}`;
  }, [project.testPlans]);

  const openCreateModal = () => {
    setEditingPlan(null);
    setName(`${project.releaseVersion} Release Test Plan`);
    setPlanSprint('');
    setReleaseTarget(project.releaseVersion || 'v1.0.0');
    setStatus('Active');
    setObjective('');
    setScope('');
    setEntryCriteria(
      'Target build deployed to QA/Staging environment\nRequired test accounts and seed data prepared',
    );
    setExitCriteria(
      'All P0 test cases executed with zero Critical or High open defects\nRequirements traceability sign-off completed',
    );
    const allKeys = new Set<string>();
    project.suites.forEach((s) =>
      s.testCases.forEach((tc) => allKeys.add(refKey({ suiteId: s.id, testCaseId: tc.id }))),
    );
    setSelectedKeys(allKeys);
    const nextCollapsed: Record<string, boolean> = {};
    if (project.suites.length > 1) {
      project.suites.forEach((s, idx) => {
        nextCollapsed[s.id] = idx > 0;
      });
    }
    setCollapsedModalSuites(nextCollapsed);
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (plan: TestPlan) => {
    setEditingPlan(plan);
    setName(plan.name);
    setPlanSprint(plan.sprintOrMilestone || '');
    setReleaseTarget(plan.releaseTarget);
    setStatus(plan.status);
    setObjective(plan.objective);
    setScope(plan.scope);
    setEntryCriteria(plan.entryCriteria.join('\n'));
    setExitCriteria(plan.exitCriteria.join('\n'));
    const planKeys = new Set(plan.testCaseRefs.map(refKey));
    setSelectedKeys(planKeys);
    const nextCollapsed: Record<string, boolean> = {};
    if (project.suites.length > 1) {
      const selectedSuiteIds = new Set(plan.testCaseRefs.map((r) => r.suiteId));
      const allSuitesSelected = project.suites.every((s) => selectedSuiteIds.has(s.id));
      project.suites.forEach((s, idx) => {
        nextCollapsed[s.id] = allSuitesSelected ? idx > 0 : !selectedSuiteIds.has(s.id);
      });
    }
    setCollapsedModalSuites(nextCollapsed);
    setFormError(null);
    setModalOpen(true);
  };

  const toggleModalSuiteExpanded = (suiteId: string) => {
    setCollapsedModalSuites((prev) => ({
      ...prev,
      [suiteId]: !prev[suiteId],
    }));
  };

  const setAllModalSuitesCollapsed = (collapse: boolean) => {
    const next: Record<string, boolean> = {};
    project.suites.forEach((s) => {
      next[s.id] = collapse;
    });
    setCollapsedModalSuites(next);
  };

  const closeModal = () => {
    setModalOpen(false);
    setEditingPlan(null);
    onClearInitialModal();
  };

  const toggleCaseKey = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSuiteCases = (suiteId: string) => {
    const suite = project.suites.find((s) => s.id === suiteId);
    if (!suite) return;
    const suiteKeys = suite.testCases.map((tc) => refKey({ suiteId, testCaseId: tc.id }));
    const allSelected = suiteKeys.every((k) => selectedKeys.has(k));
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      suiteKeys.forEach((k) => {
        if (allSelected) next.delete(k);
        else next.add(k);
      });
      return next;
    });
  };

  const selectByFilter = (mode: 'all' | 'p0' | 'clear') => {
    if (mode === 'clear') {
      setSelectedKeys(new Set());
      return;
    }
    const next = new Set<string>();
    project.suites.forEach((s) => {
      s.testCases.forEach((tc) => {
        if (mode === 'all' || (mode === 'p0' && tc.priority === 'P0')) {
          next.add(refKey({ suiteId: s.id, testCaseId: tc.id }));
        }
      });
    });
    setSelectedKeys(next);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      setFormError('Enter a name for this test plan.');
      return;
    }
    if (selectedKeys.size === 0) {
      setFormError('Select at least one test case to include in the test plan.');
      return;
    }

    const refs: TestCaseRef[] = [];
    project.suites.forEach((s) => {
      s.testCases.forEach((tc) => {
        const key = refKey({ suiteId: s.id, testCaseId: tc.id });
        if (selectedKeys.has(key)) {
          refs.push({ suiteId: s.id, testCaseId: tc.id });
        }
      });
    });

    const now = new Date().toISOString();
    const saved: TestPlan = {
      id: editingPlan?.id ?? nextPlanId,
      name: name.trim(),
      sprintOrMilestone: planSprint.trim() || editingPlan?.sprintOrMilestone || undefined,
      createdBy: editingPlan?.createdBy ?? 'Manual',
      objective: objective.trim(),
      scope: scope.trim(),
      releaseTarget: releaseTarget.trim() || project.releaseVersion,
      entryCriteria: entryCriteria
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
      exitCriteria: exitCriteria
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
      riskNotes: editingPlan?.riskNotes,
      status,
      testCaseRefs: refs,
      createdAt: editingPlan?.createdAt ?? now,
      updatedAt: now,
    };

    onSavePlan(saved);
    setSelectedPlanId(saved.id);
    closeModal();
  };

  const resolvedPlanCases = useMemo(() => {
    if (!selectedPlan) return [];
    return selectedPlan.testCaseRefs
      .map((ref) => {
        const suite = project.suites.find((s) => s.id === ref.suiteId);
        const tc = suite?.testCases.find((c) => c.id === ref.testCaseId);
        return suite && tc ? { suite, tc } : null;
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
  }, [project.suites, selectedPlan]);

  const planCategoryCounts = useMemo(() => {
    const counts: Record<TestCategory, number> = {
      positive: 0,
      negative: 0,
      boundary: 0,
      api: 0,
      security: 0,
    };
    resolvedPlanCases.forEach(({ tc }) => {
      counts[tc.category] = (counts[tc.category] || 0) + 1;
    });
    return counts;
  }, [resolvedPlanCases]);

  const planCoveredReqs = useMemo(() => {
    const set = new Set<string>();
    resolvedPlanCases.forEach(({ suite, tc }) => {
      tc.requirementIds.forEach((reqId) => set.add(`${suite.id}:${reqId}`));
    });
    return set.size;
  }, [resolvedPlanCases]);

  const linkedRuns = useMemo(
    () => (selectedPlan ? project.testRuns.filter((r) => r.planId === selectedPlan.id) : []),
    [project.testRuns, selectedPlan],
  );

  return (
    <div className="flex h-full min-h-0 flex-1 overflow-hidden">
      {/* Left Plan List Column */}
      <div className="flex w-80 shrink-0 flex-col border-r border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h1 className="font-display text-base font-bold text-slate-900">
                Test Plans
              </h1>
              <p className="text-xs text-slate-500 tabular-nums">
                {project.testPlans.length} {project.testPlans.length === 1 ? 'plan' : 'plans'} ·{' '}
                {project.testRuns.length} {project.testRuns.length === 1 ? 'cycle' : 'cycles'}
              </p>
            </div>
            <button
              type="button"
              disabled={totalProjectCases === 0}
              onClick={openCreateModal}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Plan</span>
            </button>
          </div>
          <button
            type="button"
            disabled={totalProjectCases === 0}
            onClick={() => setAiModalOpen(true)}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
          >
            <Wand2 className="h-3.5 w-3.5" />
            <span>AI Generate Test Plan</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {project.testPlans.length === 0 ? (
            <div className="px-5 py-10 text-center text-xs text-slate-500">
              No test plans yet. Group test cases into a structured release plan.
            </div>
          ) : (
            project.testPlans.map((plan) => {
              const isSelected = plan.id === selectedPlan?.id;
              return (
                <button
                  key={plan.id}
                  type="button"
                  onClick={() => setSelectedPlanId(plan.id)}
                  className={`flex w-full flex-col items-start px-5 py-3.5 text-left transition-colors ${
                    isSelected ? 'bg-blue-50/50' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-semibold text-slate-600">{plan.id}</span>
                    <span
                      className={`text-[11px] font-medium ${
                        plan.status === 'Completed'
                          ? 'text-emerald-700'
                          : plan.status === 'Active'
                            ? 'text-blue-700'
                            : 'text-slate-500'
                      }`}
                    >
                      {plan.status}
                    </span>
                  </div>
                  <div className="mt-1 text-sm font-semibold leading-snug text-slate-900">
                    {plan.name}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 tabular-nums">
                    <span>{plan.releaseTarget}</span>
                    <span aria-hidden="true"> · </span>
                    <span>{plan.testCaseRefs.length} cases</span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right Plan Detail Canvas */}
      <div className="flex-1 overflow-y-auto bg-slate-50/50">
        {!selectedPlan ? (
          <div className="flex h-full flex-col items-center justify-center px-6 py-20 text-center">
            <h2 className="font-display text-lg font-bold text-slate-900">
              Create your first Test Plan
            </h2>
            <p className="mt-1.5 max-w-md text-sm text-slate-600">
              Organize existing test cases across feature suites with explicit release scope, entry
              and exit criteria, and one-click Test Run execution.
            </p>
            {totalProjectCases > 0 ? (
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setAiModalOpen(true)}
                  className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 whitespace-nowrap"
                >
                  <Wand2 className="h-4 w-4" />
                  <span>AI Generate Test Plan</span>
                </button>
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Plus className="h-4 w-4" />
                  <span>Create Manual Plan</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onOpenGenerator}
                className="mt-5 inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
              >
                <Plus className="h-4 w-4" />
                <span>Generate Test Cases First</span>
              </button>
            )}
          </div>
        ) : (
          <div className="mx-auto max-w-5xl px-6 py-7 space-y-6">
            {/* Header */}
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
              <div className="min-w-0 max-w-2xl">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span className="font-mono font-semibold text-slate-900">{selectedPlan.id}</span>
                  {selectedPlan.sprintOrMilestone && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-slate-700">
                        {selectedPlan.sprintOrMilestone}
                      </span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{selectedPlan.releaseTarget}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-slate-700">{selectedPlan.status}</span>
                  {selectedPlan.createdBy === 'AI' && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-blue-700 font-medium">AI Planned</span>
                    </>
                  )}
                </div>
                <h2 className="mt-1 font-display text-2xl font-bold tracking-tight text-slate-900">
                  {selectedPlan.name}
                </h2>
                {selectedPlan.objective && (
                  <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                    {selectedPlan.objective}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onStartRunFromPlan(selectedPlan)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
                >
                  <PlayCircle className="h-3.5 w-3.5" />
                  <span>Start Test Run</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    triggerFileDownload(
                      `${slugifyFilename(selectedPlan.name)}.md`,
                      exportTestPlanToMarkdown(project, selectedPlan),
                      'text/markdown;charset=utf-8',
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Export MD</span>
                </button>
                <button
                  type="button"
                  onClick={() => openEditModal(selectedPlan)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  <span>Edit</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onDeletePlan(selectedPlan.id);
                    setSelectedPlanId(null);
                  }}
                  aria-label="Delete test plan"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-500 hover:bg-red-50 hover:text-red-700"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Flat Hairline Coverage Summary */}
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-slate-200 pb-4 text-xs">
              <div className="flex items-baseline gap-1.5">
                <span className="text-slate-500">Test Cases</span>
                <span className="font-mono font-semibold tabular-nums text-slate-900">
                  {resolvedPlanCases.length}
                </span>
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="text-slate-500">Requirements Covered</span>
                <span className="font-mono font-semibold tabular-nums text-slate-900">
                  {planCoveredReqs}
                </span>
              </div>
              {ALL_CATEGORIES.map((cat) => (
                <div key={cat} className="flex items-baseline gap-1.5">
                  <span className="text-slate-500">{CATEGORY_META[cat].shortLabel}</span>
                  <span className="font-mono font-semibold tabular-nums text-slate-900">
                    {planCategoryCounts[cat]}
                  </span>
                </div>
              ))}
            </div>

            {/* Scope, Entry & Exit Criteria */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
              <div>
                <h3 className="text-xs font-semibold text-slate-500">Testing Scope</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-700">
                  {selectedPlan.scope || 'No explicit scope notes added.'}
                </p>
              </div>

              <div>
                <h3 className="text-xs font-semibold text-slate-500">Entry Criteria</h3>
                {selectedPlan.entryCriteria.length === 0 ? (
                  <p className="mt-2 text-sm text-slate-500">None specified.</p>
                ) : (
                  <ul className="mt-2 space-y-1.5 text-sm text-slate-700 list-disc pl-4">
                    {selectedPlan.entryCriteria.map((c, idx) => (
                      <li key={idx}>{c}</li>
                    ))}
                  </ul>
                )}
              </div>

              <div>
                <h3 className="text-xs font-semibold text-slate-500">Exit Criteria</h3>
                {selectedPlan.exitCriteria.length === 0 ? (
                  <p className="mt-2 text-sm text-slate-500">None specified.</p>
                ) : (
                  <ul className="mt-2 space-y-1.5 text-sm text-slate-700 list-disc pl-4">
                    {selectedPlan.exitCriteria.map((c, idx) => (
                      <li key={idx}>{c}</li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            {/* AI Sprint Risk Notes */}
            {selectedPlan.riskNotes && selectedPlan.riskNotes.length > 0 && (
              <section className="pt-4 border-t border-slate-200">
                <h3 className="text-xs font-semibold text-slate-500 mb-2">
                  Sprint Risks &amp; Focus Watchlist
                </h3>
                <ul className="space-y-1 text-sm text-slate-700 list-disc pl-4">
                  {selectedPlan.riskNotes.map((note, idx) => (
                    <li key={idx}>{note}</li>
                  ))}
                </ul>
              </section>
            )}

            {/* Linked Test Cycles & Runs */}
            {linkedRuns.length > 0 && (
              <section className="pt-4 border-t border-slate-200">
                <div className="flex items-center justify-between mb-2.5">
                  <h3 className="text-xs font-semibold text-slate-500">
                    Test Cycles &amp; Runs Linked to This Plan
                  </h3>
                  <span className="font-mono text-xs text-slate-400 tabular-nums">
                    {linkedRuns.length} {linkedRuns.length === 1 ? 'cycle' : 'cycles'}
                  </span>
                </div>
                <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
                  {linkedRuns.map((run) => {
                    const passed = run.entries.filter((e) => e.status === 'Pass').length;
                    const failed = run.entries.filter((e) => e.status === 'Fail').length;
                    const executed = run.entries.filter((e) => e.status !== 'Not Run').length;
                    return (
                      <div
                        key={run.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="font-mono text-xs font-semibold text-slate-600">
                              {run.id}
                            </span>
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                            <span className="font-medium text-slate-900">
                              {run.cycleName || run.name}
                            </span>
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                            <span className="text-xs font-medium text-blue-700">
                              {formatExecutionMode(run.executionMode)}
                            </span>
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500 tabular-nums">
                            {run.environment} ({run.buildVersion})
                            {run.browser ? ` · ${run.browser}` : ''} · {executed}/
                            {run.entries.length} executed
                          </div>
                        </div>
                        <div className="flex items-center gap-4 text-xs tabular-nums shrink-0">
                          <span className="text-emerald-700 font-medium">{passed} Pass</span>
                          <span className="text-red-700 font-medium">{failed} Fail</span>
                          <button
                            type="button"
                            onClick={() => onOpenRun(run.id)}
                            className="font-medium text-blue-700 hover:underline whitespace-nowrap"
                          >
                            Open Cycle
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Included Test Cases Table */}
            <section className="pt-4 border-t border-slate-200">
              <div className="flex items-baseline justify-between mb-3">
                <h3 className="font-display text-sm font-bold text-slate-900">
                  Included Test Cases
                </h3>
                <span className="font-mono text-xs tabular-nums text-slate-500">
                  {resolvedPlanCases.length} scenarios
                </span>
              </div>

              <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                <table className="w-full border-collapse text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <tr>
                      <th className="w-24 py-2.5 pl-4 pr-3 font-medium">ID</th>
                      <th className="py-2.5 px-3 font-medium">Scenario</th>
                      <th className="w-44 py-2.5 px-3 font-medium">Feature Suite</th>
                      <th className="w-24 py-2.5 px-3 font-medium">Category</th>
                      <th className="w-16 py-2.5 px-3 font-medium">Prio</th>
                      <th className="w-28 py-2.5 pl-3 pr-4 font-medium text-right">Reqs</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {resolvedPlanCases.map(({ suite, tc }) => (
                      <tr key={`${suite.id}-${tc.id}`} className="hover:bg-slate-50">
                        <td className="py-2.5 pl-4 pr-3 font-mono text-xs text-slate-600 whitespace-nowrap">
                          {tc.id}
                        </td>
                        <td className="py-2.5 px-3 font-medium text-slate-900">{tc.title}</td>
                        <td className="py-2.5 px-3 text-xs text-slate-600 truncate max-w-[180px]">
                          {suite.suiteTitle}
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-700 whitespace-nowrap">
                          {CATEGORY_META[tc.category].shortLabel}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                          {tc.priority}
                        </td>
                        <td className="py-2.5 pl-3 pr-4 font-mono text-xs text-slate-500 text-right whitespace-nowrap">
                          {tc.requirementIds.join(', ') || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}
      </div>

      {/* Create / Edit Test Plan Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="plan-modal-title"
        >
          <div className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h2 id="plan-modal-title" className="font-display text-base font-bold text-slate-900">
                  {editingPlan ? `Edit Test Plan (${editingPlan.id})` : `Create Test Plan (${nextPlanId})`}
                </h2>
                <p className="text-xs text-slate-500">
                  Select test cases across suites in {project.name}
                </p>
              </div>
              <button
                type="button"
                onClick={closeModal}
                aria-label="Close modal"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="overflow-y-auto px-6 py-5 space-y-4">
              {formError && (
                <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {formError}
                </p>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700">Plan Name</label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="v2.4 Authentication Release Plan"
                    className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Release Target
                  </label>
                  <input
                    type="text"
                    value={releaseTarget}
                    onChange={(e) => setReleaseTarget(e.target.value)}
                    placeholder="v2.4.0"
                    className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Status</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as TestPlanStatus)}
                    className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  >
                    <option value="Draft">Draft</option>
                    <option value="Active">Active</option>
                    <option value="Completed">Completed</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Sprint or Milestone <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <input
                  type="text"
                  value={planSprint}
                  onChange={(e) => setPlanSprint(e.target.value)}
                  placeholder="e.g. Sprint 14 · v2.4.0 Release"
                  className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Objective</label>
                  <textarea
                    rows={2}
                    value={objective}
                    onChange={(e) => setObjective(e.target.value)}
                    placeholder="Verify critical workflows, boundaries, API contracts, and security rules..."
                    className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Scope</label>
                  <textarea
                    rows={2}
                    value={scope}
                    onChange={(e) => setScope(e.target.value)}
                    placeholder="In-scope modules, endpoints, and out-of-scope boundaries..."
                    className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Entry Criteria (one per line)
                  </label>
                  <textarea
                    rows={2}
                    value={entryCriteria}
                    onChange={(e) => setEntryCriteria(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Exit Criteria (one per line)
                  </label>
                  <textarea
                    rows={2}
                    value={exitCriteria}
                    onChange={(e) => setExitCriteria(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900"
                  />
                </div>
              </div>

              {/* Test Case Picker */}
              <div className="pt-2 border-t border-slate-200">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <span className="text-xs font-semibold text-slate-800 tabular-nums">
                    Select Test Cases ({selectedKeys.size} selected)
                  </span>
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    {project.suites.length > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            const anyExpanded = project.suites.some(
                              (s) => !collapsedModalSuites[s.id],
                            );
                            setAllModalSuitesCollapsed(anyExpanded);
                          }}
                          className="font-medium text-slate-600 hover:text-slate-900"
                        >
                          {project.suites.some((s) => !collapsedModalSuites[s.id])
                            ? 'Collapse all'
                            : 'Expand all'}
                        </button>
                        <span className="h-3 w-px bg-slate-200" aria-hidden="true" />
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => selectByFilter('all')}
                      className="font-medium text-blue-700 hover:underline"
                    >
                      Select all
                    </button>
                    <button
                      type="button"
                      onClick={() => selectByFilter('p0')}
                      className="font-medium text-blue-700 hover:underline"
                    >
                      P0 only
                    </button>
                    <button
                      type="button"
                      onClick={() => selectByFilter('clear')}
                      className="text-slate-500 hover:text-slate-900"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-200">
                  {project.suites.map((suite) => {
                    const suiteKeys = suite.testCases.map((tc) =>
                      refKey({ suiteId: suite.id, testCaseId: tc.id }),
                    );
                    const selectedInSuite = suiteKeys.filter((k) => selectedKeys.has(k)).length;
                    const allChecked =
                      suiteKeys.length > 0 && selectedInSuite === suiteKeys.length;
                    const partiallyChecked = selectedInSuite > 0 && !allChecked;
                    const isCollapsed = Boolean(collapsedModalSuites[suite.id]);

                    return (
                      <div key={suite.id} className="bg-white">
                        <div className="flex items-center gap-2 bg-slate-50 px-3.5 py-2 hover:bg-slate-100/80 transition-colors">
                          <button
                            type="button"
                            onClick={() => toggleSuiteCases(suite.id)}
                            aria-label={`Toggle all cases in ${suite.suiteTitle}`}
                            className="flex h-5 w-5 shrink-0 items-center justify-center rounded focus:outline-none focus:ring-2 focus:ring-blue-600/30"
                          >
                            <span
                              className={`flex h-4 w-4 items-center justify-center rounded border transition-colors ${
                                allChecked
                                  ? 'border-blue-600 bg-blue-600 text-white'
                                  : partiallyChecked
                                    ? 'border-blue-600 bg-blue-50 text-blue-700'
                                    : 'border-slate-300 bg-white'
                              }`}
                            >
                              {allChecked && <Check className="h-3 w-3" />}
                              {partiallyChecked && <Minus className="h-3 w-3" />}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => toggleModalSuiteExpanded(suite.id)}
                            aria-expanded={!isCollapsed}
                            className="flex min-w-0 flex-1 items-center justify-between gap-3 text-left text-xs"
                          >
                            <span className="flex min-w-0 items-center gap-1.5">
                              {isCollapsed ? (
                                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                              )}
                              <span className="truncate font-semibold text-slate-900">
                                {suite.suiteTitle}
                              </span>
                              {suite.moduleName && (
                                <span className="hidden sm:inline shrink-0 text-[11px] font-normal text-slate-400">
                                  · {suite.moduleName}
                                </span>
                              )}
                            </span>
                            <span
                              className={`shrink-0 font-mono text-[11px] tabular-nums ${
                                selectedInSuite > 0
                                  ? 'font-medium text-blue-700'
                                  : 'text-slate-500'
                              }`}
                            >
                              {selectedInSuite}/{suite.testCases.length} selected
                            </span>
                          </button>
                        </div>

                        {!isCollapsed && (
                          <div className="divide-y divide-slate-100">
                            {suite.testCases.map((tc) => {
                              const key = refKey({ suiteId: suite.id, testCaseId: tc.id });
                              const checked = selectedKeys.has(key);
                              return (
                                <button
                                  key={key}
                                  type="button"
                                  onClick={() => toggleCaseKey(key)}
                                  className="flex w-full items-center justify-between gap-3 px-3.5 py-2 pl-9 text-left text-xs hover:bg-slate-50"
                                >
                                  <span className="flex min-w-0 items-center gap-2.5">
                                    <span
                                      className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border ${
                                        checked
                                          ? 'border-blue-600 bg-blue-600 text-white'
                                          : 'border-slate-300 bg-white'
                                      }`}
                                    >
                                      {checked && <Check className="h-2.5 w-2.5" />}
                                    </span>
                                    <span className="font-mono text-slate-500 shrink-0">
                                      {tc.id}
                                    </span>
                                    <span className="truncate text-slate-800">{tc.title}</span>
                                  </span>
                                  <span className="shrink-0 font-mono text-[11px] text-slate-500">
                                    {CATEGORY_META[tc.category].shortLabel} · {tc.priority}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={closeModal}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
                >
                  {editingPlan ? 'Save Plan' : 'Create Test Plan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Shared AI Sprint & Milestone Planner Modal */}
      {aiModalOpen && (
        <AiSprintPlannerModal
          project={project}
          onClose={() => setAiModalOpen(false)}
          onApprove={(newPlan, spawnedRuns) => {
            if (onSavePlanWithCycles) {
              onSavePlanWithCycles(newPlan, spawnedRuns);
            } else {
              onSavePlan(newPlan);
            }
            setSelectedPlanId(newPlan.id);
          }}
        />
      )}
    </div>
  );
}

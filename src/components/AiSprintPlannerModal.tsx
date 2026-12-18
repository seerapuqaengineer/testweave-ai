import { useMemo, useState, type FormEvent } from 'react';
import { AlertCircle, CalendarRange, Check, Loader2, Wand2, X } from 'lucide-react';
import {
  planSprintWithAI,
  type PlanSprintResponse,
  type PlannedCycleProposal,
} from '../services/qaAgentApi';
import {
  type ExecutionMode,
  type QAProject,
  type RunEnvironment,
  type TestCaseRef,
  type TestPlan,
  type TestRun,
} from '../types/qa';

interface AiSprintPlannerModalProps {
  project: QAProject;
  initialSprintName?: string;
  onClose: () => void;
  onApprove: (plan: TestPlan, spawnedCycles: TestRun[]) => void;
}

function refKey(ref: TestCaseRef): string {
  return `${ref.suiteId}::${ref.testCaseId}`;
}

export function AiSprintPlannerModal({
  project,
  initialSprintName,
  onClose,
  onApprove,
}: AiSprintPlannerModalProps) {
  const [sprintName, setSprintName] = useState(
    initialSprintName || `Sprint ${project.testPlans.length + 15} · ${project.releaseVersion}`,
  );
  const [aiReleaseTarget, setAiReleaseTarget] = useState(project.releaseVersion || 'v1.0.0');
  const [aiEnv, setAiEnv] = useState<RunEnvironment>('Staging');
  const [aiBuildVersion, setAiBuildVersion] = useState(
    `${project.releaseVersion || 'v1.0.0'}-rc1`,
  );
  const [aiStrategy, setAiStrategy] = useState<'hybrid' | 'playwright-first' | 'manual-first'>(
    'hybrid',
  );
  const [aiSprintGoal, setAiSprintGoal] = useState('');
  const [aiIncludedSuiteIds, setAiIncludedSuiteIds] = useState<string[]>(() =>
    project.suites.map((s) => s.id),
  );
  const [isPlanningWithAI, setIsPlanningWithAI] = useState(false);
  const [aiPlanError, setAiPlanError] = useState<string | null>(null);
  const [aiDraft, setAiDraft] = useState<PlanSprintResponse | null>(null);
  const [aiDraftCycles, setAiDraftCycles] = useState<
    Array<PlannedCycleProposal & { selected: boolean }>
  >([]);

  const nextPlanId = useMemo(() => {
    let maxNum = project.testPlans.length;
    for (const p of project.testPlans) {
      const m = p.id.match(/(\d+)$/);
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    }
    return `TP-${String(maxNum + 1).padStart(3, '0')}`;
  }, [project.testPlans]);

  const nextRunNumber = useMemo(() => {
    let maxNum = project.testRuns.length;
    for (const r of project.testRuns) {
      const m = r.id.match(/(\d+)$/);
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    }
    return maxNum;
  }, [project.testRuns]);

  const handleGenerateAiSprintPlan = async (e: FormEvent) => {
    e.preventDefault();
    if (sprintName.trim().length < 2) {
      setAiPlanError('Enter a sprint or milestone name.');
      return;
    }
    const targetSuites = project.suites.filter((s) => aiIncludedSuiteIds.includes(s.id));
    const availableCases = targetSuites.flatMap((s) =>
      s.testCases.map((tc) => ({
        suiteId: s.id,
        suiteTitle: s.suiteTitle,
        testCaseId: tc.id,
        title: tc.title,
        category: tc.category,
        priority: tc.priority,
        severity: tc.severity,
        requirementIds: tc.requirementIds,
      })),
    );
    if (availableCases.length === 0) {
      setAiPlanError('Select at least one feature suite with test cases.');
      return;
    }
    const requirements = targetSuites.flatMap((s) =>
      s.requirements.map((r) => ({
        id: r.id,
        title: r.title,
        priority: r.priority,
        suiteTitle: s.suiteTitle,
      })),
    );

    setIsPlanningWithAI(true);
    setAiPlanError(null);
    try {
      const result = await planSprintWithAI({
        projectName: project.name,
        projectKey: project.key,
        sprintOrMilestone: sprintName.trim(),
        releaseTarget: aiReleaseTarget.trim() || project.releaseVersion,
        sprintGoal: aiSprintGoal.trim(),
        environment: aiEnv,
        executionStrategy: aiStrategy,
        availableCases,
        requirements,
      });
      setAiDraft(result);
      setAiDraftCycles(result.cycles.map((c) => ({ ...c, selected: true })));
    } catch (err) {
      setAiPlanError(err instanceof Error ? err.message : 'Unable to generate AI sprint plan.');
    } finally {
      setIsPlanningWithAI(false);
    }
  };

  const handleApproveAiSprintPlan = () => {
    if (!aiDraft) return;
    const now = new Date().toISOString();
    const chosenCycles = aiDraftCycles.filter((c) => c.selected);

    const seen = new Set<string>();
    const planRefs: TestCaseRef[] = [];
    for (const cycle of chosenCycles.length > 0 ? chosenCycles : aiDraftCycles) {
      for (const ref of cycle.testCaseRefs) {
        const key = refKey(ref);
        if (!seen.has(key)) {
          seen.add(key);
          planRefs.push(ref);
        }
      }
    }

    const newPlan: TestPlan = {
      id: nextPlanId,
      name: aiDraft.planName.trim() || `${sprintName.trim()} Test Plan`,
      sprintOrMilestone: sprintName.trim(),
      createdBy: 'AI',
      objective: aiDraft.objective,
      scope: aiDraft.scope,
      releaseTarget: aiReleaseTarget.trim() || project.releaseVersion,
      entryCriteria: aiDraft.entryCriteria,
      exitCriteria: aiDraft.exitCriteria,
      riskNotes: aiDraft.riskNotes,
      status: 'Active',
      testCaseRefs: planRefs,
      createdAt: now,
      updatedAt: now,
    };

    const spawnedRuns: TestRun[] = chosenCycles.map((cycle, idx) => ({
      id: `TR-${String(nextRunNumber + idx + 1).padStart(3, '0')}`,
      name: `${cycle.cycleName} (${aiEnv})`,
      cycleName: cycle.cycleName,
      sprintOrMilestone: sprintName.trim(),
      planId: newPlan.id,
      executionMode: cycle.executionMode,
      environment: aiEnv,
      browser: cycle.recommendedBrowser,
      buildVersion: aiBuildVersion.trim() || `${aiReleaseTarget}-rc1`,
      assignee:
        cycle.executionMode === 'AI Playwright'
          ? 'AI Testing Engine'
          : cycle.executionMode === 'Hybrid'
            ? 'AI Testing + Manual QA'
            : 'QA Engineer',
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
    }));

    onApprove(newPlan, spawnedRuns);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-sprint-modal-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2
              id="ai-sprint-modal-title"
              className="font-display text-base font-bold text-slate-900"
            >
              AI Sprint &amp; Milestone Planner
            </h2>
            <p className="text-xs text-slate-500">
              Generate a Sprint Test Plan, prioritized Test Cycles, and AI-driven execution queue
              from your designed Test Cases.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI sprint planner"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {aiPlanError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <span>{aiPlanError}</span>
            </div>
          )}

          {!aiDraft ? (
            <form id="ai-sprint-form" onSubmit={handleGenerateAiSprintPlan} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-800">
                    Sprint or Milestone Name
                  </label>
                  <input
                    type="text"
                    value={sprintName}
                    onChange={(e) => setSprintName(e.target.value)}
                    placeholder="e.g. Sprint 15 · Emoji Reactions & Checkout"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-800">
                    Target Release &amp; Build
                  </label>
                  <div className="mt-1.5 grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={aiReleaseTarget}
                      onChange={(e) => setAiReleaseTarget(e.target.value)}
                      placeholder="v2.5.0"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                    <input
                      type="text"
                      value={aiBuildVersion}
                      onChange={(e) => setAiBuildVersion(e.target.value)}
                      placeholder="2.5.0-rc1"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-800">
                    Target Environment
                  </label>
                  <select
                    value={aiEnv}
                    onChange={(e) => setAiEnv(e.target.value as RunEnvironment)}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  >
                    <option value="QA">QA</option>
                    <option value="Staging">Staging</option>
                    <option value="UAT">UAT</option>
                    <option value="Production">Production</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-800">
                    Execution Strategy
                  </label>
                  <select
                    value={aiStrategy}
                    onChange={(e) =>
                      setAiStrategy(
                        e.target.value as 'hybrid' | 'playwright-first' | 'manual-first',
                      )
                    }
                    className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  >
                    <option value="playwright-first">AI-Driven Testing First (Autonomous)</option>
                    <option value="hybrid">AI Testing + Manual QA Sign-Off</option>
                    <option value="manual-first">Manual QA First</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-800">
                  Sprint Goals, Risk Areas &amp; Release Constraints{' '}
                  <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <textarea
                  rows={3}
                  value={aiSprintGoal}
                  onChange={(e) => setAiSprintGoal(e.target.value)}
                  placeholder="e.g. Zero regressions on P0 login & MFA replay protection; validate new organizer emoji reaction flows on Staging before Friday release freeze."
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <span className="block text-xs font-semibold text-slate-800 mb-1.5">
                  Include Feature Suites ({aiIncludedSuiteIds.length} of {project.suites.length})
                </span>
                <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 max-h-44 overflow-y-auto">
                  {project.suites.map((suite) => {
                    const checked = aiIncludedSuiteIds.includes(suite.id);
                    return (
                      <label
                        key={suite.id}
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs hover:bg-slate-50 cursor-pointer"
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setAiIncludedSuiteIds((prev) =>
                                prev.includes(suite.id)
                                  ? prev.filter((id) => id !== suite.id)
                                  : [...prev, suite.id],
                              )
                            }
                            className="h-4 w-4 rounded border-slate-300 text-blue-700"
                          />
                          <span className="font-medium text-slate-900 truncate">
                            {suite.suiteTitle}
                          </span>
                        </span>
                        <span className="font-mono text-slate-500 tabular-nums shrink-0">
                          {suite.testCases.length} cases · {suite.requirements.length} reqs
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </form>
          ) : (
            <div className="space-y-5">
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-2">
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <CalendarRange className="h-3.5 w-3.5 text-blue-700" />
                  <span className="font-medium text-slate-800">{sprintName}</span>
                  <span>·</span>
                  <span className="font-mono">{aiReleaseTarget}</span>
                  <span>·</span>
                  <span>{aiEnv}</span>
                </div>
                <input
                  type="text"
                  value={aiDraft.planName}
                  onChange={(e) => setAiDraft({ ...aiDraft, planName: e.target.value })}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-display text-sm font-bold text-slate-900"
                />
                <p className="text-xs leading-relaxed text-slate-700">{aiDraft.objective}</p>
                <p className="text-xs text-slate-500">{aiDraft.scope}</p>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-xs font-semibold text-slate-900">
                    Generated Test Cycles ({aiDraftCycles.filter((c) => c.selected).length} selected
                    to create)
                  </h3>
                  <span className="text-xs text-slate-500">
                    Toggle cycles or adjust AI Testing / Manual QA mode before saving
                  </span>
                </div>
                <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
                  {aiDraftCycles.map((cycle, idx) => (
                    <div key={idx} className="p-4 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="flex items-center gap-2.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={cycle.selected}
                            onChange={() =>
                              setAiDraftCycles((prev) =>
                                prev.map((item, i) =>
                                  i === idx ? { ...item, selected: !item.selected } : item,
                                ),
                              )
                            }
                            className="h-4 w-4 rounded border-slate-300 text-blue-700"
                          />
                          <span className="text-sm font-semibold text-slate-900">
                            {cycle.cycleName}
                          </span>
                        </label>
                        <div className="flex items-center gap-2">
                          <select
                            value={cycle.executionMode}
                            onChange={(e) =>
                              setAiDraftCycles((prev) =>
                                prev.map((item, i) =>
                                  i === idx
                                    ? {
                                        ...item,
                                        executionMode: e.target.value as ExecutionMode,
                                      }
                                    : item,
                                ),
                              )
                            }
                            className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800"
                          >
                            <option value="AI Playwright">AI Testing</option>
                            <option value="Hybrid">AI + Manual</option>
                            <option value="Manual">Manual QA</option>
                          </select>
                          <span className="font-mono text-xs text-slate-500 tabular-nums">
                            {cycle.testCaseRefs.length} cases · {cycle.recommendedBrowser}
                          </span>
                        </div>
                      </div>
                      <p className="pl-6 text-xs text-slate-600">{cycle.focusSummary}</p>
                    </div>
                  ))}
                </div>
              </div>

              {aiDraft.riskNotes.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold text-slate-700 mb-1">
                    Identified Sprint Risks
                  </h3>
                  <ul className="space-y-1 text-xs text-slate-600 list-disc pl-4">
                    {aiDraft.riskNotes.map((r, idx) => (
                      <li key={idx}>{r}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2.5 border-t border-slate-200 px-6 py-4">
          {aiDraft ? (
            <button
              type="button"
              onClick={() => setAiDraft(null)}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Back to Inputs
            </button>
          ) : (
            <span className="text-xs text-slate-500">
              Uses existing Test Cases &amp; Requirements as single source of truth
            </span>
          )}

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            {!aiDraft ? (
              <button
                type="submit"
                form="ai-sprint-form"
                disabled={isPlanningWithAI}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap"
              >
                {isPlanningWithAI ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Planning Sprint...</span>
                  </>
                ) : (
                  <>
                    <Wand2 className="h-4 w-4" />
                    <span>Generate Plan &amp; Cycles</span>
                  </>
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleApproveAiSprintPlan}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 whitespace-nowrap"
              >
                <Check className="h-4 w-4" />
                <span>
                  Approve &amp; Create Plan + {aiDraftCycles.filter((c) => c.selected).length}{' '}
                  Cycles
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

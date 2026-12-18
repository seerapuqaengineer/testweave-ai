import { useMemo } from 'react';
import {
  ArrowUpRight,
  Code2,
  Globe,
  PlayCircle,
  Radio,
  Wrench,
} from 'lucide-react';
import type {
  AutomationRunRecord,
  QAProject,
  SelfHealEvent,
} from '../types/qa';
import { AUTOMATION_FRAMEWORK_META } from '../types/qa';
import { createInitialAutomationWorkspace } from '../utils/automationWorkspace';
import type { AutomationSubTab } from './AutomationStudioView';

interface AutomationDashboardSectionProps {
  projects: QAProject[];
  activeProjectId: string;
  onOpenProjectAutomation: (projectId: string, tab?: AutomationSubTab) => void;
}

export function AutomationDashboardSection({
  projects,
  activeProjectId,
  onOpenProjectAutomation,
}: AutomationDashboardSectionProps) {
  const stats = useMemo(() => {
    let totalFiles = 0;
    let totalFlows = 0;
    let totalRuns = 0;
    let totalPassed = 0;
    let totalHealed = 0;
    let totalFailed = 0;
    let totalCases = 0;
    let automatedCases = 0;
    let pendingHeals = 0;
    let appliedHeals = 0;
    const envNames = new Set<string>();

    const allRuns: Array<{ project: QAProject; run: AutomationRunRecord }> = [];
    const allHeals: Array<{ project: QAProject; event: SelfHealEvent }> = [];

    for (const project of projects) {
      const ws = project.automationWorkspace ?? createInitialAutomationWorkspace(project, false);
      totalFiles += ws.files.length;
      totalFlows += ws.recordedFlows.length;
      totalRuns += ws.runs.length;
      ws.environments.forEach((e) => envNames.add(e.name));

      const projectCaseCount = project.suites.reduce((sum, s) => sum + s.testCases.length, 0);
      totalCases += projectCaseCount;
      const linkedIds = new Set<string>();
      ws.files.forEach((f) => f.linkedTestCaseIds.forEach((id) => linkedIds.add(id)));
      automatedCases += Math.min(projectCaseCount, linkedIds.size);

      for (const run of ws.runs) {
        totalPassed += run.passed;
        totalHealed += run.healed;
        totalFailed += run.failed;
        allRuns.push({ project, run });
      }
      for (const ev of ws.healEvents) {
        if (ev.status === 'Pending') pendingHeals += 1;
        if (ev.status === 'Applied') appliedHeals += 1;
        allHeals.push({ project, event: ev });
      }
    }

    allRuns.sort(
      (a, b) => new Date(b.run.completedAt).getTime() - new Date(a.run.completedAt).getTime(),
    );
    allHeals.sort(
      (a, b) => new Date(b.event.createdAt).getTime() - new Date(a.event.createdAt).getTime(),
    );

    const totalExecuted = totalPassed + totalHealed + totalFailed;
    const passRate =
      totalExecuted > 0 ? Math.round(((totalPassed + totalHealed) / totalExecuted) * 100) : 0;
    const coveragePct = totalCases > 0 ? Math.round((automatedCases / totalCases) * 100) : 0;

    return {
      totalFiles,
      totalFlows,
      totalRuns,
      totalPassed,
      totalHealed,
      totalFailed,
      totalExecuted,
      passRate,
      automatedCases,
      totalCases,
      coveragePct,
      pendingHeals,
      appliedHeals,
      envNames: Array.from(envNames),
      allRuns,
      allHeals,
    };
  }, [projects]);

  return (
    <div className="space-y-6">
      {/* Automation KPI Strip */}
      <section
        aria-label="Test automation summary metrics"
        className="grid grid-cols-1 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white sm:grid-cols-2 sm:divide-y-0 sm:divide-x lg:grid-cols-4"
      >
        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Automation Coverage</div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="font-display text-2xl font-bold tabular-nums text-slate-900">
              {stats.coveragePct}%
            </span>
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {stats.automatedCases}/{stats.totalCases} cases
            </span>
          </div>
          <div className="mt-2 text-xs text-slate-500 tabular-nums">
            {stats.totalFiles} framework files · {stats.totalFlows} recorded flows
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Automated Pass Rate</div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="font-display text-2xl font-bold tabular-nums text-slate-900">
              {stats.passRate}%
            </span>
            <span className="text-xs text-slate-500 tabular-nums">
              across {stats.totalRuns} runs
            </span>
          </div>
          <div className="mt-2 flex items-center gap-2 font-mono text-[11px] tabular-nums">
            <span className="text-emerald-700">Pass {stats.totalPassed}</span>
            <span className="text-slate-300">·</span>
            <span className="text-blue-700">Healed {stats.totalHealed}</span>
            <span className="text-slate-300">·</span>
            <span className="text-red-700">Fail {stats.totalFailed}</span>
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">AI Self-Healing Health</div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="font-display text-2xl font-bold tabular-nums text-blue-700">
              {stats.allHeals.length}
            </span>
            <span className="text-xs text-slate-500">locators diagnosed</span>
          </div>
          <div className="mt-2 font-mono text-[11px] tabular-nums text-slate-600">
            <span className="text-amber-700">{stats.pendingHeals} pending review</span>
            {' · '}
            <span className="text-emerald-700">{stats.appliedHeals} applied</span>
          </div>
        </div>

        <div className="p-5">
          <div className="text-xs font-medium text-slate-500">Execution Environments</div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="font-display text-2xl font-bold tabular-nums text-slate-900">
              {stats.envNames.length}
            </span>
            <span className="text-xs text-slate-500">configured targets</span>
          </div>
          <div className="mt-2 font-mono text-[11px] text-slate-600 truncate">
            {stats.envNames.join(' · ') || 'QA · Staging'}
          </div>
        </div>
      </section>

      {/* Project-Wise Automation Frameworks Table */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Code2 className="h-4 w-4 text-blue-700 shrink-0" />
            <h2 className="font-display text-sm font-semibold text-slate-900">
              Project-Wise Automation Frameworks & VS Code Sync
            </h2>
          </div>
          <span className="text-xs text-slate-500">
            Each project maintains its own framework, environments, and local VS Code link
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-medium text-slate-500">
                <th className="px-5 py-2.5">Project</th>
                <th className="px-4 py-2.5">Framework & Modules</th>
                <th className="px-4 py-2.5">Active Environment</th>
                <th className="px-4 py-2.5">Latest Run Outcome</th>
                <th className="px-4 py-2.5">VS Code Link</th>
                <th className="px-5 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {projects.map((project) => {
                const ws =
                  project.automationWorkspace ?? createInitialAutomationWorkspace(project, false);
                const env =
                  ws.environments.find((e) => e.id === ws.activeEnvironmentId) ??
                  ws.environments[0];
                const latestRun = ws.runs[0];
                const isCurrent = project.id === activeProjectId;

                return (
                  <tr
                    key={project.id}
                    className={isCurrent ? 'bg-blue-50/30 hover:bg-blue-50/50' : 'hover:bg-slate-50'}
                  >
                    <td className="px-5 py-3.5 align-top">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-blue-700">{project.key}</span>
                        <span className="font-semibold text-slate-900">{project.name}</span>
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                        {project.releaseVersion} · {ws.recordedFlows.length} recorded flows
                      </div>
                    </td>

                    <td className="px-4 py-3.5 align-top">
                      <div className="font-medium text-slate-900">
                        {AUTOMATION_FRAMEWORK_META[ws.framework].label}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                        {ws.files.length} files · {ws.architecture.toUpperCase()}
                      </div>
                    </td>

                    <td className="px-4 py-3.5 align-top">
                      <div className="flex items-center gap-1.5 font-medium text-slate-900">
                        <Globe className="h-3.5 w-3.5 text-slate-400" />
                        <span>{env?.name ?? 'Staging'}</span>
                        <span className="text-slate-400">·</span>
                        <span className="font-mono text-[11px] text-slate-600">
                          {env?.browser ?? 'Chromium'}
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-slate-500 max-w-[200px] truncate">
                        {env?.baseUrl}
                      </div>
                    </td>

                    <td className="px-4 py-3.5 align-top font-mono text-[11px] tabular-nums">
                      {latestRun ? (
                        <div>
                          <div className="text-slate-700">
                            {latestRun.id} · {latestRun.environmentName}
                          </div>
                          <div className="mt-0.5">
                            <span className="text-emerald-700">{latestRun.passed}P</span>
                            {' · '}
                            <span className="text-blue-700">{latestRun.healed}H</span>
                            {' · '}
                            <span className="text-red-700">{latestRun.failed}F</span>
                          </div>
                        </div>
                      ) : (
                        <span className="text-slate-400">No runs yet</span>
                      )}
                    </td>

                    <td className="px-4 py-3.5 align-top">
                      <div className="font-mono text-[11px] text-slate-600 max-w-[180px] truncate">
                        {ws.localProjectPath}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        {ws.lastSyncedAt ? 'Synced locally' : 'Ready to link'}
                      </div>
                    </td>

                    <td className="px-5 py-3.5 align-top text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenProjectAutomation(project.id, 'recorder')}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          <Radio className="h-3 w-3 text-red-600" />
                          <span>Record</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenProjectAutomation(project.id, 'framework')}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          <span>Studio</span>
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

      {/* Two-Column: Recent Automation Runs by Environment + Self-Healing Watch */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <section className="xl:col-span-7 rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <PlayCircle className="h-4 w-4 text-blue-700" />
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Recent Automation Runs & Target Environments
              </h2>
            </div>
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {stats.allRuns.length} runs
            </span>
          </div>

          {stats.allRuns.length === 0 ? (
            <div className="px-5 py-10 text-center text-xs text-slate-500">
              No automated executions yet. Open Automation Studio to execute scenarios on QA, Staging, or UAT.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {stats.allRuns.slice(0, 8).map(({ project, run }) => (
                <div
                  key={`${project.id}-${run.id}`}
                  className="flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between hover:bg-slate-50/70"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      <span className="font-mono font-semibold text-blue-700">{project.key}</span>
                      <span className="font-mono text-slate-500">{run.id}</span>
                      <span className="font-medium text-slate-900 truncate">{run.name}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-slate-500">
                      <span className="font-semibold text-slate-700">{run.environmentName}</span>
                      <span>·</span>
                      <span>{run.baseUrl}</span>
                      <span>·</span>
                      <span>
                        {run.browser} ({run.headless ? 'Headless' : 'Headed'})
                      </span>
                      <span>·</span>
                      <span>{(run.totalDurationMs / 1000).toFixed(1)}s</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <div className="font-mono text-xs tabular-nums">
                      <span className="text-emerald-700 font-medium">{run.passed}P</span>
                      {' · '}
                      <span className="text-blue-700 font-medium">{run.healed}H</span>
                      {' · '}
                      <span className="text-red-700 font-medium">{run.failed}F</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenProjectAutomation(project.id, 'runs')}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <span>Inspect Run</span>
                      <ArrowUpRight className="h-3.5 w-3.5 text-slate-400" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="xl:col-span-5 rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <Wrench className="h-4 w-4 text-blue-700" />
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Recent Self-Healing Activity
              </h2>
            </div>
            <span className="font-mono text-xs text-amber-700 tabular-nums">
              {stats.pendingHeals} pending
            </span>
          </div>

          {stats.allHeals.length === 0 ? (
            <div className="px-5 py-10 text-center text-xs text-slate-500">
              No locator drift detected yet across automated runs.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {stats.allHeals.slice(0, 6).map(({ project, event }) => (
                <button
                  key={event.id}
                  type="button"
                  onClick={() => onOpenProjectAutomation(project.id, 'self-healing')}
                  className="flex w-full flex-col px-5 py-3 text-left hover:bg-slate-50"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-semibold text-slate-700">
                      {project.key} · {event.testCaseId} · {event.confidence}%
                    </span>
                    <span
                      className={
                        event.status === 'Applied'
                          ? 'font-semibold text-emerald-700'
                          : 'font-semibold text-amber-700'
                      }
                    >
                      {event.status}
                    </span>
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-slate-600 truncate">
                    {event.brokenSelector} → {event.healedSelector}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 line-clamp-1">
                    {event.rootCause}
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

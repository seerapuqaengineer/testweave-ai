import { useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Download,
  Loader2,
  MinusCircle,
  Play,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AutomationBrowser,
  AutomationRunRecord,
  AutomationScenarioResult,
  ProjectAutomationWorkspace,
  QAProject,
  SelfHealEvent,
} from '../types/qa';
import { AUTOMATION_FRAMEWORK_META } from '../types/qa';
import {
  exportAutomationRunToCsv,
  getProjectConfiguredEnvironments,
} from '../utils/automationWorkspace';
import { slugifyFilename, triggerFileDownload } from '../utils/exportSuite';

interface AutomationTestRunsPanelProps {
  project: QAProject;
  workspace: ProjectAutomationWorkspace;
  onUpdateWorkspace: (
    updater: (ws: ProjectAutomationWorkspace) => ProjectAutomationWorkspace,
  ) => void;
  onRecordRunActivity: (run: AutomationRunRecord) => void;
  onJumpToSelfHealing: () => void;
}

interface RunnableScenario {
  key: string;
  suiteId: string;
  testCaseId: string;
  title: string;
  moduleName: string;
  filePath: string;
  priority: string;
}

const BROWSERS: AutomationBrowser[] = ['Chromium', 'Firefox', 'WebKit'];

function formatRunDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getNextAutomationRunId(runs: AutomationRunRecord[]): string {
  let maxNum = runs.length;
  for (const r of runs) {
    const match = r.id.match(/(\d+)$/);
    if (match) {
      const parsed = Number(match[1]);
      if (parsed > maxNum) maxNum = parsed;
    }
  }
  return `AR-${String(maxNum + 1).padStart(3, '0')}`;
}

export function AutomationTestRunsPanel({
  project,
  workspace,
  onUpdateWorkspace,
  onRecordRunActivity,
  onJumpToSelfHealing,
}: AutomationTestRunsPanelProps) {
  const projectEnvironments = useMemo(
    () => getProjectConfiguredEnvironments(project),
    [project],
  );
  const defaultEnv =
    projectEnvironments.find((e) => e.id === workspace.activeEnvironmentId) ??
    projectEnvironments[0];

  // List & filter state
  const [selectedRunId, setSelectedRunId] = useState<string | null>(workspace.runs[0]?.id ?? null);
  const [envFilter, setEnvFilter] = useState<string>('all');
  const [outcomeFilter, setOutcomeFilter] = useState<'all' | 'passed' | 'failed' | 'healed'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [scenarioStatusFilter, setScenarioStatusFilter] = useState<
    'all' | 'Pass' | 'Healed' | 'Fail'
  >('all');

  // Active execution state
  const [isExecuting, setIsExecuting] = useState(false);
  const [execProgress, setExecProgress] = useState<{
    completed: number;
    total: number;
    runName: string;
    envLabel: string;
    latestLine: string;
  } | null>(null);

  // Create Run Modal state
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [runName, setRunName] = useState('');
  const [modalEnvId, setModalEnvId] = useState(defaultEnv?.id ?? '');
  const [modalBrowser, setModalBrowser] = useState<AutomationBrowser>(
    defaultEnv?.browser ?? 'Chromium',
  );
  const [modalHeadless, setModalHeadless] = useState<boolean>(defaultEnv?.headless ?? true);
  const [modalBuildVersion, setModalBuildVersion] = useState(`${project.releaseVersion}-rc4`);
  const [modalSelfHealing, setModalSelfHealing] = useState<boolean>(workspace.autoSelfHeal);
  const [modalSimulateDrift, setModalSimulateDrift] = useState<boolean>(true);
  const [selectedScenarioKeys, setSelectedScenarioKeys] = useState<string[]>([]);

  const allScenarios: RunnableScenario[] = useMemo(() => {
    const specFiles = workspace.files.filter((f) => f.kind === 'spec');
    return project.suites.flatMap((suite) => {
      const matchingSpec =
        specFiles.find((f) => f.moduleName === suite.suiteTitle) ?? specFiles[0];
      return suite.testCases.map((tc) => ({
        key: `${suite.id}::${tc.id}`,
        suiteId: suite.id,
        testCaseId: tc.id,
        title: tc.title,
        moduleName: suite.suiteTitle,
        filePath: matchingSpec?.path ?? 'specs/suite.spec.ts',
        priority: tc.priority,
      }));
    });
  }, [project.suites, workspace.files]);

  const envOptions = useMemo(() => {
    const names = new Set<string>();
    projectEnvironments.forEach((e) => names.add(e.name));
    workspace.runs.forEach((r) => names.add(r.environmentName));
    return Array.from(names);
  }, [projectEnvironments, workspace.runs]);

  const filteredRuns = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return workspace.runs.filter((run) => {
      if (envFilter !== 'all' && run.environmentName !== envFilter) return false;
      if (outcomeFilter === 'passed' && run.failed > 0) return false;
      if (outcomeFilter === 'failed' && run.failed === 0) return false;
      if (outcomeFilter === 'healed' && run.healed === 0) return false;
      if (q) {
        const hay = [
          run.id,
          run.name,
          run.environmentName,
          run.browser,
          run.buildVersion,
          ...run.results.map((r) => `${r.testCaseId} ${r.title}`),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [workspace.runs, envFilter, outcomeFilter, searchQuery]);

  const selectedRun =
    filteredRuns.find((r) => r.id === selectedRunId) ??
    workspace.runs.find((r) => r.id === selectedRunId) ??
    filteredRuns[0] ??
    null;

  const filteredScenarioResults = useMemo(() => {
    if (!selectedRun) return [];
    if (scenarioStatusFilter === 'all') return selectedRun.results;
    return selectedRun.results.filter((r) => r.status === scenarioStatusFilter);
  }, [selectedRun, scenarioStatusFilter]);

  const openCreateModal = () => {
    const env =
      workspace.environments.find((e) => e.id === workspace.activeEnvironmentId) ??
      workspace.environments[0];
    setModalEnvId(env?.id ?? '');
    setModalBrowser(env?.browser ?? 'Chromium');
    setModalHeadless(env?.headless ?? true);
    setModalBuildVersion(`${project.releaseVersion}-rc${workspace.runs.length + 1}`);
    setModalSelfHealing(workspace.autoSelfHeal);
    setModalSimulateDrift(true);
    setRunName(
      `${env?.name ?? 'Staging'} ${env?.browser ?? 'Chromium'} Regression (${project.releaseVersion})`,
    );
    setSelectedScenarioKeys(allScenarios.map((s) => s.key));
    setCreateModalOpen(true);
  };

  const executeAutomationRun = async (params: {
    name: string;
    environmentName: string;
    baseUrl: string;
    browser: AutomationBrowser;
    viewport: string;
    headless: boolean;
    buildVersion: string;
    selfHealingEnabled: boolean;
    simulateDrift: boolean;
    scenarios: Array<{
      testCaseId: string;
      title: string;
      moduleName: string;
      filePath: string;
    }>;
  }) => {
    if (isExecuting || params.scenarios.length === 0) return;

    setIsExecuting(true);
    const runId = getNextAutomationRunId(workspace.runs);
    const startedAt = new Date().toISOString();
    const results: AutomationScenarioResult[] = [];
    const newHealEvents: SelfHealEvent[] = [];

    setExecProgress({
      completed: 0,
      total: params.scenarios.length,
      runName: `${runId} · ${params.name}`,
      envLabel: `${params.environmentName} · ${params.browser} (${params.headless ? 'Headless' : 'Headed'})`,
      latestLine: `Starting ${AUTOMATION_FRAMEWORK_META[workspace.framework].label} against ${params.baseUrl}...`,
    });

    const driftIndex = params.scenarios.length > 1 ? 1 : 0;

    for (let i = 0; i < params.scenarios.length; i += 1) {
      const sc = params.scenarios[i];
      await new Promise((resolve) => setTimeout(resolve, 210));
      const durationMs = 1550 + ((i * 689) % 3700);

      if (params.simulateDrift && i === driftIndex) {
        if (params.selfHealingEnabled) {
          const healId = `heal-${Date.now()}-${i}`;
          const healEvent: SelfHealEvent = {
            id: healId,
            runId,
            testCaseId: sc.testCaseId,
            filePath:
              workspace.files.find((f) => f.kind === 'page-object')?.path ?? sc.filePath,
            stepDescription: `Interact with primary submit control in "${sc.title}"`,
            brokenSelector: '#legacy-submit-cta',
            healedSelector: '[data-testid="auth-submit-btn"]',
            fallbackSelectors: ['button[type="submit"]', 'role=button[name="Sign In"]'],
            confidence: 95,
            rootCause: `DOM drift on ${params.environmentName}: "#legacy-submit-cta" replaced by stable data-testid attribute.`,
            status: 'Pending',
            createdAt: new Date().toISOString(),
          };
          newHealEvents.push(healEvent);
          results.push({
            testCaseId: sc.testCaseId,
            title: sc.title,
            moduleName: sc.moduleName,
            filePath: sc.filePath,
            status: 'Healed',
            durationMs: durationMs + 580,
            healedEventId: healId,
            logs: [
              `[${params.environmentName}] Executing ${sc.testCaseId}: ${sc.title}`,
              'Primary selector "#legacy-submit-cta" timed out after 3000ms.',
              'Self-Healing Engine resolved [data-testid="auth-submit-btn"] (95% match).',
              'Assertions passed after locator auto-heal.',
            ],
          });
          setExecProgress((prev) =>
            prev
              ? {
                  ...prev,
                  completed: i + 1,
                  latestLine: `[HEALED] ${sc.testCaseId} — recovered selector via AI Self-Healing`,
                }
              : null,
          );
        } else {
          results.push({
            testCaseId: sc.testCaseId,
            title: sc.title,
            moduleName: sc.moduleName,
            filePath: sc.filePath,
            status: 'Fail',
            durationMs,
            errorMessage:
              'LocatorTimeoutError: Selector "#legacy-submit-cta" not found (Self-Healing disabled).',
            logs: [
              `[${params.environmentName}] Executing ${sc.testCaseId}: ${sc.title}`,
              'Timeout waiting for "#legacy-submit-cta" after 3000ms.',
            ],
          });
          setExecProgress((prev) =>
            prev
              ? {
                  ...prev,
                  completed: i + 1,
                  latestLine: `[FAIL] ${sc.testCaseId} — locator timeout on ${params.environmentName}`,
                }
              : null,
          );
        }
        continue;
      }

      results.push({
        testCaseId: sc.testCaseId,
        title: sc.title,
        moduleName: sc.moduleName,
        filePath: sc.filePath,
        status: 'Pass',
        durationMs,
        logs: [
          `[${params.environmentName}] ${params.baseUrl} — ${sc.testCaseId} passed in ${durationMs}ms`,
        ],
      });
      setExecProgress((prev) =>
        prev
          ? {
              ...prev,
              completed: i + 1,
              latestLine: `[PASS] ${sc.testCaseId} (${(durationMs / 1000).toFixed(2)}s) — ${sc.title}`,
            }
          : null,
      );
    }

    const completedAt = new Date().toISOString();
    const totalDurationMs = results.reduce((sum, r) => sum + r.durationMs, 0);
    const runRecord: AutomationRunRecord = {
      id: runId,
      name: params.name.trim() || `${params.environmentName} ${params.browser} Run`,
      framework: workspace.framework,
      environmentName: params.environmentName,
      baseUrl: params.baseUrl,
      browser: params.browser,
      viewport: params.viewport,
      headless: params.headless,
      buildVersion: params.buildVersion.trim() || project.releaseVersion,
      triggeredBy: 'QA Engineer',
      selfHealingEnabled: params.selfHealingEnabled,
      startedAt,
      completedAt,
      totalDurationMs,
      passed: results.filter((r) => r.status === 'Pass').length,
      failed: results.filter((r) => r.status === 'Fail').length,
      healed: results.filter((r) => r.status === 'Healed').length,
      skipped: results.filter((r) => r.status === 'Skipped').length,
      results,
    };

    onUpdateWorkspace((ws) => ({
      ...ws,
      updatedAt: completedAt,
      runs: [runRecord, ...ws.runs],
      healEvents: [...newHealEvents, ...ws.healEvents],
    }));
    onRecordRunActivity(runRecord);
    setSelectedRunId(runRecord.id);
    setScenarioStatusFilter('all');
    setIsExecuting(false);
    setExecProgress(null);
  };

  const handleLaunchFromModal = async (e: React.FormEvent) => {
    e.preventDefault();
    const chosenEnv =
      workspace.environments.find((env) => env.id === modalEnvId) ?? workspace.environments[0];
    if (!chosenEnv) return;

    const chosenScenarios = allScenarios.filter((s) => selectedScenarioKeys.includes(s.key));
    if (chosenScenarios.length === 0) return;

    setCreateModalOpen(false);
    await executeAutomationRun({
      name: runName,
      environmentName: chosenEnv.name,
      baseUrl: chosenEnv.baseUrl,
      browser: modalBrowser,
      viewport: chosenEnv.viewport,
      headless: modalHeadless,
      buildVersion: modalBuildVersion,
      selfHealingEnabled: modalSelfHealing,
      simulateDrift: modalSimulateDrift,
      scenarios: chosenScenarios,
    });
  };

  const handleRerunSelected = async (run: AutomationRunRecord) => {
    await executeAutomationRun({
      name: `${run.name} (Re-run)`,
      environmentName: run.environmentName,
      baseUrl: run.baseUrl,
      browser: run.browser,
      viewport: run.viewport,
      headless: run.headless,
      buildVersion: run.buildVersion,
      selfHealingEnabled: run.selfHealingEnabled,
      simulateDrift: false,
      scenarios: run.results.map((r) => ({
        testCaseId: r.testCaseId,
        title: r.title,
        moduleName: r.moduleName,
        filePath: r.filePath,
      })),
    });
  };

  const handleDeleteRun = (runId: string) => {
    onUpdateWorkspace((ws) => {
      const remaining = ws.runs.filter((r) => r.id !== runId);
      if (selectedRunId === runId) {
        setSelectedRunId(remaining[0]?.id ?? null);
      }
      return {
        ...ws,
        updatedAt: new Date().toISOString(),
        runs: remaining,
      };
    });
  };

  const toggleScenarioKey = (key: string) => {
    setSelectedScenarioKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  };

  const toggleSuiteScenarios = (suiteId: string) => {
    const suiteKeys = allScenarios.filter((s) => s.suiteId === suiteId).map((s) => s.key);
    const allChecked = suiteKeys.every((k) => selectedScenarioKeys.includes(k));
    setSelectedScenarioKeys((prev) => {
      if (allChecked) {
        return prev.filter((k) => !suiteKeys.includes(k));
      }
      return Array.from(new Set([...prev, ...suiteKeys]));
    });
  };

  const selectedRunTotal = selectedRun ? selectedRun.results.length : 0;
  const selectedRunPassRate =
    selectedRun && selectedRunTotal > 0
      ? Math.round(((selectedRun.passed + selectedRun.healed) / selectedRunTotal) * 100)
      : 0;

  return (
    <div className="space-y-4">
      {/* Toolbar: Filters + Launch New Run */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
          <div className="relative min-w-[200px] flex-1 max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search run ID, build, or case..."
              className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter automation runs by environment"
            value={envFilter}
            onChange={(e) => setEnvFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-blue-600 focus:outline-none"
          >
            <option value="all">All Environments</option>
            {envOptions.map((envName) => (
              <option key={envName} value={envName}>
                {envName}
              </option>
            ))}
          </select>

          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'passed', label: 'Passed' },
                { id: 'failed', label: 'Has Failures' },
                { id: 'healed', label: 'Self-Healed' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setOutcomeFilter(opt.id)}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                  outcomeFilter === opt.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          disabled={isExecuting || allScenarios.length === 0}
          onClick={openCreateModal}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          {isExecuting ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Executing Run...</span>
            </>
          ) : (
            <>
              <Plus className="h-3.5 w-3.5" />
              <span>New Automation Run</span>
            </>
          )}
        </button>
      </div>

      {/* Live Execution Progress Banner */}
      {execProgress && (
        <div className="rounded-xl border border-blue-200 bg-blue-50/60 px-4 py-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-medium text-slate-900">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-700" />
              <span>{execProgress.runName}</span>
              <span className="text-slate-400">·</span>
              <span className="font-mono text-[11px] text-slate-600">{execProgress.envLabel}</span>
            </div>
            <span className="font-mono text-xs font-semibold tabular-nums text-blue-800">
              {execProgress.completed}/{execProgress.total} scenarios
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-blue-100">
            <div
              className="h-full bg-blue-700 transition-all"
              style={{
                width: `${execProgress.total > 0 ? (execProgress.completed / execProgress.total) * 100 : 0}%`,
              }}
            />
          </div>
          <div className="font-mono text-[11px] text-slate-600 truncate">
            {execProgress.latestLine}
          </div>
        </div>
      )}

      {/* Split Pane: Runs Queue + Run Inspector */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Automation Runs History */}
        <div className="lg:col-span-4 rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <span className="text-xs font-semibold text-slate-900">Automation Runs</span>
            <span className="font-mono text-xs tabular-nums text-slate-500">
              {filteredRuns.length} / {workspace.runs.length}
            </span>
          </div>

          {filteredRuns.length === 0 ? (
            <div className="px-5 py-12 text-center text-xs text-slate-500">
              {workspace.runs.length === 0
                ? 'No automation runs recorded yet. Click New Automation Run to execute selected scenarios.'
                : 'No automation runs match the current filters.'}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
              {filteredRuns.map((run) => {
                const isSelected = selectedRun?.id === run.id;
                const total = run.results.length;
                return (
                  <button
                    key={run.id}
                    type="button"
                    onClick={() => {
                      setSelectedRunId(run.id);
                      setScenarioStatusFilter('all');
                    }}
                    className={`flex w-full flex-col gap-1.5 px-4 py-3 text-left transition-colors ${
                      isSelected ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-semibold text-slate-900">{run.id}</span>
                      <span className="font-mono text-[11px] tabular-nums text-slate-500">
                        {formatRunDate(run.completedAt)}
                      </span>
                    </div>

                    <div className="truncate text-xs font-medium text-slate-800">{run.name}</div>

                    <div className="font-mono text-[11px] text-slate-500 truncate">
                      {run.environmentName} · {run.browser} · {run.buildVersion}
                    </div>

                    <div className="mt-0.5 flex h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                      {total > 0 && (
                        <>
                          <div
                            className="bg-emerald-600"
                            style={{ width: `${(run.passed / total) * 100}%` }}
                          />
                          <div
                            className="bg-blue-600"
                            style={{ width: `${(run.healed / total) * 100}%` }}
                          />
                          <div
                            className="bg-red-600"
                            style={{ width: `${(run.failed / total) * 100}%` }}
                          />
                        </>
                      )}
                    </div>

                    <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                      <span>
                        <span className="text-emerald-700">{run.passed}P</span>
                        {' · '}
                        <span className="text-blue-700">{run.healed}H</span>
                        {' · '}
                        <span className="text-red-700">{run.failed}F</span>
                      </span>
                      <span className="text-slate-400">
                        {(run.totalDurationMs / 1000).toFixed(1)}s
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Run Telemetry & Scenario Traces */}
        <div className="lg:col-span-8 rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col">
          {!selectedRun ? (
            <div className="px-6 py-16 text-center text-xs text-slate-500">
              Select an automation run on the left or click New Automation Run to execute scenarios.
            </div>
          ) : (
            <>
              {/* Run Header + Actions */}
              <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-blue-700">
                      {selectedRun.id}
                    </span>
                    <h2 className="font-display text-base font-bold text-slate-900 truncate">
                      {selectedRun.name}
                    </h2>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-slate-500">
                    <span className="font-semibold text-slate-700">
                      Env: {selectedRun.environmentName}
                    </span>
                    <span>·</span>
                    <span>{selectedRun.baseUrl}</span>
                    <span>·</span>
                    <span>
                      {selectedRun.browser} ({selectedRun.viewport},{' '}
                      {selectedRun.headless ? 'Headless' : 'Headed'})
                    </span>
                    <span>·</span>
                    <span>Build {selectedRun.buildVersion}</span>
                    <span>·</span>
                    <span>Self-Healing {selectedRun.selfHealingEnabled ? 'ON' : 'OFF'}</span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={isExecuting}
                    onClick={() => handleRerunSelected(selectedRun)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Re-run</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      triggerFileDownload(
                        `${slugifyFilename(project.key + '-' + selectedRun.id)}-automation-run.csv`,
                        exportAutomationRunToCsv(project, selectedRun),
                        'text/csv;charset=utf-8',
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Export CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteRun(selectedRun.id)}
                    aria-label={`Delete run ${selectedRun.id}`}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Run Summary Strip */}
              <div className="grid grid-cols-2 divide-x divide-slate-200 border-b border-slate-200 bg-slate-50/50 sm:grid-cols-4">
                <div className="px-4 py-3">
                  <div className="text-[11px] font-medium text-slate-500">Pass Rate</div>
                  <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-slate-900">
                    {selectedRunPassRate}%
                  </div>
                </div>
                <div className="px-4 py-3">
                  <div className="text-[11px] font-medium text-slate-500">Passed</div>
                  <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-emerald-700">
                    {selectedRun.passed}
                  </div>
                </div>
                <div className="px-4 py-3">
                  <div className="text-[11px] font-medium text-slate-500">Self-Healed / Fail</div>
                  <div className="mt-0.5 font-mono text-base font-bold tabular-nums">
                    <span className="text-blue-700">{selectedRun.healed}</span>
                    <span className="text-slate-300"> / </span>
                    <span className="text-red-700">{selectedRun.failed}</span>
                  </div>
                </div>
                <div className="px-4 py-3">
                  <div className="text-[11px] font-medium text-slate-500">Duration</div>
                  <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-slate-900">
                    {(selectedRun.totalDurationMs / 1000).toFixed(1)}s
                  </div>
                </div>
              </div>

              {/* Scenario Filter Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-2.5 text-xs">
                <span className="font-medium text-slate-700">
                  Executed Scenarios ({filteredScenarioResults.length})
                </span>
                <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
                  {(['all', 'Pass', 'Healed', 'Fail'] as const).map((status) => (
                    <button
                      key={status}
                      type="button"
                      onClick={() => setScenarioStatusFilter(status)}
                      className={`rounded px-2 py-0.5 font-medium whitespace-nowrap ${
                        scenarioStatusFilter === status
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {status === 'all' ? 'All' : status}
                    </button>
                  ))}
                </div>
              </div>

              {/* Scenario Results List */}
              <div className="divide-y divide-slate-100 max-h-[380px] overflow-y-auto">
                {filteredScenarioResults.length === 0 ? (
                  <div className="px-5 py-10 text-center text-xs text-slate-500">
                    No scenarios with status &ldquo;{scenarioStatusFilter}&rdquo; in this run.
                  </div>
                ) : (
                  filteredScenarioResults.map((res, idx) => (
                    <div key={`${res.testCaseId}-${idx}`} className="px-5 py-3.5 space-y-1.5">
                      <div className="flex items-start justify-between gap-3 text-xs">
                        <div className="flex items-start gap-2 min-w-0">
                          {res.status === 'Pass' && (
                            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                          )}
                          {res.status === 'Healed' && (
                            <Wrench className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
                          )}
                          {res.status === 'Fail' && (
                            <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                          )}
                          {res.status === 'Skipped' && (
                            <MinusCircle className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                          )}
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="font-mono font-semibold text-slate-800">
                                {res.testCaseId}
                              </span>
                              <span className="font-medium text-slate-900">{res.title}</span>
                            </div>
                            <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                              {res.moduleName} · {res.filePath}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0 font-mono text-[11px] tabular-nums">
                          <span className="text-slate-400">
                            {(res.durationMs / 1000).toFixed(2)}s
                          </span>
                          <span
                            className={`font-semibold ${
                              res.status === 'Pass'
                                ? 'text-emerald-700'
                                : res.status === 'Healed'
                                  ? 'text-blue-700'
                                  : res.status === 'Fail'
                                    ? 'text-red-700'
                                    : 'text-slate-500'
                            }`}
                          >
                            {res.status}
                          </span>
                        </div>
                      </div>

                      {res.errorMessage && (
                        <div className="ml-6 rounded border border-red-200 bg-red-50 px-2.5 py-1.5 font-mono text-[11px] text-red-800">
                          {res.errorMessage}
                        </div>
                      )}

                      {res.logs.length > 0 && (
                        <div className="ml-6 font-mono text-[11px] text-slate-500 space-y-0.5">
                          {res.logs.map((line, lIdx) => (
                            <div key={lIdx}>{line}</div>
                          ))}
                        </div>
                      )}

                      {res.healedEventId && (
                        <div className="ml-6 pt-0.5">
                          <button
                            type="button"
                            onClick={onJumpToSelfHealing}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:text-blue-800"
                          >
                            <span>Review Self-Heal Patch</span>
                            <ArrowRight className="h-3 w-3" />
                          </button>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Create New Automation Run Modal */}
      {createModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4">
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">
                  New Automation Test Run
                </h2>
                <p className="text-xs text-slate-500">
                  Configure target environment, browser, and automated scenarios to execute for{' '}
                  {project.key}.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreateModalOpen(false)}
                aria-label="Close new automation run dialog"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleLaunchFromModal} className="flex min-h-0 flex-1 flex-col">
              <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Run Name</label>
                  <input
                    type="text"
                    required
                    value={runName}
                    onChange={(e) => setRunName(e.target.value)}
                    placeholder="Staging Chromium Regression"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Target Environment
                    </label>
                    <select
                      value={modalEnvId}
                      onChange={(e) => {
                        setModalEnvId(e.target.value);
                        const env = projectEnvironments.find((x) => x.id === e.target.value);
                        if (env) {
                          setModalBrowser(env.browser);
                          setModalHeadless(env.headless);
                        }
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                    >
                      {projectEnvironments.length === 0 ? (
                        <option value="">No project environments configured</option>
                      ) : (
                        projectEnvironments.map((env) => (
                          <option key={env.id} value={env.id}>
                            {env.name} — {env.baseUrl}
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Browser Engine
                    </label>
                    <select
                      value={modalBrowser}
                      onChange={(e) => setModalBrowser(e.target.value as AutomationBrowser)}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                    >
                      {BROWSERS.map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Build Version
                    </label>
                    <input
                      type="text"
                      value={modalBuildVersion}
                      onChange={(e) => setModalBuildVersion(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700">
                      Execution Mode
                    </label>
                    <select
                      value={modalHeadless ? 'headless' : 'headed'}
                      onChange={(e) => setModalHeadless(e.target.value === 'headless')}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                    >
                      <option value="headless">Headless (CI / Fast)</option>
                      <option value="headed">Headed (Visible Browser)</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-y border-slate-200 py-3 text-xs">
                  <label className="flex items-center gap-2 text-slate-700">
                    <input
                      type="checkbox"
                      checked={modalSelfHealing}
                      onChange={(e) => setModalSelfHealing(e.target.checked)}
                    />
                    <span>Enable AI Self-Healing Locators</span>
                  </label>
                  <label className="flex items-center gap-2 text-slate-600">
                    <input
                      type="checkbox"
                      checked={modalSimulateDrift}
                      onChange={(e) => setModalSimulateDrift(e.target.checked)}
                    />
                    <span>Test locator drift recovery on run</span>
                  </label>
                </div>

                {/* Scenario Picker */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900">
                      Select Automated Scenarios ({selectedScenarioKeys.length}/{allScenarios.length})
                    </span>
                    <div className="flex items-center gap-3 text-xs">
                      <button
                        type="button"
                        onClick={() => setSelectedScenarioKeys(allScenarios.map((s) => s.key))}
                        className="font-medium text-blue-700 hover:text-blue-800"
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedScenarioKeys([])}
                        className="text-slate-500 hover:text-slate-800"
                      >
                        Clear
                      </button>
                    </div>
                  </div>

                  <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                    {project.suites.map((suite) => {
                      const suiteScenarios = allScenarios.filter((s) => s.suiteId === suite.id);
                      const checkedCount = suiteScenarios.filter((s) =>
                        selectedScenarioKeys.includes(s.key),
                      ).length;
                      const allChecked =
                        suiteScenarios.length > 0 && checkedCount === suiteScenarios.length;

                      return (
                        <div key={suite.id} className="p-3 space-y-2">
                          <label className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-900 cursor-pointer">
                            <span className="flex items-center gap-2">
                              <input
                                type="checkbox"
                                checked={allChecked}
                                onChange={() => toggleSuiteScenarios(suite.id)}
                              />
                              <span>{suite.suiteTitle}</span>
                            </span>
                            <span className="font-mono text-[11px] font-normal text-slate-500 tabular-nums">
                              {checkedCount}/{suiteScenarios.length}
                            </span>
                          </label>
                          <div className="pl-5 space-y-1.5">
                            {suiteScenarios.map((sc) => (
                              <label
                                key={sc.key}
                                className="flex items-center justify-between gap-2 text-xs text-slate-700 cursor-pointer"
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={selectedScenarioKeys.includes(sc.key)}
                                    onChange={() => toggleScenarioKey(sc.key)}
                                  />
                                  <span className="font-mono text-[11px] text-slate-500 shrink-0">
                                    {sc.testCaseId}
                                  </span>
                                  <span className="truncate">{sc.title}</span>
                                </span>
                                <span className="font-mono text-[11px] text-slate-400 shrink-0">
                                  {sc.priority}
                                </span>
                              </label>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50/70 px-5 py-3">
                <button
                  type="button"
                  onClick={() => setCreateModalOpen(false)}
                  className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={selectedScenarioKeys.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>Launch Run ({selectedScenarioKeys.length})</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

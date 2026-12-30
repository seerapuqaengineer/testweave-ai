import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Download,
  Loader2,
  Package,
  Pencil,
  Play,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import {
  diagnoseAndHealLocator,
  downloadPlaywrightZip,
  importAutomationReport,
  type SelfHealLocatorResponse,
} from '../services/qaAgentApi';
import type {
  AutomationBrowser,
  AutomationRunRecord,
  AutomationScenarioResult,
  ProjectAutomationWorkspace,
  QAProject,
  SelfHealEvent,
} from '../types/qa';
import { AUTOMATION_FRAMEWORK_META } from '../types/qa';
import { formatKnowledgeBaseContext } from '../utils/knowledgeBasePrompt';
import {
  exportAutomationRunToCsv,
  getProjectConfiguredEnvironments,
} from '../utils/automationWorkspace';
import { slugifyFilename, triggerFileDownload } from '../utils/exportSuite';

interface AutomationRunnerReportsPanelProps {
  mode: 'execute' | 'self-healing';
  project: QAProject;
  workspace: ProjectAutomationWorkspace;
  onUpdateWorkspace: (updater: (ws: ProjectAutomationWorkspace) => ProjectAutomationWorkspace) => void;
  onApplyHealPatchToFile: (event: SelfHealEvent) => void;
  onRecordRunActivity: (run: AutomationRunRecord) => void;
}

const BROWSERS: AutomationBrowser[] = ['Chromium', 'Firefox', 'WebKit'];

export function AutomationRunnerReportsPanel({
  mode,
  project,
  workspace,
  onUpdateWorkspace,
  onApplyHealPatchToFile,
  onRecordRunActivity,
}: AutomationRunnerReportsPanelProps) {
  const projectEnvironments = useMemo(
    () => getProjectConfiguredEnvironments(project),
    [project],
  );
  const activeEnv =
    projectEnvironments.find((e) => e.id === workspace.activeEnvironmentId) ??
    projectEnvironments[0];

  const [selectedEnvId, setSelectedEnvId] = useState(activeEnv?.id ?? '');
  const [selectedBrowser, setSelectedBrowser] = useState<AutomationBrowser>(
    activeEnv?.browser ?? 'Chromium',
  );
  const [headless, setHeadless] = useState<boolean>(activeEnv?.headless ?? true);
  const [buildVersion, setBuildVersion] = useState(`${project.releaseVersion}-rc3`);
  const [editingHealId, setEditingHealId] = useState<string | null>(null);
  const [healDraft, setHealDraft] = useState<{
    brokenSelector: string;
    healedSelector: string;
    filePath: string;
    rootCause: string;
  } | null>(null);
  const [confirmDeleteHealId, setConfirmDeleteHealId] = useState<string | null>(null);
  const [confirmDeleteRunId, setConfirmDeleteRunId] = useState<string | null>(null);
  const [selfHealingEnabled, setSelfHealingEnabled] = useState<boolean>(workspace.autoSelfHeal);
  const [simulateDrift, setSimulateDrift] = useState<boolean>(false);

  const [isRunning, setIsRunning] = useState(false);
  const [isExportingZip, setIsExportingZip] = useState(false);
  const [showImportDrawer, setShowImportDrawer] = useState(false);
  const [importText, setImportText] = useState('');
  const [importFileName, setImportFileName] = useState('results.json');
  const [isImporting, setIsImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [liveLog, setLiveLog] = useState<string[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(workspace.runs[0]?.id ?? null);

  // Interactive AI Self-Healing Doctor form
  const [brokenSelector, setBrokenSelector] = useState('#btn-login-submit');
  const [stepDesc, setStepDesc] = useState('Click primary Sign In submit button');
  const [targetFilePath, setTargetFilePath] = useState(
    workspace.files.find((f) => f.kind === 'page-object')?.path ?? 'pages/auth.page.ts',
  );
  const [domSnippet, setDomSnippet] = useState(
    `<form id="auth-form">\n  <input name="email" data-testid="auth-email-input" type="email" />\n  <button type="submit" data-testid="auth-submit-btn" aria-label="Sign In">Sign In</button>\n</form>`,
  );
  const [isDiagnosing, setIsDiagnosing] = useState(false);
  const [healError, setHealError] = useState<string | null>(null);
  const [diagnosisResult, setDiagnosisResult] = useState<SelfHealLocatorResponse | null>(null);

  const chosenEnv =
    projectEnvironments.find((e) => e.id === selectedEnvId) ?? projectEnvironments[0];

  const allScenarios = useMemo(() => {
    const specFiles = workspace.files.filter((f) => f.kind === 'spec');
    return project.suites.flatMap((suite) => {
      const matchingSpec =
        specFiles.find((f) => f.moduleName === suite.suiteTitle) ?? specFiles[0];
      return suite.testCases.map((tc) => ({
        testCaseId: tc.id,
        title: tc.title,
        category: tc.category,
        moduleName: suite.suiteTitle,
        filePath: matchingSpec?.path ?? 'specs/suite.spec.ts',
      }));
    });
  }, [project.suites, workspace.files]);

  const selectedRun =
    workspace.runs.find((r) => r.id === selectedRunId) ?? workspace.runs[0] ?? null;

  const handleExecuteSuite = async () => {
    if (isRunning || allScenarios.length === 0 || !chosenEnv) return;
    setIsRunning(true);
    setLiveLog([
      `Initializing ${AUTOMATION_FRAMEWORK_META[workspace.framework].label} runner...`,
      `Target Environment: ${chosenEnv.name} (${chosenEnv.baseUrl})`,
      `Browser: ${selectedBrowser} · Viewport: ${chosenEnv.viewport} · Mode: ${headless ? 'Headless' : 'Headed'}`,
      `AI Self-Healing: ${selfHealingEnabled ? 'Enabled' : 'Disabled'}`,
    ]);

    const startedAt = new Date().toISOString();
    const runNum = workspace.runs.length + 1;
    const runId = `AR-${String(runNum).padStart(3, '0')}`;
    const results: AutomationScenarioResult[] = [];
    const newHealEvents: SelfHealEvent[] = [];

    for (let i = 0; i < allScenarios.length; i += 1) {
      const sc = allScenarios[i];
      await new Promise((resolve) => setTimeout(resolve, 260));
      const durationMs = 1800 + ((i * 743) % 4100);

      // Simulate realistic locator drift on the 2nd scenario when enabled so user can verify Self-Healing end-to-end
      if (simulateDrift && i === 1) {
        if (selfHealingEnabled) {
          const healId = `heal-${Date.now()}-${i}`;
          const healEvent: SelfHealEvent = {
            id: healId,
            runId,
            testCaseId: sc.testCaseId,
            filePath:
              workspace.files.find((f) => f.kind === 'page-object')?.path ?? sc.filePath,
            stepDescription: `Locate primary submit action in "${sc.title}"`,
            brokenSelector: '#legacy-submit-cta',
            healedSelector: '[data-testid="auth-submit-btn"]',
            fallbackSelectors: ['button[type="submit"]', 'role=button[name="Sign In"]'],
            confidence: 95,
            rootCause: `DOM drift detected on ${chosenEnv.name}: legacy ID "#legacy-submit-cta" replaced by semantic data-testid attribute.`,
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
            durationMs: durationMs + 640,
            healedEventId: healId,
            logs: [
              `[${chosenEnv.name}] Running ${sc.testCaseId}: ${sc.title}`,
              'Primary selector "#legacy-submit-cta" timed out after 3000ms.',
              'Self-Healing Engine resolved resilient match [data-testid="auth-submit-btn"] (95% confidence).',
              'Scenario completed and passed after auto-heal.',
            ],
          });
          setLiveLog((prev) => [
            ...prev,
            `[HEALED] ${sc.testCaseId} (${durationMs + 640}ms) — Auto-healed selector -> [data-testid="auth-submit-btn"]`,
          ]);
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
              `[${chosenEnv.name}] Running ${sc.testCaseId}: ${sc.title}`,
              'Error: Timeout waiting for selector "#legacy-submit-cta".',
            ],
          });
          setLiveLog((prev) => [
            ...prev,
            `[FAIL] ${sc.testCaseId} (${durationMs}ms) — Selector "#legacy-submit-cta" not found`,
          ]);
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
          `[${chosenEnv.name}] ${chosenEnv.baseUrl} — ${sc.testCaseId} passed in ${durationMs}ms`,
        ],
      });
      setLiveLog((prev) => [...prev, `[PASS] ${sc.testCaseId} (${durationMs}ms) — ${sc.title}`]);
    }

    const completedAt = new Date().toISOString();
    const totalDurationMs = results.reduce((sum, r) => sum + r.durationMs, 0);
    const runRecord: AutomationRunRecord = {
      id: runId,
      name: `${chosenEnv.name} ${selectedBrowser} Suite (${buildVersion})`,
      framework: workspace.framework,
      environmentName: chosenEnv.name,
      baseUrl: chosenEnv.baseUrl,
      browser: selectedBrowser,
      viewport: chosenEnv.viewport,
      headless,
      buildVersion: buildVersion.trim() || project.releaseVersion,
      triggeredBy: 'QA Engineer (Simulated)',
      selfHealingEnabled,
      executionMode: 'simulated',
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
    setLiveLog((prev) => [
      ...prev,
      `Completed simulated ${runId}: ${runRecord.passed} Pass · ${runRecord.healed} Healed · ${runRecord.failed} Fail (${(totalDurationMs / 1000).toFixed(1)}s)`,
    ]);
    setIsRunning(false);
  };

  const handleExportStandaloneZip = async () => {
    if (workspace.files.length === 0) return;
    setIsExportingZip(true);
    setImportError(null);
    try {
      const zipName = await downloadPlaywrightZip({
        projectKey: project.key,
        framework: workspace.framework,
        files: workspace.files.map((f) => ({ path: f.path, content: f.content })),
        includeCiWorkflow: true,
      });
      setLiveLog((prev) => [...prev, `Exported standalone framework archive: ${zipName}`]);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Unable to export framework ZIP.');
    } finally {
      setIsExportingZip(false);
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportFileName(file.name);
    const text = await file.text();
    setImportText(text);
    setImportError(null);
  };

  const handleImportReportSubmit = async () => {
    if (!importText.trim()) {
      setImportError('Upload or paste a Playwright JSON, JUnit XML, or TRX XML report.');
      return;
    }
    setIsImporting(true);
    setImportError(null);
    try {
      const parsed = await importAutomationReport({
        rawContent: importText,
        format: 'auto',
        fileName: importFileName,
      });
      const now = new Date().toISOString();
      const runNum = workspace.runs.length + 1;
      const runId = `AR-${String(runNum).padStart(3, '0')}`;
      const results: AutomationScenarioResult[] = parsed.results.map((r, idx) => ({
        testCaseId: `IMP-${String(idx + 1).padStart(3, '0')}`,
        title: r.title,
        moduleName: r.file || 'Imported Suite',
        filePath: r.file || importFileName,
        status: r.status,
        durationMs: r.durationMs,
        ...(r.errorMessage ? { errorMessage: r.errorMessage } : {}),
        logs: [
          `Imported from ${importFileName} (${parsed.reportFormat})`,
          ...(r.errorMessage ? [r.errorMessage] : []),
        ],
      }));
      const runRecord: AutomationRunRecord = {
        id: runId,
        name: `Imported Report · ${importFileName}`,
        framework: workspace.framework,
        environmentName: chosenEnv?.name ?? 'CI',
        baseUrl: chosenEnv?.baseUrl ?? '',
        browser: selectedBrowser,
        viewport: chosenEnv?.viewport ?? '1440x900',
        headless: true,
        buildVersion: buildVersion.trim() || project.releaseVersion,
        triggeredBy: 'CI / Local Report Import',
        selfHealingEnabled: false,
        executionMode: 'real-ci-import',
        reportFormat: parsed.reportFormat,
        startedAt: now,
        completedAt: now,
        totalDurationMs: parsed.totalDurationMs,
        passed: parsed.passed,
        failed: parsed.failed,
        healed: 0,
        skipped: parsed.skipped,
        results,
      };
      onUpdateWorkspace((ws) => ({
        ...ws,
        updatedAt: now,
        runs: [runRecord, ...ws.runs],
      }));
      onRecordRunActivity(runRecord);
      setSelectedRunId(runRecord.id);
      setLiveLog((prev) => [
        ...prev,
        `Imported real ${parsed.reportFormat} report (${runId}): ${parsed.passed} Pass · ${parsed.failed} Fail · ${parsed.skipped} Skipped`,
      ]);
      setImportText('');
      setShowImportDrawer(false);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Unable to import report.');
    } finally {
      setIsImporting(false);
    }
  };

  const handleDiagnoseLocator = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsDiagnosing(true);
    setHealError(null);
    setDiagnosisResult(null);

    try {
      const result = await diagnoseAndHealLocator({
        framework: workspace.framework,
        brokenSelector,
        stepDescription: stepDesc,
        domSnippet,
        filePath: targetFilePath,
        knowledgeBaseContext: formatKnowledgeBaseContext(project),
      });
      setDiagnosisResult(result);

      const newEvent: SelfHealEvent = {
        id: `heal-${Date.now()}`,
        testCaseId: 'AI-DIAG',
        filePath: targetFilePath,
        stepDescription: stepDesc,
        brokenSelector: brokenSelector.trim(),
        healedSelector: result.healedSelector,
        fallbackSelectors: result.fallbackSelectors,
        confidence: result.confidence,
        rootCause: result.rootCause,
        domSnippet,
        status: 'Pending',
        createdAt: new Date().toISOString(),
      };

      onUpdateWorkspace((ws) => ({
        ...ws,
        updatedAt: new Date().toISOString(),
        healEvents: [newEvent, ...ws.healEvents],
      }));
    } catch (err) {
      setHealError(err instanceof Error ? err.message : 'Unable to diagnose locator.');
    } finally {
      setIsDiagnosing(false);
    }
  };

  if (mode === 'self-healing') {
    const pendingCount = workspace.healEvents.filter((h) => h.status === 'Pending').length;
    const appliedCount = workspace.healEvents.filter((h) => h.status === 'Applied').length;

    return (
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: AI Self-Healing Locator Doctor */}
        <form
          onSubmit={handleDiagnoseLocator}
          className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 space-y-4"
        >
          <div>
            <div className="flex items-center gap-2">
              <Wrench className="h-4 w-4 text-blue-700" />
              <h2 className="font-display text-sm font-semibold text-slate-900">
                AI Self-Healing Locator Doctor
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Paste a failing selector and the updated DOM snippet. Gemini diagnoses why it broke and generates a resilient replacement.
            </p>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">Broken Selector</label>
            <input
              type="text"
              value={brokenSelector}
              onChange={(e) => setBrokenSelector(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 font-mono text-xs text-slate-900"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700">Target File</label>
              <select
                value={targetFilePath}
                onChange={(e) => setTargetFilePath(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
              >
                {workspace.files.map((f) => (
                  <option key={f.path} value={f.path}>
                    {f.path}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Step Intent</label>
              <input
                type="text"
                value={stepDesc}
                onChange={(e) => setStepDesc(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">
              Updated DOM / HTML Snippet
            </label>
            <textarea
              rows={5}
              value={domSnippet}
              onChange={(e) => setDomSnippet(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900"
            />
          </div>

          {healError && (
            <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{healError}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={isDiagnosing}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50"
          >
            {isDiagnosing ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Analyzing DOM Drift...</span>
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" />
                <span>Diagnose & Generate Healed Locator</span>
              </>
            )}
          </button>

          {diagnosisResult && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-emerald-900">Healed Selector Ready</span>
                <span className="font-mono font-semibold text-emerald-700">
                  {diagnosisResult.confidence}% confidence
                </span>
              </div>
              <div className="font-mono text-xs text-slate-900 bg-white rounded border border-emerald-200 px-2.5 py-1.5">
                {diagnosisResult.healedSelector}
              </div>
              <p className="text-[11px] text-slate-700">{diagnosisResult.rootCause}</p>
              {diagnosisResult.suggestedCodeSnippet && (
                <pre className="overflow-x-auto rounded bg-slate-950 p-2 font-mono text-[11px] text-slate-100">
                  <code>{diagnosisResult.suggestedCodeSnippet}</code>
                </pre>
              )}
            </div>
          )}
        </form>

        {/* Right: Self-Healing History & Patch Queue */}
        <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-700" />
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Self-Healing Locator Registry
              </h2>
            </div>
            <div className="font-mono text-xs tabular-nums text-slate-500">
              <span className="text-amber-700 font-medium">{pendingCount} Pending</span>
              {' · '}
              <span className="text-emerald-700 font-medium">{appliedCount} Applied</span>
            </div>
          </div>

          {workspace.healEvents.length === 0 ? (
            <div className="px-6 py-12 text-center text-xs text-slate-500">
              No self-healing events recorded yet. Run an automation suite with Self-Healing enabled or diagnose a broken selector on the left.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {workspace.healEvents.map((ev) => (
                <div key={ev.id} className="px-5 py-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-mono font-semibold text-slate-900">
                        {ev.testCaseId}
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="font-mono text-[11px] text-slate-500">{ev.filePath}</span>
                      <span className="text-slate-300">·</span>
                      <span className="font-mono text-[11px] text-emerald-700 font-medium">
                        {ev.confidence}% match
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`text-xs font-semibold ${
                          ev.status === 'Applied'
                            ? 'text-emerald-700'
                            : ev.status === 'Dismissed'
                              ? 'text-slate-400'
                              : 'text-amber-700'
                        }`}
                      >
                        {ev.status}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingHealId(ev.id);
                          setHealDraft({
                            brokenSelector: ev.brokenSelector,
                            healedSelector: ev.healedSelector,
                            filePath: ev.filePath,
                            rootCause: ev.rootCause,
                          });
                          setConfirmDeleteHealId(null);
                        }}
                        aria-label={`Edit self-heal event ${ev.testCaseId}`}
                        title="Edit locator patch details"
                        className="inline-flex h-6 w-6 items-center justify-center rounded border border-slate-200 text-slate-500 hover:bg-slate-50 hover:text-blue-700"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      {confirmDeleteHealId === ev.id ? (
                        <span className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              onUpdateWorkspace((ws) => ({
                                ...ws,
                                updatedAt: new Date().toISOString(),
                                healEvents: ws.healEvents.filter((h) => h.id !== ev.id),
                              }));
                              setConfirmDeleteHealId(null);
                            }}
                            className="rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-medium text-white hover:bg-red-700"
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteHealId(null)}
                            className="rounded border border-slate-200 px-1.5 py-0.5 text-[10px] text-slate-600 hover:bg-slate-50"
                          >
                            No
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteHealId(ev.id)}
                          aria-label={`Delete self-heal event ${ev.testCaseId}`}
                          title="Delete self-heal event"
                          className="inline-flex h-6 w-6 items-center justify-center rounded border border-slate-200 text-slate-400 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  {editingHealId === ev.id && healDraft ? (
                    <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-3 space-y-2.5 text-xs">
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600">
                            Old / Broken Selector
                          </label>
                          <input
                            type="text"
                            value={healDraft.brokenSelector}
                            onChange={(e) =>
                              setHealDraft({ ...healDraft, brokenSelector: e.target.value })
                            }
                            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1 font-mono text-[11px] text-slate-900"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600">
                            New / Healed Selector
                          </label>
                          <input
                            type="text"
                            value={healDraft.healedSelector}
                            onChange={(e) =>
                              setHealDraft({ ...healDraft, healedSelector: e.target.value })
                            }
                            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1 font-mono text-[11px] text-slate-900"
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600">
                            Target File Path
                          </label>
                          <input
                            type="text"
                            value={healDraft.filePath}
                            onChange={(e) =>
                              setHealDraft({ ...healDraft, filePath: e.target.value })
                            }
                            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1 font-mono text-[11px] text-slate-900"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600">
                            Root Cause / Notes
                          </label>
                          <input
                            type="text"
                            value={healDraft.rootCause}
                            onChange={(e) =>
                              setHealDraft({ ...healDraft, rootCause: e.target.value })
                            }
                            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] text-slate-900"
                          />
                        </div>
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingHealId(null);
                            setHealDraft(null);
                          }}
                          className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-50"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onUpdateWorkspace((ws) => ({
                              ...ws,
                              updatedAt: new Date().toISOString(),
                              healEvents: ws.healEvents.map((h) =>
                                h.id === ev.id
                                  ? {
                                      ...h,
                                      brokenSelector: healDraft.brokenSelector.trim() || h.brokenSelector,
                                      healedSelector: healDraft.healedSelector.trim() || h.healedSelector,
                                      filePath: healDraft.filePath.trim() || h.filePath,
                                      rootCause: healDraft.rootCause.trim() || h.rootCause,
                                    }
                                  : h,
                              ),
                            }));
                            setEditingHealId(null);
                            setHealDraft(null);
                          }}
                          className="rounded-md bg-blue-700 px-3 py-1 text-xs font-medium text-white hover:bg-blue-800"
                        >
                          Save Changes
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <p className="text-xs text-slate-700">{ev.rootCause}</p>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 font-mono text-[11px]">
                        <div className="rounded border border-red-200 bg-red-50/50 px-2.5 py-1.5 text-red-800">
                          <span className="text-red-500">Old:</span> {ev.brokenSelector}
                        </div>
                        <div className="rounded border border-emerald-200 bg-emerald-50/50 px-2.5 py-1.5 text-emerald-800">
                          <span className="text-emerald-600">New:</span> {ev.healedSelector}
                        </div>
                      </div>
                    </>
                  )}

                  {ev.status === 'Pending' && editingHealId !== ev.id && (
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => onApplyHealPatchToFile(ev)}
                        className="inline-flex items-center gap-1 rounded-md bg-blue-700 px-3 py-1 text-xs font-medium text-white hover:bg-blue-800"
                      >
                        <Check className="h-3 w-3" />
                        <span>Apply Patch to Code &amp; Sync VS Code</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateWorkspace((ws) => ({
                            ...ws,
                            healEvents: ws.healEvents.map((h) =>
                              h.id === ev.id ? { ...h, status: 'Dismissed' } : h,
                            ),
                          }))
                        }
                        className="rounded-md border border-slate-200 px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-50"
                      >
                        Dismiss
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  // Execute & Reports Mode
  return (
    <div className="space-y-6">
      {/* Execution Configuration Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-900">
              Execute &amp; Import Automation Reports
            </h2>
            <p className="text-xs text-slate-500">
              Export a standalone Playwright ZIP to run headless locally or in CI, then import{' '}
              <code className="font-mono text-slate-700">results.json</code> / JUnit XML / TRX for real results.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowImportDrawer((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Import Report</span>
            </button>
            <button
              type="button"
              disabled={isExportingZip || workspace.files.length === 0}
              onClick={handleExportStandaloneZip}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
            >
              {isExportingZip ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Package className="h-3.5 w-3.5" />
              )}
              <span>Export ZIP</span>
            </button>
            <button
              type="button"
              disabled={isRunning || allScenarios.length === 0}
              onClick={handleExecuteSuite}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
            >
              {isRunning ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Simulating ({allScenarios.length})...</span>
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" />
                  <span>Run Demo Simulation</span>
                </>
              )}
            </button>
          </div>
        </div>

        {showImportDrawer && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  Import Real Headless Report (Playwright JSON, JUnit XML, or .NET TRX)
                </div>
                <p className="text-[11px] text-slate-600">
                  Upload or paste the report emitted by your local or CI Playwright run to record real pass/fail results.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowImportDrawer(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
                <Upload className="h-3.5 w-3.5" />
                <span>Choose Report File</span>
                <input
                  type="file"
                  accept=".json,.xml,.trx,application/json,text/xml"
                  onChange={handleImportFile}
                  className="sr-only"
                />
              </label>
              <span className="font-mono text-[11px] text-slate-500">{importFileName}</span>
            </div>
            <textarea
              rows={5}
              value={importText}
              onChange={(e) => {
                setImportText(e.target.value);
                setImportError(null);
              }}
              placeholder="Paste contents of playwright-report/results.json, junit.xml, or TestResults/*.trx..."
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-[11px] text-slate-900"
            />
            {importError && (
              <div className="flex items-center gap-1.5 text-xs text-red-700">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span>{importError}</span>
              </div>
            )}
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowImportDrawer(false)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isImporting || !importText.trim()}
                onClick={handleImportReportSubmit}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50"
              >
                {isImporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                <span>Parse &amp; Save Run</span>
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="block text-[11px] font-medium text-slate-600">
              Target Environment
            </label>
            <select
              value={selectedEnvId}
              onChange={(e) => {
                setSelectedEnvId(e.target.value);
                const env = projectEnvironments.find((x) => x.id === e.target.value);
                if (env) {
                  setSelectedBrowser(env.browser);
                  setHeadless(env.headless);
                }
              }}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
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
            <label className="block text-[11px] font-medium text-slate-600">Browser Engine</label>
            <select
              value={selectedBrowser}
              onChange={(e) => setSelectedBrowser(e.target.value as AutomationBrowser)}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
            >
              {BROWSERS.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600">Build Version</label>
            <input
              type="text"
              value={buildVersion}
              onChange={(e) => setBuildVersion(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900"
            />
          </div>

          <div className="flex flex-col justify-end gap-1.5 text-xs">
            <label className="flex items-center gap-2 text-slate-700">
              <input
                type="checkbox"
                checked={selfHealingEnabled}
                onChange={(e) => setSelfHealingEnabled(e.target.checked)}
              />
              <span>AI Self-Healing Locators</span>
            </label>
            <label className="flex items-center gap-2 text-slate-600 text-[11px]">
              <input
                type="checkbox"
                checked={simulateDrift}
                onChange={(e) => setSimulateDrift(e.target.checked)}
              />
              <span>Simulate selector drift (demo)</span>
            </label>
          </div>
        </div>

        {liveLog.length > 0 && (
          <pre className="max-h-36 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-200">
            {liveLog.join('\n')}
          </pre>
        )}
      </div>

      {/* Automation Reports History & Detailed Run Report */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-4 rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 px-4 py-3 text-xs font-semibold text-slate-900">
            Execution Reports ({workspace.runs.length})
          </div>
          {workspace.runs.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-slate-500">
              No automation runs recorded yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto">
              {workspace.runs.map((run) => {
                const isSelected = selectedRun?.id === run.id;
                const isConfirming = confirmDeleteRunId === run.id;
                return (
                  <div
                    key={run.id}
                    className={`group flex items-start justify-between gap-2 px-4 py-3 transition-colors ${
                      isSelected ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedRunId(run.id);
                        setConfirmDeleteRunId(null);
                      }}
                      className="flex flex-1 flex-col text-left min-w-0"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-mono font-semibold text-slate-900">{run.id}</span>
                        <span className="font-mono text-[11px] text-slate-500">
                          {run.environmentName} · {run.browser}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-xs font-medium text-slate-800">
                        {run.name}
                      </div>
                      <div className="mt-1 font-mono text-[11px] tabular-nums">
                        <span className="text-emerald-700">{run.passed} Pass</span>
                        {' · '}
                        <span className="text-blue-700">{run.healed} Healed</span>
                        {' · '}
                        <span className="text-red-700">{run.failed} Fail</span>
                        <span className="text-slate-400">
                          {' · '}
                          {run.executionMode === 'real-ci-import'
                            ? 'CI Import'
                            : run.executionMode === 'real-local'
                              ? 'Local Run'
                              : 'Simulated'}
                        </span>
                      </div>
                    </button>

                    {isConfirming ? (
                      <div className="flex items-center gap-1 shrink-0 pt-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            const remaining = workspace.runs.filter((r) => r.id !== run.id);
                            onUpdateWorkspace((ws) => ({
                              ...ws,
                              updatedAt: new Date().toISOString(),
                              runs: ws.runs.filter((r) => r.id !== run.id),
                            }));
                            if (selectedRun?.id === run.id) {
                              setSelectedRunId(remaining[0]?.id ?? '');
                            }
                            setConfirmDeleteRunId(null);
                          }}
                          className="rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-medium text-white hover:bg-red-700"
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteRunId(null)}
                          className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] text-slate-600"
                        >
                          No
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteRunId(run.id)}
                        aria-label={`Delete report ${run.id}`}
                        title="Delete execution report"
                        className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-400 opacity-0 hover:bg-red-50 hover:text-red-700 group-hover:opacity-100"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-8 rounded-xl border border-slate-200 bg-white overflow-hidden">
          {!selectedRun ? (
            <div className="px-6 py-16 text-center text-xs text-slate-500">
              Select a run report on the left to view environment details and scenario traces.
            </div>
          ) : (
            <>
              <div className="border-b border-slate-200 px-5 py-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-sm font-bold text-slate-900">
                      {selectedRun.id} · {selectedRun.name}
                    </h3>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-slate-500">
                      <span className="font-semibold text-blue-700">
                        Env: {selectedRun.environmentName}
                      </span>
                      <span>·</span>
                      <span>{selectedRun.baseUrl}</span>
                      <span>·</span>
                      <span>
                        {selectedRun.browser} ({selectedRun.viewport})
                      </span>
                      <span>·</span>
                      <span>Build {selectedRun.buildVersion}</span>
                      <span>·</span>
                      <span>{(selectedRun.totalDurationMs / 1000).toFixed(1)}s</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      triggerFileDownload(
                        `${slugifyFilename(project.key + '-' + selectedRun.id)}-report.csv`,
                        exportAutomationRunToCsv(project, selectedRun),
                        'text/csv;charset=utf-8',
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Export CSV Report</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-4 font-mono text-xs tabular-nums">
                  <span className="text-emerald-700 font-semibold">
                    {selectedRun.passed} Passed
                  </span>
                  <span className="text-blue-700 font-semibold">
                    {selectedRun.healed} Self-Healed
                  </span>
                  <span className="text-red-700 font-semibold">{selectedRun.failed} Failed</span>
                  <span className="text-slate-500">
                    Self-Healing: {selectedRun.selfHealingEnabled ? 'ON' : 'OFF'}
                  </span>
                </div>
              </div>

              <div className="divide-y divide-slate-100 max-h-[380px] overflow-y-auto">
                {selectedRun.results.map((res, idx) => (
                  <div key={`${res.testCaseId}-${idx}`} className="px-5 py-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        {res.status === 'Pass' && (
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                        )}
                        {res.status === 'Healed' && (
                          <Wrench className="h-4 w-4 shrink-0 text-blue-700" />
                        )}
                        {res.status === 'Fail' && (
                          <XCircle className="h-4 w-4 shrink-0 text-red-600" />
                        )}
                        <span className="font-mono font-semibold text-slate-700">
                          {res.testCaseId}
                        </span>
                        <span className="truncate font-medium text-slate-900">{res.title}</span>
                      </div>
                      <div className="flex items-center gap-3 shrink-0 font-mono text-[11px] tabular-nums">
                        <span className="text-slate-400">{(res.durationMs / 1000).toFixed(2)}s</span>
                        <span
                          className={`font-semibold ${
                            res.status === 'Pass'
                              ? 'text-emerald-700'
                              : res.status === 'Healed'
                                ? 'text-blue-700'
                                : 'text-red-700'
                          }`}
                        >
                          {res.status}
                        </span>
                      </div>
                    </div>

                    {res.errorMessage && (
                      <div className="rounded border border-red-200 bg-red-50 px-2.5 py-1.5 font-mono text-[11px] text-red-800">
                        {res.errorMessage}
                      </div>
                    )}

                    <div className="pl-6 font-mono text-[11px] text-slate-500 space-y-0.5">
                      {res.logs.map((line, lIdx) => (
                        <div key={lIdx}>{line}</div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

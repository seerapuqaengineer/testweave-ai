import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Check,
  Circle,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  Globe,
  Layers,
  Loader2,
  Pencil,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  closeLiveRecorderSession,
  convertRecordedFlow,
  createLiveRecorderSession,
  fetchLiveRecorderSession,
  type FlowConvertResponse,
} from '../services/qaAgentApi';
import type {
  AutomationFrameworkFile,
  ProjectAutomationWorkspace,
  QAProject,
  RecordedActionType,
  RecordedFlow,
  RecordedStep,
  TestCase,
} from '../types/qa';
import { AUTOMATION_FRAMEWORK_META } from '../types/qa';
import { triggerFileDownload } from '../utils/exportSuite';
import {
  buildLiveCaptureLoaderSnippet,
  generateChromeExtensionInstallerScript,
  parseImportedRecording,
} from '../utils/noCodeRecorder';

interface PlayRecordPanelProps {
  project: QAProject;
  workspace: ProjectAutomationWorkspace;
  isBuildingFramework?: boolean;
  onUpdateWorkspace: (updater: (ws: ProjectAutomationWorkspace) => ProjectAutomationWorkspace) => void;
  onUpdateManualTestCase: (suiteId: string, updated: TestCase) => void;
  onSyncFrameworkFile: (file: AutomationFrameworkFile) => void;
  onBuildFrameworkFromFlows?: () => void;
}

type CaptureMode = 'live-website' | 'import' | 'sandbox';

const ACTION_OPTIONS: RecordedActionType[] = [
  'navigate',
  'click',
  'fill',
  'select',
  'check',
  'assert-text',
  'assert-url',
  'api-wait',
];

export function PlayRecordPanel({
  project,
  workspace,
  isBuildingFramework = false,
  onUpdateWorkspace,
  onUpdateManualTestCase,
  onSyncFrameworkFile,
  onBuildFrameworkFromFlows,
}: PlayRecordPanelProps) {
  const activeEnv =
    workspace.environments.find((e) => e.id === workspace.activeEnvironmentId) ??
    workspace.environments[0];

  const [captureMode, setCaptureMode] = useState<CaptureMode>('live-website');
  const [selectedFlowId, setSelectedFlowId] = useState<string | null>(
    workspace.recordedFlows[0]?.id ?? null,
  );
  const [isSandboxRecording, setIsSandboxRecording] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playingStepIdx, setPlayingStepIdx] = useState<number | null>(null);

  // Live Website Recording Session state
  const [targetWebsiteUrl, setTargetWebsiteUrl] = useState(
    activeEnv?.baseUrl ?? 'https://eventhub.rahulshettyacademy.com/login',
  );
  const [flowNameInput, setFlowNameInput] = useState('EventHub Practice Flow');

  useEffect(() => {
    if (activeEnv?.baseUrl) {
      setTargetWebsiteUrl(activeEnv.baseUrl);
    }
  }, [activeEnv?.id, activeEnv?.baseUrl]);
  const [liveSessionId, setLiveSessionId] = useState<string | null>(null);
  const [liveFlowId, setLiveFlowId] = useState<string | null>(null);
  const [isStartingSession, setIsStartingSession] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [copiedSessionId, setCopiedSessionId] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const seenStepIdsRef = useRef<Set<string>>(new Set());

  // Import Recording state (Chrome DevTools Recorder JSON / Playwright Codegen)
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);
  const importFileInputRef = useRef<HTMLInputElement | null>(null);

  // Target manual test case linking
  const allCases = useMemo(
    () =>
      project.suites.flatMap((suite) =>
        suite.testCases.map((tc) => ({
          suiteId: suite.id,
          suiteTitle: suite.suiteTitle,
          tc,
          refKey: `${suite.id}::${tc.id}`,
        })),
      ),
    [project.suites],
  );
  const [targetCaseRef, setTargetCaseRef] = useState<string>(allCases[0]?.refKey ?? '');

  // Built-in interactive capture sandbox state
  const [sandboxScreen, setSandboxScreen] = useState<'login' | 'mfa' | 'dashboard'>('login');
  const [sandboxEmail, setSandboxEmail] = useState('qa.lead@acme.io');
  const [sandboxPassword, setSandboxPassword] = useState('Valid#Password99');
  const [sandboxRemember, setSandboxRemember] = useState(true);
  const [sandboxTotp, setSandboxTotp] = useState('482910');

  // Inline Step Editor & Custom Step Composer
  const [editingStepId, setEditingStepId] = useState<string | null>(null);
  const [renamingFlow, setRenamingFlow] = useState(false);
  const [renameFlowDraft, setRenameFlowDraft] = useState('');
  const [confirmDeleteFlow, setConfirmDeleteFlow] = useState(false);
  const [editDraft, setEditDraft] = useState<{
    action: RecordedActionType;
    targetLabel: string;
    selector: string;
    value: string;
    expectedOutcome: string;
  } | null>(null);
  const [showCustomStepForm, setShowCustomStepForm] = useState(false);
  const [customAction, setCustomAction] = useState<RecordedActionType>('click');
  const [customLabel, setCustomLabel] = useState('');
  const [customSelector, setCustomSelector] = useState('');
  const [customValue, setCustomValue] = useState('');

  // AI Conversion state
  const [isConverting, setIsConverting] = useState(false);
  const [convertError, setConvertError] = useState<string | null>(null);
  const [convertedResult, setConvertedResult] = useState<FlowConvertResponse | null>(null);
  const [appliedManualNotice, setAppliedManualNotice] = useState<string | null>(null);
  const [appliedSpecNotice, setAppliedSpecNotice] = useState<string | null>(null);

  const activeFlow =
    workspace.recordedFlows.find((f) => f.id === selectedFlowId) ??
    workspace.recordedFlows[0] ??
    null;

  const studioOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://localhost:3000';

  const loaderSnippet = liveSessionId
    ? buildLiveCaptureLoaderSnippet(studioOrigin, liveSessionId)
    : '';

  // Poll active live recording session every 1.5s to stream captured steps from the user's real website
  useEffect(() => {
    if (!liveSessionId || !liveFlowId) return;
    let cancelled = false;

    const poll = async () => {
      try {
        const session = await fetchLiveRecorderSession(liveSessionId);
        if (cancelled) return;
        const freshSteps = session.steps.filter((s) => !seenStepIdsRef.current.has(s.id));
        if (freshSteps.length > 0) {
          freshSteps.forEach((s) => seenStepIdsRef.current.add(s.id));
          const now = new Date().toISOString();
          onUpdateWorkspace((ws) => ({
            ...ws,
            updatedAt: now,
            recordedFlows: ws.recordedFlows.map((f) =>
              f.id === liveFlowId
                ? { ...f, updatedAt: now, steps: [...f.steps, ...freshSteps] }
                : f,
            ),
          }));
        }
      } catch {
        // Ignore transient poll glitches
      }
    };

    const timer = window.setInterval(() => {
      void poll();
    }, 1500);
    void poll();

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [liveSessionId, liveFlowId, onUpdateWorkspace]);

  const handleStartLiveWebsiteSession = async () => {
    setIsStartingSession(true);
    setLiveError(null);
    try {
      const name =
        flowNameInput.trim() || `Website Flow #${workspace.recordedFlows.length + 1}`;
      const startUrl = targetWebsiteUrl.trim() || activeEnv?.baseUrl || 'https://staging.example.com';
      const session = await createLiveRecorderSession({ flowName: name, startUrl });
      seenStepIdsRef.current = new Set();

      const now = new Date().toISOString();
      const createdFlow: RecordedFlow = {
        id: `flow-${Date.now()}`,
        name: session.flowName,
        environmentName: activeEnv?.name ?? 'Staging',
        startUrl: session.startUrl,
        steps: [],
        createdAt: now,
        updatedAt: now,
      };
      onUpdateWorkspace((ws) => ({
        ...ws,
        updatedAt: now,
        recordedFlows: [createdFlow, ...ws.recordedFlows],
      }));
      setSelectedFlowId(createdFlow.id);
      setLiveFlowId(createdFlow.id);
      setLiveSessionId(session.sessionId);
      setConvertedResult(null);
    } catch (err) {
      setLiveError(
        err instanceof Error ? err.message : 'Unable to start live recording session.',
      );
    } finally {
      setIsStartingSession(false);
    }
  };

  const handleStopLiveWebsiteSession = async () => {
    if (liveSessionId) {
      try {
        await closeLiveRecorderSession(liveSessionId);
      } catch {
        // Ignore close errors
      }
    }
    setLiveSessionId(null);
    setLiveFlowId(null);
  };

  const handleDownloadChromeExtension = () => {
    const script = generateChromeExtensionInstallerScript(studioOrigin);
    triggerFileDownload(
      'install-chrome-recorder-extension.mjs',
      script,
      'application/javascript;charset=utf-8',
    );
  };

  const handleImportRecording = (raw: string) => {
    setImportError(null);
    setImportSuccess(null);
    try {
      const parsed = parseImportedRecording(
        raw,
        targetWebsiteUrl.trim() || activeEnv?.baseUrl || 'https://staging.example.com',
      );
      const now = new Date().toISOString();
      const newFlow: RecordedFlow = {
        id: `flow-${Date.now()}`,
        name:
          flowNameInput.trim() && flowNameInput.trim() !== 'End-to-End User Flow'
            ? flowNameInput.trim()
            : parsed.flowName,
        environmentName: activeEnv?.name ?? 'Staging',
        startUrl: parsed.startUrl,
        steps: parsed.steps,
        createdAt: now,
        updatedAt: now,
      };
      onUpdateWorkspace((ws) => ({
        ...ws,
        updatedAt: now,
        recordedFlows: [newFlow, ...ws.recordedFlows],
      }));
      setSelectedFlowId(newFlow.id);
      setConvertedResult(null);
      setImportText('');
      setImportSuccess(
        `Imported "${newFlow.name}" with ${parsed.steps.length} no-code steps (${parsed.sourceType.replace(/-/g, ' ')}).`,
      );
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Unable to parse recording.');
    }
  };

  const handleImportFileSelected = async (file: File) => {
    if (file.size > 2 * 1024 * 1024) {
      setImportError('Recording file is larger than 2 MB.');
      return;
    }
    try {
      const text = await file.text();
      handleImportRecording(text);
    } catch {
      setImportError('Unable to read the selected recording file.');
    }
  };

  const ensureActiveFlowAndAppendStep = (step: Omit<RecordedStep, 'id' | 'timestamp'>) => {
    const now = new Date().toISOString();
    const newStep: RecordedStep = {
      ...step,
      id: `rs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: now,
    };

    if (activeFlow) {
      onUpdateWorkspace((ws) => ({
        ...ws,
        updatedAt: now,
        recordedFlows: ws.recordedFlows.map((f) =>
          f.id === activeFlow.id
            ? { ...f, updatedAt: now, steps: [...f.steps, newStep] }
            : f,
        ),
      }));
      return;
    }

    const newFlow: RecordedFlow = {
      id: `flow-${Date.now()}`,
      name: flowNameInput.trim() || 'Recorded Flow',
      environmentName: activeEnv?.name ?? 'Staging',
      startUrl: `${activeEnv?.baseUrl ?? 'https://staging.example.com'}/login`,
      steps: [newStep],
      createdAt: now,
      updatedAt: now,
    };
    onUpdateWorkspace((ws) => ({
      ...ws,
      updatedAt: now,
      recordedFlows: [newFlow, ...ws.recordedFlows],
    }));
    setSelectedFlowId(newFlow.id);
  };

  const handleStartSandboxRecording = () => {
    const now = new Date().toISOString();
    const newFlow: RecordedFlow = {
      id: `flow-${Date.now()}`,
      name: flowNameInput.trim() || `Sandbox Recording #${workspace.recordedFlows.length + 1}`,
      environmentName: activeEnv?.name ?? 'Staging',
      startUrl: `${activeEnv?.baseUrl ?? 'https://staging.example.com'}/login`,
      steps: [
        {
          id: `rs-${Date.now()}`,
          action: 'navigate',
          targetLabel: 'Application Entry URL',
          selector: 'url:/login',
          fallbackSelectors: [],
          value: `${activeEnv?.baseUrl ?? 'https://staging.example.com'}/login`,
          expectedOutcome: `Opens application on ${activeEnv?.name ?? 'Staging'} environment.`,
          timestamp: now,
        },
      ],
      createdAt: now,
      updatedAt: now,
    };
    onUpdateWorkspace((ws) => ({
      ...ws,
      updatedAt: now,
      recordedFlows: [newFlow, ...ws.recordedFlows],
    }));
    setSelectedFlowId(newFlow.id);
    setSandboxScreen('login');
    setConvertedResult(null);
    setIsSandboxRecording(true);
  };

  const handlePlayFlow = async () => {
    if (!activeFlow || activeFlow.steps.length === 0 || isPlaying) return;
    setIsPlaying(true);
    setSandboxScreen('login');
    for (let i = 0; i < activeFlow.steps.length; i += 1) {
      setPlayingStepIdx(i);
      const step = activeFlow.steps[i];
      if (
        step.selector.includes('auth-submit') ||
        step.targetLabel.toLowerCase().includes('sign in')
      ) {
        setSandboxScreen('mfa');
      } else if (
        step.selector.includes('mfa-verify') ||
        step.targetLabel.toLowerCase().includes('verify')
      ) {
        setSandboxScreen('dashboard');
      }
      await new Promise((resolve) => setTimeout(resolve, 600));
    }
    setPlayingStepIdx(null);
    setIsPlaying(false);
  };

  const handleDeleteStep = (stepId: string) => {
    if (!activeFlow) return;
    const now = new Date().toISOString();
    onUpdateWorkspace((ws) => ({
      ...ws,
      updatedAt: now,
      recordedFlows: ws.recordedFlows.map((f) =>
        f.id === activeFlow.id
          ? { ...f, updatedAt: now, steps: f.steps.filter((s) => s.id !== stepId) }
          : f,
      ),
    }));
  };

  const handleMoveStep = (index: number, direction: -1 | 1) => {
    if (!activeFlow) return;
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= activeFlow.steps.length) return;
    const nextSteps = [...activeFlow.steps];
    const [moved] = nextSteps.splice(index, 1);
    nextSteps.splice(targetIdx, 0, moved);
    const now = new Date().toISOString();
    onUpdateWorkspace((ws) => ({
      ...ws,
      updatedAt: now,
      recordedFlows: ws.recordedFlows.map((f) =>
        f.id === activeFlow.id ? { ...f, updatedAt: now, steps: nextSteps } : f,
      ),
    }));
  };

  const handleSaveEditedStep = () => {
    if (!activeFlow || !editingStepId || !editDraft) return;
    const now = new Date().toISOString();
    onUpdateWorkspace((ws) => ({
      ...ws,
      updatedAt: now,
      recordedFlows: ws.recordedFlows.map((f) =>
        f.id === activeFlow.id
          ? {
              ...f,
              updatedAt: now,
              steps: f.steps.map((s) =>
                s.id === editingStepId
                  ? {
                      ...s,
                      action: editDraft.action,
                      targetLabel: editDraft.targetLabel.trim() || s.targetLabel,
                      selector: editDraft.selector.trim() || s.selector,
                      value: editDraft.value.trim() || undefined,
                      expectedOutcome: editDraft.expectedOutcome.trim() || s.expectedOutcome,
                    }
                  : s,
              ),
            }
          : f,
      ),
    }));
    setEditingStepId(null);
    setEditDraft(null);
  };

  const handleAddCustomStep = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customLabel.trim()) return;
    ensureActiveFlowAndAppendStep({
      action: customAction,
      targetLabel: customLabel.trim(),
      selector:
        customSelector.trim() ||
        `[data-testid="${customLabel.trim().toLowerCase().replace(/\s+/g, '-')}"]`,
      fallbackSelectors: [],
      value: customValue.trim() || undefined,
      expectedOutcome: `Verifies ${customLabel.trim()} responds cleanly.`,
    });
    setCustomLabel('');
    setCustomSelector('');
    setCustomValue('');
    setShowCustomStepForm(false);
  };

  const handleConvertFlow = async () => {
    if (!activeFlow || activeFlow.steps.length === 0) return;
    setIsConverting(true);
    setConvertError(null);
    setAppliedManualNotice(null);
    setAppliedSpecNotice(null);

    const linked = allCases.find((c) => c.refKey === targetCaseRef);
    try {
      const result = await convertRecordedFlow({
        flowName: activeFlow.name,
        framework: workspace.framework,
        startUrl: activeFlow.startUrl,
        existingTestCaseTitle: linked?.tc.title,
        steps: activeFlow.steps.map((s) => ({
          action: s.action,
          targetLabel: s.targetLabel,
          selector: s.selector,
          value: s.value,
          expectedOutcome: s.expectedOutcome,
        })),
      });
      setConvertedResult(result);
    } catch (err) {
      setConvertError(err instanceof Error ? err.message : 'Unable to convert recorded flow.');
    } finally {
      setIsConverting(false);
    }
  };

  const handleApplyToExistingManualCase = () => {
    if (!convertedResult) return;
    const linked = allCases.find((c) => c.refKey === targetCaseRef);
    if (!linked) return;

    onUpdateManualTestCase(linked.suiteId, {
      ...linked.tc,
      steps:
        convertedResult.manualSteps.length > 0 ? convertedResult.manualSteps : linked.tc.steps,
      expectedResults:
        convertedResult.expectedResults.length > 0
          ? convertedResult.expectedResults
          : linked.tc.expectedResults,
      testData: convertedResult.testData || linked.tc.testData,
    });
    setAppliedManualNotice(`Updated ${linked.tc.id} in "${linked.suiteTitle}".`);
  };

  const handleSaveConvertedSpec = () => {
    if (!convertedResult) return;
    const linked = allCases.find((c) => c.refKey === targetCaseRef);
    const now = new Date().toISOString();
    onSyncFrameworkFile({
      path: convertedResult.specFilePath,
      moduleName: linked?.suiteTitle ?? activeFlow?.name ?? 'Recorded Flows',
      kind: 'spec',
      language:
        workspace.framework === 'selenium-python'
          ? 'python'
          : workspace.framework === 'selenium-java'
            ? 'java'
            : 'typescript',
      content: convertedResult.specCode,
      linkedTestCaseIds: linked ? [linked.tc.id] : [],
      updatedAt: now,
    });
    setAppliedSpecNotice(`Saved ${convertedResult.specFilePath} into project framework.`);
  };

  const handleExportActiveFlowJson = () => {
    if (!activeFlow) return;
    triggerFileDownload(
      `${activeFlow.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'recorded-flow'}.json`,
      JSON.stringify(activeFlow, null, 2),
      'application/json;charset=utf-8',
    );
  };

  return (
    <div className="space-y-5">
      {/* Top No-Code Header & Capture Mode Switcher */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="No-Code Capture Method"
            className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs"
          >
            {(
              [
                { id: 'live-website', label: 'Live Website Recorder', icon: Radio },
                { id: 'import', label: 'Import Chrome / Playwright', icon: Upload },
                { id: 'sandbox', label: 'Demo Sandbox', icon: Globe },
              ] as const
            ).map((mode) => {
              const Icon = mode.icon;
              const active = captureMode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setCaptureMode(mode.id)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{mode.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-mono text-[11px] text-slate-500">
            Env: <strong className="text-slate-900">{activeEnv?.name ?? 'Staging'}</strong> ·{' '}
            {AUTOMATION_FRAMEWORK_META[workspace.framework].label}
          </span>
          {onBuildFrameworkFromFlows && workspace.recordedFlows.length > 0 && (
            <button
              type="button"
              disabled={isBuildingFramework}
              onClick={onBuildFrameworkFromFlows}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              {isBuildingFramework ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Building Framework...</span>
                </>
              ) : (
                <>
                  <Code2 className="h-3.5 w-3.5" />
                  <span>
                    Build Framework from {workspace.recordedFlows.length} Flow
                    {workspace.recordedFlows.length === 1 ? '' : 's'}
                  </span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Main Split: Left Capture Studio + Right No-Code Visual Flow Timeline */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Column: Selected Capture Mode */}
        <div className="lg:col-span-5 space-y-4">
          {captureMode === 'live-website' && (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-3">
                <div>
                  <h2 className="font-display text-sm font-semibold text-slate-900">
                    Record Any Live Website (No Code)
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Navigate your real website in any tab — every click, input, and assertion streams here live.
                  </p>
                </div>
                {liveSessionId && (
                  <span className="font-mono text-[11px] font-semibold text-red-700 whitespace-nowrap">
                    LIVE · Listening
                  </span>
                )}
              </div>

              <div className="p-4 space-y-4">
                {/* Flow Name & Target URL */}
                <div className="space-y-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600">
                      Flow Name
                    </label>
                    <input
                      type="text"
                      value={flowNameInput}
                      onChange={(e) => setFlowNameInput(e.target.value)}
                      placeholder="e.g. Checkout & Order Confirmation"
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between">
                      <label className="block text-[11px] font-medium text-slate-600">
                        Website URL to Record ({activeEnv?.name ?? 'Demo'})
                      </label>
                      {/^https?:\/\//i.test(targetWebsiteUrl.trim()) && (
                        <a
                          href={targetWebsiteUrl.trim()}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:underline"
                        >
                          <ExternalLink className="h-3 w-3" />
                          <span>Open Site</span>
                        </a>
                      )}
                    </div>
                    <input
                      type="url"
                      value={targetWebsiteUrl}
                      onChange={(e) => setTargetWebsiteUrl(e.target.value)}
                      placeholder="https://eventhub.rahulshettyacademy.com/login"
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>

                {liveError && (
                  <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{liveError}</span>
                  </div>
                )}

                {/* Start / Stop Live Session */}
                {!liveSessionId ? (
                  <button
                    type="button"
                    disabled={isStartingSession}
                    onClick={handleStartLiveWebsiteSession}
                    className="flex w-full items-center justify-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    {isStartingSession ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Starting Live Session...</span>
                      </>
                    ) : (
                      <>
                        <Circle className="h-3 w-3 fill-current" />
                        <span>Start Live Website Recording Session</span>
                      </>
                    )}
                  </button>
                ) : (
                  <div className="space-y-3 rounded-lg border border-blue-200 bg-blue-50/40 p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900">
                        Live Session Active
                      </span>
                      <button
                        type="button"
                        onClick={handleStopLiveWebsiteSession}
                        className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800"
                      >
                        <Square className="h-2.5 w-2.5 fill-current" />
                        <span>Stop Session</span>
                      </button>
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-[11px] text-slate-600">
                        <span>Session ID (paste into Chrome Recorder Extension)</span>
                        <button
                          type="button"
                          onClick={async () => {
                            await navigator.clipboard.writeText(liveSessionId);
                            setCopiedSessionId(true);
                            setTimeout(() => setCopiedSessionId(false), 1800);
                          }}
                          className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline"
                        >
                          {copiedSessionId ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-700" />
                              <span className="text-emerald-700">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              <span>Copy ID</span>
                            </>
                          )}
                        </button>
                      </div>
                      <div className="mt-1 rounded border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-800 truncate">
                        {liveSessionId}
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-[11px] text-slate-600">
                        <span>Zero-Install Instant Capture (DevTools Console)</span>
                        <button
                          type="button"
                          onClick={async () => {
                            await navigator.clipboard.writeText(loaderSnippet);
                            setCopiedSnippet(true);
                            setTimeout(() => setCopiedSnippet(false), 1800);
                          }}
                          className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline"
                        >
                          {copiedSnippet ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-700" />
                              <span className="text-emerald-700">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              <span>Copy Loader</span>
                            </>
                          )}
                        </button>
                      </div>
                      <pre className="mt-1 overflow-x-auto rounded bg-slate-950 p-2 font-mono text-[10px] text-slate-200">
                        <code>{loaderSnippet}</code>
                      </pre>
                    </div>
                  </div>
                )}

                {/* Guided 3-Step End-User Setup */}
                <div className="border-t border-slate-200 pt-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900">
                      End-User Chrome / Edge Recorder Extension
                    </span>
                    <button
                      type="button"
                      onClick={handleDownloadChromeExtension}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <Download className="h-3 w-3" />
                      <span>Download Extension</span>
                    </button>
                  </div>
                  <ol className="list-decimal pl-4 space-y-1 text-[11px] leading-relaxed text-slate-600">
                    <li>
                      Run{' '}
                      <code className="font-mono text-slate-800">
                        node install-chrome-recorder-extension.mjs
                      </code>{' '}
                      and load the created folder once in{' '}
                      <code className="font-mono text-slate-800">chrome://extensions</code>.
                    </li>
                    <li>
                      Open your website, click the extension icon, paste the{' '}
                      <strong>Live Session ID</strong>, and click <strong>Attach Recorder</strong>.
                    </li>
                    <li>
                      Browse normally or click <strong>Assert Text</strong> on the floating bar.
                      Steps stream straight into the right panel (passwords are auto-masked).
                    </li>
                  </ol>
                </div>
              </div>
            </div>
          )}

          {captureMode === 'import' && (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="border-b border-slate-200 bg-slate-50 px-4 py-3">
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Import Chrome DevTools Recorder or Playwright Flow
                </h2>
                <p className="text-[11px] text-slate-500">
                  Zero browser extensions needed: record any website using Chrome&apos;s built-in Recorder panel, export as JSON, and drop it here.
                </p>
              </div>

              <div className="p-4 space-y-3.5">
                <ol className="list-decimal pl-4 space-y-1 text-[11px] text-slate-600">
                  <li>
                    On your target website in Chrome, press <kbd className="font-mono">F12</kbd> and
                    open the <strong>Recorder</strong> tab.
                  </li>
                  <li>
                    Click <strong>Create a recording</strong>, walk through your scenario, then
                    click <strong>Export</strong> → <strong>JSON</strong>.
                  </li>
                  <li>
                    Upload the exported JSON below (or paste{' '}
                    <code className="font-mono">npx playwright codegen</code> output).
                  </li>
                </ol>

                <div>
                  <input
                    ref={importFileInputRef}
                    type="file"
                    accept=".json,.ts,.js,.txt"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleImportFileSelected(file);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => importFileInputRef.current?.click()}
                    className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50/70 px-4 py-4 text-xs font-medium text-slate-700 hover:border-blue-400 hover:bg-blue-50/40"
                  >
                    <Upload className="h-4 w-4 text-blue-700" />
                    <span>Upload Chrome Recorder JSON or Playwright File</span>
                  </button>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-600">
                    Or Paste Chrome Recorder JSON / Playwright Codegen Steps
                  </label>
                  <textarea
                    rows={6}
                    value={importText}
                    onChange={(e) => setImportText(e.target.value)}
                    placeholder={`{\n  "title": "Checkout Flow",\n  "steps": [{ "type": "navigate", "url": "https://..." }]\n}`}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-[11px] text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                {importError && (
                  <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{importError}</span>
                  </div>
                )}

                {importSuccess && (
                  <div className="flex items-center gap-2 text-xs font-medium text-emerald-700">
                    <Check className="h-3.5 w-3.5 shrink-0" />
                    <span>{importSuccess}</span>
                  </div>
                )}

                <button
                  type="button"
                  disabled={!importText.trim()}
                  onClick={() => handleImportRecording(importText)}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  <Layers className="h-3.5 w-3.5" />
                  <span>Parse &amp; Import as No-Code Flow</span>
                </button>
              </div>
            </div>
          )}

          {captureMode === 'sandbox' && (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs">
                <span className="font-semibold text-slate-900">Built-In Demo Capture Sandbox</span>
                {!isSandboxRecording ? (
                  <button
                    type="button"
                    onClick={handleStartSandboxRecording}
                    className="inline-flex items-center gap-1 rounded-md bg-red-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-red-700"
                  >
                    <Circle className="h-2.5 w-2.5 fill-current" />
                    <span>Start Sandbox Rec</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setIsSandboxRecording(false)}
                    className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800"
                  >
                    <Square className="h-2.5 w-2.5 fill-current" />
                    <span>Stop</span>
                  </button>
                )}
              </div>

              <div className="flex items-center justify-between border-b border-slate-100 bg-white px-4 py-2 font-mono text-[11px] text-slate-500">
                <span className="truncate">
                  {activeEnv?.baseUrl}/{sandboxScreen}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {(['login', 'mfa', 'dashboard'] as const).map((scr) => (
                    <button
                      key={scr}
                      type="button"
                      onClick={() => {
                        setSandboxScreen(scr);
                        if (isSandboxRecording) {
                          ensureActiveFlowAndAppendStep({
                            action: 'navigate',
                            targetLabel: `Navigate to /${scr}`,
                            selector: `url:/${scr}`,
                            fallbackSelectors: [],
                            value: `${activeEnv?.baseUrl}/${scr}`,
                            expectedOutcome: `Screen /${scr} loads without errors.`,
                          });
                        }
                      }}
                      className={`rounded px-1.5 py-0.5 capitalize ${
                        sandboxScreen === scr
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-500 hover:bg-slate-100'
                      }`}
                    >
                      {scr}
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-5">
                {sandboxScreen === 'login' && (
                  <div className="space-y-3">
                    <h3 className="font-display text-sm font-bold text-slate-900">
                      Sign In — {project.name}
                    </h3>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600">
                        Work Email
                      </label>
                      <input
                        type="email"
                        value={sandboxEmail}
                        onChange={(e) => setSandboxEmail(e.target.value)}
                        onBlur={() => {
                          if (isSandboxRecording) {
                            ensureActiveFlowAndAppendStep({
                              action: 'fill',
                              targetLabel: 'Email Input',
                              selector: '[data-testid="auth-email-input"]',
                              fallbackSelectors: ['input[name="email"]', 'input[type="email"]'],
                              value: sandboxEmail,
                              expectedOutcome: 'Email input stores normalized user email.',
                            });
                          }
                        }}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600">
                        Password
                      </label>
                      <input
                        type="password"
                        value={sandboxPassword}
                        onChange={(e) => setSandboxPassword(e.target.value)}
                        onBlur={() => {
                          if (isSandboxRecording) {
                            ensureActiveFlowAndAppendStep({
                              action: 'fill',
                              targetLabel: 'Password Input',
                              selector: '[data-testid="auth-password-input"]',
                              fallbackSelectors: [
                                'input[name="password"]',
                                'input[type="password"]',
                              ],
                              value: '********',
                              expectedOutcome: 'Password input masks entered credential.',
                            });
                          }
                        }}
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-900"
                      />
                    </div>
                    <label className="flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={sandboxRemember}
                        onChange={(e) => {
                          setSandboxRemember(e.target.checked);
                          if (isSandboxRecording) {
                            ensureActiveFlowAndAppendStep({
                              action: 'check',
                              targetLabel: 'Remember Device (30 days)',
                              selector: '[data-testid="remember-device-checkbox"]',
                              fallbackSelectors: ['input[name="rememberDevice"]'],
                              value: String(e.target.checked),
                              expectedOutcome: 'Toggles 30-day trusted device preference.',
                            });
                          }
                        }}
                      />
                      <span>Remember this device for 30 days</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        if (isSandboxRecording) {
                          ensureActiveFlowAndAppendStep({
                            action: 'click',
                            targetLabel: 'Sign In Submit Button',
                            selector: '[data-testid="auth-submit-btn"]',
                            fallbackSelectors: [
                              'button[type="submit"]',
                              'button:has-text("Sign In")',
                            ],
                            expectedOutcome: 'Submits credentials and opens MFA verification step.',
                          });
                        }
                        setSandboxScreen('mfa');
                      }}
                      className="w-full rounded-lg bg-blue-700 px-3 py-2 text-xs font-medium text-white hover:bg-blue-800"
                    >
                      Sign In
                    </button>
                  </div>
                )}

                {sandboxScreen === 'mfa' && (
                  <div className="space-y-3">
                    <h3 className="font-display text-sm font-bold text-slate-900">
                      Two-Factor Verification
                    </h3>
                    <input
                      type="text"
                      value={sandboxTotp}
                      onChange={(e) => setSandboxTotp(e.target.value)}
                      onBlur={() => {
                        if (isSandboxRecording) {
                          ensureActiveFlowAndAppendStep({
                            action: 'fill',
                            targetLabel: '6-Digit TOTP Input',
                            selector: '[data-testid="mfa-totp-input"]',
                            fallbackSelectors: ['input[name="totpCode"]'],
                            value: sandboxTotp,
                            expectedOutcome: 'Accepts 6-digit numeric authenticator code.',
                          });
                        }
                      }}
                      className="w-full rounded-md border border-slate-300 px-3 py-1.5 font-mono text-xs text-slate-900"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (isSandboxRecording) {
                            ensureActiveFlowAndAppendStep({
                              action: 'click',
                              targetLabel: 'Verify MFA Code Button',
                              selector: '[data-testid="mfa-verify-btn"]',
                              fallbackSelectors: ['button:has-text("Verify Code")'],
                              expectedOutcome: 'Verifies TOTP and establishes authenticated session.',
                            });
                          }
                          setSandboxScreen('dashboard');
                        }}
                        className="flex-1 rounded-lg bg-blue-700 px-3 py-2 text-xs font-medium text-white hover:bg-blue-800"
                      >
                        Verify Code
                      </button>
                      <button
                        type="button"
                        onClick={() => setSandboxScreen('login')}
                        className="rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-700 hover:bg-slate-50"
                      >
                        Back
                      </button>
                    </div>
                  </div>
                )}

                {sandboxScreen === 'dashboard' && (
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-emerald-700">
                      <Check className="h-4 w-4" />
                      <span className="text-sm font-semibold">Authenticated Session Active</span>
                    </div>
                    <p className="text-xs text-slate-600">
                      Signed in as <span className="font-mono">{sandboxEmail}</span>.
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          ensureActiveFlowAndAppendStep({
                            action: 'assert-text',
                            targetLabel: 'Authenticated Banner',
                            selector: '[data-testid="session-active-banner"]',
                            fallbackSelectors: ['h2:has-text("Authenticated Session Active")'],
                            value: 'Authenticated Session Active',
                            expectedOutcome: 'Dashboard renders authenticated session state.',
                          });
                        }}
                        className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100"
                      >
                        Capture Assertion Step
                      </button>
                      <button
                        type="button"
                        onClick={() => setSandboxScreen('login')}
                        className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50"
                      >
                        Restart
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right Column: Visual No-Code Flow Builder + AI Framework Sync */}
        <div className="lg:col-span-7 space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-slate-900">Recorded Flow</span>
                {workspace.recordedFlows.length > 0 && !renamingFlow && (
                  <select
                    value={activeFlow?.id ?? ''}
                    onChange={(e) => {
                      setSelectedFlowId(e.target.value);
                      setConvertedResult(null);
                      setEditingStepId(null);
                      setConfirmDeleteFlow(false);
                    }}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900"
                  >
                    {workspace.recordedFlows.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name} ({f.steps.length} steps)
                      </option>
                    ))}
                  </select>
                )}
                {activeFlow && renamingFlow && (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={renameFlowDraft}
                      onChange={(e) => setRenameFlowDraft(e.target.value)}
                      className="rounded-md border border-blue-400 bg-white px-2 py-1 text-xs text-slate-900 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const nextName = renameFlowDraft.trim();
                        if (!nextName) return;
                        onUpdateWorkspace((ws) => ({
                          ...ws,
                          updatedAt: new Date().toISOString(),
                          recordedFlows: ws.recordedFlows.map((f) =>
                            f.id === activeFlow.id
                              ? { ...f, name: nextName, updatedAt: new Date().toISOString() }
                              : f,
                          ),
                        }));
                        setRenamingFlow(false);
                      }}
                      className="rounded-md bg-blue-700 px-2 py-1 text-[11px] font-medium text-white hover:bg-blue-800"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setRenamingFlow(false)}
                      className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {activeFlow && !renamingFlow && (
                  <button
                    type="button"
                    onClick={() => {
                      setRenameFlowDraft(activeFlow.name);
                      setRenamingFlow(true);
                      setConfirmDeleteFlow(false);
                    }}
                    title="Rename recorded flow"
                    aria-label="Rename recorded flow"
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-600 hover:bg-slate-50"
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                )}
                {activeFlow &&
                  (confirmDeleteFlow ? (
                    <span className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          const remaining = workspace.recordedFlows.filter(
                            (f) => f.id !== activeFlow.id,
                          );
                          onUpdateWorkspace((ws) => ({
                            ...ws,
                            updatedAt: new Date().toISOString(),
                            recordedFlows: ws.recordedFlows.filter((f) => f.id !== activeFlow.id),
                          }));
                          setSelectedFlowId(remaining[0]?.id ?? '');
                          setConvertedResult(null);
                          setEditingStepId(null);
                          setConfirmDeleteFlow(false);
                        }}
                        className="rounded-md bg-red-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-red-700"
                      >
                        Delete Flow
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteFlow(false)}
                        className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteFlow(true)}
                      title="Delete recorded flow"
                      aria-label="Delete recorded flow"
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  ))}
                <button
                  type="button"
                  disabled={!activeFlow || activeFlow.steps.length === 0 || isPlaying}
                  onClick={handlePlayFlow}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                >
                  <Play className="h-3 w-3 text-emerald-700" />
                  <span>{isPlaying ? 'Playing...' : 'Play'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowCustomStepForm((prev) => !prev)}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Plus className="h-3 w-3" />
                  <span>Add Step</span>
                </button>
                {activeFlow && activeFlow.steps.length > 0 && (
                  <button
                    type="button"
                    onClick={handleExportActiveFlowJson}
                    aria-label="Export recorded flow JSON"
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-600 hover:bg-slate-50"
                  >
                    <Download className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>

            {showCustomStepForm && (
              <form
                onSubmit={handleAddCustomStep}
                className="border-b border-slate-200 bg-slate-50/70 px-4 py-3 space-y-2"
              >
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={customAction}
                    onChange={(e) => setCustomAction(e.target.value as RecordedActionType)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  >
                    {ACTION_OPTIONS.map((a) => (
                      <option key={a} value={a}>
                        {a}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    required
                    value={customLabel}
                    onChange={(e) => setCustomLabel(e.target.value)}
                    placeholder="Element label (e.g. Checkout Button)"
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={customSelector}
                    onChange={(e) => setCustomSelector(e.target.value)}
                    placeholder='Selector (optional) e.g. [data-testid="pay"]'
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
                  />
                  <input
                    type="text"
                    value={customValue}
                    onChange={(e) => setCustomValue(e.target.value)}
                    placeholder="Value or expected visible text..."
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCustomStepForm(false)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-600"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="rounded-md bg-blue-700 px-3 py-1 text-xs font-medium text-white hover:bg-blue-800"
                  >
                    Append Step
                  </button>
                </div>
              </form>
            )}

            {!activeFlow || activeFlow.steps.length === 0 ? (
              <div className="px-6 py-12 text-center text-xs text-slate-500">
                {liveSessionId
                  ? 'Listening for live browser events... Attach the recorder on your website tab and click or type to see steps stream in here.'
                  : 'Start a Live Website Recording, import a Chrome Recorder JSON file, or use the Demo Sandbox on the left.'}
              </div>
            ) : (
              <ol className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                {activeFlow.steps.map((step, idx) => {
                  const isPlayingNow = playingStepIdx === idx;
                  const isEditing = editingStepId === step.id && editDraft !== null;

                  if (isEditing && editDraft) {
                    return (
                      <li key={step.id} className="bg-blue-50/40 px-4 py-3 space-y-2 text-xs">
                        <div className="grid grid-cols-2 gap-2">
                          <select
                            value={editDraft.action}
                            onChange={(e) =>
                              setEditDraft({
                                ...editDraft,
                                action: e.target.value as RecordedActionType,
                              })
                            }
                            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                          >
                            {ACTION_OPTIONS.map((a) => (
                              <option key={a} value={a}>
                                {a}
                              </option>
                            ))}
                          </select>
                          <input
                            type="text"
                            value={editDraft.targetLabel}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, targetLabel: e.target.value })
                            }
                            placeholder="Element label"
                            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="text"
                            value={editDraft.selector}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, selector: e.target.value })
                            }
                            placeholder="Selector"
                            className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-[11px]"
                          />
                          <input
                            type="text"
                            value={editDraft.value}
                            onChange={(e) =>
                              setEditDraft({ ...editDraft, value: e.target.value })
                            }
                            placeholder="Value (optional)"
                            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                          />
                        </div>
                        <input
                          type="text"
                          value={editDraft.expectedOutcome}
                          onChange={(e) =>
                            setEditDraft({ ...editDraft, expectedOutcome: e.target.value })
                          }
                          placeholder="Expected outcome"
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                        />
                        <div className="flex justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingStepId(null);
                              setEditDraft(null);
                            }}
                            className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] text-slate-600"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={handleSaveEditedStep}
                            className="rounded bg-blue-700 px-2.5 py-1 text-[11px] font-medium text-white"
                          >
                            Save Step
                          </button>
                        </div>
                      </li>
                    );
                  }

                  return (
                    <li
                      key={step.id}
                      className={`flex items-start justify-between gap-3 px-4 py-2.5 text-xs transition-colors ${
                        isPlayingNow ? 'bg-blue-50/70' : 'hover:bg-slate-50/60'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span
                          className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded font-mono text-[11px] ${
                            isPlayingNow
                              ? 'bg-blue-700 text-white'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {idx + 1}
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono font-semibold uppercase text-blue-700">
                              {step.action}
                            </span>
                            <span className="font-medium text-slate-900">{step.targetLabel}</span>
                            {step.value && (
                              <span className="font-mono text-slate-600 truncate max-w-[200px]">
                                = &quot;{step.value}&quot;
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-slate-500 truncate">
                            {step.selector}
                            {step.fallbackSelectors.length > 0
                              ? ` · +${step.fallbackSelectors.length} self-heal fallbacks`
                              : ''}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMoveStep(idx, -1)}
                          aria-label={`Move step ${idx + 1} up`}
                          className="p-0.5 text-slate-400 hover:text-slate-700 disabled:opacity-30"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === activeFlow.steps.length - 1}
                          onClick={() => handleMoveStep(idx, 1)}
                          aria-label={`Move step ${idx + 1} down`}
                          className="p-0.5 text-slate-400 hover:text-slate-700 disabled:opacity-30"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingStepId(step.id);
                            setEditDraft({
                              action: step.action,
                              targetLabel: step.targetLabel,
                              selector: step.selector,
                              value: step.value ?? '',
                              expectedOutcome: step.expectedOutcome,
                            });
                          }}
                          aria-label={`Edit step ${idx + 1}`}
                          className="p-0.5 text-slate-400 hover:text-blue-700"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteStep(step.id)}
                          aria-label={`Remove step ${idx + 1}`}
                          className="p-0.5 text-slate-400 hover:text-red-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>

          {/* Convert No-Code Flow -> Manual Test Case & Automation Framework Spec */}
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="text-xs font-semibold text-slate-900">
                  Generate Automation Code &amp; Sync Manual Test Case
                </h3>
                <p className="text-[11px] text-slate-500">
                  Translate your no-code recorded steps into a runnable {AUTOMATION_FRAMEWORK_META[workspace.framework].label} spec and updated manual test case steps.
                </p>
              </div>
              <button
                type="button"
                disabled={!activeFlow || activeFlow.steps.length === 0 || isConverting}
                onClick={handleConvertFlow}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {isConverting ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Converting Flow...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Convert Recorded Flow</span>
                  </>
                )}
              </button>
            </div>

            {allCases.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <label htmlFor="target-manual-case" className="text-slate-600 font-medium">
                  Link to Manual Test Case:
                </label>
                <select
                  id="target-manual-case"
                  value={targetCaseRef}
                  onChange={(e) => setTargetCaseRef(e.target.value)}
                  className="flex-1 min-w-[220px] rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                >
                  {allCases.map((item) => (
                    <option key={item.refKey} value={item.refKey}>
                      {item.tc.id} · {item.tc.title} ({item.suiteTitle})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {convertError && (
              <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{convertError}</span>
              </div>
            )}

            {convertedResult && (
              <div className="space-y-3 border-t border-slate-200 pt-3">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-900">
                        Generated Manual Steps
                      </span>
                      <button
                        type="button"
                        disabled={!targetCaseRef}
                        onClick={handleApplyToExistingManualCase}
                        className="inline-flex items-center gap-1 font-medium text-[11px] text-blue-700 hover:underline disabled:opacity-40"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>Update Manual Case</span>
                      </button>
                    </div>
                    <ol className="list-decimal pl-4 space-y-1 text-xs text-slate-700">
                      {convertedResult.manualSteps.map((s, idx) => (
                        <li key={idx}>{s}</li>
                      ))}
                    </ol>
                    {appliedManualNotice && (
                      <div className="text-[11px] font-medium text-emerald-700">
                        {appliedManualNotice}
                      </div>
                    )}
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[11px] font-semibold text-slate-900 truncate">
                        {convertedResult.specFilePath}
                      </span>
                      <button
                        type="button"
                        onClick={handleSaveConvertedSpec}
                        className="inline-flex items-center gap-1 font-medium text-[11px] text-blue-700 hover:underline shrink-0"
                      >
                        <FileCode2 className="h-3 w-3" />
                        <span>Save to Framework</span>
                      </button>
                    </div>
                    <pre className="max-h-40 overflow-auto rounded bg-slate-950 p-2.5 font-mono text-[11px] text-slate-100">
                      <code>{convertedResult.specCode}</code>
                    </pre>
                    {appliedSpecNotice && (
                      <div className="text-[11px] font-medium text-emerald-700">
                        {appliedSpecNotice}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

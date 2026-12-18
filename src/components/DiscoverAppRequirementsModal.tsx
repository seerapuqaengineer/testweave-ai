import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Compass,
  ExternalLink,
  Globe,
  Loader2,
  Plus,
  Radio,
  Settings2,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  closeLiveRecorderSession,
  createLiveRecorderSession,
  discoverRequirementsFromApp,
  fetchLiveRecorderSession,
  type DiscoveredRequirementDraft,
  type LiveRecorderSessionStep,
} from '../services/qaAgentApi';
import type {
  ProjectAppDiscoveryState,
  ProjectEnvironmentConfig,
  ProjectRequirement,
  QAProject,
  RememberedDiscoveryRule,
  TestPriority,
} from '../types/qa';
import { getProjectConfiguredEnvironments } from '../utils/automationWorkspace';
import { AutonomousDiscoverPanel } from './AutonomousDiscoverPanel';

interface DiscoverAppRequirementsModalProps {
  project: QAProject;
  moduleOptions: string[];
  nextReqSequenceStart: number;
  onSaveRequirements: (
    requirements: ProjectRequirement[],
    options?: { alsoGenerateTestCases?: boolean; sourceLabel?: string },
  ) => void;
  onUpdateAppDiscovery: (nextState: ProjectAppDiscoveryState) => void;
  onSaveRememberedRuleToTestData: (rule: RememberedDiscoveryRule) => void;
  onOpenProjectEnvironments: () => void;
  onClose: () => void;
}

interface EditableDraft extends DiscoveredRequirementDraft {
  selected: boolean;
}

export function DiscoverAppRequirementsModal({
  project,
  moduleOptions,
  nextReqSequenceStart,
  onSaveRequirements,
  onUpdateAppDiscovery,
  onSaveRememberedRuleToTestData,
  onOpenProjectEnvironments,
  onClose,
}: DiscoverAppRequirementsModalProps) {
  const [discoverMode, setDiscoverMode] = useState<'autonomous' | 'guided'>('autonomous');
  // Only environments explicitly configured at the project level (QA, Dev, Live)
  const environments = useMemo<ProjectEnvironmentConfig[]>(
    () => getProjectConfiguredEnvironments(project),
    [project],
  );
  const hasConfiguredEnvironments = environments.length > 0;

  // Default to QA (primary execution target), then Dev, then Live
  const defaultEnv = useMemo<ProjectEnvironmentConfig | null>(() => {
    if (environments.length === 0) return null;
    const qaEnv = environments.find((e) => e.name === 'QA');
    if (qaEnv) return qaEnv;
    const devEnv = environments.find((e) => e.name === 'Dev');
    if (devEnv) return devEnv;
    return environments[0] ?? null;
  }, [environments]);

  const [selectedEnvId, setSelectedEnvId] = useState<string>(defaultEnv?.id ?? '');

  useEffect(() => {
    if (!environments.some((e) => e.id === selectedEnvId)) {
      setSelectedEnvId(defaultEnv?.id ?? '');
    }
  }, [environments, defaultEnv, selectedEnvId]);

  const activeEnv =
    environments.find((e) => e.id === selectedEnvId) ?? defaultEnv ?? null;

  const targetUrl = activeEnv?.baseUrl ?? '';
  const [captureAsRequirement, setCaptureAsRequirement] = useState(true);
  const [moduleName, setModuleName] = useState<string>(moduleOptions[0] || '');
  const [routePath, setRoutePath] = useState<string>('/');
  const [observedControls, setObservedControls] = useState('');
  const [observedValidations, setObservedValidations] = useState('');
  const [userNotes, setUserNotes] = useState('');

  // Live Playwright MCP / Browser capture session state
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionStarting, setSessionStarting] = useState(false);
  const [capturedSteps, setCapturedSteps] = useState<LiveRecorderSessionStep[]>([]);
  const [quickStepAction, setQuickStepAction] = useState<'navigate' | 'click' | 'fill' | 'assert-text'>('navigate');
  const [quickStepTarget, setQuickStepTarget] = useState('');
  const [quickStepOutcome, setQuickStepOutcome] = useState('');

  // Synthesis & Staging Review state
  const [isSynthesizing, setIsSynthesizing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sessionSummary, setSessionSummary] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<EditableDraft[]>([]);

  const isSafeMode = Boolean(
    activeEnv?.safeMode || activeEnv?.name === 'Live' || activeEnv?.name === 'Production',
  );

  const handleSelectEnv = (envId: string) => {
    setSelectedEnvId(envId);
  };

  // Poll live recorder session while active
  useEffect(() => {
    if (!sessionId) return;
    const timer = window.setInterval(async () => {
      try {
        const snapshot = await fetchLiveRecorderSession(sessionId);
        if (snapshot.steps.length > 0) {
          setCapturedSteps(snapshot.steps);
        }
      } catch {
        // Ignore transient poll errors
      }
    }, 2500);
    return () => window.clearInterval(timer);
  }, [sessionId]);

  // Cleanup active recorder session on unmount
  useEffect(() => {
    return () => {
      if (sessionId) {
        closeLiveRecorderSession(sessionId).catch(() => {});
      }
    };
  }, [sessionId]);

  const handleStartLiveSession = async () => {
    if (!hasConfiguredEnvironments || !activeEnv) {
      setError('Configure at least one environment URL in Project Settings before starting a live session.');
      return;
    }
    const cleanUrl = targetUrl.trim();
    if (!/^https?:\/\//i.test(cleanUrl)) {
      setError('Update the selected project environment with a valid http:// or https:// URL in Project Settings.');
      return;
    }
    setError(null);
    setSessionStarting(true);
    try {
      const created = await createLiveRecorderSession({
        flowName: `${project.key} Live Discovery (${activeEnv?.name ?? 'QA'})`,
        startUrl: cleanUrl,
      });
      setSessionId(created.sessionId);
      setCapturedSteps(
        created.steps.length > 0
          ? created.steps
          : [
              {
                id: `step-${Date.now()}`,
                action: 'navigate',
                targetLabel: `Open ${activeEnv?.name ?? 'App'} (${routePath || '/'})`,
                selector: cleanUrl,
                fallbackSelectors: [],
                expectedOutcome: isSafeMode
                  ? 'Page loads cleanly in read-only safe mode (no destructive actions).'
                  : 'Page renders interactive controls and initial view state.',
                timestamp: new Date().toISOString(),
              },
            ],
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to initialize live Playwright MCP session.',
      );
    } finally {
      setSessionStarting(false);
    }
  };

  const handleStopLiveSession = async () => {
    if (!sessionId) return;
    const closingId = sessionId;
    setSessionId(null);
    await closeLiveRecorderSession(closingId).catch(() => {});
  };

  const handleAddObservedStep = () => {
    if (!quickStepTarget.trim()) return;
    if (isSafeMode && (quickStepAction === 'fill' || quickStepAction === 'click')) {
      // Allow read-only inspection clicks, annotate safe mode
    }
    const step: LiveRecorderSessionStep = {
      id: `obs-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      action: quickStepAction,
      targetLabel: quickStepTarget.trim(),
      selector: routePath.trim() || '/',
      fallbackSelectors: [],
      expectedOutcome:
        quickStepOutcome.trim() ||
        (quickStepAction === 'navigate'
          ? `Route ${routePath || '/'} loads and renders primary UI controls.`
          : `Observed UI response for "${quickStepTarget.trim()}".`),
      timestamp: new Date().toISOString(),
    };
    setCapturedSteps((prev) => [...prev, step]);
    setQuickStepTarget('');
    setQuickStepOutcome('');
  };

  const handleSynthesize = async () => {
    if (!hasConfiguredEnvironments || !activeEnv) {
      setError('Configure a project environment URL in Project Settings before extracting requirements.');
      return;
    }
    setError(null);
    setIsSynthesizing(true);
    try {
      const response = await discoverRequirementsFromApp({
        projectName: project.name,
        environmentName: activeEnv.name,
        baseUrl: targetUrl.trim(),
        safeMode: isSafeMode,
        moduleName: moduleName.trim() || undefined,
        routePath: routePath.trim() || '/',
        observedControls: observedControls.trim() || undefined,
        observedValidations: observedValidations.trim() || undefined,
        userNotes: userNotes.trim() || undefined,
        recordedSteps: capturedSteps.map((s) => ({
          action: s.action,
          targetLabel: s.targetLabel,
          selector: s.selector,
          value: s.value,
          expectedOutcome: s.expectedOutcome,
        })),
      });
      setSessionSummary(response.sessionSummary);
      setDrafts(response.requirements.map((req) => ({ ...req, selected: true })));
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to synthesize draft requirements from observed session.',
      );
    } finally {
      setIsSynthesizing(false);
    }
  };

  const handleUpdateDraft = (index: number, patch: Partial<EditableDraft>) => {
    setDrafts((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  };

  const handleSaveSelected = () => {
    const selectedDrafts = drafts.filter((d) => d.selected && d.title.trim().length > 0);
    if (selectedDrafts.length === 0) return;
    const now = new Date().toISOString();
    const cleanBase = targetUrl.trim().replace(/\/$/, '');

    const created: ProjectRequirement[] = selectedDrafts.map((draft, idx) => {
      const reqId = `REQ-${String(nextReqSequenceStart + idx).padStart(3, '0')}`;
      const normalizedRoute = draft.routePath.startsWith('/')
        ? draft.routePath
        : `/${draft.routePath}`;
      const fullRouteUrl = cleanBase ? `${cleanBase}${normalizedRoute === '/' ? '' : normalizedRoute}` : undefined;

      return {
        id: reqId,
        title: draft.title.trim(),
        description: draft.description.trim(),
        acceptanceCriteria: draft.acceptanceCriteria.trim() || undefined,
        priority: draft.priority,
        moduleName: draft.moduleName.trim() || 'General',
        sourceType: 'discovered',
        sourceRef: `Live App · ${activeEnv?.name ?? 'QA'} (${normalizedRoute})`,
        sourceUrl: fullRouteUrl,
        routePath: normalizedRoute,
        reviewStatus: 'Draft · Observed',
        createdAt: now,
        updatedAt: now,
      };
    });

    if (sessionId) {
      closeLiveRecorderSession(sessionId).catch(() => {});
    }
    onSaveRequirements(created);
    onClose();
  };

  const selectedCount = drafts.filter((d) => d.selected).length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="discover-app-modal-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div>
            <div className="flex items-center gap-2">
              <Compass className="h-4 w-4 text-blue-700 shrink-0" />
              <h2
                id="discover-app-modal-title"
                className="font-display text-base font-bold text-slate-900"
              >
                Discover Requirements from Live App
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Let the autonomous Playwright MCP agent crawl routes, resilient locators, and flows
              with non-blocking questions — or capture guided session notes manually.
            </p>
            <div className="mt-3 inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setDiscoverMode('autonomous')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition-colors whitespace-nowrap ${
                  discoverMode === 'autonomous'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5 text-blue-700" />
                <span>Autonomous AI Discover</span>
              </button>
              <button
                type="button"
                onClick={() => setDiscoverMode('guided')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition-colors whitespace-nowrap ${
                  discoverMode === 'guided'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Radio className="h-3.5 w-3.5 text-slate-500" />
                <span>Guided / Manual Notes</span>
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {discoverMode === 'autonomous' ? (
            <AutonomousDiscoverPanel
              project={project}
              nextReqSequenceStart={nextReqSequenceStart}
              compact
              onUpdateAppDiscovery={onUpdateAppDiscovery}
              onSaveRememberedRuleToTestData={onSaveRememberedRuleToTestData}
              onPromoteRequirements={(reqs, options) => onSaveRequirements(reqs, options)}
              onOpenProjectEnvironments={onOpenProjectEnvironments}
              onCompleteAndClose={onClose}
            />
          ) : (
            <>
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Target Environment & Live Session Bar */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <Globe className="h-3.5 w-3.5 text-blue-700" />
                <span>Playwright MCP Live Browser Session</span>
              </div>

              {hasConfiguredEnvironments && (
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={captureAsRequirement}
                    onChange={(e) => setCaptureAsRequirement(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                  />
                  <span>Capture as Requirement</span>
                </label>
              )}
            </div>

            {!hasConfiguredEnvironments ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3.5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                      <AlertCircle className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                      <span>No project environments configured for {project.name}</span>
                    </div>
                    <p className="text-[11px] leading-relaxed text-amber-800/90">
                      Environment URLs (Dev, QA, or Live) are managed at the project level so
                      discovery and test execution always target the right application. Add an
                      environment URL in project settings to launch a live session.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenProjectEnvironments}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
                  >
                    <Settings2 className="h-3.5 w-3.5" />
                    <span>Configure Project Environments</span>
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-slate-600">
                      Environment
                    </label>
                    <select
                      value={activeEnv?.id ?? ''}
                      onChange={(e) => handleSelectEnv(e.target.value)}
                      disabled={Boolean(sessionId)}
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500"
                    >
                      {environments.map((env) => (
                        <option key={env.id} value={env.id}>
                          {env.name}
                          {env.safeMode ? ' (Safe)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="sm:col-span-6">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-[11px] font-semibold text-slate-600">
                        Project Environment URL
                      </label>
                      <button
                        type="button"
                        onClick={onOpenProjectEnvironments}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:text-blue-800 hover:underline whitespace-nowrap"
                      >
                        <Settings2 className="h-3 w-3" />
                        <span>Edit in Project Settings</span>
                      </button>
                    </div>
                    <input
                      type="url"
                      value={targetUrl}
                      readOnly
                      aria-label="Project Environment URL"
                      className="mt-1 w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-700 focus:outline-none"
                    />
                  </div>

                  <div className="sm:col-span-3 flex items-end">
                    {!sessionId ? (
                      <button
                        type="button"
                        onClick={handleStartLiveSession}
                        disabled={sessionStarting}
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                      >
                        {sessionStarting ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Radio className="h-3.5 w-3.5 text-emerald-400" />
                        )}
                        <span>{sessionStarting ? 'Connecting...' : 'Start Session'}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleStopLiveSession}
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
                      >
                        <Square className="h-3 w-3 fill-current" />
                        <span>Stop Session</span>
                      </button>
                    )}
                  </div>
                </div>

                {isSafeMode && (
                  <div className="flex items-start gap-2 rounded-md border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-800">
                    <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
                    <span>
                      <strong>Safe mode active ({activeEnv?.name}):</strong> Read-only / smoke
                      observation only. Destructive form submissions, test orders, and mutations are
                      blocked.
                    </span>
                  </div>
                )}

                {sessionId && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2.5 text-[11px] text-slate-600">
                    <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
                      <span className="h-2 w-2 rounded-full bg-emerald-600" />
                      <span>
                        Live capture active · Session{' '}
                        <span className="font-mono">{sessionId.slice(0, 8)}</span>
                        {captureAsRequirement ? ' · Recording as draft requirements' : ' · Paused'}
                      </span>
                    </span>
                    {/^https?:\/\//i.test(targetUrl.trim()) && (
                      <a
                        href={targetUrl.trim()}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline"
                      >
                        <span>Open Target App</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Observed Screen & Flow Capture Inputs */}
          <div className="space-y-3.5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Visited Route / Path
                </label>
                <input
                  type="text"
                  value={routePath}
                  onChange={(e) => setRoutePath(e.target.value)}
                  placeholder="/checkout/shipping"
                  className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Module / Feature Area
                </label>
                <input
                  type="text"
                  list="discover-module-options"
                  value={moduleName}
                  onChange={(e) => setModuleName(e.target.value)}
                  placeholder="e.g. Checkout & Billing"
                  className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
                <datalist id="discover-module-options">
                  {moduleOptions.map((mod) => (
                    <option key={mod} value={mod} />
                  ))}
                </datalist>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Observed UI Controls &amp; User Flow
                </label>
                <textarea
                  rows={3}
                  value={observedControls}
                  onChange={(e) => setObservedControls(e.target.value)}
                  placeholder="e.g. Shipping address form (Full Name, Street, Postal Code, Country dropdown), Express/Standard radio toggle, Continue to Payment button..."
                  className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Observed Validations, Errors &amp; Outcomes
                </label>
                <textarea
                  rows={3}
                  value={observedValidations}
                  onChange={(e) => setObservedValidations(e.target.value)}
                  placeholder="e.g. Empty postal code shows 'Enter a valid ZIP/postal code'; international countries disable Next-Day shipping; valid submit routes to /checkout/payment..."
                  className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>

            {/* Quick Interactive Step Logger */}
            <div className="rounded-lg border border-slate-200 p-3 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-700">
                  Captured Session Observations ({capturedSteps.length})
                </span>
                <span className="text-[11px] text-slate-500">
                  Log screens or interactions observed during walkthrough
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                <select
                  value={quickStepAction}
                  onChange={(e) =>
                    setQuickStepAction(
                      e.target.value as 'navigate' | 'click' | 'fill' | 'assert-text',
                    )
                  }
                  className="sm:col-span-3 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-700"
                >
                  <option value="navigate">Navigate Route</option>
                  <option value="click">Click Control</option>
                  <option value="fill">Inspect Input</option>
                  <option value="assert-text">Validation / State</option>
                </select>
                <input
                  type="text"
                  value={quickStepTarget}
                  onChange={(e) => setQuickStepTarget(e.target.value)}
                  placeholder="Control or screen (e.g. Submit Order button)"
                  className="sm:col-span-4 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                />
                <input
                  type="text"
                  value={quickStepOutcome}
                  onChange={(e) => setQuickStepOutcome(e.target.value)}
                  placeholder="Observed result or validation text"
                  className="sm:col-span-4 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900"
                />
                <button
                  type="button"
                  onClick={handleAddObservedStep}
                  disabled={!quickStepTarget.trim()}
                  className="sm:col-span-1 inline-flex items-center justify-center rounded-md border border-slate-300 bg-slate-50 px-2 py-1.5 text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                  aria-label="Add observed step"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>

              {capturedSteps.length > 0 && (
                <div className="divide-y divide-slate-100 rounded-md border border-slate-100 bg-slate-50/50 max-h-32 overflow-y-auto">
                  {capturedSteps.map((step, idx) => (
                    <div
                      key={step.id}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="min-w-0 truncate">
                        <span className="font-mono text-slate-400 mr-1.5">{idx + 1}.</span>
                        <span className="font-mono font-semibold text-blue-700 mr-1.5">
                          {step.action}
                        </span>
                        <span className="font-medium text-slate-800">{step.targetLabel}</span>
                        {step.expectedOutcome && (
                          <span className="text-slate-500"> — {step.expectedOutcome}</span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setCapturedSteps((prev) => prev.filter((s) => s.id !== step.id))
                        }
                        aria-label="Remove step"
                        className="text-slate-400 hover:text-red-700 shrink-0"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Additional Explorer Notes{' '}
                <span className="font-normal text-slate-400">(optional)</span>
              </label>
              <input
                type="text"
                value={userNotes}
                onChange={(e) => setUserNotes(e.target.value)}
                placeholder="Any observed quirks, roles tested, or suspected bugs to flag during review..."
                className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3">
              {!hasConfiguredEnvironments && (
                <span className="text-[11px] text-slate-500">
                  Configure a project environment URL above to extract live app requirements.
                </span>
              )}
              <button
                type="button"
                onClick={handleSynthesize}
                disabled={isSynthesizing || !hasConfiguredEnvironments}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap"
              >
                {isSynthesizing ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Converting Observations into Draft Requirements...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Extract Draft Requirements</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Staging Review: Draft (Observed) Requirement Cards */}
          {drafts.length > 0 && (
            <div className="space-y-3 border-t border-slate-200 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-semibold text-slate-900">
                    Review Observed Draft Requirements ({selectedCount}/{drafts.length})
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {sessionSummary ||
                      'Review and edit observed behavior before saving. Confirm intended business rules so existing UI bugs are not treated as expected results.'}
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                {drafts.map((draft, idx) => (
                  <div
                    key={idx}
                    className={`rounded-lg border p-4 space-y-2.5 transition-colors ${
                      draft.selected
                        ? 'border-blue-200 bg-blue-50/20'
                        : 'border-slate-200 bg-slate-50/60 opacity-65'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={draft.selected}
                          onChange={(e) => handleUpdateDraft(idx, { selected: e.target.checked })}
                          className="h-4 w-4 rounded border-slate-300 text-blue-700"
                        />
                        <span className="font-mono text-[11px] font-semibold text-blue-700">
                          REQ-{String(nextReqSequenceStart + idx).padStart(3, '0')}
                        </span>
                        <span className="text-[11px] font-medium text-amber-700">
                          Draft · Observed
                        </span>
                      </label>

                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={draft.routePath}
                          onChange={(e) => handleUpdateDraft(idx, { routePath: e.target.value })}
                          aria-label="Route path"
                          className="w-36 rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-[11px] text-slate-700"
                        />
                        <select
                          value={draft.priority}
                          onChange={(e) =>
                            handleUpdateDraft(idx, { priority: e.target.value as TestPriority })
                          }
                          aria-label="Priority"
                          className="rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-[11px] text-slate-700"
                        >
                          <option value="P0">P0</option>
                          <option value="P1">P1</option>
                          <option value="P2">P2</option>
                          <option value="P3">P3</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <input
                        type="text"
                        value={draft.title}
                        onChange={(e) => handleUpdateDraft(idx, { title: e.target.value })}
                        placeholder="Requirement title"
                        className="sm:col-span-2 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900"
                      />
                      <input
                        type="text"
                        value={draft.moduleName}
                        onChange={(e) => handleUpdateDraft(idx, { moduleName: e.target.value })}
                        placeholder="Module name"
                        className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
                      />
                    </div>

                    <textarea
                      rows={2}
                      value={draft.description}
                      onChange={(e) => handleUpdateDraft(idx, { description: e.target.value })}
                      placeholder="Observed behavior summary"
                      className="block w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
                    />

                    <div>
                      <label className="block text-[11px] font-medium text-slate-500">
                        Editable Draft Acceptance Criteria
                      </label>
                      <textarea
                        rows={3}
                        value={draft.acceptanceCriteria}
                        onChange={(e) =>
                          handleUpdateDraft(idx, { acceptanceCriteria: e.target.value })
                        }
                        className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-700"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-200 px-6 py-3.5">
          <span className="text-[11px] text-slate-500">
            Saved items are tagged <strong className="text-slate-700">Discovered · Live App</strong>{' '}
            in <strong className="text-slate-700">Draft · Observed</strong> state for review.
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              {discoverMode === 'autonomous' ? 'Close' : 'Cancel'}
            </button>
            {discoverMode === 'guided' && (
              <button
                type="button"
                disabled={selectedCount === 0}
                onClick={handleSaveSelected}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-45 whitespace-nowrap"
              >
                <Check className="h-3.5 w-3.5" />
                <span>
                  Save {selectedCount > 0 ? `${selectedCount} ` : ''}Draft{' '}
                  {selectedCount === 1 ? 'Requirement' : 'Requirements'}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

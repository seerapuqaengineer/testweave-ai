import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Bookmark,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Crosshair,
  Database,
  Download,
  ExternalLink,
  FileText,
  FolderGit2,
  Globe,
  HelpCircle,
  Layers,
  Loader2,
  Map as MapIcon,
  Plus,
  Puzzle,
  Radio,
  Sparkles,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react';
import {
  analyzeGuidedExploreCapture,
  closeLiveRecorderSession,
  createLiveRecorderSession,
  fetchLiveRecorderSession,
  synthesizeGuidedExploreArtifacts,
  type GuidedExploreAnalyzeResponse,
  type GuidedExploreDetectedField,
  type LiveRecorderSessionStep,
} from '../services/qaAgentApi';
import type {
  DiscoveredAppFlow,
  DiscoveredAppPage,
  DiscoveryAgentQuestion,
  GeneratedTestDataset,
  ProjectAppDiscoveryState,
  ProjectEnvironmentConfig,
  ProjectRequirement,
  QAProject,
  RememberedDiscoveryRule,
} from '../types/qa';
import {
  mergeDiscoveredFlows,
  mergeDiscoveredPages,
  mergeDiscoveryQuestions,
} from '../utils/appDiscovery';
import {
  buildChromeExtensionFiles,
  buildChromeExtensionInstallerScript,
  buildExploreBookmarkletHref,
  buildExploreConsoleSnippet,
  parsePlaywrightOrManualStepsToEvents,
} from '../utils/guidedExploreBridge';

type BridgeTab = 'bookmarklet' | 'extension' | 'console-import';
type ExploreStage = 'capture' | 'questions' | 'complete';

interface GuidedExplorePanelProps {
  project: QAProject;
  discoveryState: ProjectAppDiscoveryState;
  environments: ProjectEnvironmentConfig[];
  activeEnv: ProjectEnvironmentConfig | null;
  onSelectEnvId: (envId: string) => void;
  onOpenProjectEnvironments: () => void;
  onUpdateAppDiscovery: (nextState: ProjectAppDiscoveryState) => void;
  onSaveRememberedRuleToTestData: (rule: RememberedDiscoveryRule) => void;
  onSaveTestDataSet?: (dataset: GeneratedTestDataset) => void;
  onPromoteRequirements: (
    reqs: ProjectRequirement[],
    options?: { alsoGenerateTestCases?: boolean; sourceLabel?: string },
  ) => void;
  onSwitchTab: (tab: 'live' | 'repo' | 'map' | 'locators' | 'flows' | 'questions') => void;
  onJumpToRequirements: () => void;
  onJumpToCases: () => void;
  onJumpToTestData: () => void;
  onOpenAutomationStudio?: () => void;
}

function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function GuidedExplorePanel({
  project,
  discoveryState,
  environments,
  activeEnv,
  onSelectEnvId,
  onOpenProjectEnvironments,
  onUpdateAppDiscovery,
  onSaveRememberedRuleToTestData,
  onSaveTestDataSet,
  onPromoteRequirements,
  onSwitchTab,
  onJumpToRequirements,
  onJumpToCases,
  onJumpToTestData,
  onOpenAutomationStudio,
}: GuidedExplorePanelProps) {
  const [stage, setStage] = useState<ExploreStage>('capture');
  const [bridgeTab, setBridgeTab] = useState<BridgeTab>('bookmarklet');
  const [customUrl, setCustomUrl] = useState<string>(activeEnv?.baseUrl ?? '');
  const [focusNotes, setFocusNotes] = useState<string>('');

  // Keep customUrl synced when environment changes while no session is active
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [isPolling, setIsPolling] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [capturedEvents, setCapturedEvents] = useState<LiveRecorderSessionStep[]>([]);
  const [removedIds, setRemovedIds] = useState<Set<string>>(new Set());
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Manual observation & Playwright/steps import
  const [manualNoteText, setManualNoteText] = useState('');
  const [manualNoteRoute, setManualNoteRoute] = useState('/');
  const [importPasteText, setImportPasteText] = useState('');
  const [confirmingClear, setConfirmingClear] = useState(false);

  // Phase 1 analysis & Phase 2 Q&A synthesis
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisResult, setAnalysisResult] = useState<GuidedExploreAnalyzeResponse | null>(null);
  const [answerDrafts, setAnswerDrafts] = useState<Record<string, string>>({});
  const [rememberFlags, setRememberFlags] = useState<Record<string, boolean>>({});
  const [isSynthesizing, setIsSynthesizing] = useState(false);
  const [completionSummary, setCompletionSummary] = useState<{
    summary: string;
    routesCount: number;
    locatorsCount: number;
    flowsCount: number;
    requirementsCount: number;
    testDataRecords: number;
  } | null>(null);

  const pollTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!sessionId && activeEnv?.baseUrl) {
      setCustomUrl(activeEnv.baseUrl);
    }
  }, [activeEnv?.baseUrl, sessionId]);

  useEffect(() => {
    return () => {
      if (pollTimerRef.current) {
        window.clearInterval(pollTimerRef.current);
      }
    };
  }, []);

  const visibleEvents = useMemo(
    () => capturedEvents.filter((e) => !removedIds.has(e.id)),
    [capturedEvents, removedIds],
  );

  // Live capture metrics computed directly from captured events
  const liveSummary = useMemo(() => {
    const routes = new Map<string, { route: string; title: string; events: number }>();
    const locators = new Set<string>();
    const fields = new Map<
      string,
      { label: string; route: string; inputType: string; required: boolean; sampleValue?: string; options?: string[] }
    >();
    const validations: Array<{ id: string; route: string; label: string; text: string }> = [];
    const flowMarkers: string[] = [];

    for (const ev of visibleEvents) {
      const route =
        ev.routePath ||
        (ev.selector.startsWith('url:') ? ev.selector.slice(4) : '/') ||
        '/';
      const existingRoute = routes.get(route);
      routes.set(route, {
        route,
        title: ev.pageTitle || existingRoute?.title || route,
        events: (existingRoute?.events ?? 0) + 1,
      });

      if (ev.eventKind === 'flow-marker' && ev.value) {
        flowMarkers.push(ev.value);
      }

      if (ev.playwrightLocator || (ev.selector && !ev.selector.startsWith('url:') && !ev.selector.startsWith('flow:'))) {
        locators.add(ev.playwrightLocator || ev.selector);
      }

      if (ev.scannedControls && ev.scannedControls.length > 0) {
        for (const ctrl of ev.scannedControls) {
          locators.add(ctrl.playwrightLocator || ctrl.selector);
          if (
            ctrl.elementType === 'textbox' ||
            ctrl.elementType === 'combobox' ||
            ctrl.elementType === 'textarea' ||
            ctrl.inputType
          ) {
            const fKey = `${route}::${ctrl.label.toLowerCase()}`;
            if (!fields.has(fKey)) {
              fields.set(fKey, {
                label: ctrl.label,
                route,
                inputType: ctrl.inputType || ctrl.elementType,
                required: Boolean(ctrl.required),
                options: ctrl.options,
              });
            }
          }
        }
      }

      if (ev.action === 'fill' || ev.action === 'select' || ev.action === 'check') {
        const fKey = `${route}::${ev.targetLabel.toLowerCase()}`;
        fields.set(fKey, {
          label: ev.targetLabel,
          route,
          inputType: ev.inputType || ev.elementType || ev.action,
          required: Boolean(ev.required),
          sampleValue: ev.value,
          options: ev.options,
        });
      }

      if (ev.eventKind === 'validation-error' || ev.action === 'assert-text') {
        validations.push({
          id: ev.id,
          route,
          label: ev.targetLabel,
          text: ev.value || ev.expectedOutcome,
        });
      }
    }

    return {
      routes: Array.from(routes.values()),
      locatorCount: locators.size,
      fields: Array.from(fields.values()),
      validations,
      flowMarkers,
    };
  }, [visibleEvents]);

  const effectiveTargetUrl = customUrl.trim() || activeEnv?.baseUrl || '';
  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  const bookmarkletHref = useMemo(
    () => (sessionId ? buildExploreBookmarkletHref(origin, sessionId) : ''),
    [origin, sessionId],
  );
  const consoleSnippet = useMemo(
    () => (sessionId ? buildExploreConsoleSnippet(origin, sessionId) : ''),
    [origin, sessionId],
  );

  const handleCopy = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1600);
  };

  const startPollingSession = (sid: string) => {
    if (pollTimerRef.current) {
      window.clearInterval(pollTimerRef.current);
    }
    setIsPolling(true);
    pollTimerRef.current = window.setInterval(async () => {
      try {
        const snap = await fetchLiveRecorderSession(sid);
        setCapturedEvents((prev) => {
          // Preserve locally imported or manual steps (imp-step / manual-) alongside live server steps
          const localOnly = prev.filter(
            (s) => s.id.startsWith('imp-step-') || s.id.startsWith('manual-'),
          );
          const merged = [...snap.steps, ...localOnly];
          return merged;
        });
      } catch {
        // Ignore transient polling hiccups
      }
    }, 1200);
  };

  const handleStartLiveSession = async () => {
    const cleanUrl = effectiveTargetUrl.trim();
    if (!/^https?:\/\//i.test(cleanUrl)) {
      setSessionError(
        'Enter a valid http:// or https:// Target URL (e.g., https://dev.virtual.events.com/...).',
      );
      return;
    }
    setSessionError(null);
    setCompletionSummary(null);
    try {
      const created = await createLiveRecorderSession({
        flowName: focusNotes.trim() || `${project.name} Guided Explore`,
        startUrl: cleanUrl,
      });
      setSessionId(created.sessionId);
      setStage('capture');
      startPollingSession(created.sessionId);
    } catch (err) {
      setSessionError(
        err instanceof Error ? err.message : 'Unable to start live capture session.',
      );
    }
  };

  const handleStopLiveSession = async () => {
    if (pollTimerRef.current) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    setIsPolling(false);
    if (sessionId) {
      try {
        await closeLiveRecorderSession(sessionId);
      } catch {
        // Ignore cleanup errors
      }
    }
    setSessionId(null);
  };

  const handleDownloadExtensionInstaller = () => {
    if (!sessionId) return;
    const script = buildChromeExtensionInstallerScript({
      origin,
      sessionId,
      targetUrl: effectiveTargetUrl,
      projectName: project.name,
    });
    const safeKey = project.key.toLowerCase().replace(/[^a-z0-9]/g, '') || 'qa';
    downloadTextFile(
      `${safeKey}-explore-extension-setup.mjs`,
      script,
      'application/javascript;charset=utf-8',
    );
  };

  const handleDownloadExtensionSingleFile = (which: 'manifest' | 'content') => {
    if (!sessionId) return;
    const files = buildChromeExtensionFiles({
      origin,
      sessionId,
      targetUrl: effectiveTargetUrl,
      projectName: project.name,
    });
    if (which === 'manifest') {
      downloadTextFile('manifest.json', files.manifestJson, 'application/json;charset=utf-8');
    } else {
      downloadTextFile('content.js', files.contentJs, 'application/javascript;charset=utf-8');
    }
  };

  const handleImportPastedSteps = () => {
    if (!importPasteText.trim()) return;
    const parsed = parsePlaywrightOrManualStepsToEvents(
      importPasteText,
      effectiveTargetUrl || 'https://example.com',
    );
    if (parsed.length === 0) {
      setSessionError('No recognizable Playwright lines or steps found in the pasted text.');
      return;
    }
    setSessionError(null);
    setCapturedEvents((prev) => [...prev, ...parsed]);
    setImportPasteText('');
  };

  const handleAddManualObservation = () => {
    const trimmed = manualNoteText.trim();
    if (!trimmed) return;
    const route = manualNoteRoute.trim().startsWith('/')
      ? manualNoteRoute.trim()
      : `/${manualNoteRoute.trim()}`;
    const noteEvent: LiveRecorderSessionStep = {
      id: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      action: 'assert-text',
      eventKind: 'validation-error',
      routePath: route || '/',
      pageUrl: effectiveTargetUrl || route,
      targetLabel: 'QA Observation / Expected Rule',
      selector: `note:${route || '/'}`,
      fallbackSelectors: [],
      value: trimmed,
      expectedOutcome: trimmed,
      timestamp: new Date().toISOString(),
    };
    setCapturedEvents((prev) => [...prev, noteEvent]);
    setManualNoteText('');
  };

  const handleRemoveCapturedEvent = (eventId: string) => {
    setRemovedIds((prev) => new Set([...prev, eventId]));
  };

  const handleClearCapture = async () => {
    await handleStopLiveSession();
    setCapturedEvents([]);
    setRemovedIds(new Set());
    setAnalysisResult(null);
    setAnswerDrafts({});
    setRememberFlags({});
    setCompletionSummary(null);
    setConfirmingClear(false);
    setStage('capture');
  };

  const handleAnalyzeCapture = async () => {
    if (visibleEvents.length === 0) {
      setSessionError(
        'Capture at least one route, click, screen scan, or paste Playwright steps first.',
      );
      return;
    }
    setIsAnalyzing(true);
    setSessionError(null);
    try {
      const result = await analyzeGuidedExploreCapture({
        projectName: project.name,
        environmentName: activeEnv?.name ?? 'Dev',
        baseUrl: effectiveTargetUrl || 'https://example.com',
        focusNotes: focusNotes.trim() || undefined,
        events: visibleEvents,
        rememberedRules: discoveryState.rememberedRules,
        repoIntelligence: discoveryState.repoIntelligence,
      });
      setAnalysisResult(result);
      const initialRemember: Record<string, boolean> = {};
      result.questions.forEach((q) => {
        initialRemember[q.id] = true;
      });
      setRememberFlags(initialRemember);
      setAnswerDrafts({});
      setStage('questions');
    } catch (err) {
      setSessionError(
        err instanceof Error ? err.message : 'Failed to analyze captured exploration events.',
      );
    } finally {
      setIsAnalyzing(false);
    }
  };

  const commitDiscoveryOnly = (
    pages: DiscoveredAppPage[],
    flows: DiscoveredAppFlow[],
    questions: DiscoveryAgentQuestion[],
    summaryText: string,
    extraRules: RememberedDiscoveryRule[] = [],
  ) => {
    const now = new Date().toISOString();
    const mergedPages = mergeDiscoveredPages(discoveryState.pages, pages);
    const mergedFlows = mergeDiscoveredFlows(discoveryState.flows, flows);
    const mergedQuestions = mergeDiscoveryQuestions(discoveryState.questions, questions);

    const existingRuleMap = new Map(
      discoveryState.rememberedRules.map((r) => [`${r.category}::${r.label.toLowerCase()}`, r]),
    );
    for (const rule of extraRules) {
      existingRuleMap.set(`${rule.category}::${rule.label.toLowerCase()}`, rule);
    }

    onUpdateAppDiscovery({
      ...discoveryState,
      pages: mergedPages,
      flows: mergedFlows,
      questions: mergedQuestions,
      rememberedRules: Array.from(existingRuleMap.values()),
      lastCrawledAt: now,
      lastEnvironmentName: activeEnv?.name ?? 'Dev',
      lastCrawlSummary: summaryText,
    });
  };

  const handleSkipQuestionsAndSave = () => {
    if (!analysisResult) return;
    commitDiscoveryOnly(
      analysisResult.pages,
      analysisResult.flows,
      analysisResult.questions,
      analysisResult.summary,
    );
    const totalLocators = analysisResult.pages.reduce((s, p) => s + p.locators.length, 0);
    setCompletionSummary({
      summary: analysisResult.summary,
      routesCount: analysisResult.pages.length,
      locatorsCount: totalLocators,
      flowsCount: analysisResult.flows.length,
      requirementsCount: 0,
      testDataRecords: 0,
    });
    setStage('complete');
  };

  const handleSynthesizeWithAnswers = async () => {
    if (!analysisResult) return;
    setIsSynthesizing(true);
    setSessionError(null);
    try {
      const answeredQuestions = analysisResult.questions
        .map((q) => ({
          q,
          answer: (answerDrafts[q.id] ?? '').trim(),
        }))
        .filter((item) => item.answer.length > 0);

      const synth = await synthesizeGuidedExploreArtifacts({
        projectName: project.name,
        projectKey: project.key,
        environmentName: activeEnv?.name ?? 'Dev',
        baseUrl: effectiveTargetUrl || 'https://example.com',
        pages: analysisResult.pages,
        flows: analysisResult.flows,
        detectedFields: analysisResult.detectedFields,
        qaAnswers: answeredQuestions.map(({ q, answer }) => ({
          questionId: q.id,
          category: q.category,
          routePattern: q.routePattern,
          question: q.question,
          answer,
        })),
      });

      const now = new Date().toISOString();
      const updatedQuestions: DiscoveryAgentQuestion[] = analysisResult.questions.map((q) => {
        const ans = (answerDrafts[q.id] ?? '').trim();
        if (!ans) return q;
        return {
          ...q,
          status: 'answered',
          answer: ans,
          answeredAt: now,
          rememberedToProject: Boolean(rememberFlags[q.id]),
        };
      });

      const newRules: RememberedDiscoveryRule[] = [];
      for (const { q, answer } of answeredQuestions) {
        if (rememberFlags[q.id]) {
          const rule: RememberedDiscoveryRule = {
            id: `rule-live-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            category: q.category,
            label: q.question.slice(0, 80),
            value: answer,
            routePattern: q.routePattern,
            savedAt: now,
          };
          newRules.push(rule);
          onSaveRememberedRuleToTestData(rule);
        }
      }

      commitDiscoveryOnly(
        analysisResult.pages,
        synth.flows,
        updatedQuestions,
        synth.summary,
        newRules,
      );

      if (synth.requirements.length > 0) {
        onPromoteRequirements(synth.requirements, {
          alsoGenerateTestCases: false,
          sourceLabel: 'Explore System (Guided Capture)',
        });
      }

      if (synth.testDataSet && onSaveTestDataSet) {
        onSaveTestDataSet(synth.testDataSet);
      }

      const totalLocators = analysisResult.pages.reduce((s, p) => s + p.locators.length, 0);
      setCompletionSummary({
        summary: synth.summary,
        routesCount: analysisResult.pages.length,
        locatorsCount: totalLocators,
        flowsCount: synth.flows.length,
        requirementsCount: synth.requirements.length,
        testDataRecords: synth.testDataSet?.recordCount ?? 0,
      });
      await handleStopLiveSession();
      setStage('complete');
    } catch (err) {
      setSessionError(
        err instanceof Error
          ? err.message
          : 'Failed to synthesize Requirements and Test Data from your answers.',
      );
    } finally {
      setIsSynthesizing(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Stage Stepper Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-3.5">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
          {[
            { id: 'capture', num: '01', label: 'Navigate & Live Capture' },
            { id: 'questions', num: '02', label: 'Answer Contextual QA Questions' },
            { id: 'complete', num: '03', label: 'Build App Map, Locators & Test Data' },
          ].map((step) => {
            const active = stage === step.id;
            const passed =
              (stage === 'questions' && step.id === 'capture') ||
              (stage === 'complete' && step.id !== 'complete');
            return (
              <div
                key={step.id}
                className={`flex items-center gap-2 whitespace-nowrap ${
                  active
                    ? 'font-semibold text-blue-700'
                    : passed
                      ? 'font-medium text-emerald-700'
                      : 'text-slate-400'
                }`}
              >
                <span className="font-mono text-[11px] tabular-nums">{step.num}.</span>
                <span>{step.label}</span>
              </div>
            );
          })}
        </div>

        {visibleEvents.length > 0 && stage === 'capture' && (
          <div className="flex items-center gap-2">
            {confirmingClear ? (
              <div className="flex items-center gap-1.5 text-xs">
                <span className="text-slate-600">Clear captured events?</span>
                <button
                  type="button"
                  onClick={handleClearCapture}
                  className="rounded-md bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-700 whitespace-nowrap"
                >
                  Confirm Clear
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingClear(false)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmingClear(true)}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-red-700 whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Reset Capture</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Codebase Intelligence Status Notice */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs">
        {discoveryState.repoIntelligence ? (
          <>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-slate-700 min-w-0">
              <FolderGit2 className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
              <span className="font-semibold text-slate-900">Codebase Linked:</span>
              <span className="font-mono text-slate-800 truncate">
                {discoveryState.repoIntelligence.repoLabel}
                {discoveryState.repoIntelligence.branch
                  ? ` (${discoveryState.repoIntelligence.branch})`
                  : ''}
              </span>
              <span className="text-slate-400">·</span>
              <span className="font-mono tabular-nums text-emerald-700">
                {discoveryState.repoIntelligence.validationRules.length} validation rules &amp;{' '}
                {discoveryState.repoIntelligence.apiEndpoints.length} APIs active in AI analysis
              </span>
            </div>
            <button
              type="button"
              onClick={() => onSwitchTab('repo')}
              className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline whitespace-nowrap shrink-0"
            >
              <span>Manage Git Repo</span>
              <ArrowRight className="h-3 w-3" />
            </button>
          </>
        ) : (
          <>
            <div className="flex items-center gap-2 text-slate-600 min-w-0">
              <FolderGit2 className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <span>
                Pair live browser capture with your project&apos;s source code to unlock exact Zod/Yup
                validation rules, hidden routes, and API contracts.
              </span>
            </div>
            <button
              type="button"
              onClick={() => onSwitchTab('repo')}
              className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline whitespace-nowrap shrink-0"
            >
              <span>Connect Git Repo</span>
              <ArrowRight className="h-3 w-3" />
            </button>
          </>
        )}
      </div>

      {sessionError && (
        <div className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <div className="flex-1">{sessionError}</div>
          <button
            type="button"
            onClick={() => setSessionError(null)}
            className="text-xs font-medium text-red-700 hover:underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* STAGE 1: CONNECT & LIVE CAPTURE */}
      {stage === 'capture' && (
        <div className="space-y-5">
          {/* Target Configuration & Live Session Control */}
          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="max-w-2xl">
                <h2 className="text-sm font-semibold text-slate-900">
                  Guided Live System Exploration
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Navigate your real target app (including SPAs, modals, and authenticated flows).
                  Every route, clicked control, scanned screen, form field, and validation error
                  streams here live—then the system asks targeted QA questions so your Requirements,
                  Flows, Verified Locators, and Test Data are built accurately.
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {sessionId ? (
                  <button
                    type="button"
                    onClick={handleStopLiveSession}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-100 whitespace-nowrap shrink-0"
                  >
                    <Square className="h-3.5 w-3.5" />
                    <span>Stop Live Capture</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleStartLiveSession}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
                  >
                    <Radio className="h-3.5 w-3.5" />
                    <span>Start Live Capture Session</span>
                  </button>
                )}
              </div>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-12">
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-medium text-slate-600">
                  Environment
                </label>
                {environments.length > 0 ? (
                  <select
                    value={activeEnv?.id ?? ''}
                    onChange={(e) => onSelectEnvId(e.target.value)}
                    disabled={Boolean(sessionId)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-50"
                  >
                    {environments.map((env) => (
                      <option key={env.id} value={env.id}>
                        {env.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <button
                    type="button"
                    onClick={onOpenProjectEnvironments}
                    className="mt-1 w-full rounded-md border border-dashed border-slate-300 px-2.5 py-1.5 text-left text-xs text-blue-700 hover:bg-slate-50"
                  >
                    + Configure Environments
                  </button>
                )}
              </div>

              <div className="sm:col-span-5">
                <label className="block text-[11px] font-medium text-slate-600">
                  Target System URL
                </label>
                <input
                  type="url"
                  value={customUrl}
                  onChange={(e) => setCustomUrl(e.target.value)}
                  disabled={Boolean(sessionId)}
                  placeholder="https://dev.virtual.events.com/e/your-event"
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-50"
                />
              </div>

              <div className="sm:col-span-4">
                <label className="block text-[11px] font-medium text-slate-600">
                  Flow / Feature Focus (optional)
                </label>
                <input
                  type="text"
                  value={focusNotes}
                  onChange={(e) => setFocusNotes(e.target.value)}
                  placeholder="e.g. Event Registration, Ticket Checkout, Login"
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>

            {/* Connection Bridge Panel (shown when session is active) */}
            {sessionId && (
              <div className="mt-5 border-t border-slate-200 pt-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
                    <span className="font-semibold text-slate-900">
                      Live Session Active
                    </span>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-slate-600">
                      {isPolling ? 'Listening for browser events' : 'Ready'}
                    </span>
                  </div>

                  {/* Segmented Connection Method Switcher */}
                  <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 text-xs">
                    <button
                      type="button"
                      onClick={() => setBridgeTab('bookmarklet')}
                      className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                        bridgeTab === 'bookmarklet'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Bookmark className="h-3.5 w-3.5" />
                      <span>Bookmarklet</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setBridgeTab('extension')}
                      className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                        bridgeTab === 'extension'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Puzzle className="h-3.5 w-3.5" />
                      <span>Chrome Extension</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setBridgeTab('console-import')}
                      className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                        bridgeTab === 'console-import'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Terminal className="h-3.5 w-3.5" />
                      <span>Console / Paste Codegen</span>
                    </button>
                  </div>
                </div>

                {bridgeTab === 'bookmarklet' && (
                  <div className="mt-3.5 flex flex-wrap items-center justify-between gap-4 rounded-lg bg-slate-50 px-4 py-3.5 text-xs">
                    <div className="space-y-1.5 max-w-2xl">
                      <div className="font-semibold text-slate-900">
                        Fastest for Single-Page Apps (React / Next / Angular)
                      </div>
                      <ol className="list-decimal space-y-1 pl-4 text-slate-600">
                        <li>
                          Drag the <strong>Explore System Capture</strong> button on the right onto
                          your browser bookmarks bar.
                        </li>
                        <li>
                          Open{' '}
                          <a
                            href={effectiveTargetUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-0.5 font-mono text-blue-700 hover:underline"
                          >
                            {effectiveTargetUrl}
                            <ExternalLink className="h-3 w-3" />
                          </a>{' '}
                          in a new tab and click the bookmark.
                        </li>
                        <li>
                          Navigate normally—use <strong>Scan Screen</strong>,{' '}
                          <strong>Capture Error / Assert</strong>, and <strong>Mark Flow</strong> on
                          the floating capture bar.
                        </li>
                      </ol>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <a
                        href={bookmarkletHref}
                        onClick={(e) => {
                          e.preventDefault();
                          handleCopy('bookmarklet', bookmarkletHref);
                        }}
                        draggable
                        className="inline-flex cursor-grab items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                        title="Drag this button to your bookmarks bar"
                      >
                        <Bookmark className="h-3.5 w-3.5" />
                        <span>Explore System Capture</span>
                      </a>
                      <button
                        type="button"
                        onClick={() => handleCopy('console-quick', consoleSnippet)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        {copiedKey === 'console-quick' ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                            <span>Copied Snippet</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            <span>Copy Snippet</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}

                {bridgeTab === 'extension' && (
                  <div className="mt-3.5 flex flex-wrap items-center justify-between gap-4 rounded-lg bg-slate-50 px-4 py-3.5 text-xs">
                    <div className="space-y-1.5 max-w-2xl">
                      <div className="font-semibold text-slate-900">
                        Best for Multi-Page Redirects, SSO Logins &amp; Strict-CSP Sites
                      </div>
                      <ol className="list-decimal space-y-1 pl-4 text-slate-600">
                        <li>
                          Download the 1-command extension setup script (or grab{' '}
                          <span className="font-mono">manifest.json</span> +{' '}
                          <span className="font-mono">content.js</span> directly) and run{' '}
                          <span className="font-mono text-slate-800">
                            node {project.key.toLowerCase()}-explore-extension-setup.mjs
                          </span>
                          .
                        </li>
                        <li>
                          Open <span className="font-mono text-slate-800">chrome://extensions</span>{' '}
                          → enable <strong>Developer mode</strong> → click{' '}
                          <strong>Load unpacked</strong> → select{' '}
                          <span className="font-mono text-slate-800">
                            ./explore-system-extension
                          </span>
                          .
                        </li>
                        <li>
                          Visit your target site—the Explore System HUD auto-attaches across every
                          reload and redirect automatically.
                        </li>
                      </ol>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={handleDownloadExtensionInstaller}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Download Extension Script</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadExtensionSingleFile('manifest')}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>manifest.json</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadExtensionSingleFile('content')}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>content.js</span>
                      </button>
                    </div>
                  </div>
                )}

                {bridgeTab === 'console-import' && (
                  <div className="mt-3.5 space-y-3 rounded-lg bg-slate-50 px-4 py-3.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        DevTools Console Snippet (F12 → Console → Paste &amp; Enter)
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopy('console-full', consoleSnippet)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                      >
                        {copiedKey === 'console-full' ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            <span>Copy Console Snippet</span>
                          </>
                        )}
                      </button>
                    </div>
                    <pre className="overflow-x-auto rounded-md border border-slate-200 bg-white p-2.5 font-mono text-[11px] text-slate-700">
                      {consoleSnippet}
                    </pre>
                  </div>
                )}
              </div>
            )}

            {/* Always-available Playwright Codegen / Steps Import Fallback */}
            <div className="mt-4 border-t border-slate-100 pt-4">
              <details className="group">
                <summary className="cursor-pointer list-none text-xs font-medium text-slate-600 hover:text-slate-900">
                  <span className="inline-flex items-center gap-1.5">
                    <Code2 className="h-3.5 w-3.5 text-slate-400" />
                    <span>
                      Or paste Playwright Codegen output / manual user steps directly (works on
                      locked-down CSP sites)
                    </span>
                  </span>
                </summary>
                <div className="mt-3 space-y-2.5">
                  <textarea
                    value={importPasteText}
                    onChange={(e) => setImportPasteText(e.target.value)}
                    rows={4}
                    placeholder={
                      "await page.goto('https://dev.virtual.events.com/e/the-next-big-thing-blockchain-fo-30');\nawait page.getByRole('button', { name: 'Register' }).click();\nawait page.getByLabel('Email').fill('qa.attendee@example.com');\nawait expect(page.getByText('Registration confirmed')).toBeVisible();"
                    }
                    className="w-full rounded-md border border-slate-300 bg-white p-2.5 font-mono text-xs text-slate-800 focus:border-blue-600 focus:outline-none"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleImportPastedSteps}
                      disabled={!importPasteText.trim()}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add to Live Capture</span>
                    </button>
                  </div>
                </div>
              </details>
            </div>
          </div>

          {/* Live Capture Summary Bar ("What's Being Captured Right Now") */}
          <div className="rounded-lg border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-3.5">
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs tabular-nums">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-slate-500">Routes Captured</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {liveSummary.routes.length}
                  </span>
                </div>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-blue-700">Live Verified Locators</span>
                  <span className="font-mono font-semibold text-blue-700">
                    {liveSummary.locatorCount}
                  </span>
                </div>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-slate-500">Form Fields</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {liveSummary.fields.length}
                  </span>
                </div>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-slate-500">Validations / Asserts</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {liveSummary.validations.length}
                  </span>
                </div>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-slate-500">Events</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {visibleEvents.length}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={handleAnalyzeCapture}
                disabled={isAnalyzing || visibleEvents.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {isAnalyzing ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Analyzing &amp; Generating QA Questions...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Analyze Capture &amp; Ask QA Questions</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </>
                )}
              </button>
            </div>

            {visibleEvents.length === 0 ? (
              <div className="px-6 py-10 text-center">
                <Globe className="mx-auto h-7 w-7 text-slate-300" />
                <h3 className="mt-3 text-sm font-semibold text-slate-900">
                  Waiting for your first captured screen or interaction
                </h3>
                <p className="mx-auto mt-1 max-w-lg text-xs leading-relaxed text-slate-500">
                  Click <strong>Start Live Capture Session</strong> above, attach the Bookmarklet or
                  Chrome Extension on your target app, and walk through your flow (e.g., open
                  registration, fill inputs, trigger a validation error). Everything captured appears
                  here in real time.
                </p>
              </div>
            ) : (
              <div className="grid divide-y divide-slate-200 lg:grid-cols-12 lg:divide-x lg:divide-y-0">
                {/* Left: Route Roadmap + Detected Form Fields + Quick Observation Input */}
                <div className="space-y-5 p-5 lg:col-span-5">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-900">
                      Captured Route Roadmap ({liveSummary.routes.length})
                    </h3>
                    <div className="mt-2 divide-y divide-slate-100 border-t border-slate-100">
                      {liveSummary.routes.map((r) => (
                        <div
                          key={r.route}
                          className="flex items-center justify-between gap-2 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="truncate font-mono font-medium text-slate-900">
                              {r.route}
                            </div>
                            {r.title !== r.route && (
                              <div className="truncate text-[11px] text-slate-500">{r.title}</div>
                            )}
                          </div>
                          <span className="font-mono text-[11px] tabular-nums text-slate-500 shrink-0">
                            {r.events} ev
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {liveSummary.fields.length > 0 && (
                    <div className="border-t border-slate-200 pt-4">
                      <h3 className="text-xs font-semibold text-slate-900">
                        Detected Form Fields ({liveSummary.fields.length})
                      </h3>
                      <div className="mt-2 divide-y divide-slate-100 border-t border-slate-100">
                        {liveSummary.fields.slice(0, 14).map((f, idx) => (
                          <div
                            key={`${f.route}-${f.label}-${idx}`}
                            className="py-2 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-slate-900">{f.label}</span>
                              <span className="font-mono text-[11px] text-slate-500">
                                {f.inputType}
                                {f.required ? ' · required' : ''}
                              </span>
                            </div>
                            {f.sampleValue && (
                              <div className="mt-0.5 truncate font-mono text-[11px] text-slate-600">
                                Sample: {f.sampleValue}
                              </div>
                            )}
                            {f.options && f.options.length > 0 && (
                              <div className="mt-0.5 truncate text-[11px] text-slate-500">
                                Options: {f.options.join(', ')}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Quick Manual QA Note / Expected Validation */}
                  <div className="border-t border-slate-200 pt-4">
                    <h3 className="text-xs font-semibold text-slate-900">
                      Add Expected Validation or Business Rule Note
                    </h3>
                    <div className="mt-2 flex flex-col gap-2">
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={manualNoteRoute}
                          onChange={(e) => setManualNoteRoute(e.target.value)}
                          placeholder="/route"
                          className="w-28 rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                        />
                        <input
                          type="text"
                          value={manualNoteText}
                          onChange={(e) => setManualNoteText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleAddManualObservation();
                            }
                          }}
                          placeholder="e.g. Duplicate email must show 'Already registered'"
                          className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handleAddManualObservation}
                        disabled={!manualNoteText.trim()}
                        className="self-start inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      >
                        <Plus className="h-3 w-3" />
                        <span>Add Note to Capture</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Right: Real-Time Event & Locator Stream */}
                <div className="p-5 lg:col-span-7">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-slate-900">
                      Live Captured Events &amp; Verified Playwright Locators
                    </h3>
                    <span className="font-mono text-[11px] tabular-nums text-slate-500">
                      Showing {visibleEvents.length} item{visibleEvents.length === 1 ? '' : 's'}
                    </span>
                  </div>

                  <div className="mt-3 max-h-[460px] divide-y divide-slate-100 overflow-y-auto border-t border-slate-100 pr-1">
                    {visibleEvents.map((ev, idx) => {
                      const kindLabel =
                        ev.eventKind === 'screen-scan'
                          ? `Screen Scan (${ev.scannedControls?.length ?? 0} controls)`
                          : ev.eventKind === 'validation-error'
                            ? 'Validation / Assert'
                            : ev.eventKind === 'flow-marker'
                              ? 'Flow Marker'
                              : ev.action;
                      const locatorText = ev.playwrightLocator || ev.selector;
                      return (
                        <div
                          key={ev.id}
                          className="group flex items-start justify-between gap-3 py-2.5 text-xs"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="font-mono text-[11px] tabular-nums text-slate-400">
                                {String(idx + 1).padStart(2, '0')}
                              </span>
                              <span
                                className={`font-semibold ${
                                  ev.eventKind === 'validation-error'
                                    ? 'text-amber-700'
                                    : ev.eventKind === 'screen-scan'
                                      ? 'text-emerald-700'
                                      : ev.eventKind === 'flow-marker'
                                        ? 'text-indigo-700'
                                        : 'text-blue-700'
                                }`}
                              >
                                {kindLabel}
                              </span>
                              <span className="text-slate-300" aria-hidden="true">
                                ·
                              </span>
                              <span className="font-medium text-slate-900">{ev.targetLabel}</span>
                              {ev.routePath && (
                                <>
                                  <span className="text-slate-300" aria-hidden="true">
                                    ·
                                  </span>
                                  <span className="font-mono text-[11px] text-slate-500">
                                    {ev.routePath}
                                  </span>
                                </>
                              )}
                            </div>

                            {locatorText && !locatorText.startsWith('url:') && !locatorText.startsWith('flow:') && !locatorText.startsWith('note:') && (
                              <div className="mt-1 truncate font-mono text-[11px] text-slate-600">
                                {locatorText}
                                {ev.locatorTier && (
                                  <span className="ml-2 font-sans text-slate-400">
                                    ({ev.locatorTier})
                                  </span>
                                )}
                              </div>
                            )}

                            {ev.value && (
                              <div className="mt-0.5 truncate text-[11px] text-slate-500">
                                Value: <span className="font-mono text-slate-700">{ev.value}</span>
                              </div>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => handleRemoveCapturedEvent(ev.id)}
                            title="Remove event from capture"
                            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-400 opacity-0 hover:bg-red-50 hover:text-red-700 group-hover:opacity-100 focus:opacity-100"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* STAGE 2: SMART CONTEXTUAL QA QUESTIONS */}
      {stage === 'questions' && analysisResult && (
        <div className="space-y-5">
          {/* Captured Inventory Summary */}
          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="max-w-2xl">
                <h2 className="text-sm font-semibold text-slate-900">
                  Capture Analyzed — Clarify Business Rules &amp; Test Data
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  {analysisResult.summary}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStage('capture')}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                ← Back to Live Capture
              </button>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-slate-100 pt-3.5 text-xs tabular-nums">
              <div className="flex items-baseline gap-1.5">
                <span className="text-slate-500">Routes Mapped</span>
                <span className="font-mono font-semibold text-slate-900">
                  {analysisResult.pages.length}
                </span>
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="text-blue-700">Auto-Verified Locators</span>
                <span className="font-mono font-semibold text-blue-700">
                  {analysisResult.pages.reduce((s, p) => s + p.locators.length, 0)}
                </span>
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="text-slate-500">User Flows</span>
                <span className="font-mono font-semibold text-slate-900">
                  {analysisResult.flows.length}
                </span>
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="text-slate-500">Form Fields Detected</span>
                <span className="font-mono font-semibold text-slate-900">
                  {analysisResult.detectedFields.length}
                </span>
              </div>
            </div>
          </div>

          {/* Contextual Questions List */}
          <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-200">
            <div className="px-5 py-3.5">
              <h3 className="text-xs font-semibold text-slate-900">
                Contextual Questions ({analysisResult.questions.length})
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Answer any relevant questions below so your generated Requirements, Flows, and Test
                Data reflect real validation rules, roles, and edge cases.
              </p>
            </div>

            {analysisResult.questions.map((q, idx) => {
              const draft = answerDrafts[q.id] ?? '';
              return (
                <div key={q.id} className="p-5 space-y-3">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="font-mono text-[11px] font-semibold text-slate-400">
                      Q{idx + 1}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-slate-700">{q.routePattern}</span>
                    <span aria-hidden="true">·</span>
                    <span className="capitalize text-blue-700 font-medium">
                      {q.category.replace('-', ' ')}
                    </span>
                  </div>

                  <div>
                    <div className="text-sm font-semibold text-slate-900">{q.question}</div>
                    <div className="mt-1 text-xs text-slate-500">{q.rationale}</div>
                  </div>

                  {q.quickOptions && q.quickOptions.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      {q.quickOptions.map((opt) => {
                        const selected = draft.includes(opt);
                        return (
                          <button
                            key={opt}
                            type="button"
                            onClick={() =>
                              setAnswerDrafts((prev) => {
                                const current = (prev[q.id] ?? '').trim();
                                if (current.includes(opt)) return prev;
                                return {
                                  ...prev,
                                  [q.id]: current ? `${current}; ${opt}` : opt,
                                };
                              })
                            }
                            className={`rounded-md border px-2.5 py-1 text-xs transition-colors ${
                              selected
                                ? 'border-blue-600 bg-blue-50 font-medium text-blue-800'
                                : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 hover:bg-white'
                            }`}
                          >
                            + {opt}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <textarea
                    value={draft}
                    onChange={(e) =>
                      setAnswerDrafts((prev) => ({ ...prev, [q.id]: e.target.value }))
                    }
                    rows={2}
                    placeholder="Type your answer or click a suggested option above..."
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />

                  <label className="inline-flex items-center gap-2 text-xs text-slate-600">
                    <input
                      type="checkbox"
                      checked={Boolean(rememberFlags[q.id])}
                      onChange={(e) =>
                        setRememberFlags((prev) => ({ ...prev, [q.id]: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                    />
                    <span>Remember this rule in Project Knowledge &amp; Test Data</span>
                  </label>
                </div>
              );
            })}

            {/* Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 px-5 py-4">
              <button
                type="button"
                onClick={handleSkipQuestionsAndSave}
                disabled={isSynthesizing}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
              >
                Skip Q&amp;A &amp; Save Map Only
              </button>

              <button
                type="button"
                onClick={handleSynthesizeWithAnswers}
                disabled={isSynthesizing}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
              >
                {isSynthesizing ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Building App Map, Locators, Requirements &amp; Test Data...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Build App Map, Locators, Requirements &amp; Test Data</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STAGE 3: COMPLETION & DOWNSTREAM LAUNCHPAD */}
      {stage === 'complete' && completionSummary && (
        <div className="rounded-lg border border-emerald-200 bg-white p-6 space-y-5">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Guided Explore Artifacts Synced to {project.name}
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                {completionSummary.summary}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-y border-slate-100 py-3.5 text-xs tabular-nums">
            <div className="flex items-baseline gap-1.5">
              <span className="text-slate-500">App Map Routes</span>
              <span className="font-mono font-semibold text-slate-900">
                +{completionSummary.routesCount}
              </span>
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-blue-700">Verified Locators</span>
              <span className="font-mono font-semibold text-blue-700">
                +{completionSummary.locatorsCount}
              </span>
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-slate-500">Enriched Flows</span>
              <span className="font-mono font-semibold text-slate-900">
                +{completionSummary.flowsCount}
              </span>
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-emerald-700">Confirmed Requirements</span>
              <span className="font-mono font-semibold text-emerald-700">
                +{completionSummary.requirementsCount}
              </span>
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-slate-500">Test Data Records</span>
              <span className="font-mono font-semibold text-slate-900">
                +{completionSummary.testDataRecords}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onSwitchTab('map')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <MapIcon className="h-3.5 w-3.5 text-slate-500" />
              <span>Inspect App Map</span>
            </button>
            <button
              type="button"
              onClick={() => onSwitchTab('locators')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Crosshair className="h-3.5 w-3.5 text-blue-700" />
              <span>Review Verified Locators</span>
            </button>
            <button
              type="button"
              onClick={onJumpToRequirements}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <FileText className="h-3.5 w-3.5 text-slate-500" />
              <span>Open Requirements</span>
            </button>
            <button
              type="button"
              onClick={onJumpToTestData}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Database className="h-3.5 w-3.5 text-slate-500" />
              <span>Open Test Data</span>
            </button>
            <button
              type="button"
              onClick={onJumpToCases}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Layers className="h-3.5 w-3.5 text-slate-500" />
              <span>Generate AI Test Cases</span>
            </button>
            {onOpenAutomationStudio && (
              <button
                type="button"
                onClick={onOpenAutomationStudio}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap"
              >
                <Code2 className="h-3.5 w-3.5" />
                <span>Scaffold Playwright POM</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleClearCapture}
              className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap"
            >
              <HelpCircle className="h-3.5 w-3.5" />
              <span>Start Another Explore Session</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  Bug,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Crosshair,
  Download,
  ExternalLink,
  Eye,
  Gauge,
  Globe,
  KeyRound,
  Loader2,
  Monitor,
  Network,
  Package,
  Play,
  Plug,
  Route,
  Settings2,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Square,
  Tablet,
  Terminal,
  X,
} from 'lucide-react';
import {
  downloadPlaywrightZip,
  fetchRunnerCapabilities,
  runAgenticQaBrowser,
  type AgenticBrowserDonePayload,
  type RunnerCapabilitiesResponse,
} from '../services/qaAgentApi';
import type {
  AgentBugFinding,
  AgentPageSnapshot,
  AgentTraceStep,
  AgentViewportPreset,
  BugReport,
  DiscoveredAppFlow,
  DiscoveryAgentQuestion,
  ProjectAppDiscoveryState,
  ProjectEnvironmentConfig,
  ProjectRequirement,
  QAProject,
} from '../types/qa';
import {
  convertFlowToRequirement,
  mergeDiscoveredFlows,
  mergeDiscoveredPages,
  mergeDiscoveryQuestions,
} from '../utils/appDiscovery';
import { formatKnowledgeBaseContext } from '../utils/knowledgeBasePrompt';
import { compilePlaywrightProject } from '../utils/playwrightCompiler';

interface AgenticBrowserPanelProps {
  project: QAProject;
  discoveryState: ProjectAppDiscoveryState;
  environments: ProjectEnvironmentConfig[];
  activeEnv: ProjectEnvironmentConfig | null;
  onSelectEnvId: (envId: string) => void;
  onOpenProjectEnvironments: () => void;
  onUpdateAppDiscovery: (nextState: ProjectAppDiscoveryState) => void;
  onPromoteRequirements: (
    reqs: ProjectRequirement[],
    options?: { alsoGenerateTestCases?: boolean; sourceLabel?: string },
  ) => void;
  onLogBug?: (bug: BugReport) => void;
  onSwitchTab?: (tab: 'agent' | 'map' | 'locators' | 'flows' | 'questions') => void;
  onJumpToBugs?: () => void;
  onJumpToRequirements?: () => void;
}

type OutputTab = 'bugs' | 'flows' | 'locators' | 'requests' | 'speed' | 'security' | 'playwright';

const GOAL_PRESETS = [
  {
    label: 'Full QA & Bug Hunt',
    goal: 'Autonomously explore key routes, map resilient Playwright locators, generate user flows and requirements, and flag broken links, HTTP errors, accessibility defects, and missing security headers.',
  },
  {
    label: 'Auth & Forms Audit',
    goal: 'Focus on login, registration, and interactive forms. Audit input labels, password security, required fields, and map auth flows while pausing safely before submitting credentials.',
  },
  {
    label: 'Navigation & Broken Links',
    goal: 'Verify primary navigation links, header/footer routes, and internal transitions. Check link health and report any 4xx/5xx or dead placeholder links.',
  },
  {
    label: 'Accessibility & Security Sweep',
    goal: 'Audit headings, HTML lang, alt text, form labels, button names, HTTPS enforcement, and browser security headers across accessible routes.',
  },
];

const SEVERITY_STYLES: Record<AgentBugFinding['severity'], string> = {
  Critical: 'bg-red-50 text-red-700 border-red-200',
  High: 'bg-orange-50 text-orange-700 border-orange-200',
  Medium: 'bg-amber-50 text-amber-800 border-amber-200',
  Low: 'bg-slate-100 text-slate-700 border-slate-200',
};

function makeBugReportFromFinding(params: {
  finding: AgentBugFinding;
  project: QAProject;
  envName: string;
}): BugReport {
  const { finding, project, envName } = params;
  const now = new Date().toISOString();
  const existingNums = (project.bugs ?? [])
    .map((b) => {
      const m = /(\d+)$/.exec(b.id);
      return m ? Number(m[1]) : 0;
    })
    .filter((n) => Number.isFinite(n));
  const nextNum = (existingNums.length ? Math.max(...existingNums) : 0) + 1;

  return {
    id: `BUG-${String(nextNum).padStart(3, '0')}`,
    title: finding.title,
    summary: finding.description,
    severity: finding.severity,
    priority: finding.priority,
    status: 'Open',
    executionSource: 'AI Playwright',
    environment: envName,
    buildVersion: project.releaseVersion,
    stepsToReproduce: [
      `Navigate to ${finding.sampleUrl || finding.routePattern}.`,
      finding.selector
        ? `Inspect element matching locator: ${finding.selector}.`
        : `Inspect HTTP response headers and rendered DOM on ${finding.routePattern}.`,
      `Observe the defect: ${finding.evidence}`,
    ],
    expectedResult: finding.recommendation,
    actualResult: finding.evidence,
    suspectedRootCause: `Category: ${finding.category} (detected autonomously during AI QA exploration).`,
    requirementIds: [],
    assignee: 'Unassigned',
    createdAt: now,
    updatedAt: now,
  };
}

export function AgenticBrowserPanel({
  project,
  discoveryState,
  environments,
  activeEnv,
  onSelectEnvId,
  onOpenProjectEnvironments,
  onUpdateAppDiscovery,
  onPromoteRequirements,
  onLogBug,
  onSwitchTab,
  onJumpToBugs,
  onJumpToRequirements,
}: AgenticBrowserPanelProps) {
  const [customUrl, setCustomUrl] = useState(activeEnv?.baseUrl ?? '');
  const [goal, setGoal] = useState(GOAL_PRESETS[0].goal);
  const [viewport, setViewport] = useState<AgentViewportPreset>('desktop');
  const [safeMode, setSafeMode] = useState(true);
  const [maxPages, setMaxPages] = useState(5);

  const [isRunning, setIsRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [showMcpDrawer, setShowMcpDrawer] = useState(false);
  const [showAuthDrawer, setShowAuthDrawer] = useState(false);
  const [authStorageInput, setAuthStorageInput] = useState('');
  const [authStorageError, setAuthStorageError] = useState<string | null>(null);
  const [runnerCaps, setRunnerCaps] = useState<RunnerCapabilitiesResponse | null>(null);
  const [isExportingZip, setIsExportingZip] = useState(false);
  const [leftTab, setLeftTab] = useState<'trace' | 'snapshot'>('trace');
  const [outputTab, setOutputTab] = useState<OutputTab>('bugs');

  // Live session state hydrated from discoveryState
  const [trace, setTrace] = useState<AgentTraceStep[]>(discoveryState.lastAgentTrace ?? []);
  const [snapshots, setSnapshots] = useState<AgentPageSnapshot[]>([]);
  const [selectedSnapshotRoute, setSelectedSnapshotRoute] = useState<string | null>(null);
  const [findings, setFindings] = useState<AgentBugFinding[]>(discoveryState.agentFindings ?? []);
  const [liveFlows, setLiveFlows] = useState<DiscoveredAppFlow[]>(discoveryState.flows);
  const [pendingApprovals, setPendingApprovals] = useState<DiscoveryAgentQuestion[]>(
    discoveryState.questions.filter((q) => q.status === 'pending'),
  );
  const [playwrightSpec, setPlaywrightSpec] = useState(
    discoveryState.lastAgentPlaywrightSpec ?? '',
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const traceEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    fetchRunnerCapabilities()
      .then((caps) => {
        if (active) setRunnerCaps(caps);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (activeEnv?.baseUrl) {
      setCustomUrl(activeEnv.baseUrl);
      if (activeEnv.safeMode || activeEnv.name === 'Live' || activeEnv.name === 'Production') {
        setSafeMode(true);
      }
    }
  }, [activeEnv]);

  useEffect(() => {
    traceEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [trace.length]);

  const activeSnapshot = useMemo(
    () =>
      snapshots.find((s) => s.routePattern === selectedSnapshotRoute) ??
      snapshots[snapshots.length - 1] ??
      null,
    [snapshots, selectedSnapshotRoute],
  );

  const totalTokensSaved = useMemo(
    () => snapshots.reduce((sum, s) => sum + s.estimatedTokensSaved, 0),
    [snapshots],
  );

  const totalCapturedLocators = useMemo(() => {
    if (snapshots.length > 0) {
      return snapshots.flatMap((s) =>
        s.elements.map((el) => ({ ...el, routePattern: s.routePattern })),
      );
    }
    return discoveryState.pages.flatMap((p) =>
      p.locators.map((l, idx) => ({
        ref: `@e${idx + 1}`,
        role: l.elementType,
        label: l.label,
        selector: l.selector,
        tier: l.tier,
        region: l.region,
        routePattern: p.routePattern,
        redacted: false,
      })),
    );
  }, [snapshots, discoveryState.pages]);

  const nextReqSequenceStart = useMemo(() => {
    const existingIds = [
      ...(project.customRequirements ?? []).map((r) => r.id),
      ...project.suites.flatMap((s) => s.requirements.map((r) => r.id)),
    ];
    let maxNum = 0;
    for (const id of existingIds) {
      const m = /^REQ-(\d+)$/i.exec(id.trim());
      if (m) {
        const n = Number(m[1]);
        if (n > maxNum) maxNum = n;
      }
    }
    return maxNum + 1;
  }, [project.customRequirements, project.suites]);

  const mcpEndpoint = useMemo(() => {
    if (typeof window === 'undefined') return 'https://your-app/api/mcp';
    return `${window.location.origin}/api/mcp`;
  }, []);

  const mcpConfigJson = useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            'testweave-qa-browser': {
              url: mcpEndpoint,
              transport: 'http',
            },
          },
        },
        null,
        2,
      ),
    [mcpEndpoint],
  );

  const handleCopy = (key: string, value: string) => {
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedId(key);
    window.setTimeout(() => setCopiedId(null), 1600);
  };

  const handleLaunchAgent = async () => {
    const target = customUrl.trim();
    if (!/^https?:\/\//i.test(target)) {
      setErrorMsg('Enter a valid public http:// or https:// target URL to start the AI QA Agent.');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsRunning(true);
    setErrorMsg(null);
    setStatusNotice(null);
    setTrace([]);
    setSnapshots([]);
    setSelectedSnapshotRoute(null);
    setFindings([]);
    setLeftTab('trace');

    const localTrace: AgentTraceStep[] = [];
    const localBugs: AgentBugFinding[] = [];
    const localFlows: DiscoveredAppFlow[] = [];
    const localApprovals: DiscoveryAgentQuestion[] = [];

    let parsedStorageState: Record<string, unknown> | undefined;
    if (authStorageInput.trim()) {
      try {
        const candidate = JSON.parse(authStorageInput.trim()) as unknown;
        if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
          setErrorMsg('Auth storageState must be a valid JSON object containing cookies or origins.');
          setIsRunning(false);
          return;
        }
        parsedStorageState = candidate as Record<string, unknown>;
        setAuthStorageError(null);
      } catch {
        setAuthStorageError('Invalid JSON — check your Playwright storageState export.');
        setErrorMsg('Invalid auth storageState JSON. Fix or clear it before launching.');
        setIsRunning(false);
        return;
      }
    }

    try {
      await runAgenticQaBrowser(
        {
          projectName: project.name,
          environmentName: activeEnv?.name ?? 'Custom',
          baseUrl: target,
          goal: goal.trim() || GOAL_PRESETS[0].goal,
          viewport,
          safeMode,
          maxPages,
          excludePatterns: discoveryState.scope.excludePatterns,
          knowledgeBaseContext: formatKnowledgeBaseContext(project),
          ...(parsedStorageState ? { storageState: parsedStorageState } : {}),
        },
        {
          onTrace: (step) => {
            localTrace.push(step);
            setTrace([...localTrace]);
          },
          onSnapshot: (snap) => {
            setSnapshots((prev) => {
              const filtered = prev.filter((p) => p.routePattern !== snap.routePattern);
              return [...filtered, snap];
            });
            setSelectedSnapshotRoute(snap.routePattern);
          },
          onBug: (bug) => {
            localBugs.push(bug);
            setFindings([...localBugs]);
          },
          onFlow: (flow) => {
            localFlows.push(flow);
            setLiveFlows((prev) => [flow, ...prev.filter((f) => f.title !== flow.title)]);
          },
          onApproval: (q) => {
            localApprovals.push(q);
            setPendingApprovals((prev) => [...prev, q]);
          },
          onDone: (payload: AgenticBrowserDonePayload) => {
            const mergedPages = mergeDiscoveredPages(discoveryState.pages, payload.pages);
            const mergedFlows = mergeDiscoveredFlows(discoveryState.flows, payload.flows);
            const mergedQuestions = mergeDiscoveryQuestions(
              discoveryState.questions,
              payload.questions,
            );
            setFindings(payload.bugs);
            setLiveFlows(mergedFlows);
            setPlaywrightSpec(payload.playwrightSpec);
            setPendingApprovals(mergedQuestions.filter((q) => q.status === 'pending'));

            onUpdateAppDiscovery({
              ...discoveryState,
              pages: mergedPages,
              flows: mergedFlows,
              questions: mergedQuestions,
              agentFindings: payload.bugs,
              lastAgentTrace: localTrace,
              lastAgentPlaywrightSpec: payload.playwrightSpec,
              lastCrawledAt: new Date().toISOString(),
              lastEnvironmentName: activeEnv?.name ?? 'Custom',
              lastCrawlSummary: payload.summary,
            });

            setStatusNotice(payload.summary);
            if (payload.bugs.length > 0) setOutputTab('bugs');
            else if (payload.flows.length > 0) setOutputTab('flows');
          },
          onError: (msg) => {
            setErrorMsg(msg);
          },
        },
        controller.signal,
      );
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        setStatusNotice('Agent run stopped by user.');
      } else {
        setErrorMsg(
          err instanceof Error ? err.message : 'Unable to complete autonomous QA exploration.',
        );
      }
    } finally {
      setIsRunning(false);
    }
  };

  const handleStopAgent = () => {
    abortRef.current?.abort();
    setIsRunning(false);
  };

  const handleLogSingleFinding = (finding: AgentBugFinding) => {
    if (!onLogBug || finding.status === 'logged') return;
    const bug = makeBugReportFromFinding({
      finding,
      project,
      envName: activeEnv?.name ?? 'QA',
    });
    onLogBug(bug);

    const updatedFindings = findings.map((f) =>
      f.id === finding.id ? { ...f, status: 'logged' as const, loggedBugId: bug.id } : f,
    );
    setFindings(updatedFindings);
    onUpdateAppDiscovery({
      ...discoveryState,
      agentFindings: updatedFindings,
    });
    setStatusNotice(`Logged ${bug.id} to Bug Tracker: ${bug.title}`);
  };

  const handleLogAllOpenFindings = () => {
    if (!onLogBug) return;
    const openItems = findings.filter((f) => f.status === 'open');
    if (openItems.length === 0) return;

    const existingNums = (project.bugs ?? [])
      .map((b) => {
        const m = /(\d+)$/.exec(b.id);
        return m ? Number(m[1]) : 0;
      })
      .filter((n) => Number.isFinite(n));
    let nextNum = (existingNums.length ? Math.max(...existingNums) : 0) + 1;

    const idMap = new Map<string, string>();
    for (const item of openItems) {
      const bugId = `BUG-${String(nextNum++).padStart(3, '0')}`;
      idMap.set(item.id, bugId);
      const baseBug = makeBugReportFromFinding({
        finding: item,
        project,
        envName: activeEnv?.name ?? 'QA',
      });
      onLogBug({ ...baseBug, id: bugId });
    }

    const updatedFindings = findings.map((f) =>
      idMap.has(f.id) ? { ...f, status: 'logged' as const, loggedBugId: idMap.get(f.id) } : f,
    );
    setFindings(updatedFindings);
    onUpdateAppDiscovery({
      ...discoveryState,
      agentFindings: updatedFindings,
    });
    setStatusNotice(`Logged ${openItems.length} finding(s) directly to Bug Tracker.`);
  };

  const handleDismissFinding = (findingId: string) => {
    const updated = findings.map((f) =>
      f.id === findingId ? { ...f, status: 'dismissed' as const } : f,
    );
    setFindings(updated);
    onUpdateAppDiscovery({ ...discoveryState, agentFindings: updated });
  };

  const handlePromoteFlow = (flow: DiscoveredAppFlow, alsoGenerateCases: boolean) => {
    const reqId = `REQ-${String(nextReqSequenceStart).padStart(3, '0')}`;
    const req = convertFlowToRequirement({
      flow,
      reqId,
      environmentName: activeEnv?.name ?? 'QA',
      baseUrl: customUrl,
    });
    const updatedFlows = discoveryState.flows.map((f) =>
      f.id === flow.id ? { ...f, promotedRequirementId: reqId } : f,
    );
    onUpdateAppDiscovery({ ...discoveryState, flows: updatedFlows });
    setLiveFlows((prev) =>
      prev.map((f) => (f.id === flow.id ? { ...f, promotedRequirementId: reqId } : f)),
    );
    onPromoteRequirements([req], {
      alsoGenerateTestCases: alsoGenerateCases,
      sourceLabel: 'Autonomous AI QA Agent',
    });
  };

  const handleDownloadSpec = () => {
    if (!playwrightSpec) return;
    const blob = new Blob([playwrightSpec], { type: 'text/typescript' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.key.toLowerCase()}-agent-qa.spec.ts`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadPomZip = async () => {
    setIsExportingZip(true);
    setErrorMsg(null);
    try {
      const compiled = compilePlaywrightProject(
        { ...project, appDiscovery: discoveryState },
        { target: 'playwright-ts', includeHybridCases: true },
      );
      const files = compiled.files.map((f) => ({ path: f.path, content: f.content }));
      if (playwrightSpec && !files.some((f) => f.path.includes('agent-qa.spec.ts'))) {
        files.push({
          path: `tests/${project.key.toLowerCase()}-agent-qa.spec.ts`,
          content: playwrightSpec,
        });
      }
      const filename = await downloadPlaywrightZip({
        projectKey: project.key,
        framework: 'playwright-ts',
        files,
        includeCiWorkflow: true,
      });
      setStatusNotice(`Downloaded standalone Playwright framework: ${filename}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to export Playwright ZIP.');
    } finally {
      setIsExportingZip(false);
    }
  };

  const openBugsCount = findings.filter((f) => f.status === 'open').length;

  return (
    <div className="space-y-4">
      {/* Control Deck */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 text-blue-700 border border-blue-100">
              <Bot className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Autonomous AI QA Browser
              </h2>
              <p className="text-[11px] text-slate-500">
                No manual recording required — reads compact{' '}
                <code className="font-mono text-slate-700">@ref</code> page snapshots, masks
                passwords, maps locators &amp; flows, and hunts bugs end-to-end.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {runnerCaps && (
              <span
                className="text-[11px] text-slate-600 whitespace-nowrap"
                title={runnerCaps.setupNote}
              >
                Engine:{' '}
                <strong className={runnerCaps.realBrowserReady ? 'text-emerald-700' : 'text-amber-700'}>
                  {runnerCaps.mode === 'cdp'
                    ? runnerCaps.cdpProviderHint || 'CDP Browser'
                    : runnerCaps.mode === 'local-playwright'
                      ? 'Local Playwright'
                      : 'HTTP Audit'}
                </strong>
              </span>
            )}

            <button
              type="button"
              onClick={() => setShowAuthDrawer((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                authStorageInput.trim()
                  ? 'border-blue-300 bg-blue-50 text-blue-800'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>{authStorageInput.trim() ? 'Auth Loaded' : 'Auth Session'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowMcpDrawer((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Plug className="h-3.5 w-3.5 text-blue-700" />
              <span>MCP Connect</span>
            </button>

            <button
              type="button"
              onClick={() => setSafeMode((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                safeMode
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-amber-200 bg-amber-50 text-amber-800'
              }`}
              title="Safe Mode redacts password fields and pauses before destructive actions or external origins."
            >
              {safeMode ? (
                <ShieldCheck className="h-3.5 w-3.5" />
              ) : (
                <ShieldAlert className="h-3.5 w-3.5" />
              )}
              <span>Safe Mode {safeMode ? 'ON' : 'OFF'}</span>
            </button>
          </div>
        </div>

        {/* Optional In-Memory Playwright storageState Drawer for Authenticated Staging Apps */}
        {showAuthDrawer && (
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  Optional Test-Account Auth Session (Playwright storageState JSON)
                </div>
                <p className="text-[11px] text-slate-600">
                  Kept only in memory for this run (never saved to project storage). Use dedicated
                  staging/test account cookies only.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAuthDrawer(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <textarea
              rows={4}
              value={authStorageInput}
              onChange={(e) => {
                setAuthStorageInput(e.target.value);
                setAuthStorageError(null);
              }}
              placeholder='{"cookies":[{"name":"session","value":"...","domain":"staging.example.com","path":"/","httpOnly":true,"secure":true,"sameSite":"Lax"}]}'
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 font-mono text-[11px] text-slate-900"
            />
            {authStorageError && (
              <p className="text-[11px] font-medium text-red-700">{authStorageError}</p>
            )}
            <div className="flex items-center justify-end gap-2">
              {authStorageInput && (
                <button
                  type="button"
                  onClick={() => {
                    setAuthStorageInput('');
                    setAuthStorageError(null);
                  }}
                  className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowAuthDrawer(false)}
                className="rounded bg-slate-900 px-3 py-1 text-[11px] font-medium text-white hover:bg-slate-800"
              >
                Done
              </button>
            </div>
          </div>
        )}

        {/* MCP Connection Snippet */}
        {showMcpDrawer && (
          <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-3.5 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  Connect External AI Agents via MCP (Claude Code, Cursor, VS Code, Codex)
                </div>
                <p className="text-[11px] text-slate-600">
                  Expose TestWeave&apos;s token-efficient page snapshot and link-health tools to
                  your coding assistant.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowMcpDrawer(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="relative">
              <pre className="overflow-x-auto rounded-md border border-slate-200 bg-slate-900 p-3 font-mono text-[11px] text-slate-100">
                {mcpConfigJson}
              </pre>
              <button
                type="button"
                onClick={() => handleCopy('mcp', mcpConfigJson)}
                className="absolute right-2 top-2 inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
              >
                {copiedId === 'mcp' ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    <span>Copy JSON</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* Environment + URL + Viewport + Pages */}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
          <div className="lg:col-span-2">
            <div className="flex items-center justify-between">
              <label className="block text-[11px] font-semibold text-slate-600">Environment</label>
              <button
                type="button"
                onClick={onOpenProjectEnvironments}
                className="text-[11px] text-blue-700 hover:underline"
              >
                <Settings2 className="inline h-3 w-3 mr-0.5" />
                Edit
              </button>
            </div>
            <select
              value={activeEnv?.id ?? ''}
              onChange={(e) => onSelectEnvId(e.target.value)}
              disabled={isRunning || environments.length === 0}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
            >
              {environments.length === 0 ? (
                <option value="">Custom URL</option>
              ) : (
                environments.map((env) => (
                  <option key={env.id} value={env.id}>
                    {env.name}
                    {env.safeMode ? ' (Safe)' : ''}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="lg:col-span-5">
            <label className="block text-[11px] font-semibold text-slate-600">
              Target Website URL
            </label>
            <input
              type="url"
              value={customUrl}
              onChange={(e) => setCustomUrl(e.target.value)}
              placeholder="https://example.com"
              disabled={isRunning}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900"
            />
          </div>

          <div className="lg:col-span-3">
            <label className="block text-[11px] font-semibold text-slate-600">Viewport Profile</label>
            <div className="mt-1 grid grid-cols-3 rounded-md border border-slate-300 bg-slate-50 p-0.5">
              {(
                [
                  { id: 'desktop', label: 'Desktop', icon: Monitor },
                  { id: 'tablet', label: 'Tablet', icon: Tablet },
                  { id: 'mobile', label: 'Mobile', icon: Smartphone },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  disabled={isRunning}
                  onClick={() => setViewport(id)}
                  className={`inline-flex items-center justify-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                    viewport === id
                      ? 'bg-white text-blue-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="lg:col-span-2">
            <label className="block text-[11px] font-semibold text-slate-600">Page Budget</label>
            <input
              type="number"
              min={1}
              max={8}
              value={maxPages}
              onChange={(e) => setMaxPages(Math.max(1, Math.min(8, Number(e.target.value) || 1)))}
              disabled={isRunning}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums"
            />
          </div>
        </div>

        {/* Mission Goal & Presets */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-[11px] font-semibold text-slate-600">
              Agent QA Mission
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              {GOAL_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  disabled={isRunning}
                  onClick={() => setGoal(preset.goal)}
                  className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              disabled={isRunning}
              placeholder="Describe what the AI QA Agent should test, audit, and map..."
              className="flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
            />
            {isRunning ? (
              <button
                type="button"
                onClick={handleStopAgent}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-xs font-medium text-white hover:bg-red-700 whitespace-nowrap shrink-0"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                <span>Stop Agent</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleLaunchAgent}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>Launch AI QA Agent</span>
              </button>
            )}
          </div>
        </div>

        {/* Live Error / Notice */}
        {errorMsg && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700"
          >
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}
        {statusNotice && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-800">
            <div className="flex items-start gap-2 min-w-0 flex-1">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
              <span>{statusNotice}</span>
            </div>
            {totalTokensSaved > 0 && (
              <span className="font-mono text-[11px] font-semibold text-emerald-900 tabular-nums whitespace-nowrap">
                ~{totalTokensSaved.toLocaleString()} tokens saved
              </span>
            )}
          </div>
        )}
      </div>

      {/* 2-Column Live Execution Console & End-to-End Outputs */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* LEFT: Live Agent Trace & Token-Efficient Snapshot */}
        <div className="xl:col-span-5 flex flex-col rounded-xl border border-slate-200 bg-white overflow-hidden min-h-[460px]">
          <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/80 px-4 py-2.5">
            <div className="flex items-center gap-4 text-xs">
              <button
                type="button"
                onClick={() => setLeftTab('trace')}
                className={`inline-flex items-center gap-1.5 border-b-2 pb-1 -mb-2.5 transition-colors ${
                  leftTab === 'trace'
                    ? 'border-blue-700 font-semibold text-blue-700'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                <Terminal className="h-3.5 w-3.5" />
                <span>Live Trace ({trace.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setLeftTab('snapshot')}
                className={`inline-flex items-center gap-1.5 border-b-2 pb-1 -mb-2.5 transition-colors ${
                  leftTab === 'snapshot'
                    ? 'border-blue-700 font-semibold text-blue-700'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                <Eye className="h-3.5 w-3.5" />
                <span>@ref Snapshot ({snapshots.length})</span>
              </button>
            </div>
            {isRunning && (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-blue-700">
                <Loader2 className="h-3 w-3 animate-spin" />
                <span>Exploring...</span>
              </span>
            )}
          </div>

          {leftTab === 'trace' ? (
            <div className="flex-1 overflow-y-auto p-3.5 space-y-2 max-h-[520px]">
              {trace.length === 0 ? (
                <div className="flex h-full min-h-[300px] flex-col items-center justify-center text-center px-4">
                  <Bot className="h-8 w-8 text-slate-300" />
                  <p className="mt-2.5 text-xs font-medium text-slate-700">
                    Ready to explore autonomously
                  </p>
                  <p className="mt-1 max-w-xs text-[11px] leading-relaxed text-slate-500">
                    Click <strong>Launch AI QA Agent</strong> to watch live tool calls, Safe Mode
                    guards, snapshot parsing, flow mapping, and real-time bug detection.
                  </p>
                </div>
              ) : (
                trace.map((step) => {
                  const tone =
                    step.kind === 'bug'
                      ? 'border-red-200 bg-red-50/70'
                      : step.kind === 'flow'
                        ? 'border-emerald-200 bg-emerald-50/60'
                        : step.kind === 'approval'
                          ? 'border-amber-200 bg-amber-50/70'
                          : step.kind === 'warning'
                            ? 'border-amber-200 bg-amber-50/40'
                            : step.kind === 'done'
                              ? 'border-blue-200 bg-blue-50/60'
                              : 'border-slate-200 bg-slate-50/50';
                  return (
                    <div key={step.id} className={`rounded-lg border px-3 py-2 text-xs ${tone}`}>
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-semibold text-slate-900">{step.title}</span>
                        <span className="font-mono text-[10px] text-slate-400 shrink-0 tabular-nums">
                          {new Date(step.timestamp).toLocaleTimeString([], {
                            hour12: false,
                            hour: '2-digit',
                            minute: '2-digit',
                            second: '2-digit',
                          })}
                        </span>
                      </div>
                      {step.detail && (
                        <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600">
                          {step.detail}
                        </p>
                      )}
                    </div>
                  );
                })
              )}
              <div ref={traceEndRef} />
            </div>
          ) : (
            <div className="flex flex-1 flex-col min-h-[360px] max-h-[520px]">
              {snapshots.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center p-6 text-center text-xs text-slate-500">
                  <Eye className="h-7 w-7 text-slate-300 mb-2" />
                  <span>
                    Compact token-efficient <code>@ref</code> snapshots appear here as the agent
                    visits pages.
                  </span>
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-2 overflow-x-auto border-b border-slate-200 bg-slate-50 px-3 py-2">
                    {snapshots.map((snap) => (
                      <button
                        key={snap.routePattern}
                        type="button"
                        onClick={() => setSelectedSnapshotRoute(snap.routePattern)}
                        className={`rounded px-2 py-1 font-mono text-[11px] whitespace-nowrap border ${
                          activeSnapshot?.routePattern === snap.routePattern
                            ? 'border-blue-300 bg-blue-50 font-semibold text-blue-700'
                            : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {snap.routePattern} ({snap.httpStatus || 'ERR'})
                      </button>
                    ))}
                  </div>
                  {activeSnapshot && (
                    <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 tabular-nums">
                        <span>
                          Raw HTML: {(activeSnapshot.rawHtmlBytes / 1024).toFixed(1)} KB → Snapshot:{' '}
                          {(activeSnapshot.snapshotBytes / 1024).toFixed(1)} KB
                        </span>
                        <span className="font-mono font-semibold text-emerald-700">
                          ~{activeSnapshot.estimatedTokensSaved.toLocaleString()} tokens saved
                        </span>
                      </div>
                      {activeSnapshot.screenshotDataUrl && (
                        <div className="overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
                          <img
                            src={activeSnapshot.screenshotDataUrl}
                            alt={`Rendered screenshot of ${activeSnapshot.routePattern}`}
                            className="w-full h-auto object-contain max-h-52"
                          />
                        </div>
                      )}
                      <pre className="whitespace-pre-wrap break-words rounded-lg border border-slate-200 bg-slate-900 p-3 font-mono text-[11px] leading-relaxed text-slate-100">
                        {activeSnapshot.textTree}
                      </pre>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* Inline Safe Mode Approvals Banner */}
          {pendingApprovals.length > 0 && (
            <div className="border-t border-amber-200 bg-amber-50/70 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-amber-900">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-700" />
                <span>
                  <strong>{pendingApprovals.length}</strong> Safe Mode approval(s) queued
                </span>
              </div>
              {onSwitchTab && (
                <button
                  type="button"
                  onClick={() => onSwitchTab('questions')}
                  className="text-[11px] font-semibold text-amber-900 hover:underline whitespace-nowrap"
                >
                  Review Queue →
                </button>
              )}
            </div>
          )}
        </div>

        {/* RIGHT: Bugs, Flows & Requirements, Locators, Playwright Spec */}
        <div className="xl:col-span-7 flex flex-col rounded-xl border border-slate-200 bg-white overflow-hidden min-h-[460px]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/80 px-4 py-2.5">
            <div className="flex items-center gap-4 text-xs overflow-x-auto">
              <button
                type="button"
                onClick={() => setOutputTab('bugs')}
                className={`inline-flex items-center gap-1.5 border-b-2 pb-1 -mb-2.5 whitespace-nowrap ${
                  outputTab === 'bugs'
                    ? 'border-blue-700 font-semibold text-blue-700'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                <Bug className="h-3.5 w-3.5" />
                <span>Issues ({findings.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setOutputTab('flows')}
                className={`inline-flex items-center gap-1.5 border-b-2 pb-1 -mb-2.5 whitespace-nowrap ${
                  outputTab === 'flows'
                    ? 'border-blue-700 font-semibold text-blue-700'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                <Route className="h-3.5 w-3.5" />
                <span>Flows ({liveFlows.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setOutputTab('locators')}
                className={`inline-flex items-center gap-1.5 border-b-2 pb-1 -mb-2.5 whitespace-nowrap ${
                  outputTab === 'locators'
                    ? 'border-blue-700 font-semibold text-blue-700'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                <Crosshair className="h-3.5 w-3.5" />
                <span>Locators ({totalCapturedLocators.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setOutputTab('requests')}
                className={`inline-flex items-center gap-1.5 border-b-2 pb-1 -mb-2.5 whitespace-nowrap ${
                  outputTab === 'requests'
                    ? 'border-blue-700 font-semibold text-blue-700'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                <Network className="h-3.5 w-3.5" />
                <span>Requests</span>
              </button>
              <button
                type="button"
                onClick={() => setOutputTab('speed')}
                className={`inline-flex items-center gap-1.5 border-b-2 pb-1 -mb-2.5 whitespace-nowrap ${
                  outputTab === 'speed'
                    ? 'border-blue-700 font-semibold text-blue-700'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                <Gauge className="h-3.5 w-3.5" />
                <span>Speed</span>
              </button>
              <button
                type="button"
                onClick={() => setOutputTab('security')}
                className={`inline-flex items-center gap-1.5 border-b-2 pb-1 -mb-2.5 whitespace-nowrap ${
                  outputTab === 'security'
                    ? 'border-blue-700 font-semibold text-blue-700'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                <Shield className="h-3.5 w-3.5" />
                <span>Security</span>
              </button>
              <button
                type="button"
                onClick={() => setOutputTab('playwright')}
                className={`inline-flex items-center gap-1.5 border-b-2 pb-1 -mb-2.5 whitespace-nowrap ${
                  outputTab === 'playwright'
                    ? 'border-blue-700 font-semibold text-blue-700'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                <Code2 className="h-3.5 w-3.5" />
                <span>Playwright</span>
              </button>
            </div>

            {outputTab === 'bugs' && onLogBug && openBugsCount > 0 && (
              <button
                type="button"
                onClick={handleLogAllOpenFindings}
                className="inline-flex items-center gap-1 rounded-md bg-blue-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-800 whitespace-nowrap"
              >
                <Bug className="h-3 w-3" />
                <span>Log All ({openBugsCount})</span>
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-4 max-h-[520px]">
            {/* BUGS FOUND */}
            {outputTab === 'bugs' && (
              <div className="space-y-2.5">
                {findings.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-14 text-center text-xs text-slate-500">
                    <Bug className="h-7 w-7 text-slate-300 mb-2" />
                    <span>
                      Auto-detected bugs (broken links, HTTP errors, missing labels, security
                      headers, and form issues) stream here in real time.
                    </span>
                  </div>
                ) : (
                  findings.map((finding) => (
                    <div
                      key={finding.id}
                      className={`rounded-lg border p-3 space-y-1.5 ${
                        finding.status === 'dismissed'
                          ? 'border-slate-200 bg-slate-50/70 opacity-60'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-block rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${SEVERITY_STYLES[finding.severity]}`}
                            >
                              {finding.severity}
                            </span>
                            <span className="font-mono text-[10px] text-slate-500">
                              {finding.routePattern}
                            </span>
                            <span className="text-[10px] text-slate-400">· {finding.category}</span>
                            {finding.status === 'logged' && finding.loggedBugId && (
                              <span className="font-mono text-[10px] font-semibold text-emerald-700">
                                Logged as {finding.loggedBugId}
                              </span>
                            )}
                          </div>
                          <div className="text-xs font-semibold text-slate-900">
                            {finding.title}
                          </div>
                          <p className="text-[11px] leading-relaxed text-slate-600">
                            {finding.description}
                          </p>
                        </div>

                        {finding.status === 'open' && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            {onLogBug && (
                              <button
                                type="button"
                                onClick={() => handleLogSingleFinding(finding)}
                                className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-100 whitespace-nowrap"
                              >
                                <Bug className="h-3 w-3" />
                                <span>Log Bug</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleDismissFinding(finding.id)}
                              className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-500 hover:bg-slate-50"
                            >
                              Dismiss
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="rounded bg-slate-50 px-2.5 py-1.5 font-mono text-[10px] text-slate-700 border border-slate-100">
                        Evidence: {finding.evidence}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        <strong className="text-slate-700">Fix:</strong> {finding.recommendation}
                      </div>
                    </div>
                  ))
                )}

                {onJumpToBugs && findings.some((f) => f.status === 'logged') && (
                  <div className="pt-2 text-right">
                    <button
                      type="button"
                      onClick={onJumpToBugs}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline"
                    >
                      <span>Open Bug Tracker</span>
                      <ExternalLink className="h-3 w-3" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* FLOWS & REQUIREMENTS */}
            {outputTab === 'flows' && (
              <div className="space-y-3">
                {liveFlows.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-14 text-center text-xs text-slate-500">
                    <Route className="h-7 w-7 text-slate-300 mb-2" />
                    <span>
                      End-to-end user flows mapped by the AI agent appear here ready to promote to
                      Requirements &amp; Test Cases.
                    </span>
                  </div>
                ) : (
                  liveFlows.map((flow) => (
                    <div
                      key={flow.id}
                      className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-2"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-semibold text-slate-900">{flow.title}</span>
                            <span className="font-mono text-[11px] text-slate-500">
                              {flow.startRoute}
                            </span>
                            <span className="font-mono text-[10px] font-semibold text-slate-600">
                              {flow.priority}
                            </span>
                            {flow.promotedRequirementId && (
                              <span className="font-mono text-[10px] font-semibold text-emerald-700">
                                {flow.promotedRequirementId}
                              </span>
                            )}
                          </div>
                          <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                            {flow.description}
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handlePromoteFlow(flow, false)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                          >
                            <Check className="h-3 w-3 text-blue-700" />
                            <span>To Req</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handlePromoteFlow(flow, true)}
                            className="inline-flex items-center gap-1 rounded-md bg-blue-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-800 whitespace-nowrap"
                          >
                            <Sparkles className="h-3 w-3" />
                            <span>Req + Cases</span>
                          </button>
                        </div>
                      </div>

                      {flow.steps.length > 0 && (
                        <div className="rounded bg-slate-50 px-2.5 py-2 space-y-1 border border-slate-100">
                          {flow.steps.map((s, idx) => (
                            <div key={idx} className="text-[11px] text-slate-700 flex flex-wrap gap-1.5">
                              <span className="font-mono text-slate-400">{idx + 1}.</span>
                              <span className="font-semibold text-blue-700">{s.action}</span>
                              <span>{s.targetLabel}</span>
                              {s.locator && (
                                <code className="rounded bg-white px-1 font-mono text-[10px] border border-slate-200 text-slate-600">
                                  {s.locator}
                                </code>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))
                )}

                {onJumpToRequirements && liveFlows.some((f) => f.promotedRequirementId) && (
                  <div className="pt-1 text-right">
                    <button
                      type="button"
                      onClick={onJumpToRequirements}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline"
                    >
                      <span>View Requirements</span>
                      <ExternalLink className="h-3 w-3" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* LOCATORS */}
            {outputTab === 'locators' && (
              <div className="space-y-2">
                {totalCapturedLocators.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-14 text-center text-xs text-slate-500">
                    <Crosshair className="h-7 w-7 text-slate-300 mb-2" />
                    <span>
                      Ranked Playwright locators (data-testid, getByRole, getByLabel) will be
                      captured automatically during exploration.
                    </span>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                    {totalCapturedLocators.slice(0, 60).map((loc, idx) => (
                      <div
                        key={`${loc.routePattern}-${loc.selector}-${idx}`}
                        className="flex items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-slate-50"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[10px] text-slate-400">{loc.ref}</span>
                            <span className="font-medium text-slate-900 truncate">{loc.label}</span>
                            <span className="text-[10px] text-slate-400 shrink-0">
                              <Globe className="inline h-2.5 w-2.5 mr-0.5" />
                              {loc.routePattern}
                            </span>
                          </div>
                          <code className="block truncate font-mono text-[11px] text-blue-700 mt-0.5">
                            {loc.selector}
                          </code>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopy(`loc-${idx}`, loc.selector)}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[10px] font-medium text-slate-600 hover:bg-slate-50 shrink-0"
                        >
                          {copiedId === `loc-${idx}` ? (
                            <Check className="h-3 w-3 text-emerald-600" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          <span>{copiedId === `loc-${idx}` ? 'Copied' : loc.tier}</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* REQUESTS (REAL NETWORK CAPTURE) */}
            {outputTab === 'requests' && (
              <div className="space-y-3">
                {activeSnapshot?.networkEntries && activeSnapshot.networkEntries.length > 0 ? (
                  <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 overflow-hidden">
                    {activeSnapshot.networkEntries.map((req, idx) => (
                      <div key={idx} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 font-mono text-[11px]">
                            <span className="font-semibold text-slate-700">{req.method}</span>
                            <span className="truncate text-slate-800">{req.url}</span>
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {req.resourceType}
                            {req.failureText ? ` · ${req.failureText}` : ''}
                          </div>
                        </div>
                        <span
                          className={`font-mono text-[11px] font-semibold tabular-nums shrink-0 ${
                            req.failed ? 'text-red-700' : 'text-emerald-700'
                          }`}
                        >
                          {req.status || 'ERR'}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-12 text-center px-6 space-y-2">
                    <Network className="h-7 w-7 text-slate-300" />
                    <p className="text-xs font-medium text-slate-700">
                      {runnerCaps?.realBrowserReady
                        ? 'Run AI Explore to capture live XHR, fetch, and asset requests.'
                        : 'Live XHR/fetch capture requires a real Chromium browser'}
                    </p>
                    <p className="max-w-sm text-[11px] leading-relaxed text-slate-500">
                      {runnerCaps?.setupNote ||
                        'Configure PLAYWRIGHT_CDP_URL (Browserbase, Browserless, or Steel) or run TestWeave locally with Playwright installed.'}
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* SPEED (PERFORMANCE VITALS) */}
            {outputTab === 'speed' && (
              <div className="space-y-3">
                {activeSnapshot?.performanceMetrics ? (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {[
                      { label: 'TTFB', value: `${activeSnapshot.performanceMetrics.ttfbMs} ms` },
                      {
                        label: 'First Contentful Paint',
                        value:
                          activeSnapshot.performanceMetrics.fcpMs !== null
                            ? `${activeSnapshot.performanceMetrics.fcpMs} ms`
                            : 'N/A',
                      },
                      { label: 'DOM Content Loaded', value: `${activeSnapshot.performanceMetrics.domContentLoadedMs} ms` },
                      { label: 'Page Load', value: `${activeSnapshot.performanceMetrics.loadEventMs} ms` },
                      {
                        label: 'Transfer Size',
                        value: `${(activeSnapshot.performanceMetrics.transferBytes / 1024).toFixed(1)} KB`,
                      },
                      { label: 'Requests', value: String(activeSnapshot.performanceMetrics.requestCount) },
                    ].map((metric) => (
                      <div key={metric.label} className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                        <div className="text-[11px] text-slate-500">{metric.label}</div>
                        <div className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                          {metric.value}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-12 text-center px-6 space-y-2">
                    <Gauge className="h-7 w-7 text-slate-300" />
                    <p className="text-xs font-medium text-slate-700">
                      {runnerCaps?.realBrowserReady
                        ? 'Run AI Explore to capture real page timing vitals.'
                        : 'Timing vitals require a real Chromium browser'}
                    </p>
                    <p className="max-w-sm text-[11px] leading-relaxed text-slate-500">
                      HTTP Audit mode captures HTML size and response status. Connect a Playwright/CDP
                      browser to record TTFB, FCP, DOM load, and total asset weight.
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* SECURITY (HEADERS & COOKIE FLAGS) */}
            {outputTab === 'security' && (
              <div className="space-y-4">
                {!activeSnapshot ? (
                  <div className="flex flex-col items-center justify-center py-12 text-center text-xs text-slate-500">
                    <Shield className="h-7 w-7 text-slate-300 mb-2" />
                    <span>Run AI Explore to audit response security headers and cookie flags.</span>
                  </div>
                ) : (
                  <>
                    <div className="rounded-lg border border-slate-200 p-3.5 space-y-1.5">
                      <div className="text-xs font-semibold text-slate-900">
                        Security Headers — {activeSnapshot.routePattern}
                      </div>
                      {activeSnapshot.missingHeaders.length === 0 ? (
                        <p className="text-xs text-emerald-700">
                          All checked browser security headers (CSP, X-Frame-Options, XCTO, HSTS, Referrer-Policy) were present.
                        </p>
                      ) : (
                        <div className="text-xs text-amber-800">
                          Missing: {activeSnapshot.missingHeaders.join(' · ')}
                        </div>
                      )}
                    </div>

                    <div className="rounded-lg border border-slate-200 p-3.5 space-y-2">
                      <div className="text-xs font-semibold text-slate-900">Cookies Audit</div>
                      {activeSnapshot.cookieAudit && activeSnapshot.cookieAudit.length > 0 ? (
                        <div className="divide-y divide-slate-100 text-xs">
                          {activeSnapshot.cookieAudit.map((c, idx) => (
                            <div key={idx} className="flex items-center justify-between gap-2 py-1.5">
                              <span className="font-mono text-slate-800 truncate">{c.name}</span>
                              <span className="text-[11px] text-slate-600 tabular-nums whitespace-nowrap">
                                HttpOnly: {c.httpOnly ? 'Yes' : 'No'} · Secure: {c.secure ? 'Yes' : 'No'} · SameSite: {c.sameSite}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[11px] text-slate-500">
                          {runnerCaps?.realBrowserReady
                            ? 'No cookies were set on this route.'
                            : 'Full browser cookie flag inspection activates when running with Playwright or CDP.'}
                        </p>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* PLAYWRIGHT SPEC & UNIFIED POM ZIP */}
            {outputTab === 'playwright' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900">
                      Standalone Playwright Framework (TypeScript POM + GitHub Actions CI)
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Includes linked locators, page objects, specs, and CI workflow to run headless anywhere.
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isExportingZip}
                    onClick={handleDownloadPomZip}
                    className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap"
                  >
                    {isExportingZip ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Package className="h-3.5 w-3.5" />
                    )}
                    <span>Download Full POM ZIP</span>
                  </button>
                </div>

                {!playwrightSpec ? (
                  <div className="flex flex-col items-center justify-center py-10 text-center text-xs text-slate-500">
                    <Code2 className="h-7 w-7 text-slate-300 mb-2" />
                    <span>
                      Run AI Explore to preview an instant spec file, or download the full compiled
                      Playwright framework ZIP above.
                    </span>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs text-slate-600">
                        {project.key.toLowerCase()}-agent-qa.spec.ts
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleCopy('spec', playwrightSpec)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          {copiedId === 'spec' ? (
                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          <span>{copiedId === 'spec' ? 'Copied' : 'Copy Code'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleDownloadSpec}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>.spec.ts</span>
                        </button>
                      </div>
                    </div>
                    <pre className="overflow-x-auto rounded-lg border border-slate-200 bg-slate-900 p-3.5 font-mono text-[11px] leading-relaxed text-slate-100">
                      {playwrightSpec}
                    </pre>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

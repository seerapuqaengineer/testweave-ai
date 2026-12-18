import { useRef, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Code2,
  Crosshair,
  Database,
  Download,
  FileCode2,
  FileDiff,
  FileText,
  FolderGit2,
  GitBranch,
  Globe,
  Layers,
  Loader2,
  Map as MapIcon,
  Radio,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  analyzeGitRepoForExplore,
  fetchGitHubRepoDigest,
  synthesizeGuidedExploreArtifacts,
  type AnalyzeGitRepoResponse,
} from '../services/qaAgentApi';
import type {
  DiscoveryAgentQuestion,
  GeneratedTestDataset,
  ProjectAppDiscoveryState,
  ProjectEnvironmentConfig,
  ProjectRequirement,
  QAProject,
  RememberedDiscoveryRule,
  RepoSourceType,
} from '../types/qa';
import {
  mergeDiscoveredFlows,
  mergeDiscoveredPages,
  mergeDiscoveryQuestions,
} from '../utils/appDiscovery';
import {
  buildLocalRepoIndexerScript,
  isLocalDirectoryPickerSupported,
  parseUploadedRepoIndex,
  pickAndScanLocalGitRepo,
  type RepoFileDigest,
} from '../utils/repoExplorer';

type ConnectMode = 'local-folder' | 'github-url' | 'diff-or-index';
type RepoStage = 'connect' | 'review-qa' | 'complete';

interface RepoExplorePanelProps {
  project: QAProject;
  discoveryState: ProjectAppDiscoveryState;
  activeEnv: ProjectEnvironmentConfig | null;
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

function downloadScriptFile(filename: string, content: string) {
  const blob = new Blob([content], { type: 'application/javascript;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const SOURCE_LABELS: Record<RepoSourceType, string> = {
  'local-folder': 'Local Git Folder',
  'github-url': 'GitHub Repository',
  'git-diff': 'Git Diff / PR',
  'uploaded-index': 'Uploaded Repo Index',
};

export function RepoExplorePanel({
  project,
  discoveryState,
  activeEnv,
  onUpdateAppDiscovery,
  onSaveRememberedRuleToTestData,
  onSaveTestDataSet,
  onPromoteRequirements,
  onSwitchTab,
  onJumpToRequirements,
  onJumpToCases,
  onJumpToTestData,
  onOpenAutomationStudio,
}: RepoExplorePanelProps) {
  const existingRepo = discoveryState.repoIntelligence;
  const localPickerSupported = isLocalDirectoryPickerSupported();

  const [mode, setMode] = useState<ConnectMode>(
    localPickerSupported ? 'local-folder' : 'github-url',
  );
  const [stage, setStage] = useState<RepoStage>('connect');
  const [repoUrl, setRepoUrl] = useState(existingRepo?.repoUrl ?? '');
  const [branch, setBranch] = useState(existingRepo?.branch ?? '');
  const [focusNotes, setFocusNotes] = useState('');
  const [diffText, setDiffText] = useState('');
  const [diffLabel, setDiffLabel] = useState('');

  const [isScanning, setIsScanning] = useState(false);
  const [scanStatusText, setScanStatusText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [showSavedDetails, setShowSavedDetails] = useState(false);

  const [analysis, setAnalysis] = useState<AnalyzeGitRepoResponse | null>(null);
  const [scannedFilesPreview, setScannedFilesPreview] = useState<string[]>([]);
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
    apiCount: number;
    validationCount: number;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const runCodebaseAnalysis = async (params: {
    sourceType: RepoSourceType;
    repoLabel: string;
    repoUrl?: string;
    branch?: string;
    files?: RepoFileDigest[];
    diffText?: string;
  }) => {
    setScanStatusText('Analyzing routes, locators, form validation schemas, and APIs...');
    const result = await analyzeGitRepoForExplore({
      projectName: project.name,
      projectKey: project.key,
      environmentName: activeEnv?.name ?? 'Dev',
      baseUrl: activeEnv?.baseUrl ?? '',
      sourceType: params.sourceType,
      repoLabel: params.repoLabel,
      repoUrl: params.repoUrl,
      branch: params.branch,
      focusNotes: focusNotes.trim() || undefined,
      files: params.files,
      diffText: params.diffText,
      existingRoutes: discoveryState.pages.map((p) => p.routePattern),
      rememberedRules: discoveryState.rememberedRules,
    });

    setAnalysis(result);
    setScannedFilesPreview((params.files ?? []).map((f) => f.path));
    const initialRemember: Record<string, boolean> = {};
    result.questions.forEach((q) => {
      initialRemember[q.id] = true;
    });
    setRememberFlags(initialRemember);
    setAnswerDrafts({});
    setStage('review-qa');
  };

  const handleScanLocalFolder = async () => {
    setErrorMsg(null);
    setIsScanning(true);
    setScanStatusText('Selecting local Git repository folder...');
    try {
      const scanned = await pickAndScanLocalGitRepo();
      if (scanned.selectedFiles.length === 0) {
        throw new Error(
          'No scannable frontend, schema, or API source files were found in the selected folder.',
        );
      }
      setScanStatusText(
        `Scanned ${scanned.selectedFiles.length} high-signal files (${scanned.totalFilesVisited} checked, secrets redacted). Analyzing with AI...`,
      );
      await runCodebaseAnalysis({
        sourceType: 'local-folder',
        repoLabel: scanned.repoLabel,
        branch: branch.trim() || undefined,
        files: scanned.selectedFiles,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        // User canceled directory picker
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to scan local folder.');
      }
    } finally {
      setIsScanning(false);
      setScanStatusText('');
    }
  };

  const handleFetchAndAnalyzeGitHub = async () => {
    if (!repoUrl.trim()) {
      setErrorMsg('Enter a GitHub repository URL (e.g. https://github.com/owner/repo).');
      return;
    }
    setErrorMsg(null);
    setIsScanning(true);
    setScanStatusText('Fetching high-signal source files from GitHub...');
    try {
      const fetched = await fetchGitHubRepoDigest({
        repoUrl: repoUrl.trim(),
        branch: branch.trim() || undefined,
      });
      setBranch(fetched.branch);
      await runCodebaseAnalysis({
        sourceType: 'github-url',
        repoLabel: fetched.repoLabel,
        repoUrl: fetched.repoUrl,
        branch: fetched.branch,
        files: fetched.files,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to fetch GitHub repository.');
    } finally {
      setIsScanning(false);
      setScanStatusText('');
    }
  };

  const handleAnalyzeGitDiff = async () => {
    if (!diffText.trim()) {
      setErrorMsg('Paste a git diff or Pull Request diff to analyze change impact.');
      return;
    }
    setErrorMsg(null);
    setIsScanning(true);
    try {
      await runCodebaseAnalysis({
        sourceType: 'git-diff',
        repoLabel: diffLabel.trim() || `${project.name} PR Diff`,
        branch: branch.trim() || undefined,
        diffText: diffText.trim(),
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to analyze git diff.');
    } finally {
      setIsScanning(false);
      setScanStatusText('');
    }
  };

  const handleUploadRepoIndex = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg(null);
    setIsScanning(true);
    setScanStatusText(`Reading ${file.name}...`);
    try {
      const rawText = await file.text();
      const parsed = parseUploadedRepoIndex(rawText);
      await runCodebaseAnalysis({
        sourceType: 'uploaded-index',
        repoLabel: parsed.repoLabel,
        branch: branch.trim() || undefined,
        files: parsed.selectedFiles,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to parse qa-repo-index.json.');
    } finally {
      setIsScanning(false);
      setScanStatusText('');
    }
  };

  const handleDownloadIndexerScript = () => {
    const safeKey = project.key.toLowerCase().replace(/[^a-z0-9]/g, '') || 'qa';
    downloadScriptFile(
      `${safeKey}-scan-repo-for-qa.mjs`,
      buildLocalRepoIndexerScript(project.key),
    );
  };

  const handleDisconnectRepo = () => {
    const { repoIntelligence: _removed, ...rest } = discoveryState;
    onUpdateAppDiscovery(rest);
    setConfirmDisconnect(false);
    setShowSavedDetails(false);
  };

  const commitCodebaseState = (
    nextQuestions: DiscoveryAgentQuestion[],
    nextFlows = analysis?.flows ?? [],
    summaryText = analysis?.repoIntelligence.summary ?? '',
    extraRules: RememberedDiscoveryRule[] = [],
  ) => {
    if (!analysis) return;
    const now = new Date().toISOString();
    const mergedPages = mergeDiscoveredPages(discoveryState.pages, analysis.pages);
    const mergedFlows = mergeDiscoveredFlows(discoveryState.flows, nextFlows);
    const mergedQuestions = mergeDiscoveryQuestions(discoveryState.questions, nextQuestions);

    const ruleMap = new Map(
      discoveryState.rememberedRules.map((r) => [`${r.category}::${r.label.toLowerCase()}`, r]),
    );
    for (const rule of extraRules) {
      ruleMap.set(`${rule.category}::${rule.label.toLowerCase()}`, rule);
    }

    onUpdateAppDiscovery({
      ...discoveryState,
      pages: mergedPages,
      flows: mergedFlows,
      questions: mergedQuestions,
      rememberedRules: Array.from(ruleMap.values()),
      repoIntelligence: analysis.repoIntelligence,
      lastCrawledAt: now,
      lastEnvironmentName: activeEnv?.name ?? 'Codebase',
      lastCrawlSummary: summaryText,
    });
  };

  const handleSaveCodebaseMapOnly = () => {
    if (!analysis) return;
    commitCodebaseState(analysis.questions, analysis.flows, analysis.repoIntelligence.summary);
    const locatorsCount = analysis.pages.reduce((s, p) => s + p.locators.length, 0);
    setCompletionSummary({
      summary: analysis.repoIntelligence.summary,
      routesCount: analysis.pages.length,
      locatorsCount,
      flowsCount: analysis.flows.length,
      requirementsCount: 0,
      testDataRecords: 0,
      apiCount: analysis.repoIntelligence.apiEndpoints.length,
      validationCount: analysis.repoIntelligence.validationRules.length,
    });
    setStage('complete');
  };

  const handleSynthesizeCodebaseWithAnswers = async () => {
    if (!analysis) return;
    setIsSynthesizing(true);
    setErrorMsg(null);
    try {
      const answered = analysis.questions
        .map((q) => ({ q, answer: (answerDrafts[q.id] ?? '').trim() }))
        .filter((item) => item.answer.length > 0);

      const synth = await synthesizeGuidedExploreArtifacts({
        projectName: project.name,
        projectKey: project.key,
        environmentName: activeEnv?.name ?? 'Codebase',
        baseUrl: activeEnv?.baseUrl ?? analysis.repoIntelligence.repoUrl ?? '',
        pages: analysis.pages,
        flows: analysis.flows,
        detectedFields: analysis.detectedFields,
        qaAnswers: answered.map(({ q, answer }) => ({
          questionId: q.id,
          category: q.category,
          routePattern: q.routePattern,
          question: q.question,
          answer,
        })),
      });

      const now = new Date().toISOString();
      const updatedQuestions: DiscoveryAgentQuestion[] = analysis.questions.map((q) => {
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
      for (const { q, answer } of answered) {
        if (rememberFlags[q.id]) {
          const rule: RememberedDiscoveryRule = {
            id: `rule-repo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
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

      commitCodebaseState(updatedQuestions, synth.flows, synth.summary, newRules);

      if (synth.requirements.length > 0) {
        onPromoteRequirements(synth.requirements, {
          alsoGenerateTestCases: false,
          sourceLabel: `Explore System · Git Repo (${analysis.repoIntelligence.repoLabel})`,
        });
      }
      if (synth.testDataSet && onSaveTestDataSet) {
        onSaveTestDataSet(synth.testDataSet);
      }

      const locatorsCount = analysis.pages.reduce((s, p) => s + p.locators.length, 0);
      setCompletionSummary({
        summary: synth.summary,
        routesCount: analysis.pages.length,
        locatorsCount,
        flowsCount: synth.flows.length,
        requirementsCount: synth.requirements.length,
        testDataRecords: synth.testDataSet?.recordCount ?? 0,
        apiCount: analysis.repoIntelligence.apiEndpoints.length,
        validationCount: analysis.repoIntelligence.validationRules.length,
      });
      setStage('complete');
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Failed to synthesize Requirements and Test Data from repository analysis.',
      );
    } finally {
      setIsSynthesizing(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Connected Repository Status Strip (when previously synced) */}
      {existingRepo && stage === 'connect' && (
        <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span className="font-semibold text-emerald-700">Connected Codebase</span>
                <span aria-hidden="true">·</span>
                <span>{SOURCE_LABELS[existingRepo.sourceType]}</span>
                {existingRepo.branch && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 font-mono text-slate-700">
                      <GitBranch className="h-3 w-3" />
                      {existingRepo.branch}
                    </span>
                  </>
                )}
              </div>
              <h2 className="text-sm font-semibold text-slate-900">{existingRepo.repoLabel}</h2>
              <p className="max-w-3xl text-xs leading-relaxed text-slate-600">
                {existingRepo.summary}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowSavedDetails((prev) => !prev)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                {showSavedDetails ? 'Hide Codebase Rules' : 'View Validation Rules & APIs'}
              </button>
              {confirmDisconnect ? (
                <div className="flex items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={handleDisconnectRepo}
                    className="rounded-md bg-red-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-red-700 whitespace-nowrap"
                  >
                    Confirm Disconnect
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDisconnect(false)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDisconnect(true)}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700 whitespace-nowrap"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Disconnect</span>
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-slate-100 pt-3 text-xs tabular-nums">
            <div className="flex items-baseline gap-1.5">
              <span className="text-slate-500">Files Analyzed</span>
              <span className="font-mono font-semibold text-slate-900">
                {existingRepo.scannedFilesCount}
              </span>
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-slate-500">Validation Rules</span>
              <span className="font-mono font-semibold text-slate-900">
                {existingRepo.validationRules.length}
              </span>
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-slate-500">API Endpoints</span>
              <span className="font-mono font-semibold text-slate-900">
                {existingRepo.apiEndpoints.length}
              </span>
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-blue-700">Live Explore Synergy</span>
              <span className="font-medium text-blue-700">
                Active (auto-injected into Guided Live Explore Q&amp;A)
              </span>
            </div>
          </div>

          {showSavedDetails && (
            <div className="grid gap-5 border-t border-slate-200 pt-4 lg:grid-cols-2">
              <div>
                <h3 className="text-xs font-semibold text-slate-900">
                  Extracted Validation Rules ({existingRepo.validationRules.length})
                </h3>
                {existingRepo.validationRules.length === 0 ? (
                  <p className="mt-2 text-xs text-slate-500">No form validation schemas detected.</p>
                ) : (
                  <div className="mt-2 max-h-64 divide-y divide-slate-100 overflow-y-auto border-t border-slate-100 pr-1">
                    {existingRepo.validationRules.map((v, i) => (
                      <div key={`${v.field}-${i}`} className="py-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-slate-900">{v.field}</span>
                          <span className="font-mono text-[11px] text-slate-500">
                            {v.routeOrComponent}
                          </span>
                        </div>
                        <div className="mt-0.5 text-slate-600">{v.rule}</div>
                        {v.errorCopy && (
                          <div className="mt-0.5 font-mono text-[11px] text-amber-700">
                            Error: &ldquo;{v.errorCopy}&rdquo;
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h3 className="text-xs font-semibold text-slate-900">
                  Detected API Endpoints ({existingRepo.apiEndpoints.length})
                </h3>
                {existingRepo.apiEndpoints.length === 0 ? (
                  <p className="mt-2 text-xs text-slate-500">No backend API routes detected.</p>
                ) : (
                  <div className="mt-2 max-h-64 divide-y divide-slate-100 overflow-y-auto border-t border-slate-100 pr-1">
                    {existingRepo.apiEndpoints.map((api, i) => (
                      <div key={`${api.method}-${api.path}-${i}`} className="py-2 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[11px] font-semibold text-blue-700">
                            {api.method}
                          </span>
                          <span className="font-mono text-slate-900">{api.path}</span>
                          {api.authRequired && (
                            <span className="text-[11px] text-amber-700">· Auth Required</span>
                          )}
                        </div>
                        <div className="mt-0.5 text-slate-600">{api.purpose}</div>
                        {api.errorStatuses.length > 0 && (
                          <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                            Error statuses: {api.errorStatuses.join(', ')}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {errorMsg && (
        <div className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <div className="flex-1">{errorMsg}</div>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-xs font-medium text-red-700 hover:underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* STAGE 1: CONNECT REPOSITORY */}
      {stage === 'connect' && (
        <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-2xl">
              <h2 className="text-sm font-semibold text-slate-900">
                Connect Project Git Repository (White-Box Codebase Intelligence)
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Give Explore System direct visibility into your routes,{' '}
                <code className="font-mono">data-testid</code> / ARIA locators, form validation
                schemas (Zod/Yup/HTML5), and API contracts. Codebase rules automatically combine
                with <strong>Guided Live Explore</strong> and surface sharper product-intent QA
                questions instead of guesswork.
              </p>
            </div>

            <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 text-xs shrink-0">
              <button
                type="button"
                onClick={() => setMode('local-folder')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 font-medium transition-colors whitespace-nowrap ${
                  mode === 'local-folder'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FolderGit2 className="h-3.5 w-3.5" />
                <span>Local Git Folder</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('github-url')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 font-medium transition-colors whitespace-nowrap ${
                  mode === 'github-url'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Globe className="h-3.5 w-3.5" />
                <span>GitHub URL</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('diff-or-index')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 font-medium transition-colors whitespace-nowrap ${
                  mode === 'diff-or-index'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileDiff className="h-3.5 w-3.5" />
                <span>PR Diff / Indexer</span>
              </button>
            </div>
          </div>

          {/* Shared optional Focus Notes */}
          <div className="grid gap-3 sm:grid-cols-12 border-t border-slate-100 pt-4">
            <div className="sm:col-span-8">
              <label className="block text-[11px] font-medium text-slate-600">
                QA Focus Area (optional)
              </label>
              <input
                type="text"
                value={focusNotes}
                onChange={(e) => setFocusNotes(e.target.value)}
                placeholder="e.g. Focus on Event Registration form validations, ticket checkout APIs, and role guards"
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div className="sm:col-span-4">
              <label className="block text-[11px] font-medium text-slate-600">
                Branch / Release Tag (optional)
              </label>
              <input
                type="text"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                placeholder="main, develop, feat/registration"
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          {/* Mode 1: Local Git Folder */}
          {mode === 'local-folder' && (
            <div className="rounded-lg bg-slate-50 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1 max-w-2xl">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                    <ShieldCheck className="h-4 w-4 text-emerald-700" />
                    <span>Zero-Token Private &amp; Enterprise Git Folder Scan</span>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-600">
                    Works with <strong>GitHub, GitLab, Bitbucket, and private enterprise repos</strong>{' '}
                    already cloned on your machine—no OAuth apps or tokens required. Automatically
                    skips <span className="font-mono">.env*</span>, keys,{' '}
                    <span className="font-mono">node_modules</span>, and redacts secret patterns
                    before extracting routes, locators, validation rules, and APIs.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleScanLocalFolder}
                  disabled={isScanning || !localPickerSupported}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {isScanning ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>{scanStatusText || 'Scanning Repository...'}</span>
                    </>
                  ) : (
                    <>
                      <FolderGit2 className="h-3.5 w-3.5" />
                      <span>Select Local Git Folder &amp; Analyze</span>
                    </>
                  )}
                </button>
              </div>
              {!localPickerSupported && (
                <div className="text-xs text-amber-800">
                  Direct folder selection requires Chrome or Edge. Switch to{' '}
                  <strong>GitHub URL</strong> or <strong>PR Diff / Indexer</strong> on this browser.
                </div>
              )}
            </div>
          )}

          {/* Mode 2: GitHub URL */}
          {mode === 'github-url' && (
            <div className="rounded-lg bg-slate-50 p-4 space-y-3">
              <div className="text-xs font-semibold text-slate-900">
                Scan Public GitHub Repository by URL &amp; Branch
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <input
                  type="url"
                  value={repoUrl}
                  onChange={(e) => setRepoUrl(e.target.value)}
                  placeholder="https://github.com/organization/repository"
                  className="min-w-[260px] flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleFetchAndAnalyzeGitHub}
                  disabled={isScanning || !repoUrl.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {isScanning ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>{scanStatusText || 'Fetching & Analyzing...'}</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Fetch &amp; Analyze GitHub Repo</span>
                    </>
                  )}
                </button>
              </div>
              <p className="text-[11px] text-slate-500">
                Inspects up to 16 highest-signal route, form, validation, and API files on the target
                branch. For private repositories, use <strong>Local Git Folder</strong> or{' '}
                <strong>PR Diff / Indexer</strong>.
              </p>
            </div>
          )}

          {/* Mode 3: PR Git Diff & Local Indexer Script */}
          {mode === 'diff-or-index' && (
            <div className="grid gap-4 lg:grid-cols-12">
              <div className="rounded-lg bg-slate-50 p-4 space-y-3 lg:col-span-7">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900">
                    Paste <code className="font-mono">git diff</code> / Pull Request Changes
                  </span>
                  <input
                    type="text"
                    value={diffLabel}
                    onChange={(e) => setDiffLabel(e.target.value)}
                    placeholder="PR #42 · Registration Update"
                    className="w-52 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <textarea
                  value={diffText}
                  onChange={(e) => setDiffText(e.target.value)}
                  rows={6}
                  placeholder="Paste output of `git diff main...HEAD` to detect changed routes, updated locators, new validation rules, and regression focus areas..."
                  className="w-full rounded-md border border-slate-300 bg-white p-2.5 font-mono text-xs text-slate-800 focus:border-blue-600 focus:outline-none"
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleAnalyzeGitDiff}
                    disabled={isScanning || !diffText.trim()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    {isScanning ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Analyzing Diff Impact...</span>
                      </>
                    ) : (
                      <>
                        <FileDiff className="h-3.5 w-3.5" />
                        <span>Analyze Git Diff &amp; Regression Impact</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="rounded-lg bg-slate-50 p-4 space-y-3 lg:col-span-5">
                <div className="text-xs font-semibold text-slate-900">
                  Any Browser / Strict Firewall: CLI Repo Indexer
                </div>
                <p className="text-xs leading-relaxed text-slate-600">
                  Download the 1-file Node indexer, run it inside your local Git repository root to
                  produce a secret-redacted <span className="font-mono">qa-repo-index.json</span>,
                  then upload it here.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadIndexerScript}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download Indexer Script</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isScanning}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>Upload qa-repo-index.json</span>
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,application/json"
                    onChange={handleUploadRepoIndex}
                    className="hidden"
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* STAGE 2: CODEBASE ANALYSIS + PRODUCT-INTENT Q&A */}
      {stage === 'review-qa' && analysis && (
        <div className="space-y-5">
          {/* Summary & Metrics */}
          <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="max-w-3xl">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span className="font-semibold text-blue-700">Codebase Analyzed</span>
                  <span aria-hidden="true">·</span>
                  <span>{analysis.repoIntelligence.repoLabel}</span>
                  {analysis.repoIntelligence.branch && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{analysis.repoIntelligence.branch}</span>
                    </>
                  )}
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-700">
                  {analysis.repoIntelligence.summary}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStage('connect')}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                ← Change Source
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-slate-100 pt-3.5 text-xs tabular-nums">
              <div className="flex items-baseline gap-1.5">
                <span className="text-slate-500">Routes</span>
                <span className="font-mono font-semibold text-slate-900">
                  {analysis.pages.length}
                </span>
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="text-blue-700">Source Locators</span>
                <span className="font-mono font-semibold text-blue-700">
                  {analysis.pages.reduce((s, p) => s + p.locators.length, 0)}
                </span>
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="text-slate-500">User Flows</span>
                <span className="font-mono font-semibold text-slate-900">
                  {analysis.flows.length}
                </span>
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="text-slate-500">Validation Rules</span>
                <span className="font-mono font-semibold text-slate-900">
                  {analysis.repoIntelligence.validationRules.length}
                </span>
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="text-slate-500">API Endpoints</span>
                <span className="font-mono font-semibold text-slate-900">
                  {analysis.repoIntelligence.apiEndpoints.length}
                </span>
              </div>
            </div>

            {scannedFilesPreview.length > 0 && (
              <details className="border-t border-slate-100 pt-3">
                <summary className="cursor-pointer list-none text-xs font-medium text-slate-500 hover:text-slate-900">
                  <span className="inline-flex items-center gap-1.5">
                    <FileCode2 className="h-3.5 w-3.5" />
                    <span>Inspect {scannedFilesPreview.length} analyzed source files</span>
                  </span>
                </summary>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-slate-600">
                  {scannedFilesPreview.map((p) => (
                    <span key={p}>{p}</span>
                  ))}
                </div>
              </details>
            )}
          </div>

          {/* Regression Impact + Validation Rules & API Surface */}
          <div className="grid gap-5 lg:grid-cols-2">
            <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
              <h3 className="text-xs font-semibold text-slate-900">
                Extracted Validation Rules ({analysis.repoIntelligence.validationRules.length})
              </h3>
              {analysis.repoIntelligence.validationRules.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No explicit validation schemas detected in the scanned files.
                </p>
              ) : (
                <div className="max-h-60 divide-y divide-slate-100 overflow-y-auto border-t border-slate-100 pr-1">
                  {analysis.repoIntelligence.validationRules.map((v, i) => (
                    <div key={`${v.field}-${i}`} className="py-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-900">{v.field}</span>
                        <span className="font-mono text-[11px] text-slate-500">
                          {v.routeOrComponent}
                        </span>
                      </div>
                      <div className="mt-0.5 text-slate-600">{v.rule}</div>
                      {v.errorCopy && (
                        <div className="mt-0.5 font-mono text-[11px] text-amber-700">
                          Error: &ldquo;{v.errorCopy}&rdquo;
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
              <h3 className="text-xs font-semibold text-slate-900">
                API Contracts &amp; Regression Focus ({analysis.repoIntelligence.apiEndpoints.length}{' '}
                APIs)
              </h3>
              {analysis.repoIntelligence.impactSummary &&
                analysis.repoIntelligence.impactSummary.length > 0 && (
                  <ul className="space-y-1 border-b border-slate-100 pb-3 text-xs text-slate-700">
                    {analysis.repoIntelligence.impactSummary.map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span className="font-mono text-[11px] text-blue-700">
                          {String(idx + 1).padStart(2, '0')}.
                        </span>
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                )}
              <div className="max-h-48 divide-y divide-slate-100 overflow-y-auto pr-1">
                {analysis.repoIntelligence.apiEndpoints.map((api, i) => (
                  <div key={`${api.method}-${api.path}-${i}`} className="py-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[11px] font-semibold text-blue-700">
                        {api.method}
                      </span>
                      <span className="font-mono text-slate-900">{api.path}</span>
                      {api.authRequired && (
                        <span className="text-[11px] text-amber-700">· Auth</span>
                      )}
                    </div>
                    <div className="mt-0.5 text-slate-600">{api.purpose}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Product-Intent & Potential-Bug Questions */}
          <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-200">
            <div className="px-5 py-3.5">
              <h3 className="text-xs font-semibold text-slate-900">
                Product-Intent &amp; Potential-Gap Questions ({analysis.questions.length})
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Because the AI already read the code, it skipped obvious field questions and focused
                on ambiguous product rules and potential defects. Answer below to lock in accurate
                Requirements and Test Data.
              </p>
            </div>

            {analysis.questions.map((q, idx) => {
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
                    <span className="font-medium text-blue-700">{q.branchLabel}</span>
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
                    placeholder="Confirm expected behavior or flag as a defect to test..."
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
                    <span>Remember this product rule in Project Knowledge &amp; Test Data</span>
                  </label>
                </div>
              );
            })}

            <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 px-5 py-4">
              <button
                type="button"
                onClick={handleSaveCodebaseMapOnly}
                disabled={isSynthesizing}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
              >
                Save Codebase Map Only
              </button>
              <button
                type="button"
                onClick={handleSynthesizeCodebaseWithAnswers}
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

      {/* STAGE 3: COMPLETION */}
      {stage === 'complete' && completionSummary && (
        <div className="rounded-lg border border-emerald-200 bg-white p-6 space-y-5">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Git Codebase Intelligence Synced to {project.name}
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                {completionSummary.summary}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-y border-slate-100 py-3.5 text-xs tabular-nums">
            <div className="flex items-baseline gap-1.5">
              <span className="text-slate-500">Routes</span>
              <span className="font-mono font-semibold text-slate-900">
                +{completionSummary.routesCount}
              </span>
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-blue-700">Source Locators</span>
              <span className="font-mono font-semibold text-blue-700">
                +{completionSummary.locatorsCount}
              </span>
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-slate-500">Validation Rules</span>
              <span className="font-mono font-semibold text-slate-900">
                {completionSummary.validationCount}
              </span>
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-slate-500">API Endpoints</span>
              <span className="font-mono font-semibold text-slate-900">
                {completionSummary.apiCount}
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
              onClick={() => onSwitchTab('live')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap"
            >
              <Radio className="h-3.5 w-3.5" />
              <span>Verify Live in Guided Explore</span>
            </button>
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
              <span>Review Locators</span>
            </button>
            <button
              type="button"
              onClick={onJumpToRequirements}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <FileText className="h-3.5 w-3.5 text-slate-500" />
              <span>Requirements</span>
            </button>
            <button
              type="button"
              onClick={onJumpToTestData}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Database className="h-3.5 w-3.5 text-slate-500" />
              <span>Test Data</span>
            </button>
            <button
              type="button"
              onClick={onJumpToCases}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Layers className="h-3.5 w-3.5 text-slate-500" />
              <span>AI Test Cases</span>
            </button>
            {onOpenAutomationStudio && (
              <button
                type="button"
                onClick={onOpenAutomationStudio}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Code2 className="h-3.5 w-3.5 text-blue-700" />
                <span>Automation Studio</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setAnalysis(null);
                setStage('connect');
              }}
              className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap"
            >
              <FolderGit2 className="h-3.5 w-3.5" />
              <span>Scan Another Branch / Diff</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

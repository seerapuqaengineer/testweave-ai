import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Code2,
  Compass,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FolderSync,
  Globe,
  Loader2,
  Pencil,
  Play,
  PlayCircle,
  Plus,
  Radio,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wrench,
} from 'lucide-react';
import {
  executeLocalPlaywright,
  generateAutomationFramework,
  type ExecuteLocalPlaywrightResponse,
} from '../services/qaAgentApi';
import type {
  AutomationBrowser,
  AutomationFrameworkFile,
  AutomationFrameworkKind,
  AutomationRunRecord,
  FrameworkArchitecture,
  ProjectAutomationWorkspace,
  ProjectEnvironmentConfig,
  QAProject,
  RunEnvironment,
  SelfHealEvent,
  TestCase,
} from '../types/qa';
import { AUTOMATION_FRAMEWORK_META } from '../types/qa';
import {
  buildSafeVsCodeUri,
  createInitialAutomationWorkspace,
  generateNodeSyncScript,
  getProjectConfiguredEnvironments,
  mergeAutomationFiles,
  pickLocalDirectory,
  PRACTICE_SITE_PRESETS,
  pullFilesFromLocalDirectory,
  scaffoldVendorAgnosticPlaywrightFromDiscovery,
  supportsLocalFolderSync,
  writeFilesToLocalDirectory,
  type LocalDirectoryHandle,
  type PracticeSitePreset,
  type ScaffoldTargetMode,
} from '../utils/automationWorkspace';
import { triggerFileDownload } from '../utils/exportSuite';
import {
  compilePlaywrightProject,
  isPlaywrightCompilerTarget,
  reconcileRepoFilesWithProject,
} from '../utils/playwrightCompiler';
import { AutomationRunnerReportsPanel } from './AutomationRunnerReportsPanel';
import { AutomationTestRunsPanel } from './AutomationTestRunsPanel';
import { PlayRecordPanel } from './PlayRecordPanel';

export type AutomationSubTab =
  | 'framework'
  | 'runs'
  | 'environments'
  | 'recorder'
  | 'execute'
  | 'self-healing';

export const AUTOMATION_TAB_LABELS: Record<AutomationSubTab, string> = {
  framework: 'Framework & VS Code',
  runs: 'Automated Runs',
  environments: 'Environments',
  recorder: 'Play & Record',
  execute: 'Execute & Reports',
  'self-healing': 'Self-Healing',
};

interface AutomationStudioViewProps {
  project: QAProject;
  activeTab: AutomationSubTab;
  onChangeTab: (tab: AutomationSubTab) => void;
  onUpdateWorkspace: (
    updater: (ws: ProjectAutomationWorkspace) => ProjectAutomationWorkspace,
  ) => void;
  onUpdateManualTestCase: (suiteId: string, updated: TestCase) => void;
  onRecordAutomationActivity: (title: string, detail: string) => void;
  onSyncSelfHealToRegistry?: (event: SelfHealEvent) => {
    updatedLocators: number;
    updatedCases: number;
  };
  onOpenDiscoveryLocators?: () => void;
  onOpenExploration?: () => void;
}

const FRAMEWORKS: AutomationFrameworkKind[] = [
  'playwright-ts',
  'playwright-python',
  'playwright-java',
  'playwright-dotnet',
  'api-playwright',
  'cypress-ts',
  'selenium-java',
  'selenium-python',
  'webdriverio-ts',
];

const ARCHITECTURES: Array<{ value: FrameworkArchitecture; label: string }> = [
  { value: 'pom', label: 'Page Object Model (POM)' },
  { value: 'hybrid', label: 'Hybrid Data-Driven POM' },
  { value: 'screenplay', label: 'Screenplay Pattern' },
];

export function AutomationStudioView({
  project,
  activeTab,
  onChangeTab,
  onUpdateWorkspace,
  onUpdateManualTestCase,
  onRecordAutomationActivity,
  onSyncSelfHealToRegistry,
  onOpenDiscoveryLocators,
  onOpenExploration,
}: AutomationStudioViewProps) {
  const workspace = useMemo(
    () => project.automationWorkspace ?? createInitialAutomationWorkspace(project, false),
    [project],
  );

  // Zero-API-credit Vendor-Agnostic Playwright POM Scaffolder state
  const discoveryPages = project.appDiscovery?.pages ?? [];
  const totalDiscoveredLocators = discoveryPages.reduce((sum, p) => sum + p.locators.length, 0);
  const approvedDiscoveredLocators = discoveryPages.reduce(
    (sum, p) =>
      sum +
      p.locators.filter(
        (l) => l.verificationStatus === 'Verified' || l.verificationStatus === 'Locked',
      ).length,
    0,
  );
  const availableScaffoldModules = useMemo(() => {
    const names = new Set<string>();
    for (const p of discoveryPages) {
      if (p.moduleName?.trim()) names.add(p.moduleName.trim());
    }
    for (const s of project.suites) {
      if (s.moduleName?.trim()) names.add(s.moduleName.trim());
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [discoveryPages, project.suites]);

  const [scaffoldTargetMode, setScaffoldTargetMode] =
    useState<ScaffoldTargetMode>('single-module');
  const [scaffoldModule, setScaffoldModule] = useState<string>('all');
  const [approvedLocatorsOnly, setApprovedLocatorsOnly] = useState<boolean>(
    () => approvedDiscoveredLocators > 0,
  );
  const [includeHybridCases, setIncludeHybridCases] = useState<boolean>(true);

  const [selectedFilePath, setSelectedFilePath] = useState<string>(
    workspace.files[0]?.path ?? '',
  );
  const [isGenerating, setIsGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [frameworkSummary, setFrameworkSummary] = useState<string | null>(null);
  const [localRunTag, setLocalRunTag] = useState<string>('');
  const [isRunningLocal, setIsRunningLocal] = useState(false);
  const [localRunError, setLocalRunError] = useState<string | null>(null);
  const [localRunResult, setLocalRunResult] =
    useState<ExecuteLocalPlaywrightResponse | null>(null);
  const [copiedFile, setCopiedFile] = useState(false);

  // Add / Edit / Delete Framework File state
  const [showNewFileForm, setShowNewFileForm] = useState(false);
  const [newFileDraft, setNewFileDraft] = useState<{
    path: string;
    moduleName: string;
    kind: AutomationFrameworkFile['kind'];
    linkedTestCaseIds: string;
  }>({
    path: 'tests/new-feature.spec.ts',
    moduleName: 'Core',
    kind: 'spec',
    linkedTestCaseIds: '',
  });
  const [editingFileMetaPath, setEditingFileMetaPath] = useState<string | null>(null);
  const [fileMetaDraft, setFileMetaDraft] = useState<{
    path: string;
    moduleName: string;
    kind: AutomationFrameworkFile['kind'];
    linkedTestCaseIds: string;
  } | null>(null);
  const [confirmDeleteFilePath, setConfirmDeleteFilePath] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  // Local Folder / VS Code Live Sync state
  const localDirRef = useRef<LocalDirectoryHandle | null>(null);
  const [linkedFolderName, setLinkedFolderName] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  // Add & edit environment state
  const [newEnvName, setNewEnvName] = useState<string>('');
  const [newEnvBaseUrl, setNewEnvBaseUrl] = useState('');
  const [newEnvApiUrl, setNewEnvApiUrl] = useState('');
  const [newEnvBrowser, setNewEnvBrowser] = useState<AutomationBrowser>('Chromium');
  const [editingEnvId, setEditingEnvId] = useState<string | null>(null);
  const [envDraft, setEnvDraft] = useState<{
    name: ProjectEnvironmentConfig['name'];
    baseUrl: string;
    apiBaseUrl: string;
    browser: AutomationBrowser;
    viewport: string;
    headless: boolean;
    safeMode: boolean;
    notes: string;
  } | null>(null);
  const [envNotice, setEnvNotice] = useState<string | null>(null);

  const isSafeHttpUrl = (url: string) => /^https?:\/\//i.test(url.trim());

  // Single source of truth: strictly match project-configured environments
  const projectEnvironments = useMemo(
    () => getProjectConfiguredEnvironments(project),
    [project],
  );

  const activeEnv =
    projectEnvironments.find((e) => e.id === workspace.activeEnvironmentId) ??
    projectEnvironments[0];

  const selectedFile =
    workspace.files.find((f) => f.path === selectedFilePath) ?? workspace.files[0] ?? null;

  const groupedFiles = useMemo(() => {
    const groups = new Map<string, AutomationFrameworkFile[]>();
    for (const file of workspace.files) {
      const list = groups.get(file.moduleName) ?? [];
      list.push(file);
      groups.set(file.moduleName, list);
    }
    return Array.from(groups.entries());
  }, [workspace.files]);

  const vsCodeProjectUri = buildSafeVsCodeUri(workspace.localProjectPath);
  const vsCodeActiveFileUri = selectedFile
    ? buildSafeVsCodeUri(workspace.localProjectPath, selectedFile.path)
    : vsCodeProjectUri;

  const autoSyncFilesToLocalFolder = async (files: AutomationFrameworkFile[], label: string) => {
    if (!localDirRef.current) return;
    try {
      const count = await writeFilesToLocalDirectory(localDirRef.current, files);
      const now = new Date().toISOString();
      onUpdateWorkspace((ws) => ({
        ...ws,
        lastSyncedAt: now,
        syncMethod: 'local-folder',
      }));
      setSyncNotice(`Auto-synced ${count} file(s) to "${linkedFolderName}" (${label}) — reflected in VS Code.`);
      setSyncError(null);
    } catch (err) {
      setSyncError(
        err instanceof Error ? err.message : 'Unable to write to linked local folder.',
      );
    }
  };

  const handleLinkLocalFolder = async () => {
    setSyncError(null);
    try {
      const handle = await pickLocalDirectory();
      localDirRef.current = handle;
      setLinkedFolderName(handle.name);
      const count = await writeFilesToLocalDirectory(handle, workspace.files);
      const now = new Date().toISOString();
      onUpdateWorkspace((ws) => ({
        ...ws,
        lastSyncedAt: now,
        syncMethod: 'local-folder',
      }));
      setSyncNotice(
        `Linked local folder "${handle.name}" and synced ${count} framework files. Changes in Studio will write directly to VS Code.`,
      );
      onRecordAutomationActivity(
        `Linked local VS Code folder "${handle.name}"`,
        `Synced ${count} ${AUTOMATION_FRAMEWORK_META[workspace.framework].label} files for ${project.key}.`,
      );
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setSyncError(
        err instanceof Error
          ? err.message
          : 'Browser sandbox blocked direct folder picker. Use "Download Sync Script" to sync locally and open in VS Code.',
      );
    }
  };

  const handlePullFromVsCode = async () => {
    if (!localDirRef.current) return;
    setSyncError(null);
    try {
      const { updatedFiles, changedCount } = await pullFilesFromLocalDirectory(
        localDirRef.current,
        workspace.files,
      );
      const syncResult = reconcileRepoFilesWithProject(project, updatedFiles);
      for (const item of syncResult.updatedTestCases) {
        onUpdateManualTestCase(item.suiteId, item.testCase);
      }
      onUpdateWorkspace((ws) => ({
        ...ws,
        files: updatedFiles,
        syncConflicts: syncResult.conflicts,
        lastSyncedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }));
      const { stats } = syncResult;
      const details = [
        `${changedCount} modified file(s)`,
        stats.anchorsFound > 0 ? `${stats.anchorsFound} @tw-id anchors parsed` : null,
        stats.casesUpdated > 0 ? `${stats.casesUpdated} test cases updated` : null,
        stats.customBlocksFound > 0
          ? `${stats.customBlocksFound} @tw-custom blocks preserved`
          : null,
        stats.conflictsDetected > 0 ? `${stats.conflictsDetected} conflicts flagged` : null,
      ]
        .filter(Boolean)
        .join(' · ');
      setSyncNotice(
        changedCount > 0 || stats.casesUpdated > 0 || stats.conflictsDetected > 0
          ? `Pulled from "${linkedFolderName}" (VS Code -> Studio): ${details}.`
          : `Studio is already up to date with "${linkedFolderName}".`,
      );
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Unable to pull files from local folder.');
    }
  };

  const handleResolveSyncConflict = (
    testCaseId: string,
    resolution: 'keep-studio' | 'accept-repo',
  ) => {
    const conflict = (workspace.syncConflicts ?? []).find(
      (c) => c.testCaseId === testCaseId,
    );
    if (!conflict) return;

    const syncedResult = reconcileRepoFilesWithProject(
      {
        ...project,
        suites: project.suites.map((s) => ({
          ...s,
          testCases: s.testCases.map((tc) =>
            tc.id === testCaseId
              ? {
                  ...tc,
                  syncMeta: { ...tc.syncMeta, syncState: 'in-sync' as const },
                }
              : tc,
          ),
        })),
      },
      workspace.files,
    );

    if (resolution === 'accept-repo') {
      const target = syncedResult.updatedTestCases.find(
        (u) => u.testCase.id === testCaseId,
      );
      if (target) {
        onUpdateManualTestCase(target.suiteId, target.testCase);
      }
    } else {
      for (const s of project.suites) {
        const tc = s.testCases.find((item) => item.id === testCaseId);
        if (tc) {
          onUpdateManualTestCase(s.id, {
            ...tc,
            syncMeta: {
              ...tc.syncMeta,
              lastSyncedAt: new Date().toISOString(),
              syncState: 'studio-ahead',
            },
          });
          break;
        }
      }
    }

    onUpdateWorkspace((ws) => ({
      ...ws,
      syncConflicts: (ws.syncConflicts ?? []).filter(
        (c) => c.testCaseId !== testCaseId,
      ),
      updatedAt: new Date().toISOString(),
    }));
    setSyncNotice(
      resolution === 'accept-repo'
        ? `Accepted repository changes for ${testCaseId}.`
        : `Kept Studio metadata for ${testCaseId} (re-compile to push back to repo).`,
    );
  };

  const handleRunLocalPlaywright = async () => {
    if (!isPlaywrightCompilerTarget(workspace.framework)) {
      setLocalRunError('Select a Playwright target (TS, Python, Java, or .NET) to run locally.');
      return;
    }
    setIsRunningLocal(true);
    setLocalRunError(null);
    setLocalRunResult(null);
    try {
      const result = await executeLocalPlaywright({
        framework: workspace.framework,
        localProjectPath: workspace.localProjectPath,
        tagFilter: localRunTag.trim() || undefined,
      });
      setLocalRunResult(result);
      onRecordAutomationActivity(
        `Local Playwright run (${AUTOMATION_FRAMEWORK_META[workspace.framework].language})`,
        `${result.command} · exit=${result.exitCode} · ${result.passed} pass / ${result.failed} fail / ${result.skipped} skip (${Math.round(result.durationMs / 1000)}s).`,
      );
    } catch (err) {
      setLocalRunError(
        err instanceof Error ? err.message : 'Unable to execute local Playwright suite.',
      );
    } finally {
      setIsRunningLocal(false);
    }
  };

  const handleDownloadSyncScript = () => {
    const script = generateNodeSyncScript(project, workspace.files);
    triggerFileDownload(
      `${project.key.toLowerCase()}-sync-vscode.mjs`,
      script,
      'application/javascript;charset=utf-8',
    );
    const now = new Date().toISOString();
    onUpdateWorkspace((ws) => ({
      ...ws,
      lastSyncedAt: now,
      syncMethod: 'bundle-export',
    }));
    setSyncNotice(
      `Downloaded ${project.key.toLowerCase()}-sync-vscode.mjs — run "node ${project.key.toLowerCase()}-sync-vscode.mjs" to write all ${workspace.files.length} files to your VS Code folder.`,
    );
  };

  const handleGenerateFramework = async () => {
    if (project.suites.length === 0) {
      setGenerateError('Create at least one Feature Suite with manual test cases first.');
      return;
    }
    setIsGenerating(true);
    setGenerateError(null);
    try {
      const response = await generateAutomationFramework({
        projectKey: project.key,
        projectName: project.name,
        framework: workspace.framework,
        architecture: workspace.architecture,
        baseUrl: activeEnv?.baseUrl ?? 'https://staging.example.com',
        apiBaseUrl: activeEnv?.apiBaseUrl ?? 'https://api-staging.example.com',
        modules: project.suites.map((s) => ({
          suiteTitle: s.suiteTitle,
          testCases: s.testCases.map((tc) => ({
            id: tc.id,
            title: tc.title,
            category: tc.category,
            priority: tc.priority,
            steps: tc.steps,
            expectedResults: tc.expectedResults,
            testData: tc.testData,
          })),
        })),
      });

      const now = new Date().toISOString();
      const generatedFiles: AutomationFrameworkFile[] = response.files.map((f) => ({
        ...f,
        updatedAt: now,
      }));

      onUpdateWorkspace((ws) => ({
        ...ws,
        files: generatedFiles,
        updatedAt: now,
      }));
      if (generatedFiles[0]) {
        setSelectedFilePath(generatedFiles[0].path);
      }
      setFrameworkSummary(response.summary);
      onRecordAutomationActivity(
        `Generated ${AUTOMATION_FRAMEWORK_META[workspace.framework].label} framework`,
        `${generatedFiles.length} modular files covering ${project.suites.length} module(s).`,
      );
      await autoSyncFilesToLocalFolder(generatedFiles, 'AI framework generation');
    } catch (err) {
      setGenerateError(
        err instanceof Error ? err.message : 'Unable to generate automation framework.',
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const handleGenerateFrameworkFromRecordedFlows = async () => {
    if (workspace.recordedFlows.length === 0) return;
    setIsGenerating(true);
    setGenerateError(null);
    try {
      const flowModules = workspace.recordedFlows.map((flow, idx) => ({
        suiteTitle: flow.name,
        testCases: [
          {
            id: `FLOW-${String(idx + 1).padStart(3, '0')}`,
            title: flow.name,
            category: 'positive',
            priority: 'P1',
            steps: flow.steps.map(
              (s) =>
                `${s.action.toUpperCase()} ${s.targetLabel}${s.value ? ` ("${s.value}")` : ''} [selector: ${s.selector}]`,
            ),
            expectedResults: flow.steps.map((s) => s.expectedOutcome).filter(Boolean),
            testData: flow.steps
              .filter((s) => s.value)
              .map((s) => `${s.targetLabel}: ${s.value}`)
              .join('; '),
          },
        ],
      }));

      const suiteModules = project.suites.map((s) => ({
        suiteTitle: s.suiteTitle,
        testCases: s.testCases.map((tc) => ({
          id: tc.id,
          title: tc.title,
          category: tc.category,
          priority: tc.priority,
          steps: tc.steps,
          expectedResults: tc.expectedResults,
          testData: tc.testData,
        })),
      }));

      const response = await generateAutomationFramework({
        projectKey: project.key,
        projectName: project.name,
        framework: workspace.framework,
        architecture: workspace.architecture,
        baseUrl: activeEnv?.baseUrl ?? 'https://staging.example.com',
        apiBaseUrl: activeEnv?.apiBaseUrl ?? 'https://api-staging.example.com',
        modules: [...flowModules, ...suiteModules].slice(0, 6),
      });

      const now = new Date().toISOString();
      const generatedFiles: AutomationFrameworkFile[] = response.files.map((f) => ({
        ...f,
        updatedAt: now,
      }));

      onUpdateWorkspace((ws) => ({
        ...ws,
        files: generatedFiles,
        updatedAt: now,
      }));
      if (generatedFiles[0]) {
        setSelectedFilePath(generatedFiles[0].path);
      }
      setFrameworkSummary(response.summary);
      onRecordAutomationActivity(
        `Built ${AUTOMATION_FRAMEWORK_META[workspace.framework].label} framework from recorded flows`,
        `${generatedFiles.length} modular files generated from ${workspace.recordedFlows.length} recorded flow(s).`,
      );
      await autoSyncFilesToLocalFolder(generatedFiles, 'no-code recorded flows');
      onChangeTab('framework');
    } catch (err) {
      setGenerateError(
        err instanceof Error
          ? err.message
          : 'Unable to build framework from recorded flows.',
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const handleFileContentChange = (filePath: string, newContent: string) => {
    const now = new Date().toISOString();
    let updatedFile: AutomationFrameworkFile | null = null;
    onUpdateWorkspace((ws) => ({
      ...ws,
      updatedAt: now,
      files: ws.files.map((f) => {
        if (f.path !== filePath) return f;
        updatedFile = { ...f, content: newContent, updatedAt: now };
        return updatedFile;
      }),
    }));
    if (updatedFile && localDirRef.current) {
      void autoSyncFilesToLocalFolder([updatedFile], `edited ${filePath}`);
    }
  };

  const inferLanguageFromPath = (filePath: string): AutomationFrameworkFile['language'] => {
    const lower = filePath.toLowerCase();
    if (lower.endsWith('.json')) return 'json';
    if (lower.endsWith('.md')) return 'markdown';
    if (lower.endsWith('.py')) return 'python';
    if (lower.endsWith('.java')) return 'java';
    if (lower.endsWith('.js') || lower.endsWith('.mjs')) return 'javascript';
    return 'typescript';
  };

  const buildStarterFileContent = (
    filePath: string,
    moduleName: string,
    kind: AutomationFrameworkFile['kind'],
  ): string => {
    const baseName = filePath.split('/').pop()?.replace(/\.[^.]+$/, '') ?? 'feature';
    const className =
      baseName
        .split(/[^a-zA-Z0-9]+/)
        .filter(Boolean)
        .map((w) => w[0].toUpperCase() + w.slice(1))
        .join('') || 'Feature';

    if (kind === 'page-object') {
      return `import type { Locator, Page } from '@playwright/test';\n\nexport class ${className} {\n  readonly page: Page;\n  readonly primaryHeading: Locator;\n\n  constructor(page: Page) {\n    this.page = page;\n    this.primaryHeading = page.getByRole('heading').first();\n  }\n\n  async goto(path = '/') {\n    await this.page.goto(path);\n  }\n}\n`;
    }
    if (kind === 'spec') {
      return `import { test, expect } from '@playwright/test';\n\ntest.describe('${moduleName} — ${baseName}', () => {\n  test('verifies core ${moduleName.toLowerCase()} workflow', async ({ page }) => {\n    await page.goto('/');\n    await expect(page).toHaveURL(/.*/);\n  });\n});\n`;
    }
    if (kind === 'fixture') {
      return `import { test as base } from '@playwright/test';\n\nexport const test = base.extend({\n  // Register reusable ${moduleName} Page Objects or auth fixtures here\n});\n\nexport { expect } from '@playwright/test';\n`;
    }
    if (kind === 'helper') {
      return `// Data factory / helper utilities for ${moduleName}\nexport function create${className}Data() {\n  return {\n    timestamp: Date.now(),\n  };\n}\n`;
    }
    if (kind === 'readme') {
      return `# ${project.name} — ${moduleName}\n\nAdd setup notes and run commands for this module.\n`;
    }
    return `// Configuration file: ${filePath}\nexport default {};\n`;
  };

  const handleCreateFrameworkFile = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedPath = newFileDraft.path.trim().replace(/^\/+/, '');
    if (!cleanedPath) {
      setFileError('Enter a file path (e.g. pages/checkout.page.ts or tests/checkout.spec.ts).');
      return;
    }
    if (workspace.files.some((f) => f.path.toLowerCase() === cleanedPath.toLowerCase())) {
      setFileError(`A file named "${cleanedPath}" already exists in this framework.`);
      return;
    }
    const now = new Date().toISOString();
    const moduleName = newFileDraft.moduleName.trim() || 'Core';
    const linkedIds = newFileDraft.linkedTestCaseIds
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const created: AutomationFrameworkFile = {
      path: cleanedPath,
      moduleName,
      kind: newFileDraft.kind,
      language: inferLanguageFromPath(cleanedPath),
      content: buildStarterFileContent(cleanedPath, moduleName, newFileDraft.kind),
      linkedTestCaseIds: linkedIds,
      updatedAt: now,
    };

    onUpdateWorkspace((ws) => ({
      ...ws,
      updatedAt: now,
      files: [...ws.files, created],
    }));
    setSelectedFilePath(created.path);
    setShowNewFileForm(false);
    setFileError(null);
    setNewFileDraft({
      path: 'tests/new-feature.spec.ts',
      moduleName: availableScaffoldModules[0] ?? 'Core',
      kind: 'spec',
      linkedTestCaseIds: '',
    });
    onRecordAutomationActivity(
      `Added framework file ${created.path}`,
      `Created ${created.kind} in ${created.moduleName} module.`,
    );
    void autoSyncFilesToLocalFolder([created], `created ${created.path}`);
  };

  const handleStartEditFileMeta = (file: AutomationFrameworkFile) => {
    setEditingFileMetaPath(file.path);
    setFileMetaDraft({
      path: file.path,
      moduleName: file.moduleName,
      kind: file.kind,
      linkedTestCaseIds: file.linkedTestCaseIds.join(', '),
    });
    setConfirmDeleteFilePath(null);
    setFileError(null);
  };

  const handleSaveFileMeta = (originalPath: string) => {
    if (!fileMetaDraft) return;
    const nextPath = fileMetaDraft.path.trim().replace(/^\/+/, '');
    if (!nextPath) {
      setFileError('File path cannot be empty.');
      return;
    }
    const isConflict = workspace.files.some(
      (f) => f.path !== originalPath && f.path.toLowerCase() === nextPath.toLowerCase(),
    );
    if (isConflict) {
      setFileError(`Another file already uses "${nextPath}".`);
      return;
    }
    const now = new Date().toISOString();
    const nextLinked = fileMetaDraft.linkedTestCaseIds
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    let updatedFile: AutomationFrameworkFile | null = null;
    onUpdateWorkspace((ws) => ({
      ...ws,
      updatedAt: now,
      files: ws.files.map((f) => {
        if (f.path !== originalPath) return f;
        updatedFile = {
          ...f,
          path: nextPath,
          moduleName: fileMetaDraft.moduleName.trim() || 'Core',
          kind: fileMetaDraft.kind,
          language: inferLanguageFromPath(nextPath),
          linkedTestCaseIds: nextLinked,
          updatedAt: now,
        };
        return updatedFile;
      }),
    }));
    if (selectedFilePath === originalPath) {
      setSelectedFilePath(nextPath);
    }
    setEditingFileMetaPath(null);
    setFileMetaDraft(null);
    setFileError(null);
    onRecordAutomationActivity(
      `Updated framework file ${nextPath}`,
      originalPath !== nextPath
        ? `Renamed ${originalPath} → ${nextPath}.`
        : `Updated module/metadata for ${nextPath}.`,
    );
    if (updatedFile && localDirRef.current) {
      void autoSyncFilesToLocalFolder([updatedFile], `updated ${nextPath}`);
    }
  };

  const handleDeleteFrameworkFile = (targetPath: string) => {
    const now = new Date().toISOString();
    const remaining = workspace.files.filter((f) => f.path !== targetPath);
    onUpdateWorkspace((ws) => ({
      ...ws,
      updatedAt: now,
      files: ws.files.filter((f) => f.path !== targetPath),
    }));
    if (selectedFilePath === targetPath) {
      setSelectedFilePath(remaining[0]?.path ?? '');
    }
    setConfirmDeleteFilePath(null);
    if (editingFileMetaPath === targetPath) {
      setEditingFileMetaPath(null);
      setFileMetaDraft(null);
    }
    onRecordAutomationActivity(
      `Deleted framework file ${targetPath}`,
      `Removed ${targetPath} from ${project.key} Automation Studio.`,
    );
  };

  const handleSyncSingleFrameworkFile = (file: AutomationFrameworkFile) => {
    const now = new Date().toISOString();
    onUpdateWorkspace((ws) => {
      const exists = ws.files.some((f) => f.path === file.path);
      return {
        ...ws,
        updatedAt: now,
        files: exists
          ? ws.files.map((f) => (f.path === file.path ? file : f))
          : [...ws.files, file],
      };
    });
    setSelectedFilePath(file.path);
    onRecordAutomationActivity(
      `Synced recorded spec ${file.path}`,
      `Added/updated automation spec in ${project.key} framework.`,
    );
    void autoSyncFilesToLocalFolder([file], `recorded spec ${file.path}`);
  };

  const handleScaffoldFromDiscovery = () => {
    const result = scaffoldVendorAgnosticPlaywrightFromDiscovery(project, {
      targetMode: scaffoldTargetMode,
      moduleName: scaffoldTargetMode === 'single-module' ? scaffoldModule : undefined,
      approvedLocatorsOnly,
      includeHybridCases,
    });
    const now = new Date().toISOString();
    onUpdateWorkspace((ws) => ({
      ...ws,
      framework: 'playwright-ts',
      architecture: 'pom',
      files: mergeAutomationFiles(ws.files, result.files),
      updatedAt: now,
    }));
    const firstPom =
      result.files.find((f) => f.kind === 'page-object') ?? result.files[0];
    if (firstPom) {
      setSelectedFilePath(firstPom.path);
    }
    const { stats } = result;
    const modeLabel =
      scaffoldTargetMode === 'standalone-project'
        ? 'Standalone Playwright Project'
        : 'Single-Module Drop-In';
    setFrameworkSummary(
      `Scaffolded ${result.files.length} vendor-agnostic Playwright files (${modeLabel}): ${stats.pageObjectCount} Page Objects, ${stats.fixtureCount} fixtures, ${stats.factoryCount} data factories, ${stats.specCount} specs · ${stats.includedLocators} locators included${stats.skippedUnverifiedLocators > 0 ? ` (${stats.skippedUnverifiedLocators} unverified gated out)` : ''} · ${stats.includedCases} automated cases${stats.skippedManualOnlyCases > 0 ? ` (${stats.skippedManualOnlyCases} Manual Only kept in Test Runs)` : ''}.`,
    );
    setGenerateError(null);
    onRecordAutomationActivity(
      `Scaffolded Playwright POM (${modeLabel})`,
      `${result.files.length} vendor-agnostic files · ${stats.includedLocators} locators · ${stats.includedCases} automated cases (0 API credits).`,
    );
    void autoSyncFilesToLocalFolder(result.files, `${modeLabel} Playwright scaffold`);
  };

  const handleCompileMultiLanguagePlaywright = () => {
    const target = isPlaywrightCompilerTarget(workspace.framework)
      ? workspace.framework
      : 'playwright-ts';
    const result = compilePlaywrightProject(project, {
      target,
      approvedLocatorsOnly,
      includeHybridCases,
      existingFiles: workspace.files,
    });
    const now = new Date().toISOString();
    onUpdateWorkspace((ws) => ({
      ...ws,
      framework: target,
      files: mergeAutomationFiles(ws.files, result.files),
      updatedAt: now,
    }));
    const firstSpec =
      result.files.find((f) => f.kind === 'spec') ??
      result.files.find((f) => f.kind === 'page-object') ??
      result.files[0];
    if (firstSpec) setSelectedFilePath(firstSpec.path);
    const { stats } = result;
    const typeSummary = Object.entries(stats.byTestType)
      .map(([t, n]) => `${t}: ${n}`)
      .join(', ');
    setFrameworkSummary(
      `Compiled ${AUTOMATION_FRAMEWORK_META[target].label} (${result.files.length} files, 0 API credits): ${stats.moduleCount} modules · ${stats.includedCases} automated cases${typeSummary ? ` (${typeSummary})` : ''} · ${stats.includedLocators} locators${stats.preservedCustomBlocks > 0 ? ` · ${stats.preservedCustomBlocks} @tw-custom blocks preserved` : ''}.`,
    );
    setGenerateError(null);
    onRecordAutomationActivity(
      `Compiled ${AUTOMATION_FRAMEWORK_META[target].label}`,
      `${result.files.length} files · ${stats.includedCases} cases · ${stats.preservedCustomBlocks} custom blocks preserved.`,
    );
    void autoSyncFilesToLocalFolder(result.files, `${AUTOMATION_FRAMEWORK_META[target].label} compile`);
  };

  const handleApplyHealPatchToFile = (event: SelfHealEvent) => {
    const now = new Date().toISOString();
    const patchedFiles: AutomationFrameworkFile[] = [];

    onUpdateWorkspace((ws) => {
      const nextFiles = ws.files.map((f) => {
        const isPrimaryTarget = f.path === event.filePath;
        const containsBroken =
          Boolean(event.brokenSelector) && f.content.includes(event.brokenSelector);
        if (!isPrimaryTarget && !containsBroken) return f;
        const nextContent = containsBroken
          ? f.content.split(event.brokenSelector).join(event.healedSelector)
          : `${f.content}\n// [Self-Healed ${event.testCaseId}] ${event.brokenSelector} -> ${event.healedSelector}\n`;
        const updatedFile: AutomationFrameworkFile = {
          ...f,
          content: nextContent,
          updatedAt: now,
        };
        patchedFiles.push(updatedFile);
        return updatedFile;
      });
      return {
        ...ws,
        updatedAt: now,
        files: nextFiles,
        healEvents: ws.healEvents.map((h) =>
          h.id === event.id ? { ...h, status: 'Applied' } : h,
        ),
      };
    });

    const registrySync = onSyncSelfHealToRegistry?.(event) ?? {
      updatedLocators: 0,
      updatedCases: 0,
    };

    const syncParts = [
      `${patchedFiles.length || 1} automation file${patchedFiles.length === 1 ? '' : 's'}`,
      registrySync.updatedLocators > 0
        ? `${registrySync.updatedLocators} Explore System Locator Registry entry`
        : 'Explore System Locator Registry updated',
      registrySync.updatedCases > 0
        ? `${registrySync.updatedCases} linked AI Test Case${registrySync.updatedCases === 1 ? '' : 's'}`
        : null,
    ].filter(Boolean);

    setSyncNotice(
      `Self-healed ${event.brokenSelector} → ${event.healedSelector} across ${syncParts.join(', ')}.`,
    );

    onRecordAutomationActivity(
      `Closed-loop self-heal applied (${event.testCaseId})`,
      `${event.brokenSelector} -> ${event.healedSelector} (${event.confidence}% match) · synced ${syncParts.join(' + ')}.`,
    );
    if (patchedFiles.length > 0) {
      void autoSyncFilesToLocalFolder(patchedFiles, `self-heal patch ${event.filePath}`);
    }
  };

  const handleAddEnvironment = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newEnvName.trim();
    if (!cleanName || !newEnvBaseUrl.trim() || !isSafeHttpUrl(newEnvBaseUrl)) return;
    const isDuplicate = projectEnvironments.some(
      (env) => env.name.trim().toLowerCase() === cleanName.toLowerCase(),
    );
    if (isDuplicate) {
      setEnvNotice(`Environment "${cleanName}" already exists in ${project.key}.`);
      return;
    }
    const created: ProjectEnvironmentConfig = {
      id:
        cleanName.toLowerCase() === 'dev'
          ? 'env-dev'
          : cleanName.toLowerCase() === 'live'
            ? 'env-live'
            : cleanName.toLowerCase() === 'qa'
              ? 'env-qa'
              : `env-custom-${Date.now()}`,
      name: cleanName,
      baseUrl: newEnvBaseUrl.trim().replace(/\/$/, ''),
      apiBaseUrl:
        newEnvApiUrl.trim() || `${newEnvBaseUrl.trim().replace(/\/$/, '')}/api`,
      browser: newEnvBrowser,
      viewport: '1440x900',
      headless:
        cleanName.toLowerCase() !== 'demo' &&
        cleanName.toLowerCase() !== 'local' &&
        cleanName.toLowerCase() !== 'dev',
      safeMode:
        cleanName.toLowerCase() === 'live' || cleanName.toLowerCase() === 'production',
      configuredAtProjectLevel: true,
    };
    onUpdateWorkspace((ws) => {
      const baseList = getProjectConfiguredEnvironments(project);
      return {
        ...ws,
        activeEnvironmentId: created.id,
        environments: [...baseList, created],
        updatedAt: new Date().toISOString(),
      };
    });
    setNewEnvName('');
    setNewEnvBaseUrl('');
    setNewEnvApiUrl('');
    setEnvNotice(
      `Added "${created.name}" (${created.baseUrl}) and synced across Project Environments & all modules.`,
    );
  };

  const handleSaveEditedEnvironment = (envId: string) => {
    if (!envDraft || !envDraft.name.trim() || !isSafeHttpUrl(envDraft.baseUrl)) return;
    const now = new Date().toISOString();
    onUpdateWorkspace((ws) => {
      const syncedBase = getProjectConfiguredEnvironments(project);
      return {
        ...ws,
        updatedAt: now,
        environments: syncedBase.map((env) =>
          env.id === envId
            ? {
                ...env,
                name: envDraft.name.trim(),
                baseUrl: envDraft.baseUrl.trim().replace(/\/$/, ''),
                apiBaseUrl:
                  envDraft.apiBaseUrl.trim() ||
                  `${envDraft.baseUrl.trim().replace(/\/$/, '')}/api`,
                browser: envDraft.browser,
                viewport: envDraft.viewport.trim() || '1440x900',
                headless: envDraft.headless,
                safeMode: envDraft.safeMode,
                configuredAtProjectLevel: true,
                notes: envDraft.notes.trim(),
              }
            : env,
        ),
      };
    });
    setEditingEnvId(null);
    setEnvDraft(null);
    setEnvNotice(`Updated ${envDraft.name} and synced across ${project.key}.`);
  };

  const handleApplyPracticePresetToDemo = (preset: PracticeSitePreset) => {
    const now = new Date().toISOString();
    onUpdateWorkspace((ws) => {
      const existingDemo = ws.environments.find(
        (e) => e.id === 'env-demo' || e.name === 'Demo',
      );
      if (existingDemo) {
        return {
          ...ws,
          activeEnvironmentId: existingDemo.id,
          updatedAt: now,
          environments: ws.environments.map((e) =>
            e.id === existingDemo.id
              ? {
                  ...e,
                  baseUrl: preset.baseUrl,
                  apiBaseUrl: preset.apiBaseUrl,
                  notes: `${preset.label} — ${preset.notes}`,
                }
              : e,
          ),
        };
      }
      const created: ProjectEnvironmentConfig = {
        id: 'env-demo',
        name: 'Demo',
        baseUrl: preset.baseUrl,
        apiBaseUrl: preset.apiBaseUrl,
        browser: 'Chromium',
        viewport: '1440x900',
        headless: false,
        notes: `${preset.label} — ${preset.notes}`,
      };
      return {
        ...ws,
        activeEnvironmentId: created.id,
        updatedAt: now,
        environments: [created, ...ws.environments],
      };
    });
    setEditingEnvId(null);
    setEnvDraft(null);
    setEnvNotice(
      `Configured ${project.key}'s default Demo environment to ${preset.label} (${preset.baseUrl}).`,
    );
  };

  const handleDeleteEnvironment = (envId: string) => {
    onUpdateWorkspace((ws) => {
      const syncedBase = getProjectConfiguredEnvironments(project);
      const remaining = syncedBase.filter((e) => e.id !== envId);
      const nextActive =
        ws.activeEnvironmentId === envId ? (remaining[0]?.id ?? '') : ws.activeEnvironmentId;
      return {
        ...ws,
        activeEnvironmentId: nextActive,
        environments: remaining,
        updatedAt: new Date().toISOString(),
      };
    });
  };

  const handleRecordRunActivity = (run: AutomationRunRecord) => {
    onRecordAutomationActivity(
      `Executed automation run ${run.id} (${run.environmentName})`,
      `${run.passed} Pass · ${run.healed} Healed · ${run.failed} Fail on ${run.browser} (${run.baseUrl}).`,
    );
  };

  const pendingHeals = workspace.healEvents.filter((h) => h.status === 'Pending').length;

  const tabs: Array<{ id: AutomationSubTab; label: string; count?: number; icon: typeof Code2 }> = [
    { id: 'framework', label: 'Framework & VS Code', count: workspace.files.length, icon: Code2 },
    { id: 'runs', label: 'Automated Runs', count: workspace.runs.length, icon: PlayCircle },
    { id: 'environments', label: 'Environments', count: projectEnvironments.length, icon: Globe },
    {
      id: 'recorder',
      label: 'Play & Record',
      count: workspace.recordedFlows.length,
      icon: Radio,
    },
    { id: 'execute', label: 'Execute & Reports', count: workspace.runs.length, icon: Play },
    { id: 'self-healing', label: 'Self-Healing', count: pendingHeals, icon: Wrench },
  ];

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 space-y-5">
        {/* Header + Active Environment Readout */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="font-mono text-xs text-slate-500">
              {project.key} · {project.name} · {AUTOMATION_FRAMEWORK_META[workspace.framework].label}
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
              Automation Studio
            </h1>
            <p className="mt-0.5 text-sm text-slate-600">
              Vendor-agnostic Playwright POM scaffolding from verified Explore System locators, VS Code live sync, and closed-loop Self-Healing.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <span className="font-mono text-xs text-slate-600">
              Env: <strong className="text-slate-900">{activeEnv?.name}</strong> ·{' '}
              {activeEnv?.browser}
            </span>
            {onOpenExploration && (
              <button
                type="button"
                onClick={onOpenExploration}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
              >
                <Compass className="h-3.5 w-3.5" />
                <span>Run &amp; Generate Test Cases</span>
              </button>
            )}
          </div>
        </div>

        {/* VS Code Local Link & Live Sync Bar */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
              <span className="text-xs font-semibold text-slate-900 whitespace-nowrap">
                VS Code Workspace Path
              </span>
              <input
                type="text"
                value={workspace.localProjectPath}
                onChange={(e) =>
                  onUpdateWorkspace((ws) => ({
                    ...ws,
                    localProjectPath: e.target.value,
                  }))
                }
                placeholder="/Users/you/projects/qa-automation"
                className="flex-1 min-w-[220px] rounded-lg border border-slate-300 bg-slate-50/70 px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {supportsLocalFolderSync() && (
                <button
                  type="button"
                  onClick={handleLinkLocalFolder}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <FolderSync className="h-3.5 w-3.5 text-blue-700" />
                  <span>
                    {linkedFolderName ? `Synced: ${linkedFolderName}` : 'Link Local Folder'}
                  </span>
                </button>
              )}

              {linkedFolderName && (
                <button
                  type="button"
                  onClick={handlePullFromVsCode}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Pull from VS Code</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleDownloadSyncScript}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Sync Script</span>
              </button>

              {vsCodeActiveFileUri && (
                <a
                  href={vsCodeActiveFileUri}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Open in VS Code</span>
                </a>
              )}
            </div>
          </div>

          {syncNotice && (
            <div className="flex items-center gap-2 text-xs text-emerald-700">
              <Check className="h-3.5 w-3.5 shrink-0" />
              <span>{syncNotice}</span>
            </div>
          )}
          {syncError && (
            <div className="flex items-center gap-2 text-xs text-amber-800">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>{syncError}</span>
            </div>
          )}
        </div>

        {/* Sub-Navigation Tabs */}
        <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 pb-2">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onChangeTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
                {typeof tab.count === 'number' && (
                  <span
                    className={`font-mono text-[11px] tabular-nums ${
                      active ? 'text-slate-300' : 'text-slate-400'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Tab 1: Framework & VS Code Explorer */}
        {activeTab === 'framework' && (
          <div className="space-y-4">
            {/* Framework & Architecture Selector */}
            <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 lg:flex-row lg:items-end lg:justify-between">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 flex-1">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600">
                    Project Testing Framework
                  </label>
                  <select
                    value={workspace.framework}
                    onChange={(e) =>
                      onUpdateWorkspace((ws) => ({
                        ...ws,
                        framework: e.target.value as AutomationFrameworkKind,
                        updatedAt: new Date().toISOString(),
                      }))
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-900"
                  >
                    {FRAMEWORKS.map((fw) => (
                      <option key={fw} value={fw}>
                        {AUTOMATION_FRAMEWORK_META[fw].label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-600">
                    Module Architecture
                  </label>
                  <select
                    value={workspace.architecture}
                    onChange={(e) =>
                      onUpdateWorkspace((ws) => ({
                        ...ws,
                        architecture: e.target.value as FrameworkArchitecture,
                        updatedAt: new Date().toISOString(),
                      }))
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-900"
                  >
                    {ARCHITECTURES.map((a) => (
                      <option key={a.value} value={a.value}>
                        {a.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {isPlaywrightCompilerTarget(workspace.framework) && (
                  <button
                    type="button"
                    onClick={handleCompileMultiLanguagePlaywright}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-800 whitespace-nowrap shrink-0"
                  >
                    <Code2 className="h-3.5 w-3.5" />
                    <span>
                      Compile {AUTOMATION_FRAMEWORK_META[workspace.framework].language} (0 Credits)
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={handleGenerateFramework}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {isGenerating ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Generating Framework...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5 text-blue-700" />
                      <span>AI Generate ({project.suites.length} Modules)</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* VS Code / Git Sync Conflict Resolution Panel */}
            {(workspace.syncConflicts?.length ?? 0) > 0 && (
              <div className="rounded-xl border border-amber-300 bg-amber-50/70 p-4 space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
                  <AlertCircle className="h-4 w-4 shrink-0 text-amber-700" />
                  <span>
                    {workspace.syncConflicts!.length} bidirectional sync conflict
                    {workspace.syncConflicts!.length === 1 ? '' : 's'} detected
                  </span>
                </div>
                <div className="divide-y divide-amber-200/80 rounded-lg border border-amber-200 bg-white">
                  {workspace.syncConflicts!.map((conflict) => (
                    <div
                      key={conflict.testCaseId}
                      className="flex flex-col gap-2 px-3.5 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-mono font-semibold text-slate-900">
                          {conflict.testCaseId}{' '}
                          <span className="font-sans font-normal text-slate-500">
                            in {conflict.filePath}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-600">
                          <span className="font-medium text-blue-700">Studio:</span>{' '}
                          {conflict.studioSummary}
                          <span className="mx-1.5 text-slate-300">|</span>
                          <span className="font-medium text-emerald-700">Repo:</span>{' '}
                          {conflict.repoSummary}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            handleResolveSyncConflict(conflict.testCaseId, 'keep-studio')
                          }
                          className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Keep Studio
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleResolveSyncConflict(conflict.testCaseId, 'accept-repo')
                          }
                          className="rounded-md bg-emerald-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-800"
                        >
                          Accept Repo
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Local Playwright Runner (Executes real compiled suite on disk) */}
            {isPlaywrightCompilerTarget(workspace.framework) && (
              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Play className="h-4 w-4 text-blue-700 shrink-0" />
                      <h2 className="text-sm font-semibold text-slate-900">
                        Run Real Local Playwright Suite
                      </h2>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Executes <code className="font-mono">{AUTOMATION_FRAMEWORK_META[workspace.framework].runnerCmd}</code>{' '}
                      against <code className="font-mono">{workspace.localProjectPath || '(set local path)'}</code>{' '}
                      via the local server bridge.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Filter local Playwright run by suite tag"
                      value={localRunTag}
                      onChange={(e) => setLocalRunTag(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
                    >
                      <option value="">All Tests</option>
                      <option value="smoke">Smoke (@smoke)</option>
                      <option value="sanity">Sanity (@sanity)</option>
                      <option value="regression">Regression (@regression)</option>
                      <option value="type-api">API Tests</option>
                      <option value="type-accessibility">Accessibility (a11y)</option>
                      <option value="type-visual">Visual Regression</option>
                    </select>
                    <button
                      type="button"
                      disabled={isRunningLocal}
                      onClick={() => void handleRunLocalPlaywright()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
                    >
                      {isRunningLocal ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          <span>Running...</span>
                        </>
                      ) : (
                        <>
                          <Play className="h-3.5 w-3.5" />
                          <span>Run Locally</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {localRunError && (
                  <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{localRunError}</span>
                  </div>
                )}

                {localRunResult && (
                  <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-medium text-slate-800">
                        $ {localRunResult.command}
                      </span>
                      <div className="flex items-center gap-3 font-mono tabular-nums">
                        <span className={localRunResult.exitCode === 0 ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'}>
                          exit {localRunResult.exitCode}{localRunResult.timedOut ? ' (timeout)' : ''}
                        </span>
                        <span className="text-emerald-700">{localRunResult.passed} pass</span>
                        <span className="text-red-700">{localRunResult.failed} fail</span>
                        <span className="text-slate-500">{localRunResult.skipped} skip</span>
                        <span className="text-slate-500">{Math.round(localRunResult.durationMs / 1000)}s</span>
                      </div>
                    </div>
                    {(localRunResult.stdout || localRunResult.stderr) && (
                      <pre className="max-h-48 overflow-auto rounded border border-slate-200 bg-slate-900 p-2.5 font-mono text-[11px] leading-relaxed text-slate-100 whitespace-pre-wrap">
                        {[localRunResult.stdout, localRunResult.stderr].filter(Boolean).join('\n')}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Deterministic Zero-Credit Playwright POM Scaffolder from AI App Discovery */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-emerald-700 shrink-0" />
                    <h2 className="text-sm font-semibold text-slate-900">
                      Scaffold Vendor-Agnostic Playwright POM from Explore System
                    </h2>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Generates standard <code className="font-mono">@playwright/test</code> Page
                    Objects, fixtures, data factories, and specs locally with zero external runtime
                    dependency and zero API credits.
                  </p>
                </div>

                <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs shrink-0">
                  <button
                    type="button"
                    onClick={() => setScaffoldTargetMode('single-module')}
                    className={`rounded-md px-2.5 py-1.5 font-medium transition-colors whitespace-nowrap ${
                      scaffoldTargetMode === 'single-module'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Single-Module Drop-In
                  </button>
                  <button
                    type="button"
                    onClick={() => setScaffoldTargetMode('standalone-project')}
                    className={`rounded-md px-2.5 py-1.5 font-medium transition-colors whitespace-nowrap ${
                      scaffoldTargetMode === 'standalone-project'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Standalone Project
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
                <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
                  {scaffoldTargetMode === 'single-module' && (
                    <label className="inline-flex items-center gap-2">
                      <span className="font-medium text-slate-600">Module:</span>
                      <select
                        value={scaffoldModule}
                        onChange={(e) => setScaffoldModule(e.target.value)}
                        className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900"
                      >
                        <option value="all">
                          All Modules ({availableScaffoldModules.length || 1})
                        </option>
                        {availableScaffoldModules.map((mod) => (
                          <option key={mod} value={mod}>
                            {mod}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  <label className="inline-flex items-center gap-1.5 cursor-pointer tabular-nums">
                    <input
                      type="checkbox"
                      checked={approvedLocatorsOnly}
                      onChange={(e) => setApprovedLocatorsOnly(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                    />
                    <span>
                      Verified &amp; Locked locators only ({approvedDiscoveredLocators}/
                      {totalDiscoveredLocators})
                    </span>
                  </label>

                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeHybridCases}
                      onChange={(e) => setIncludeHybridCases(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                    />
                    <span>Include Hybrid cases (excludes Manual Only)</span>
                  </label>

                  {onOpenDiscoveryLocators && (
                    <button
                      type="button"
                      onClick={onOpenDiscoveryLocators}
                      className="font-medium text-blue-700 hover:underline whitespace-nowrap"
                    >
                      Verify Locators in Explore System →
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleScaffoldFromDiscovery}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
                >
                  <Code2 className="h-3.5 w-3.5" />
                  <span>
                    {scaffoldTargetMode === 'standalone-project'
                      ? 'Scaffold Standalone Project'
                      : 'Scaffold Module POM + Specs'}
                  </span>
                </button>
              </div>
            </div>

            {generateError && (
              <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{generateError}</span>
              </div>
            )}

            {frameworkSummary && (
              <div className="rounded-lg border border-blue-200 bg-blue-50/50 px-4 py-2.5 text-xs text-blue-900">
                {frameworkSummary}
              </div>
            )}

            {/* Module-Wise File Tree + Live Code Editor */}
            {fileError && (
              <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-800">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{fileError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              <div className="lg:col-span-4 rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
                  <span className="text-xs font-semibold text-slate-900">
                    Module-Wise Project Files ({workspace.files.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setShowNewFileForm((prev) => !prev);
                      setFileError(null);
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-50 whitespace-nowrap"
                  >
                    <Plus className="h-3 w-3" />
                    <span>New File</span>
                  </button>
                </div>

                {showNewFileForm && (
                  <form
                    onSubmit={handleCreateFrameworkFile}
                    className="border-b border-slate-200 bg-blue-50/40 p-3 space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-900">Add Framework File</span>
                      <button
                        type="button"
                        onClick={() => setShowNewFileForm(false)}
                        className="text-[11px] text-slate-500 hover:text-slate-800"
                      >
                        Cancel
                      </button>
                    </div>
                    <input
                      type="text"
                      required
                      value={newFileDraft.path}
                      onChange={(e) =>
                        setNewFileDraft({ ...newFileDraft, path: e.target.value })
                      }
                      placeholder="tests/checkout.spec.ts"
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1 font-mono text-[11px] text-slate-900"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={newFileDraft.moduleName}
                        onChange={(e) =>
                          setNewFileDraft({ ...newFileDraft, moduleName: e.target.value })
                        }
                        placeholder="Module (e.g. Checkout)"
                        className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-900"
                      />
                      <select
                        value={newFileDraft.kind}
                        onChange={(e) =>
                          setNewFileDraft({
                            ...newFileDraft,
                            kind: e.target.value as AutomationFrameworkFile['kind'],
                          })
                        }
                        className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-900"
                      >
                        <option value="page-object">Page Object</option>
                        <option value="spec">Test Spec</option>
                        <option value="fixture">Fixture</option>
                        <option value="helper">Data / Helper</option>
                        <option value="config">Config</option>
                        <option value="readme">README</option>
                      </select>
                    </div>
                    <input
                      type="text"
                      value={newFileDraft.linkedTestCaseIds}
                      onChange={(e) =>
                        setNewFileDraft({ ...newFileDraft, linkedTestCaseIds: e.target.value })
                      }
                      placeholder="Linked Test Cases (optional, e.g. TC-001, TC-002)"
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1 font-mono text-[11px] text-slate-900"
                    />
                    <button
                      type="submit"
                      className="w-full rounded-md bg-blue-700 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-blue-800"
                    >
                      Create File
                    </button>
                  </form>
                )}

                <div className="max-h-[480px] overflow-y-auto divide-y divide-slate-100">
                  {groupedFiles.map(([moduleName, files]) => (
                    <div key={moduleName} className="py-2">
                      <div className="px-4 py-1 text-[11px] font-semibold text-slate-500">
                        {moduleName}
                      </div>
                      {files.map((file) => {
                        const active = selectedFile?.path === file.path;
                        const isConfirmingDelete = confirmDeleteFilePath === file.path;
                        return (
                          <div
                            key={file.path}
                            className={`group flex items-center justify-between gap-1.5 px-3 py-1.5 text-xs transition-colors ${
                              active
                                ? 'bg-blue-50/70 font-semibold text-blue-800'
                                : 'text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedFilePath(file.path);
                                setConfirmDeleteFilePath(null);
                              }}
                              className="flex flex-1 items-center justify-between gap-2 min-w-0 text-left py-0.5 pl-1"
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <FileCode2 className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                                <span className="truncate font-mono text-[11px]">{file.path}</span>
                              </span>
                              {file.linkedTestCaseIds.length > 0 && !isConfirmingDelete && (
                                <span className="font-mono text-[10px] text-slate-400 shrink-0">
                                  {file.linkedTestCaseIds.length} TC
                                </span>
                              )}
                            </button>

                            {isConfirmingDelete ? (
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleDeleteFrameworkFile(file.path)}
                                  className="rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-medium text-white hover:bg-red-700"
                                >
                                  Delete
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteFilePath(null)}
                                  className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] text-slate-600 hover:bg-slate-50"
                                >
                                  No
                                </button>
                              </div>
                            ) : (
                              <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedFilePath(file.path);
                                    handleStartEditFileMeta(file);
                                  }}
                                  aria-label={`Rename or edit ${file.path}`}
                                  title="Rename / edit file metadata"
                                  className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-white hover:text-blue-700"
                                >
                                  <Pencil className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteFilePath(file.path)}
                                  aria-label={`Delete ${file.path}`}
                                  title="Delete file"
                                  className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-red-50 hover:text-red-700"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>

              <div className="lg:col-span-8 rounded-xl border border-slate-200 bg-white overflow-hidden flex flex-col">
                {selectedFile ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5">
                      <div className="min-w-0">
                        <div className="font-mono text-xs font-semibold text-slate-900 truncate">
                          {selectedFile.path}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {selectedFile.moduleName} · {selectedFile.kind}
                          {selectedFile.linkedTestCaseIds.length > 0
                            ? ` · Covers ${selectedFile.linkedTestCaseIds.join(', ')}`
                            : ''}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleStartEditFileMeta(selectedFile)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-50"
                        >
                          <Pencil className="h-3 w-3" />
                          <span>Rename</span>
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await navigator.clipboard.writeText(selectedFile.content);
                            setCopiedFile(true);
                            setTimeout(() => setCopiedFile(false), 1800);
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-50"
                        >
                          {copiedFile ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-700" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            triggerFileDownload(
                              selectedFile.path.split('/').pop() || 'file.ts',
                              selectedFile.content,
                              'text/plain;charset=utf-8',
                            )
                          }
                          title="Download this file"
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-50"
                        >
                          <Download className="h-3 w-3" />
                          <span>Download</span>
                        </button>
                        {vsCodeActiveFileUri && (
                          <a
                            href={vsCodeActiveFileUri}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50"
                          >
                            <ExternalLink className="h-3 w-3" />
                            <span>VS Code</span>
                          </a>
                        )}
                        {confirmDeleteFilePath === selectedFile.path ? (
                          <span className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleDeleteFrameworkFile(selectedFile.path)}
                              className="rounded-md bg-red-600 px-2 py-1 text-xs font-medium text-white hover:bg-red-700"
                            >
                              Confirm Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteFilePath(null)}
                              className="rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:bg-slate-50"
                            >
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteFilePath(selectedFile.path)}
                            aria-label={`Delete ${selectedFile.path}`}
                            title="Delete file"
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>

                    {editingFileMetaPath === selectedFile.path && fileMetaDraft && (
                      <div className="border-b border-slate-200 bg-blue-50/40 px-4 py-3 space-y-2.5 text-xs">
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <div className="sm:col-span-2">
                            <label className="block text-[11px] font-medium text-slate-600">
                              File Path
                            </label>
                            <input
                              type="text"
                              value={fileMetaDraft.path}
                              onChange={(e) =>
                                setFileMetaDraft({ ...fileMetaDraft, path: e.target.value })
                              }
                              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs text-slate-900"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600">
                              File Kind
                            </label>
                            <select
                              value={fileMetaDraft.kind}
                              onChange={(e) =>
                                setFileMetaDraft({
                                  ...fileMetaDraft,
                                  kind: e.target.value as AutomationFrameworkFile['kind'],
                                })
                              }
                              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
                            >
                              <option value="page-object">Page Object</option>
                              <option value="spec">Test Spec</option>
                              <option value="fixture">Fixture</option>
                              <option value="helper">Data / Helper</option>
                              <option value="config">Config</option>
                              <option value="readme">README</option>
                            </select>
                          </div>
                        </div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600">
                              Module Name
                            </label>
                            <input
                              type="text"
                              value={fileMetaDraft.moduleName}
                              onChange={(e) =>
                                setFileMetaDraft({ ...fileMetaDraft, moduleName: e.target.value })
                              }
                              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600">
                              Linked Test Cases (comma separated)
                            </label>
                            <input
                              type="text"
                              value={fileMetaDraft.linkedTestCaseIds}
                              onChange={(e) =>
                                setFileMetaDraft({
                                  ...fileMetaDraft,
                                  linkedTestCaseIds: e.target.value,
                                })
                              }
                              placeholder="TC-001, TC-002"
                              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs text-slate-900"
                            />
                          </div>
                        </div>
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingFileMetaPath(null);
                              setFileMetaDraft(null);
                              setFileError(null);
                            }}
                            className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-50"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSaveFileMeta(selectedFile.path)}
                            className="rounded-md bg-blue-700 px-3 py-1 text-xs font-medium text-white hover:bg-blue-800"
                          >
                            Save Metadata
                          </button>
                        </div>
                      </div>
                    )}

                    <textarea
                      aria-label={`Code editor for ${selectedFile.path}`}
                      value={selectedFile.content}
                      onChange={(e) => handleFileContentChange(selectedFile.path, e.target.value)}
                      spellCheck={false}
                      rows={20}
                      className="w-full flex-1 bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100 focus:outline-none"
                    />
                  </>
                ) : (
                  <div className="px-6 py-16 text-center text-xs text-slate-500">
                    Select a file from the left tree, click New File, or Scaffold Playwright POM above.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Automation Test Runs */}
        {activeTab === 'runs' && (
          <AutomationTestRunsPanel
            project={project}
            workspace={workspace}
            onUpdateWorkspace={onUpdateWorkspace}
            onRecordRunActivity={handleRecordRunActivity}
            onJumpToSelfHealing={() => onChangeTab('self-healing')}
          />
        )}

        {/* Tab 3: Environments Registry */}
        {activeTab === 'environments' && (
          <div className="space-y-5">
            {envNotice && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/60 px-4 py-2.5 text-xs text-emerald-800">
                <span className="flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 shrink-0" />
                  <span>{envNotice}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setEnvNotice(null)}
                  className="text-[11px] font-medium text-emerald-700 hover:underline"
                >
                  Dismiss
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="lg:col-span-8 space-y-5">
                <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <div className="border-b border-slate-200 px-5 py-3.5">
                    <h2 className="font-display text-sm font-semibold text-slate-900">
                      Configured Test Execution Environments ({project.key})
                    </h2>
                    <p className="text-xs text-slate-500">
                      Synced directly with {project.name}&apos;s project environments. Any add, edit, or delete here automatically updates Edit Project, Explore System, and test runners.
                    </p>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {projectEnvironments.length === 0 ? (
                      <div className="px-5 py-10 text-center text-xs text-slate-500">
                        No environments configured for <strong>{project.name}</strong> yet. Use{' '}
                        <strong>Add Environment</strong> on the right (e.g. Dev, Live, Staging) or
                        edit your project settings.
                      </div>
                    ) : (
                      projectEnvironments.map((env) => {
                      const isActive = env.id === workspace.activeEnvironmentId;
                      const isEditing = editingEnvId === env.id && envDraft !== null;

                      if (isEditing && envDraft) {
                        return (
                          <div key={env.id} className="bg-blue-50/35 px-5 py-4 space-y-3 text-xs">
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-slate-900">
                                Edit {env.name} Environment ({project.key})
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingEnvId(null);
                                  setEnvDraft(null);
                                }}
                                className="text-slate-500 hover:text-slate-800"
                              >
                                Cancel
                              </button>
                            </div>
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                              <div>
                                <label className="block text-[11px] font-medium text-slate-600">
                                  Environment Name
                                </label>
                                <input
                                  type="text"
                                  value={envDraft.name}
                                  onChange={(e) =>
                                    setEnvDraft({
                                      ...envDraft,
                                      name: e.target.value,
                                    })
                                  }
                                  placeholder="e.g. Dev, Live, Staging, QA"
                                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-medium text-slate-600">
                                  Viewport
                                </label>
                                <input
                                  type="text"
                                  value={envDraft.viewport}
                                  onChange={(e) =>
                                    setEnvDraft({ ...envDraft, viewport: e.target.value })
                                  }
                                  placeholder="1440x900"
                                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-medium text-slate-600">
                                  Web Base URL
                                </label>
                                <input
                                  type="url"
                                  value={envDraft.baseUrl}
                                  onChange={(e) =>
                                    setEnvDraft({ ...envDraft, baseUrl: e.target.value })
                                  }
                                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-medium text-slate-600">
                                  API Base URL
                                </label>
                                <input
                                  type="url"
                                  value={envDraft.apiBaseUrl}
                                  onChange={(e) =>
                                    setEnvDraft({ ...envDraft, apiBaseUrl: e.target.value })
                                  }
                                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-medium text-slate-600">
                                  Browser
                                </label>
                                <select
                                  value={envDraft.browser}
                                  onChange={(e) =>
                                    setEnvDraft({
                                      ...envDraft,
                                      browser: e.target.value as AutomationBrowser,
                                    })
                                  }
                                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                                >
                                  {(['Chromium', 'Firefox', 'WebKit'] as const).map((b) => (
                                    <option key={b} value={b}>
                                      {b}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="block text-[11px] font-medium text-slate-600">
                                  Execution Mode
                                </label>
                                <select
                                  value={envDraft.headless ? 'headless' : 'headed'}
                                  onChange={(e) =>
                                    setEnvDraft({
                                      ...envDraft,
                                      headless: e.target.value === 'headless',
                                    })
                                  }
                                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                                >
                                  <option value="headed">Headed (Visible Browser)</option>
                                  <option value="headless">Headless (CI / Fast)</option>
                                </select>
                              </div>
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-slate-600">
                                Notes
                              </label>
                              <input
                                type="text"
                                value={envDraft.notes}
                                onChange={(e) =>
                                  setEnvDraft({ ...envDraft, notes: e.target.value })
                                }
                                placeholder="e.g. Practice site credentials or test notes"
                                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                              />
                            </div>
                            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={envDraft.safeMode}
                                onChange={(e) =>
                                  setEnvDraft({ ...envDraft, safeMode: e.target.checked })
                                }
                                className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                              />
                              <span>
                                Safe mode (read-only / smoke tests only) — block destructive agent
                                actions
                              </span>
                            </label>
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => handleSaveEditedEnvironment(env.id)}
                                disabled={!isSafeHttpUrl(envDraft.baseUrl)}
                                className="rounded-md bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50"
                              >
                                Save Environment
                              </button>
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div
                          key={env.id}
                          className={`flex flex-col gap-2.5 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between ${
                            isActive ? 'bg-blue-50/40' : ''
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-semibold text-slate-900">{env.name}</span>
                              {isActive && (
                                <span className="font-mono text-[11px] font-semibold text-blue-700">
                                  · Default Active
                                </span>
                              )}
                              {env.safeMode && (
                                <span className="font-mono text-[11px] font-medium text-emerald-700">
                                  · Safe Mode (Read-only / Smoke)
                                </span>
                              )}
                              <span className="text-slate-300">·</span>
                              <span className="font-mono text-[11px] text-slate-600">
                                {env.browser} ({env.viewport}) · {env.headless ? 'Headless' : 'Headed'}
                              </span>
                            </div>
                            <div className="mt-0.5 font-mono text-[11px] text-slate-600 truncate">
                              Web: {env.baseUrl} · API: {env.apiBaseUrl}
                            </div>
                            {env.notes && (
                              <div className="mt-0.5 text-[11px] text-slate-500">{env.notes}</div>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            {isSafeHttpUrl(env.baseUrl) && (
                              <a
                                href={env.baseUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 whitespace-nowrap"
                              >
                                <ExternalLink className="h-3 w-3" />
                                <span>Open Site</span>
                              </a>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setEditingEnvId(env.id);
                                setEnvDraft({
                                  name: env.name,
                                  baseUrl: env.baseUrl,
                                  apiBaseUrl: env.apiBaseUrl,
                                  browser: env.browser,
                                  viewport: env.viewport,
                                  headless: env.headless,
                                  safeMode: Boolean(env.safeMode),
                                  notes: env.notes ?? '',
                                });
                              }}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                            >
                              <Pencil className="h-3 w-3" />
                              <span>Edit</span>
                            </button>
                            {!isActive && (
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateWorkspace((ws) => ({
                                    ...ws,
                                    activeEnvironmentId: env.id,
                                    updatedAt: new Date().toISOString(),
                                  }))
                                }
                                className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                              >
                                Set Default
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleDeleteEnvironment(env.id)}
                              aria-label={`Delete ${env.name} environment`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 text-slate-400 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                    )}
                  </div>
                </div>

                {/* Practice Sites Quick Selector (Rahul Shetty Academy) */}
                <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <div className="border-b border-slate-200 px-5 py-3.5">
                    <h3 className="font-display text-sm font-semibold text-slate-900">
                      Practice Site Presets (Rahul Shetty Academy)
                    </h3>
                    <p className="text-xs text-slate-500">
                      Assign any practice site to <strong className="text-slate-700">{project.name}</strong>&apos;s default Demo environment in one click, or configure different sites for different projects.
                    </p>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {PRACTICE_SITE_PRESETS.map((preset) => {
                      const isCurrentDemo = activeEnv?.baseUrl === preset.baseUrl;
                      return (
                        <div
                          key={preset.id}
                          className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center sm:justify-between hover:bg-slate-50/70"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-xs">
                              <span className="font-semibold text-slate-900">{preset.label}</span>
                              {isCurrentDemo && (
                                <span className="font-mono text-[11px] font-semibold text-emerald-700">
                                  · Active on {project.key}
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 font-mono text-[11px] text-slate-600 truncate">
                              {preset.baseUrl}
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500">{preset.notes}</div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <a
                              href={preset.baseUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-50 whitespace-nowrap"
                            >
                              <ExternalLink className="h-3 w-3" />
                              <span>Visit</span>
                            </a>
                            <button
                              type="button"
                              disabled={isCurrentDemo}
                              onClick={() => handleApplyPracticePresetToDemo(preset)}
                              className="rounded-md bg-slate-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
                            >
                              {isCurrentDemo ? 'Active Demo' : 'Use as Demo'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              <form
                onSubmit={handleAddEnvironment}
                className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-5 space-y-3 h-fit"
              >
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Add Environment
                </h3>
                <p className="text-[11px] text-slate-500">
                  Creates an environment for {project.key} and syncs it directly with Project
                  Settings, Explore System, and all test runners.
                </p>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Environment Name
                  </label>
                  <input
                    type="text"
                    required
                    value={newEnvName}
                    onChange={(e) => setNewEnvName(e.target.value)}
                    placeholder="e.g. Dev, Live, Staging, QA, UAT"
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Web Base URL</label>
                  <input
                    type="url"
                    required
                    value={newEnvBaseUrl}
                    onChange={(e) => setNewEnvBaseUrl(e.target.value)}
                    placeholder="https://eventhub.rahulshettyacademy.com/login"
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">API Base URL</label>
                  <input
                    type="url"
                    value={newEnvApiUrl}
                    onChange={(e) => setNewEnvApiUrl(e.target.value)}
                    placeholder="https://eventhub.rahulshettyacademy.com/api"
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Default Browser
                  </label>
                  <select
                    value={newEnvBrowser}
                    onChange={(e) => setNewEnvBrowser(e.target.value as AutomationBrowser)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                  >
                    {(['Chromium', 'Firefox', 'WebKit'] as const).map((b) => (
                      <option key={b} value={b}>
                        {b}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="submit"
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-3 py-2 text-xs font-medium text-white hover:bg-blue-800"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Environment</span>
                </button>
              </form>
            </div>
          </div>
        )}

        {/* Tab 4: Play & Record */}
        {activeTab === 'recorder' && (
          <PlayRecordPanel
            project={project}
            workspace={workspace}
            isBuildingFramework={isGenerating}
            onUpdateWorkspace={onUpdateWorkspace}
            onUpdateManualTestCase={onUpdateManualTestCase}
            onSyncFrameworkFile={handleSyncSingleFrameworkFile}
            onBuildFrameworkFromFlows={handleGenerateFrameworkFromRecordedFlows}
          />
        )}

        {/* Tab 4: Execute & Reports */}
        {activeTab === 'execute' && (
          <AutomationRunnerReportsPanel
            mode="execute"
            project={project}
            workspace={workspace}
            onUpdateWorkspace={onUpdateWorkspace}
            onApplyHealPatchToFile={handleApplyHealPatchToFile}
            onRecordRunActivity={handleRecordRunActivity}
          />
        )}

        {/* Tab 5: Self-Healing */}
        {activeTab === 'self-healing' && (
          <AutomationRunnerReportsPanel
            mode="self-healing"
            project={project}
            workspace={workspace}
            onUpdateWorkspace={onUpdateWorkspace}
            onApplyHealPatchToFile={handleApplyHealPatchToFile}
            onRecordRunActivity={handleRecordRunActivity}
          />
        )}
      </div>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { ChevronDown, Download, Menu } from 'lucide-react';
import { AppDiscoveryView } from './components/AppDiscoveryView';
import {
  AUTOMATION_TAB_LABELS,
  AutomationStudioView,
  type AutomationSubTab,
} from './components/AutomationStudioView';
import { BugTrackerView } from './components/BugTrackerView';
import { DashboardView } from './components/DashboardView';
import type {
  ExplorationSeed,
  SaveExplorationPackagePayload,
} from './components/ExplorationView';
import { GeneratorView, type GeneratorModeTab } from './components/GeneratorView';
import { ProjectModal, type ProjectSavePayload } from './components/ProjectModal';
import { ReportsView } from './components/ReportsView';
import {
  RequirementsView,
  type GenerateFromRequirementPayload,
} from './components/RequirementsView';
import { Sidebar, type DiscoveryNavTab, type WorkspaceView } from './components/Sidebar';
import { SprintPlanningView } from './components/SprintPlanningView';
import { TestCyclesView } from './components/TestCyclesView';
import { TestDataGeneratorView } from './components/TestDataGeneratorView';
import { TestMatrixView } from './components/TestMatrixView';
import { TestPlansView } from './components/TestPlansView';
import { TestRunsView } from './components/TestRunsView';
import { TraceabilityView } from './components/TraceabilityView';
import {
  DEMO_ECOMMERCE_ACTIVITIES,
  DEMO_ECOMMERCE_PROJECT_ID,
  createDemoEcommerceProject,
} from './data/demoEcommerceProject';
import { INITIAL_SAMPLE_PROJECT } from './data/presets';
import { expandCategoryTests, generateTestSuite } from './services/qaAgentApi';
import {
  formatExecutionSource,
  inferModuleName,
  type ActivityEvent,
  type AutomationRunRecord,
  type BugReport,
  type BugStatus,
  type DiscoveredAppFlow,
  type FeatureSuite,
  type GeneratedTestDataset,
  type GenerateSuiteRequest,
  type ProjectAppDiscoveryState,
  type ProjectAutomationWorkspace,
  type ProjectRequirement,
  type QAProject,
  type ReleaseReportBrief,
  type RememberedDiscoveryRule,
  type RequirementItem,
  type SelfHealEvent,
  type TestCase,
  type TestCaseRef,
  type TestCaseReviewStatus,
  type TestCategory,
  type TestPlan,
  type TestRun,
} from './types/qa';
import { upsertRememberedRuleIntoTestData } from './utils/appDiscovery';
import {
  applyProjectEnvironmentSeed,
  buildSyncedSuiteFrameworkFiles,
  createDefaultDemoEnvironment,
  createExplorationAutomationRun,
  createInitialAutomationWorkspace,
  mergeAutomationFiles,
} from './utils/automationWorkspace';
import {
  exportSuiteToCsv,
  exportSuiteToMarkdown,
  slugifyFilename,
  triggerFileDownload,
} from './utils/exportSuite';

const STORAGE_KEY = 'intelligent_testing_projects_v2';
const ACTIVITY_STORAGE_KEY = 'intelligent_testing_activity_v1';

const INITIAL_ACTIVITIES: ActivityEvent[] = [
  ...DEMO_ECOMMERCE_ACTIVITIES,
  {
    id: 'act-init-1',
    projectId: INITIAL_SAMPLE_PROJECT.id,
    projectKey: INITIAL_SAMPLE_PROJECT.key,
    projectName: INITIAL_SAMPLE_PROJECT.name,
    type: 'run',
    title: 'Test run TR-001 logged failure DEF-412',
    detail: 'TC-006 failed on Staging build 2.4.0-rc3 (5/8 cases executed, 4 Pass, 1 Fail).',
    timestamp: INITIAL_SAMPLE_PROJECT.testRuns[0]?.updatedAt ?? INITIAL_SAMPLE_PROJECT.updatedAt,
  },
  {
    id: 'act-init-2',
    projectId: INITIAL_SAMPLE_PROJECT.id,
    projectKey: INITIAL_SAMPLE_PROJECT.key,
    projectName: INITIAL_SAMPLE_PROJECT.name,
    type: 'plan',
    title: `Test plan ${INITIAL_SAMPLE_PROJECT.testPlans[0]?.id ?? 'TP-001'} active`,
    detail: `${INITIAL_SAMPLE_PROJECT.testPlans[0]?.name ?? 'Release Regression Plan'} (${INITIAL_SAMPLE_PROJECT.testPlans[0]?.testCaseRefs.length ?? 0} linked cases).`,
    timestamp: INITIAL_SAMPLE_PROJECT.testPlans[0]?.updatedAt ?? INITIAL_SAMPLE_PROJECT.updatedAt,
  },
  {
    id: 'act-init-3',
    projectId: INITIAL_SAMPLE_PROJECT.id,
    projectKey: INITIAL_SAMPLE_PROJECT.key,
    projectName: INITIAL_SAMPLE_PROJECT.name,
    type: 'suite',
    title: `Feature suite "${INITIAL_SAMPLE_PROJECT.suites[0]?.suiteTitle ?? 'Authentication'}" created`,
    detail: `${INITIAL_SAMPLE_PROJECT.suites[0]?.testCases.length ?? 0} test cases covering ${INITIAL_SAMPLE_PROJECT.suites[0]?.requirements.length ?? 0} requirements.`,
    timestamp: INITIAL_SAMPLE_PROJECT.suites[0]?.createdAt ?? INITIAL_SAMPLE_PROJECT.createdAt,
  },
];

function normalizeLegacyBugStatus(status: string): BugStatus {
  if (status === 'Ready for Retest') return 'Ready for Testing';
  if (status === 'Verified') return 'Completed';
  if (
    status === 'Open' ||
    status === 'In Progress' ||
    status === 'Blocked' ||
    status === 'Ready for Testing' ||
    status === 'Completed' ||
    status === 'Closed'
  ) {
    return status;
  }
  return 'Open';
}

function hydrateProjectAutomation(project: QAProject, isSample = false): QAProject {
  const normalizedBugs = project.bugs?.map((bug) => ({
    ...bug,
    status: normalizeLegacyBugStatus(bug.status),
  }));
  const normalizedSuites = project.suites.map((suite) => ({
    ...suite,
    moduleName: suite.moduleName?.trim() || inferModuleName(suite.suiteTitle, suite.jiraId),
  }));
  const mergedFolders = Array.from(
    new Set([
      ...(project.moduleFolders ?? []),
      ...normalizedSuites.map((s) => s.moduleName as string),
    ]),
  );
  const isProtectedDemo = Boolean(project.isDemo || project.id === DEMO_ECOMMERCE_PROJECT_ID);
  const normalizedProject: QAProject = {
    ...project,
    ...(isProtectedDemo ? { isDemo: true } : {}),
    suites: normalizedSuites,
    moduleFolders: mergedFolders,
    ...(normalizedBugs ? { bugs: normalizedBugs } : {}),
  };

  if (!normalizedProject.automationWorkspace) {
    return {
      ...normalizedProject,
      automationWorkspace: createInitialAutomationWorkspace(normalizedProject, isSample),
    };
  }

  // Keep the SauceDemo demo project's preconfigured QA / Dev / Live environments intact
  if (normalizedProject.id === DEMO_ECOMMERCE_PROJECT_ID) {
    return normalizedProject;
  }

  const ws = normalizedProject.automationWorkspace;
  const hasDemo = ws.environments.some((e) => e.id === 'env-demo' || e.name === 'Demo');
  if (!hasDemo) {
    const demoEnv = createDefaultDemoEnvironment();
    return {
      ...normalizedProject,
      automationWorkspace: {
        ...ws,
        activeEnvironmentId: demoEnv.id,
        environments: [demoEnv, ...ws.environments],
      },
    };
  }
  return normalizedProject;
}

function buildFreshDemoProject(): QAProject {
  return hydrateProjectAutomation(createDemoEcommerceProject(), true);
}

function loadInitialProjects(): QAProject[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return [
        buildFreshDemoProject(),
        hydrateProjectAutomation(INITIAL_SAMPLE_PROJECT, true),
      ];
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      const hydrated = (parsed as QAProject[]).map((p) =>
        hydrateProjectAutomation(
          p,
          p.id === INITIAL_SAMPLE_PROJECT.id || p.id === DEMO_ECOMMERCE_PROJECT_ID,
        ),
      );
      const hasDemoProject = hydrated.some(
        (p) => p.id === DEMO_ECOMMERCE_PROJECT_ID || p.isDemo,
      );
      return hasDemoProject ? hydrated : [buildFreshDemoProject(), ...hydrated];
    }
  } catch {
    // Ignore storage read errors
  }
  return [
    buildFreshDemoProject(),
    hydrateProjectAutomation(INITIAL_SAMPLE_PROJECT, true),
  ];
}

function loadInitialActivities(): ActivityEvent[] {
  try {
    const raw = localStorage.getItem(ACTIVITY_STORAGE_KEY);
    if (!raw) return INITIAL_ACTIVITIES;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const existing = parsed as ActivityEvent[];
      const hasDemoActivity = existing.some((a) => a.projectId === DEMO_ECOMMERCE_PROJECT_ID);
      return hasDemoActivity ? existing : [...DEMO_ECOMMERCE_ACTIVITIES, ...existing].slice(0, 60);
    }
  } catch {
    // Ignore storage read errors
  }
  return INITIAL_ACTIVITIES;
}

export default function App() {
  const [projects, setProjects] = useState<QAProject[]>(loadInitialProjects);
  const [activities, setActivities] = useState<ActivityEvent[]>(loadInitialActivities);
  const [activeProjectId, setActiveProjectId] = useState<string>(
    () => loadInitialProjects()[0].id,
  );
  const [activeSuiteId, setActiveSuiteId] = useState<string | null>(
    () => loadInitialProjects()[0].suites[0]?.id ?? null,
  );
  const [activeRunId, setActiveRunId] = useState<string | null>(
    () => loadInitialProjects()[0].testRuns[0]?.id ?? null,
  );
  const [activeView, setActiveView] = useState<WorkspaceView>('dashboard');
  const [activeGeneratorTab, setActiveGeneratorTab] = useState<GeneratorModeTab>('specs');
  const [activeAutomationTab, setActiveAutomationTab] = useState<AutomationSubTab>('framework');
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [selectedBugId, setSelectedBugId] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);

  // Project create/edit modal state
  const [projectModalState, setProjectModalState] = useState<{
    open: boolean;
    editing: QAProject | null;
    expandEnvironments?: boolean;
    returnToDiscover?: boolean;
  }>({ open: false, editing: null });
  const [discoveryOpenSetup, setDiscoveryOpenSetup] = useState(false);
  const [activeDiscoveryTab, setActiveDiscoveryTab] = useState<DiscoveryNavTab>('map');

  // Cross-view handoff states (Suite/RTM -> Test Plan, Plan/Suite -> Test Run, Sprint -> Plan/Cycles)
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [cycleSprintFilter, setCycleSprintFilter] = useState<string | null>(null);

  const [planDraftSeed, setPlanDraftSeed] = useState<{
    key: number;
    refs: TestCaseRef[] | null;
    name: string;
  }>({ key: 0, refs: null, name: '' });

  const [runDraftSeed, setRunDraftSeed] = useState<{
    key: number;
    plan: TestPlan | null;
    refs: TestCaseRef[] | null;
    name: string;
    openCreate?: boolean;
  }>({ key: 0, plan: null, refs: null, name: '', openCreate: false });

  // Generator prefill state
  const [generatorSeed, setGeneratorSeed] = useState<{
    key: number;
    requirement: string;
    acceptanceCriteria: string;
    apiContext: string;
    moduleName: string;
    jiraId: string;
    prReference: string;
  }>({
    key: 0,
    requirement: '',
    acceptanceCriteria: '',
    apiContext: '',
    moduleName: '',
    jiraId: '',
    prReference: '',
  });

  // Play, Run & Exploration prefill state
  const [explorationSeed, setExplorationSeed] = useState<{
    key: number;
    seed: ExplorationSeed | null;
  }>({ key: 0, seed: null });

  // Async agent states
  const [isGenerating, setIsGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [expandingCategory, setExpandingCategory] = useState<TestCategory | null>(null);
  const [expandError, setExpandError] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(projects));
    } catch {
      // Ignore storage quota errors
    }
  }, [projects]);

  useEffect(() => {
    try {
      localStorage.setItem(ACTIVITY_STORAGE_KEY, JSON.stringify(activities.slice(0, 60)));
    } catch {
      // Ignore storage quota errors
    }
  }, [activities]);

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? projects[0];
  const activeSuite = activeSuiteId
    ? (activeProject.suites.find((s) => s.id === activeSuiteId) ?? null)
    : null;

  const recordActivity = (
    project: Pick<QAProject, 'id' | 'key' | 'name'>,
    type: ActivityEvent['type'],
    title: string,
    detail: string,
  ) => {
    const event: ActivityEvent = {
      id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      projectId: project.id,
      projectKey: project.key,
      projectName: project.name,
      type,
      title,
      detail,
      timestamp: new Date().toISOString(),
    };
    setActivities((prev) => [event, ...prev].slice(0, 60));
  };

  const updateActiveProject = (updater: (project: QAProject) => QAProject) => {
    setProjects((prev) =>
      prev.map((proj) => (proj.id === activeProject.id ? updater(proj) : proj)),
    );
  };

  // Project CRUD
  const handleSelectProject = (projectId: string) => {
    const target = projects.find((p) => p.id === projectId);
    if (!target) return;
    setActiveProjectId(target.id);
    setActiveSuiteId(target.suites[0]?.id ?? null);
    setActiveRunId(target.testRuns[0]?.id ?? null);
    setSelectedCaseId(null);
    setActiveView(target.suites.length > 0 ? 'cases' : 'generator');
  };

  const handleOpenProjectRun = (projectId: string, runId: string) => {
    const target = projects.find((p) => p.id === projectId);
    if (!target) return;
    setActiveProjectId(target.id);
    setActiveSuiteId(target.suites[0]?.id ?? null);
    setActiveRunId(runId);
    setSelectedCaseId(null);
    setActiveView('runs');
  };

  const handleOpenProjectAutomation = (
    projectId: string,
    tab: AutomationSubTab = 'framework',
  ) => {
    const target = projects.find((p) => p.id === projectId);
    if (!target) return;
    setActiveProjectId(target.id);
    setActiveSuiteId(target.suites[0]?.id ?? null);
    setActiveAutomationTab(tab);
    setActiveView('automation');
  };

  const handleOpenProjectReports = (projectId: string) => {
    const target = projects.find((p) => p.id === projectId);
    if (!target) return;
    setActiveProjectId(target.id);
    setActiveSuiteId(target.suites[0]?.id ?? null);
    setActiveView('reports');
  };

  const handleOpenProjectBugs = (projectId: string) => {
    const target = projects.find((p) => p.id === projectId);
    if (!target) return;
    setActiveProjectId(target.id);
    setActiveSuiteId(target.suites[0]?.id ?? null);
    setSelectedBugId(target.bugs?.[0]?.id ?? null);
    setActiveView('bugs');
  };

  const handleUpdateAutomationWorkspace = (
    updater: (ws: ProjectAutomationWorkspace) => ProjectAutomationWorkspace,
  ) => {
    const now = new Date().toISOString();
    updateActiveProject((proj) => {
      const currentWs =
        proj.automationWorkspace ?? createInitialAutomationWorkspace(proj, false);
      return {
        ...proj,
        updatedAt: now,
        automationWorkspace: updater(currentWs),
      };
    });
  };

  const handleSaveProject = (data: ProjectSavePayload) => {
    const now = new Date().toISOString();
    const hasConfiguredUrl = Boolean(
      data.environmentUrls.devUrl || data.environmentUrls.qaUrl || data.environmentUrls.liveUrl,
    );
    if (projectModalState.editing) {
      const editId = projectModalState.editing.id;
      const shouldReturnToDiscover = Boolean(projectModalState.returnToDiscover && hasConfiguredUrl);
      setProjects((prev) =>
        prev.map((p) => {
          if (p.id !== editId) return p;
          const currentWs = p.automationWorkspace ?? createInitialAutomationWorkspace(p, false);
          const nextWs = applyProjectEnvironmentSeed(
            currentWs,
            data.environmentUrls,
            data.key,
          );
          return {
            ...p,
            name: data.name,
            key: data.key,
            releaseVersion: data.releaseVersion,
            description: data.description,
            environmentUrls: data.environmentUrls,
            automationWorkspace: nextWs,
            updatedAt: now,
          };
        }),
      );
      const envParts = [
        data.environmentUrls.devUrl ? 'Dev' : '',
        data.environmentUrls.qaUrl ? 'QA' : '',
        data.environmentUrls.liveUrl ? 'Live' : '',
      ].filter(Boolean);
      recordActivity(
        { id: editId, key: data.key, name: data.name },
        'project',
        `Updated project settings`,
        `${data.key} · ${data.name} (${data.releaseVersion})${envParts.length > 0 ? ` · Environments: ${envParts.join(', ')}` : ''}.`,
      );
      if (shouldReturnToDiscover) {
        setDiscoveryOpenSetup(true);
        setActiveView('discovery');
      }
    } else {
      const newProject: QAProject = {
        id: `proj-${Date.now()}`,
        key: data.key,
        name: data.name,
        description: data.description,
        releaseVersion: data.releaseVersion,
        environmentUrls: data.environmentUrls,
        createdAt: now,
        updatedAt: now,
        suites: [],
        customRequirements: [],
        testPlans: [],
        testRuns: [],
        bugs: [],
        testDataSets: [],
      };
      const baseHydrated = hydrateProjectAutomation(newProject, false);
      const hydratedProject: QAProject = baseHydrated.automationWorkspace
        ? {
            ...baseHydrated,
            automationWorkspace: applyProjectEnvironmentSeed(
              baseHydrated.automationWorkspace,
              data.environmentUrls,
              data.key,
            ),
          }
        : baseHydrated;
      setProjects((prev) => [hydratedProject, ...prev]);
      setActiveProjectId(hydratedProject.id);
      setActiveSuiteId(null);
      setActiveRunId(null);
      setSelectedCaseId(null);
      setActiveView('generator');
      const envParts = [
        data.environmentUrls.devUrl ? 'Dev' : '',
        data.environmentUrls.qaUrl ? 'QA' : '',
        data.environmentUrls.liveUrl ? 'Live' : '',
      ].filter(Boolean);
      recordActivity(
        newProject,
        'project',
        `Created project ${newProject.name}`,
        `Key ${newProject.key} · Target release ${newProject.releaseVersion}${envParts.length > 0 ? ` · Environments: ${envParts.join(', ')}` : ''}.`,
      );
    }
  };

  const handleDeleteProject = (projectId: string) => {
    if (projectId === DEMO_ECOMMERCE_PROJECT_ID) return;
    setProjects((prev) => {
      const target = prev.find((p) => p.id === projectId);
      if (target?.isDemo) return prev;
      const remaining = prev.filter((p) => p.id !== projectId);
      const nextProjects = remaining.length > 0 ? remaining : [buildFreshDemoProject()];
      if (projectId === activeProjectId) {
        const fallback = nextProjects[0];
        setActiveProjectId(fallback.id);
        setActiveSuiteId(fallback.suites[0]?.id ?? null);
        setActiveRunId(fallback.testRuns[0]?.id ?? null);
        setSelectedCaseId(null);
      }
      return nextProjects;
    });
  };

  const handleResetDemoProject = () => {
    const freshDemo = buildFreshDemoProject();
    setProjects((prev) => {
      const exists = prev.some((p) => p.id === DEMO_ECOMMERCE_PROJECT_ID);
      return exists
        ? prev.map((p) => (p.id === DEMO_ECOMMERCE_PROJECT_ID ? freshDemo : p))
        : [freshDemo, ...prev];
    });
    if (activeProjectId === DEMO_ECOMMERCE_PROJECT_ID) {
      setActiveSuiteId(freshDemo.suites[0]?.id ?? null);
      setActiveRunId(freshDemo.testRuns[0]?.id ?? null);
      setSelectedCaseId(null);
      setSelectedBugId(freshDemo.bugs?.[0]?.id ?? null);
    }
    recordActivity(
      freshDemo,
      'project',
      'Reset SauceDemo E-Commerce (Demo) to defaults',
      'Restored all reference routes, locators, test suites, test data, bugs, and Playwright POM files.',
    );
  };

  // AI Generation under Active Project (always syncs Test Data & Automation Studio when enabled)
  const handleGenerateSuite = async (
    request: GenerateSuiteRequest,
    linkedCanonicalReqIds?: string[],
  ) => {
    setIsGenerating(true);
    setGenerateError(null);
    try {
      const result = await generateTestSuite(request);
      const now = new Date().toISOString();
      const suiteId = `suite-${Date.now()}`;
      const datasetId = result.syncedTestData ? `data-${Date.now()}` : undefined;

      const resolvedModuleName =
        request.moduleName?.trim() || inferModuleName(result.suiteTitle, request.jiraId);

      // When generating from canonical saved requirements (e.g. Figma import), ensure every generated case links to those exact REQ IDs
      const linkedTestCases =
        linkedCanonicalReqIds && linkedCanonicalReqIds.length > 0
          ? result.testCases.map((tc, idx) => {
              const hasCanonical = tc.requirementIds.some((id) =>
                linkedCanonicalReqIds.includes(id),
              );
              if (hasCanonical) return tc;
              const mappedId = linkedCanonicalReqIds[idx % linkedCanonicalReqIds.length];
              return {
                ...tc,
                requirementIds: Array.from(new Set([mappedId, ...tc.requirementIds])),
              };
            })
          : result.testCases;

      const suiteRequirements =
        linkedCanonicalReqIds && linkedCanonicalReqIds.length > 0 ? [] : result.requirements;

      const newSuite: FeatureSuite = {
        id: suiteId,
        suiteTitle: result.suiteTitle,
        moduleName: resolvedModuleName,
        featureSummary: result.featureSummary,
        requirement: request.requirement,
        acceptanceCriteria: request.acceptanceCriteria,
        apiContext: request.apiContext,
        jiraId: request.jiraId,
        prReference: request.prReference,
        sourceType: request.jiraId || request.prReference ? 'jira-pr' : 'manual-prompt',
        linkedDatasetId: datasetId,
        depth: request.depth,
        outputStyle: request.outputStyle,
        createdAt: now,
        updatedAt: now,
        requirements: suiteRequirements,
        assumptions: result.assumptions,
        riskAreas: result.riskAreas,
        testCases: linkedTestCases,
      };

      const syncedDataset: GeneratedTestDataset | undefined =
        result.syncedTestData && datasetId
          ? {
              id: datasetId,
              title: result.syncedTestData.title,
              summary: result.syncedTestData.summary,
              structure: result.syncedTestData.structure,
              format: result.syncedTestData.format,
              constraint: result.syncedTestData.constraint,
              recordCount: result.syncedTestData.recordCount,
              formattedOutput: result.syncedTestData.formattedOutput,
              qaNotes: result.syncedTestData.qaNotes,
              createdAt: now,
              linkedSuiteId: suiteId,
              linkedSuiteTitle: newSuite.suiteTitle,
              jiraId: request.jiraId,
              sourceType: 'suite-sync',
            }
          : undefined;

      updateActiveProject((proj) => {
        const currentWs =
          proj.automationWorkspace ?? createInitialAutomationWorkspace(proj, false);
        const syncedAutoFiles = buildSyncedSuiteFrameworkFiles(
          newSuite,
          currentWs.framework,
          syncedDataset,
        );
        const nextFolders = Array.from(
          new Set([...(proj.moduleFolders ?? []), resolvedModuleName]),
        );
        return {
          ...proj,
          updatedAt: now,
          moduleFolders: nextFolders,
          suites: [newSuite, ...proj.suites],
          testDataSets: syncedDataset
            ? [syncedDataset, ...(proj.testDataSets ?? [])]
            : proj.testDataSets,
          automationWorkspace: {
            ...currentWs,
            files: mergeAutomationFiles(currentWs.files, syncedAutoFiles),
            lastManualSyncAt: now,
            updatedAt: now,
          },
        };
      });

      recordActivity(
        activeProject,
        'suite',
        `Generated "${newSuite.suiteTitle}"${request.jiraId ? ` (${request.jiraId})` : ''}`,
        `Module: ${resolvedModuleName} · ${newSuite.testCases.length} test cases · ${newSuite.requirements.length} requirements${syncedDataset ? ` · ${syncedDataset.recordCount} synced test data records` : ''} · synced with Automation Studio.`,
      );
      setActiveSuiteId(newSuite.id);
      setSelectedCaseId(newSuite.testCases[0]?.id ?? null);
      setActiveView('cases');
    } catch (err) {
      setGenerateError(
        err instanceof Error ? err.message : 'Unexpected error while generating test suite.',
      );
    } finally {
      setIsGenerating(false);
    }
  };

  // Save reviewed package from Play, Run & Exploration (Manual Suite + Synced Test Data + Automation Flow/Specs + Optional Run)
  const handleSaveExplorationPackage = (payload: SaveExplorationPackagePayload) => {
    const now = new Date().toISOString();
    const resolvedModuleName =
      payload.suite.moduleName?.trim() ||
      inferModuleName(payload.suite.suiteTitle, payload.suite.jiraId);
    const suiteWithModule: FeatureSuite = {
      ...payload.suite,
      moduleName: resolvedModuleName,
    };

    updateActiveProject((proj) => {
      const currentWs = proj.automationWorkspace ?? createInitialAutomationWorkspace(proj, false);
      const specPath =
        payload.frameworkFiles.find((f) => f.kind === 'spec')?.path ??
        `specs/exploration-${Date.now()}.spec.ts`;

      const fixtureFile = {
        path: `fixtures/${suiteWithModule.suiteTitle
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'exploration'}.data.${payload.dataset.format === 'csv' ? 'csv' : 'json'}`,
        moduleName: suiteWithModule.suiteTitle,
        kind: 'fixture' as const,
        language: (payload.dataset.format === 'csv' ? 'markdown' : 'json') as 'markdown' | 'json',
        content: payload.dataset.formattedOutput,
        linkedTestCaseIds: suiteWithModule.testCases.map((tc) => tc.id),
        updatedAt: now,
      };

      const mergedFiles = mergeAutomationFiles(currentWs.files, [
        ...payload.frameworkFiles,
        fixtureFile,
      ]);

      const nextRuns = payload.runAutomationImmediately
        ? [
            createExplorationAutomationRun(
              suiteWithModule,
              specPath,
              currentWs,
              proj.releaseVersion,
            ),
            ...currentWs.runs,
          ]
        : currentWs.runs;

      const nextFolders = Array.from(
        new Set([...(proj.moduleFolders ?? []), resolvedModuleName]),
      );

      return {
        ...proj,
        updatedAt: now,
        moduleFolders: nextFolders,
        suites: [suiteWithModule, ...proj.suites],
        testDataSets: [payload.dataset, ...(proj.testDataSets ?? [])],
        automationWorkspace: {
          ...currentWs,
          files: mergedFiles,
          recordedFlows: [payload.recordedFlow, ...currentWs.recordedFlows],
          runs: nextRuns,
          lastManualSyncAt: now,
          updatedAt: now,
        },
      };
    });

    setActiveSuiteId(suiteWithModule.id);
    setSelectedCaseId(suiteWithModule.testCases[0]?.id ?? null);

    recordActivity(
      activeProject,
      'automation',
      `Saved exploration suite "${suiteWithModule.suiteTitle}"`,
      `Module: ${resolvedModuleName} · ${suiteWithModule.testCases.length} manual cases · ${payload.dataset.recordCount} synced data records · ${payload.frameworkFiles.length} automation specs${payload.runAutomationImmediately ? ' · executed automated run.' : '.'}`,
    );

    if (payload.runAutomationImmediately) {
      setActiveAutomationTab('runs');
      setActiveView('automation');
    }
  };

  // Module Folder mutations
  const handleCreateModuleFolder = (folderName: string) => {
    const trimmed = folderName.trim();
    if (!trimmed) return;
    const now = new Date().toISOString();
    updateActiveProject((proj) => ({
      ...proj,
      updatedAt: now,
      moduleFolders: Array.from(new Set([...(proj.moduleFolders ?? []), trimmed])),
    }));
  };

  const handleRenameModuleFolder = (oldName: string, newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed || trimmed === oldName) return;
    const now = new Date().toISOString();
    updateActiveProject((proj) => ({
      ...proj,
      updatedAt: now,
      moduleFolders: Array.from(
        new Set([
          ...(proj.moduleFolders ?? []).map((f) => (f === oldName ? trimmed : f)),
          trimmed,
        ]),
      ),
      suites: proj.suites.map((s) =>
        (s.moduleName?.trim() || inferModuleName(s.suiteTitle, s.jiraId)) === oldName
          ? { ...s, moduleName: trimmed, updatedAt: now }
          : s,
      ),
    }));
  };

  const handleDeleteModuleFolder = (folderName: string) => {
    if (folderName === 'General') return;
    const now = new Date().toISOString();
    updateActiveProject((proj) => {
      const hasSuitesInFolder = proj.suites.some(
        (s) => (s.moduleName?.trim() || inferModuleName(s.suiteTitle, s.jiraId)) === folderName,
      );
      const remainingFolders = (proj.moduleFolders ?? []).filter((f) => f !== folderName);
      if (hasSuitesInFolder && !remainingFolders.includes('General')) {
        remainingFolders.push('General');
      }
      return {
        ...proj,
        updatedAt: now,
        moduleFolders: remainingFolders,
        suites: proj.suites.map((s) =>
          (s.moduleName?.trim() || inferModuleName(s.suiteTitle, s.jiraId)) === folderName
            ? { ...s, moduleName: 'General', updatedAt: now }
            : s,
        ),
      };
    });
  };

  const handleMoveSuiteToModule = (suiteId: string, moduleName: string) => {
    const trimmed = moduleName.trim() || 'General';
    const now = new Date().toISOString();
    updateActiveProject((proj) => ({
      ...proj,
      updatedAt: now,
      moduleFolders: Array.from(new Set([...(proj.moduleFolders ?? []), trimmed])),
      suites: proj.suites.map((s) =>
        s.id === suiteId ? { ...s, moduleName: trimmed, updatedAt: now } : s,
      ),
    }));
  };

  const handleUpdateSuiteMeta = (
    suiteId: string,
    patch: { suiteTitle?: string; featureSummary?: string },
  ) => {
    const now = new Date().toISOString();
    updateActiveProject((proj) => {
      const nextTitle = patch.suiteTitle !== undefined ? patch.suiteTitle.trim() : undefined;
      return {
        ...proj,
        updatedAt: now,
        suites: proj.suites.map((s) =>
          s.id !== suiteId
            ? s
            : {
                ...s,
                ...(nextTitle ? { suiteTitle: nextTitle } : {}),
                ...(patch.featureSummary !== undefined
                  ? { featureSummary: patch.featureSummary.trim() }
                  : {}),
                updatedAt: now,
              },
        ),
        testDataSets: nextTitle
          ? proj.testDataSets?.map((ds) =>
              ds.linkedSuiteId === suiteId ? { ...ds, linkedSuiteTitle: nextTitle } : ds,
            )
          : proj.testDataSets,
      };
    });
  };

  const handleDuplicateSuite = (suiteId: string) => {
    const source = activeProject.suites.find((s) => s.id === suiteId);
    if (!source) return;
    const now = new Date().toISOString();
    const newId = `suite-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    const clone: FeatureSuite = {
      ...source,
      id: newId,
      suiteTitle: `${source.suiteTitle} (Copy)`,
      createdAt: now,
      updatedAt: now,
      requirements: source.requirements.map((r) => ({ ...r })),
      assumptions: [...source.assumptions],
      riskAreas: source.riskAreas.map((r) => ({ ...r })),
      testCases: source.testCases.map((tc) => ({
        ...tc,
        requirementIds: [...tc.requirementIds],
        preconditions: [...tc.preconditions],
        steps: [...tc.steps],
        expectedResults: [...tc.expectedResults],
        apiDetails: tc.apiDetails ? { ...tc.apiDetails } : undefined,
      })),
    };
    updateActiveProject((proj) => {
      const idx = proj.suites.findIndex((s) => s.id === suiteId);
      const nextSuites = [...proj.suites];
      nextSuites.splice(idx >= 0 ? idx + 1 : 0, 0, clone);
      return {
        ...proj,
        updatedAt: now,
        suites: nextSuites,
      };
    });
    setActiveSuiteId(newId);
    setSelectedCaseId(null);
    recordActivity(
      activeProject,
      'suite',
      `Duplicated suite "${source.suiteTitle}"`,
      `Created "${clone.suiteTitle}" with ${clone.testCases.length} test cases.`,
    );
  };

  const handleBulkUpdateTestCasesReview = (
    refs: TestCaseRef[],
    reviewStatus: TestCaseReviewStatus,
  ) => {
    if (refs.length === 0) return;
    const now = new Date().toISOString();
    const refKeys = new Set(refs.map((r) => `${r.suiteId}::${r.testCaseId}`));
    updateActiveProject((proj) => ({
      ...proj,
      updatedAt: now,
      suites: proj.suites.map((s) => {
        const hasMatch = s.testCases.some((tc) => refKeys.has(`${s.id}::${tc.id}`));
        if (!hasMatch) return s;
        return {
          ...s,
          updatedAt: now,
          testCases: s.testCases.map((tc) =>
            refKeys.has(`${s.id}::${tc.id}`) ? { ...tc, reviewStatus } : tc,
          ),
        };
      }),
    }));
    recordActivity(
      activeProject,
      'case',
      `Marked ${refs.length} test case${refs.length === 1 ? '' : 's'} as ${reviewStatus}`,
      `Bulk review status update applied in Generated Test Cases.`,
    );
  };

  const handleMoveTestCasesToSuite = (refs: TestCaseRef[], targetSuiteId: string) => {
    if (refs.length === 0) return;
    const movableRefs = refs.filter((r) => r.suiteId !== targetSuiteId);
    if (movableRefs.length === 0) return;
    const now = new Date().toISOString();
    const refKeys = new Set(movableRefs.map((r) => `${r.suiteId}::${r.testCaseId}`));

    let movedCount = 0;
    let targetTitle = '';

    updateActiveProject((proj) => {
      const targetSuite = proj.suites.find((s) => s.id === targetSuiteId);
      if (!targetSuite) return proj;
      targetTitle = targetSuite.suiteTitle;

      const existingIds = new Set(targetSuite.testCases.map((tc) => tc.id));
      let maxNum = targetSuite.testCases.length;
      for (const tc of targetSuite.testCases) {
        const m = tc.id.match(/(\d+)$/);
        if (m) maxNum = Math.max(maxNum, Number(m[1]));
      }

      const movedCases: TestCase[] = [];
      const remapped = new Map<string, { suiteId: string; testCaseId: string }>();

      for (const s of proj.suites) {
        if (s.id === targetSuiteId) continue;
        for (const tc of s.testCases) {
          const key = `${s.id}::${tc.id}`;
          if (!refKeys.has(key)) continue;
          let nextId = tc.id;
          if (existingIds.has(nextId)) {
            maxNum += 1;
            nextId = `TC-${String(maxNum).padStart(3, '0')}`;
          }
          existingIds.add(nextId);
          movedCases.push({ ...tc, id: nextId });
          remapped.set(key, { suiteId: targetSuiteId, testCaseId: nextId });
        }
      }

      if (movedCases.length === 0) return proj;
      movedCount = movedCases.length;

      return {
        ...proj,
        updatedAt: now,
        suites: proj.suites.map((s) => {
          if (s.id === targetSuiteId) {
            return {
              ...s,
              updatedAt: now,
              testCases: [...s.testCases, ...movedCases],
            };
          }
          const filtered = s.testCases.filter((tc) => !refKeys.has(`${s.id}::${tc.id}`));
          if (filtered.length === s.testCases.length) return s;
          return {
            ...s,
            updatedAt: now,
            testCases: filtered,
          };
        }),
        testPlans: proj.testPlans.map((plan) => ({
          ...plan,
          testCaseRefs: plan.testCaseRefs.map((ref) => {
            const next = remapped.get(`${ref.suiteId}::${ref.testCaseId}`);
            return next ?? ref;
          }),
        })),
        testRuns: proj.testRuns.map((run) => ({
          ...run,
          entries: run.entries.map((entry) => {
            const next = remapped.get(`${entry.suiteId}::${entry.testCaseId}`);
            return next
              ? { ...entry, suiteId: next.suiteId, testCaseId: next.testCaseId }
              : entry;
          }),
        })),
      };
    });

    if (movedCount > 0) {
      recordActivity(
        activeProject,
        'case',
        `Moved ${movedCount} test case${movedCount === 1 ? '' : 's'} to "${targetTitle}"`,
        `Updated suite organization and preserved plan/run links.`,
      );
    }
  };

  const handleMoveTestCasesToFolder = (refs: TestCaseRef[], folderName: string) => {
    if (refs.length === 0) return;
    const trimmed = folderName.trim() || 'General';
    const existingTarget = activeProject.suites.find(
      (s) => (s.moduleName?.trim() || inferModuleName(s.suiteTitle, s.jiraId)) === trimmed,
    );
    if (existingTarget) {
      handleMoveTestCasesToSuite(refs, existingTarget.id);
      return;
    }
    // Create a clean suite inside the empty target folder and move the case(s) there
    const now = new Date().toISOString();
    const newSuiteId = `suite-${Date.now()}`;
    const refKeys = new Set(refs.map((r) => `${r.suiteId}::${r.testCaseId}`));
    updateActiveProject((proj) => {
      const movedCases: TestCase[] = [];
      const remapped = new Map<string, { suiteId: string; testCaseId: string }>();
      let seq = 0;
      for (const s of proj.suites) {
        for (const tc of s.testCases) {
          const key = `${s.id}::${tc.id}`;
          if (!refKeys.has(key)) continue;
          seq += 1;
          const nextId = `TC-${String(seq).padStart(3, '0')}`;
          movedCases.push({ ...tc, id: nextId });
          remapped.set(key, { suiteId: newSuiteId, testCaseId: nextId });
        }
      }
      if (movedCases.length === 0) return proj;
      const createdSuite: FeatureSuite = {
        id: newSuiteId,
        suiteTitle: `${trimmed} – Core`,
        moduleName: trimmed,
        featureSummary: `Curated test cases organized under ${trimmed}.`,
        requirement: `Test scenarios organized under ${trimmed}.`,
        depth: 'standard',
        outputStyle: 'hybrid',
        createdAt: now,
        updatedAt: now,
        requirements: [],
        assumptions: [],
        riskAreas: [],
        testCases: movedCases,
      };
      return {
        ...proj,
        updatedAt: now,
        moduleFolders: Array.from(new Set([...(proj.moduleFolders ?? []), trimmed])),
        suites: [
          createdSuite,
          ...proj.suites.map((s) => ({
            ...s,
            testCases: s.testCases.filter((tc) => !refKeys.has(`${s.id}::${tc.id}`)),
          })),
        ],
        testPlans: proj.testPlans.map((plan) => ({
          ...plan,
          testCaseRefs: plan.testCaseRefs.map(
            (ref) => remapped.get(`${ref.suiteId}::${ref.testCaseId}`) ?? ref,
          ),
        })),
        testRuns: proj.testRuns.map((run) => ({
          ...run,
          entries: run.entries.map((entry) => {
            const next = remapped.get(`${entry.suiteId}::${entry.testCaseId}`);
            return next
              ? { ...entry, suiteId: next.suiteId, testCaseId: next.testCaseId }
              : entry;
          }),
        })),
      };
    });
    setActiveSuiteId(newSuiteId);
  };

  const handleDeleteSuite = (suiteId: string) => {
    const now = new Date().toISOString();
    updateActiveProject((proj) => {
      const remainingSuites = proj.suites.filter((s) => s.id !== suiteId);
      if (suiteId === activeSuiteId) {
        setActiveSuiteId(remainingSuites[0]?.id ?? null);
        setSelectedCaseId(null);
      }
      return {
        ...proj,
        updatedAt: now,
        suites: remainingSuites,
        testPlans: proj.testPlans.map((plan) => ({
          ...plan,
          testCaseRefs: plan.testCaseRefs.filter((ref) => ref.suiteId !== suiteId),
        })),
        testRuns: proj.testRuns.map((run) => ({
          ...run,
          entries: run.entries.filter((entry) => entry.suiteId !== suiteId),
        })),
      };
    });
  };

  // Test Case mutations (also syncs linked Automation Studio spec automatically)
  const handleUpdateTestCase = (suiteId: string, updated: TestCase) => {
    const now = new Date().toISOString();
    updateActiveProject((proj) => {
      const nextSuites = proj.suites.map((suite) =>
        suite.id !== suiteId
          ? suite
          : {
              ...suite,
              updatedAt: now,
              testCases: suite.testCases.map((tc) => (tc.id === updated.id ? updated : tc)),
            },
      );
      const changedSuite = nextSuites.find((s) => s.id === suiteId);
      const currentWs = proj.automationWorkspace ?? createInitialAutomationWorkspace(proj, false);
      const linkedDataset = changedSuite?.linkedDatasetId
        ? (proj.testDataSets ?? []).find((d) => d.id === changedSuite.linkedDatasetId)
        : undefined;
      const syncedFiles = changedSuite
        ? mergeAutomationFiles(
            currentWs.files,
            buildSyncedSuiteFrameworkFiles(changedSuite, currentWs.framework, linkedDataset),
          )
        : currentWs.files;

      return {
        ...proj,
        updatedAt: now,
        suites: nextSuites,
        automationWorkspace: {
          ...currentWs,
          files: syncedFiles,
          lastManualSyncAt: now,
          updatedAt: now,
        },
      };
    });
  };

  const handleAddTestCase = (suiteId: string, newCase: TestCase) => {
    const now = new Date().toISOString();
    updateActiveProject((proj) => {
      const nextSuites = proj.suites.map((suite) =>
        suite.id !== suiteId
          ? suite
          : {
              ...suite,
              updatedAt: now,
              testCases: [...suite.testCases, newCase],
            },
      );
      const changedSuite = nextSuites.find((s) => s.id === suiteId);
      const currentWs = proj.automationWorkspace ?? createInitialAutomationWorkspace(proj, false);
      const syncedFiles = changedSuite
        ? mergeAutomationFiles(
            currentWs.files,
            buildSyncedSuiteFrameworkFiles(changedSuite, currentWs.framework),
          )
        : currentWs.files;

      return {
        ...proj,
        updatedAt: now,
        suites: nextSuites,
        automationWorkspace: {
          ...currentWs,
          files: syncedFiles,
          lastManualSyncAt: now,
          updatedAt: now,
        },
      };
    });
    recordActivity(
      activeProject,
      'case',
      `Added manual case ${newCase.id}`,
      `${newCase.title} (${newCase.category}, ${newCase.priority}) · synced to Automation Studio.`,
    );
  };

  const handleDeleteTestCase = (suiteId: string, testCaseId: string) => {
    const now = new Date().toISOString();
    updateActiveProject((proj) => ({
      ...proj,
      updatedAt: now,
      suites: proj.suites.map((suite) =>
        suite.id !== suiteId
          ? suite
          : {
              ...suite,
              updatedAt: now,
              testCases: suite.testCases.filter((tc) => tc.id !== testCaseId),
            },
      ),
      testPlans: proj.testPlans.map((plan) => ({
        ...plan,
        testCaseRefs: plan.testCaseRefs.filter(
          (ref) => !(ref.suiteId === suiteId && ref.testCaseId === testCaseId),
        ),
      })),
      testRuns: proj.testRuns.map((run) => ({
        ...run,
        entries: run.entries.filter(
          (entry) => !(entry.suiteId === suiteId && entry.testCaseId === testCaseId),
        ),
      })),
    }));
  };

  const handleExpandCategory = async (suite: FeatureSuite, category: TestCategory) => {
    setExpandingCategory(category);
    setExpandError(null);
    try {
      const response = await expandCategoryTests({
        requirement: suite.requirement,
        suiteTitle: suite.suiteTitle,
        category,
        existingTitles: suite.testCases.map((tc) => tc.title),
        requirements: suite.requirements.map((r) => ({ id: r.id, title: r.title })),
        apiContext: suite.apiContext,
        count: 3,
      });

      let maxNum = suite.testCases.length;
      for (const tc of suite.testCases) {
        const match = tc.id.match(/(\d+)$/);
        if (match) {
          const parsed = Number(match[1]);
          if (parsed > maxNum) maxNum = parsed;
        }
      }

      const numberedNewCases = response.testCases.map((tc, index) => ({
        ...tc,
        id: `TC-${String(maxNum + index + 1).padStart(3, '0')}`,
      }));

      const now = new Date().toISOString();
      updateActiveProject((proj) => ({
        ...proj,
        updatedAt: now,
        suites: proj.suites.map((s) =>
          s.id !== suite.id
            ? s
            : {
                ...s,
                updatedAt: now,
                testCases: [...s.testCases, ...numberedNewCases],
              },
        ),
      }));

      recordActivity(
        activeProject,
        'case',
        `Expanded ${category} coverage in "${suite.suiteTitle}"`,
        `Added ${numberedNewCases.length} new AI-generated ${category} test cases.`,
      );

      if (numberedNewCases[0]) {
        setSelectedCaseId(numberedNewCases[0].id);
      }
    } catch (err) {
      setExpandError(
        err instanceof Error ? err.message : 'Unable to generate additional test cases.',
      );
    } finally {
      setExpandingCategory(null);
    }
  };

  // Test Plan mutations
  const handleSavePlan = (savedPlan: TestPlan) => {
    const now = new Date().toISOString();
    const exists = activeProject.testPlans.some((p) => p.id === savedPlan.id);
    updateActiveProject((proj) => ({
      ...proj,
      updatedAt: now,
      testPlans: exists
        ? proj.testPlans.map((p) => (p.id === savedPlan.id ? savedPlan : p))
        : [savedPlan, ...proj.testPlans],
    }));
    recordActivity(
      activeProject,
      'plan',
      `${exists ? 'Updated' : 'Created'} test plan ${savedPlan.id}`,
      `${savedPlan.name} (${savedPlan.testCaseRefs.length} cases · ${savedPlan.status}).`,
    );
  };

  const handleSavePlanWithCycles = (savedPlan: TestPlan, spawnedCycles: TestRun[]) => {
    const now = new Date().toISOString();
    updateActiveProject((proj) => ({
      ...proj,
      updatedAt: now,
      testPlans: [savedPlan, ...proj.testPlans],
      testRuns: [...spawnedCycles, ...proj.testRuns],
    }));
    if (spawnedCycles[0]) {
      setActiveRunId(spawnedCycles[0].id);
    }
    recordActivity(
      activeProject,
      'plan',
      `AI planned ${savedPlan.sprintOrMilestone || savedPlan.name}`,
      `Created ${savedPlan.id} with ${spawnedCycles.length} test cycle${spawnedCycles.length === 1 ? '' : 's'} covering ${savedPlan.testCaseRefs.length} test cases.`,
    );
  };

  const handleDeletePlan = (planId: string) => {
    const now = new Date().toISOString();
    updateActiveProject((proj) => ({
      ...proj,
      updatedAt: now,
      testPlans: proj.testPlans.filter((p) => p.id !== planId),
    }));
  };

  // Test Run mutations
  const handleCreateRun = (newRun: TestRun) => {
    const now = new Date().toISOString();
    updateActiveProject((proj) => ({
      ...proj,
      updatedAt: now,
      testRuns: [newRun, ...proj.testRuns],
    }));
    setActiveRunId(newRun.id);
    recordActivity(
      activeProject,
      'run',
      `Started test run ${newRun.id}`,
      `${newRun.name} on ${newRun.environment} (${newRun.buildVersion}) · ${newRun.entries.length} cases.`,
    );
  };

  const handleUpdateRun = (updatedRun: TestRun) => {
    const now = new Date().toISOString();
    const previous = activeProject.testRuns.find((r) => r.id === updatedRun.id);
    updateActiveProject((proj) => ({
      ...proj,
      updatedAt: now,
      testRuns: proj.testRuns.map((r) => (r.id === updatedRun.id ? updatedRun : r)),
    }));
    if (previous && previous.status !== 'Completed' && updatedRun.status === 'Completed') {
      const passCount = updatedRun.entries.filter((e) => e.status === 'Pass').length;
      const failCount = updatedRun.entries.filter((e) => e.status === 'Fail').length;
      recordActivity(
        activeProject,
        'run',
        `Completed test run ${updatedRun.id}`,
        `${updatedRun.name} — ${passCount} Pass, ${failCount} Fail of ${updatedRun.entries.length} cases.`,
      );
    }
  };

  const handleSyncPlaywrightExecution = (payload: {
    run: TestRun;
    automationRun: AutomationRunRecord;
    healEvents: SelfHealEvent[];
    draftedBugs: BugReport[];
    updatedBugs?: BugReport[];
    mergedBugs?: BugReport[];
    summary: string;
  }) => {
    const now = new Date().toISOString();
    updateActiveProject((proj) => {
      const currentWs =
        proj.automationWorkspace ?? createInitialAutomationWorkspace(proj, false);
      const nextBugs = payload.mergedBugs
        ? payload.mergedBugs
        : payload.draftedBugs.length > 0
          ? [...payload.draftedBugs, ...(proj.bugs ?? [])]
          : proj.bugs;
      return {
        ...proj,
        updatedAt: now,
        testRuns: proj.testRuns.map((r) => (r.id === payload.run.id ? payload.run : r)),
        bugs: nextBugs,
        automationWorkspace: {
          ...currentWs,
          runs: [payload.automationRun, ...currentWs.runs],
          healEvents:
            payload.healEvents.length > 0
              ? [...payload.healEvents, ...currentWs.healEvents]
              : currentWs.healEvents,
          lastManualSyncAt: now,
          updatedAt: now,
        },
      };
    });

    const updatedCount = payload.updatedBugs?.length ?? 0;
    const bugDetailParts: string[] = [];
    if (payload.draftedBugs.length > 0) {
      bugDetailParts.push(
        `${payload.draftedBugs.length} bug${payload.draftedBugs.length === 1 ? '' : 's'} drafted`,
      );
    }
    if (updatedCount > 0) {
      bugDetailParts.push(
        `${updatedCount} existing bug${updatedCount === 1 ? '' : 's'} updated`,
      );
    }

    recordActivity(
      activeProject,
      'automation',
      `AI Testing executed ${payload.run.id} (${payload.automationRun.id})`,
      `${payload.automationRun.passed} Pass · ${payload.automationRun.failed} Fail · ${payload.automationRun.healed} Self-Healed${bugDetailParts.length > 0 ? ` · ${bugDetailParts.join(', ')}` : ''}.`,
    );
  };

  const handleDeleteRun = (runId: string) => {
    const now = new Date().toISOString();
    updateActiveProject((proj) => {
      const remaining = proj.testRuns.filter((r) => r.id !== runId);
      if (runId === activeRunId) {
        setActiveRunId(remaining[0]?.id ?? null);
      }
      return {
        ...proj,
        updatedAt: now,
        testRuns: remaining,
      };
    });
  };

  // Bug Report mutations
  const handleSaveBug = (newBug: BugReport) => {
    const now = new Date().toISOString();
    updateActiveProject((proj) => ({
      ...proj,
      updatedAt: now,
      bugs: [newBug, ...(proj.bugs ?? [])],
      testRuns:
        newBug.runId && newBug.suiteId && newBug.testCaseId
          ? proj.testRuns.map((run) =>
              run.id !== newBug.runId
                ? run
                : {
                    ...run,
                    updatedAt: now,
                    entries: run.entries.map((entry) =>
                      entry.suiteId === newBug.suiteId && entry.testCaseId === newBug.testCaseId
                        ? {
                            ...entry,
                            defectId: entry.defectId || newBug.id,
                            linkedBugIds: Array.from(
                              new Set([...(entry.linkedBugIds ?? []), newBug.id]),
                            ),
                          }
                        : entry,
                    ),
                  },
            )
          : proj.testRuns,
    }));
    recordActivity(
      activeProject,
      'bug',
      `Logged ${newBug.id}: ${newBug.title}`,
      `${newBug.severity} / ${newBug.priority} · ${formatExecutionSource(newBug.executionSource)} on ${newBug.environment}${newBug.testCaseId ? ` (${newBug.testCaseId})` : ''}.`,
    );
  };

  const handleUpdateBug = (updatedBug: BugReport) => {
    const now = new Date().toISOString();
    const prev = (activeProject.bugs ?? []).find((b) => b.id === updatedBug.id);
    updateActiveProject((proj) => ({
      ...proj,
      updatedAt: now,
      bugs: (proj.bugs ?? []).map((b) => (b.id === updatedBug.id ? updatedBug : b)),
    }));
    if (prev && prev.status !== updatedBug.status) {
      recordActivity(
        activeProject,
        'bug',
        `Updated ${updatedBug.id} -> ${updatedBug.status}`,
        updatedBug.title,
      );
    }
  };

  const handleDeleteBug = (bugId: string) => {
    const now = new Date().toISOString();
    updateActiveProject((proj) => ({
      ...proj,
      updatedAt: now,
      bugs: (proj.bugs ?? []).filter((b) => b.id !== bugId),
      testRuns: proj.testRuns.map((run) => ({
        ...run,
        entries: run.entries.map((entry) =>
          entry.linkedBugIds?.includes(bugId)
            ? {
                ...entry,
                linkedBugIds: entry.linkedBugIds.filter((id) => id !== bugId),
                defectId: entry.defectId === bugId ? '' : entry.defectId,
              }
            : entry,
        ),
      })),
    }));
    if (selectedBugId === bugId) setSelectedBugId(null);
  };

  const handleOpenBug = (bugId: string) => {
    setSelectedBugId(bugId);
    setActiveView('bugs');
  };

  const handleSaveReleaseBrief = (brief: ReleaseReportBrief) => {
    const now = new Date().toISOString();
    updateActiveProject((proj) => ({
      ...proj,
      updatedAt: now,
      releaseBrief: brief,
    }));
    recordActivity(
      activeProject,
      'report',
      `Generated AI Release Brief (${brief.verdict})`,
      `${brief.scopeLabel} — ${brief.headline}`,
    );
  };

  // Generated Test Datasets mutations
  const handleSaveDataset = (dataset: GeneratedTestDataset) => {
    const now = new Date().toISOString();
    updateActiveProject((proj) => ({
      ...proj,
      updatedAt: now,
      testDataSets: [dataset, ...(proj.testDataSets ?? [])],
    }));
    recordActivity(
      activeProject,
      'data',
      `Generated "${dataset.title}"`,
      `${dataset.recordCount} ${dataset.constraint} records in ${dataset.format.toUpperCase()} format.`,
    );
  };

  const handleDeleteDataset = (datasetId: string) => {
    const now = new Date().toISOString();
    updateActiveProject((proj) => ({
      ...proj,
      updatedAt: now,
      testDataSets: (proj.testDataSets ?? []).filter((d) => d.id !== datasetId),
    }));
  };

  const handleUpdateAppDiscovery = (nextState: ProjectAppDiscoveryState) => {
    const now = new Date().toISOString();
    updateActiveProject((proj) => ({
      ...proj,
      updatedAt: now,
      appDiscovery: nextState,
    }));
  };

  const handleSaveRememberedRuleToTestData = (rule: RememberedDiscoveryRule) => {
    const now = new Date().toISOString();
    updateActiveProject((proj) => ({
      ...proj,
      updatedAt: now,
      testDataSets: upsertRememberedRuleIntoTestData(proj.testDataSets ?? [], rule),
    }));
    recordActivity(
      activeProject,
      'data',
      `Saved discovery rule "${rule.label}"`,
      `Remembered for future Autonomous App Discovery & Playwright MCP runs.`,
    );
  };

  // Suite export
  const handleExportSuite = (format: 'csv' | 'markdown' | 'json') => {
    if (!activeSuite) return;
    const base = slugifyFilename(activeSuite.suiteTitle);
    if (format === 'csv') {
      triggerFileDownload(`${base}.csv`, exportSuiteToCsv(activeSuite), 'text/csv;charset=utf-8');
    } else if (format === 'markdown') {
      triggerFileDownload(
        `${base}.md`,
        exportSuiteToMarkdown(activeSuite),
        'text/markdown;charset=utf-8',
      );
    } else {
      triggerFileDownload(
        `${base}.json`,
        JSON.stringify(activeSuite, null, 2),
        'application/json;charset=utf-8',
      );
    }
    setExportMenuOpen(false);
  };

  const handleRefineRequirement = (suite: FeatureSuite) => {
    setGeneratorSeed({
      key: Date.now(),
      requirement: suite.requirement,
      acceptanceCriteria: suite.acceptanceCriteria || '',
      apiContext: suite.apiContext || '',
      moduleName: suite.moduleName || '',
      jiraId: suite.jiraId || '',
      prReference: suite.prReference || '',
    });
    setGenerateError(null);
    setActiveGeneratorTab('specs');
    setActiveView('generator');
  };

  const handleOpenGeneratorForModule = (moduleName?: string) => {
    setGeneratorSeed({
      key: Date.now(),
      requirement: '',
      acceptanceCriteria: '',
      apiContext: '',
      moduleName: moduleName || '',
      jiraId: '',
      prReference: '',
    });
    setGenerateError(null);
    setActiveGeneratorTab('specs');
    setActiveView('generator');
  };

  // Requirement mutations (Requirements & Specs repository)
  const handleAddRequirement = (req: ProjectRequirement) => {
    const now = new Date().toISOString();
    const resolvedModule = req.moduleName?.trim() || 'General';
    updateActiveProject((proj) => ({
      ...proj,
      updatedAt: now,
      moduleFolders: Array.from(new Set([...(proj.moduleFolders ?? []), resolvedModule])),
      customRequirements: [req, ...(proj.customRequirements ?? [])],
    }));
    recordActivity(
      activeProject,
      'suite',
      `Added requirement ${req.id}: ${req.title}`,
      `${resolvedModule} · ${req.priority}${req.sourceRef ? ` · ${req.sourceRef}` : ''}.`,
    );
  };

  const handleAddRequirementsBatch = (
    reqs: ProjectRequirement[],
    options?: {
      alsoGenerateTestCases?: boolean;
      destinationModule?: string;
      sourceLabel?: string;
    },
  ) => {
    if (reqs.length === 0) return;
    const now = new Date().toISOString();
    const newModules = reqs.map((r) => r.moduleName?.trim() || 'General');
    if (options?.destinationModule?.trim()) {
      newModules.push(options.destinationModule.trim());
    }

    updateActiveProject((proj) => ({
      ...proj,
      updatedAt: now,
      moduleFolders: Array.from(new Set([...(proj.moduleFolders ?? []), ...newModules])),
      customRequirements: [...reqs, ...(proj.customRequirements ?? [])],
    }));

    recordActivity(
      activeProject,
      'suite',
      `${options?.sourceLabel || 'Imported'} ${reqs.length} draft requirement${reqs.length === 1 ? '' : 's'}`,
      `${reqs.map((r) => r.id).join(', ')} saved to Requirements & Specs.`,
    );

    if (options?.alsoGenerateTestCases) {
      const targetModule =
        options.destinationModule?.trim() || reqs[0]?.moduleName?.trim() || 'General';
      const combinedRequirement = reqs
        .map((r) => `[${r.id}] ${r.title}\n${r.description}`.trim())
        .join('\n\n');
      const combinedCriteria = reqs
        .map((r) =>
          r.acceptanceCriteria ? `${r.id} (${r.title}):\n${r.acceptanceCriteria}` : '',
        )
        .filter(Boolean)
        .join('\n\n');
      const firstUrl = reqs.find((r) => r.sourceUrl)?.sourceUrl || '';

      setGeneratorSeed({
        key: Date.now(),
        requirement: combinedRequirement,
        acceptanceCriteria: combinedCriteria,
        apiContext: '',
        moduleName: targetModule,
        jiraId: '',
        prReference: firstUrl,
      });
      setGenerateError(null);
      setActiveGeneratorTab('specs');
      setActiveView('generator');

      void handleGenerateSuite(
        {
          requirement: combinedRequirement,
          acceptanceCriteria: combinedCriteria || undefined,
          moduleName: targetModule,
          prReference: firstUrl || undefined,
          includeSyncedTestData: true,
          categories: ['positive', 'negative', 'boundary', 'api', 'security'],
          depth: 'standard',
          outputStyle: 'hybrid',
          projectName: activeProject.name,
        },
        reqs.map((r) => r.id),
      );
    }
  };

  const handleUpdateSuiteRequirement = (suiteId: string, updatedReq: RequirementItem) => {
    const now = new Date().toISOString();
    updateActiveProject((proj) => ({
      ...proj,
      updatedAt: now,
      suites: proj.suites.map((suite) =>
        suite.id !== suiteId
          ? suite
          : {
              ...suite,
              updatedAt: now,
              requirements: suite.requirements.map((r) =>
                r.id === updatedReq.id ? updatedReq : r,
              ),
            },
      ),
    }));
  };

  const handleUpdateCustomRequirement = (updatedReq: ProjectRequirement) => {
    const now = new Date().toISOString();
    const resolvedModule = updatedReq.moduleName?.trim() || 'General';
    updateActiveProject((proj) => ({
      ...proj,
      updatedAt: now,
      moduleFolders: Array.from(new Set([...(proj.moduleFolders ?? []), resolvedModule])),
      customRequirements: (proj.customRequirements ?? []).map((r) =>
        r.id === updatedReq.id ? updatedReq : r,
      ),
    }));
  };

  const handleDeleteCustomRequirement = (reqId: string) => {
    const now = new Date().toISOString();
    updateActiveProject((proj) => ({
      ...proj,
      updatedAt: now,
      customRequirements: (proj.customRequirements ?? []).filter((r) => r.id !== reqId),
      suites: proj.suites.map((suite) => ({
        ...suite,
        requirements: suite.requirements.filter((r) => r.id !== reqId),
        testCases: suite.testCases.map((tc) => ({
          ...tc,
          requirementIds: tc.requirementIds.filter((id) => id !== reqId),
        })),
      })),
      appDiscovery: proj.appDiscovery
        ? {
            ...proj.appDiscovery,
            flows: proj.appDiscovery.flows.map((flow) =>
              flow.promotedRequirementId === reqId
                ? { ...flow, promotedRequirementId: undefined }
                : flow,
            ),
          }
        : proj.appDiscovery,
    }));
  };

  const handleGenerateCasesForRequirement = (payload: GenerateFromRequirementPayload) => {
    const requirementText =
      payload.requirement.trim() || `${payload.requirementId}: ${payload.title}`;
    setGeneratorSeed({
      key: Date.now(),
      requirement: requirementText,
      acceptanceCriteria: payload.acceptanceCriteria || '',
      apiContext: '',
      moduleName: payload.moduleName || '',
      jiraId: payload.jiraId || '',
      prReference: payload.prReference || '',
    });
    setGenerateError(null);
    setActiveGeneratorTab('specs');
    setActiveView('generator');
  };

  const handleOpenExplorationWithSeed = (seed?: ExplorationSeed | null) => {
    setExplorationSeed({ key: Date.now(), seed: seed ?? null });
    setActiveGeneratorTab('explore');
    setActiveView('generator');
  };

  const handleOpenAppDiscovery = (openSetup = false, tab: DiscoveryNavTab = 'map') => {
    setActiveDiscoveryTab(tab);
    if (openSetup) {
      setDiscoveryOpenSetup(true);
    }
    setActiveView('discovery');
  };

  // Closed-loop Self-Healing sync: updates single Locator Registry in AI Discovery + any referencing Smart Design test steps
  const handleSyncSelfHealToRegistry = (event: SelfHealEvent) => {
    const now = new Date().toISOString();
    let updatedLocators = 0;
    let updatedCases = 0;

    updateActiveProject((proj) => {
      const currentDiscovery = proj.appDiscovery;
      const nextPages = currentDiscovery
        ? currentDiscovery.pages.map((page) => {
            let pageTouched = false;
            const nextLocators = page.locators.map((loc) => {
              const matchesBroken =
                Boolean(event.brokenSelector) &&
                (loc.selector === event.brokenSelector ||
                  loc.selector.includes(event.brokenSelector));
              if (!matchesBroken) return loc;
              pageTouched = true;
              updatedLocators += 1;
              return {
                ...loc,
                previousSelector: loc.selector,
                selector: event.healedSelector,
                verificationStatus: 'Verified' as const,
                lastHealedAt: now,
              };
            });
            return pageTouched ? { ...page, locators: nextLocators } : page;
          })
        : undefined;

      const nextSuites = proj.suites.map((suite) => {
        let suiteTouched = false;
        const nextCases = suite.testCases.map((tc) => {
          const hasBrokenInSteps =
            Boolean(event.brokenSelector) &&
            tc.steps.some((step) => step.includes(event.brokenSelector));
          if (!hasBrokenInSteps) return tc;
          suiteTouched = true;
          updatedCases += 1;
          return {
            ...tc,
            steps: tc.steps.map((step) =>
              step.split(event.brokenSelector).join(event.healedSelector),
            ),
          };
        });
        return suiteTouched ? { ...suite, testCases: nextCases, updatedAt: now } : suite;
      });

      return {
        ...proj,
        suites: nextSuites,
        appDiscovery:
          currentDiscovery && nextPages
            ? { ...currentDiscovery, pages: nextPages }
            : currentDiscovery,
      };
    });

    return { updatedLocators, updatedCases };
  };

  const breadcrumbLeaf: Record<WorkspaceView, string> = {
    dashboard: 'QA & Management Dashboard',
    discovery:
      activeDiscoveryTab === 'live'
        ? 'Explore System / Guided Live Explore'
        : activeDiscoveryTab === 'repo'
          ? 'Explore System / Connect Git Repo'
          : activeDiscoveryTab === 'locators'
            ? 'Explore System / Locators'
            : 'Explore System / App Map & Flows',
    generator:
      activeGeneratorTab === 'explore'
        ? 'AI Test Generator / Play, Explore & Generate'
        : 'AI Test Generator',
    requirements: 'Explore System / Requirements',
    cases: activeSuite
      ? `Agentic QA Workspace / AI Test Cases / ${activeSuite.suiteTitle}`
      : 'Agentic QA Workspace / AI Test Cases',
    sprints: 'Agentic QA Workspace / Sprint & Milestone Planning',
    plans: 'Agentic QA Workspace / Test Plans',
    cycles: 'Agentic QA Workspace / Test Cycles',
    runs: 'Agentic QA Workspace / Test Runs',
    bugs: 'Bug Reporting',
    reports: 'Agentic QA Workspace / QA Reports',
    traceability: 'Agentic QA Workspace / Traceability (RTM)',
    testdata: 'Agentic QA Workspace / Test Data',
    automation: `Automation Studio / ${AUTOMATION_TAB_LABELS[activeAutomationTab]}`,
  };

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-slate-50 text-slate-900">
      <Sidebar
        projects={projects}
        activeProject={activeProject}
        activeView={activeView}
        activeDiscoveryTab={activeDiscoveryTab}
        activeAutomationTab={activeAutomationTab}
        onSelectProject={handleSelectProject}
        onOpenCreateProject={() => setProjectModalState({ open: true, editing: null })}
        onOpenEditProject={() => setProjectModalState({ open: true, editing: activeProject })}
        onDeleteProject={handleDeleteProject}
        onSelectView={(view) => {
          if (view === 'generator') {
            handleOpenGeneratorForModule();
            return;
          }
          setActiveView(view);
        }}
        onSelectDiscoveryTab={(tab) => {
          setActiveDiscoveryTab(tab);
          setActiveView('discovery');
        }}
        onSelectAutomationTab={(tab) => {
          setActiveAutomationTab(tab);
          setActiveView('automation');
        }}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top Bar Contract: Breadcrumb trail left, 1 contextual action right */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5 text-sm">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            >
              <Menu className="h-4 w-4" />
            </button>

            <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-xs sm:text-sm">
              {activeView === 'dashboard' ? (
                <span className="truncate font-medium text-slate-900">
                  {breadcrumbLeaf.dashboard}
                </span>
              ) : (
                <>
                  <span className="hidden sm:inline font-mono text-xs text-slate-500 whitespace-nowrap shrink-0">
                    {activeProject.key}
                  </span>
                  <span aria-hidden="true" className="hidden sm:inline text-slate-300">
                    /
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveView('cases')}
                    className="max-w-[160px] sm:max-w-[240px] truncate text-slate-600 hover:text-slate-900"
                  >
                    {activeProject.name}
                  </button>
                  <span aria-hidden="true" className="text-slate-300">
                    /
                  </span>
                  <span className="max-w-[200px] sm:max-w-[300px] truncate font-medium text-slate-900">
                    {breadcrumbLeaf[activeView]}
                  </span>
                </>
              )}
            </nav>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {activeView === 'cases' && activeSuite && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setExportMenuOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Export Suite</span>
                  <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                </button>

                {exportMenuOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-20"
                      onClick={() => setExportMenuOpen(false)}
                      aria-hidden="true"
                    />
                    <div className="absolute right-0 z-30 mt-1.5 w-52 rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
                      <button
                        type="button"
                        onClick={() => handleExportSuite('csv')}
                        className="flex w-full flex-col px-3.5 py-2 text-left hover:bg-slate-50"
                      >
                        <span className="text-xs font-medium text-slate-900">Export CSV</span>
                        <span className="text-[11px] text-slate-500">
                          Jira, TestRail & Excel ready
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportSuite('markdown')}
                        className="flex w-full flex-col px-3.5 py-2 text-left hover:bg-slate-50"
                      >
                        <span className="text-xs font-medium text-slate-900">Export Markdown</span>
                        <span className="text-[11px] text-slate-500">
                          Docs, Confluence & Notion
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportSuite('json')}
                        className="flex w-full flex-col px-3.5 py-2 text-left hover:bg-slate-50"
                      >
                        <span className="text-xs font-medium text-slate-900">Export JSON</span>
                        <span className="text-[11px] text-slate-500">
                          Structured suite backup
                        </span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {activeView !== 'cases' && activeView !== 'dashboard' && activeProject.suites.length > 0 && (
              <button
                type="button"
                onClick={() => setActiveView('cases')}
                className="inline-flex items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                AI Test Cases
              </button>
            )}
          </div>
        </header>

        {/* Active Viewport */}
        <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {activeView === 'dashboard' && (
            <DashboardView
              projects={projects}
              activeProjectId={activeProject.id}
              activities={activities}
              onOpenProject={handleSelectProject}
              onOpenProjectRun={handleOpenProjectRun}
              onOpenProjectAutomation={handleOpenProjectAutomation}
              onOpenProjectReports={handleOpenProjectReports}
              onOpenProjectBugs={handleOpenProjectBugs}
              onOpenCreateProject={() => setProjectModalState({ open: true, editing: null })}
              onOpenTestDataGenerator={() => setActiveView('testdata')}
              onOpenRequirements={() => setActiveView('requirements')}
              onOpenTraceability={() => setActiveView('traceability')}
            />
          )}

          {activeView === 'discovery' && (
            <AppDiscoveryView
              key={activeProject.id}
              project={activeProject}
              activeTab={activeDiscoveryTab}
              onChangeTab={setActiveDiscoveryTab}
              initialOpenSetup={discoveryOpenSetup}
              onConsumeInitialSetup={() => setDiscoveryOpenSetup(false)}
              onUpdateAppDiscovery={handleUpdateAppDiscovery}
              onSaveRememberedRuleToTestData={handleSaveRememberedRuleToTestData}
              onSaveTestDataSet={handleSaveDataset}
              onPromoteRequirements={(reqs, options) =>
                handleAddRequirementsBatch(reqs, {
                  alsoGenerateTestCases: options?.alsoGenerateTestCases ?? false,
                  sourceLabel: options?.sourceLabel ?? 'Explore System',
                })
              }
              onOpenProjectEnvironments={() =>
                setProjectModalState({
                  open: true,
                  editing: activeProject,
                  expandEnvironments: true,
                  returnToDiscover: true,
                })
              }
              onJumpToRequirements={() => setActiveView('requirements')}
              onJumpToCases={() => setActiveView('cases')}
              onJumpToTestData={() => setActiveView('testdata')}
              onOpenAutomationStudio={() => {
                setActiveAutomationTab('framework');
                setActiveView('automation');
              }}
              onOpenFlowInExplore={(flow: DiscoveredAppFlow, baseUrl: string) =>
                handleOpenExplorationWithSeed({
                  featureName: flow.title,
                  goal: flow.description,
                  prReference: baseUrl
                    ? `${baseUrl.replace(/\/$/, '')}${flow.startRoute === '/' ? '' : flow.startRoute}`
                    : flow.startRoute,
                })
              }
            />
          )}

          {activeView === 'generator' && (
            <div className="flex-1 overflow-y-auto">
              <GeneratorView
                key={`${activeProject.id}-${generatorSeed.key}`}
                project={activeProject}
                activeTab={activeGeneratorTab}
                onChangeTab={setActiveGeneratorTab}
                initialRequirement={generatorSeed.requirement}
                initialAcceptanceCriteria={generatorSeed.acceptanceCriteria}
                initialApiContext={generatorSeed.apiContext}
                initialModuleName={generatorSeed.moduleName}
                initialJiraId={generatorSeed.jiraId}
                initialPrReference={generatorSeed.prReference}
                isGenerating={isGenerating}
                errorMessage={generateError}
                onGenerate={handleGenerateSuite}
                explorationSeedKey={explorationSeed.key}
                initialExplorationSeed={explorationSeed.seed}
                onSaveExplorationPackage={handleSaveExplorationPackage}
                onUpdateAppDiscovery={handleUpdateAppDiscovery}
                onSaveRememberedRuleToTestData={handleSaveRememberedRuleToTestData}
                onPromoteRequirements={handleAddRequirementsBatch}
                onOpenAppDiscovery={handleOpenAppDiscovery}
                onOpenProjectEnvironments={() =>
                  setProjectModalState({
                    open: true,
                    editing: activeProject,
                    expandEnvironments: true,
                  })
                }
                onJumpToView={(view) => {
                  if (view === 'automation') {
                    setActiveAutomationTab('framework');
                  }
                  setActiveView(view);
                }}
                onCancel={
                  activeProject.suites.length > 0 ? () => setActiveView('cases') : undefined
                }
              />
            </div>
          )}

          {activeView === 'requirements' && (
            <RequirementsView
              key={activeProject.id}
              project={activeProject}
              onAddRequirement={handleAddRequirement}
              onAddRequirementsBatch={handleAddRequirementsBatch}
              onUpdateSuiteRequirement={handleUpdateSuiteRequirement}
              onUpdateCustomRequirement={handleUpdateCustomRequirement}
              onDeleteCustomRequirement={handleDeleteCustomRequirement}
              onGenerateCasesForRequirement={handleGenerateCasesForRequirement}
              onJumpToTestCase={(suiteId, testCaseId) => {
                setActiveSuiteId(suiteId);
                setSelectedCaseId(testCaseId);
                setActiveView('cases');
              }}
              onOpenAppDiscovery={handleOpenAppDiscovery}
            />
          )}

          {activeView === 'cases' && (
            <TestMatrixView
              project={activeProject}
              suite={activeSuite}
              selectedCaseId={selectedCaseId}
              onSelectSuite={(suiteId) => {
                setActiveSuiteId(suiteId);
                setSelectedCaseId(null);
              }}
              onUpdateSuiteMeta={handleUpdateSuiteMeta}
              onDuplicateSuite={handleDuplicateSuite}
              onDeleteSuite={handleDeleteSuite}
              onCreateModuleFolder={handleCreateModuleFolder}
              onRenameModuleFolder={handleRenameModuleFolder}
              onDeleteModuleFolder={handleDeleteModuleFolder}
              onMoveSuiteToModule={handleMoveSuiteToModule}
              onBulkUpdateTestCasesReview={handleBulkUpdateTestCasesReview}
              onMoveTestCasesToSuite={handleMoveTestCasesToSuite}
              onMoveTestCasesToFolder={handleMoveTestCasesToFolder}
              onSelectCase={setSelectedCaseId}
              onUpdateTestCase={handleUpdateTestCase}
              onAddTestCase={handleAddTestCase}
              onDeleteTestCase={handleDeleteTestCase}
              onExpandCategory={handleExpandCategory}
              expandingCategory={expandingCategory}
              expandError={expandError}
              onClearExpandError={() => setExpandError(null)}
              onRefineRequirement={handleRefineRequirement}
              onOpenGenerator={handleOpenGeneratorForModule}
              onOpenExploration={(suiteToExplore) =>
                handleOpenExplorationWithSeed(
                  suiteToExplore
                    ? {
                        featureName: suiteToExplore.suiteTitle,
                        jiraId: suiteToExplore.jiraId,
                        prReference: suiteToExplore.prReference,
                        goal: suiteToExplore.requirement,
                      }
                    : null,
                )
              }
              onOpenSyncedData={() => setActiveView('testdata')}
              onOpenAppDiscovery={() => handleOpenAppDiscovery(false)}
              onOpenRuns={() => setActiveView('runs')}
              onOpenAutomation={() => {
                setActiveAutomationTab('framework');
                setActiveView('automation');
              }}
              onCreatePlanFromSuite={(suite) => {
                setPlanDraftSeed({
                  key: Date.now(),
                  refs: suite.testCases.map((tc) => ({
                    suiteId: suite.id,
                    testCaseId: tc.id,
                  })),
                  name: `${suite.suiteTitle} — Test Plan`,
                });
                setActiveView('plans');
              }}
              onStartRunFromSuite={(suite) => {
                setRunDraftSeed({
                  key: Date.now(),
                  plan: null,
                  refs: suite.testCases.map((tc) => ({
                    suiteId: suite.id,
                    testCaseId: tc.id,
                  })),
                  name: `${suite.suiteTitle} — Test Cycle`,
                });
                setActiveView('runs');
              }}
              onCreatePlanFromRefs={(refs, defaultName) => {
                setPlanDraftSeed({
                  key: Date.now(),
                  refs,
                  name: defaultName,
                });
                setActiveView('plans');
              }}
              onStartRunFromRefs={(refs, defaultName) => {
                setRunDraftSeed({
                  key: Date.now(),
                  plan: null,
                  refs,
                  name: defaultName,
                });
                setActiveView('runs');
              }}
            />
          )}

          {activeView === 'sprints' && (
            <SprintPlanningView
              key={activeProject.id}
              project={activeProject}
              onSavePlanWithCycles={handleSavePlanWithCycles}
              onOpenPlan={(planId) => {
                setSelectedPlanId(planId);
                setActiveView('plans');
              }}
              onOpenPlans={() => setActiveView('plans')}
              onOpenCyclesForSprint={(sprintName) => {
                setCycleSprintFilter(sprintName);
                setActiveView('cycles');
              }}
              onOpenRun={(runId) => {
                setActiveRunId(runId);
                setActiveView('runs');
              }}
              onOpenReports={() => setActiveView('reports')}
              onOpenGenerator={() => setActiveView('generator')}
            />
          )}

          {activeView === 'plans' && (
            <TestPlansView
              key={`${activeProject.id}-${planDraftSeed.key}-${selectedPlanId ?? 'default'}`}
              project={activeProject}
              initialSelectedPlanId={selectedPlanId}
              initialModalRefs={planDraftSeed.refs}
              initialModalName={planDraftSeed.name}
              onClearInitialModal={() =>
                setPlanDraftSeed((prev) => ({ ...prev, refs: null, name: '' }))
              }
              onSavePlan={handleSavePlan}
              onSavePlanWithCycles={handleSavePlanWithCycles}
              onDeletePlan={handleDeletePlan}
              onStartRunFromPlan={(plan) => {
                setRunDraftSeed({
                  key: Date.now(),
                  plan,
                  refs: null,
                  name: `${plan.name} — Run`,
                  openCreate: true,
                });
                setActiveView('runs');
              }}
              onOpenRun={(runId) => {
                setActiveRunId(runId);
                setActiveView('runs');
              }}
              onOpenGenerator={() => setActiveView('generator')}
            />
          )}

          {activeView === 'cycles' && (
            <TestCyclesView
              key={`${activeProject.id}-${cycleSprintFilter ?? 'all'}`}
              project={activeProject}
              initialSprintFilter={cycleSprintFilter}
              onClearInitialSprintFilter={() => setCycleSprintFilter(null)}
              onOpenRun={(runId) => {
                setActiveRunId(runId);
                setActiveView('runs');
              }}
              onCreateNewCycle={() => {
                setRunDraftSeed({
                  key: Date.now(),
                  plan: null,
                  refs: null,
                  name: `${activeProject.releaseVersion} Test Cycle`,
                  openCreate: true,
                });
                setActiveView('runs');
              }}
              onUpdateRun={handleUpdateRun}
              onDeleteRun={handleDeleteRun}
              onSavePlanWithCycles={handleSavePlanWithCycles}
              onOpenGenerator={() => setActiveView('generator')}
            />
          )}

          {activeView === 'runs' && (
            <TestRunsView
              key={`${activeProject.id}-${runDraftSeed.key}`}
              project={activeProject}
              activeRunId={activeRunId}
              onSelectRun={setActiveRunId}
              initialCreateFromPlan={runDraftSeed.plan}
              initialCreateRefs={runDraftSeed.refs}
              initialCreateName={runDraftSeed.name}
              initialOpenCreate={runDraftSeed.openCreate}
              onClearInitialCreate={() =>
                setRunDraftSeed((prev) => ({
                  ...prev,
                  plan: null,
                  refs: null,
                  name: '',
                  openCreate: false,
                }))
              }
              onCreateRun={handleCreateRun}
              onUpdateRun={handleUpdateRun}
              onDeleteRun={handleDeleteRun}
              onCreateBug={handleSaveBug}
              onOpenBug={handleOpenBug}
              onOpenCycles={() => setActiveView('cycles')}
              onSyncPlaywrightExecution={handleSyncPlaywrightExecution}
              onOpenAppDiscovery={handleOpenAppDiscovery}
              onOpenGenerator={() => setActiveView('generator')}
            />
          )}

          {activeView === 'bugs' && (
            <BugTrackerView
              key={`${activeProject.id}-${selectedBugId ?? 'all'}`}
              project={activeProject}
              initialSelectedBugId={selectedBugId}
              onSaveBug={handleSaveBug}
              onUpdateBug={handleUpdateBug}
              onDeleteBug={handleDeleteBug}
              onOpenRun={(runId) => {
                setActiveRunId(runId);
                setActiveView('runs');
              }}
              onOpenTestCase={(suiteId, testCaseId) => {
                setActiveSuiteId(suiteId);
                setSelectedCaseId(testCaseId);
                setActiveView('cases');
              }}
              onOpenRequirement={() => {
                setActiveView('traceability');
              }}
            />
          )}

          {activeView === 'reports' && (
            <ReportsView
              key={activeProject.id}
              project={activeProject}
              onSaveReleaseBrief={handleSaveReleaseBrief}
              onOpenRun={(runId) => {
                setActiveRunId(runId);
                setActiveView('runs');
              }}
              onOpenBug={handleOpenBug}
              onOpenPlans={() => setActiveView('plans')}
            />
          )}

          {activeView === 'traceability' && (
            <TraceabilityView
              project={activeProject}
              onJumpToTestCase={(suiteId, testCaseId) => {
                setActiveSuiteId(suiteId);
                setSelectedCaseId(testCaseId);
                setActiveView('cases');
              }}
              onCreatePlanFromRefs={(refs, defaultName) => {
                setPlanDraftSeed({
                  key: Date.now(),
                  refs,
                  name: defaultName,
                });
                setActiveView('plans');
              }}
              onGenerateCasesForRequirement={handleGenerateCasesForRequirement}
              onOpenGenerator={() => setActiveView('generator')}
            />
          )}

          {activeView === 'testdata' && (
            <TestDataGeneratorView
              key={activeProject.id}
              project={activeProject}
              onSaveDataset={handleSaveDataset}
              onDeleteDataset={handleDeleteDataset}
              onJumpToTestCase={(suiteId, testCaseId) => {
                setActiveSuiteId(suiteId);
                setSelectedCaseId(testCaseId);
                setActiveView('cases');
              }}
            />
          )}

          {activeView === 'automation' && (
            <AutomationStudioView
              key={activeProject.id}
              project={activeProject}
              activeTab={activeAutomationTab}
              onChangeTab={setActiveAutomationTab}
              onUpdateWorkspace={handleUpdateAutomationWorkspace}
              onUpdateManualTestCase={(suiteId, updated) => {
                handleUpdateTestCase(suiteId, updated);
                recordActivity(
                  activeProject,
                  'case',
                  `Updated ${updated.id} from recorded flow`,
                  `${updated.title} (${updated.steps.length} steps synced).`,
                );
              }}
              onRecordAutomationActivity={(title, detail) =>
                recordActivity(activeProject, 'automation', title, detail)
              }
              onSyncSelfHealToRegistry={handleSyncSelfHealToRegistry}
              onOpenDiscoveryLocators={() => handleOpenAppDiscovery(false, 'locators')}
              onOpenExploration={() => handleOpenExplorationWithSeed(null)}
            />
          )}
        </main>
      </div>

      {projectModalState.open && (
        <ProjectModal
          existingProjects={projects}
          existingProject={projectModalState.editing}
          initialExpandEnvironments={projectModalState.expandEnvironments}
          onSave={handleSaveProject}
          onResetDemo={
            projectModalState.editing?.isDemo ? handleResetDemoProject : undefined
          }
          onClose={() => setProjectModalState({ open: false, editing: null })}
        />
      )}
    </div>
  );
}

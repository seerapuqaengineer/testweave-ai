import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useSearchParams,
} from 'react-router-dom';
import {
  ChevronDown,
  Download,
  FolderKanban,
  Loader2,
  Lock,
  Menu,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { AccessDeniedView, EmptyWorkspaceView } from './components/AccessDeniedView';
import { AppDiscoveryView } from './components/AppDiscoveryView';
import {
  EmailVerifiedPage,
  ForgotPasswordPage,
  LoginPage,
  ResetPasswordPage,
  SignupPage,
} from './components/AuthPages';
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
import { InviteAcceptPage } from './components/InviteAcceptPage';
import { KnowledgeBaseView } from './components/KnowledgeBaseView';
import { ProjectModal, type ProjectSavePayload } from './components/ProjectModal';
import { ReportsView } from './components/ReportsView';
import {
  RequirementsView,
  type GenerateFromRequirementPayload,
} from './components/RequirementsView';
import { SettingsView } from './components/SettingsView';
import { Sidebar, type DiscoveryNavTab, type WorkspaceView } from './components/Sidebar';
import { SprintPlanningView } from './components/SprintPlanningView';
import { TestCyclesView } from './components/TestCyclesView';
import { TestDataGeneratorView } from './components/TestDataGeneratorView';
import { TestMatrixView } from './components/TestMatrixView';
import { TestPlansView } from './components/TestPlansView';
import { TestRunsView } from './components/TestRunsView';
import { TraceabilityView } from './components/TraceabilityView';
import { useAuth } from './context/AuthContext';
import { expandCategoryTests, generateTestSuite } from './services/qaAgentApi';
import {
  createProjectInStore,
  deleteProjectInStore,
  fetchAccessibleProjects,
  persistProjectInStore,
  resetDemoProjectInStore,
  verifyProjectAccess,
} from './services/workspaceBackend';
import type { ProjectWithRole, UserProfile } from './types/auth';
import {
  formatExecutionSource,
  inferModuleName,
  type ActivityEvent,
  type AutomationRunRecord,
  type BugReport,
  type BugStatus,
  type DiscoveredApiEndpoint,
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
import { compilePlaywrightProject } from './utils/playwrightCompiler';
import { addCaseToProject, type QaCaseDraft, addCaseResults, addReviewSelection, caseRun, type QaReviewSelection } from './utils/qaBrowserCase';
import { queueQaCases, takeQaCaseResults, useQaCaseResults, type QaBrowserPage } from './services/qaBrowserStore';
import {
  applyProjectEnvironmentSeed,
  buildSyncedSuiteFrameworkFiles,
  createDefaultDemoEnvironment,
  createExplorationAutomationRun,
  createInitialAutomationWorkspace,
  deriveEnvironmentUrlsFromWorkspace,
  mergeAutomationFiles,
} from './utils/automationWorkspace';
import {
  exportSuiteToCsv,
  exportSuiteToMarkdown,
  slugifyFilename,
  triggerFileDownload,
} from './utils/exportSuite';
import { formatKnowledgeBaseContext } from './utils/knowledgeBasePrompt';
import { migrateProjectToV2 } from './utils/migrateProject';

const VIEW_TO_SLUG: Record<WorkspaceView, string> = {
  dashboard: 'dashboard',
  discovery: 'explore',
  knowledge: 'knowledge-base',
  requirements: 'requirements',
  generator: 'generator',
  cases: 'test-cases',
  testdata: 'test-data',
  sprints: 'sprints',
  plans: 'test-plans',
  cycles: 'test-cycles',
  runs: 'test-runs',
  traceability: 'rtm',
  reports: 'reports',
  bugs: 'bugs',
  automation: 'automation',
};

const SLUG_TO_VIEW: Record<string, WorkspaceView> = {
  dashboard: 'dashboard',
  explore: 'discovery',
  'knowledge-base': 'knowledge',
  requirements: 'requirements',
  generator: 'generator',
  'test-cases': 'cases',
  'test-data': 'testdata',
  sprints: 'sprints',
  'test-plans': 'plans',
  'test-cycles': 'cycles',
  'test-runs': 'runs',
  rtm: 'traceability',
  reports: 'reports',
  bugs: 'bugs',
  automation: 'automation',
};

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

function hydrateProjectAutomation(project: QAProject): QAProject {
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
  const normalizedProject: QAProject = {
    ...project,
    suites: normalizedSuites,
    moduleFolders: mergedFolders,
    ...(normalizedBugs ? { bugs: normalizedBugs } : {}),
  };

  if (!normalizedProject.automationWorkspace) {
    return {
      ...normalizedProject,
      automationWorkspace: createInitialAutomationWorkspace(normalizedProject, false),
    };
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

function FullScreenLoading({ label }: { label: string }) {
  return (
    <div className="flex h-screen w-screen items-center justify-center bg-slate-50">
      <div className="flex items-center gap-2.5 text-sm font-medium text-slate-600">
        <Loader2 className="h-4 w-4 animate-spin text-blue-700" />
        <span>{label}</span>
      </div>
    </div>
  );
}

export default function App() {
  const { user, isAuthReady, signOut } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const [projectsWithRoles, setProjectsWithRoles] = useState<ProjectWithRole[]>([]);
  const [projectsLoaded, setProjectsLoaded] = useState(false);

  const loadUserProjects = useCallback(async (uid: string) => {
    setProjectsLoaded(false);
    try {
      const items = await fetchAccessibleProjects(uid);
      setProjectsWithRoles(
        items.map((item) => ({
          ...item,
          project: hydrateProjectAutomation(item.project),
        })),
      );
    } catch (err) {
      console.error('Failed to load workspace projects:', err);
      setProjectsWithRoles([]);
    } finally {
      setProjectsLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!isAuthReady) return;
    if (!user) {
      setProjectsWithRoles([]);
      setProjectsLoaded(true);
      return;
    }
    void loadUserProjects(user.id);
  }, [isAuthReady, user?.id, loadUserProjects]);

  if (!isAuthReady) {
    return <FullScreenLoading label="Checking session..." />;
  }

  const firstProjectPath = projectsWithRoles[0]
    ? `/projects/${projectsWithRoles[0].project.id}/dashboard`
    : '/dashboard';

  return (
    <Routes>
      <Route
        path="/login"
        element={
          user ? (
            projectsLoaded ? (
              <Navigate to={firstProjectPath} replace />
            ) : (
              <FullScreenLoading label="Loading workspace..." />
            )
          ) : (
            <LoginPage />
          )
        }
      />
      <Route
        path="/signup"
        element={
          user ? (
            projectsLoaded ? (
              <Navigate to={firstProjectPath} replace />
            ) : (
              <FullScreenLoading label="Loading workspace..." />
            )
          ) : (
            <SignupPage />
          )
        }
      />
      <Route path="/email-verified" element={<EmailVerifiedPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route
        path="/invite/:token"
        element={
          <InviteAcceptPage
            onInvitationAccepted={async () => {
              if (user) {
                await loadUserProjects(user.id);
              }
            }}
          />
        }
      />
      <Route
        path="/*"
        element={
          !user ? (
            <Navigate
              to={`/login?redirect=${encodeURIComponent(location.pathname + location.search)}`}
              state={{ from: location.pathname + location.search }}
              replace
            />
          ) : !projectsLoaded ? (
            <FullScreenLoading label="Loading your TestWeave AI workspace..." />
          ) : (
            <WorkspaceShell
              user={user}
              projectsWithRoles={projectsWithRoles}
              setProjectsWithRoles={setProjectsWithRoles}
              onLogout={async () => {
                await signOut();
                setProjectsWithRoles([]);
                navigate('/login', { replace: true });
              }}
            />
          )
        }
      />
    </Routes>
  );
}

function WorkspaceShell({
  user,
  projectsWithRoles,
  setProjectsWithRoles,
  onLogout,
}: {
  user: UserProfile;
  projectsWithRoles: ProjectWithRole[];
  setProjectsWithRoles: React.Dispatch<React.SetStateAction<ProjectWithRole[]>>;
  onLogout: () => Promise<void>;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const projects = projectsWithRoles.map((item) => item.project);

  // Parse current URL route (/dashboard, /settings, /settings/team, /projects/:projectId/:moduleSlug)
  const pathname = location.pathname;
  const activeSettingsTab: 'profile' | 'team' | null =
    pathname === '/settings/team'
      ? 'team'
      : pathname === '/settings'
        ? 'profile'
        : null;

  const projectRouteMatch = pathname.match(/^\/projects\/([^/]+)(?:\/([^/]+))?\/?$/);
  const routeProjectId = projectRouteMatch ? decodeURIComponent(projectRouteMatch[1]) : null;
  const routeModuleSlug = projectRouteMatch?.[2] ?? 'dashboard';
  const activeView: WorkspaceView =
    activeSettingsTab !== null
      ? 'dashboard'
      : SLUG_TO_VIEW[routeModuleSlug] ?? 'dashboard';

  const [lastSelectedProjectId, setLastSelectedProjectId] = useState<string>(
    () => projects[0]?.id ?? '',
  );

  // Sync lastSelectedProjectId when projects list changes or URL selects a project
  useEffect(() => {
    if (routeProjectId && projects.some((p) => p.id === routeProjectId)) {
      setLastSelectedProjectId(routeProjectId);
    } else if (!projects.some((p) => p.id === lastSelectedProjectId)) {
      setLastSelectedProjectId(projects[0]?.id ?? '');
    }
  }, [routeProjectId, projects, lastSelectedProjectId]);

  // Direct URL access guard for /projects/:projectId/*
  const [accessCheck, setAccessCheck] = useState<{
    checking: boolean;
    deniedProjectId: string | null;
  }>({ checking: false, deniedProjectId: null });

  useEffect(() => {
    if (!routeProjectId) {
      setAccessCheck({ checking: false, deniedProjectId: null });
      return;
    }
    const localMatch = projectsWithRoles.find((item) => item.project.id === routeProjectId);
    if (localMatch) {
      setAccessCheck({ checking: false, deniedProjectId: null });
      return;
    }
    let active = true;
    setAccessCheck({ checking: true, deniedProjectId: null });
    verifyProjectAccess(routeProjectId, user.id)
      .then((res) => {
        if (!active) return;
        if (res.allowed && res.item) {
          setProjectsWithRoles((prev) => {
            if (prev.some((x) => x.project.id === res.item!.project.id)) return prev;
            return [{ ...res.item!, project: hydrateProjectAutomation(res.item!.project) }, ...prev];
          });
          setAccessCheck({ checking: false, deniedProjectId: null });
        } else {
          setAccessCheck({ checking: false, deniedProjectId: routeProjectId });
        }
      })
      .catch(() => {
        if (active) setAccessCheck({ checking: false, deniedProjectId: routeProjectId });
      });
    return () => {
      active = false;
    };
  }, [routeProjectId, projectsWithRoles, user.id, setProjectsWithRoles]);

  const activeProjectEntry = routeProjectId
    ? (projectsWithRoles.find((item) => item.project.id === routeProjectId) ?? null)
    : (projectsWithRoles.find((item) => item.project.id === lastSelectedProjectId) ??
        projectsWithRoles[0] ??
        null);

  const activeProject = activeProjectEntry?.project ?? null;
  const activeProjectRole = activeProjectEntry?.role ?? null;

  const [activities, setActivities] = useState<ActivityEvent[]>([]);
  const [activeSuiteId, setActiveSuiteId] = useState<string | null>(
    () => activeProject?.suites[0]?.id ?? null,
  );
  const [activeRunId, setActiveRunId] = useState<string | null>(
    () => activeProject?.testRuns[0]?.id ?? null,
  );
  const [activeGeneratorTab, setActiveGeneratorTab] = useState<GeneratorModeTab>('specs');
  const [activeAutomationTab, setActiveAutomationTab] = useState<AutomationSubTab>('framework');
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);
  const [selectedBugId, setSelectedBugId] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [confirmDeleteProjectId, setConfirmDeleteProjectId] = useState<string | null>(null);

  // Project create/edit modal state
  const [projectModalState, setProjectModalState] = useState<{
    open: boolean;
    editing: QAProject | null;
    expandEnvironments?: boolean;
    returnToDiscover?: boolean;
  }>({ open: false, editing: null });
  const [discoveryOpenSetup, setDiscoveryOpenSetup] = useState(false);
  const [activeDiscoveryTab, setActiveDiscoveryTab] = useState<DiscoveryNavTab>('chat');

  useEffect(() => {
    if (!projectMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setProjectMenuOpen(false);
        setConfirmDeleteProjectId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [projectMenuOpen]);

  useEffect(() => {
    const tabParam = searchParams.get('tab');
    if (activeView !== 'discovery') return;
    if (
      tabParam === 'chat' ||
      tabParam === 'api' ||
      tabParam === 'agent' ||
      tabParam === 'map' ||
      tabParam === 'locators' ||
      tabParam === 'flows' ||
      tabParam === 'questions'
    ) {
      setActiveDiscoveryTab(tabParam);
    } else if (tabParam === 'live' || tabParam === 'repo') {
      setActiveDiscoveryTab('chat');
    }
  }, [activeView, searchParams]);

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
  const [persistError, setPersistError] = useState<string | null>(null);

  const persistTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const setActiveView = useCallback(
    (view: WorkspaceView, overrideProjectId?: string) => {
      const targetPid = overrideProjectId ?? activeProject?.id ?? projects[0]?.id;
      if (!targetPid) {
        navigate('/dashboard');
        return;
      }
      navigate(`/projects/${targetPid}/${VIEW_TO_SLUG[view]}`);
    },
    [activeProject?.id, projects, navigate],
  );

  // Redirect root '/' or '/dashboard' when user has projects
  useEffect(() => {
    if (pathname === '/' || pathname === '') {
      if (projects[0]) {
        navigate(`/projects/${projects[0].id}/dashboard`, { replace: true });
      } else {
        navigate('/dashboard', { replace: true });
      }
    } else if (pathname === '/dashboard' && projects[0]) {
      navigate(`/projects/${projects[0].id}/dashboard`, { replace: true });
    }
  }, [pathname, projects, navigate]);

  const activeSuite =
    activeSuiteId && activeProject
      ? (activeProject.suites.find((s) => s.id === activeSuiteId) ?? null)
      : null;

  const scheduleProjectPersist = useCallback(
    (updatedProject: QAProject, role: ProjectWithRole['role']) => {
      if (role === 'viewer') return;
      const existingTimer = persistTimersRef.current.get(updatedProject.id);
      if (existingTimer) clearTimeout(existingTimer);
      const timer = setTimeout(() => {
        persistTimersRef.current.delete(updatedProject.id);
        void persistProjectInStore(updatedProject, user.id, role).catch((err) => {
          setPersistError(err instanceof Error ? err.message : 'Unable to save project changes.');
        });
      }, 450);
      persistTimersRef.current.set(updatedProject.id, timer);
    },
    [user.id],
  );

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
    if (!activeProject) return;
    if (activeProjectRole === 'viewer') {
      setPersistError('Viewer role has read-only access and cannot modify QA data.');
      return;
    }
    const targetId = activeProject.id;
    const role = activeProjectRole ?? 'member';
    setProjectsWithRoles((prev) =>
      prev.map((entry) => {
        if (entry.project.id !== targetId) return entry;
        const nextProject = updater(entry.project);
        scheduleProjectPersist(nextProject, role);
        return { ...entry, project: nextProject };
      }),
    );
  };

  // Project CRUD
  const handleSelectProject = (projectId: string) => {
    const target = projects.find((p) => p.id === projectId);
    if (!target) return;
    setLastSelectedProjectId(target.id);
    setActiveSuiteId(target.suites[0]?.id ?? null);
    setActiveRunId(target.testRuns[0]?.id ?? null);
    setSelectedCaseId(null);
    const targetSlug =
      activeSettingsTab !== null
        ? 'dashboard'
        : VIEW_TO_SLUG[activeView] || 'dashboard';
    navigate(`/projects/${target.id}/${targetSlug}`);
  };

  const handleOpenProjectRun = (projectId: string, runId: string) => {
    const target = projects.find((p) => p.id === projectId);
    if (!target) return;
    setLastSelectedProjectId(target.id);
    setActiveSuiteId(target.suites[0]?.id ?? null);
    setActiveRunId(runId);
    setSelectedCaseId(null);
    navigate(`/projects/${target.id}/test-runs`);
  };

  const handleOpenProjectAutomation = (
    projectId: string,
    tab: AutomationSubTab = 'framework',
  ) => {
    const target = projects.find((p) => p.id === projectId);
    if (!target) return;
    setLastSelectedProjectId(target.id);
    setActiveSuiteId(target.suites[0]?.id ?? null);
    setActiveAutomationTab(tab);
    navigate(`/projects/${target.id}/automation`);
  };

  const handleOpenProjectReports = (projectId: string) => {
    const target = projects.find((p) => p.id === projectId);
    if (!target) return;
    setLastSelectedProjectId(target.id);
    setActiveSuiteId(target.suites[0]?.id ?? null);
    navigate(`/projects/${target.id}/reports`);
  };

  const handleOpenProjectBugs = (projectId: string) => {
    const target = projects.find((p) => p.id === projectId);
    if (!target) return;
    setLastSelectedProjectId(target.id);
    setActiveSuiteId(target.suites[0]?.id ?? null);
    setSelectedBugId(target.bugs?.[0]?.id ?? null);
    navigate(`/projects/${target.id}/bugs`);
  };

  const handleUpdateAutomationWorkspace = (
    updater: (ws: ProjectAutomationWorkspace) => ProjectAutomationWorkspace,
  ) => {
    const now = new Date().toISOString();
    updateActiveProject((proj) => {
      const currentWs =
        proj.automationWorkspace ?? createInitialAutomationWorkspace(proj, false);
      const nextWs = updater(currentWs);
      const envsChanged = nextWs.environments !== currentWs.environments;
      return {
        ...proj,
        updatedAt: now,
        ...(envsChanged
          ? {
              environmentUrls: deriveEnvironmentUrlsFromWorkspace(
                nextWs.environments,
                proj.environmentUrls,
              ),
            }
          : {}),
        automationWorkspace: nextWs,
      };
    });
  };

  const handleSaveProject = async (data: ProjectSavePayload) => {
    const now = new Date().toISOString();
    const hasConfiguredUrl = Boolean(
      data.environmentUrls.devUrl ||
        data.environmentUrls.qaUrl ||
        data.environmentUrls.liveUrl ||
        (data.environmentUrls.customEnvironments?.length ?? 0) > 0,
    );
    if (projectModalState.editing) {
      const editId = projectModalState.editing.id;
      const shouldReturnToDiscover = Boolean(projectModalState.returnToDiscover && hasConfiguredUrl);
      let updatedForSave: QAProject | null = null;
      setProjectsWithRoles((prev) =>
        prev.map((entry) => {
          if (entry.project.id !== editId) return entry;
          const p = entry.project;
          const currentWs = p.automationWorkspace ?? createInitialAutomationWorkspace(p, false);
          const nextWs = applyProjectEnvironmentSeed(
            currentWs,
            data.environmentUrls,
            data.key,
          );
          const nextProj: QAProject = {
            ...p,
            name: data.name,
            key: data.key,
            releaseVersion: data.releaseVersion,
            description: data.description,
            environmentUrls: data.environmentUrls,
            automationWorkspace: nextWs,
            updatedAt: now,
          };
          updatedForSave = nextProj;
          return { ...entry, project: nextProj };
        }),
      );
      if (updatedForSave) {
        void persistProjectInStore(updatedForSave, user.id, 'admin').catch((err) => {
          setPersistError(err instanceof Error ? err.message : 'Unable to save project settings.');
        });
      }
      const envParts = [
        data.environmentUrls.devUrl ? 'Dev' : '',
        data.environmentUrls.liveUrl ? 'Live' : '',
        ...(data.environmentUrls.customEnvironments ?? []).map((c) => c.name),
      ].filter(Boolean);
      recordActivity(
        { id: editId, key: data.key, name: data.name },
        'project',
        `Updated project settings`,
        `${data.key} · ${data.name} (${data.releaseVersion})${envParts.length > 0 ? ` · Environments: ${envParts.join(', ')}` : ''}.`,
      );
      if (shouldReturnToDiscover) {
        setDiscoveryOpenSetup(true);
        navigate(`/projects/${editId}/explore`);
      }
    } else {
      const draftProject: QAProject = {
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
      const baseHydrated = migrateProjectToV2(hydrateProjectAutomation(draftProject));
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

      try {
        const created = await createProjectInStore(hydratedProject, user.id);
        const createdHydrated = migrateProjectToV2(hydrateProjectAutomation(created.project));
        setProjectsWithRoles((prev) => [{ ...created, project: createdHydrated }, ...prev]);
        setLastSelectedProjectId(createdHydrated.id);
        setActiveSuiteId(null);
        setActiveRunId(null);
        setSelectedCaseId(null);
        navigate(`/projects/${createdHydrated.id}/dashboard`);
        const envParts = [
          data.environmentUrls.devUrl ? 'Dev' : '',
          data.environmentUrls.liveUrl ? 'Live' : '',
          ...(data.environmentUrls.customEnvironments ?? []).map((c) => c.name),
        ].filter(Boolean);
        recordActivity(
          createdHydrated,
          'project',
          `Created project ${createdHydrated.name}`,
          `Key ${createdHydrated.key} · Target release ${createdHydrated.releaseVersion}${envParts.length > 0 ? ` · Environments: ${envParts.join(', ')}` : ''}.`,
        );
      } catch (err) {
        setPersistError(err instanceof Error ? err.message : 'Unable to create project.');
      }
    }
  };

  const handleDeleteProject = async (projectId: string) => {
    const target = projectsWithRoles.find((entry) => entry.project.id === projectId)?.project;
    if (target?.isDemo) {
      setPersistError('The demo reference project cannot be deleted.');
      return;
    }
    try {
      await deleteProjectInStore(projectId);
      const remaining = projectsWithRoles.filter((entry) => entry.project.id !== projectId);
      setProjectsWithRoles(remaining);
      if (activeProject?.id === projectId) {
        const fallback = remaining[0]?.project ?? null;
        if (fallback) {
          setLastSelectedProjectId(fallback.id);
          setActiveSuiteId(fallback.suites[0]?.id ?? null);
          setActiveRunId(fallback.testRuns[0]?.id ?? null);
          setSelectedCaseId(null);
          navigate(`/projects/${fallback.id}/dashboard`);
        } else {
          setLastSelectedProjectId('');
          setActiveSuiteId(null);
          setActiveRunId(null);
          setSelectedCaseId(null);
          navigate('/dashboard');
        }
      }
    } catch (err) {
      setPersistError(err instanceof Error ? err.message : 'Unable to delete project.');
    }
  };

  const handleResetDemoProject = async () => {
    const editing = projectModalState.editing;
    if (!editing?.isDemo) return;
    const role =
      projectsWithRoles.find((entry) => entry.project.id === editing.id)?.role ??
      activeProjectRole;
    if (!role) return;
    try {
      const freshDemo = await resetDemoProjectInStore(user.id, role, editing.id, editing.key);
      const hydrated = hydrateProjectAutomation(freshDemo);
      setProjectsWithRoles((prev) =>
        prev.map((entry) =>
          entry.project.id === hydrated.id ? { ...entry, project: hydrated } : entry,
        ),
      );
      setActiveSuiteId(hydrated.suites[0]?.id ?? null);
      setActiveRunId(hydrated.testRuns[0]?.id ?? null);
      setSelectedCaseId(null);
      setSelectedBugId(null);
      recordActivity(
        hydrated,
        'project',
        'Reset demo project data',
        `Restored original ${hydrated.name} (${hydrated.environmentUrls?.qaUrl || hydrated.environmentUrls?.devUrl || 'demo environment'}) sample data.`,
      );
    } catch (err) {
      setPersistError(err instanceof Error ? err.message : 'Unable to reset demo project.');
    }
  };

  // AI Generation under Active Project (always syncs Test Data & Automation Studio when enabled)
  const handleGenerateSuite = async (
    request: GenerateSuiteRequest,
    linkedCanonicalReqIds?: string[],
  ) => {
    const currentProject = activeProject;
    if (!currentProject) return;
    setIsGenerating(true);
    setGenerateError(null);
    try {
      const result = await generateTestSuite({
        ...request,
        knowledgeBaseContext: formatKnowledgeBaseContext(currentProject, {
          moduleName: request.moduleName,
        }),
      });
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
        currentProject,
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
    const currentProject = activeProject;
    if (!currentProject) return;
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
      currentProject,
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
    if (!activeProject) return;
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
    if (!activeProject || refs.length === 0) return;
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
    if (!activeProject || refs.length === 0) return;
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
    if (!activeProject || refs.length === 0) return;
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
    if (!activeProject) return;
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
    const currentProject = activeProject;
    if (!currentProject) return;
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
        currentProject,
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
    if (!activeProject) return;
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
    if (!activeProject) return;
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
    if (!activeProject) return;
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
    if (!activeProject) return;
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
    if (!activeProject) return;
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
    if (!activeProject) return;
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
    if (!activeProject) return;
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
    if (!activeProject) return;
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
    if (!activeProject) return;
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

  /** A test done in the QA Chat browser becomes a test case, and its Playwright code appears in Automation Studio. */
  const handleSaveQaBrowserCase = (drafts: QaCaseDraft[], pages: QaBrowserPage[], apis: DiscoveredApiEndpoint[], startUrl: string, review?: QaReviewSelection): string[] => {
    if (!activeProject || (!drafts.length && !review)) return [];
    let next = review ? addReviewSelection(activeProject, review) : activeProject;
    if (review) {
      recordActivity(activeProject, 'suite', `Saved ${review.requirements.length} requirement${review.requirements.length === 1 ? '' : 's'} from the QA Chat browser`, review.requirements.map((q) => q.title).join(' · '));
    }
    const saved = drafts.map((draft) => {
      const added = addCaseToProject(next, draft, pages, apis, startUrl);
      next = added.project;
      return added;
    });
    const now = new Date().toISOString();
    const workspace = next.automationWorkspace ?? createInitialAutomationWorkspace(next, false);
    // Write this test's own files, and shared ones only when missing, so files edited in Studio are left alone
    const caseIds = new Set(saved.map((s) => s.caseId));
    const have = new Set(workspace.files.map((f) => f.path));
    const files = workspace.framework === 'playwright-ts' && drafts.some((d) => !d.manual)
      ? compilePlaywrightProject(next, { target: 'playwright-ts', existingFiles: workspace.files }).files
          .filter((f) => !have.has(f.path) || f.linkedTestCaseIds.some((c) => caseIds.has(c)))
      : [];
    const result: QAProject = { ...next, automationWorkspace: { ...workspace, files: mergeAutomationFiles(workspace.files, files), updatedAt: now } };
    updateActiveProject(() => result);
    if (!saved.length) return [];
    setActiveSuiteId(saved[0].suiteId);
    setSelectedCaseId(saved[0].caseId);
    recordActivity(activeProject, 'case', `Saved ${saved.map((s) => s.caseId).join(', ')} from the QA Chat browser`, drafts.map((d) => d.title).join(' · '));
    return saved.map((s) => s.caseId);
  };

  const handleRunCasesInBrowser = (refs: TestCaseRef[]) => {
    if (!activeProject) return;
    const runs = refs.flatMap((ref) => {
      const tc = activeProject.suites.find((s) => s.id === ref.suiteId)?.testCases.find((t) => t.id === ref.testCaseId);
      return tc ? [caseRun(activeProject, ref.suiteId, tc)] : [];
    });
    if (!runs.length) return;
    queueQaCases(runs);
    handleOpenAppDiscovery(false, 'chat');
  };

  // Results are stored even when the tester has moved to another screen
  const qaCaseResults = useQaCaseResults();
  const qaRunIds = useRef(new Map<string, string>());
  useEffect(() => {
    const mine = qaCaseResults.filter((r) => r.projectId === activeProject?.id);
    if (!activeProject || !mine.length) return;
    const last = mine[mine.length - 1];
    const verdict = ({ passed: 'Passed', failed: 'Failed' } as Record<string, string>)[last.result] ?? 'Blocked';
    takeQaCaseResults(mine.map((r) => r.id), `${last.caseId}: ${verdict}. The result is saved in Test Runs.`);
    updateActiveProject((proj) => addCaseResults(proj, mine, qaRunIds.current));
    setActiveRunId(null); // Test Runs then opens on the newest run
    for (const r of mine) recordActivity(activeProject, 'run', `Ran ${r.caseId} in the QA Chat browser`, r.summary);
  }, [qaCaseResults, activeProject?.id]);

  const handleSaveRememberedRuleToTestData = (rule: RememberedDiscoveryRule) => {
    if (!activeProject) return;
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
    if (!activeProject) return;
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
    if (!activeProject || reqs.length === 0) return;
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

  const handleOpenAppDiscovery = (openSetup = false, tab: DiscoveryNavTab = 'chat') => {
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

  const dashboardTitle = activeProject
    ? `${activeProject.name} QA Management Dashboard`
    : 'Workspace Dashboard';

  const breadcrumbLeaf: Record<WorkspaceView, string> = {
    dashboard: dashboardTitle,
    discovery:
      activeDiscoveryTab === 'chat'
        ? 'AI Explore / QA Chat Browser'
        : activeDiscoveryTab === 'api'
        ? 'AI Explore / App Map / API Calls'
        : activeDiscoveryTab === 'agent'
        ? 'AI Explore / App Map / Quick Page Scan'
        : activeDiscoveryTab === 'locators'
          ? 'AI Explore / App Map / Locators'
          : activeDiscoveryTab === 'flows'
            ? 'AI Explore / App Map / Flows'
            : activeDiscoveryTab === 'questions'
              ? 'AI Explore / App Map / Questions'
              : 'AI Explore / App Map',
    generator:
      activeGeneratorTab === 'explore'
        ? 'AI Test Generator / Play, Explore & Generate'
        : 'AI Test Generator',
    knowledge: 'AI Explore / App Rules',
    requirements: 'AI Explore / Requirements',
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

  useEffect(() => {
    if (activeSettingsTab === 'team') {
      document.title = 'Team & Invitations | TestWeave AI';
      return;
    }
    if (activeSettingsTab === 'profile') {
      document.title = 'Profile Settings | TestWeave AI';
      return;
    }
    if (accessCheck.deniedProjectId) {
      document.title = 'Access Denied | TestWeave AI';
      return;
    }
    if (!activeProject || activeView === 'dashboard') {
      document.title = `${dashboardTitle} | TestWeave AI`;
      return;
    }
    document.title = `${breadcrumbLeaf[activeView]} — ${activeProject.name} | TestWeave AI`;
  }, [
    activeSettingsTab,
    accessCheck.deniedProjectId,
    activeProject,
    activeView,
    dashboardTitle,
    breadcrumbLeaf,
  ]);

  const fallbackDashboardPath = projects[0]
    ? `/projects/${projects[0].id}/dashboard`
    : '/dashboard';

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-slate-50 text-slate-900">
      <Sidebar
        activeProject={activeProject}
        activeProjectRole={activeProjectRole}
        userProfile={user}
        activeView={activeView}
        activeSettingsTab={activeSettingsTab}
        activeDiscoveryTab={activeDiscoveryTab}
        activeAutomationTab={activeAutomationTab}
        onSelectView={(view) => {
          if (view === 'dashboard' && !activeProject) {
            navigate('/dashboard');
            return;
          }
          if (view === 'generator') {
            handleOpenGeneratorForModule();
            return;
          }
          setActiveView(view);
        }}
        onSelectDiscoveryTab={(tab) => {
          setActiveDiscoveryTab(tab);
          if (activeProject) {
            navigate(`/projects/${activeProject.id}/explore?tab=${tab}`);
          } else {
            navigate('/dashboard');
          }
        }}
        onSelectAutomationTab={(tab) => {
          setActiveAutomationTab(tab);
          if (activeProject) {
            navigate(`/projects/${activeProject.id}/automation`);
          } else {
            navigate('/dashboard');
          }
        }}
        onSelectSettings={(tab) => {
          navigate(tab === 'team' ? '/settings/team' : '/settings');
        }}
        onLogout={() => {
          void onLogout();
        }}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top Bar: Project Switcher & Contextual Path left, Primary Actions right */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5 text-sm">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 hover:text-slate-900 shrink-0"
            >
              <Menu className="h-4 w-4" />
            </button>

            {/* Header Project Switcher */}
            <div className="relative shrink-0">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={projectMenuOpen}
                  onClick={() => setProjectMenuOpen((prev) => !prev)}
                  className="inline-flex h-9 max-w-[240px] sm:max-w-[300px] items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/80 px-2.5 text-left transition-colors hover:border-slate-300 hover:bg-slate-100/80"
                >
                  <FolderKanban
                    className={`h-3.5 w-3.5 shrink-0 ${
                      activeProject ? 'text-blue-700' : 'text-slate-400'
                    }`}
                  />
                  {activeProject ? (
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-xs sm:text-sm font-semibold text-slate-900">
                        {activeProject.name}
                      </span>
                      <span className="hidden md:inline font-mono text-[11px] text-slate-500 whitespace-nowrap shrink-0">
                        {activeProject.key} · {activeProject.releaseVersion}
                      </span>
                    </span>
                  ) : (
                    <span className="truncate text-xs sm:text-sm font-medium text-slate-600">
                      Select Project
                    </span>
                  )}
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                </button>

                {activeProject && activeProjectRole === 'admin' && (
                  <button
                    type="button"
                    onClick={() => setProjectModalState({ open: true, editing: activeProject })}
                    title="Edit project settings"
                    aria-label="Edit current project"
                    className="hidden sm:inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 shrink-0"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {projectMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-20"
                    onClick={() => {
                      setProjectMenuOpen(false);
                      setConfirmDeleteProjectId(null);
                    }}
                    aria-hidden="true"
                  />
                  <div
                    role="menu"
                    aria-label="Projects"
                    className="absolute left-0 z-30 mt-1.5 w-72 rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
                  >
                    {projects.length === 0 ? (
                      <div className="px-3.5 py-3 text-xs text-slate-500">
                        Create your first project to unlock QA suites and runs.
                      </div>
                    ) : (
                      <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
                        {projects.map((proj) => {
                          const isCurrent = proj.id === activeProject?.id;
                          const projCases = proj.suites.reduce(
                            (sum, s) => sum + s.testCases.length,
                            0,
                          );
                          return (
                            <div
                              key={proj.id}
                              className={`group flex items-center justify-between px-3 py-2 ${
                                isCurrent ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  handleSelectProject(proj.id);
                                  setProjectMenuOpen(false);
                                  setConfirmDeleteProjectId(null);
                                }}
                                className="min-w-0 flex-1 text-left"
                              >
                                <div className="truncate text-xs font-semibold text-slate-900">
                                  {proj.name}
                                </div>
                                <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                                  {proj.key} · {proj.releaseVersion} · {proj.suites.length} suites ·{' '}
                                  {projCases} cases
                                </div>
                              </button>
                              {proj.isDemo ? (
                                <span
                                  title="Protected demo reference project"
                                  className="ml-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-blue-600"
                                >
                                  <Lock className="h-3 w-3" />
                                </span>
                              ) : (
                                activeProjectRole === 'admin' &&
                                (confirmDeleteProjectId === proj.id ? (
                                  <div className="ml-1 flex items-center gap-1.5 text-[11px] shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setProjectMenuOpen(false);
                                        setConfirmDeleteProjectId(null);
                                        handleDeleteProject(proj.id);
                                      }}
                                      className="font-semibold text-red-700 hover:underline"
                                    >
                                      Delete
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteProjectId(null)}
                                      className="text-slate-500 hover:underline"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteProjectId(proj.id)}
                                    aria-label={`Delete project ${proj.name}`}
                                    className="ml-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-400 opacity-0 hover:bg-red-50 hover:text-red-700 group-hover:opacity-100"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                ))
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                    <div className="border-t border-slate-200 p-1.5 flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setProjectMenuOpen(false);
                          setProjectModalState({ open: true, editing: null });
                        }}
                        className="flex flex-1 items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>New Project</span>
                      </button>
                      {activeProject && activeProjectRole === 'admin' && (
                        <button
                          type="button"
                          onClick={() => {
                            setProjectMenuOpen(false);
                            setProjectModalState({ open: true, editing: activeProject });
                          }}
                          className="sm:hidden inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          <span>Edit</span>
                        </button>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>

            <nav
              aria-label="Breadcrumb"
              className="hidden lg:flex min-w-0 items-center gap-2 text-xs sm:text-sm"
            >
              {activeSettingsTab ? (
                <>
                  <span aria-hidden="true" className="text-slate-300">
                    /
                  </span>
                  <span className="truncate font-medium text-slate-700">
                    {activeSettingsTab === 'team'
                      ? 'Settings / Team & Invitations'
                      : 'Settings / Profile'}
                  </span>
                </>
              ) : accessCheck.deniedProjectId ? (
                <>
                  <span aria-hidden="true" className="text-slate-300">
                    /
                  </span>
                  <span className="truncate font-medium text-red-700">Access Denied</span>
                </>
              ) : activeProject && activeView !== 'dashboard' ? (
                <>
                  <span aria-hidden="true" className="text-slate-300">
                    /
                  </span>
                  <span className="max-w-[260px] xl:max-w-[360px] truncate text-xs font-medium text-slate-600">
                    {breadcrumbLeaf[activeView]}
                  </span>
                </>
              ) : null}
            </nav>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {activeProjectRole === 'viewer' && !activeSettingsTab && activeProject && (
              <span className="hidden xl:inline text-xs font-medium text-slate-500 whitespace-nowrap">
                Viewer · Read-only
              </span>
            )}

            {!activeSettingsTab && activeProject && activeView === 'cases' && activeSuite && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setExportMenuOpen((prev) => !prev)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Export Suite</span>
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

            {activeProject ? (
              <button
                type="button"
                disabled={activeProjectRole === 'viewer'}
                title={
                  activeProjectRole === 'viewer'
                    ? 'Viewers have read-only access'
                    : 'Generate Test Cases'
                }
                onClick={() => handleOpenGeneratorForModule()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 text-xs sm:text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 whitespace-nowrap shrink-0"
              >
                <Plus className="h-4 w-4 shrink-0" />
                <span className="hidden sm:inline">Generate Test Cases</span>
                <span className="sm:hidden">Generate</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setProjectModalState({ open: true, editing: null })}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 text-xs sm:text-sm font-medium text-white transition-colors hover:bg-blue-800 whitespace-nowrap shrink-0"
              >
                <Plus className="h-4 w-4 shrink-0" />
                <span>New Project</span>
              </button>
            )}
          </div>
        </header>

        {persistError && (
          <div className="flex items-center justify-between gap-2 border-b border-red-200 bg-red-50 px-6 py-2 text-xs text-red-700">
            <span>{persistError}</span>
            <button
              type="button"
              onClick={() => setPersistError(null)}
              className="font-medium hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Active Viewport */}
        <main className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {activeSettingsTab ? (
            <SettingsView
              activeTab={activeSettingsTab}
              projectsWithRoles={projectsWithRoles}
            />
          ) : accessCheck.checking ? (
            <div className="flex flex-1 items-center justify-center bg-slate-50">
              <div className="flex items-center gap-2 text-sm text-slate-600">
                <Loader2 className="h-4 w-4 animate-spin text-blue-700" />
                <span>Verifying project access...</span>
              </div>
            </div>
          ) : accessCheck.deniedProjectId ? (
            <AccessDeniedView fallbackPath={fallbackDashboardPath} />
          ) : !activeProject ? (
            <EmptyWorkspaceView
              onOpenCreateProject={() => setProjectModalState({ open: true, editing: null })}
            />
          ) : (
            <>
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
              onChangeTab={(tab) => {
                setActiveDiscoveryTab(tab);
                navigate(`/projects/${activeProject.id}/explore?tab=${tab}`, { replace: true });
              }}
              initialOpenSetup={discoveryOpenSetup}
              onConsumeInitialSetup={() => setDiscoveryOpenSetup(false)}
              onUpdateAppDiscovery={handleUpdateAppDiscovery}
              onSaveRememberedRuleToTestData={handleSaveRememberedRuleToTestData}
              onSaveTestDataSet={handleSaveDataset}
              onPromoteRequirements={(reqs, options) =>
                handleAddRequirementsBatch(reqs, {
                  alsoGenerateTestCases: options?.alsoGenerateTestCases ?? false,
                  sourceLabel: options?.sourceLabel ?? 'AI Explore',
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
              onLogBug={handleSaveBug}
              onSaveQaCase={handleSaveQaBrowserCase}
              onJumpToBugs={() => setActiveView('bugs')}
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

          {activeView === 'knowledge' && (
            <KnowledgeBaseView
              key={activeProject.id}
              project={activeProject}
              onUpdateKnowledgeBase={(nextKb) => {
                const now = new Date().toISOString();
                updateActiveProject((proj) => ({
                  ...proj,
                  updatedAt: now,
                  knowledgeBase: nextKb,
                }));
              }}
            />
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
              onRunInBrowser={handleRunCasesInBrowser}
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
              onSaveMatrixCycle={(cycle) => {
                const now = new Date().toISOString();
                updateActiveProject((proj) => ({
                  ...proj,
                  updatedAt: now,
                  testCycles: [
                    cycle,
                    ...(proj.testCycles ?? []).filter((c) => c.id !== cycle.id),
                  ],
                }));
              }}
              onDeleteMatrixCycle={(cycleId) => {
                const now = new Date().toISOString();
                updateActiveProject((proj) => ({
                  ...proj,
                  updatedAt: now,
                  testCycles: (proj.testCycles ?? []).filter((c) => c.id !== cycleId),
                }));
              }}
              onLaunchMatrixRuns={(cycle, runs) => {
                const now = new Date().toISOString();
                updateActiveProject((proj) => ({
                  ...proj,
                  updatedAt: now,
                  testCycles: (proj.testCycles ?? []).map((c) =>
                    c.id === cycle.id ? { ...c, status: 'In Progress', updatedAt: now } : c,
                  ),
                  testRuns: [...runs, ...proj.testRuns],
                }));
                if (runs[0]) {
                  setActiveRunId(runs[0].id);
                  setActiveView('runs');
                }
              }}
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
            </>
          )}
        </main>
      </div>

      {projectModalState.open && (
        <ProjectModal
          existingProjects={projects}
          existingProject={projectModalState.editing}
          initialExpandEnvironments={projectModalState.expandEnvironments}
          onSave={handleSaveProject}
          onResetDemo={projectModalState.editing?.isDemo ? handleResetDemoProject : undefined}
          onClose={() => setProjectModalState({ open: false, editing: null })}
        />
      )}
    </div>
  );
}

import { useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Bot,
  Bug,
  CalendarRange,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Code2,
  Compass,
  Crosshair,
  Database,
  FileText,
  FolderGit2,
  FolderKanban,
  GitBranch,
  Globe,
  Layers,
  LayoutDashboard,
  Lock,
  LogOut,
  Map as MapIcon,
  Pencil,
  Play,
  PlayCircle,
  Plus,
  Radio,
  Repeat,
  Settings,
  Sparkles,
  Trash2,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import type { ProjectRole, UserProfile } from '../types/auth';
import { isBugActive, type QAProject } from '../types/qa';
import { getProjectConfiguredEnvironments } from '../utils/automationWorkspace';
import type { AutomationSubTab } from './AutomationStudioView';

export type DiscoveryNavTab = 'agent' | 'live' | 'repo' | 'map' | 'locators' | 'flows' | 'questions';

export type WorkspaceView =
  | 'dashboard'
  | 'discovery'
  | 'knowledge'
  | 'generator'
  | 'requirements'
  | 'cases'
  | 'sprints'
  | 'plans'
  | 'cycles'
  | 'runs'
  | 'bugs'
  | 'reports'
  | 'traceability'
  | 'testdata'
  | 'automation';

interface SidebarProps {
  projects: QAProject[];
  activeProject: QAProject | null;
  activeProjectRole?: ProjectRole | null;
  userProfile?: UserProfile | null;
  activeView: WorkspaceView;
  activeSettingsTab?: 'profile' | 'team' | null;
  activeDiscoveryTab?: DiscoveryNavTab;
  activeAutomationTab: AutomationSubTab;
  onSelectProject: (projectId: string) => void;
  onOpenCreateProject: () => void;
  onOpenEditProject: () => void;
  onDeleteProject: (projectId: string) => void;
  onSelectView: (view: WorkspaceView) => void;
  onSelectDiscoveryTab?: (tab: DiscoveryNavTab) => void;
  onSelectAutomationTab: (tab: AutomationSubTab) => void;
  onSelectSettings?: (tab: 'profile' | 'team') => void;
  onLogout?: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  projects,
  activeProject,
  activeProjectRole = 'admin',
  userProfile = null,
  activeView,
  activeSettingsTab = null,
  activeDiscoveryTab = 'map',
  activeAutomationTab,
  onSelectProject,
  onOpenCreateProject,
  onOpenEditProject,
  onDeleteProject,
  onSelectView,
  onSelectDiscoveryTab,
  onSelectAutomationTab,
  onSelectSettings,
  onLogout,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [discoveryNavExpanded, setDiscoveryNavExpanded] = useState(true);
  const [qaWorkspaceNavExpanded, setQaWorkspaceNavExpanded] = useState(true);
  const [automationNavExpanded, setAutomationNavExpanded] = useState(true);
  const [confirmDeleteProjectId, setConfirmDeleteProjectId] = useState<string | null>(null);

  const isAdmin = activeProjectRole === 'admin';
  const isViewer = activeProjectRole === 'viewer';

  const discoveredPages = activeProject?.appDiscovery?.pages ?? [];
  const discoveredRoutesCount = discoveredPages.length;
  const totalLocatorsCount = discoveredPages.reduce((sum, p) => sum + p.locators.length, 0);
  const approvedLocatorsCount = discoveredPages.reduce(
    (sum, p) =>
      sum +
      p.locators.filter(
        (l) => l.verificationStatus === 'Verified' || l.verificationStatus === 'Locked',
      ).length,
    0,
  );
  const pendingDiscoveryQuestions = (activeProject?.appDiscovery?.questions ?? []).filter(
    (q) => q.status === 'pending',
  ).length;
  const totalCases = activeProject?.suites.reduce((sum, s) => sum + s.testCases.length, 0) ?? 0;
  const totalRequirements =
    (activeProject?.suites.reduce((sum, s) => sum + s.requirements.length, 0) ?? 0) +
    (activeProject?.customRequirements?.length ?? 0);

  // Latest test run summary for the active project
  const latestRun = activeProject?.testRuns[0];
  const latestRunStats = latestRun
    ? latestRun.entries.reduce(
        (acc, e) => {
          if (e.status === 'Pass') acc.pass += 1;
          else if (e.status === 'Fail') acc.fail += 1;
          else if (e.status === 'Blocked') acc.blocked += 1;
          else if (e.status === 'Retest') acc.retest += 1;
          else acc.notRun += 1;
          return acc;
        },
        { pass: 0, fail: 0, blocked: 0, retest: 0, notRun: 0 },
      )
    : null;
  const latestRunTotal = latestRun?.entries.length ?? 0;

  const openBugsCount = (activeProject?.bugs ?? []).filter((b) => isBugActive(b.status)).length;
  const sprintCount = activeProject
    ? new Set(
        [
          ...activeProject.testPlans.map((p) => p.sprintOrMilestone?.trim() || p.releaseTarget),
          ...activeProject.testRuns.map((r) => r.sprintOrMilestone?.trim()).filter(Boolean),
        ].filter(Boolean),
      ).size
    : 0;
  const activeRunsCount =
    activeProject?.testRuns.filter((r) => r.status === 'In Progress').length ?? 0;

  type NavEntry = {
    id: WorkspaceView;
    label: string;
    count?: number;
    icon: typeof Layers;
  };

  const qaWorkspaceNavItems: NavEntry[] = [
    {
      id: 'cases',
      label: 'AI Test Cases',
      count: totalCases,
      icon: Layers,
    },
    {
      id: 'testdata',
      label: 'Test Data',
      count: activeProject?.testDataSets?.length ?? 0,
      icon: Database,
    },
    {
      id: 'sprints',
      label: 'Sprint & Milestone Planning',
      count: sprintCount,
      icon: CalendarRange,
    },
    {
      id: 'plans',
      label: 'Test Plans',
      count: activeProject?.testPlans.length ?? 0,
      icon: ClipboardList,
    },
    {
      id: 'cycles',
      label: 'Test Cycles',
      count: activeProject?.testRuns.length ?? 0,
      icon: Repeat,
    },
    {
      id: 'runs',
      label: 'Test Runs',
      count: activeRunsCount,
      icon: PlayCircle,
    },
    {
      id: 'traceability',
      label: 'Traceability (RTM)',
      count: totalRequirements,
      icon: GitBranch,
    },
    {
      id: 'reports',
      label: 'QA Reports',
      icon: BarChart3,
    },
  ];

  const isExplorerActive =
    !activeSettingsTab &&
    (activeView === 'discovery' ||
      activeView === 'knowledge' ||
      activeView === 'requirements');
  const activeKnowledgeCount =
    activeProject?.knowledgeBase?.entries.filter((e) => e.enabled).length ?? 0;
  const isQaWorkspaceActive =
    !activeSettingsTab &&
    (activeView === 'cases' ||
      activeView === 'testdata' ||
      activeView === 'sprints' ||
      activeView === 'plans' ||
      activeView === 'cycles' ||
      activeView === 'runs' ||
      activeView === 'traceability' ||
      activeView === 'reports');

  const automationWs = activeProject?.automationWorkspace;
  const pendingHealsCount =
    automationWs?.healEvents.filter((h) => h.status === 'Pending').length ?? 0;

  const automationSubItems: {
    id: AutomationSubTab;
    label: string;
    count: number;
    icon: typeof Code2;
  }[] = [
    {
      id: 'framework',
      label: 'Framework & VS Code',
      count: automationWs?.files.length ?? 0,
      icon: Code2,
    },
    {
      id: 'runs',
      label: 'Automated Runs',
      count: automationWs?.runs.length ?? 0,
      icon: PlayCircle,
    },
    {
      id: 'environments',
      label: 'Environments',
      count: activeProject ? getProjectConfiguredEnvironments(activeProject).length : 0,
      icon: Globe,
    },
    {
      id: 'recorder',
      label: 'Play & Record',
      count: automationWs?.recordedFlows.length ?? 0,
      icon: Radio,
    },
    {
      id: 'execute',
      label: 'Execute & Reports',
      count: automationWs?.runs.length ?? 0,
      icon: Play,
    },
    {
      id: 'self-healing',
      label: 'Self-Healing',
      count: pendingHealsCount,
      icon: Wrench,
    },
  ];

  const sidebarContent = (
    <aside className="flex h-full w-[268px] shrink-0 flex-col border-r border-slate-200 bg-white">
      {/* Brand Row */}
      <div className="flex h-14 items-center justify-between border-b border-slate-200 px-5">
        <button
          type="button"
          onClick={() => {
            onSelectView('dashboard');
            onCloseMobile();
          }}
          className="font-display text-[15px] font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
        >
          TestWeave AI
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Project Switcher */}
      <div className="border-b border-slate-200 px-3.5 py-3">
        <div className="flex items-center justify-between px-1 pb-1.5">
          <span className="text-[11px] font-medium text-slate-500">Project</span>
          {activeProject && isAdmin && (
            <button
              type="button"
              onClick={() => {
                onOpenEditProject();
                onCloseMobile();
              }}
              aria-label="Edit current project"
              className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-900"
            >
              <Pencil className="h-3 w-3" />
              <span>Edit</span>
            </button>
          )}
        </div>

        <div className="relative">
          <button
            type="button"
            onClick={() => setProjectMenuOpen((prev) => !prev)}
            className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/80 px-3 py-2 text-left transition-colors hover:border-slate-300 hover:bg-slate-100/70"
          >
            <div className="min-w-0 flex-1">
              {activeProject ? (
                <>
                  <div className="flex items-center gap-1.5">
                    <FolderKanban className="h-3.5 w-3.5 shrink-0 text-blue-700" />
                    <span className="truncate text-sm font-semibold text-slate-900">
                      {activeProject.name}
                    </span>
                  </div>
                  <div className="mt-0.5 pl-5 font-mono text-[11px] text-slate-500">
                    <span>{activeProject.key}</span>
                    <span aria-hidden="true"> · </span>
                    <span>{activeProject.releaseVersion}</span>
                    {activeProjectRole && (
                      <>
                        <span aria-hidden="true"> · </span>
                        <span className="font-sans capitalize text-slate-600">
                          {activeProjectRole}
                        </span>
                      </>
                    )}
                  </div>
                </>
              ) : (
                <div className="flex items-center gap-1.5">
                  <FolderKanban className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  <span className="truncate text-sm font-medium text-slate-600">
                    No Projects Yet
                  </span>
                </div>
              )}
            </div>
            <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
          </button>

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
              <div className="absolute left-0 right-0 z-30 mt-1.5 rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
                {projects.length === 0 ? (
                  <div className="px-3 py-3 text-xs text-slate-500">
                    Create your first project to unlock QA suites and runs.
                  </div>
                ) : (
                  <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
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
                            isCurrent ? 'bg-blue-50/50' : 'hover:bg-slate-50'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              onSelectProject(proj.id);
                              setProjectMenuOpen(false);
                              setConfirmDeleteProjectId(null);
                              onCloseMobile();
                            }}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="truncate text-xs font-semibold text-slate-900">
                              {proj.name}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                              {proj.key} · {proj.suites.length} suites · {projCases} cases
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
                            isAdmin &&
                            (confirmDeleteProjectId === proj.id ? (
                              <div className="ml-1 flex items-center gap-1 text-[11px] shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setProjectMenuOpen(false);
                                    setConfirmDeleteProjectId(null);
                                    onDeleteProject(proj.id);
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
                <div className="border-t border-slate-200 p-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setProjectMenuOpen(false);
                      onOpenCreateProject();
                      onCloseMobile();
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>New Project</span>
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Project-Level Dashboard & Primary Action */}
      {activeProject && (
        <div className="px-3 pt-2.5 pb-2.5 space-y-2">
          <button
            type="button"
            onClick={() => {
              onSelectView('dashboard');
              onCloseMobile();
            }}
            className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
              !activeSettingsTab && activeView === 'dashboard'
                ? 'bg-slate-100 text-slate-900 font-semibold'
                : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <LayoutDashboard
              className={`h-4 w-4 shrink-0 ${
                !activeSettingsTab && activeView === 'dashboard'
                  ? 'text-blue-700'
                  : 'text-slate-500'
              }`}
            />
            <span className="truncate">Dashboard</span>
          </button>

          <button
            type="button"
            disabled={isViewer}
            title={isViewer ? 'Viewers have read-only access' : 'Generate Test Cases'}
            onClick={() => {
              onSelectView('generator');
              onCloseMobile();
            }}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4 shrink-0" />
            <span>Generate Test Cases</span>
          </button>
        </div>
      )}

      {/* Scrollable Lifecycle Navigation */}
      <div className="flex-1 overflow-y-auto">
        {activeProject && (
          <>
        {/* 1. Explore System (Guided Walkthrough, App Map & Flows, Locators, Requirements) */}
        <nav aria-label="Explore System" className="border-t border-slate-200 px-3 py-2.5">
          <button
            type="button"
            aria-expanded={discoveryNavExpanded}
            onClick={() => setDiscoveryNavExpanded((prev) => !prev)}
            className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              isExplorerActive
                ? 'text-blue-800'
                : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <span className="flex items-center gap-2 truncate">
              <Compass className="h-3.5 w-3.5 shrink-0 text-blue-700" />
              <span>Explore System</span>
            </span>
            {discoveryNavExpanded ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            )}
          </button>

          {discoveryNavExpanded && (
            <div className="mt-1 space-y-0.5 pl-2">
              <button
                type="button"
                onClick={() => {
                  if (onSelectDiscoveryTab) {
                    onSelectDiscoveryTab('agent');
                  } else {
                    onSelectView('discovery');
                  }
                  onCloseMobile();
                }}
                className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  activeView === 'discovery' && activeDiscoveryTab === 'agent'
                    ? 'bg-slate-100 text-slate-900 font-semibold'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2 truncate">
                  <Bot
                    className={`h-3.5 w-3.5 shrink-0 ${
                      activeView === 'discovery' && activeDiscoveryTab === 'agent'
                        ? 'text-blue-700'
                        : 'text-blue-600'
                    }`}
                  />
                  <span className="truncate">AI QA Agent</span>
                </span>
                {(activeProject?.appDiscovery?.agentFindings?.filter((f) => f.status === 'open').length ?? 0) > 0 && (
                  <span className="font-mono text-[11px] font-semibold text-red-700 shrink-0 tabular-nums">
                    {activeProject?.appDiscovery?.agentFindings?.filter((f) => f.status === 'open').length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  if (onSelectDiscoveryTab) {
                    onSelectDiscoveryTab('live');
                  } else {
                    onSelectView('discovery');
                  }
                  onCloseMobile();
                }}
                className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  activeView === 'discovery' && activeDiscoveryTab === 'live'
                    ? 'bg-slate-100 text-slate-900 font-semibold'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2 truncate">
                  <Radio
                    className={`h-3.5 w-3.5 shrink-0 ${
                      activeView === 'discovery' && activeDiscoveryTab === 'live'
                        ? 'text-blue-700'
                        : 'text-slate-400'
                    }`}
                  />
                  <span className="truncate">Guided Walkthrough</span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (onSelectDiscoveryTab) {
                    onSelectDiscoveryTab('repo');
                  } else {
                    onSelectView('discovery');
                  }
                  onCloseMobile();
                }}
                className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  activeView === 'discovery' && activeDiscoveryTab === 'repo'
                    ? 'bg-slate-100 text-slate-900 font-semibold'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2 truncate">
                  <FolderGit2
                    className={`h-3.5 w-3.5 shrink-0 ${
                      activeView === 'discovery' && activeDiscoveryTab === 'repo'
                        ? 'text-blue-700'
                        : activeProject?.appDiscovery?.repoIntelligence
                          ? 'text-emerald-700'
                          : 'text-slate-400'
                    }`}
                  />
                  <span className="truncate">Connect Git Repo</span>
                </span>
                {activeProject?.appDiscovery?.repoIntelligence && (
                  <span className="font-mono text-[11px] font-medium text-emerald-700 shrink-0 tabular-nums">
                    {activeProject.appDiscovery.repoIntelligence.scannedFilesCount}f
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  if (onSelectDiscoveryTab) {
                    onSelectDiscoveryTab('map');
                  } else {
                    onSelectView('discovery');
                  }
                  onCloseMobile();
                }}
                className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  activeView === 'discovery' &&
                  activeDiscoveryTab !== 'agent' &&
                  activeDiscoveryTab !== 'locators' &&
                  activeDiscoveryTab !== 'live' &&
                  activeDiscoveryTab !== 'repo'
                    ? 'bg-slate-100 text-slate-900 font-semibold'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2 truncate">
                  <MapIcon
                    className={`h-3.5 w-3.5 shrink-0 ${
                      activeView === 'discovery' &&
                      activeDiscoveryTab !== 'agent' &&
                      activeDiscoveryTab !== 'locators' &&
                      activeDiscoveryTab !== 'live' &&
                      activeDiscoveryTab !== 'repo'
                        ? 'text-blue-700'
                        : 'text-slate-400'
                    }`}
                  />
                  <span className="truncate">App Map &amp; Flows</span>
                </span>
                <span className="flex items-center gap-1.5 font-mono text-[11px] tabular-nums shrink-0">
                  {pendingDiscoveryQuestions > 0 && (
                    <span className="font-semibold text-amber-700" title="Pending Agent Questions">
                      {pendingDiscoveryQuestions}Q
                    </span>
                  )}
                  <span
                    className={
                      activeView === 'discovery' &&
                      activeDiscoveryTab !== 'agent' &&
                      activeDiscoveryTab !== 'locators' &&
                      activeDiscoveryTab !== 'live' &&
                      activeDiscoveryTab !== 'repo'
                        ? 'text-slate-900 font-semibold'
                        : 'text-slate-500'
                    }
                  >
                    {discoveredRoutesCount}
                  </span>
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (onSelectDiscoveryTab) {
                    onSelectDiscoveryTab('locators');
                  } else {
                    onSelectView('discovery');
                  }
                  onCloseMobile();
                }}
                className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  activeView === 'discovery' && activeDiscoveryTab === 'locators'
                    ? 'bg-slate-100 text-slate-900 font-semibold'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2 truncate">
                  <Crosshair
                    className={`h-3.5 w-3.5 shrink-0 ${
                      activeView === 'discovery' && activeDiscoveryTab === 'locators'
                        ? 'text-blue-700'
                        : 'text-slate-400'
                    }`}
                  />
                  <span className="truncate">Locators</span>
                </span>
                <span
                  className={`font-mono text-[11px] tabular-nums shrink-0 ${
                    activeView === 'discovery' && activeDiscoveryTab === 'locators'
                      ? 'text-slate-900 font-semibold'
                      : 'text-slate-500'
                  }`}
                  title={
                    totalLocatorsCount > 0
                      ? `${approvedLocatorsCount} verified/locked out of ${totalLocatorsCount} locators`
                      : 'Locator Registry'
                  }
                >
                  {approvedLocatorsCount > 0
                    ? `${approvedLocatorsCount}/${totalLocatorsCount}`
                    : totalLocatorsCount}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onSelectView('knowledge');
                  onCloseMobile();
                }}
                className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  activeView === 'knowledge'
                    ? 'bg-slate-100 text-slate-900 font-semibold'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2 truncate">
                  <BookOpen
                    className={`h-3.5 w-3.5 shrink-0 ${
                      activeView === 'knowledge' ? 'text-blue-700' : 'text-slate-400'
                    }`}
                  />
                  <span className="truncate">Knowledge Base</span>
                </span>
                <span
                  className={`font-mono text-[11px] tabular-nums shrink-0 ${
                    activeView === 'knowledge'
                      ? 'text-slate-900 font-semibold'
                      : 'text-slate-500'
                  }`}
                >
                  {activeKnowledgeCount}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onSelectView('requirements');
                  onCloseMobile();
                }}
                className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  activeView === 'requirements'
                    ? 'bg-slate-100 text-slate-900 font-semibold'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2 truncate">
                  <FileText
                    className={`h-3.5 w-3.5 shrink-0 ${
                      activeView === 'requirements' ? 'text-blue-700' : 'text-slate-400'
                    }`}
                  />
                  <span className="truncate">Requirements</span>
                </span>
                <span
                  className={`font-mono text-[11px] tabular-nums shrink-0 ${
                    activeView === 'requirements'
                      ? 'text-slate-900 font-semibold'
                      : 'text-slate-500'
                  }`}
                >
                  {totalRequirements}
                </span>
              </button>
            </div>
          )}
        </nav>

        {/* 2. Agentic QA Workspace */}
        <nav aria-label="Agentic QA Workspace" className="border-t border-slate-200 px-3 py-2.5">
          <button
            type="button"
            aria-expanded={qaWorkspaceNavExpanded}
            onClick={() => setQaWorkspaceNavExpanded((prev) => !prev)}
            className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              isQaWorkspaceActive
                ? 'text-blue-800'
                : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <span className="flex items-center gap-2 truncate">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-blue-700" />
              <span>Agentic QA Workspace</span>
            </span>
            {qaWorkspaceNavExpanded ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            )}
          </button>

          {qaWorkspaceNavExpanded && (
            <div className="mt-1 space-y-0.5 pl-2">
              {qaWorkspaceNavItems.map((item) => {
                const Icon = item.icon;
                const active = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectView(item.id);
                      onCloseMobile();
                    }}
                    className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-slate-100 text-slate-900 font-semibold'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <span className="flex items-center gap-2 truncate">
                      <Icon
                        className={`h-3.5 w-3.5 shrink-0 ${
                          active ? 'text-blue-700' : 'text-slate-400'
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {typeof item.count === 'number' && (
                      <span
                        className={`font-mono text-[11px] tabular-nums ${
                          active ? 'text-slate-900 font-semibold' : 'text-slate-500'
                        }`}
                      >
                        {item.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </nav>

        {/* 3. Automation Studio (Aligned with Dashboard Header) */}
        <nav
          aria-label="Automation Studio"
          className="border-t border-slate-200 px-3 py-2.5"
        >
          <button
            type="button"
            aria-expanded={automationNavExpanded}
            onClick={() => setAutomationNavExpanded((prev) => !prev)}
            className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
              activeView === 'automation'
                ? 'text-blue-800'
                : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <span className="flex items-center gap-2 truncate">
              <Code2 className="h-3.5 w-3.5 shrink-0 text-blue-700" />
              <span>Automation Studio</span>
            </span>
            {automationNavExpanded ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            )}
          </button>

          {automationNavExpanded && (
            <div className="mt-1 space-y-0.5 pl-2">
              {automationSubItems.map((sub) => {
                const Icon = sub.icon;
                const active = activeView === 'automation' && activeAutomationTab === sub.id;
                return (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => {
                      onSelectAutomationTab(sub.id);
                      onCloseMobile();
                    }}
                    className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-slate-100 text-slate-900 font-semibold'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <span className="flex items-center gap-2 truncate">
                      <Icon
                        className={`h-3.5 w-3.5 shrink-0 ${
                          active ? 'text-blue-700' : 'text-slate-400'
                        }`}
                      />
                      <span className="truncate">{sub.label}</span>
                    </span>
                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        active ? 'text-slate-900 font-semibold' : 'text-slate-500'
                      }`}
                    >
                      {sub.count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </nav>

        {/* 4. Bug Reporting (Separate Standalone Tab) */}
        <nav aria-label="Bug Reporting" className="border-t border-slate-200 px-3 py-2">
          <button
            type="button"
            onClick={() => {
              onSelectView('bugs');
              onCloseMobile();
            }}
            className={`flex w-full items-center justify-between rounded-md px-2.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              activeView === 'bugs'
                ? 'bg-slate-100 text-slate-900'
                : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
            }`}
          >
            <span className="flex items-center gap-2 truncate">
              <Bug
                className={`h-3.5 w-3.5 shrink-0 ${
                  openBugsCount > 0 ? 'text-red-600' : 'text-slate-500'
                }`}
              />
              <span>Bug Reporting</span>
            </span>
            <span
              className={`font-mono text-[11px] tabular-nums ${
                openBugsCount > 0 ? 'font-semibold text-red-700' : 'text-slate-500'
              }`}
            >
              {openBugsCount}
            </span>
          </button>
        </nav>
          </>
        )}
      </div>

      {/* Settings Navigation anchored above user footer */}
      <nav aria-label="Settings" className="border-t border-slate-200 px-3 py-2.5 space-y-0.5 bg-white">
        <button
          type="button"
          onClick={() => {
            onSelectSettings?.('profile');
            onCloseMobile();
          }}
          className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
            activeSettingsTab === 'profile'
              ? 'bg-slate-100 text-slate-900 font-semibold'
              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
          }`}
        >
          <Settings
            className={`h-3.5 w-3.5 shrink-0 ${
              activeSettingsTab === 'profile' ? 'text-blue-700' : 'text-slate-400'
            }`}
          />
          <span>Settings (Profile)</span>
        </button>

        <button
          type="button"
          onClick={() => {
            onSelectSettings?.('team');
            onCloseMobile();
          }}
          className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
            activeSettingsTab === 'team'
              ? 'bg-slate-100 text-slate-900 font-semibold'
              : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
          }`}
        >
          <Users
            className={`h-3.5 w-3.5 shrink-0 ${
              activeSettingsTab === 'team' ? 'text-blue-700' : 'text-slate-400'
            }`}
          />
          <span>Team &amp; Invitations</span>
        </button>
      </nav>

      {/* Latest Run Progress Footer */}
      {latestRun && latestRunStats && (
        <div className="border-t border-slate-200 bg-slate-50/70 px-5 py-3">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="truncate font-medium text-slate-600" title={latestRun.name}>
              Latest Run · {latestRun.id}
            </span>
            <span className="font-mono tabular-nums text-slate-700 shrink-0">
              {latestRunTotal - latestRunStats.notRun}/{latestRunTotal}
            </span>
          </div>

          <div className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
            {latestRunTotal > 0 && (
              <>
                <div
                  className="bg-emerald-600 transition-all"
                  style={{ width: `${(latestRunStats.pass / latestRunTotal) * 100}%` }}
                />
                <div
                  className="bg-red-600 transition-all"
                  style={{ width: `${(latestRunStats.fail / latestRunTotal) * 100}%` }}
                />
                <div
                  className="bg-amber-500 transition-all"
                  style={{
                    width: `${((latestRunStats.blocked + latestRunStats.retest) / latestRunTotal) * 100}%`,
                  }}
                />
              </>
            )}
          </div>

          <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11px] tabular-nums">
            <div className="flex items-center justify-between">
              <span className="text-emerald-700">Pass</span>
              <span className="font-mono text-slate-700">{latestRunStats.pass}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-red-700">Fail</span>
              <span className="font-mono text-slate-700">{latestRunStats.fail}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-amber-700">Blocked / Retest</span>
              <span className="font-mono text-slate-700">
                {latestRunStats.blocked + latestRunStats.retest}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Not Run</span>
              <span className="font-mono text-slate-700">{latestRunStats.notRun}</span>
            </div>
          </div>
        </div>
      )}

      {/* User Account & Logout Footer */}
      {userProfile && (
        <div className="border-t border-slate-200 bg-white px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-semibold text-slate-900">
                {userProfile.fullName}
              </div>
              <div className="truncate text-[11px] text-slate-500">{userProfile.email}</div>
            </div>
            {onLogout && (
              <button
                type="button"
                onClick={onLogout}
                title="Sign out"
                aria-label="Sign out"
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 hover:text-red-700 shrink-0 whitespace-nowrap"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Log out</span>
              </button>
            )}
          </div>
        </div>
      )}
    </aside>
  );

  return (
    <>
      <div className="hidden lg:block h-full">{sidebarContent}</div>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{sidebarContent}</div>
        </div>
      )}
    </>
  );
}

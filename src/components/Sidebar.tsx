import { useEffect, useState } from 'react';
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
  GitBranch,
  Globe,
  Layers,
  LayoutDashboard,
  LogOut,
  Map as MapIcon,
  Play,
  PlayCircle,
  Radio,
  Repeat,
  Settings,
  Sparkles,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import type { ProjectRole, UserProfile } from '../types/auth';
import { isBugActive, type QAProject } from '../types/qa';
import { getProjectConfiguredEnvironments } from '../utils/automationWorkspace';
import type { AutomationSubTab } from './AutomationStudioView';

export type DiscoveryNavTab = 'chat' | 'api' | 'agent' | 'map' | 'locators' | 'flows' | 'questions';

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
  activeProject: QAProject | null;
  activeProjectRole?: ProjectRole | null;
  userProfile?: UserProfile | null;
  activeView: WorkspaceView;
  activeSettingsTab?: 'profile' | 'team' | null;
  activeDiscoveryTab?: DiscoveryNavTab;
  activeAutomationTab: AutomationSubTab;
  onSelectView: (view: WorkspaceView) => void;
  onSelectDiscoveryTab?: (tab: DiscoveryNavTab) => void;
  onSelectAutomationTab: (tab: AutomationSubTab) => void;
  onSelectSettings?: (tab: 'profile' | 'team') => void;
  onLogout?: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  activeProject,
  userProfile = null,
  activeView,
  activeSettingsTab = null,
  activeDiscoveryTab = 'chat',
  activeAutomationTab,
  onSelectView,
  onSelectDiscoveryTab,
  onSelectAutomationTab,
  onSelectSettings,
  onLogout,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [discoveryNavExpanded, setDiscoveryNavExpanded] = useState(true);
  const [qaWorkspaceNavExpanded, setQaWorkspaceNavExpanded] = useState(true);
  const [automationNavExpanded, setAutomationNavExpanded] = useState(true);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setAccountMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [accountMenuOpen]);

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
  const openAgentFindingsCount =
    activeProject?.appDiscovery?.agentFindings?.filter((f) => f.status === 'open').length ?? 0;
  const totalCases = activeProject?.suites.reduce((sum, s) => sum + s.testCases.length, 0) ?? 0;
  const totalRequirements =
    (activeProject?.suites.reduce((sum, s) => sum + s.requirements.length, 0) ?? 0) +
    (activeProject?.customRequirements?.length ?? 0);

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

      {/* Scrollable Lifecycle Navigation */}
      <div className="flex-1 overflow-y-auto">
        {activeProject && (
          <>
            {/* Dashboard */}
            <div className="px-3 py-2.5">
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
            </div>

            {/* 1. AI Explore (Autonomous Browser QA, App Map & Flows, Locators, Knowledge Base, Requirements) */}
            <nav aria-label="AI Explore" className="border-t border-slate-200 px-3 py-2.5">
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
                  <span>AI Explore</span>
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
                        onSelectDiscoveryTab('chat');
                      } else {
                        onSelectView('discovery');
                      }
                      onCloseMobile();
                    }}
                    className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      activeView === 'discovery' && activeDiscoveryTab === 'chat'
                        ? 'bg-slate-100 text-slate-900 font-semibold'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <span className="flex items-center gap-2 truncate">
                      <Bot
                        className={`h-3.5 w-3.5 shrink-0 ${
                          activeView === 'discovery' && activeDiscoveryTab === 'chat'
                            ? 'text-blue-700'
                            : 'text-slate-400'
                        }`}
                      />
                      <span className="truncate">QA Chat Browser</span>
                    </span>
                    {openAgentFindingsCount > 0 && (
                      <span className="font-mono text-[11px] font-semibold text-red-700 shrink-0 tabular-nums">
                        {openAgentFindingsCount}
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
                      activeDiscoveryTab !== 'chat' &&
                      activeDiscoveryTab !== 'locators'
                        ? 'bg-slate-100 text-slate-900 font-semibold'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <span className="flex items-center gap-2 truncate">
                      <MapIcon
                        className={`h-3.5 w-3.5 shrink-0 ${
                          activeView === 'discovery' &&
                          activeDiscoveryTab !== 'chat' &&
                          activeDiscoveryTab !== 'locators'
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
                          activeDiscoveryTab !== 'chat' &&
                          activeDiscoveryTab !== 'locators'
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

      {/* User Account Footer with Settings Menu & Logout */}
      {userProfile && (
        <div className="relative border-t border-slate-200 bg-white px-4 py-3">
          {accountMenuOpen && (
            <>
              <div
                className="fixed inset-0 z-20"
                onClick={() => setAccountMenuOpen(false)}
                aria-hidden="true"
              />
              <div
                role="menu"
                aria-label="Account and workspace settings"
                className="absolute bottom-full right-3 z-30 mb-2 w-52 rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAccountMenuOpen(false);
                    onSelectSettings?.('profile');
                    onCloseMobile();
                  }}
                  className={`flex w-full items-center gap-2.5 px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                    activeSettingsTab === 'profile'
                      ? 'bg-blue-50/70 text-blue-700 font-semibold'
                      : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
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
                  role="menuitem"
                  onClick={() => {
                    setAccountMenuOpen(false);
                    onSelectSettings?.('team');
                    onCloseMobile();
                  }}
                  className={`flex w-full items-center gap-2.5 px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                    activeSettingsTab === 'team'
                      ? 'bg-blue-50/70 text-blue-700 font-semibold'
                      : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <Users
                    className={`h-3.5 w-3.5 shrink-0 ${
                      activeSettingsTab === 'team' ? 'text-blue-700' : 'text-slate-400'
                    }`}
                  />
                  <span>Team &amp; Invitations</span>
                </button>
              </div>
            </>
          )}

          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-semibold text-slate-900">
                {userProfile.fullName}
              </div>
              <div className="truncate text-[11px] text-slate-500">{userProfile.email}</div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={accountMenuOpen}
                aria-label="Settings and team menu"
                title="Settings & Team"
                onClick={() => setAccountMenuOpen((prev) => !prev)}
                className={`inline-flex h-8 w-8 items-center justify-center rounded-md border transition-colors ${
                  accountMenuOpen || activeSettingsTab !== null
                    ? 'border-blue-200 bg-blue-50 text-blue-700'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Settings className="h-4 w-4" />
              </button>

              {onLogout && (
                <button
                  type="button"
                  onClick={onLogout}
                  title="Log out"
                  aria-label="Log out"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              )}
            </div>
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

import { useCallback, useEffect, useMemo, useState } from 'react';
import { folderStatus, NotOnThisComputer, type FolderStatus } from '../services/automationProjectApi';
import type { ProjectAutomationWorkspace, QAProject, SelfHealEvent } from '../types/qa';
import { buildFramework, languageOf } from '../utils/framework';
import { realHeals } from '../utils/framework/results';
import { AutomationFrameworkPanel } from './AutomationFrameworkPanel';
import { AutomationHealingPanel } from './AutomationHealingPanel';
import { AutomationRunPanel } from './AutomationRunPanel';

export type AutomationSubTab = 'framework' | 'runs' | 'self-healing';

export const AUTOMATION_TAB_LABELS: Record<AutomationSubTab, string> = {
  framework: 'Framework',
  runs: 'Run & Reports',
  'self-healing': 'Self-Healing',
};

export interface AutomationStudioViewProps {
  project: QAProject;
  activeTab: AutomationSubTab;
  onChangeTab: (tab: AutomationSubTab) => void;
  onUpdateWorkspace: (updater: (ws: ProjectAutomationWorkspace) => ProjectAutomationWorkspace) => void;
  onUpdateProject: (updater: (project: QAProject) => QAProject) => void;
  onActivity: (title: string, detail: string) => void;
  onRecordCases: (refs: Array<{ suiteId: string; testCaseId: string }>) => void;
  onApplyHeal: (event: SelfHealEvent) => void;
  onOpenCases: () => void;
}

/** What the panels need to know about the project folder. */
export interface FolderInfo {
  status: FolderStatus | null;
  error: string;
  /** False when TestWeave runs on a server and can't reach the tester's computer */
  here: boolean;
  refresh: () => Promise<void>;
}

export function AutomationStudioView(props: AutomationStudioViewProps) {
  const { project, activeTab, onChangeTab } = props;
  const workspace = project.automationWorkspace!;
  const language = languageOf(workspace.framework);
  const build = useMemo(() => buildFramework(project, language), [project, language]);
  const files = useMemo(() => build.files.map(({ path, content }) => ({ path, content })), [build]);
  const folder = workspace.localProjectPath;

  const [status, setStatus] = useState<FolderStatus | null>(null);
  const [error, setError] = useState('');
  const [here, setHere] = useState(true);

  const refresh = useCallback(async () => {
    try {
      setStatus(await folderStatus(folder, files));
      setError('');
      setHere(true);
    } catch (err) {
      setStatus(null);
      if (err instanceof NotOnThisComputer) setHere(false);
      else setError(err instanceof Error ? err.message : 'The folder could not be checked.');
    }
  }, [folder, files]);

  useEffect(() => { void refresh(); }, [refresh]);

  const pending = realHeals(workspace).filter((h) => h.status === 'Pending').length;
  const info: FolderInfo = { status, error, here, refresh };

  return (
    <div className="relative flex-1 overflow-y-auto">
      <div className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6 lg:px-8">
        <header>
          <h1 className="font-display text-xl font-bold text-slate-900">Automation Studio</h1>
          <p className="mt-1 text-sm text-slate-600">A Playwright test project made from your saved test cases and locators. It is normal code: run it here, in VS Code or in GitHub.</p>
        </header>
        <div role="tablist" aria-label="Automation Studio" className="flex gap-1 border-b border-slate-200">
          {(Object.keys(AUTOMATION_TAB_LABELS) as AutomationSubTab[]).map((tab) => (
            <button
              key={tab} type="button" role="tab" aria-selected={activeTab === tab} onClick={() => onChangeTab(tab)}
              className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap ${activeTab === tab ? 'border-blue-700 text-blue-800' : 'border-transparent text-slate-600 hover:text-slate-900'}`}
            >
              {AUTOMATION_TAB_LABELS[tab]}{tab === 'self-healing' && pending > 0 ? ` (${pending})` : ''}
            </button>
          ))}
        </div>
        {activeTab === 'framework' && <AutomationFrameworkPanel {...props} workspace={workspace} language={language} build={build} files={files} folderInfo={info} />}
        {activeTab === 'runs' && <AutomationRunPanel {...props} workspace={workspace} language={language} build={build} files={files} folderInfo={info} />}
        {activeTab === 'self-healing' && <AutomationHealingPanel {...props} workspace={workspace} />}
      </div>
    </div>
  );
}

export interface StudioPanelProps extends AutomationStudioViewProps {
  workspace: ProjectAutomationWorkspace;
  language: ReturnType<typeof languageOf>;
  build: ReturnType<typeof buildFramework>;
  files: Array<{ path: string; content: string }>;
  folderInfo: FolderInfo;
}

export const PRIMARY = 'inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50';
export const SECONDARY = 'inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50';
export const FIELD = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20';
export const CARD = 'rounded-xl border border-slate-200 bg-white';
export const messageOf = (err: unknown) => (err instanceof Error ? err.message : 'This did not work. Try again.');

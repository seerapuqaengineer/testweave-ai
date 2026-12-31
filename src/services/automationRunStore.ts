/** The test run in progress. Lives outside React, so its result is saved even when the tester opens another screen. */
import { useSyncExternalStore } from 'react';
import type { RunInfo, RunTarget } from '../utils/framework/results';
import { runState, startExistingRun, startRun, stopRun, type RunState } from './automationProjectApi';

export interface AutomationRunState {
  projectId: string | null;
  folder: string;
  info: Omit<RunInfo, 'startedAt' | 'finishedAt'> | null;
  /** The test run in Test Runs that gets the results. Without it a new one is made. */
  target: RunTarget | null;
  run: RunState | null;
  error: string;
  /** True until the project has stored the result */
  unsaved: boolean;
}

const KEY = 'testweave.automationRun';
const EMPTY: AutomationRunState = { projectId: null, folder: '', info: null, target: null, run: null, error: '', unsaved: false };
let state = EMPTY;
const listeners = new Set<() => void>();
const set = (next: Partial<AutomationRunState>) => { state = { ...state, ...next }; listeners.forEach((l) => l()); };

export const isRunning = (run: RunState | null) => run?.status === 'installing' || run?.status === 'running';

async function follow(id: string) {
  let failures = 0;
  for (;;) {
    try {
      const run = await runState(id);
      if (state.run && state.run.id !== id) return;
      failures = 0;
      const finished = !isRunning(run);
      set({ run, error: run.error ?? '', unsaved: finished && Boolean(run.report) });
      if (finished) {
        sessionStorage.removeItem(KEY);
        return;
      }
    } catch (err) {
      failures += 1;
      if (failures > 4) {
        sessionStorage.removeItem(KEY);
        set({ run: null, error: err instanceof Error ? err.message : 'The run can no longer be followed.' });
        return;
      }
    }
    await new Promise((r) => setTimeout(r, 1_000));
  }
}

export async function startAutomationRun(projectId: string, folder: string, info: NonNullable<AutomationRunState['info']>, what: { file?: string; lastFailed?: boolean; tests?: Array<{ file: string; name: string }>; target?: RunTarget; existing?: { project: string } }) {
  if (isRunning(state.run)) return;
  const { target = null, existing, ...chosen } = what;
  const { id } = existing ? await startExistingRun(folder, { project: existing.project, headed: !info.headless, file: chosen.file, tests: chosen.tests }) : await startRun(projectId, folder, { browser: info.browser.toLowerCase(), headed: !info.headless, selfHeal: info.selfHeal, baseUrl: info.baseUrl, ...chosen });
  set({ projectId, folder, info, target, error: '', unsaved: false, run: { id, language: 'playwright-ts', status: 'installing', log: '', startedAt: new Date().toISOString() } });
  sessionStorage.setItem(KEY, JSON.stringify({ id, projectId, folder, info, target }));
  void follow(id);
}

export const stopAutomationRun = () => (state.run ? stopRun(state.run.id).catch(() => {}) : undefined);
export const markAutomationRunSaved = () => set({ unsaved: false });

export const useAutomationRun = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state);

// After a page reload, keep following the run that was going on
try {
  const saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
  if (saved?.id) {
    state = { ...EMPTY, projectId: saved.projectId, folder: saved.folder, info: saved.info, target: saved.target ?? null };
    void follow(saved.id);
  }
} catch {
  sessionStorage.removeItem(KEY);
}

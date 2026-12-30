/** State of the QA Chat browser. Lives outside React, so a run keeps going when the tester switches tabs. */
import { useSyncExternalStore } from 'react';
import type { DiscoveredApiEndpoint, DiscoveryLocatorTier, DiscoveryRegionKind } from '../types/qa';

export interface QaLocator {
  id: string;
  label: string;
  selector: string;
  tier: DiscoveryLocatorTier;
  region: DiscoveryRegionKind;
  elementType: string;
}

export interface QaBrowserStep {
  n: number;
  task: number;
  action: string;
  text: string;
  status: 'pass' | 'fail' | 'info';
  route: string;
  locator?: QaLocator;
  value?: string;
  detail?: string;
  ms: number;
  api?: { method: string; url: string; body?: unknown; status: number; loggedOut: boolean };
}

export interface QaBrowserPage {
  route: string;
  url: string;
  title: string;
  locators: QaLocator[];
}

export interface QaBrowserBug {
  id: string;
  title: string;
  severity: 'Critical' | 'High' | 'Medium' | 'Low';
  expected: string;
  actual: string;
  route: string;
  url: string;
}

export interface QaChatEntry {
  from: 'user' | 'agent';
  text: string;
  options?: string[];
  kind?: 'question' | 'result' | 'error';
  result?: string;
}

export interface QaFinishedTask {
  task: number;
  result: string;
  title: string;
  passed: number;
  failed: number;
}

export interface QaBrowserState {
  sessionId: string | null;
  projectId: string | null;
  mode: 'local' | 'cloud';
  startUrl: string;
  opening: boolean;
  busy: boolean;
  waiting: boolean;
  error: string | null;
  note: string | null;
  chat: QaChatEntry[];
  steps: QaBrowserStep[];
  pages: QaBrowserPage[];
  apis: DiscoveredApiEndpoint[];
  bugs: QaBrowserBug[];
  finished: QaFinishedTask[];
  view: { url: string; title: string; image: string } | null;
  /** Goes up when a message is finished, so new pages and API calls get saved to the project. */
  revision: number;
}

const EMPTY: QaBrowserState = {
  sessionId: null, projectId: null, mode: 'local', startUrl: '', opening: false, busy: false, waiting: false, error: null, note: null,
  chat: [], steps: [], pages: [], apis: [], bugs: [], finished: [], view: null, revision: 0,
};
const BASE = '/api/qa-browser';
const KEY = 'testweave.qaBrowser';

let state: QaBrowserState = EMPTY;
const listeners = new Set<() => void>();
const set = (patch: Partial<QaBrowserState>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};

export const useQaBrowser = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state);

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { ...init, headers: { 'Content-Type': 'application/json' } }).catch(() => {
    throw new Error('The TestWeave server is not running. Start it with "npm run dev".');
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error || `The server answered with an error (${res.status}).`);
  return body as T;
}

type ServerState = Pick<QaBrowserState, 'mode' | 'startUrl' | 'busy' | 'waiting' | 'chat' | 'steps' | 'pages' | 'apis' | 'bugs' | 'view'> & { id: string };

export const fetchQaBrowserOptions = () => call<{ cloudReady: boolean; model: string }>('/options');

export async function openQaBrowser(input: { projectId: string; url: string; mode: 'local' | 'cloud'; visible: boolean; safeMode: boolean; secrets: Record<string, string> }) {
  set({ ...EMPTY, projectId: input.projectId, opening: true });
  try {
    const { id, ...s } = await call<ServerState>('/sessions', { method: 'POST', body: JSON.stringify(input) });
    sessionStorage.setItem(KEY, JSON.stringify({ id, projectId: input.projectId }));
    set({ ...s, view: s.view ?? null, sessionId: id, opening: false, revision: 1 });
  } catch (err) {
    set({ opening: false, error: err instanceof Error ? err.message : String(err) });
  }
}

/** After a page reload: show the browser that is still open. */
export async function restoreQaBrowser() {
  if (state.sessionId || state.opening) return;
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { id: string; projectId: string } | null;
    if (!saved) return;
    const { id, ...s } = await call<ServerState>(`/sessions/${saved.id}`);
    set({ ...s, view: s.view ?? null, sessionId: id, projectId: saved.projectId });
  } catch {
    sessionStorage.removeItem(KEY);
  }
}

export async function closeQaBrowser() {
  const id = state.sessionId;
  sessionStorage.removeItem(KEY);
  set({ sessionId: null, busy: false, waiting: false });
  if (id) await call(`/sessions/${id}`, { method: 'DELETE' }).catch(() => {});
}

/** Forget the closed session, which brings back the start form. */
export const resetQaBrowser = () => set(EMPTY);

export async function stopQaBrowser() {
  if (state.sessionId) await call(`/sessions/${state.sessionId}/stop`, { method: 'POST' }).catch(() => {});
}

const upsert = <T,>(list: T[], item: T, same: (a: T) => boolean) => (list.some(same) ? list.map((x) => (same(x) ? item : x)) : [...list, item]);

function onEvent(event: string, data: never) {
  if (event === 'chat') set({ chat: [...state.chat, data], note: null });
  else if (event === 'step') set({ steps: [...state.steps, data], note: null });
  else if (event === 'view') set({ view: data });
  else if (event === 'page') set({ pages: upsert(state.pages, data as QaBrowserPage, (p) => p.route === (data as QaBrowserPage).route) });
  else if (event === 'api') set({ apis: upsert(state.apis, data as DiscoveredApiEndpoint, (a) => a.id === (data as DiscoveredApiEndpoint).id) });
  else if (event === 'bug') set({ bugs: [...state.bugs, data] });
  else if (event === 'note') set({ note: (data as { text: string }).text });
  else if (event === 'done') set({ finished: [...state.finished, data] });
  else if (event === 'end') {
    const { waiting, closed } = data as { waiting: boolean; closed: boolean };
    set({ busy: false, waiting, note: null, revision: state.revision + 1, ...(closed ? { sessionId: null } : {}) });
  }
}

export async function sendToQaBrowser(text: string) {
  const id = state.sessionId;
  if (!id || state.busy || !text.trim()) return;
  set({ busy: true, waiting: false, error: null });
  try {
    const res = await fetch(`${BASE}/sessions/${id}/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
    if (!res.ok || !res.body) {
      const body = await res.json().catch(() => ({}));
      if (res.status === 404) set({ sessionId: null });
      throw new Error(body?.error || 'The message could not be sent.');
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      for (let i = buffer.indexOf('\n\n'); i >= 0; i = buffer.indexOf('\n\n')) {
        const block = buffer.slice(0, i);
        buffer = buffer.slice(i + 2);
        const event = /^event: (.*)$/m.exec(block)?.[1];
        const data = /^data: (.*)$/m.exec(block)?.[1];
        if (event && data) onEvent(event, JSON.parse(data) as never);
      }
    }
  } catch (err) {
    set({ error: err instanceof Error ? err.message : String(err) });
  } finally {
    if (state.busy) set({ busy: false });
  }
}

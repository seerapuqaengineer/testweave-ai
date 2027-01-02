/** State of the AI Tester. Lives outside React, so a run keeps going when the tester switches tabs. */
import { useSyncExternalStore } from 'react';
import type { DiscoveredApiEndpoint, DiscoveredModule, DiscoveryLocatorTier, DiscoveryRegionKind } from '../types/qa';
import type { AiUsage } from './aiUsage';
import { authorizedFetch } from './authorizedFetch';

export interface QaLocator {
  id: string;
  label: string;
  selector: string;
  tier: DiscoveryLocatorTier;
  region: DiscoveryRegionKind;
  elementType: string;
  fallbackSelectors?: string[];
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
  evidence?: string[];
}

/** An error behind the page, recorded by the browser. "serious" ones are always a defect. */
export interface QaBrowserProblem {
  id: string;
  kind: 'script' | 'console' | 'api' | 'network';
  serious: boolean;
  text: string;
  route: string;
  during: string;
  task: number;
  step: number;
  count: number;
  thirdParty: boolean;
}

export interface QaChatEntry {
  from: 'user' | 'agent';
  text: string;
  /** Pictures the tester added, as data URLs */
  images?: string[];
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

/** A test case proposed after a session. "untested" ones are ideas: nobody has run them yet. */
export interface QaReviewCase {
  id: string;
  title: string;
  area: string;
  kind: string;
  priority: string;
  stepNumbers: number[];
  steps: string[];
  expected: string[];
  testData?: string[];
  result: 'passed' | 'failed' | 'untested';
}

export interface QaReviewRequirement {
  id: string;
  existingId?: string;
  title: string;
  description: string;
  module: string;
  route: string;
  priority: string;
  acceptanceCriteria: string[];
  cases: QaReviewCase[];
}

export interface QaReview {
  requirements: QaReviewRequirement[];
  rules: Array<{ id: string; title: string; content: string }>;
}

/** A saved test case the tester asked to run. */
export interface QaCaseRun {
  projectId: string;
  suiteId: string;
  caseId: string;
  title: string;
  message: string;
  rules: string;
  /** Keys of the test logins it types */
  logins: string[];
}

export interface QaCaseResult extends QaCaseRun {
  id: string;
  sessionId: string;
  startUrl: string;
  result: string;
  summary: string;
  steps: QaBrowserStep[];
  finishedAt: string;
}

export interface QaBrowserState {
  sessionId: string | null;
  projectId: string | null;
  mode: 'local' | 'cloud';
  startUrl: string;
  opening: boolean;
  /** The current test is being ended, to start a new one in the same browser */
  ending: boolean;
  busy: boolean;
  waiting: boolean;
  error: string | null;
  note: string | null;
  chat: QaChatEntry[];
  steps: QaBrowserStep[];
  pages: QaBrowserPage[];
  apis: DiscoveredApiEndpoint[];
  bugs: QaBrowserBug[];
  problems: QaBrowserProblem[];
  modules: DiscoveredModule[];
  /** Pages the application links to that were not opened in this session */
  unopened: Array<{ route: string; label: string }>;
  finished: QaFinishedTask[];
  view: { url: string; title: string; image: string } | null;
  /** Goes up when a message is finished, so new pages and API calls get saved to the project. */
  revision: number;
  review: QaReview | null;
  reviewing: boolean;
  reviewError: string | null;
  /** How many steps the last review covered, so the same session is not reviewed twice. */
  reviewedSteps: number;
  /** Saved test cases waiting for their turn, the one being run, and results not yet stored in the project. */
  queue: QaCaseRun[];
  running: (QaCaseRun & { hadWork: boolean }) | null;
  caseResults: QaCaseResult[];
  caseNotice: string;
  /** Logins given in the chat, which can be saved for next time */
  typedLogins: Array<{ key: string; username: string }>;
  /** Text another screen prepared for the chat box. Not sent until the tester presses Send. */
  draft: string;
  /** Tokens of the whole session, and of the last message */
  usage: AiUsage | null;
  lastUsage: AiUsage | null;
}

const EMPTY: QaBrowserState = {
  sessionId: null, projectId: null, mode: 'local', startUrl: '', opening: false, ending: false, busy: false, waiting: false, error: null, note: null,
  chat: [], steps: [], pages: [], apis: [], bugs: [], problems: [], modules: [], unopened: [], finished: [], view: null, revision: 0,
  review: null, reviewing: false, reviewError: null, reviewedSteps: 0,
  queue: [], running: null, caseResults: [], caseNotice: '', draft: '', typedLogins: [], usage: null, lastUsage: null,
};
const BASE = '/api/qa-browser';
const KEY = 'testweave.qaBrowser';

let state: QaBrowserState = EMPTY;
/** Goes up with every new test. Answers that still arrive for an older one are ignored. */
let testNumber = 0;
const listeners = new Set<() => void>();
const set = (patch: Partial<QaBrowserState>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};

export const useQaBrowser = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state);

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await authorizedFetch(`${BASE}${path}`, { ...init, headers: { 'Content-Type': 'application/json' } }).catch(() => {
    throw new Error('The TestWeave server is not running. Start it with "npm run dev".');
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error || `The server answered with an error (${res.status}).`);
  return body as T;
}

type ServerState = Pick<QaBrowserState, 'mode' | 'startUrl' | 'busy' | 'waiting' | 'chat' | 'steps' | 'pages' | 'apis' | 'bugs' | 'problems' | 'modules' | 'unopened' | 'view' | 'typedLogins' | 'usage'> & { id: string };

export const fetchQaBrowserOptions = () => call<{ cloudReady: boolean; model: string }>('/options');

export async function openQaBrowser(input: { projectId: string; url: string; mode: 'local' | 'cloud'; visible: boolean; safeMode: boolean; secrets: Record<string, string>; rules: string; modules: DiscoveredModule[] }) {
  // Test cases chosen before the browser was open run in it, and a prepared request goes into its chat box
  testNumber += 1;
  const { queue, caseResults, draft } = state;
  set({ ...EMPTY, queue: queue.filter((c) => c.projectId === input.projectId), caseResults, draft, projectId: input.projectId, opening: true });
  try {
    const { id, ...s } = await call<ServerState>('/sessions', { method: 'POST', body: JSON.stringify(input) });
    sessionStorage.setItem(KEY, JSON.stringify({ id, projectId: input.projectId }));
    set({ ...s, view: s.view ?? null, sessionId: id, opening: false, revision: 1 });
    runNextCase();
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
  set({ sessionId: null, busy: false, waiting: false, queue: [], running: null });
  if (id) await call(`/sessions/${id}`, { method: 'DELETE' }).catch(() => {});
}

/** Forget the closed session, which brings back the start form. */
export const resetQaBrowser = () => { testNumber += 1; set({ ...EMPTY, caseResults: state.caseResults }); };

/** True when ending the test now would lose steps or a review that were not saved. */
export const hasUnsavedTest = (s: QaBrowserState) => hasWorkToReview(s) || s.reviewing || Boolean(s.review?.requirements.length || s.review?.rules.length);

/** Ends the current test, also in the middle of a step or a question, and starts a clean one. The browser stays open. */
export async function newQaTest() {
  const id = state.sessionId;
  if (!id) { resetQaBrowser(); return; }
  if (state.ending) return;
  testNumber += 1;
  set({ ending: true, error: null, queue: [], running: null });
  try {
    const { id: _, ...s } = await call<ServerState>(`/sessions/${id}/new`, { method: 'POST' });
    set({ ...s, view: s.view ?? null, waiting: false, finished: [], note: null, review: null, reviewing: false, reviewError: null, reviewedSteps: 0, caseNotice: '', lastUsage: null, revision: state.revision + 1, ending: false });
  } catch (err) {
    set({ ending: false, busy: false, waiting: false, error: err instanceof Error ? err.message : String(err) });
    await checkQaBrowserOpen();
  }
}

/** Stops the current work and waits until it has really stopped. */
export async function stopQaBrowserAndWait() {
  await stopQaBrowser();
  for (let i = 0; state.busy && i < 150; i += 1) await new Promise((r) => setTimeout(r, 200));
}

/** Saves a login that was given in the chat, or only stops asking about it. */
export async function saveTypedLogin(key: string, role: string) {
  const { typedLogins } = await call<Pick<QaBrowserState, 'typedLogins'>>(`/sessions/${state.sessionId}/save-login`, { method: 'POST', body: JSON.stringify({ key, role }) });
  set({ typedLogins });
}
export const skipTypedLogin = (key: string) => set({ typedLogins: state.typedLogins.filter((l) => l.key !== key) });

export async function stopQaBrowser() {
  if (state.sessionId) await call(`/sessions/${state.sessionId}/stop`, { method: 'POST' }).catch(() => {});
}

const upsert = <T,>(list: T[], item: T, same: (a: T) => boolean) => (list.some(same) ? list.map((x) => (same(x) ? item : x)) : [...list, item]);

function onEvent(event: string, data: never) {
  if (event === 'chat') set({ chat: [...state.chat, data], note: null });
  else if (event === 'step') set({ steps: [...state.steps, data], note: null });
  else if (event === 'steps') set({ steps: data });
  else if (event === 'logins') set({ typedLogins: data });
  else if (event === 'view') set({ view: data });
  else if (event === 'page') set({ pages: upsert(state.pages, data as QaBrowserPage, (p) => p.route === (data as QaBrowserPage).route) });
  else if (event === 'api') set({ apis: upsert(state.apis, data as DiscoveredApiEndpoint, (a) => a.id === (data as DiscoveredApiEndpoint).id) });
  else if (event === 'bug') set({ bugs: [...state.bugs, data] });
  else if (event === 'problem') set({ problems: upsert(state.problems, data as QaBrowserProblem, (p) => p.id === (data as QaBrowserProblem).id) });
  else if (event === 'modules') set({ modules: data });
  else if (event === 'unopened') set({ unopened: data });
  else if (event === 'note') set({ note: (data as { text: string }).text });
  else if (event === 'done') {
    const done = data as QaFinishedTask;
    set({ finished: [...state.finished, done] });
    if (state.running) {
      const { hadWork, ...run } = state.running;
      const said = state.chat[state.chat.length - 1];
      set({
        running: null,
        // A saved case needs no new requirement or test case at the end of the session
        ...(hadWork ? {} : { reviewedSteps: state.steps.length }),
        caseResults: [...state.caseResults, {
          ...run, id: crypto.randomUUID(), sessionId: state.sessionId ?? '', startUrl: state.startUrl, result: done.result,
          summary: said?.kind === 'result' ? said.text : done.title, steps: state.steps.filter((x) => x.task === done.task), finishedAt: new Date().toISOString(),
        }],
      });
    }
  }
  else if (event === 'end') {
    const { waiting, closed, used, usage } = data as { waiting: boolean; closed: boolean; used?: AiUsage; usage?: AiUsage };
    set({ busy: false, waiting, usage: usage ?? null, lastUsage: used ?? null, note: null, revision: state.revision + 1, ...(closed ? { sessionId: null } : {}) });
  }
}

/** The tester may close the browser window by hand. */
export async function checkQaBrowserOpen() {
  const id = state.sessionId;
  if (!id || state.busy) return;
  const answer = await call<{ open: boolean }>(`/sessions/${id}/alive`).catch(() => null);
  if (answer?.open === false && state.sessionId === id && !state.busy) {
    sessionStorage.removeItem(KEY);
    set({ sessionId: null, waiting: false });
  }
}

/** True when something was tested since the last review. The first step only opens the application. */
export const hasWorkToReview = (s: QaBrowserState) => s.steps.length > s.reviewedSteps && s.steps.some((x) => x.task > 0);

/** Asks the AI for requirements, test cases and rules from everything done in this session. */
export async function reviewQaBrowser(context: { existingRequirements: Array<{ id: string; title: string }>; existingCases: string[]; modules: string[]; rules: string }) {
  if (state.reviewing || state.busy) return;
  const covered = state.steps.length;
  const mine = testNumber;
  const { startUrl } = state;
  set({ reviewing: true, reviewError: null, review: null, reviewedSteps: covered });
  try {
    const review = await call<QaReview>('/review', {
      method: 'POST',
      body: JSON.stringify({
        ...context,
        application: startUrl,
        steps: state.steps.map(({ n, task, text, status, detail, route }) => ({ n, task, text, status, detail, route })),
        chat: state.chat.map(({ from, text }) => ({ from, text })),
        bugs: state.bugs.map(({ title, expected, actual, route }) => ({ title, expected, actual, route })),
        errors: state.problems.filter((p) => !p.thirdParty).slice(0, 60).map(({ text, serious, route, during, step }) => ({ text, serious, route, during, step })),
        modules: [...new Set([...state.modules.map((m) => m.name), ...context.modules])],
        pages: state.pages.map((p) => ({ route: p.route, title: p.title, controls: p.locators.slice(0, 40).map((l) => `${l.elementType} ${l.label}`) })),
        apis: state.apis.filter((a) => !a.thirdParty).map((a) => ({ call: `${a.method} ${a.pathPattern}`, statuses: a.statuses, needsLogin: a.authenticated })),
      }),
    });
    if (mine === testNumber) set({ review, reviewing: false });
  } catch (err) {
    if (mine === testNumber) set({ reviewing: false, reviewError: err instanceof Error ? err.message : String(err) });
  }
}

export const clearQaReview = () => set({ review: null, reviewError: null });

export const useQaCaseResults = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state.caseResults);
export const takeQaCaseResults = (ids: string[], notice: string) => set({ caseResults: state.caseResults.filter((r) => !ids.includes(r.id)), caseNotice: notice });
export const setQaDraft = (draft: string) => set({ draft });
export const clearQaCaseNotice = () => set({ caseNotice: '' });
export const clearQaCaseQueue = () => set({ queue: [] });

/** Runs saved test cases one after another, now or as soon as a browser is open. */
export function queueQaCases(cases: QaCaseRun[]) {
  const has = (c: QaCaseRun) => [...state.queue, ...(state.running ? [state.running] : [])].some((q) => q.suiteId === c.suiteId && q.caseId === c.caseId);
  set({ queue: [...state.queue, ...cases.filter((c) => !has(c))], caseNotice: '' });
  runNextCase();
}

function runNextCase() {
  const [next, ...rest] = state.queue;
  // While the agent waits for an answer, a new message would be taken as that answer
  if (!next || !state.sessionId || state.busy || state.waiting || state.running || next.projectId !== state.projectId) return;
  set({ queue: rest, running: { ...next, hadWork: hasWorkToReview(state) } });
  void sendToQaBrowser(next.message, next.rules, true);
}

export async function sendToQaBrowser(text: string, rules?: string, fresh = false, images: string[] = []) {
  const id = state.sessionId;
  if (!id || state.busy || !text.trim()) return;
  set({ busy: true, waiting: false, error: null });
  const mine = testNumber;
  try {
    const res = await authorizedFetch(`${BASE}/sessions/${id}/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, rules, fresh, images }) });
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
        if (event && data && mine === testNumber) onEvent(event, JSON.parse(data) as never);
      }
    }
  } catch (err) {
    if (mine === testNumber) set({ error: err instanceof Error ? err.message : String(err) });
  } finally {
    if (mine !== testNumber) return;
    if (state.busy) set({ busy: false });
    if (state.running && !state.waiting) {
      set({ caseNotice: `${state.running.caseId} did not finish, so no result was saved.${state.queue.length ? ' The other test cases were not started.' : ''}`, running: null, queue: [] });
    }
    runNextCase();
  }
}

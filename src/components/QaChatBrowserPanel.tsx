import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, Check, CheckCircle2, ExternalLink, FileText, Globe, ImagePlus, KeyRound, Loader2, Plus, Save, Send, Sparkles, Square, X, XCircle } from 'lucide-react';
import {
  checkQaBrowserOpen, clearQaCaseNotice, clearQaCaseQueue, closeQaBrowser, hasUnsavedTest, hasWorkToReview, newQaTest, stopQaBrowserAndWait, saveTypedLogin, setQaDraft, skipTypedLogin, reviewQaBrowser, fetchQaBrowserOptions, openQaBrowser, restoreQaBrowser, sendToQaBrowser, stopQaBrowser, useQaBrowser,
  type QaBrowserPage, type QaBrowserProblem, type QaBrowserStep, type QaFinishedTask,
} from '../services/qaBrowserStore';
import { saveTestLogin, useTestLogins } from '../services/testLogins';
import type { BugReport, DiscoveredApiEndpoint, DiscoveredModule, ProjectAppDiscoveryState, ProjectEnvironmentConfig, QAProject } from '../types/qa';
import { apiCaseDraft, apiCaseProblem, appRulesText, bugFromProblem, bugReportFrom, mergeQaDiscovery, moduleOf, reviewContext, type QaCaseDraft, type QaReviewSelection } from '../utils/qaBrowserCase';
import { costText, tokensText } from '../services/aiUsage';
import { imageFilesOf, MAX_CHAT_IMAGES, prepareChatImage } from '../utils/chatImages';
import { GUIDED_GOALS, guidedMessage, moduleMessage } from '../utils/qaGuidedRequest';
import { QaGuidedStart } from './QaGuidedStart';
import { QaReviewPanel } from './QaReviewPanel';

export type SaveQaCase = (drafts: QaCaseDraft[], pages: QaBrowserPage[], apis: DiscoveredApiEndpoint[], startUrl: string, review?: QaReviewSelection) => string[];

interface Props {
  project: QAProject;
  activeEnv: ProjectEnvironmentConfig | null;
  onUpdateAppDiscovery: (next: ProjectAppDiscoveryState) => void;
  onSaveQaCase: SaveQaCase;
  onLogBug?: (bug: BugReport) => void;
  onJumpToCases: () => void;
  onJumpToRequirements: () => void;
  onOpenAutomationStudio?: () => void;
}

const PRIMARY = 'inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50';
const SECONDARY = 'inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50';
const INPUT = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400';

const StatusIcon = ({ status }: { status: string }) => (status === 'pass' || status === 'passed'
  ? <CheckCircle2 aria-label="Passed" className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
  : status === 'fail' || status === 'failed'
    ? <XCircle aria-label="Failed" className="h-3.5 w-3.5 shrink-0 text-red-600" />
    : <span aria-hidden className="mx-1 mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-slate-300" />);

export function QaChatBrowserPanel({ project, activeEnv, onUpdateAppDiscovery, onSaveQaCase, onLogBug, onJumpToCases, onJumpToRequirements, onOpenAutomationStudio }: Props) {
  const qa = useQaBrowser();
  const mine = qa.projectId === project.id;
  const [showReview, setShowReview] = useState(false);
  const [notice, setNotice] = useState('');
  const rules = appRulesText(project);

  // Notice when the tester closes the browser window by hand
  useEffect(() => {
    if (!qa.sessionId) return undefined;
    const timer = setInterval(() => void checkQaBrowserOpen(), 4_000);
    return () => clearInterval(timer);
  }, [qa.sessionId]);

  const startReview = () => {
    setNotice('');
    setShowReview(true);
    if (!qa.review || hasWorkToReview(qa)) void reviewQaBrowser(reviewContext(project));
  };
  // The session ended, however that happened: write up what was tested
  const ended = mine && !qa.sessionId && !qa.opening && !qa.busy && !qa.reviewing && hasWorkToReview(qa);
  useEffect(() => { if (ended) startReview(); }, [ended]);
  // A saved test case was started: show the browser, not the review
  useEffect(() => { if (qa.running) setShowReview(false); }, [qa.running]);

  useEffect(() => { void restoreQaBrowser(); }, []);

  // New pages and API calls go into the project when each message is finished
  const savedRevision = useRef(-1);
  useEffect(() => {
    if (!mine || qa.busy || !qa.revision || savedRevision.current === qa.revision) return;
    savedRevision.current = qa.revision;
    onUpdateAppDiscovery(mergeQaDiscovery(project.appDiscovery, qa.pages, qa.apis, qa.modules));
  }, [mine, qa.busy, qa.revision, qa.pages, qa.apis, qa.modules, project.appDiscovery, onUpdateAppDiscovery]);

  if (qa.sessionId && !mine) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-white p-8 text-center text-xs text-slate-600">
        <p>The AI Tester is open for another project.</p>
        <button type="button" className={PRIMARY} onClick={() => void closeQaBrowser()}>Close it and start here</button>
      </div>
    );
  }
  const waiting = qa.queue.filter((c) => c.projectId === project.id);
  if (!qa.sessionId && !qa.busy && (waiting.length || !(mine && qa.chat.length))) return <OpenForm project={project} activeEnv={activeEnv} />;

  return (
    <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
      <Chat project={project} rules={rules} onNewTest={() => { setShowReview(false); setNotice(''); void newQaTest(); }} onReview={startReview} />
      {showReview ? (
        <QaReviewPanel
          project={project}
          onBack={() => setShowReview(false)}
          onTestNow={(message) => { setShowReview(false); void sendToQaBrowser(message, rules); }}
          onSave={(drafts, selection) => {
            const ids = onSaveQaCase(drafts, qa.pages, qa.apis, qa.startUrl, selection);
            const n = selection.requirements.length;
            setNotice(`Saved ${n} test scenario${n === 1 ? '' : 's'} and ${ids.length} test case${ids.length === 1 ? '' : 's'}.`);
            setShowReview(false);
          }}
        />
      ) : <Results project={project} activeEnv={activeEnv} notice={notice} setNotice={setNotice} onReview={startReview} onSaveQaCase={onSaveQaCase} onLogBug={onLogBug} onJumpToCases={onJumpToCases} onJumpToRequirements={onJumpToRequirements} onOpenAutomationStudio={onOpenAutomationStudio} />}
    </div>
  );
}

function OpenForm({ project, activeEnv }: { project: QAProject; activeEnv: ProjectEnvironmentConfig | null }) {
  const qa = useQaBrowser();
  const queue = qa.queue.filter((c) => c.projectId === project.id);
  const [url, setUrl] = useState(activeEnv?.baseUrl ?? '');
  const [where, setWhere] = useState<'window' | 'hidden' | 'cloud'>('window');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [loginError, setLoginError] = useState('');
  const [safeMode, setSafeMode] = useState(true);
  const [cloudReady, setCloudReady] = useState(false);
  const [serverError, setServerError] = useState('');

  useEffect(() => { setUrl(activeEnv?.baseUrl ?? ''); }, [activeEnv?.baseUrl]);
  useEffect(() => {
    fetchQaBrowserOptions().then((o) => setCloudReady(o.cloudReady)).catch((e: Error) => setServerError(e.message));
  }, []);

  const saved = useTestLogins(project.id);
  const testData = `/projects/${project.id}/test-data`;
  const needed = [...new Set(queue.flatMap((c) => c.logins))];
  const missing = needed.filter((key) => !saved.logins?.some((l) => l.key === key)).map((key) => key || 'Main');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setLoginError('');
    const secrets: Record<string, string> = {};
    if (!saved.logins?.length && username && password) {
      if (remember) {
        try {
          await saveTestLogin(project.id, { username, password });
        } catch (err) {
          setLoginError(err instanceof Error ? err.message : 'The login could not be saved.');
          return;
        }
      } else Object.assign(secrets, { USERNAME: username, PASSWORD: password });
    }
    void openQaBrowser({ projectId: project.id, url: url.trim(), mode: where === 'cloud' ? 'cloud' : 'local', visible: where === 'window', safeMode, secrets, rules: appRulesText(project), modules: project.appDiscovery?.modules ?? [] });
  };
  const error = loginError || qa.error || serverError;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-white px-6 py-8">
      <form onSubmit={(e) => void submit(e)} className="mx-auto max-w-lg space-y-5">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900">Tell the AI tester what to check</h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">Say what to test, the way you would tell a colleague. The AI does it in a real browser and shows you what passed and failed.</p>
        </div>

        {queue.length > 0 && (
          <div role="status" className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
            <p className="font-medium">{queue.length === 1 ? 'This test case runs' : `These ${queue.length} test cases run`} when the AI tester starts:</p>
            <ul className="mt-1 max-h-32 overflow-y-auto">{queue.map((c) => <li key={`${c.suiteId}${c.caseId}`}>{c.caseId}: {c.title}</li>)}</ul>
            <button type="button" className="mt-1.5 font-semibold hover:underline" onClick={clearQaCaseQueue}>Don't run</button>
          </div>
        )}

        {qa.draft && (
          <div role="status" className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
            <p className="font-medium">This will be waiting in the chat box:</p>
            <p className="mt-1 max-h-32 overflow-y-auto whitespace-pre-wrap">{qa.draft}</p>
            <button type="button" className="mt-1.5 font-semibold hover:underline" onClick={() => setQaDraft('')}>Remove</button>
          </div>
        )}

        {!qa.draft && !queue.length && (project.appDiscovery?.modules?.length ?? 0) > 0 && (
          <details className="rounded-lg border border-slate-200 px-3 py-2 text-xs">
            <summary className="cursor-pointer font-medium text-slate-900">Known modules ({project.appDiscovery!.modules!.length}): choose one to test</summary>
            <ModuleList modules={project.appDiscovery!.modules!} project={project} steps={[]} onTest={(m) => setQaDraft(moduleMessage(m))} />
          </details>
        )}

        <label className="block space-y-1.5 text-xs font-medium text-slate-700">
          <span>Application address</span>
          <input className={INPUT} type="url" required value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://staging.yourapp.com" />
        </label>

        <fieldset className="space-y-1.5 text-xs">
          <legend className="font-medium text-slate-700">Where to open it</legend>
          {([
            ['window', 'A full browser window on this computer', 'You can watch it, and step in yourself, for example to pass a CAPTCHA.'],
            ['hidden', 'In the background on this computer', 'You see it here only.'],
            ['cloud', 'A cloud browser', cloudReady ? 'Uses the service in PLAYWRIGHT_CDP_URL.' : 'Not set up: add PLAYWRIGHT_CDP_URL to .env.local.'],
          ] as const).map(([value, title, help]) => (
            <label key={value} className={`flex items-start gap-2.5 py-1 ${value === 'cloud' && !cloudReady ? 'opacity-60' : ''}`}>
              <input type="radio" name="where" className="mt-0.5" checked={where === value} disabled={value === 'cloud' && !cloudReady} onChange={() => setWhere(value)} />
              <span><span className="font-medium text-slate-900">{title}</span><span className="block text-slate-500">{help}</span></span>
            </label>
          ))}
        </fieldset>

        <fieldset className="space-y-2 text-xs">
          <legend className="flex items-center gap-1.5 font-medium text-slate-700"><KeyRound className="h-3.5 w-3.5" /> Test login</legend>
          {saved.logins?.length ? (
            <>
              <ul className="space-y-1 rounded-lg border border-slate-200 px-3 py-2">
                {saved.logins.map((l) => <li key={l.key} className="flex items-center gap-2"><Check className="h-3.5 w-3.5 text-emerald-700" /><span className="font-medium text-slate-900">{l.role}</span><span className="text-slate-600">{l.username}</span></li>)}
              </ul>
              {missing.length > 0 && <p role="alert" className="text-red-700">The chosen test cases also need the login {missing.join(', ')}. Add it in Test Data first.</p>}
              <p className="text-slate-500">Used automatically. To test as one role, say it in the chat, for example “log in as {saved.logins[saved.logins.length - 1].role}”. <Link className="font-semibold text-blue-700 hover:underline" to={testData}>Change in Test Data</Link></p>
            </>
          ) : (
            <>
              <div className="grid gap-2 sm:grid-cols-2">
                <input className={INPUT} aria-label="Test username or email" autoComplete="off" value={username} required={Boolean(password) || needed.length > 0} onChange={(e) => setUsername(e.target.value)} placeholder="Username or email" />
                <input className={INPUT} aria-label="Test password" type="password" autoComplete="new-password" value={password} required={Boolean(username) || needed.length > 0} onChange={(e) => setPassword(e.target.value)} placeholder="Password" />
              </div>
              <label className="flex items-center gap-2 text-slate-700"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />Save it for the next runs, on this computer only</label>
              <p className="text-slate-500">Needed only for pages behind a login. The AI never gets the password. More roles, such as admin: <Link className="font-semibold text-blue-700 hover:underline" to={testData}>Test Data</Link></p>
            </>
          )}
        </fieldset>

        <label className="flex items-start gap-2.5 text-xs">
          <input type="checkbox" className="mt-0.5" checked={safeMode} onChange={(e) => setSafeMode(e.target.checked)} />
          <span><span className="font-medium text-slate-900">Ask me before risky actions</span><span className="block text-slate-500">Such as delete, pay, publish, or calling an API that changes data.</span></span>
        </label>

        {error && <ErrorNote text={error} />}
        <button type="submit" className={PRIMARY} disabled={qa.opening || !saved.logins || (saved.logins.length > 0 && missing.length > 0)}>
          {qa.opening ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
          {qa.opening ? 'Starting the AI tester…' : queue.length ? 'Start AI Tester and run' : 'Start AI Tester'}
        </button>
      </form>
    </div>
  );
}

const ErrorNote = ({ text }: { text: string }) => (
  <p role="alert" className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"><AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{text}</p>
);

function SaveLogin({ login }: { login: { key: string; username: string } }) {
  const [role, setRole] = useState(login.key ? '' : 'Main');
  const [error, setError] = useState('');
  return (
    <form className="space-y-2 rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs text-slate-700" onSubmit={(e) => { e.preventDefault(); saveTypedLogin(login.key, role).catch((err: Error) => setError(err.message)); }}>
      <p>Save the login{login.username ? ` of ${login.username}` : ' you gave'} for the next runs? Saved tests need it. It stays on this computer.</p>
      <label className="block font-medium">Role<input className={`${INPUT} mt-1`} required maxLength={40} value={role} placeholder="Admin" onChange={(e) => setRole(e.target.value)} /></label>
      {error && <p role="alert" className="text-red-700">{error}</p>}
      <div className="flex gap-2"><button type="submit" className={PRIMARY}>Save login</button><button type="button" className={SECONDARY} onClick={() => skipTypedLogin(login.key)}>Not now</button></div>
    </form>
  );
}

function Chat({ project, rules, onNewTest, onReview }: { project: QAProject; rules: string; onNewTest: () => void; onReview: () => void }) {
  const qa = useQaBrowser();
  const [text, setText] = useState('');
  const [guided, setGuided] = useState(false);
  const [images, setImages] = useState<string[]>([]);
  const [imageError, setImageError] = useState('');
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const [confirming, setConfirming] = useState(false);
  const canAsk = Boolean(qa.sessionId) && !qa.busy && !qa.waiting && !qa.ending;
  const showGuided = canAsk && (guided || qa.chat.length === 1);
  const routes = [...new Set([...qa.pages.map((p) => p.route), ...(project.appDiscovery?.pages ?? []).filter((p) => !p.routePattern.includes(':')).map((p) => p.routePattern)])].slice(0, 40);
  const end = useRef<HTMLDivElement>(null);
  const last = qa.chat[qa.chat.length - 1];
  const lastStep = qa.steps[qa.steps.length - 1];
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [qa.chat.length, qa.busy, guided]);
  // Another screen asked to test something: put it in the box, the tester decides when to send it
  useEffect(() => {
    if (!qa.draft || !qa.sessionId) return;
    setText(qa.draft);
    setQaDraft('');
  }, [qa.draft, qa.sessionId]);

  const startNew = () => {
    setConfirming(false);
    setText('');
    setImages([]);
    setImageError('');
    setGuided(false);
    onNewTest();
  };

  const addImages = async (files: File[]) => {
    if (!files.length) return;
    setImageError('');
    const made = await Promise.allSettled(files.slice(0, MAX_CHAT_IMAGES).map(prepareChatImage));
    const good = made.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    const bad = made.find((r) => r.status === 'rejected');
    if (bad) setImageError((bad.reason as Error).message);
    if (images.length + good.length > MAX_CHAT_IMAGES || files.length > MAX_CHAT_IMAGES) setImageError(`Up to ${MAX_CHAT_IMAGES} pictures fit in one message. The others were left out.`);
    setImages((old) => [...old, ...good].slice(0, MAX_CHAT_IMAGES));
  };

  const send = (value: string, pictures: string[] = []) => {
    const message = value.trim() || (pictures.length ? (qa.waiting ? 'See the picture.' : 'Test what the picture shows.') : '');
    if (!message || qa.busy || qa.ending) return;
    setText('');
    setGuided(false);
    setImages([]);
    setImageError('');
    void sendToQaBrowser(message, rules, false, pictures);
  };

  return (
    <section aria-label="Chat"
      onDragOver={(e) => { if (qa.sessionId && e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }}
      onDrop={(e) => { if (!qa.sessionId || !e.dataTransfer.types.includes('Files')) return; e.preventDefault(); setDragging(false); void addImages(imageFilesOf(e.dataTransfer)); }}
      className="flex min-h-[360px] flex-col border-slate-200 bg-white lg:w-[380px] lg:shrink-0 lg:border-r">
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-2 text-xs">
        <h2 className="font-semibold text-slate-900">Current test</h2>
        <button type="button" className={SECONDARY} disabled={qa.ending} onClick={() => (qa.busy || hasUnsavedTest(qa) ? setConfirming(true) : startNew())}>
          {qa.ending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}{qa.ending ? 'Ending this test…' : 'New test'}
        </button>
      </div>
      {confirming && (
        <div role="alertdialog" aria-label="End this test?" className="space-y-2 border-b border-amber-200 bg-amber-50 px-4 py-3 text-xs text-slate-900">
          <p><span className="font-semibold">End this test?</span> Its steps, errors and bugs are not saved as test cases yet.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={PRIMARY} onClick={() => { setConfirming(false); void stopQaBrowserAndWait().then(onReview); }}>Review and save first</button>
            <button type="button" className={SECONDARY} onClick={startNew}>End without saving</button>
            <button type="button" className={SECONDARY} onClick={() => setConfirming(false)}>Keep testing</button>
          </div>
        </div>
      )}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4" aria-live="polite">
        {qa.chat.map((m, i) => (
          <div key={i} className={m.from === 'user' ? 'flex justify-end' : ''}>
            <div className={`max-w-[92%] whitespace-pre-wrap rounded-lg px-3 py-2 text-xs leading-relaxed ${
              m.from === 'user' ? 'bg-blue-700 text-white' : m.kind === 'error' ? 'bg-red-50 text-red-700' : m.kind === 'question' ? 'bg-amber-50 text-slate-900' : 'bg-slate-100 text-slate-900'}`}>
              {m.kind === 'result' && m.result !== 'info' && (
                <span className="mb-1 flex items-center gap-1.5 font-semibold"><StatusIcon status={m.result ?? ''} />{m.result === 'passed' ? 'Passed' : m.result === 'failed' ? 'Failed' : 'Could not finish'}</span>
              )}
              {m.images && (
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {m.images.map((src, n) => <img key={n} src={src} alt={`Picture ${n + 1} you added`} className="max-h-40 max-w-full rounded-md bg-white object-contain" />)}
                </div>
              )}
              {m.text}
            </div>
          </div>
        ))}
        {qa.waiting && last?.options && (
          <div className="flex flex-wrap gap-2">{last.options.map((o) => <button key={o} type="button" className={SECONDARY} onClick={() => send(o)}>{o}</button>)}</div>
        )}
        {showGuided && <QaGuidedStart projectId={project.id} routes={routes} onSend={send} onEdit={(message) => { setText(message); setGuided(false); }} />}
        {qa.busy && <p className="flex items-center gap-2 text-xs text-slate-500"><Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />{qa.note ?? lastStep?.text ?? 'Working…'}</p>}
        {!qa.busy && qa.sessionId && qa.typedLogins.map((l) => <SaveLogin key={l.key} login={l} />)}
        {qa.error && <ErrorNote text={qa.error} />}
        <div ref={end} />
      </div>
      {(qa.usage?.calls || (canAsk && qa.chat.length > 1)) ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-3 pt-2 text-xs text-slate-500">
          {qa.usage?.calls ? (
            <span className="tabular-nums" title={`Tokens read: ${qa.usage.input.toLocaleString()}. Written: ${qa.usage.output.toLocaleString()}.`}>
              {qa.lastUsage && `Last request ${tokensText(qa.lastUsage.input + qa.lastUsage.output)} tokens. `}This session {tokensText(qa.usage.input + qa.usage.output)}, {costText(qa.usage)}
            </span>
          ) : <span />}
          {canAsk && qa.chat.length > 1 && <button type="button" aria-expanded={guided} className="font-semibold text-blue-700 hover:underline" onClick={() => setGuided(!guided)}>{guided ? 'Hide questions' : 'Help me ask'}</button>}
        </div>
      ) : null}
      {qa.sessionId ? (
        <form className={`border-t p-3 ${dragging ? 'border-blue-700 bg-blue-50' : 'border-slate-200'}`} onSubmit={(e) => { e.preventDefault(); send(text, images); }}>
          {dragging && <p className="mb-2 text-xs font-medium text-blue-800">Drop the picture to add it</p>}
          {images.length > 0 && (
            <ul className="mb-2 flex flex-wrap gap-2">
              {images.map((src, i) => (
                <li key={i} className="relative">
                  <img src={src} alt={`Picture ${i + 1} to send`} className="h-16 w-16 rounded-md border border-slate-200 object-cover" />
                  <button type="button" aria-label={`Remove picture ${i + 1}`} className="absolute -right-1.5 -top-1.5 rounded-full border border-slate-300 bg-white p-0.5 text-slate-700 hover:bg-slate-50" onClick={() => { setImages(images.filter((_, n) => n !== i)); setImageError(''); }}><X className="h-3 w-3" /></button>
                </li>
              ))}
            </ul>
          )}
          {imageError && <p role="alert" className="mb-2 text-xs text-red-700">{imageError}</p>}
          <div className="flex items-end gap-2">
          <input ref={picker} type="file" accept="image/*" multiple hidden aria-label="Choose pictures" onChange={(e) => { void addImages([...(e.target.files ?? [])]); e.target.value = ''; }} />
          <button type="button" aria-label="Add a picture" title="Add a picture. You can also paste or drop one here" className={SECONDARY} disabled={images.length >= MAX_CHAT_IMAGES} onClick={() => picker.current?.click()}><ImagePlus className="h-3.5 w-3.5" /></button>
          <textarea
            aria-label={qa.waiting ? 'Your answer' : 'What to test'}
            rows={2}
            className={`${INPUT} resize-none`}
            placeholder={qa.waiting ? 'Type your answer' : 'What should I test? You can paste a picture'}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onPaste={(e) => { const files = imageFilesOf(e.clipboardData); if (files.length) { e.preventDefault(); void addImages(files); } }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(text, images); } }}
          />
          {qa.busy
            ? <button type="button" className={SECONDARY} onClick={() => void stopQaBrowser()}><Square className="h-3.5 w-3.5" />Stop</button>
            : <button type="submit" aria-label="Send" className={PRIMARY} disabled={!text.trim() && !images.length}><Send className="h-3.5 w-3.5" /></button>}
          </div>
        </form>
      ) : <p className="border-t border-slate-200 p-3 text-xs text-slate-500">The browser is closed. You can still review and save what was tested, or press New test to open it again or test another application.</p>}
    </section>
  );
}

type Tab = 'steps' | 'modules' | 'locators' | 'apis' | 'errors' | 'bugs';

function Results({ project, activeEnv, notice, setNotice, onReview, onSaveQaCase, onLogBug, onJumpToCases, onJumpToRequirements, onOpenAutomationStudio }: Omit<Props, 'onUpdateAppDiscovery'> & { notice: string; setNotice: (text: string) => void; onReview: () => void }) {
  const qa = useQaBrowser();
  const [tab, setTab] = useState<Tab>('steps');
  const [saving, setSaving] = useState<QaFinishedTask | null>(null);
  const [logged, setLogged] = useState<string[]>([]);
  const locatorCount = qa.pages.reduce((n, p) => n + p.locators.length, 0);
  const latest = qa.finished[qa.finished.length - 1];
  const own = qa.apis.filter((a) => !a.thirdParty);
  const errors = qa.problems.filter((p) => !p.thirdParty);
  const canAsk = Boolean(qa.sessionId) && !qa.busy && !qa.waiting;
  const ask = (message: string) => void sendToQaBrowser(message, appRulesText(project));
  const tabs: Array<[Tab, string]> = [['steps', `Steps (${qa.steps.length})`], ['modules', `Modules (${qa.modules.length})`], ['locators', `Pages & locators (${locatorCount})`], ['apis', `API calls (${own.length})`], ['errors', `Errors (${errors.length})`], ['bugs', `Bugs (${qa.bugs.length})`]];

  const save: SaveQaCase = (drafts, pages, apis, startUrl) => {
    const ids = onSaveQaCase(drafts, pages, apis, startUrl);
    if (ids.length) setNotice(`Saved ${ids.join(', ')}. The Playwright code is in Automation Studio.`);
    return ids;
  };

  return (
    <section aria-label="Browser and results" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto bg-slate-50">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-4 py-2 text-xs">
        <Globe className="h-3.5 w-3.5 shrink-0 text-slate-400" />
        <span className="min-w-0 flex-1 truncate font-mono text-slate-700" title={qa.view?.url}>{qa.view?.url ?? qa.startUrl}</span>
        {latest && !qa.busy && <button type="button" className={SECONDARY} onClick={() => setSaving(latest)}><Save className="h-3.5 w-3.5" />Save last test</button>}
        {!qa.busy && qa.steps.some((s) => s.task > 0) && <button type="button" className={PRIMARY} onClick={onReview}><FileText className="h-3.5 w-3.5" />Review scenarios &amp; tests</button>}
        {qa.sessionId && <button type="button" className={SECONDARY} onClick={() => void closeQaBrowser()}><X className="h-3.5 w-3.5" />Close browser</button>}
      </div>

      {(qa.running || qa.queue.length > 0 || qa.caseNotice) && (
        <div role="status" className="flex flex-wrap items-center gap-3 border-b border-blue-200 bg-blue-50 px-4 py-2 text-xs text-blue-900">
          <span className="min-w-0 flex-1">
            {qa.running ? `Running ${qa.running.caseId}: ${qa.running.title}.` : qa.caseNotice}
            {qa.queue.length > 0 && ` ${qa.queue.length} more to run.`}
            {qa.waiting && (qa.running || qa.queue.length > 0) && ' Answer the question in the chat to continue.'}
          </span>
          {qa.queue.length > 0 && <button type="button" className="font-semibold hover:underline" onClick={clearQaCaseQueue}>Cancel the rest</button>}
          {!qa.running && qa.caseNotice && <button type="button" className="font-semibold hover:underline" onClick={onJumpToCases}>Open test cases</button>}
          {!qa.running && qa.caseNotice && <button type="button" aria-label="Dismiss" onClick={clearQaCaseNotice}><X className="h-3.5 w-3.5" /></button>}
        </div>
      )}

      {notice && (
        <div role="status" className="flex flex-wrap items-center gap-3 border-b border-emerald-200 bg-emerald-50 px-4 py-2 text-xs text-emerald-900">
          <Check className="h-3.5 w-3.5" /><span className="flex-1">{notice}</span>
          <button type="button" className="font-semibold hover:underline" onClick={onJumpToRequirements}>Open test scenarios</button>
          <button type="button" className="font-semibold hover:underline" onClick={onJumpToCases}>Open test cases</button>
          {onOpenAutomationStudio && <button type="button" className="font-semibold hover:underline" onClick={onOpenAutomationStudio}>Open Automation Studio</button>}
          <button type="button" aria-label="Dismiss" onClick={() => setNotice('')}><X className="h-3.5 w-3.5" /></button>
        </div>
      )}

      {saving && <SaveForm key={saving.task} task={saving} onCancel={() => setSaving(null)} onSave={(draft) => { save([draft], qa.pages, qa.apis, qa.startUrl); setSaving(null); }} />}

      {qa.view && (
        <div className="shrink-0 p-4 pb-0">
          <img src={qa.view.image} alt={`The browser, showing ${qa.view.title || qa.view.url}`} className="mx-auto max-h-[46vh] w-auto max-w-full rounded-md border border-slate-200 bg-white" />
        </div>
      )}

      <div role="tablist" className="mt-3 flex shrink-0 gap-5 overflow-x-auto border-b border-slate-200 px-4 text-xs">
        {tabs.map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
            className={`whitespace-nowrap border-b-2 pb-2 ${tab === key ? 'border-blue-700 font-semibold text-blue-700' : 'border-transparent text-slate-600 hover:text-slate-900'}`}>{label}</button>
        ))}
      </div>

      <div className="flex-1 bg-white px-4 py-3 text-xs">
        {tab === 'steps' && <StepList steps={qa.steps} />}
        {tab === 'modules' && (
          <>
            {qa.modules.length
              ? <ModuleList modules={qa.modules} project={project} steps={qa.steps} problems={qa.problems} onTest={canAsk ? (m) => ask(moduleMessage(m)) : undefined} />
              : (
                <div className="space-y-3 py-6 text-center text-slate-500">
                  <p>No modules yet. The AI lists them when it explores the application.</p>
                  {canAsk && <button type="button" className={SECONDARY} onClick={() => ask(guidedMessage({ goal: 'explore', route: '', role: '', depth: 'full', detail: '' }))}>{GUIDED_GOALS.explore.label}</button>}
                </div>
              )}
            {qa.unopened.length > 0 && (
              <div className="mt-4 border-t border-slate-200 pt-3">
                <h3 className="font-semibold text-slate-900">Not opened in this session ({qa.unopened.length})</h3>
                <p className="text-slate-500">The application links to these pages, but the AI has not seen them.</p>
                <ul className="mt-1.5 space-y-1">{qa.unopened.map((x) => <li key={x.route}><span className="font-mono text-slate-700">{x.route}</span> <span className="text-slate-500">{x.label}</span></li>)}</ul>
              </div>
            )}
          </>
        )}
        {tab === 'errors' && (
          <ProblemList problems={qa.problems} logged={logged} onLog={onLogBug && ((p) => {
            const url = qa.pages.find((x) => x.route === p.route)?.url ?? qa.startUrl;
            onLogBug(bugReportFrom(project, bugFromProblem(p, url), qa.steps.filter((s) => s.n <= p.step), activeEnv?.name ?? 'QA'));
            setLogged([...logged, p.id]);
          })} />
        )}
        {tab === 'locators' && (qa.pages.length ? qa.pages.map((p) => (
          <div key={p.route} className="mb-4">
            <h3 className="font-semibold text-slate-900">{p.title || p.route} <span className="font-mono font-normal text-slate-500">{p.route}</span></h3>
            <ul className="mt-1 divide-y divide-slate-100">
              {p.locators.map((l) => (
                <li key={l.id} className="flex flex-wrap items-baseline gap-x-3 py-1.5"><span className="w-20 shrink-0 text-slate-500">{l.elementType}</span><span className="w-40 shrink-0 truncate text-slate-900" title={l.label}>{l.label}</span><code className="min-w-0 break-all text-slate-700">{l.selector}</code></li>
              ))}
            </ul>
          </div>
        )) : <Empty text="No pages yet." />)}
        {tab === 'apis' && <ApiCallsTable apis={qa.apis} onSave={(drafts) => save(drafts, qa.pages, qa.apis, qa.startUrl)} />}
        {tab === 'bugs' && (qa.bugs.length ? (
          <ul className="space-y-4">
            {qa.bugs.map((b) => (
              <li key={b.id} className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="flex-1 font-semibold text-slate-900">{b.title} <span className="font-normal text-slate-500">({b.severity})</span></h3>
                  {onLogBug && <button type="button" className={SECONDARY} disabled={logged.includes(b.id)} onClick={() => { onLogBug(bugReportFrom(project, b, stepsBeforeBug(qa.steps, qa.bugs.indexOf(b)), activeEnv?.name ?? 'QA')); setLogged([...logged, b.id]); }}>{logged.includes(b.id) ? 'Added to bug reports' : 'Add to bug reports'}</button>}
                </div>
                <p className="text-slate-700">Expected: {b.expected}</p>
                <p className="text-slate-700">Actual: {b.actual}</p>
                {b.evidence?.map((x) => <p key={x} className="break-words font-mono text-red-700">{x}</p>)}
                <p className="flex items-center gap-1 font-mono text-slate-500"><ExternalLink className="h-3 w-3" />{b.url}</p>
              </li>
            ))}
          </ul>
        ) : <Empty text="No bugs found so far." />)}
      </div>
    </section>
  );
}

/** Steps up to the failed check the bug came from, or everything when there is none. */
function stepsBeforeBug(steps: QaBrowserStep[], index: number) {
  const failures = steps.filter((s) => s.status === 'fail');
  const at = failures[index]?.n ?? steps.length;
  return steps.filter((s) => s.n <= at);
}

/** Modules with their features, and what the checks of this session say about each. */
function ModuleList({ modules, project, steps, problems = [], onTest }: { modules: DiscoveredModule[]; project: QAProject; steps: QaBrowserStep[]; problems?: QaBrowserProblem[]; onTest?: (m: DiscoveredModule) => void }) {
  return (
    <ul className="divide-y divide-slate-100">
      {modules.map((m) => {
        const checks = steps.filter((s) => s.task > 0 && s.status !== 'info' && m.routes.includes(s.route));
        const failed = checks.filter((s) => s.status === 'fail').length;
        const errors = problems.filter((p) => p.serious && !p.thirdParty && m.routes.includes(p.route)).length;
        const saved = project.suites.filter((s) => s.moduleName?.toLowerCase() === m.name.toLowerCase()).reduce((n, s) => n + s.testCases.length, 0);
        return (
          <li key={m.name} className="flex items-start gap-3 py-3">
            <div className="min-w-0 flex-1">
              <h3 className="font-semibold text-slate-900">{m.name}</h3>
              <p className="text-slate-600">{m.purpose}</p>
              {m.features.length > 0 && <ul className="mt-1 list-disc pl-4 text-slate-700">{m.features.map((f) => <li key={f}>{f}</li>)}</ul>}
              <p className="mt-1 break-words text-slate-500">
                {m.routes.length > 0 && <span className="font-mono">{m.routes.join(', ')}. </span>}
                {(checks.length > 0 || errors > 0) && <span className={failed || errors ? 'text-red-700' : 'text-emerald-700'}>In this session: {checks.length - failed} passed, {failed} failed{errors ? `, ${errors} error${errors === 1 ? '' : 's'} behind the page` : ''}. </span>}
                {saved} saved test case{saved === 1 ? '' : 's'}.
              </p>
            </div>
            {onTest && <button type="button" aria-label={`Test the module ${m.name}`} className={SECONDARY} onClick={() => onTest(m)}>Test this</button>}
          </li>
        );
      })}
    </ul>
  );
}

const PROBLEM_KIND = { script: 'Script', console: 'Console', api: 'API or file', network: 'Network' } as const;

/** Errors the browser recorded behind the page, whether or not the AI mentioned them. */
function ProblemList({ problems, logged, onLog }: { problems: QaBrowserProblem[]; logged: string[]; onLog?: (p: QaBrowserProblem) => void }) {
  const [others, setOthers] = useState(false);
  const hidden = problems.filter((p) => p.thirdParty).length;
  const shown = problems.filter((p) => others || !p.thirdParty).sort((a, b) => Number(b.serious) - Number(a.serious));
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-slate-500">Crashed scripts, failed requests and answers of 500 and up are always a defect. Check whether the others should happen.</p>
        {hidden > 0 && <label className="ml-auto flex items-center gap-1.5 text-slate-600"><input type="checkbox" checked={others} onChange={(e) => setOthers(e.target.checked)} />Show {hidden} from other companies</label>}
      </div>
      {!shown.length && <Empty text="No errors seen so far." />}
      <ul className="divide-y divide-slate-100">
        {shown.map((p) => (
          <li key={p.id} className="flex items-start gap-3 py-2">
            <span className={`w-20 shrink-0 font-medium ${p.serious ? 'text-red-700' : 'text-amber-800'}`}>{PROBLEM_KIND[p.kind]}</span>
            <div className="min-w-0 flex-1">
              <p className="break-words text-slate-900">{p.text}</p>
              <p className="text-slate-500">On <span className="font-mono">{p.route}</span>, during {p.during}{p.count > 1 ? `, ${p.count} times` : ''}</p>
            </div>
            {onLog && !p.thirdParty && <button type="button" className={SECONDARY} disabled={logged.includes(p.id)} onClick={() => onLog(p)}>{logged.includes(p.id) ? 'Added to bug reports' : 'Add to bug reports'}</button>}
          </li>
        ))}
      </ul>
    </div>
  );
}

const Empty = ({ text }: { text: string }) => <p className="py-6 text-center text-slate-500">{text}</p>;

function StepList({ steps }: { steps: QaBrowserStep[] }) {
  const end = useRef<HTMLLIElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [steps.length]);
  return (
    <ol className="space-y-1.5">
      {steps.map((s) => (
        <li key={s.n} className="flex items-start gap-2">
          <StatusIcon status={s.status} />
          <span className="min-w-0 flex-1"><span className={s.status === 'fail' ? 'text-red-700' : 'text-slate-900'}>{s.text}</span>{s.status === 'fail' && s.detail && <span className="block text-red-700">{s.detail}</span>}</span>
          <span className="shrink-0 font-mono tabular-nums text-slate-400">{(s.ms / 1000).toFixed(1)} s</span>
        </li>
      ))}
      <li ref={end} />
    </ol>
  );
}

function SaveForm({ task, onSave, onCancel }: { task: QaFinishedTask; onSave: (draft: QaCaseDraft) => void; onCancel: () => void }) {
  const qa = useQaBrowser();
  // A test starts from a fresh browser, so what was done earlier (such as logging in) comes along as set-up
  const steps = useMemo(() => qa.steps.filter((s) => s.task <= task.task), [qa.steps, task.task]);
  const [picked, setPicked] = useState(() => new Set(steps.filter((s) => s.task === task.task || s.status === 'info').map((s) => s.n)));
  const [title, setTitle] = useState(task.title);
  const [moduleName, setModuleName] = useState(() => moduleOf(steps.filter((s) => s.task === task.task).pop()?.route ?? '/'));
  const chosen = steps.filter((s) => picked.has(s.n));
  const failing = chosen.some((s) => s.status === 'fail');

  return (
    <form className="space-y-3 border-b border-slate-200 bg-white px-4 py-4 text-xs" onSubmit={(e) => { e.preventDefault(); onSave({ title: title.trim(), moduleName: moduleName.trim() || 'General', kind: 'functional', steps: chosen }); }}>
      <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
        <label className="space-y-1 font-medium text-slate-700"><span>Test case title</span><input className={INPUT} required value={title} onChange={(e) => setTitle(e.target.value)} /></label>
        <label className="space-y-1 font-medium text-slate-700"><span>Module</span><input className={INPUT} value={moduleName} onChange={(e) => setModuleName(e.target.value)} /></label>
      </div>
      <fieldset>
        <legend className="font-medium text-slate-700">Steps to keep</legend>
        <p className="text-slate-500">The test starts in a new browser, so keep earlier steps it depends on, such as logging in.</p>
        <div className="mt-2 max-h-56 space-y-1 overflow-y-auto">
          {steps.map((s) => (
            <label key={s.n} className="flex items-start gap-2">
              <input type="checkbox" className="mt-0.5" checked={picked.has(s.n)} onChange={() => setPicked((old) => { const next = new Set(old); if (!next.delete(s.n)) next.add(s.n); return next; })} />
              <span className={s.task === task.task ? 'text-slate-900' : 'text-slate-500'}>{s.text}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {failing && <p className="text-amber-800">A check in this test failed. The automated test will keep failing until the bug is fixed.</p>}
      <div className="flex gap-2">
        <button type="submit" className={PRIMARY} disabled={!chosen.length || !title.trim()}>Save test case</button>
        <button type="button" className={SECONDARY} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

export function ApiCallsTable({ apis, onSave }: { apis: DiscoveredApiEndpoint[]; onSave: (drafts: QaCaseDraft[], apis: DiscoveredApiEndpoint[]) => string[] }) {
  const [others, setOthers] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [saved, setSaved] = useState('');
  const shown = apis.filter((a) => others || !a.thirdParty);
  const hidden = apis.filter((a) => a.thirdParty).length;
  if (!apis.length) return <Empty text="No API calls yet. They appear while the AI Tester uses your application." />;
  return (
    <div className="space-y-3 text-xs">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={SECONDARY} disabled={!picked.length} onClick={() => {
          const chosen = apis.filter((a) => picked.includes(a.id));
          const ids = onSave(chosen.map(apiCaseDraft), chosen);
          setPicked([]);
          if (ids.length) setSaved(`Saved ${ids.join(', ')}`);
        }}><Save className="h-3.5 w-3.5" />Save {picked.length || ''} as API test{picked.length === 1 ? '' : 's'}</button>
        {saved && <span role="status" className="text-emerald-800">{saved}</span>}
        {hidden > 0 && <label className="ml-auto flex items-center gap-1.5 text-slate-600"><input type="checkbox" checked={others} onChange={(e) => setOthers(e.target.checked)} />Show {hidden} from other companies</label>}
      </div>
      <ul className="divide-y divide-slate-100">
        {shown.map((a) => {
          const problem = apiCaseProblem(a);
          const bad = a.statuses.some((s) => s >= 400);
          return (
            <li key={a.id} className="flex items-start gap-2 py-2">
              <input type="checkbox" className="mt-0.5" aria-label={`Select ${a.method} ${a.pathPattern}`} title={problem} disabled={Boolean(problem)} checked={picked.includes(a.id)} onChange={() => setPicked((p) => (p.includes(a.id) ? p.filter((x) => x !== a.id) : [...p, a.id]))} />
              <details className="min-w-0 flex-1">
                <summary className="cursor-pointer">
                  <span className="font-mono font-semibold text-slate-900">{a.method}</span>{' '}
                  <span className="break-all font-mono text-slate-700">{a.thirdParty ? a.origin : ''}{a.pathPattern}</span>{' '}
                  <span className={`font-mono ${bad ? 'text-red-700' : 'text-emerald-700'}`}>{a.statuses.join(', ')}</span>{' '}
                  <span className="text-slate-500">{a.avgMs} ms, {a.count}×{a.authenticated ? ', with login' : ''}</span>
                </summary>
                <div className="mt-2 space-y-2 text-slate-700">
                  <p>Triggered by: {a.triggeredBy}</p>
                  {problem && <p className="text-slate-500">{problem}.</p>}
                  {a.requestSample && <div><p className="font-medium">Sent</p><pre className="max-h-48 overflow-auto rounded bg-slate-50 p-2">{a.requestSample}</pre></div>}
                  {a.responseSample && <div><p className="font-medium">Received</p><pre className="max-h-64 overflow-auto rounded bg-slate-50 p-2">{a.responseSample}</pre></div>}
                </div>
              </details>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

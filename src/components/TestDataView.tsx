import { useMemo, useState, type FormEvent } from 'react';
import { Copy, Download, KeyRound, Loader2, Plus, Sparkles, Trash2 } from 'lucide-react';
import { generateTestData } from '../services/qaAgentApi';
import { deleteTestLogin, saveTestLogin, useTestLogins, type SavedLogin } from '../services/testLogins';
import type { GeneratedTestDataset, QAProject, TestDataConstraint, TestDataFormat } from '../types/qa';
import { slugifyFilename, triggerFileDownload } from '../utils/exportSuite';
import { usedTestData } from '../utils/usedTestData';
import { CARD, FIELD, messageOf, PRIMARY, SECONDARY } from './AutomationStudioView';

interface Props {
  project: QAProject;
  onSaveDataset: (dataset: GeneratedTestDataset) => void;
  onDeleteDataset: (datasetId: string) => void;
  onOpenTestCase: (suiteId: string, testCaseId: string) => void;
}

export function TestDataView(props: Props) {
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        <header>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">Test Data</h1>
          <p className="mt-1 text-sm text-slate-600">The logins and values your tests use. AI Tester and Playwright runs use the same ones.</p>
        </header>
        <Logins projectId={props.project.id} />
        <UsedData {...props} />
        <SampleData {...props} />
      </div>
    </div>
  );
}

function Logins({ projectId }: { projectId: string }) {
  const { logins, error, setLogins } = useTestLogins(projectId);
  const [editing, setEditing] = useState<SavedLogin | 'new' | null>(null);
  const [problem, setProblem] = useState('');
  const remove = async (login: SavedLogin) => {
    if (!window.confirm(`Delete the login ${login.role}? Tests that use it can't run until you add it again.`)) return;
    try {
      setLogins(await deleteTestLogin(projectId, login.key));
      setProblem('');
    } catch (err) {
      setProblem(messageOf(err));
    }
  };
  return (
    <section aria-labelledby="logins-heading" className={CARD}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
        <div>
          <h2 id="logins-heading" className="flex items-center gap-1.5 text-sm font-semibold text-slate-900"><KeyRound className="h-3.5 w-3.5" />Test logins</h2>
          <p className="mt-0.5 text-xs text-slate-500">Add one for each role. Saved only on this computer, not in the project, Git or the test code. The AI never gets the password.</p>
        </div>
        {!error && <button type="button" className={SECONDARY} onClick={() => setEditing('new')}><Plus className="h-3.5 w-3.5" />Add login</button>}
      </div>
      {(error || problem) && <p role="alert" className="px-5 py-3 text-xs text-red-700">{error || problem}</p>}
      {logins && logins.length > 0 && (
        <ul className="divide-y divide-slate-100">
          {logins.map((l) => (
            <li key={l.key} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs">
              <span className="min-w-0">
                <span className="font-semibold text-slate-900">{l.role}</span> <span className="text-slate-600">{l.username || 'no username'}</span>
                <span className="block font-mono text-[11px] text-slate-500">TEST_{l.key && `${l.key}_`}USERNAME, TEST_{l.key && `${l.key}_`}PASSWORD</span>
              </span>
              <span className="flex gap-3">
                <button type="button" className="font-semibold text-blue-700 hover:underline" aria-label={`Change ${l.role}`} onClick={() => setEditing(l)}>Change</button>
                <button type="button" aria-label={`Delete ${l.role}`} className="text-slate-400 hover:text-red-700" onClick={() => void remove(l)}><Trash2 className="h-3.5 w-3.5" /></button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {logins?.length === 0 && !error && !editing && <p className="px-5 py-6 text-center text-xs text-slate-500">No login saved yet. Add one so that tests can pass the login page by themselves.</p>}
      {editing && (
        <LoginForm
          key={editing === 'new' ? 'new' : editing.key}
          projectId={projectId}
          login={editing === 'new' ? null : editing}
          first={!logins?.length}
          onCancel={() => setEditing(null)}
          onSaved={(next) => { setLogins(next); setEditing(null); }}
        />
      )}
    </section>
  );
}

function LoginForm({ projectId, login, first, onCancel, onSaved }: { projectId: string; login: SavedLogin | null; first: boolean; onCancel: () => void; onSaved: (logins: SavedLogin[]) => void }) {
  const [role, setRole] = useState(login?.role ?? (first ? 'Main' : ''));
  const [username, setUsername] = useState(login?.username ?? '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const save = async (e: FormEvent) => {
    e.preventDefault();
    try {
      onSaved(await saveTestLogin(projectId, { key: login?.key, role, username, password }));
    } catch (err) {
      setError(messageOf(err));
    }
  };
  return (
    <form className="space-y-3 border-t border-slate-200 bg-slate-50 px-5 py-4 text-xs" autoComplete="off" onSubmit={(e) => void save(e)}>
      <div className="grid gap-3 font-medium text-slate-700 sm:grid-cols-3">
        <label>Role<input className={`${FIELD} mt-1`} required maxLength={40} value={role} placeholder="Admin" onChange={(e) => setRole(e.target.value)} /></label>
        <label>Username or email<input className={`${FIELD} mt-1`} autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} /></label>
        <label>Password<input className={`${FIELD} mt-1`} type="password" autoComplete="new-password" required={!login} value={password} placeholder={login ? 'Leave empty to keep it' : ''} onChange={(e) => setPassword(e.target.value)} /></label>
      </div>
      {error && <p role="alert" className="text-red-700">{error}</p>}
      <div className="flex gap-2"><button type="submit" className={PRIMARY}>Save login</button><button type="button" className={SECONDARY} onClick={onCancel}>Cancel</button></div>
    </form>
  );
}

/** {{ADMIN_PASSWORD}} is the password of the saved login Admin. */
const plainValue = (value: string) => value.replace(/\{\{(?:([A-Z0-9_]+)_)?(USERNAME|PASSWORD)\}\}/g, (_, key: string | undefined, kind: string) =>
  `${kind === 'PASSWORD' ? 'Password' : 'Username'} of the ${key ? `${key.charAt(0)}${key.slice(1).toLowerCase().replace(/_/g, ' ')}` : 'main'} test login`);

function UsedData({ project, onOpenTestCase }: Props) {
  const used = useMemo(() => usedTestData(project), [project]);
  return (
    <section aria-labelledby="used-heading" className={`${CARD} overflow-hidden`}>
      <div className="border-b border-slate-200 px-5 py-3.5">
        <h2 id="used-heading" className="text-sm font-semibold text-slate-900">Data used in your tests</h2>
        <p className="mt-0.5 text-xs text-slate-500">What was really typed or chosen when the tests were recorded in the AI Tester.</p>
      </div>
      {used.length ? (
        <div className="max-h-96 overflow-auto">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-slate-50 text-slate-500"><tr><th className="px-5 py-2 font-medium">Field</th><th className="px-5 py-2 font-medium">Value</th><th className="px-5 py-2 font-medium">Test cases</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {used.map((d) => (
                <tr key={`${d.field}|${d.value}`}>
                  <td className="px-5 py-2.5 text-slate-900">{d.field}</td>
                  <td className="break-all px-5 py-2.5 text-slate-700">{plainValue(d.value)}</td>
                  <td className="space-x-2 px-5 py-2.5">{d.cases.map((c) => <button key={`${c.suiteId}|${c.testCaseId}`} type="button" className="font-mono text-blue-700 hover:underline" onClick={() => onOpenTestCase(c.suiteId, c.testCaseId)}>{c.testCaseId}</button>)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="px-5 py-6 text-center text-xs text-slate-500">Nothing yet. Values appear here when you save tests from the AI Tester.</p>}
    </section>
  );
}

const KINDS: Array<[TestDataConstraint, string]> = [['valid', 'Valid'], ['invalid', 'Invalid'], ['boundary', 'Shortest and longest values'], ['security', 'Security checks'], ['mixed', 'A mix']];
const FORMATS: Array<[TestDataFormat, string, string]> = [['json', 'JSON', 'json'], ['csv', 'CSV', 'csv'], ['sql', 'SQL', 'sql'], ['xml', 'XML', 'xml'], ['yaml', 'YAML', 'yaml'], ['form', 'Key and value', 'txt']];

function SampleData({ project, onSaveDataset, onDeleteDataset }: Props) {
  const [what, setWhat] = useState('');
  const [constraint, setConstraint] = useState<TestDataConstraint>('valid');
  const [format, setFormat] = useState<TestDataFormat>('json');
  const [records, setRecords] = useState(10);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState('');
  const [copied, setCopied] = useState('');
  const datasets = project.testDataSets ?? [];

  const generate = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const made = await generateTestData({ structure: what.trim(), format, constraint, recordCount: records, projectName: project.name });
      const id = `data-${Date.now()}`;
      onSaveDataset({ ...made, id, structure: what.trim(), createdAt: new Date().toISOString(), sourceType: 'ai-generated' });
      setOpen(id);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  const copy = async (d: GeneratedTestDataset) => {
    await navigator.clipboard.writeText(d.formattedOutput);
    setCopied(d.id);
    setTimeout(() => setCopied(''), 1_500);
  };

  return (
    <section aria-labelledby="sample-heading" className={CARD}>
      <div className="border-b border-slate-200 px-5 py-3.5">
        <h2 id="sample-heading" className="text-sm font-semibold text-slate-900">Generate sample test data</h2>
        <p className="mt-0.5 text-xs text-slate-500">Made-up data to copy into a test or import into your application. Uses AI.</p>
      </div>
      <form className="space-y-3 p-5 text-xs font-medium text-slate-700" onSubmit={(e) => void generate(e)}>
        <label className="block">What do you need?
          <textarea className={`${FIELD} mt-1 font-normal`} rows={3} required minLength={5} maxLength={10_000} value={what} placeholder="New users with name, email, phone number and role (admin or member)" onChange={(e) => setWhat(e.target.value)} />
        </label>
        <div className="flex flex-wrap items-end gap-3">
          <label>Kind<select className={`${FIELD} mt-1 block sm:w-52`} value={constraint} onChange={(e) => setConstraint(e.target.value as TestDataConstraint)}>{KINDS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
          <label>Format<select className={`${FIELD} mt-1 block sm:w-36`} value={format} onChange={(e) => setFormat(e.target.value as TestDataFormat)}>{FORMATS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
          <label>Records<input className={`${FIELD} mt-1 block sm:w-24`} type="number" min={1} max={50} required value={records || ''} onChange={(e) => setRecords(Number(e.target.value))} /></label>
          <button type="submit" className={PRIMARY} disabled={busy}>{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}{busy ? 'Generating…' : 'Generate'}</button>
        </div>
        {error && <p role="alert" className="text-red-700">{error}</p>}
      </form>
      {datasets.length > 0 && (
        <ul className="divide-y divide-slate-100 border-t border-slate-200">
          {datasets.map((d) => (
            <li key={d.id} className="px-5 py-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button type="button" aria-expanded={open === d.id} className="min-w-0 text-left" onClick={() => setOpen(open === d.id ? '' : d.id)}>
                  <span className="block font-semibold text-slate-900">{d.title}</span>
                  <span className="text-slate-500">{d.recordCount} record{d.recordCount === 1 ? '' : 's'}, {FORMATS.find(([id]) => id === d.format)?.[1] ?? d.format}</span>
                </button>
                <span className="flex items-center gap-2">
                  <button type="button" className={SECONDARY} onClick={() => void copy(d)}><Copy className="h-3.5 w-3.5" />{copied === d.id ? 'Copied' : 'Copy'}</button>
                  <button type="button" className={SECONDARY} onClick={() => triggerFileDownload(`${slugifyFilename(d.title)}.${FORMATS.find(([id]) => id === d.format)?.[2] ?? 'txt'}`, d.formattedOutput, 'text/plain;charset=utf-8')}><Download className="h-3.5 w-3.5" />Download</button>
                  <button type="button" aria-label={`Delete ${d.title}`} className="p-1 text-slate-400 hover:text-red-700" onClick={() => { if (window.confirm(`Delete "${d.title}"?`)) onDeleteDataset(d.id); }}><Trash2 className="h-3.5 w-3.5" /></button>
                </span>
              </div>
              {open === d.id && <pre tabIndex={0} className="mt-3 max-h-80 overflow-auto rounded-lg bg-slate-900 p-3 font-mono text-[11px] leading-5 text-slate-100">{d.formattedOutput}</pre>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

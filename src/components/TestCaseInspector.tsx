import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Check, ChevronRight, Copy, Pencil, PlayCircle, Trash2, X } from 'lucide-react';
import {
  ALL_AUTOMATION_READINESS,
  ALL_REVIEW_STATUSES,
  BASIC_TEST_TYPES,
  CASE_ANGLES,
  CORE_SUITE_TAGS,
  basicTestType,
  basicTestTypeLabel,
  caseAngle,
  categoryFor,
  resolveAutomationReadiness,
  resolveSuiteTags,
  resolveTestTechnique,
  type AutomationReadiness,
  type BasicTestType,
  type ExecutionStatus,
  type RequirementItem,
  type SuiteTag,
  type TestCase,
  type TestCaseReviewStatus,
  type TestPriority,
  type TestTechnique,
} from '../types/qa';
import { formatSingleTestCaseMarkdown } from '../utils/exportSuite';
import type { LatestResult } from '../utils/latestResults';

interface TestCaseInspectorProps {
  testCase: TestCase;
  /** Test scenarios this case can be linked to */
  requirements: RequirementItem[];
  latestRunSummary?: LatestResult | null;
  onRunInBrowser: () => void;
  onOpenScenario: (scenarioId: string) => void;
  onOpenRun: (runId: string) => void;
  onUpdate: (updated: TestCase) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}

const FIELD =
  'mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-normal leading-relaxed text-slate-900 focus:border-blue-600 focus:outline-none';
const ICON_BUTTON = 'inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900';

const STATUS_TONE: Partial<Record<ExecutionStatus, string>> = {
  Pass: 'text-emerald-700',
  Fail: 'text-red-700',
  Blocked: 'text-amber-700',
  Retest: 'text-amber-700',
};

export function TestCaseInspector({
  testCase,
  requirements,
  latestRunSummary,
  onRunInBrowser,
  onOpenScenario,
  onOpenRun,
  onUpdate,
  onDelete,
  onClose,
}: TestCaseInspectorProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setIsEditing(false);
    setConfirmDelete(false);
    setCopied(false);
  }, [testCase.id]);

  const copyCase = async () => {
    try {
      await navigator.clipboard.writeText(formatSingleTestCaseMarkdown(testCase));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // The browser refused clipboard access
    }
  };

  const review = testCase.reviewStatus ?? 'Draft';
  const angle = caseAngle(testCase);
  const linked = requirements.filter((r) => testCase.requirementIds.includes(r.id));
  const api = testCase.apiDetails;

  return (
    <aside aria-label={`Test case ${testCase.id}`} className="flex h-full flex-col border-l border-slate-200 bg-white">
      <div className="border-b border-slate-200 px-6 pb-4 pt-3">
        <div className="flex items-center justify-between gap-3">
          <p className="min-w-0 truncate text-xs text-slate-500">
            <span className="font-mono font-semibold text-slate-900">{testCase.id}</span>
            {' · '}
            {basicTestTypeLabel(testCase)}
            {angle && ` · ${angle}`}
            {' · '}
            {testCase.priority}
          </p>
          <div className="flex shrink-0 items-center">
            <button type="button" onClick={() => setIsEditing((v) => !v)} aria-label="Edit test case" title="Edit" aria-pressed={isEditing} className={isEditing ? `${ICON_BUTTON} bg-slate-100 text-slate-900` : ICON_BUTTON}>
              <Pencil className="h-3.5 w-3.5" />
            </button>
            <button type="button" onClick={() => void copyCase()} aria-label="Copy test case" title="Copy" className={ICON_BUTTON}>
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            </button>
            <button type="button" onClick={() => setConfirmDelete(true)} aria-label="Delete test case" title="Delete" className={`${ICON_BUTTON} hover:bg-red-50 hover:text-red-700`}>
              <Trash2 className="h-3.5 w-3.5" />
            </button>
            <button type="button" onClick={onClose} aria-label="Close" className={ICON_BUTTON}>
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {confirmDelete && (
          <div role="alert" className="mt-2 flex items-center justify-between gap-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
            <span>Delete this test case?</span>
            <span className="flex gap-3 font-semibold">
              <button type="button" onClick={() => onDelete(testCase.id)} className="hover:underline">Delete</button>
              <button type="button" onClick={() => setConfirmDelete(false)} className="text-slate-700 hover:underline">Keep</button>
            </span>
          </div>
        )}

        {!isEditing && (
          <>
            <h2 className="mt-2 font-display text-base font-bold leading-snug text-slate-900">{testCase.title}</h2>
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                onClick={onRunInBrowser}
                title="The AI runs this case in a real browser"
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-blue-700 px-3 py-1.5 font-medium text-white hover:bg-blue-800"
              >
                <PlayCircle className="h-3.5 w-3.5" />
                <span>Run in browser</span>
              </button>
              {review !== 'Approved' && (
                <button
                  type="button"
                  onClick={() => onUpdate({ ...testCase, reviewStatus: 'Approved' })}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>Approve</span>
                </button>
              )}
              <span className="ml-auto text-slate-500">
                {latestRunSummary ? <button type="button" className="hover:underline" title={`Open ${latestRunSummary.runName}`} onClick={() => onOpenRun(latestRunSummary.runId)}>Last run: <span className={`font-semibold ${STATUS_TONE[latestRunSummary.status] ?? 'text-slate-700'}`}>{latestRunSummary.status}</span></button> : 'Not run yet'}
              </span>
            </div>
          </>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-6 py-5">
        {isEditing ? (
          <EditForm
            key={testCase.id}
            testCase={testCase}
            requirements={requirements}
            onCancel={() => setIsEditing(false)}
            onSave={(updated) => { onUpdate(updated); setIsEditing(false); }}
          />
        ) : (
          <div className="space-y-6">
            {testCase.syncMeta?.externalTitle && (
              <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
                From your framework: <span className="break-all font-mono text-slate-800">{testCase.syncMeta.externalSpecPath}{testCase.syncMeta.externalLine ? `:${testCase.syncMeta.externalLine}` : ''}</span>.
                {testCase.syncMeta.partlyRead ? ' Its code could not be read completely. When it passes in Automation Studio, the missing steps are filled in.' : ' Change the test there, then check for changes in Automation Studio.'}
              </p>
            )}
            {testCase.preconditions.length > 0 && (
              <Section title="Before you start">
                <ul className="list-disc space-y-1 pl-4 text-sm leading-relaxed text-slate-700">
                  {testCase.preconditions.map((item, i) => <li key={i}>{item}</li>)}
                </ul>
              </Section>
            )}

            <Section title="Steps">
              <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-slate-800 marker:text-xs marker:text-slate-400">
                {testCase.steps.map((step, i) => <li key={i} className="pl-1">{step}</li>)}
              </ol>
            </Section>

            <Section title="Expected result">
              <ul className="space-y-2 text-sm leading-relaxed text-slate-900">
                {testCase.expectedResults.map((result, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <Check className="mt-1 h-3.5 w-3.5 shrink-0 text-emerald-700" />
                    <span>{result}</span>
                  </li>
                ))}
              </ul>
            </Section>

            {testCase.testData && (
              <Section title="Test data">
                <pre className="overflow-x-auto whitespace-pre-wrap rounded-lg bg-slate-50 p-3 font-mono text-xs leading-relaxed text-slate-800">{testCase.testData}</pre>
              </Section>
            )}

            {api && (api.endpoint || api.method) && (
              <Section title="API request">
                <div className="space-y-2 rounded-lg bg-slate-50 p-3 font-mono text-xs text-slate-800">
                  <p className="break-all">
                    <span className="font-semibold text-blue-700">{api.method || 'GET'}</span> {api.endpoint}
                    {api.expectedStatus && <span className="text-slate-500"> → {api.expectedStatus}</span>}
                  </p>
                  {api.headers && <pre className="whitespace-pre-wrap text-slate-600">{api.headers}</pre>}
                  {api.payload && <pre className="overflow-x-auto whitespace-pre-wrap">{api.payload}</pre>}
                </div>
              </Section>
            )}

            <details className="group border-t border-slate-200 pt-4 text-xs">
              <summary className="flex cursor-pointer list-none items-center gap-1.5 font-semibold text-slate-600 hover:text-slate-900 [&::-webkit-details-marker]:hidden">
                <ChevronRight className="h-3.5 w-3.5 transition-transform group-open:rotate-90" />
                <span>More details</span>
              </summary>
              <dl className="mt-3 grid grid-cols-[110px_1fr] gap-x-3 gap-y-2 text-slate-800">
                <dt className="text-slate-500">Test scenarios</dt>
                <dd>
                  {linked.length === 0 ? 'None linked' : linked.map((r) => (
                    <button key={r.id} type="button" onClick={() => onOpenScenario(r.id)} className="block text-left text-blue-700 hover:underline">
                      {r.id}: {r.title}
                    </button>
                  ))}
                </dd>
                <dt className="text-slate-500">Review</dt>
                <dd>{review}</dd>
                <dt className="text-slate-500">Automation</dt>
                <dd>{resolveAutomationReadiness(testCase)}</dd>
                <dt className="text-slate-500">Tags</dt>
                <dd>{resolveSuiteTags(testCase).join(', ')}</dd>
              </dl>
            </details>
          </div>
        )}
      </div>
    </aside>
  );
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section>
    <h3 className="mb-2 text-xs font-semibold text-slate-500">{title}</h3>
    {children}
  </section>
);

const lines = (text: string, prefix: RegExp) => text.split('\n').map((s) => s.replace(prefix, '').trim()).filter(Boolean);

function EditForm({ testCase, requirements, onSave, onCancel }: { testCase: TestCase; requirements: RequirementItem[]; onSave: (updated: TestCase) => void; onCancel: () => void }) {
  const [title, setTitle] = useState(testCase.title);
  const [steps, setSteps] = useState(testCase.steps.join('\n'));
  const [expected, setExpected] = useState(testCase.expectedResults.join('\n'));
  const [preconditions, setPreconditions] = useState(testCase.preconditions.join('\n'));
  const [testData, setTestData] = useState(testCase.testData);
  const [type, setType] = useState<BasicTestType>(basicTestType(testCase));
  const [technique, setTechnique] = useState<TestTechnique>(resolveTestTechnique(testCase));
  const [priority, setPriority] = useState<TestPriority>(testCase.priority);
  const [review, setReview] = useState<TestCaseReviewStatus>(testCase.reviewStatus ?? 'Draft');
  const [automation, setAutomation] = useState<AutomationReadiness>(resolveAutomationReadiness(testCase));
  const [reqIds, setReqIds] = useState(testCase.requirementIds);
  const [tags, setTags] = useState<SuiteTag[]>(resolveSuiteTags(testCase));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const newSteps = lines(steps, /^\d+\.\s*/);
    const newExpected = lines(expected, /^[-*]\s*/);
    // Only what was changed is written, so a finer type such as "visual" survives an edit of the title
    const kindChanged = type !== basicTestType(testCase) || technique !== resolveTestTechnique(testCase);
    onSave({
      ...testCase,
      title: title.trim() || testCase.title,
      steps: newSteps.length ? newSteps : testCase.steps,
      expectedResults: newExpected.length ? newExpected : testCase.expectedResults,
      preconditions: lines(preconditions, /^[-*]\s*/),
      testData: testData.trim(),
      ...(kindChanged && {
        testType: type === basicTestType(testCase) ? testCase.testType : type,
        technique,
        category: categoryFor(type, technique),
      }),
      priority,
      reviewStatus: review,
      automationReadiness: automation,
      requirementIds: reqIds,
      suiteTags: tags,
    });
  };

  return (
    <form onSubmit={submit} className="space-y-4 text-xs font-semibold text-slate-700">
      <label className="block">Title<input value={title} onChange={(e) => setTitle(e.target.value)} className={FIELD} /></label>
      <label className="block">Steps, one per line<textarea rows={6} value={steps} onChange={(e) => setSteps(e.target.value)} className={FIELD} /></label>
      <label className="block">Expected result, one per line<textarea rows={4} value={expected} onChange={(e) => setExpected(e.target.value)} className={FIELD} /></label>
      <label className="block">Before you start, one per line<textarea rows={2} value={preconditions} onChange={(e) => setPreconditions(e.target.value)} className={FIELD} /></label>
      <label className="block">Test data<textarea rows={2} value={testData} onChange={(e) => setTestData(e.target.value)} className={`${FIELD} font-mono`} /></label>

      <div className="grid grid-cols-2 gap-3">
        <label>Type<select value={type} onChange={(e) => setType(e.target.value as BasicTestType)} className={FIELD}>{BASIC_TEST_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></label>
        <label>Checks<select value={technique} onChange={(e) => setTechnique(e.target.value as TestTechnique)} className={FIELD}>{CASE_ANGLES.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select></label>
        <label>Priority<select value={priority} onChange={(e) => setPriority(e.target.value as TestPriority)} className={FIELD}>{(['P0', 'P1', 'P2', 'P3'] as const).map((p) => <option key={p}>{p}</option>)}</select></label>
        <label>Review<select value={review} onChange={(e) => setReview(e.target.value as TestCaseReviewStatus)} className={FIELD}>{ALL_REVIEW_STATUSES.map((s) => <option key={s}>{s}</option>)}</select></label>
        <label>Automation<select value={automation} onChange={(e) => setAutomation(e.target.value as AutomationReadiness)} className={FIELD}>{ALL_AUTOMATION_READINESS.map((m) => <option key={m}>{m}</option>)}</select></label>
      </div>

      <fieldset>
        <legend>Tags</legend>
        <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1.5 font-normal text-slate-800">
          {CORE_SUITE_TAGS.map((tag) => (
            <label key={tag} className="flex items-center gap-1.5">
              <input type="checkbox" checked={tags.includes(tag)} onChange={() => setTags((v) => (v.includes(tag) ? v.filter((t) => t !== tag) : [...v, tag]))} />
              {tag}
            </label>
          ))}
        </div>
      </fieldset>

      {requirements.length > 0 && (
        <fieldset>
          <legend>Test scenarios this case proves</legend>
          <div className="mt-1.5 max-h-44 space-y-1.5 overflow-y-auto rounded-md border border-slate-200 p-2.5 font-normal text-slate-800">
            {requirements.map((r) => (
              <label key={r.id} className="flex items-start gap-2">
                <input type="checkbox" className="mt-0.5" checked={reqIds.includes(r.id)} onChange={() => setReqIds((v) => (v.includes(r.id) ? v.filter((x) => x !== r.id) : [...v, r.id]))} />
                <span>{r.id}: {r.title}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <div className="flex justify-end gap-2 pt-1">
        <button type="button" onClick={onCancel} className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium hover:bg-slate-50">Cancel</button>
        <button type="submit" className="rounded-md bg-blue-700 px-3.5 py-1.5 font-medium text-white hover:bg-blue-800">Save changes</button>
      </div>
    </form>
  );
}

import { useState, type FormEvent } from 'react';
import { ArrowLeft, Loader2, Play, RefreshCw, Save } from 'lucide-react';
import { clearQaReview, reviewQaBrowser, useQaBrowser, type QaReview, type QaReviewCase } from '../services/qaBrowserStore';
import type { ProjectRequirement, QAProject, TestCase, TestPriority } from '../types/qa';
import { nextRequirementNumber, reviewContext, type QaCaseDraft, type QaReviewSelection } from '../utils/qaBrowserCase';

const PRIMARY = 'inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50';
const SECONDARY = 'inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50';
const AREA: Record<string, string> = { functional: 'Functional', ui: 'UI', api: 'API' };
const RESULT = { passed: ['Passed', 'text-emerald-700'], failed: ['Failed', 'text-red-700'], untested: ['Not tested yet', 'text-amber-800'] } as const;
const priorityOf = (p: string) => (['P0', 'P1', 'P2', 'P3'].includes(p) ? p : 'P1') as TestPriority;

interface Props {
  project: QAProject;
  onSave: (drafts: QaCaseDraft[], selection: QaReviewSelection) => void;
  onBack: () => void;
  onTestNow: (message: string) => void;
}

/** At the end of a session: one list of what the application should do, and the test cases that prove it. */
export function QaReviewPanel(props: Props) {
  const qa = useQaBrowser();
  const again = () => void reviewQaBrowser(reviewContext(props.project));

  if (qa.review && (qa.review.requirements.length || qa.review.rules.length)) return <ReviewForm key={qa.review.requirements[0]?.id ?? 'rules'} review={qa.review} {...props} />;
  return (
    <section aria-label="Review" className="flex min-w-0 flex-1 flex-col items-center justify-center gap-3 bg-white p-8 text-center text-xs text-slate-600">
      {qa.reviewing ? (
        <p role="status" className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />Writing test scenarios and test cases from this session…</p>
      ) : (
        <>
          <p role={qa.reviewError ? 'alert' : 'status'} className={qa.reviewError ? 'text-red-700' : ''}>{qa.reviewError ?? 'Nothing new to add. Everything tested here is already in the project.'}</p>
          <button type="button" className={PRIMARY} onClick={again}><RefreshCw className="h-3.5 w-3.5" />Try again</button>
        </>
      )}
      <button type="button" className={SECONDARY} onClick={props.onBack}><ArrowLeft className="h-3.5 w-3.5" />Back to the results</button>
    </section>
  );
}

function ReviewForm({ review, project, onSave, onBack, onTestNow }: Props & { review: QaReview }) {
  const qa = useQaBrowser();
  const [off, setOff] = useState<Set<string>>(new Set());
  const [titles, setTitles] = useState<Record<string, string>>({});
  const toggle = (id: string) => setOff((old) => { const next = new Set(old); if (!next.delete(id)) next.add(id); return next; });
  const on = (id: string) => !off.has(id);

  const reqs = review.requirements.filter((q) => on(q.id));
  const cases = reqs.flatMap((q) => q.cases.filter((c) => on(c.id)));
  const newReqs = reqs.filter((q) => !q.existingId);
  const rules = review.rules.filter((x) => on(x.id));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const now = new Date().toISOString();
    let number = nextRequirementNumber(project);
    const requirements: ProjectRequirement[] = [];
    const drafts: QaCaseDraft[] = [];
    for (const q of reqs) {
      let reqId = q.existingId;
      if (!reqId) {
        reqId = `REQ-${String(number).padStart(3, '0')}`;
        number += 1;
        requirements.push({
          id: reqId, title: (titles[q.id] ?? q.title).trim() || q.title, description: q.description, priority: priorityOf(q.priority), moduleName: q.module,
          acceptanceCriteria: q.acceptanceCriteria.map((x) => `- ${x}`).join('\n'), routePath: q.route || undefined,
          sourceType: 'discovered', sourceRef: 'AI Tester', sourceUrl: qa.startUrl, reviewStatus: 'Draft · Observed', createdAt: now, updatedAt: now,
        });
      }
      for (const c of q.cases.filter((x) => on(x.id))) {
        drafts.push({
          title: c.title, moduleName: q.module, kind: c.area === 'api' ? 'api' : 'functional', ui: c.area === 'ui',
          category: (['positive', 'negative', 'boundary', 'security'].includes(c.kind) ? c.kind : 'positive') as TestCase['category'],
          priority: priorityOf(c.priority), requirementIds: [reqId],
          steps: qa.steps.filter((s) => c.stepNumbers.includes(s.n)),
          manual: c.result === 'untested' ? { steps: c.steps, expected: c.expected, testData: c.testData } : undefined,
        });
      }
    }
    onSave(drafts, { requirements, rules });
    clearQaReview();
  };

  return (
    <form aria-label="Review" onSubmit={submit} className="flex min-h-0 min-w-0 flex-1 flex-col bg-white text-xs">
      <div className="border-b border-slate-200 px-5 py-3">
        <h2 className="font-display text-sm font-semibold text-slate-900">Test scenarios and test cases from this session</h2>
        <p className="mt-0.5 text-slate-600">Untick what you don't want. These describe what the AI saw, so correct any scenario that is not what your application should do.</p>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5">
        <ul className="divide-y divide-slate-200">
          {review.requirements.map((q) => (
            <li key={q.id} className="py-4">
              <div className="flex items-start gap-2.5">
                <input type="checkbox" className="mt-2" aria-label={`Keep scenario: ${q.title}`} checked={on(q.id)} onChange={() => toggle(q.id)} />
                <div className="min-w-0 flex-1">
                  {q.existingId
                    ? <p className="py-1 font-semibold text-slate-900">{q.existingId}: {q.title} <span className="font-normal text-slate-500">(already in the project)</span></p>
                    : <input aria-label="Test scenario" className="w-full rounded-md border border-transparent px-1.5 py-1 -ml-1.5 text-xs font-semibold text-slate-900 hover:border-slate-300 focus:border-blue-700" disabled={!on(q.id)} value={titles[q.id] ?? q.title} onChange={(e) => setTitles({ ...titles, [q.id]: e.target.value })} />}
                  <p className="text-slate-600">{q.description} <span className="text-slate-500">{q.module}, {priorityOf(q.priority)}</span></p>
                  {q.acceptanceCriteria.length > 0 && <ul className="mt-1 list-disc pl-4 text-slate-600">{q.acceptanceCriteria.map((x) => <li key={x}>{x}</li>)}</ul>}
                  <ul className="mt-3 space-y-2">
                    {q.cases.map((c) => (
                      <CaseRow key={c.id} item={c} checked={on(q.id) && on(c.id)} disabled={!on(q.id)} onToggle={() => toggle(c.id)}
                        steps={c.stepNumbers.length ? qa.steps.filter((s) => c.stepNumbers.includes(s.n)).map((s) => s.text) : [...c.steps, ...c.expected.map((x) => `Check: ${x}`)]}
                        testData={c.testData}
                        onTestNow={qa.sessionId && c.result === 'untested' ? () => onTestNow(`Test this case: ${c.title}${c.testData?.length ? `\nTest data:\n${c.testData.map((x) => `- ${x}`).join('\n')}` : ''}\nSteps:\n${c.steps.map((x) => `- ${x}`).join('\n')}\nExpected:\n${c.expected.map((x) => `- ${x}`).join('\n')}`) : undefined} />
                    ))}
                  </ul>
                </div>
              </div>
            </li>
          ))}
        </ul>
        {review.rules.length > 0 && (
          <fieldset className="border-t border-slate-200 py-4">
            <legend className="sr-only">App rules</legend>
            <p className="font-semibold text-slate-900">Remember for next time</p>
            <p className="text-slate-600">You told the AI this in the chat. Kept in App Rules, so it won't ask again.</p>
            {review.rules.map((x) => (
              <label key={x.id} className="mt-2 flex items-start gap-2.5"><input type="checkbox" className="mt-0.5" checked={on(x.id)} onChange={() => toggle(x.id)} /><span className="text-slate-700"><span className="font-medium text-slate-900">{x.title}:</span> {x.content}</span></label>
            ))}
          </fieldset>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 px-5 py-3">
        <button type="submit" className={PRIMARY} disabled={!cases.length && !newReqs.length && !rules.length}><Save className="h-3.5 w-3.5" />Save {newReqs.length} scenario{newReqs.length === 1 ? '' : 's'} and {cases.length} test case{cases.length === 1 ? '' : 's'}</button>
        <button type="button" className={SECONDARY} onClick={onBack}>Back to the results</button>
        <p className="text-slate-500">Tested cases also get Playwright code. The others are saved as manual cases.</p>
      </div>
    </form>
  );
}

function CaseRow({ item, steps, testData, checked, disabled, onToggle, onTestNow }: { item: QaReviewCase; steps: string[]; testData?: string[]; checked: boolean; disabled: boolean; onToggle: () => void; onTestNow?: () => void }) {
  const [label, color] = RESULT[item.result];
  return (
    <li className="flex items-start gap-2.5">
      <input type="checkbox" className="mt-0.5" aria-label={`Keep test case: ${item.title}`} checked={checked} disabled={disabled} onChange={onToggle} />
      <details className="min-w-0 flex-1">
        <summary className="cursor-pointer text-slate-900">{item.title} <span className="text-slate-500">{AREA[item.area] ?? 'Functional'}, {item.kind}</span> <span className={`font-medium ${color}`}>{label}</span></summary>
        <ol className="mt-1.5 list-decimal space-y-0.5 pl-5 text-slate-600">{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
        {testData && testData.length > 0 && <p className="mt-1.5 pl-5 text-slate-600"><span className="font-medium text-slate-900">Test data:</span> {testData.join(', ')}</p>}
      </details>
      {onTestNow && <button type="button" className="inline-flex shrink-0 items-center gap-1 font-medium text-blue-700 hover:underline" onClick={onTestNow}><Play className="h-3 w-3" />Test now</button>}
    </li>
  );
}

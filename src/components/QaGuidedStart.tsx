import { useState } from 'react';
import { useTestLogins } from '../services/testLogins';
import { GUIDED_DEPTHS, GUIDED_GOALS, guidedMessage, guidedProblem, type GuidedDepth, type GuidedGoal } from '../utils/qaGuidedRequest';

const INPUT = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400';
const chip = (on: boolean) => `rounded-lg border px-2.5 py-1.5 text-xs font-medium ${on ? 'border-blue-700 bg-blue-50 text-blue-800' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`;

/** A few questions with ready answers. The app asks them, not the AI, so they cost no tokens. */
export function QaGuidedStart({ projectId, routes, onSend, onEdit }: { projectId: string; routes: string[]; onSend: (message: string) => void; onEdit: (message: string) => void }) {
  const [goal, setGoal] = useState<GuidedGoal | null>(null);
  const [route, setRoute] = useState('');
  const [role, setRole] = useState('');
  const [depth, setDepth] = useState<GuidedDepth>('main');
  const [detail, setDetail] = useState('');
  const { logins } = useTestLogins(projectId);

  const request = goal && { goal, route, role, depth, detail };
  const problem = request ? guidedProblem(request) : '';
  const message = request ? guidedMessage(request) : '';
  return (
    <div className="space-y-3 rounded-lg border border-slate-200 p-3 text-xs text-slate-700">
      <fieldset>
        <legend className="font-semibold text-slate-900">What do you want to test?</legend>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {(Object.keys(GUIDED_GOALS) as GuidedGoal[]).map((g) => <button key={g} type="button" aria-pressed={goal === g} className={chip(goal === g)} onClick={() => { setGoal(g); setDetail(''); }}>{GUIDED_GOALS[g].label}</button>)}
        </div>
      </fieldset>
      {goal && (
        <>
          {goal !== 'explore' && routes.length > 0 && (
            <label className="block font-medium">On which page?
              <select className={INPUT} value={route} onChange={(e) => setRoute(e.target.value)}>
                <option value="">The page that is open</option>
                {routes.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </label>
          )}
          {logins && logins.length > 0 && (
            <label className="block font-medium">As which user?
              <select className={INPUT} value={role} onChange={(e) => setRole(e.target.value)}>
                <option value="">Does not matter</option>
                {logins.map((l) => <option key={l.key} value={l.role}>{l.role}</option>)}
              </select>
            </label>
          )}
          {GUIDED_GOALS[goal].detail && <label className="block font-medium">Details<input className={INPUT} maxLength={300} value={detail} placeholder={GUIDED_GOALS[goal].detail} onChange={(e) => setDetail(e.target.value)} /></label>}
          <fieldset>
            <legend className="font-medium">How much?</legend>
            <div className="mt-1 flex flex-wrap gap-1.5">{GUIDED_DEPTHS.map(([d, label]) => <button key={d} type="button" aria-pressed={depth === d} className={chip(depth === d)} onClick={() => setDepth(d)}>{label}</button>)}</div>
            <p className="mt-1.5 text-slate-500">{GUIDED_GOALS[goal].cases[depth].join(', ')}</p>
          </fieldset>
          {problem && <p className="text-slate-500">{problem}</p>}
          <div className="flex gap-2">
            <button type="button" disabled={Boolean(problem)} className="rounded-lg bg-blue-700 px-3.5 py-2 font-medium text-white hover:bg-blue-800 disabled:opacity-50" onClick={() => onSend(message)}>Start test</button>
            <button type="button" disabled={Boolean(problem)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-medium hover:bg-slate-50 disabled:opacity-50" onClick={() => onEdit(message)}>Edit as text</button>
          </div>
        </>
      )}
    </div>
  );
}

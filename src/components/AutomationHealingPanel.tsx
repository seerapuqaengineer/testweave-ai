import { Check, X } from 'lucide-react';
import type { ProjectAutomationWorkspace, SelfHealEvent } from '../types/qa';
import { realHeals } from '../utils/framework/results';
import { CARD, SECONDARY, type AutomationStudioViewProps } from './AutomationStudioView';

export function AutomationHealingPanel({ workspace, onUpdateWorkspace, onApplyHeal }: AutomationStudioViewProps & { workspace: ProjectAutomationWorkspace }) {
  const heals = realHeals(workspace);
  const pending = heals.filter((h) => h.status === 'Pending');
  const done = heals.filter((h) => h.status !== 'Pending');
  const dismiss = (event: SelfHealEvent) => onUpdateWorkspace((ws) => ({ ...ws, healEvents: ws.healEvents.map((h) => (h.id === event.id ? { ...h, status: 'Dismissed' } : h)), updatedAt: new Date().toISOString() }));

  return (
    <div className="space-y-5">
      <section className={`${CARD} space-y-3 p-5 text-xs text-slate-600`}>
        <label className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <input type="checkbox" checked={workspace.autoSelfHeal} onChange={(e) => { const on = e.target.checked; onUpdateWorkspace((ws) => ({ ...ws, autoSelfHeal: on, updatedAt: new Date().toISOString() })); }} />
          Heal broken locators while tests run
        </label>
        <p>When a saved locator finds nothing, the test tries the other locators known for the same control. It uses one only if it matches exactly one visible element. Checks are never healed, so a missing result still fails the test. No AI is used.</p>
      </section>

      <section aria-labelledby="heals-heading" className={`${CARD} overflow-hidden`}>
        <h2 id="heals-heading" className="border-b border-slate-200 px-5 py-3.5 text-sm font-semibold text-slate-900">To review ({pending.length})</h2>
        {pending.length === 0 ? <p className="px-5 py-8 text-center text-xs text-slate-500">No locator needs a review. Healed locators appear here after a test run.</p> : (
          <ul className="divide-y divide-slate-100">
            {pending.map((h) => (
              <li key={h.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-4 text-xs">
                <Change event={h} />
                <div className="flex gap-2">
                  <button type="button" className={SECONDARY} onClick={() => onApplyHeal(h)}><Check className="h-3.5 w-3.5" />Use new locator</button>
                  <button type="button" className={SECONDARY} onClick={() => dismiss(h)}><X className="h-3.5 w-3.5" />Dismiss</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {done.length > 0 && (
        <section aria-labelledby="done-heading" className={`${CARD} overflow-hidden`}>
          <h2 id="done-heading" className="border-b border-slate-200 px-5 py-3.5 text-sm font-semibold text-slate-900">Reviewed ({done.length})</h2>
          <ul className="divide-y divide-slate-100">
            {done.map((h) => (
              <li key={h.id} className="flex items-start justify-between gap-3 px-5 py-3 text-xs"><Change event={h} /><span className="text-slate-500">{h.status === 'Applied' ? 'In use' : 'Dismissed'}</span></li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Change({ event }: { event: SelfHealEvent }) {
  return (
    <div className="min-w-0 flex-1">
      <p className="font-medium text-slate-900">{event.stepDescription} <span className="font-normal text-slate-500">{event.rootCause}, first in {event.testCaseId} ({event.runId})</span></p>
      <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5">
        <dt className="text-slate-500">Broken</dt><dd className="break-all font-mono text-red-800">{event.brokenSelector}</dd>
        <dt className="text-slate-500">Works now</dt><dd className="break-all font-mono text-emerald-800">{event.healedSelector}</dd>
      </dl>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
import { authorizedFetch } from '../services/authorizedFetch';
import { costText, tokensText, type AiUsageReport } from '../services/aiUsage';

const SELECT = 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900';
const CARD = 'rounded-xl border border-slate-200 bg-white';
const TH = 'whitespace-nowrap px-4 py-2.5 text-right font-medium first:text-left';
const TD = 'whitespace-nowrap px-4 py-2.5 text-right tabular-nums first:text-left';
const seconds = (ms: number) => (ms ? `${(ms / 1000).toFixed(1)} s` : '–');

const shortCost = (u: { cost: number; partCost: boolean }) => (!u.cost ? (u.partCost ? 'Unknown' : '$0') : `${u.cost < 0.01 ? '< $0.01' : `$${u.cost.toFixed(2)}`}${u.partCost ? ' +' : ''}`);

export function AiUsageView({ projects }: { projects: Array<{ id: string; name: string }> }) {
  const [days, setDays] = useState(28);
  const [project, setProject] = useState('');
  const [report, setReport] = useState<AiUsageReport | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let current = true;
    setError('');
    void (async () => {
      try {
        const res = await authorizedFetch(`/api/ai-usage?${new URLSearchParams({ days: String(days), project })}`);
        const body = await res.json().catch(() => null);
        if (!res.ok || !body) throw new Error(body?.error || 'The AI usage could not be loaded. If TestWeave was just updated, restart its server.');
        if (current) setReport(body as AiUsageReport);
      } catch (err) {
        if (current) setError(err instanceof Error ? err.message : 'The AI usage could not be loaded.');
      }
    })();
    return () => { current = false; };
  }, [days, project]);

  const total = report?.total;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-3">
        <select aria-label="Period" className={SELECT} value={days} onChange={(e) => setDays(Number(e.target.value))}>
          <option value={1}>Last 24 hours</option>
          <option value={7}>Last 7 days</option>
          <option value={28}>Last 28 days</option>
          <option value={90}>Last 90 days</option>
        </select>
        <select aria-label="Project" className={SELECT} value={project} onChange={(e) => setProject(e.target.value)}>
          <option value="">All projects</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </div>

      {error && <p role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"><AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{error}</p>}
      {!report && !error && <p className="flex items-center gap-2 text-xs text-slate-500"><Loader2 className="h-3.5 w-3.5 animate-spin" />Loading…</p>}
      {total && !error && total.calls === 0 && <p className={`${CARD} p-6 text-sm text-slate-600`}>No AI use recorded for this selection. Counting starts with the next AI task.</p>}

      {report && total && !error && total.calls > 0 && (
        <>
          <dl className={`${CARD} grid grid-cols-2 gap-4 p-5 lg:grid-cols-4`}>
            {[
              ['Estimated cost', costText(total)],
              ['Tokens read', tokensText(total.input)],
              ['Tokens written', tokensText(total.output)],
              ['AI calls', `${total.calls.toLocaleString()}${total.problems ? ` (${total.problems} failed)` : ''}`],
            ].map(([label, value]) => (
              <div key={label}><dt className="text-xs text-slate-500">{label}</dt><dd className="mt-1 text-lg font-semibold tabular-nums text-slate-900">{value}</dd></div>
            ))}
          </dl>

          <section className={CARD}>
            <h2 className="px-4 pt-4 font-display text-base font-semibold text-slate-900">By feature</h2>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-xs text-slate-700">
                <thead className="border-b border-slate-200 text-slate-500"><tr><th className={TH}>Feature</th><th className={TH}>Cost</th><th className={TH}>Read</th><th className={TH}>Written</th><th className={TH}>Calls</th><th className={TH}>Failed</th><th className={TH}>Time per call</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {report.features.map((f) => (
                    <tr key={f.name}><td className={`${TD} font-medium text-slate-900`}>{f.name}</td><td className={TD}>{shortCost(f)}</td><td className={TD}>{tokensText(f.input)}</td><td className={TD}>{tokensText(f.output)}</td><td className={TD}>{f.calls}</td><td className={TD}>{f.problems}</td><td className={TD}>{seconds(f.averageMs)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className={CARD}>
            <h2 className="px-4 pt-4 font-display text-base font-semibold text-slate-900">By Gemini model</h2>
            <p className="px-4 pt-1 text-xs text-slate-500">The most requests in a minute (RPM), tokens read in a minute (TPM) and requests in a day (RPD). Compare them with your limits in Google AI Studio.</p>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-xs text-slate-700">
                <thead className="border-b border-slate-200 text-slate-500"><tr><th className={TH}>Model</th><th className={TH}>Cost</th><th className={TH}>Peak RPM</th><th className={TH}>Peak TPM</th><th className={TH}>Peak RPD</th><th className={TH}>Limit reached</th><th className={TH}>Time per call</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {report.models.map((m) => (
                    <tr key={m.name}><td className={`${TD} font-medium text-slate-900`}>{m.name}</td><td className={TD}>{shortCost(m)}</td><td className={TD}>{m.peakRequestsPerMinute}</td><td className={TD}>{tokensText(m.peakTokensPerMinute)}</td><td className={TD}>{m.peakRequestsPerDay}</td><td className={TD}>{m.limitHits ? `${m.limitHits} times` : 'Never'}</td><td className={TD}>{seconds(m.averageMs)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <p className="text-xs text-slate-500">Costs are estimates from Google’s paid prices of January 2027. Your Google bill is the exact figure. Only numbers are stored, for 90 days, never your prompts or results.</p>
        </>
      )}
    </div>
  );
}

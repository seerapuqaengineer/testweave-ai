import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { X } from 'lucide-react';
import { costText, showAiUsage, tokensText, useLastAiUsage } from '../services/aiUsage';

/** A short note after an AI task. Goes away by itself. */
export function AiUsageNote() {
  const usage = useLastAiUsage();
  useEffect(() => {
    if (!usage) return undefined;
    const timer = setTimeout(() => showAiUsage(null), 10_000);
    return () => clearTimeout(timer);
  }, [usage]);
  if (!usage) return null;
  return (
    <div role="status" className="fixed bottom-4 right-4 z-40 flex items-start gap-3 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs text-slate-700 shadow-lg">
      <div>
        <p className="font-semibold text-slate-900">{usage.feature}: {costText(usage)}</p>
        <p className="mt-0.5 tabular-nums text-slate-500">{tokensText(usage.input)} tokens read, {tokensText(usage.output)} written. <Link to="/settings/usage" className="font-semibold text-blue-700 hover:underline">AI usage</Link></p>
      </div>
      <button type="button" aria-label="Dismiss" className="text-slate-400 hover:text-slate-700" onClick={() => showAiUsage(null)}><X className="h-3.5 w-3.5" /></button>
    </div>
  );
}

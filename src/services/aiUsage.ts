/** What the AI features used: a note after each task, and the report in Settings. */
import { useSyncExternalStore } from 'react';

export interface AiUsage { calls: number; input: number; output: number; cost: number; partCost: boolean }
export interface AiTaskUsage extends AiUsage { feature: string }

interface Row extends AiUsage { name: string; problems: number; averageMs: number }
export interface AiUsageReport {
  total: Omit<Row, 'name'>;
  features: Row[];
  models: Array<Row & { limitHits: number; peakRequestsPerMinute: number; peakTokensPerMinute: number; peakRequestsPerDay: number }>;
}

export const tokensText = (n: number) => (n < 1_000 ? String(n) : n < 100_000 ? `${(n / 1_000).toFixed(1)}K` : n < 1_000_000 ? `${Math.round(n / 1_000)}K` : `${(n / 1_000_000).toFixed(1)}M`);

export function costText(u: Pick<AiUsage, 'cost' | 'partCost'>): string {
  if (!u.cost) return u.partCost ? 'cost unknown' : '$0';
  const cost = u.cost < 0.01 ? 'less than $0.01' : `about $${u.cost.toFixed(2)}`;
  return u.partCost ? `${cost}, plus a model without a known price` : cost;
}

let last: AiTaskUsage | null = null;
const listeners = new Set<() => void>();
export const showAiUsage = (usage: AiTaskUsage | null) => { last = usage; listeners.forEach((l) => l()); };
export const useLastAiUsage = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => last);

/** The server adds this to every answer that needed AI. */
export function readAiUsage(res: Response) {
  const header = res.headers.get('X-AI-Usage');
  if (!header) return;
  try { showAiUsage(JSON.parse(header) as AiTaskUsage); } catch { /* only a note */ }
}

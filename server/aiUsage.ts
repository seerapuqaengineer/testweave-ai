/** Counts the tokens of every Gemini call. Keeps numbers only: never a prompt, an answer or a name. */
import { FinishReason, type GoogleGenAI } from '@google/genai';
import { AsyncLocalStorage } from 'async_hooks';
import type { Express, NextFunction, Request, Response } from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';

/** USD per million tokens, from https://aistudio.google.com/docs/pricing on 2027-01-01 (paid tier). Output includes thinking. */
const PRICES: Record<string, { input: number; cached: number; output: number }> = {
  'gemini-4-hydrogen': { input: 1.5, cached: 0.075, output: 7.5 },
  'gemini-helium': { input: 1.5, cached: 0.075, output: 7.5 },
  'gemini-3.8-flash': { input: 1.5, cached: 0.15, output: 7.5 },
  'gemini-3.6-flash': { input: 1.5, cached: 0.15, output: 7.5 },
  'gemini-3.5-flash-lite': { input: 0.3, cached: 0.03, output: 2.5 },
  'gemini-3.1-flash-lite': { input: 0.25, cached: 0.025, output: 1.5 },
};

/** First match wins. Paths are the ones of the request. */
const FEATURES: Array<[RegExp, string]> = [
  [/^\/api\/qa-browser\/sessions\/[^/]+\/messages/, 'AI Tester chat'],
  [/^\/api\/qa-browser\/review/, 'Review after a chat'],
  [/^\/api\/agent\/qa-browser\//, 'Autonomous browser run'],
  [/^\/api\/agent\/generate-data/, 'Test data'],
  [/^\/api\/agent\/generate/, 'Test suite'],
  [/^\/api\/agent\/expand/, 'More test cases'],
  [/^\/api\/agent\/parse-document/, 'Document upload'],
  [/^\/api\/agent\/import-figma/, 'Figma import'],
  [/^\/api\/agent\/draft-bug/, 'Bug report'],
  [/^\/api\/agent\/release-brief/, 'Release brief'],
  [/^\/api\/automation\/scenarios/, 'Scenarios from code'],
];

interface UsageRecord {
  at: number;
  feature: string;
  project: string;
  model: string;
  /** All input, the cached part included */
  input: number;
  cached: number;
  /** Written text plus thinking: both are billed as output */
  output: number;
  ms: number;
  /** 'cut': the answer was too long and could not be used */
  problem?: 'limit' | 'busy' | 'cut' | 'error';
}

export interface UsageTotal { calls: number; input: number; output: number; cost: number; /** Some calls used a model without a known price */ partCost: boolean }

export const noUsage = (): UsageTotal => ({ calls: 0, input: 0, output: 0, cost: 0, partCost: false });

function costOf(r: Pick<UsageRecord, 'model' | 'input' | 'cached' | 'output'>): number | null {
  const p = PRICES[r.model];
  return p ? ((r.input - r.cached) * p.input + r.cached * p.cached + r.output * p.output) / 1_000_000 : null;
}

function add(total: UsageTotal, r: UsageRecord) {
  const cost = costOf(r);
  total.calls += 1;
  total.input += r.input;
  total.output += r.output;
  total.cost += cost ?? 0;
  total.partCost ||= cost === null && r.input + r.output > 0;
}

export function addTotals(a: UsageTotal, b: UsageTotal): UsageTotal {
  return { calls: a.calls + b.calls, input: a.input + b.input, output: a.output + b.output, cost: a.cost + b.cost, partCost: a.partCost || b.partCost };
}

// ── Storage: one line per call in a file on the server ─────────────────────

const DAY = 86_400_000;
const KEEP_DAYS = 90;
const file = () => path.join(process.env.TESTWEAVE_DATA_DIR?.trim() || path.join(os.homedir(), '.testweave'), 'ai-usage.jsonl');
let warned = false;

function readAll(): UsageRecord[] {
  if (!fs.existsSync(file())) return [];
  return fs.readFileSync(file(), 'utf8').split('\n').flatMap((line) => {
    try { return line ? [JSON.parse(line) as UsageRecord] : []; } catch { return []; } // a half-written line
  });
}

function save(r: UsageRecord) {
  try {
    fs.mkdirSync(path.dirname(file()), { recursive: true, mode: 0o700 });
    fs.appendFileSync(file(), `${JSON.stringify(r)}\n`, { mode: 0o600 });
  } catch (err) {
    // Counting must never break the feature that is being counted
    if (!warned) console.error('AI usage could not be saved:', err instanceof Error ? err.message : err);
    warned = true;
  }
}

function dropOld() {
  try {
    const all = readAll();
    const recent = all.filter((r) => r.at > Date.now() - KEEP_DAYS * DAY);
    if (recent.length === all.length) return;
    const next = `${file()}.new`;
    fs.writeFileSync(next, recent.map((r) => `${JSON.stringify(r)}\n`).join(''), { mode: 0o600 });
    fs.renameSync(next, file());
  } catch (err) {
    console.error('Old AI usage could not be removed:', err instanceof Error ? err.message : err);
  }
}

// ── Counting ───────────────────────────────────────────────────────────────

interface Context { feature: string; project: string; total: UsageTotal }
const current = new AsyncLocalStorage<Context>();

/** What the request that is being handled has used so far. */
export const usageSoFar = (): UsageTotal => ({ ...(current.getStore()?.total ?? noUsage()) });

function problemOf(err: unknown): UsageRecord['problem'] {
  const e = err as { status?: number; message?: string };
  const text = `${e?.status ?? ''} ${e?.message ?? err}`;
  return /\b429\b|RESOURCE_EXHAUSTED/.test(text) ? 'limit' : /\b50[0-4]\b|UNAVAILABLE|high demand|fetch failed/i.test(text) ? 'busy' : 'error';
}

type Counts = Pick<UsageRecord, 'input' | 'cached' | 'output'>;

async function counted<T>(model: string, run: () => Promise<T>, counts: (answer: T) => Counts & { cut?: boolean }): Promise<T> {
  const context = current.getStore();
  const started = Date.now();
  const note = (c: Counts, problem?: UsageRecord['problem']) => {
    const r: UsageRecord = { at: Date.now(), feature: context?.feature ?? 'Other', project: context?.project ?? '', model, ...c, ms: Date.now() - started, ...(problem ? { problem } : {}) };
    save(r);
    if (context) add(context.total, r);
  };
  try {
    const answer = await run();
    const { cut, ...used } = counts(answer);
    note(used, cut ? 'cut' : undefined);
    return answer;
  } catch (err) {
    note({ input: 0, cached: 0, output: 0 }, problemOf(err));
    throw err;
  }
}

/** Makes a Gemini client count every call, so a new feature is counted without doing anything for it. */
export function countUsage(ai: GoogleGenAI): GoogleGenAI {
  const generate = ai.models.generateContent.bind(ai.models);
  ai.models.generateContent = (params) => counted(params.model, () => generate(params), (answer) => {
    const u = answer.usageMetadata;
    return {
      input: (u?.promptTokenCount ?? 0) + (u?.toolUsePromptTokenCount ?? 0),
      cached: u?.cachedContentTokenCount ?? 0,
      output: (u?.candidatesTokenCount ?? 0) + (u?.thoughtsTokenCount ?? 0),
      cut: answer.candidates?.[0]?.finishReason === FinishReason.MAX_TOKENS,
    };
  });

  const { interactions } = ai;
  const create = interactions.create.bind(interactions) as (...args: unknown[]) => Promise<unknown>;
  (interactions as { create: unknown }).create = (...args: unknown[]) => counted(String((args[0] as { model?: string })?.model ?? 'unknown'), () => create(...args), (answer) => {
    const u = (answer as { usage?: Record<string, number | undefined> })?.usage;
    return {
      input: (u?.total_input_tokens ?? 0) + (u?.total_tool_use_tokens ?? 0),
      cached: u?.total_cached_tokens ?? 0,
      output: (u?.total_output_tokens ?? 0) + (u?.total_thought_tokens ?? 0),
    };
  });
  return ai;
}

/** Remembers which feature and project a request belongs to, and tells the browser what it used. */
export function usageContext(req: Request, res: Response, next: NextFunction) {
  const url = req.originalUrl.split('?')[0];
  const context: Context = {
    feature: FEATURES.find(([pattern]) => pattern.test(url))?.[1] ?? 'Other',
    project: String(req.headers['x-testweave-project'] ?? '').slice(0, 100),
    total: noUsage(),
  };
  const json = res.json.bind(res);
  res.json = (body) => {
    if (context.total.calls && !res.headersSent) res.setHeader('X-AI-Usage', JSON.stringify({ feature: context.feature, ...context.total }));
    return json(body);
  };
  current.run(context, next);
}

// ── The report ─────────────────────────────────────────────────────────────

const group = <K,>(records: UsageRecord[], key: (r: UsageRecord) => K) => {
  const groups = new Map<K, UsageRecord[]>();
  for (const r of records) groups.set(key(r), [...(groups.get(key(r)) ?? []), r]);
  return groups;
};
const totalOf = (records: UsageRecord[]) => records.reduce((t, r) => { add(t, r); return t; }, noUsage());
const most = (groups: Map<unknown, UsageRecord[]>, value: (r: UsageRecord[]) => number) => Math.max(0, ...[...groups.values()].map(value));
const speed = (records: UsageRecord[]) => {
  const good = records.filter((r) => !r.problem);
  return good.length ? Math.round(good.reduce((n, r) => n + r.ms, 0) / good.length) : 0;
};

export function registerAiUsageRoutes(app: Express) {
  dropOld();
  app.get('/api/ai-usage', (req: Request, res: Response) => {
    try {
      const days = Math.min(KEEP_DAYS, Math.max(1, Number(req.query.days) || 28));
      const project = typeof req.query.project === 'string' ? req.query.project : '';
      const records = readAll().filter((r) => r.at > Date.now() - days * DAY && (!project || r.project === project));
      const problems = (list: UsageRecord[]) => list.filter((r) => r.problem).length;
      const row = (list: UsageRecord[]) => ({ ...totalOf(list), problems: problems(list), averageMs: speed(list) });
      res.json({
        total: row(records),
        features: [...group(records, (r) => r.feature)].map(([name, list]) => ({ name, ...row(list) })).sort((a, b) => b.cost - a.cost),
        models: [...group(records, (r) => r.model)].map(([name, list]) => {
          const minutes = group(list, (r) => Math.floor(r.at / 60_000));
          return {
            name, ...row(list),
            limitHits: list.filter((r) => r.problem === 'limit').length,
            peakRequestsPerMinute: most(minutes, (l) => l.length),
            peakTokensPerMinute: most(minutes, (l) => l.reduce((n, r) => n + r.input, 0)),
            peakRequestsPerDay: most(group(list, (r) => new Date(r.at).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' })), (l) => l.length), // Google's day
          };
        }).sort((a, b) => b.calls - a.calls),
      });
    } catch (err) {
      console.error('AI usage:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'The AI usage could not be read.' });
    }
  });
}

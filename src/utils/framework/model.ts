/** Turns saved test cases and locators into a plain description of a test project, before any language is chosen. */
import {
  resolveAutomationReadiness, resolveSuiteTags, resolveTestType,
  type AutomationFrameworkFile, type DiscoveredLocator, type QAProject, type StructuredStep, type TestCase,
} from '../../types/qa';

export type FrameworkLanguage = 'playwright-ts' | 'playwright-js' | 'playwright-python';

export interface Field {
  /** Words for the variable name, e.g. ['save', 'button'] */
  words: string[];
  /** Words for methods, e.g. ['save'] in clickSave */
  action: string[];
  label: string;
  locatorId: string;
  selector: string;
  fallbacks: string[];
}

export interface PageModel {
  words: string[];
  route: string;
  title: string;
  fields: Field[];
}

export type FieldAction = 'click' | 'fill' | 'select' | 'check' | 'uncheck' | 'hover' | 'visible' | 'disabled';

export type Call =
  | { kind: 'field'; page: PageModel; field: Field; action: FieldAction; value: string }
  | { kind: 'open'; path: string }
  | { kind: 'press'; key: string }
  | { kind: 'text' | 'noText' | 'url'; value: string }
  | { kind: 'layout'; phone: boolean }
  | { kind: 'noErrors'; site: string }
  | { kind: 'back' }
  | { kind: 'api'; method: string; path: string; status: number; body?: unknown; loggedIn: boolean };

export interface TestModel {
  suiteId: string;
  tc: TestCase;
  tags: string[];
  /** Empty when the test still has to be recorded */
  calls: Call[];
  /** Why there is no code yet. Empty when there is. */
  todo: string;
}

export interface SuiteModel {
  suiteId: string;
  title: string;
  words: string[];
  tests: TestModel[];
}

export interface FrameworkModel {
  key: string;
  name: string;
  baseUrl: string;
  pages: PageModel[];
  suites: SuiteModel[];
  /** TEST_USERNAME and the like: read from .env, never written into code */
  envNames: string[];
}

/** Where each test ended up, to match a report back to its test case. */
export interface FrameworkTest {
  suiteId: string;
  suiteTitle: string;
  caseId: string;
  title: string;
  file: string;
  /** Test title (TypeScript, JavaScript) or function name (Python) as it appears in the report */
  name: string;
  todo: string;
  checks: number;
  /** Settings it reads from .env, such as TEST_PASSWORD */
  envNames: string[];
  /** Set for the team's own tests: file and full title */
  key?: string;
}

export interface FrameworkBuild {
  files: AutomationFrameworkFile[];
  tests: FrameworkTest[];
  model: FrameworkModel;
}

export const wordsOf = (raw: string, max = 5): string[] =>
  raw.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/['’]/g, '').split(/[^a-zA-Z0-9]+/).filter(Boolean).slice(0, max).map((w) => w.toLowerCase());
const safeStart = (s: string) => (/^\d/.test(s) ? `n${s}` : s);
export const pascal = (words: string[]) => words.map((w) => w[0].toUpperCase() + w.slice(1)).join('');
export const camel = (words: string[]) => { const p = pascal(words); return safeStart(p[0].toLowerCase() + p.slice(1)); };
export const snake = (words: string[]) => safeStart(words.join('_'));
export const kebab = (words: string[]) => words.join('-');

/** Returns words that have not been used yet, by adding a number when needed. */
function uniqueWords() {
  const used = new Set<string>();
  return (words: string[]): string[] => {
    let next = words;
    for (let n = 2; used.has(next.join('')); n += 1) next = [...words, String(n)];
    used.add(next.join(''));
    return next;
  };
}

const ROLES = new Set(['button', 'link', 'textbox', 'searchbox', 'combobox', 'checkbox', 'radio', 'switch', 'tab', 'menuitem', 'option', 'slider', 'spinbutton']);
const SUFFIX: Record<string, string> = {
  textbox: 'input', searchbox: 'input', spinbutton: 'input', input: 'input', textarea: 'input', email: 'input', password: 'input', text: 'input',
  combobox: 'select', select: 'select', link: 'link', a: 'link', button: 'button', submit: 'button', checkbox: 'checkbox', radio: 'radio', switch: 'switch', tab: 'tab', menuitem: 'item', option: 'option', heading: 'heading',
};

/** Older screens saved Playwright calls such as getByRole("button", { name: "Save" }); every language understands the selector form. */
function toSelector(raw: string): string | null {
  const s = raw.trim().replace(/^page\./, '');
  if (!s || /^(url|flow):/.test(s)) return null;
  const call = /^(getBy\w+|locator)\(\s*(["'`])((?:\\.|(?!\2).)*)\2\s*(?:,\s*\{(.*)\}\s*)?\)$/.exec(s);
  if (!call) return /^getBy|^locator\(/.test(s) ? null : s;
  const value = call[3].replace(/\\(.)/g, '$1');
  const q = JSON.stringify(value);
  if (call[1] === 'locator') return value;
  if (call[1] === 'getByTestId') return `[data-testid=${q}]`;
  if (call[1] === 'getByPlaceholder') return `[placeholder=${q}]`;
  if (call[1] === 'getByText') return `text=${q}`;
  if (call[1] === 'getByLabel') return `[aria-label=${q}]`;
  if (call[1] !== 'getByRole') return null;
  const name = /name:\s*(["'`])((?:\\.|(?!\1).)*)\1/.exec(call[4] ?? '');
  return name ? `role=${value}[name=${JSON.stringify(name[2].replace(/\\(.)/g, '$1'))}i]` : `role=${value}`;
}

function fallbacksFor(loc: DiscoveredLocator, selector: string): string[] {
  // "Edit" in row 2 has no safe replacement: another row would be a different element
  if (/>> nth=/.test(selector)) return [];
  const guesses = ROLES.has(loc.elementType) && loc.label && loc.label !== loc.elementType
    ? [`role=${loc.elementType}[name=${JSON.stringify(loc.label)}i]`] : [];
  const all = [...(loc.fallbackSelectors ?? []).map(toSelector), ...guesses].filter((s): s is string => Boolean(s) && s !== selector);
  return [...new Set(all)].slice(0, 5);
}

function pageWords(route: string): string[] {
  const parts = route.replace(/[?].*$/, '').split(/[/#!]+/).filter((p) => p && !p.startsWith(':') && !/^\*+$/.test(p)).slice(-3);
  const words = wordsOf(parts.map((p) => p.replace(/\.(html?|php|aspx?|jsp)$/i, '')).join(' '), 4);
  if (!words.length || ['base', 'app'].includes(words.join(''))) return words.length ? [...words, 'home'] : ['home'];
  return words[words.length - 1] === 'page' && words.length > 1 ? words.slice(0, -1) : words;
}

function buildPages(project: QAProject): PageModel[] {
  // Locators of the team's own page objects are only written again when a test of ours needs one
  const used = new Set(project.suites.flatMap((s) => s.testCases.flatMap((tc) => (tc.syncMeta?.externalTitle ? [] : (tc.structuredSteps ?? []).map((x) => x.locatorId)))));
  const uniquePage = uniqueWords();
  return (project.appDiscovery?.pages ?? []).filter((p) => p.branchStatus !== 'Excluded' && p.branchStatus !== 'Skipped').flatMap((p) => {
    const uniqueField = uniqueWords();
    const fields = p.locators.flatMap((loc): Field[] => {
      const selector = loc.codeRef && !used.has(loc.id) ? null : toSelector(loc.selector);
      if (!selector) return [];
      const type = loc.elementType.toLowerCase();
      const suffix = SUFFIX[type] ?? 'element';
      let action = wordsOf(loc.label);
      if (action.length > 1 && action[action.length - 1] === suffix) action = action.slice(0, -1);
      if (!action.length) action = [suffix];
      action = uniqueField(action);
      return [{ action, words: [...action, suffix], label: loc.label || type, locatorId: loc.id, selector, fallbacks: fallbacksFor(loc, selector) }];
    });
    return fields.length ? [{ words: uniquePage(pageWords(p.routePattern)), route: p.routePattern, title: p.title, fields }] : [];
  });
}

/** Checks the AI Tester saved as TypeScript lines, read back so that every language can have them. */
function readSavedCheck(code: string): Call | { disabled: string } | null {
  if (/^await page\.goBack\(\);$/.test(code)) return { kind: 'back' };
  if (code.includes('The page must not scroll sideways')) return { kind: 'layout', phone: code.includes('width: 390') };
  const str = (re: RegExp) => { const m = re.exec(code); try { return m ? JSON.parse(m[1]) as string : null; } catch { return null; } };
  const site = str(/^\/\/ The page must load without errors on ("(?:[^"\\]|\\.)*")$/m);
  if (site !== null) return { kind: 'noErrors', site };
  const gone = str(/^await expect\(page\.getByText\(("(?:[^"\\]|\\.)*")\)\.filter\(\{ visible: true \}\)\)\.toHaveCount\(0\);$/);
  if (gone !== null) return { kind: 'noText', value: gone };
  const disabled = str(/^await expect\(page\.locator\(("(?:[^"\\]|\\.)*")\)\)\.toBeDisabled\(\);$/);
  return disabled === null ? null : { disabled };
}

type Found = { page: PageModel; field: Field };

function toCall(step: StructuredStep, byId: Map<string, Found>, bySelector: Map<string, Found>): Call | null {
  const value = step.value ?? '';
  const found = step.locatorId ? byId.get(step.locatorId) : undefined;
  const on = (action: FieldAction): Call | null => (found ? { kind: 'field', ...found, action, value } : null);
  switch (step.action) {
    case 'navigate': return { kind: 'open', path: value || '/' };
    case 'click': case 'fill': case 'select': case 'hover': return on(step.action);
    case 'check': return on(value === 'false' ? 'uncheck' : 'check');
    case 'press': return value ? { kind: 'press', key: value } : null;
    case 'assertVisible': return on('visible');
    case 'assertText': return value ? { kind: 'text', value } : null;
    case 'assertUrl': return value ? { kind: 'url', value } : null;
    case 'apiRequest': return step.apiSpec
      ? { kind: 'api', method: step.apiSpec.method, path: step.apiSpec.path, status: step.apiSpec.expectedStatus ?? 200, body: step.apiSpec.body, loggedIn: step.apiSpec.loggedOut === false }
      : null;
    case 'custom': {
      const read = readSavedCheck(step.customCodeByLang?.ts ?? '');
      if (!read || 'kind' in read) return read;
      const hit = found ?? bySelector.get(read.disabled);
      return hit ? { kind: 'field', ...hit, action: 'disabled', value: '' } : null;
    }
    default: return null;
  }
}

/** An API case written without a recording, when it says everything a request needs. */
function apiCall(tc: TestCase): Call | null {
  const api = tc.apiDetails;
  const status = Number(/\b[1-5]\d\d\b/.exec(api?.expectedStatus ?? '')?.[0]);
  const path = api?.endpoint?.trim().replace(/^(GET|POST|PUT|PATCH|DELETE)\s+/i, '') ?? '';
  if (!api || !status || !/^(\/|https?:\/\/)/.test(path) || /[{}]|\/:/.test(path) || !/^(GET|POST|PUT|PATCH|DELETE)$/i.test(api.method ?? '')) return null;
  let body: unknown;
  if (api.payload?.trim() && !/^(none|n\/a|-)$/i.test(api.payload.trim())) {
    try { body = JSON.parse(api.payload); } catch { return null; }
  }
  return { kind: 'api', method: api.method!.toUpperCase(), path, status, body, loggedIn: false };
}

export const CHECKS = new Set(['text', 'noText', 'url', 'layout', 'noErrors', 'api']);
export const isCheck = (c: Call) => CHECKS.has(c.kind) || (c.kind === 'field' && (c.action === 'visible' || c.action === 'disabled'));
const PLACEHOLDER = /\{\{\s*([A-Z0-9_]+)\s*\}\}/g;

/** Splits 'Hi {{USERNAME}}' into text and the names of .env settings. */
export function valueParts(value: string): Array<{ text: string } | { env: string }> {
  const parts: Array<{ text: string } | { env: string }> = [];
  let at = 0;
  for (const m of value.matchAll(PLACEHOLDER)) {
    if (m.index > at) parts.push({ text: value.slice(at, m.index) });
    parts.push({ env: `TEST_${m[1]}` });
    at = m.index + m[0].length;
  }
  if (at < value.length || !parts.length) parts.push({ text: value.slice(at) });
  return parts;
}

/** The address the tests use unless another environment is chosen. */
export function frameworkBaseUrl(project: QAProject): string {
  const ws = project.automationWorkspace;
  const urls = project.environmentUrls;
  // Every project also has a practice site among its environments, so the project's own addresses come first
  const own = urls?.qaUrl || urls?.devUrl || urls?.customEnvironments?.find((c) => c.url.trim())?.url || urls?.liveUrl;
  return own?.trim() || (ws?.environments.find((e) => e.id === ws.activeEnvironmentId) ?? ws?.environments[0])?.baseUrl || 'http://localhost:3000';
}

export const envNamesOf = (calls: Call[]): string[] =>
  [...new Set(calls.flatMap((c) => [...(c.kind === 'field' ? c.value : JSON.stringify(c)).matchAll(PLACEHOLDER)].map((m) => `TEST_${m[1]}`)))];

export function buildModel(project: QAProject): FrameworkModel {
  const baseUrl = frameworkBaseUrl(project);
  const pages = buildPages(project);
  const byId = new Map<string, Found>();
  const bySelector = new Map<string, Found>();
  for (const page of pages) for (const field of page.fields) {
    byId.set(field.locatorId, { page, field });
    if (!bySelector.has(field.selector)) bySelector.set(field.selector, { page, field });
  }

  const uniqueSuite = uniqueWords();
  const suites = project.suites.map((suite): SuiteModel => ({
    suiteId: suite.id,
    title: suite.suiteTitle,
    words: uniqueSuite(wordsOf(suite.suiteTitle.replace(/ · (AI Tester|Smart Browser|QA Chat)$/, ''), 6).length ? wordsOf(suite.suiteTitle.replace(/ · (AI Tester|Smart Browser|QA Chat)$/, ''), 6) : ['suite']),
    tests: suite.testCases.filter((tc) => resolveAutomationReadiness(tc) !== 'Manual Only' && !tc.syncMeta?.externalTitle).map((tc): TestModel => {
      const steps = tc.structuredSteps ?? [];
      const calls = steps.length ? steps.map((s) => toCall(s, byId, bySelector)) : [apiCall(tc)];
      const missing = calls.findIndex((c) => !c);
      const todo = missing < 0 ? '' : steps.length ? `Step ${missing + 1} has no saved locator: ${steps[missing].intent}` : 'Not recorded yet';
      const testType = resolveTestType(tc);
      const tags = [...new Set([...resolveSuiteTags(tc), testType, tc.priority.toLowerCase()])].map((t) => wordsOf(t).join('_'));
      return { suiteId: suite.id, tc, tags, todo, calls: todo ? [] : (calls as Call[]) };
    }),
  })).filter((s) => s.tests.length);

  const envNames = new Set(suites.flatMap((s) => s.tests.flatMap((t) => envNamesOf(t.calls))));
  return { key: project.key, name: project.name, baseUrl: baseUrl.replace(/\/$/, ''), pages, suites, envNames: [...envNames].sort() };
}

/** Methods a page object needs: one per thing the tests do with a control. */
export function usedActions(model: FrameworkModel, page: PageModel): Array<{ field: Field; action: FieldAction }> {
  const seen = new Map<string, { field: Field; action: FieldAction }>();
  for (const s of model.suites) for (const t of s.tests) for (const c of t.calls) {
    if (c.kind === 'field' && c.page === page) seen.set(`${c.action}|${c.field.locatorId}`, { field: c.field, action: c.action });
  }
  return page.fields.flatMap((f) => [...seen.values()].filter((x) => x.field === f));
}

export function methodWords(field: Field, action: FieldAction): string[] {
  if (action === 'visible' || action === 'disabled') return ['expect', ...field.words, action];
  return [action, ...field.action];
}

export const readme = (m: FrameworkModel, o: { language: string; install: string; run: string; more: string; tree: string }) => `# ${m.name} automated tests

${o.language} tests with the Page Object Model, generated by TestWeave AI from the saved test cases and locators.

## Run

\`\`\`bash
${o.install}
${o.run}
\`\`\`

${o.more}

${m.envNames.length ? `Copy \`.env.example\` to \`.env\` and fill in ${m.envNames.join(', ')}. \`.env\` is not committed.\n\n` : ''}Set \`BASE_URL\` to test another environment. The default is ${m.baseUrl}.

## Structure

\`\`\`
${o.tree}
\`\`\`

## Self-healing

When a saved locator no longer finds a control, the test tries the control's other known locators and uses one only if it
matches exactly one visible element. The test is then reported as healed, so the change can be reviewed. Checks never heal:
if something that should be visible is missing, the test fails. Set \`SELF_HEAL=off\` to turn it off.

## Changing files

TestWeave updates a file only while it is unchanged since TestWeave wrote it. Files you edit are yours and are kept.
Add your own tests as new files.
`;

export const envExample = (m: FrameworkModel) => `# Copy this file to .env. Never commit .env.\n# BASE_URL=${m.baseUrl}\n${m.envNames.map((n) => `${n}=\n`).join('')}`;

export function workflow(m: FrameworkModel, steps: string): string {
  const secrets = m.envNames.map((n) => `          ${n}: \${{ secrets.${n} }}\n`).join('');
  return `name: Automated tests

on:
  push:
    branches: [main, master]
  pull_request:
  workflow_dispatch:
    inputs:
      base_url:
        description: Address to test (empty = default)
        required: false

jobs:
  test:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@v4
${steps}
        env:
          BASE_URL: \${{ inputs.base_url || vars.BASE_URL || '${m.baseUrl.replace(/'/g, "''")}' }}
${secrets}      - uses: actions/upload-artifact@v4
        if: \${{ !cancelled() }}
        with:
          name: test-report
          path: reports/
          retention-days: 14
`;
}

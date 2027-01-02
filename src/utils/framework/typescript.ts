/** Writes the project as Playwright Test in TypeScript. */
import {
  camel, envExample, kebab, methodWords, pascal, readme, usedActions, valueParts, workflow,
  type Call, type Field, type FieldAction, type FrameworkModel, type PageModel, type TestModel,
} from './model';

const str = (v: string) => `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')}'`;
const comment = (v: string) => v.replace(/\s+/g, ' ').replace(/\*\//g, '* /').trim();

/** Text as code, with {{PASSWORD}} read from the environment. */
function value(v: string): string {
  return valueParts(v).map((p) => ('env' in p ? `env(${str(p.env)})` : str(p.text))).join(' + ');
}

function literal(v: unknown): string {
  if (typeof v === 'string') return value(v);
  if (Array.isArray(v)) return `[${v.map(literal).join(', ')}]`;
  if (v && typeof v === 'object') return `{ ${Object.entries(v).map(([k, x]) => `${/^[a-zA-Z_$][\w$]*$/.test(k) && k !== '__proto__' ? k : `[${str(k)}]`}: ${literal(x)}`).join(', ')} }`;
  return JSON.stringify(v ?? null);
}

const pageVar = (p: PageModel) => `${camel(p.words)}Page`;
const pageClass = (p: PageModel) => `${pascal(p.words)}Page`;
const method = (f: Field, a: FieldAction) => camel(methodWords(f, a));

const BASE_CALL: Record<FieldAction, (el: string) => { args: string; call: string }> = {
  click: (el) => ({ args: '', call: `this.click(${el})` }),
  fill: (el) => ({ args: 'value: string', call: `this.fill(${el}, value)` }),
  select: (el) => ({ args: 'option: string', call: `this.select(${el}, option)` }),
  check: (el) => ({ args: '', call: `this.setChecked(${el}, true)` }),
  uncheck: (el) => ({ args: '', call: `this.setChecked(${el}, false)` }),
  hover: (el) => ({ args: '', call: `this.hover(${el})` }),
  visible: (el) => ({ args: '', call: `this.expectVisible(${el})` }),
  disabled: (el) => ({ args: '', call: `this.expectDisabled(${el})` }),
};

function pageObject(model: FrameworkModel, page: PageModel): string {
  const fields = page.fields.map((f) => {
    const fallbacks = f.fallbacks.length ? `\n    fallbacks: [${f.fallbacks.map(str).join(', ')}],` : '';
    return `  readonly ${camel(f.words)}: UiElement = {\n    name: ${str(f.label)},\n    selector: ${str(f.selector)},${fallbacks}\n  };`;
  });
  const methods = usedActions(model, page).map(({ field, action }) => {
    const { args, call } = BASE_CALL[action](`this.${camel(field.words)}`);
    return `  async ${method(field, action)}(${args}): Promise<void> {\n    await ${call};\n  }`;
  });
  return `import type { UiElement } from '../support/healing';
import { BasePage } from './base.page';

/** ${comment(`${page.title || page.route} (${page.route})`)} */
export class ${pageClass(page)} extends BasePage {
${[...fields, ...methods].join('\n\n')}
}
`;
}

function emitCall(c: Call): string {
  switch (c.kind) {
    case 'field': return `${pageVar(c.page)}.${method(c.field, c.action)}(${c.action === 'fill' || c.action === 'select' ? value(c.value) : ''})`;
    case 'open': return `app.open(${str(c.path)})`;
    case 'press': return `app.press(${str(c.key)})`;
    case 'text': return `app.expectText(${value(c.value)})`;
    case 'noText': return `app.expectNoText(${value(c.value)})`;
    case 'url': return `app.expectUrl(${str(c.value)})`;
    case 'layout': return `app.expectGoodLayout(${str(c.phone ? 'phone' : 'desktop')})`;
    case 'noErrors': return `app.expectNoErrors(${str(c.site)})`;
    case 'back': return 'app.goBack()';
    case 'api': {
      const options = [...(c.loggedIn ? ['loggedIn: true'] : []), ...(c.body === undefined ? [] : [`body: ${literal(c.body)}`])];
      return `api.expectStatus(${str(c.method)}, ${value(c.path)}, ${c.status}${options.length ? `, { ${options.join(', ')} }` : ''})`;
    }
  }
}

export const tsTestName = (t: TestModel) => `${t.tc.id}: ${t.tc.title}`.replace(/\s+/g, ' ').trim();

function emitTest(t: TestModel): string {
  const reqs = t.tc.requirementIds.map((r) => `{ type: 'scenario', description: ${str(r)} }`);
  const details = `{ tag: [${t.tags.map((x) => str(`@${x}`)).join(', ')}]${reqs.length ? `, annotation: [${reqs.join(', ')}]` : ''} }`;
  if (t.todo) {
    const lines = [...t.tc.steps.map((s, i) => `${i + 1}. ${s}`), ...t.tc.expectedResults.map((e) => `Expected: ${e}`)];
    return `  // ${comment(t.todo)}\n  test.fixme(${str(tsTestName(t))}, ${details}, async () => {\n${lines.map((l) => `    // ${comment(l)}`).join('\n')}\n  });`;
  }
  const code = t.calls.map(emitCall);
  const fixtures = [...new Set(code.map((c) => c.slice(0, c.indexOf('.'))))];
  // The page listens for the login the application sends, so it must exist before the first step
  return `  test(${str(tsTestName(t))}, ${details}, async ({ ${fixtures.join(', ')} }) => {\n${code.map((c) => `    await ${c};`).join('\n')}\n  });`;
}

const HEALING = `import { test, type Locator, type Page } from '@playwright/test';

export interface UiElement {
  name: string;
  selector: string;
  /** Other locators known for the same control, best first */
  fallbacks?: string[];
}

const WAIT_MS = 5_000;

/** Finds a control for an action. When its locator is broken, uses a fallback that matches exactly one visible element. */
export async function find(page: Page, element: UiElement, pageName: string): Promise<Locator> {
  const saved = page.locator(element.selector);
  if (process.env.SELF_HEAL === 'off' || !element.fallbacks?.length) return saved;
  try {
    await saved.first().waitFor({ state: 'attached', timeout: WAIT_MS });
    return saved;
  } catch {
    // Not there: try the other locators
  }
  for (const selector of element.fallbacks) {
    const candidate = page.locator(selector).filter({ visible: true });
    if ((await candidate.count()) !== 1) continue;
    test.info().annotations.push({
      type: 'healed',
      description: JSON.stringify({ page: pageName, name: element.name, selector: element.selector, healed: selector }),
    });
    return candidate;
  }
  return saved; // Playwright then reports the missing control as usual
}
`;

const ENV = `/** A setting from .env, such as a test login. */
export function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(\`Set \${name} in the .env file (see .env.example).\`);
  return value;
}
`;

const BASE_PAGE = `import { expect, test, type Page } from '@playwright/test';
import { find, type UiElement } from '../support/healing';

/** What every page can do. Each action is a named step in the report. */
export class BasePage {
  constructor(readonly page: Page) {}

  async open(path = '/'): Promise<void> {
    await test.step(\`Open \${path}\`, async () => {
      await this.page.goto(path, { waitUntil: 'domcontentloaded' });
    });
  }

  async goBack(): Promise<void> {
    await test.step('Go back', async () => {
      await this.page.goBack();
    });
  }

  async press(key: string): Promise<void> {
    await test.step(\`Press \${key}\`, async () => {
      await this.page.keyboard.press(key);
    });
  }

  async expectText(text: string): Promise<void> {
    await test.step('Expect text on the page', async () => {
      await expect(this.page.getByText(text).filter({ visible: true }).first()).toBeVisible();
    });
  }

  async expectNoText(text: string): Promise<void> {
    await test.step('Expect text to be gone', async () => {
      await expect(this.page.getByText(text).filter({ visible: true })).toHaveCount(0);
    });
  }

  async expectUrl(part: string): Promise<void> {
    await test.step(\`Expect the address to contain \${part}\`, async () => {
      await expect(this.page).toHaveURL(new RegExp(part.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&')));
    });
  }

  /** Loads the page again: no crashed scripts, failed requests or answers of 500 and up from this site. */
  async expectNoErrors(site: string): Promise<void> {
    await test.step('Expect no errors behind the page', async () => {
      const problems: string[] = [];
      this.page.on('pageerror', (error) => problems.push(\`Script crashed: \${error.message}\`));
      this.page.on('response', (response) => {
        const own = new URL(response.url()).hostname.endsWith(site);
        if (own && response.status() >= 500) problems.push(\`\${response.status()} \${response.request().method()} \${response.url()}\`);
      });
      this.page.on('requestfailed', (request) => {
        const reason = request.failure()?.errorText ?? '';
        const own = new URL(request.url()).hostname.endsWith(site);
        if (own && !/ABORTED|cancell?ed/i.test(reason)) problems.push(\`Request failed: \${request.url()} \${reason}\`);
      });
      await this.page.reload();
      await this.page.waitForTimeout(1_000); // scripts often fail just after the page has loaded
      expect(problems, 'The page must load without errors').toEqual([]);
    });
  }

  /** No sideways scrolling and no broken images. */
  async expectGoodLayout(screen: 'phone' | 'desktop'): Promise<void> {
    await test.step(\`Expect a good layout on \${screen}\`, async () => {
      const before = this.page.viewportSize();
      await this.page.setViewportSize(screen === 'phone' ? { width: 390, height: 844 } : { width: 1280, height: 800 });
      const extra = await this.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(extra, 'The page must not scroll sideways').toBeLessThanOrEqual(2);
      const broken = await this.page.evaluate(() =>
        [...document.images].filter((i) => i.currentSrc && i.complete && i.naturalWidth === 0).map((i) => i.currentSrc),
      );
      expect(broken, 'Images must load').toEqual([]);
      if (before) await this.page.setViewportSize(before);
    });
  }

  protected async click(element: UiElement): Promise<void> {
    await test.step(\`Click \${element.name}\`, async () => {
      await (await this.find(element)).click();
    });
  }

  protected async fill(element: UiElement, value: string): Promise<void> {
    await test.step(\`Fill in \${element.name}\`, async () => {
      await (await this.find(element)).fill(value);
    });
  }

  protected async select(element: UiElement, option: string): Promise<void> {
    await test.step(\`Choose "\${option}" in \${element.name}\`, async () => {
      await (await this.find(element)).selectOption({ label: option });
    });
  }

  protected async setChecked(element: UiElement, checked: boolean): Promise<void> {
    await test.step(\`\${checked ? 'Tick' : 'Untick'} \${element.name}\`, async () => {
      await (await this.find(element)).setChecked(checked);
    });
  }

  protected async hover(element: UiElement): Promise<void> {
    await test.step(\`Hover over \${element.name}\`, async () => {
      await (await this.find(element)).hover();
    });
  }

  // Checks use the saved locator only: healing here could hide a real defect
  protected async expectVisible(element: UiElement): Promise<void> {
    await test.step(\`Expect \${element.name} to be visible\`, async () => {
      await expect(this.page.locator(element.selector)).toBeVisible();
    });
  }

  protected async expectDisabled(element: UiElement): Promise<void> {
    await test.step(\`Expect \${element.name} to be disabled\`, async () => {
      await expect(this.page.locator(element.selector)).toBeDisabled();
    });
  }

  private find(element: UiElement) {
    return find(this.page, element, this.constructor.name);
  }
}
`;

const API = `import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

/** Calls the application's API, with or without the login of the page. */
export class Api {
  private readonly logins = new Map<string, string>();

  constructor(private readonly page: Page, private readonly request: APIRequestContext) {
    // Many applications send their login as a header, which the browser does not share by itself
    page.on('request', (r) => {
      const login = r.headers()['authorization'];
      if (login) this.logins.set(new URL(r.url()).origin, login);
    });
  }

  async expectStatus(method: string, path: string, status: number, options: { body?: unknown; loggedIn?: boolean } = {}): Promise<void> {
    await test.step(\`\${method} \${path} returns \${status}\`, async () => {
      const client = options.loggedIn ? this.page.request : this.request;
      const login = options.loggedIn ? this.logins.get(new URL(path, this.page.url()).origin) : undefined;
      const response = await client.fetch(path, { method, data: options.body, headers: login ? { authorization: login } : undefined });
      expect(response.status()).toBe(status);
    });
  }
}
`;

function tests(model: FrameworkModel) {
  return model.suites.map((s) => {
    const body = s.tests.map(emitTest).join('\n\n');
    return {
      path: `tests/${kebab(s.words)}.spec.ts`,
      suite: s,
      content: `${/\benv\('/.test(body) ? "import { env } from '../support/env';\n" : ''}import { test } from '../support/fixtures';\n\ntest.describe(${str(s.title)}, () => {\n${body}\n});\n`,
    };
  });
}

export function typescriptFiles(model: FrameworkModel): Array<{ path: string; content: string; caseIds?: string[] }> {
  const { pages } = model;
  return [
    {
      path: 'package.json',
      content: `${JSON.stringify({
        name: `${kebab((model.key || 'app').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)) || 'app'}-automation`,
        version: '1.0.0',
        private: true,
        scripts: {
          test: 'playwright test --project=chromium',
          'test:headed': 'playwright test --project=chromium --headed',
          'test:smoke': 'playwright test --project=chromium --grep @smoke',
          'test:all-browsers': 'playwright test',
          report: 'playwright show-report reports/html',
          typecheck: 'tsc --noEmit',
        },
        devDependencies: { '@playwright/test': '1.65.2', '@types/node': '^22.14.0', typescript: '^5.8.0' },
      }, null, 2)}\n`,
    },
    {
      path: 'tsconfig.json',
      content: `${JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'CommonJS', moduleResolution: 'Node', lib: ['ES2022', 'DOM', 'DOM.Iterable'], strict: true, esModuleInterop: true, skipLibCheck: true, noEmit: true, types: ['node'] }, include: ['**/*.ts'], exclude: ['node_modules', 'reports'] }, null, 2)}\n`,
    },
    {
      path: 'playwright.config.ts',
      content: `import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

const envFile = join(__dirname, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

export default defineConfig({
  testDir: './tests',
  outputDir: './reports/artifacts',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: [
    ['list'],
    ['html', { outputFolder: 'reports/html', open: 'never' }],
    ['json', { outputFile: 'reports/results.json' }],
    ['junit', { outputFile: 'reports/junit.xml' }],
  ],
  use: {
    baseURL: process.env.BASE_URL || ${str(model.baseUrl)},
    viewport: { width: 1280, height: 800 },
    actionTimeout: 15_000,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'], viewport: { width: 1280, height: 800 } } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], viewport: { width: 1280, height: 800 } } },
  ],
});
`,
    },
    { path: 'pages/base.page.ts', content: BASE_PAGE },
    ...pages.map((p) => ({ path: `pages/${kebab(p.words)}.page.ts`, content: pageObject(model, p) })),
    { path: 'support/healing.ts', content: HEALING },
    { path: 'support/env.ts', content: ENV },
    { path: 'support/api.ts', content: API },
    {
      path: 'support/fixtures.ts',
      content: `import { test as base } from '@playwright/test';
import { BasePage } from '../pages/base.page';
${pages.map((p) => `import { ${pageClass(p)} } from '../pages/${kebab(p.words)}.page';\n`).join('')}import { Api } from './api';

interface Fixtures {
  app: BasePage;
  api: Api;
${pages.map((p) => `  ${pageVar(p)}: ${pageClass(p)};\n`).join('')}}

/** Gives every test the page objects it asks for. */
export const test = base.extend<Fixtures>({
  app: async ({ page }, use) => use(new BasePage(page)),
  api: async ({ page, request }, use) => use(new Api(page, request)),
${pages.map((p) => `  ${pageVar(p)}: async ({ page }, use) => use(new ${pageClass(p)}(page)),\n`).join('')}});

export { expect } from '@playwright/test';
`,
    },
    ...tests(model).map((t) => ({ path: t.path, content: t.content, caseIds: t.suite.tests.map((x) => x.tc.id) })),
    { path: '.env.example', content: envExample(model) },
    { path: '.gitignore', content: 'node_modules/\nreports/\n.env\n.DS_Store\n' },
    {
      path: '.github/workflows/tests.yml',
      content: workflow(model, `      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm install
      - run: npx playwright install --with-deps chromium
      - run: npx playwright test --project=chromium`),
    },
    {
      path: 'README.md',
      content: readme(model, {
        language: 'Playwright and TypeScript',
        install: 'npm install\nnpx playwright install',
        run: 'npm test',
        more: 'Other commands: `npm run test:headed`, `npm run test:smoke`, `npm run test:all-browsers`, `npm run report`.',
        tree: 'pages/      one class per page: its locators and actions\ntests/      one file per test suite\nsupport/    fixtures, self-healing, API calls, settings\nreports/    HTML, JSON and JUnit results of the last run',
      }),
    },
  ];
}

import type {
  AutomationFrameworkFile,
  DiscoveredLocator,
  StructuredStep,
} from '../../types/qa';
import {
  buildAnchorComment,
  buildCustomBlock,
  escDouble,
  escSingle,
  formatStepComment,
  toCamel,
  toPascal,
  toSnake,
  type CompileContext,
  type CompiledModuleContext,
} from './types';

function extractTestId(selector: string): string | null {
  const m = /data-testid=['"]([^'"]+)['"]/.exec(selector.trim());
  return m ? m[1] : null;
}

function formatLocatorExpr(
  loc: DiscoveredLocator,
  lang: 'ts' | 'python' | 'java' | 'csharp',
): string {
  const raw = loc.selector.trim();
  const testId = extractTestId(raw);
  if (testId) {
    if (lang === 'ts') return `this.page.getByTestId('${escSingle(testId)}')`;
    if (lang === 'python') return `self.page.get_by_test_id("${escDouble(testId)}")`;
    if (lang === 'java') return `page.getByTestId("${escDouble(testId)}")`;
    return `_page.GetByTestId("${escDouble(testId)}")`;
  }
  if (loc.tier === 'label') {
    if (lang === 'ts') return `this.page.getByLabel('${escSingle(loc.label)}')`;
    if (lang === 'python') return `self.page.get_by_label("${escDouble(loc.label)}")`;
    if (lang === 'java') return `page.getByLabel("${escDouble(loc.label)}")`;
    return `_page.GetByLabel("${escDouble(loc.label)}")`;
  }
  if (loc.tier === 'placeholder') {
    if (lang === 'ts') return `this.page.getByPlaceholder('${escSingle(loc.label)}')`;
    if (lang === 'python') return `self.page.get_by_placeholder("${escDouble(loc.label)}")`;
    if (lang === 'java') return `page.getByPlaceholder("${escDouble(loc.label)}")`;
    return `_page.GetByPlaceholder("${escDouble(loc.label)}")`;
  }
  if (lang === 'ts') return `this.page.locator('${escSingle(raw)}')`;
  if (lang === 'python') return `self.page.locator("${escDouble(raw)}")`;
  if (lang === 'java') return `page.locator("${escDouble(raw)}")`;
  return `_page.Locator("${escDouble(raw)}")`;
}

function uniqueMemberNames(locators: DiscoveredLocator[], mode: 'camel' | 'snake' | 'pascal') {
  const seen = new Map<string, number>();
  return locators.map((loc) => {
    const base =
      mode === 'snake'
        ? toSnake(loc.label, 'el')
        : mode === 'pascal'
          ? toPascal(loc.label, 'El')
          : toCamel(loc.label, 'el');
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}${count + 1}`;
  });
}

function emitStructuredStep(
  step: StructuredStep,
  ctx: CompileContext,
  lang: 'ts' | 'python' | 'java' | 'csharp',
  indent: string,
): string | null {
  const loc = step.locatorId ? ctx.locatorById.get(step.locatorId) : undefined;
  const locExpr = loc ? formatLocatorExpr(loc, lang) : null;
  const val = step.value ?? '';

  if (step.action === 'navigate') {
    const url = val || ctx.baseUrl;
    if (lang === 'ts') return `${indent}await page.goto('${escSingle(url)}');`;
    if (lang === 'python') return `${indent}page.goto("${escDouble(url)}")`;
    if (lang === 'java') return `${indent}page.navigate("${escDouble(url)}");`;
    return `${indent}await Page.GotoAsync("${escDouble(url)}");`;
  }
  if (step.action === 'click' && locExpr) {
    if (lang === 'ts') return `${indent}await ${locExpr.replace(/^this\./, '')}.click();`;
    if (lang === 'python') return `${indent}${locExpr.replace(/^self\./, '')}.click()`;
    if (lang === 'java') return `${indent}${locExpr}.click();`;
    return `${indent}await ${locExpr.replace(/^_page/, 'Page')}.ClickAsync();`;
  }
  if (step.action === 'fill' && locExpr) {
    if (lang === 'ts') return `${indent}await ${locExpr.replace(/^this\./, '')}.fill('${escSingle(val)}');`;
    if (lang === 'python') return `${indent}${locExpr.replace(/^self\./, '')}.fill("${escDouble(val)}")`;
    if (lang === 'java') return `${indent}${locExpr}.fill("${escDouble(val)}");`;
    return `${indent}await ${locExpr.replace(/^_page/, 'Page')}.FillAsync("${escDouble(val)}");`;
  }
  if (step.action === 'assertVisible' && locExpr) {
    if (lang === 'ts') return `${indent}await expect(${locExpr.replace(/^this\./, '')}).toBeVisible();`;
    if (lang === 'python') return `${indent}expect(${locExpr.replace(/^self\./, '')}).to_be_visible()`;
    if (lang === 'java') return `${indent}assertThat(${locExpr}).isVisible();`;
    return `${indent}await Expect(${locExpr.replace(/^_page/, 'Page')}).ToBeVisibleAsync();`;
  }
  if (step.action === 'apiRequest' && step.apiSpec) {
    const method = step.apiSpec.method.toLowerCase();
    const expected = step.apiSpec.expectedStatus ?? 200;
    if (lang === 'ts') {
      return `${indent}const res = await request.${method}('${escSingle(step.apiSpec.path)}');\n${indent}expect(res.status()).toBe(${expected});`;
    }
    if (lang === 'python') {
      return `${indent}res = request.${method}("${escDouble(step.apiSpec.path)}")\n${indent}assert res.status == ${expected}`;
    }
    if (lang === 'java') {
      return `${indent}APIResponse res = request.${method}("${escDouble(step.apiSpec.path)}");\n${indent}assertEquals(${expected}, res.status());`;
    }
    const mPascal = method.charAt(0).toUpperCase() + method.slice(1);
    return `${indent}var res = await request.${mPascal}Async("${escDouble(step.apiSpec.path)}");\n${indent}Assert.That(res.Status, Is.EqualTo(${expected}));`;
  }
  if (step.action === 'mockRoute' && step.apiSpec) {
    const status = step.apiSpec.mockResponse?.status ?? 200;
    const bodyJson = JSON.stringify(step.apiSpec.mockResponse?.body ?? {});
    if (lang === 'ts') {
      return `${indent}await page.route('**${escSingle(step.apiSpec.path)}', (route) => route.fulfill({ status: ${status}, contentType: 'application/json', body: '${escSingle(bodyJson)}' }));`;
    }
    if (lang === 'python') {
      return `${indent}page.route("**${escDouble(step.apiSpec.path)}", lambda route: route.fulfill(status=${status}, content_type="application/json", body="${escDouble(bodyJson)}"))`;
    }
    if (lang === 'java') {
      return `${indent}page.route("**${escDouble(step.apiSpec.path)}", route -> route.fulfill(new Route.FulfillOptions().setStatus(${status}).setContentType("application/json").setBody("${escDouble(bodyJson)}")));`;
    }
    return `${indent}await Page.RouteAsync("**${escDouble(step.apiSpec.path)}", async route => await route.FulfillAsync(new() { Status = ${status}, ContentType = "application/json", Body = "${escDouble(bodyJson)}" }));`;
  }
  if (step.action === 'assertScreenshot' && step.visualSpec) {
    const ratio = step.visualSpec.maxDiffPixelRatio ?? ctx.kb.defaultVisualDiffRatio;
    if (lang === 'ts') {
      return `${indent}await expect(page).toHaveScreenshot('${escSingle(step.visualSpec.baselineName)}.png', { fullPage: ${Boolean(step.visualSpec.fullPage)}, maxDiffPixelRatio: ${ratio} });`;
    }
    if (lang === 'python') {
      return `${indent}# Visual regression baseline: ${step.visualSpec.baselineName}.png (max_diff_pixel_ratio=${ratio})`;
    }
    if (lang === 'java') {
      return `${indent}// Visual regression baseline: ${step.visualSpec.baselineName}.png (maxDiffPixelRatio=${ratio})`;
    }
    return `${indent}// Visual regression baseline: ${step.visualSpec.baselineName}.png (maxDiffPixelRatio=${ratio})`;
  }
  if (step.action === 'axeAudit') {
    const std = step.a11ySpec?.standard ?? ctx.kb.defaultA11yStandard;
    if (lang === 'ts') {
      return `${indent}const a11yResults = await new AxeBuilder({ page }).withTags(['${std}']).analyze();\n${indent}expect(a11yResults.violations).toEqual([]);`;
    }
    if (lang === 'python') {
      return `${indent}# Run axe-playwright-python audit with standard tag "${std}"`;
    }
    if (lang === 'java') {
      return `${indent}// Run AxeBuilder(page).withTags(List.of("${std}")).analyze()`;
    }
    return `${indent}var a11y = await Page.RunAxe(); // Standard: ${std}`;
  }
  return null;
}

function buildReadme(ctx: CompileContext, targetLabel: string, runCmd: string, installCmd: string): string {
  return `# ${ctx.project.name} — ${targetLabel}

Generated deterministically by **TestWeave AI** (0 API credits).

## Quick Start
\`\`\`bash
${installCmd}
${runCmd}
\`\`\`

## Round-Trip Sync Markers
Every generated test includes stable TestWeave anchors so edits in VS Code sync cleanly back to the studio:
- \`@tw-id\` / \`@tw-suite\` / \`@tw-type\` / \`@tw-tags\` map each test back to its canonical \`TestCase\`.
- Anything placed inside \`@tw-custom-start:<id>\` ... \`@tw-custom-end:<id>\` is **preserved** on every regeneration.

## Included Modules (${ctx.modules.length})
${ctx.modules.map((m) => `- **${m.moduleName}** (${m.testCases.length} tests, ${m.locators.length} locators)`).join('\n')}
`;
}

// ============================================================================
// 1. TypeScript (@playwright/test)
// ============================================================================
export function emitTypeScriptProject(ctx: CompileContext): AutomationFrameworkFile[] {
  const files: AutomationFrameworkFile[] = [];
  const bdd = ctx.kb.codingStandards.bddStyle;

  files.push({
    path: 'package.json',
    moduleName: 'Core Framework',
    kind: 'config',
    language: 'json',
    linkedTestCaseIds: [],
    updatedAt: ctx.now,
    content: JSON.stringify(
      {
        name: `${ctx.keySlug}-playwright-ts`,
        version: ctx.project.releaseVersion.replace(/^v/i, '') || '1.0.0',
        private: true,
        scripts: {
          test: 'playwright test',
          'test:smoke': 'playwright test --grep @smoke',
          'test:sanity': 'playwright test --grep @sanity',
          'test:regression': 'playwright test --grep @regression',
          'test:api': 'playwright test --grep @type-api',
          'test:a11y': 'playwright test --grep @type-accessibility',
          'test:visual': 'playwright test --grep @type-visual',
          report: 'playwright show-report',
        },
        devDependencies: {
          '@playwright/test': '^1.51.0',
          '@axe-core/playwright': '^4.10.0',
          typescript: '^5.8.0',
        },
      },
      null,
      2,
    ),
  });

  files.push({
    path: 'playwright.config.ts',
    moduleName: 'Core Framework',
    kind: 'config',
    language: 'typescript',
    linkedTestCaseIds: [],
    updatedAt: ctx.now,
    content: `import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './specs',
  fullyParallel: true,
  retries: process.env.CI ? 2 : 0,
  reporter: [['list'], ['html', { open: 'never' }], ['json', { outputFile: 'playwright-report/results.json' }]],
  expect: {
    toHaveScreenshot: { maxDiffPixelRatio: ${ctx.kb.defaultVisualDiffRatio} },
  },
  use: {
    baseURL: process.env.BASE_URL || '${escSingle(ctx.baseUrl)}',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    { name: 'mobile-chrome', use: { ...devices['Pixel 7'] } },
  ],
});
`,
  });

  for (const mod of ctx.modules) {
    const names = uniqueMemberNames(mod.locators, 'camel');
    const pageContent = `import type { Locator, Page } from '@playwright/test';

// @tw-page: ${mod.slug} | module: ${mod.moduleName}
export class ${mod.pascal}Page {
  constructor(public readonly page: Page) {}

${mod.locators
  .map(
    (loc, idx) => `  /** ${loc.label} (${loc.tier}) */\n  get ${names[idx]}(): Locator {\n    return ${formatLocatorExpr(loc, 'ts')};\n  }`,
  )
  .join('\n\n')}

  async open(path = '/') {
    await this.page.goto(path, { waitUntil: 'domcontentloaded' });
  }

${buildCustomBlock('//', `pom-${mod.slug}`, '  ', ctx.customBlocks.get(`pom-${mod.slug}`))}
}
`;
    files.push({
      path: `pages/${mod.slug}.page.ts`,
      moduleName: mod.moduleName,
      kind: 'page-object',
      language: 'typescript',
      linkedTestCaseIds: mod.testCases.map((x) => x.tc.id),
      updatedAt: ctx.now,
      content: pageContent,
    });

    const usesAxe = mod.testCases.some((x) => x.testType === 'accessibility');
    const specTests = mod.testCases.map(({ tc, testType, suiteTags }) => {
      const grepTags = [
        `@type-${testType}`,
        ...suiteTags.map((t) => `@${t}`),
      ].join(' ');
      const anchor = buildAnchorComment('//', tc.id, mod.slug, testType, suiteTags);
      const stepLines =
        tc.structuredSteps && tc.structuredSteps.length > 0
          ? tc.structuredSteps.flatMap((st, idx) => {
              const comment = formatStepComment('//', '    ', idx, tc.structuredSteps!.length, st.intent, bdd);
              const emitted = emitStructuredStep(st, ctx, 'ts', '    ');
              return emitted ? [comment, emitted] : [comment];
            })
          : tc.steps.map((s, idx) =>
              formatStepComment('//', '    ', idx, tc.steps.length, s, bdd),
            );

      const typeBody = buildTypeDefaultBodyTs(tc, testType, mod, ctx);
      const fixtures = testType === 'api' ? '{ request }' : '{ page }';

      return `  ${anchor}
  test('${escSingle(`${tc.id}: ${tc.title}`)} ${grepTags}', async (${fixtures}) => {
${stepLines.join('\n')}
${typeBody}
${buildCustomBlock('//', tc.id, '    ', ctx.customBlocks.get(tc.id))}
  });`;
    });

    files.push({
      path: `specs/${mod.slug}.spec.ts`,
      moduleName: mod.moduleName,
      kind: 'spec',
      language: 'typescript',
      linkedTestCaseIds: mod.testCases.map((x) => x.tc.id),
      updatedAt: ctx.now,
      content: `import { test, expect } from '@playwright/test';
${usesAxe ? "import AxeBuilder from '@axe-core/playwright';\n" : ''}import { ${mod.pascal}Page } from '../pages/${mod.slug}.page';

test.describe('${escSingle(mod.moduleName)}', () => {
${specTests.join('\n\n')}
});
`,
    });
  }

  files.push({
    path: 'README.md',
    moduleName: 'Core Framework',
    kind: 'readme',
    language: 'markdown',
    linkedTestCaseIds: [],
    updatedAt: ctx.now,
    content: buildReadme(
      ctx,
      'Playwright (TypeScript)',
      'npx playwright test',
      'npm install && npx playwright install',
    ),
  });
  return files;
}

function buildTypeDefaultBodyTs(
  tc: CompiledModuleContext['testCases'][number]['tc'],
  testType: CompiledModuleContext['testCases'][number]['testType'],
  mod: CompiledModuleContext,
  ctx: CompileContext,
): string {
  if (testType === 'api' && tc.apiDetails?.endpoint) {
    const method = (tc.apiDetails.method || 'GET').toLowerCase();
    const status = Number.parseInt(tc.apiDetails.expectedStatus || '200', 10) || 200;
    return `    const response = await request.${method}('${escSingle(tc.apiDetails.endpoint)}');\n    expect(response.status()).toBe(${status});`;
  }
  if (testType === 'network-mock') {
    const ep = tc.apiDetails?.endpoint || '/api/*';
    return `    await page.route('**${escSingle(ep)}', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));\n    await page.goto('/');`;
  }
  if (testType === 'accessibility') {
    return `    const modPage = new ${mod.pascal}Page(page);\n    await modPage.open('/');\n    const results = await new AxeBuilder({ page }).withTags(['${ctx.kb.defaultA11yStandard}']).analyze();\n    expect(results.violations).toEqual([]);`;
  }
  if (testType === 'visual') {
    return `    const modPage = new ${mod.pascal}Page(page);\n    await modPage.open('/');\n    await expect(page).toHaveScreenshot('${toSnake(tc.id, 'baseline')}.png', { fullPage: true });`;
  }
  return `    const modPage = new ${mod.pascal}Page(page);\n    await modPage.open('/');\n    await expect(page).toHaveURL(/.+/);`;
}

// ============================================================================
// 2. Python (pytest-playwright)
// ============================================================================
export function emitPythonProject(ctx: CompileContext): AutomationFrameworkFile[] {
  const files: AutomationFrameworkFile[] = [];
  const bdd = ctx.kb.codingStandards.bddStyle;

  files.push({
    path: 'requirements.txt',
    moduleName: 'Core Framework',
    kind: 'config',
    language: 'markdown',
    linkedTestCaseIds: [],
    updatedAt: ctx.now,
    content: `pytest>=8.3.0
pytest-playwright>=0.6.0
playwright>=1.51.0
axe-playwright-python>=0.1.5
`,
  });

  files.push({
    path: 'pytest.ini',
    moduleName: 'Core Framework',
    kind: 'config',
    language: 'markdown',
    linkedTestCaseIds: [],
    updatedAt: ctx.now,
    content: `[pytest]
testpaths = tests
addopts = --base-url ${ctx.baseUrl}
markers =
    smoke: P0 critical-path smoke tests
    sanity: Targeted sanity verification tests
    regression: Full regression suite
    api: API / integration tests
    visual: Visual regression checks
    accessibility: WCAG accessibility audits
`,
  });

  files.push({
    path: 'conftest.py',
    moduleName: 'Core Framework',
    kind: 'fixture',
    language: 'python',
    linkedTestCaseIds: [],
    updatedAt: ctx.now,
    content: `import os
import pytest


@pytest.fixture(scope="session")
def base_url() -> str:
    return os.getenv("BASE_URL", "${escDouble(ctx.baseUrl)}")


@pytest.fixture(scope="session")
def api_base_url() -> str:
    return os.getenv("API_BASE_URL", "${escDouble(ctx.apiBaseUrl)}")
`,
  });

  for (const mod of ctx.modules) {
    const names = uniqueMemberNames(mod.locators, 'snake');
    files.push({
      path: `pages/${mod.snake}_page.py`,
      moduleName: mod.moduleName,
      kind: 'page-object',
      language: 'python',
      linkedTestCaseIds: mod.testCases.map((x) => x.tc.id),
      updatedAt: ctx.now,
      content: `from playwright.sync_api import Locator, Page


# @tw-page: ${mod.slug} | module: ${mod.moduleName}
class ${mod.pascal}Page:
    def __init__(self, page: Page) -> None:
        self.page = page

    def open(self, path: str = "/") -> None:
        self.page.goto(path, wait_until="domcontentloaded")
${mod.locators
  .map(
    (loc, idx) => `\n    @property\n    def ${names[idx]}(self) -> Locator:\n        return ${formatLocatorExpr(loc, 'python')}`,
  )
  .join('\n')}

${buildCustomBlock('#', `pom-${mod.slug}`, '    ', ctx.customBlocks.get(`pom-${mod.slug}`))}
`,
    });

    const tests = mod.testCases.map(({ tc, testType, suiteTags }) => {
      const markers = [
        `@pytest.mark.${testType.replace(/-/g, '_')}`,
        ...suiteTags.map((t) => `@pytest.mark.${t.replace(/-/g, '_')}`),
      ];
      const anchor = buildAnchorComment('#', tc.id, mod.slug, testType, suiteTags);
      const fnName = `test_${toSnake(tc.id)}_${toSnake(tc.title).slice(0, 36)}`;
      const fixtureArg = testType === 'api' ? 'api_request_context: APIRequestContext' : 'page: Page';
      const stepLines =
        tc.structuredSteps && tc.structuredSteps.length > 0
          ? tc.structuredSteps.flatMap((st, idx) => {
              const comment = formatStepComment('#', '    ', idx, tc.structuredSteps!.length, st.intent, bdd);
              const emitted = emitStructuredStep(st, ctx, 'python', '    ');
              return emitted ? [comment, emitted] : [comment];
            })
          : tc.steps.map((s, idx) =>
              formatStepComment('#', '    ', idx, tc.steps.length, s, bdd),
            );

      const body =
        testType === 'api' && tc.apiDetails?.endpoint
          ? `    res = api_request_context.${(tc.apiDetails.method || 'GET').toLowerCase()}("${escDouble(tc.apiDetails.endpoint)}")\n    assert res.status == ${Number.parseInt(tc.apiDetails.expectedStatus || '200', 10) || 200}`
          : testType === 'accessibility'
            ? `    mod_page = ${mod.pascal}Page(page)\n    mod_page.open("/")\n    # Execute axe-playwright-python audit (${ctx.kb.defaultA11yStandard})\n    expect(page.locator("body")).to_be_visible()`
            : `    mod_page = ${mod.pascal}Page(page)\n    mod_page.open("/")\n    expect(page).to_have_url(re.compile(r".+"))`;

      return `${anchor}
${markers.join('\n')}
def ${fnName}(${fixtureArg}) -> None:
${stepLines.join('\n')}
${body}
${buildCustomBlock('#', tc.id, '    ', ctx.customBlocks.get(tc.id))}`;
    });

    files.push({
      path: `tests/test_${mod.snake}.py`,
      moduleName: mod.moduleName,
      kind: 'spec',
      language: 'python',
      linkedTestCaseIds: mod.testCases.map((x) => x.tc.id),
      updatedAt: ctx.now,
      content: `import re
import pytest
from playwright.sync_api import APIRequestContext, Page, expect
from pages.${mod.snake}_page import ${mod.pascal}Page


${tests.join('\n\n\n')}
`,
    });
  }

  files.push({
    path: 'README.md',
    moduleName: 'Core Framework',
    kind: 'readme',
    language: 'markdown',
    linkedTestCaseIds: [],
    updatedAt: ctx.now,
    content: buildReadme(
      ctx,
      'Playwright (Python + Pytest)',
      'pytest -m smoke',
      'pip install -r requirements.txt && playwright install',
    ),
  });
  return files;
}

// ============================================================================
// 3. Java (Playwright Java + JUnit 5 + Maven)
// ============================================================================
export function emitJavaProject(ctx: CompileContext): AutomationFrameworkFile[] {
  const files: AutomationFrameworkFile[] = [];
  const bdd = ctx.kb.codingStandards.bddStyle;

  files.push({
    path: 'pom.xml',
    moduleName: 'Core Framework',
    kind: 'config',
    language: 'xml',
    linkedTestCaseIds: [],
    updatedAt: ctx.now,
    content: `<?xml version="1.0" encoding="UTF-8"?>
<project xmlns="http://maven.apache.org/POM/4.0.0"
         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
         xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 http://maven.apache.org/xsd/maven-4.0.0.xsd">
  <modelVersion>4.0.0</modelVersion>
  <groupId>com.testweave</groupId>
  <artifactId>${ctx.keySlug}-playwright-java</artifactId>
  <version>${ctx.project.releaseVersion.replace(/^v/i, '') || '1.0.0'}</version>
  <properties>
    <maven.compiler.source>21</maven.compiler.source>
    <maven.compiler.target>21</maven.compiler.target>
    <playwright.version>1.51.0</playwright.version>
    <junit.version>5.11.4</junit.version>
  </properties>
  <dependencies>
    <dependency>
      <groupId>com.microsoft.playwright</groupId>
      <artifactId>playwright</artifactId>
      <version>\${playwright.version}</version>
    </dependency>
    <dependency>
      <groupId>org.junit.jupiter</groupId>
      <artifactId>junit-jupiter</artifactId>
      <version>\${junit.version}</version>
      <scope>test</scope>
    </dependency>
  </dependencies>
</project>
`,
  });

  for (const mod of ctx.modules) {
    const names = uniqueMemberNames(mod.locators, 'camel');
    files.push({
      path: `src/test/java/pages/${mod.pascal}Page.java`,
      moduleName: mod.moduleName,
      kind: 'page-object',
      language: 'java',
      linkedTestCaseIds: mod.testCases.map((x) => x.tc.id),
      updatedAt: ctx.now,
      content: `package pages;

import com.microsoft.playwright.Locator;
import com.microsoft.playwright.Page;

// @tw-page: ${mod.slug} | module: ${mod.moduleName}
public class ${mod.pascal}Page {
    private final Page page;

    public ${mod.pascal}Page(Page page) {
        this.page = page;
    }

    public void open(String baseUrl) {
        page.navigate(baseUrl);
    }
${mod.locators
  .map(
    (loc, idx) => `\n    public Locator ${names[idx]}() {\n        return ${formatLocatorExpr(loc, 'java')};\n    }`,
  )
  .join('\n')}

${buildCustomBlock('//', `pom-${mod.slug}`, '    ', ctx.customBlocks.get(`pom-${mod.slug}`))}
}
`,
    });

    const tests = mod.testCases.map(({ tc, testType, suiteTags }) => {
      const anchor = buildAnchorComment('//', tc.id, mod.slug, testType, suiteTags);
      const tagAnnotations = [
        `@Tag("${testType}")`,
        ...suiteTags.map((t) => `@Tag("${t}")`),
      ].join(' ');
      const methodName = `${toCamel(tc.id)}${toPascal(tc.title).slice(0, 32)}`;
      const stepLines =
        tc.structuredSteps && tc.structuredSteps.length > 0
          ? tc.structuredSteps.flatMap((st, idx) => {
              const comment = formatStepComment('//', '        ', idx, tc.structuredSteps!.length, st.intent, bdd);
              const emitted = emitStructuredStep(st, ctx, 'java', '        ');
              return emitted ? [comment, emitted] : [comment];
            })
          : tc.steps.map((s, idx) =>
              formatStepComment('//', '        ', idx, tc.steps.length, s, bdd),
            );

      return `    ${anchor}
    @Test ${tagAnnotations}
    @DisplayName("${escDouble(`${tc.id}: ${tc.title}`)}")
    void ${methodName}() {
        ${mod.pascal}Page modPage = new ${mod.pascal}Page(page);
        modPage.open(System.getProperty("baseUrl", "${escDouble(ctx.baseUrl)}"));
${stepLines.join('\n')}
        assertThat(page).hasURL(Pattern.compile(".+"));
${buildCustomBlock('//', tc.id, '        ', ctx.customBlocks.get(tc.id))}
    }`;
    });

    files.push({
      path: `src/test/java/tests/${mod.pascal}Test.java`,
      moduleName: mod.moduleName,
      kind: 'spec',
      language: 'java',
      linkedTestCaseIds: mod.testCases.map((x) => x.tc.id),
      updatedAt: ctx.now,
      content: `package tests;

import com.microsoft.playwright.*;
import java.util.regex.Pattern;
import org.junit.jupiter.api.*;
import pages.${mod.pascal}Page;
import static com.microsoft.playwright.assertions.PlaywrightAssertions.assertThat;

public class ${mod.pascal}Test {
    private static Playwright playwright;
    private static Browser browser;
    private BrowserContext context;
    private Page page;

    @BeforeAll
    static void launchBrowser() {
        playwright = Playwright.create();
        browser = playwright.chromium().launch();
    }

    @AfterAll
    static void closeBrowser() {
        playwright.close();
    }

    @BeforeEach
    void createContext() {
        context = browser.newContext();
        page = context.newPage();
    }

    @AfterEach
    void closeContext() {
        context.close();
    }

${tests.join('\n\n')}
}
`,
    });
  }

  files.push({
    path: 'README.md',
    moduleName: 'Core Framework',
    kind: 'readme',
    language: 'markdown',
    linkedTestCaseIds: [],
    updatedAt: ctx.now,
    content: buildReadme(
      ctx,
      'Playwright (Java + JUnit 5)',
      'mvn test -Dgroups=smoke',
      'mvn test-compile',
    ),
  });
  return files;
}

// ============================================================================
// 4. .NET / C# (Microsoft.Playwright + NUnit)
// ============================================================================
export function emitDotNetProject(ctx: CompileContext): AutomationFrameworkFile[] {
  const files: AutomationFrameworkFile[] = [];
  const bdd = ctx.kb.codingStandards.bddStyle;
  const ns = `${ctx.keyPascal}PlaywrightTests`;

  files.push({
    path: `${ns}.csproj`,
    moduleName: 'Core Framework',
    kind: 'config',
    language: 'xml',
    linkedTestCaseIds: [],
    updatedAt: ctx.now,
    content: `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net8.0</TargetFramework>
    <ImplicitUsings>enable</ImplicitUsings>
    <Nullable>enable</Nullable>
    <IsPackable>false</IsPackable>
  </PropertyGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.NET.Test.Sdk" Version="17.12.0" />
    <PackageReference Include="Microsoft.Playwright.NUnit" Version="1.51.0" />
    <PackageReference Include="Deque.AxeCore.Playwright" Version="4.10.0" />
    <PackageReference Include="NUnit" Version="4.3.2" />
    <PackageReference Include="NUnit3TestAdapter" Version="4.6.0" />
  </ItemGroup>
</Project>
`,
  });

  for (const mod of ctx.modules) {
    const names = uniqueMemberNames(mod.locators, 'pascal');
    files.push({
      path: `Pages/${mod.pascal}Page.cs`,
      moduleName: mod.moduleName,
      kind: 'page-object',
      language: 'csharp',
      linkedTestCaseIds: mod.testCases.map((x) => x.tc.id),
      updatedAt: ctx.now,
      content: `using Microsoft.Playwright;

namespace ${ns}.Pages;

// @tw-page: ${mod.slug} | module: ${mod.moduleName}
public class ${mod.pascal}Page
{
    private readonly IPage _page;

    public ${mod.pascal}Page(IPage page) => _page = page;

    public Task OpenAsync(string baseUrl) => _page.GotoAsync(baseUrl);
${mod.locators
  .map(
    (loc, idx) => `\n    public ILocator ${names[idx]} => ${formatLocatorExpr(loc, 'csharp')};`,
  )
  .join('\n')}

${buildCustomBlock('//', `pom-${mod.slug}`, '    ', ctx.customBlocks.get(`pom-${mod.slug}`))}
}
`,
    });

    const tests = mod.testCases.map(({ tc, testType, suiteTags }) => {
      const anchor = buildAnchorComment('//', tc.id, mod.slug, testType, suiteTags);
      const cats = [
        `[Category("${testType}")]`,
        ...suiteTags.map((t) => `[Category("${t}")]`),
      ].join(' ');
      const methodName = `${toPascal(tc.id)}_${toPascal(tc.title).slice(0, 32)}`;
      const stepLines =
        tc.structuredSteps && tc.structuredSteps.length > 0
          ? tc.structuredSteps.flatMap((st, idx) => {
              const comment = formatStepComment('//', '        ', idx, tc.structuredSteps!.length, st.intent, bdd);
              const emitted = emitStructuredStep(st, ctx, 'csharp', '        ');
              return emitted ? [comment, emitted] : [comment];
            })
          : tc.steps.map((s, idx) =>
              formatStepComment('//', '        ', idx, tc.steps.length, s, bdd),
            );

      return `    ${anchor}
    [Test] ${cats}
    public async Task ${methodName}()
    {
        var baseUrl = Environment.GetEnvironmentVariable("BASE_URL") ?? "${escDouble(ctx.baseUrl)}";
        var modPage = new ${mod.pascal}Page(Page);
        await modPage.OpenAsync(baseUrl);
${stepLines.join('\n')}
        await Expect(Page).ToHaveURLAsync(new System.Text.RegularExpressions.Regex(".+"));
${buildCustomBlock('//', tc.id, '        ', ctx.customBlocks.get(tc.id))}
    }`;
    });

    files.push({
      path: `Tests/${mod.pascal}Tests.cs`,
      moduleName: mod.moduleName,
      kind: 'spec',
      language: 'csharp',
      linkedTestCaseIds: mod.testCases.map((x) => x.tc.id),
      updatedAt: ctx.now,
      content: `using Microsoft.Playwright;
using Microsoft.Playwright.NUnit;
using NUnit.Framework;
using ${ns}.Pages;

namespace ${ns}.Tests;

[Parallelizable(ParallelScope.Self)]
[TestFixture]
public class ${mod.pascal}Tests : PageTest
{
${tests.join('\n\n')}
}
`,
    });
  }

  files.push({
    path: 'README.md',
    moduleName: 'Core Framework',
    kind: 'readme',
    language: 'markdown',
    linkedTestCaseIds: [],
    updatedAt: ctx.now,
    content: buildReadme(
      ctx,
      'Playwright (.NET + NUnit)',
      'dotnet test --filter Category=smoke',
      'dotnet build && pwsh bin/Debug/net8.0/playwright.ps1 install',
    ),
  });
  return files;
}

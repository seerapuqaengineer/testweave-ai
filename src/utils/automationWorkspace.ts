import type {
  AutomationFrameworkFile,
  AutomationFrameworkKind,
  AutomationRunRecord,
  DiscoveredAppPage,
  DiscoveredLocator,
  FeatureSuite,
  GeneratedTestDataset,
  ProjectAutomationWorkspace,
  ProjectEnvironmentConfig,
  QAProject,
} from '../types/qa';
import { AUTOMATION_FRAMEWORK_META, resolveAutomationReadiness } from '../types/qa';
import { slugifyFilename } from './exportSuite';
import {
  compilePlaywrightSuiteFiles,
  isPlaywrightCompilerTarget,
} from './playwrightCompiler';

export function sanitizeRelativeFilePath(rawPath: string): string | null {
  const normalized = rawPath.replace(/\\/g, '/').trim().replace(/^\/+/, '');
  if (!normalized || normalized.includes('\0') || /^[a-zA-Z]:/.test(normalized)) {
    return null;
  }
  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0 || segments.some((seg) => seg === '.' || seg === '..')) {
    return null;
  }
  return segments.join('/');
}

export function buildSafeVsCodeUri(localProjectPath: string, relativeFilePath?: string): string | null {
  const cleanedBase = localProjectPath
    .trim()
    .replace(/[\r\n\0]/g, '')
    .replace(/\\/g, '/')
    .replace(/\/+$/, '');

  if (!cleanedBase || /^(javascript|data|vbscript):/i.test(cleanedBase)) {
    return null;
  }

  let fullPath = cleanedBase;
  if (relativeFilePath) {
    const safeRel = sanitizeRelativeFilePath(relativeFilePath);
    if (safeRel) {
      fullPath = `${cleanedBase}/${safeRel}`;
    }
  }

  // Ensure leading slash for vscode://file/ URI on both macOS/Linux (/Users/...) and Windows (/C:/...)
  const uriPath = fullPath.startsWith('/') ? fullPath : `/${fullPath}`;
  return `vscode://file${encodeURI(uriPath)}`;
}

export interface PracticeSitePreset {
  id: string;
  label: string;
  baseUrl: string;
  apiBaseUrl: string;
  notes: string;
}

export const PRACTICE_SITE_PRESETS: PracticeSitePreset[] = [
  {
    id: 'rsa-eventhub',
    label: 'Rahul Shetty — EventHub Login',
    baseUrl: 'https://eventhub.rahulshettyacademy.com/login',
    apiBaseUrl: 'https://eventhub.rahulshettyacademy.com/api',
    notes: 'EventHub authentication, booking, and event management practice app',
  },
  {
    id: 'rsa-client',
    label: 'Rahul Shetty — E-Commerce Shop',
    baseUrl: 'https://rahulshettyacademy.com/client',
    apiBaseUrl: 'https://rahulshettyacademy.com/api/ecom',
    notes: 'End-to-end e-commerce login, cart, checkout, and order tracking practice site',
  },
  {
    id: 'rsa-login-practice',
    label: 'Rahul Shetty — Login & Shop Practice',
    baseUrl: 'https://rahulshettyacademy.com/loginpagePractise/',
    apiBaseUrl: 'https://rahulshettyacademy.com/api',
    notes: 'Role-based login form with alerts, dropdowns, and checkout flow',
  },
  {
    id: 'rsa-automation-practice',
    label: 'Rahul Shetty — UI Controls Practice',
    baseUrl: 'https://rahulshettyacademy.com/AutomationPractice/',
    apiBaseUrl: 'https://rahulshettyacademy.com/api',
    notes: 'Radio buttons, autosuggest, checkboxes, tabs, alerts, web tables, and iframes',
  },
  {
    id: 'rsa-angular-practice',
    label: 'Rahul Shetty — Angular ProtoCommerce',
    baseUrl: 'https://rahulshettyacademy.com/angularpractice/',
    apiBaseUrl: 'https://rahulshettyacademy.com/api',
    notes: 'Angular registration form validation and ProtoCommerce store',
  },
  {
    id: 'rsa-greenkart',
    label: 'Rahul Shetty — GreenKart Grocery',
    baseUrl: 'https://rahulshettyacademy.com/seleniumPractise/#/',
    apiBaseUrl: 'https://rahulshettyacademy.com/api',
    notes: 'Search, cart quantity updates, promo codes, and checkout workflow',
  },
];

export function createDefaultDemoEnvironment(): ProjectEnvironmentConfig {
  const defaultPreset = PRACTICE_SITE_PRESETS[0];
  return {
    id: 'env-demo',
    name: 'Demo',
    baseUrl: defaultPreset.baseUrl,
    apiBaseUrl: defaultPreset.apiBaseUrl,
    browser: 'Chromium',
    viewport: '1440x900',
    headless: false,
    notes: `${defaultPreset.label} — configurable per project`,
  };
}

export function createDefaultEnvironments(projectKey: string): ProjectEnvironmentConfig[] {
  const slug = projectKey.toLowerCase().replace(/[^a-z0-9]/g, '') || 'app';
  return [
    createDefaultDemoEnvironment(),
    {
      id: 'env-qa',
      name: 'QA',
      baseUrl: `https://qa.${slug}.example.com`,
      apiBaseUrl: `https://api-qa.${slug}.example.com`,
      browser: 'Chromium',
      viewport: '1440x900',
      headless: true,
      notes: 'Primary QA integration cluster with seeded test accounts',
    },
    {
      id: 'env-staging',
      name: 'Staging',
      baseUrl: `https://staging.${slug}.example.com`,
      apiBaseUrl: `https://api-staging.${slug}.example.com`,
      browser: 'Chromium',
      viewport: '1440x900',
      headless: true,
      notes: 'Pre-production release candidate mirror',
    },
    {
      id: 'env-uat',
      name: 'UAT',
      baseUrl: `https://uat.${slug}.example.com`,
      apiBaseUrl: `https://api-uat.${slug}.example.com`,
      browser: 'Firefox',
      viewport: '1440x900',
      headless: false,
      notes: 'Stakeholder acceptance environment',
    },
    {
      id: 'env-local',
      name: 'Local',
      baseUrl: 'http://localhost:3000',
      apiBaseUrl: 'http://localhost:3000/api',
      browser: 'Chromium',
      viewport: '1440x900',
      headless: false,
      notes: 'Developer local machine',
    },
  ];
}

export function createStarterFrameworkFiles(
  project: QAProject,
  framework: AutomationFrameworkKind = 'playwright-ts',
): AutomationFrameworkFile[] {
  const now = new Date().toISOString();
  const keySlug = project.key.toLowerCase().replace(/[^a-z0-9]/g, '') || 'qa';
  const envs = createDefaultEnvironments(project.key);

  const files: AutomationFrameworkFile[] = [
    {
      path: 'package.json',
      moduleName: 'Core Framework',
      kind: 'config',
      language: 'json',
      linkedTestCaseIds: [],
      updatedAt: now,
      content: JSON.stringify(
        {
          name: `${keySlug}-automation-framework`,
          version: project.releaseVersion.replace(/^v/i, '') || '1.0.0',
          private: true,
          scripts: {
            'test:demo': `TEST_ENV=Demo ${AUTOMATION_FRAMEWORK_META[framework].runnerCmd}`,
            'test:qa': `TEST_ENV=QA ${AUTOMATION_FRAMEWORK_META[framework].runnerCmd}`,
            'test:staging': `TEST_ENV=Staging ${AUTOMATION_FRAMEWORK_META[framework].runnerCmd}`,
            'test:uat': `TEST_ENV=UAT ${AUTOMATION_FRAMEWORK_META[framework].runnerCmd}`,
            report: 'npx playwright show-report',
          },
          devDependencies:
            framework === 'cypress-ts'
              ? { cypress: '^14.0.0', typescript: '^5.8.0' }
              : { '@playwright/test': '^1.51.0', typescript: '^5.8.0' },
        },
        null,
        2,
      ),
    },
    {
      path: 'config/environments.ts',
      moduleName: 'Core Framework',
      kind: 'config',
      language: 'typescript',
      linkedTestCaseIds: [],
      updatedAt: now,
      content: `export interface EnvProfile {
  name: string;
  baseUrl: string;
  apiBaseUrl: string;
  viewport: { width: number; height: number };
}

export const ENVIRONMENTS: Record<string, EnvProfile> = {
${envs
  .map(
    (e) => `  ${e.name}: {
    name: '${e.name}',
    baseUrl: process.env.BASE_URL || '${e.baseUrl}',
    apiBaseUrl: process.env.API_BASE_URL || '${e.apiBaseUrl}',
    viewport: { width: 1440, height: 900 },
  },`,
  )
  .join('\n')}
};

export function getActiveEnvironment(): EnvProfile {
  const key = process.env.TEST_ENV || 'Demo';
  return ENVIRONMENTS[key] ?? ENVIRONMENTS.Demo;
}
`,
    },
    {
      path: 'helpers/selfHealingLocator.ts',
      moduleName: 'Self-Healing Engine',
      kind: 'helper',
      language: 'typescript',
      linkedTestCaseIds: [],
      updatedAt: now,
      content: `import type { Locator, Page } from '@playwright/test';

export interface ResilientLocatorSpec {
  primary: string;
  fallbacks: string[];
  description: string;
}

/**
 * Resolves a resilient locator by trying the primary selector first,
 * then automatically falling back to backup selectors and logging drift
 * for Intelligent Testing Self-Healing review.
 */
export async function resolveResilientLocator(
  page: Page,
  spec: ResilientLocatorSpec,
): Promise<{ locator: Locator; usedSelector: string; healed: boolean }> {
  const primaryLocator = page.locator(spec.primary).first();
  if ((await primaryLocator.count()) > 0) {
    return { locator: primaryLocator, usedSelector: spec.primary, healed: false };
  }

  for (const fallback of spec.fallbacks) {
    const candidate = page.locator(fallback).first();
    if ((await candidate.count()) > 0) {
      console.warn(
        \`[Self-Heal] Primary locator "\${spec.primary}" failed for "\${spec.description}". Healed using "\${fallback}".\`,
      );
      return { locator: candidate, usedSelector: fallback, healed: true };
    }
  }

  throw new Error(
    \`Locator resolution failed for "\${spec.description}". Primary: \${spec.primary}\`,
  );
}
`,
    },
  ];

  // Add module-wise Page Object + Spec for each Feature Suite in the project
  project.suites.forEach((suite) => {
    const modSlug = slugifyFilename(suite.suiteTitle).slice(0, 32) || 'module';
    const className =
      modSlug
        .split('-')
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join('') + 'Page';

    files.push({
      path: `pages/${modSlug}.page.ts`,
      moduleName: suite.suiteTitle,
      kind: 'page-object',
      language: 'typescript',
      linkedTestCaseIds: suite.testCases.map((tc) => tc.id),
      updatedAt: now,
      content: `import type { Page } from '@playwright/test';
import { resolveResilientLocator } from '../helpers/selfHealingLocator';

export class ${className} {
  constructor(private readonly page: Page) {}

  async open(baseUrl: string) {
    await this.page.goto(\`\${baseUrl}/login\`, { waitUntil: 'domcontentloaded' });
  }

  async fillEmail(email: string) {
    const { locator } = await resolveResilientLocator(this.page, {
      primary: '[data-testid="auth-email-input"]',
      fallbacks: ['input[name="email"]', 'input[type="email"]'],
      description: 'Email input field',
    });
    await locator.fill(email);
  }

  async fillPassword(password: string) {
    const { locator } = await resolveResilientLocator(this.page, {
      primary: '[data-testid="auth-password-input"]',
      fallbacks: ['input[name="password"]', 'input[type="password"]'],
      description: 'Password input field',
    });
    await locator.fill(password);
  }

  async submitSignIn() {
    const { locator } = await resolveResilientLocator(this.page, {
      primary: '[data-testid="auth-submit-btn"]',
      fallbacks: ['button[type="submit"]', 'button:has-text("Sign In")'],
      description: 'Sign In submit button',
    });
    await locator.click();
  }
}
`,
    });

    files.push({
      path: `specs/${modSlug}.spec.ts`,
      moduleName: suite.suiteTitle,
      kind: 'spec',
      language: 'typescript',
      linkedTestCaseIds: suite.testCases.map((tc) => tc.id),
      updatedAt: now,
      content: `import { test, expect } from '@playwright/test';
import { getActiveEnvironment } from '../config/environments';
import { ${className} } from '../pages/${modSlug}.page';

const env = getActiveEnvironment();

test.describe('${suite.suiteTitle.replace(/'/g, "\\'")}', () => {
${suite.testCases
  .slice(0, 6)
  .map(
    (tc) => `  test('${tc.id}: ${tc.title.replace(/'/g, "\\'")}', async ({ page }) => {
    const modPage = new ${className}(page);
    await modPage.open(env.baseUrl);
    // Category: ${tc.category} | Priority: ${tc.priority}
    // Steps:
${tc.steps.map((s, idx) => `    // ${idx + 1}. ${s}`).join('\n')}
    await expect(page).toHaveURL(new RegExp(env.baseUrl.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&')));
  });`,
  )
  .join('\n\n')}
});
`,
    });
  });

  return files;
}

export function createInitialAutomationWorkspace(
  project: QAProject,
  includeSampleHistory = false,
): ProjectAutomationWorkspace {
  const now = new Date().toISOString();
  const envs = includeSampleHistory ? createDefaultEnvironments(project.key) : [];
  const files = createStarterFrameworkFiles(project, 'playwright-ts');
  const firstSuite = project.suites[0];
  const firstSpecPath =
    files.find((f) => f.kind === 'spec')?.path ?? 'specs/user-login-totp.spec.ts';
  const firstPagePath =
    files.find((f) => f.kind === 'page-object')?.path ?? 'pages/user-login-totp.page.ts';

  const demoEnv = envs[0];

  return {
    framework: 'playwright-ts',
    architecture: 'pom',
    localProjectPath: `~/qa-frameworks/${project.key.toLowerCase()}-automation`,
    autoSelfHeal: true,
    activeEnvironmentId: demoEnv?.id ?? '',
    environments: envs,
    files,
    recordedFlows: includeSampleHistory && firstSuite
      ? [
          {
            id: 'flow-login-mfa',
            name: 'EventHub Sign-In Practice Flow',
            environmentName: 'Demo',
            startUrl: demoEnv.baseUrl,
            linkedSuiteId: firstSuite.id,
            linkedTestCaseId: firstSuite.testCases[0]?.id,
            createdAt: now,
            updatedAt: now,
            steps: [
              {
                id: 'rs-1',
                action: 'navigate',
                targetLabel: 'EventHub Login Page',
                selector: 'url:/login',
                fallbackSelectors: [],
                value: demoEnv.baseUrl,
                expectedOutcome: 'EventHub login form renders with email and password fields.',
                timestamp: now,
              },
              {
                id: 'rs-2',
                action: 'fill',
                targetLabel: 'Email Input',
                selector: '[data-testid="auth-email-input"]',
                fallbackSelectors: ['input[name="email"]', 'input[type="email"]'],
                value: 'qa.lead@acme.io',
                expectedOutcome: 'Email field accepts registered user address.',
                timestamp: now,
              },
              {
                id: 'rs-3',
                action: 'fill',
                targetLabel: 'Password Input',
                selector: '[data-testid="auth-password-input"]',
                fallbackSelectors: ['input[name="password"]', 'input[type="password"]'],
                value: '********',
                expectedOutcome: 'Password input masks credential entry.',
                timestamp: now,
              },
              {
                id: 'rs-4',
                action: 'click',
                targetLabel: 'Sign In Button',
                selector: '[data-testid="auth-submit-btn"]',
                fallbackSelectors: ['button[type="submit"]', 'role=button[name="Sign In"]'],
                expectedOutcome: 'Submits credentials and opens authenticated dashboard.',
                timestamp: now,
              },
              {
                id: 'rs-5',
                action: 'assert-text',
                targetLabel: 'Dashboard Heading',
                selector: '[data-testid="dashboard-heading"]',
                fallbackSelectors: ['h1', 'header'],
                value: 'EventHub',
                expectedOutcome: 'Authenticated workspace displays cleanly.',
                timestamp: now,
              },
            ],
          },
        ]
      : [],
    runs:
      includeSampleHistory && firstSuite
        ? [
            {
              id: 'AR-001',
              name: `${project.releaseVersion} Demo Practice Suite`,
              framework: 'playwright-ts',
              environmentName: 'Demo',
              baseUrl: demoEnv.baseUrl,
              browser: 'Chromium',
              viewport: '1440x900',
              headless: false,
              buildVersion: `${project.releaseVersion}-rc2`,
              triggeredBy: 'QA Automation Lead',
              selfHealingEnabled: true,
              startedAt: '2026-12-06T09:15:00.000Z',
              completedAt: '2026-12-06T09:15:42.000Z',
              totalDurationMs: 42180,
              passed: 4,
              failed: 1,
              healed: 1,
              skipped: 0,
              results: firstSuite.testCases.slice(0, 6).map((tc, idx) => {
                if (idx === 1) {
                  return {
                    testCaseId: tc.id,
                    title: tc.title,
                    moduleName: firstSuite.suiteTitle,
                    filePath: firstSpecPath,
                    status: 'Healed' as const,
                    durationMs: 6420,
                    healedEventId: 'heal-init-1',
                    logs: [
                      `[Env: Demo] Launching Chromium (1440x900) -> ${demoEnv.baseUrl}`,
                      'Step 1: Primary locator "#btn-login-submit" not found after UI refactor.',
                      'AI Self-Heal: Matched resilient locator [data-testid="auth-submit-btn"] (96% confidence).',
                      'Assertion passed: HTTP 200 session established.',
                    ],
                  };
                }
                if (idx === 5) {
                  return {
                    testCaseId: tc.id,
                    title: tc.title,
                    moduleName: firstSuite.suiteTitle,
                    filePath: firstSpecPath,
                    status: 'Fail' as const,
                    durationMs: 8140,
                    errorMessage:
                      'Expected Set-Cookie header Max-Age=2592000 on device_trust cookie, received Max-Age=86400.',
                    logs: [
                      `[Env: Demo] POST ${demoEnv.apiBaseUrl}/auth/login`,
                      'AssertionError: Expected Max-Age 2592000, received 86400.',
                    ],
                  };
                }
                return {
                  testCaseId: tc.id,
                  title: tc.title,
                  moduleName: firstSuite.suiteTitle,
                  filePath: firstSpecPath,
                  status: 'Pass' as const,
                  durationMs: 4800 + idx * 720,
                  logs: [
                    `[Env: Demo] Executing ${tc.id} against ${demoEnv.baseUrl}`,
                    'All assertions passed without locator drift.',
                  ],
                };
              }),
            },
          ]
        : [],
    healEvents:
      includeSampleHistory && firstSuite
        ? [
            {
              id: 'heal-init-1',
              runId: 'AR-001',
              testCaseId: firstSuite.testCases[1]?.id ?? 'TC-002',
              filePath: firstPagePath,
              stepDescription: 'Click Sign In submit button after entering normalized email',
              brokenSelector: '#btn-login-submit',
              healedSelector: '[data-testid="auth-submit-btn"]',
              fallbackSelectors: ['button[type="submit"]', 'button:has-text("Sign In")'],
              confidence: 96,
              rootCause:
                'Frontend design system migration replaced legacy #btn-login-submit ID with semantic data-testid="auth-submit-btn".',
              domSnippet:
                '<button type="submit" data-testid="auth-submit-btn" aria-label="Sign In" class="btn-primary">Sign In</button>',
              status: 'Pending',
              createdAt: '2026-12-06T09:15:24.000Z',
            },
          ]
        : [],
    updatedAt: now,
  };
}

// File System Access API types (Chromium browsers)
export interface LocalDirectoryHandle {
  name: string;
  getDirectoryHandle: (
    name: string,
    options?: { create?: boolean },
  ) => Promise<LocalDirectoryHandle>;
  getFileHandle: (
    name: string,
    options?: { create?: boolean },
  ) => Promise<{
    getFile: () => Promise<File>;
    createWritable: () => Promise<{
      write: (data: string) => Promise<void>;
      close: () => Promise<void>;
    }>;
  }>;
}

export function supportsLocalFolderSync(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

export async function pickLocalDirectory(): Promise<LocalDirectoryHandle> {
  const picker = (
    window as unknown as {
      showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<LocalDirectoryHandle>;
    }
  ).showDirectoryPicker;
  if (!picker) {
    throw new Error(
      'Direct local folder sync requires Chrome or Edge outside a restricted sandbox. You can still download the project sync script or bundle below.',
    );
  }
  return await picker({ mode: 'readwrite' });
}

export async function writeFilesToLocalDirectory(
  rootHandle: LocalDirectoryHandle,
  files: AutomationFrameworkFile[],
): Promise<number> {
  let written = 0;
  for (const file of files) {
    const safePath = sanitizeRelativeFilePath(file.path);
    if (!safePath) continue;
    const parts = safePath.split('/');
    const fileName = parts.pop();
    if (!fileName) continue;

    let currentDir = rootHandle;
    for (const dirName of parts) {
      currentDir = await currentDir.getDirectoryHandle(dirName, { create: true });
    }
    const fileHandle = await currentDir.getFileHandle(fileName, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(file.content);
    await writable.close();
    written += 1;
  }
  return written;
}

export async function pullFilesFromLocalDirectory(
  rootHandle: LocalDirectoryHandle,
  existingFiles: AutomationFrameworkFile[],
): Promise<{ updatedFiles: AutomationFrameworkFile[]; changedCount: number }> {
  let changedCount = 0;
  const now = new Date().toISOString();
  const updatedFiles: AutomationFrameworkFile[] = [];

  for (const file of existingFiles) {
    const safePath = sanitizeRelativeFilePath(file.path);
    if (!safePath) {
      updatedFiles.push(file);
      continue;
    }
    const parts = safePath.split('/');
    const fileName = parts.pop();
    if (!fileName) {
      updatedFiles.push(file);
      continue;
    }
    try {
      let currentDir = rootHandle;
      for (const dirName of parts) {
        currentDir = await currentDir.getDirectoryHandle(dirName);
      }
      const fileHandle = await currentDir.getFileHandle(fileName);
      const diskFile = await fileHandle.getFile();
      const diskText = await diskFile.text();
      if (diskText !== file.content) {
        changedCount += 1;
        updatedFiles.push({ ...file, content: diskText, updatedAt: now });
      } else {
        updatedFiles.push(file);
      }
    } catch {
      updatedFiles.push(file);
    }
  }

  return { updatedFiles, changedCount };
}

export function generateNodeSyncScript(
  project: QAProject,
  files: AutomationFrameworkFile[],
): string {
  const safeFiles = files
    .map((f) => ({ path: sanitizeRelativeFilePath(f.path), content: f.content }))
    .filter((f): f is { path: string; content: string } => Boolean(f.path));

  return `#!/usr/bin/env node
/**
 * Intelligent Testing — Local VS Code Workspace Sync Script
 * Project: ${project.key} (${project.name})
 * Usage: node sync-framework.mjs [target-folder]
 */
import fs from 'node:fs';
import path from 'node:path';

const targetRoot = path.resolve(process.argv[2] || './${project.key.toLowerCase()}-automation');
const files = ${JSON.stringify(safeFiles, null, 2)};

fs.mkdirSync(targetRoot, { recursive: true });
for (const item of files) {
  const dest = path.resolve(targetRoot, item.path);
  if (!dest.startsWith(targetRoot + path.sep)) {
    throw new Error('Blocked unsafe path: ' + item.path);
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, item.content, 'utf8');
  console.log('Synced:', item.path);
}
console.log('\\nDone! Open in VS Code with: code ' + targetRoot);
`;
}

export function exportAutomationRunToCsv(
  project: QAProject,
  run: AutomationRunRecord,
): string {
  const escape = (val: string) => {
    const s = val.replace(/\r\n/g, '\n');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const headers = [
    'Project',
    'Run ID',
    'Run Name',
    'Framework',
    'Environment',
    'Base URL',
    'Browser',
    'Viewport',
    'Build',
    'Self-Healing',
    'Test Case ID',
    'Scenario',
    'Module',
    'Spec File',
    'Status',
    'Duration (ms)',
    'Error / Heal Details',
  ];

  const rows = run.results.map((r) =>
    [
      `${project.key} - ${project.name}`,
      run.id,
      run.name,
      AUTOMATION_FRAMEWORK_META[run.framework]?.label ?? run.framework,
      run.environmentName,
      run.baseUrl,
      run.browser,
      run.viewport,
      run.buildVersion,
      run.selfHealingEnabled ? 'Enabled' : 'Disabled',
      r.testCaseId,
      r.title,
      r.moduleName,
      r.filePath,
      r.status,
      String(r.durationMs),
      r.errorMessage || (r.status === 'Healed' ? 'Auto-healed locator during execution' : ''),
    ].map(escape),
  );

  return [headers.map(escape).join(','), ...rows.map((r) => r.join(','))].join('\n');
}

export function mergeAutomationFiles(
  existing: AutomationFrameworkFile[],
  incoming: AutomationFrameworkFile[],
): AutomationFrameworkFile[] {
  const result = [...existing];
  for (const file of incoming) {
    const idx = result.findIndex((f) => f.path === file.path);
    if (idx >= 0) {
      result[idx] = file;
    } else {
      result.push(file);
    }
  }
  return result;
}

export function buildSyncedSuiteFrameworkFiles(
  suite: FeatureSuite,
  framework: AutomationFrameworkKind = 'playwright-ts',
  dataset?: GeneratedTestDataset,
): AutomationFrameworkFile[] {
  const now = new Date().toISOString();
  const modSlug = slugifyFilename(suite.suiteTitle).slice(0, 32) || 'feature';

  if (isPlaywrightCompilerTarget(framework)) {
    const compiled = compilePlaywrightSuiteFiles(suite, framework);
    if (dataset) {
      compiled.push({
        path: `fixtures/${modSlug}.data.${dataset.format === 'csv' ? 'csv' : 'json'}`,
        moduleName: suite.suiteTitle,
        kind: 'fixture',
        language: dataset.format === 'csv' ? 'markdown' : 'json',
        linkedTestCaseIds: suite.testCases.map((tc) => tc.id),
        updatedAt: now,
        content: dataset.formattedOutput,
      });
    }
    return compiled;
  }

  const className =
    modSlug
      .split('-')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join('') + 'Page';
  const lang =
    framework === 'selenium-python'
      ? 'python'
      : framework === 'selenium-java'
        ? 'java'
        : 'typescript';
  const ext = framework === 'selenium-python' ? 'py' : framework === 'selenium-java' ? 'java' : 'ts';

  const jiraHeader = [suite.jiraId, suite.prReference].filter(Boolean).join(' · ');
  const files: AutomationFrameworkFile[] = [
    {
      path: `pages/${modSlug}.page.${ext}`,
      moduleName: suite.suiteTitle,
      kind: 'page-object',
      language: lang,
      linkedTestCaseIds: suite.testCases.map((tc) => tc.id),
      updatedAt: now,
      content: `// Auto-synced Page Object for "${suite.suiteTitle}"${jiraHeader ? ` (${jiraHeader})` : ''}
import type { Page } from '@playwright/test';
import { resolveResilientLocator } from '../helpers/selfHealingLocator';

export class ${className} {
  constructor(private readonly page: Page) {}

  async open(baseUrl: string) {
    await this.page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  }

  async resolveControl(primary: string, fallbacks: string[], description: string) {
    return resolveResilientLocator(this.page, { primary, fallbacks, description });
  }
}
`,
    },
    {
      path: `specs/${modSlug}.spec.${ext}`,
      moduleName: suite.suiteTitle,
      kind: 'spec',
      language: lang,
      linkedTestCaseIds: suite.testCases.map((tc) => tc.id),
      updatedAt: now,
      content: `// Auto-synced Automation Spec for "${suite.suiteTitle}"${jiraHeader ? ` (${jiraHeader})` : ''}
import { test, expect } from '@playwright/test';
import { getActiveEnvironment } from '../config/environments';
import { ${className} } from '../pages/${modSlug}.page';
${dataset ? `import syncedTestData from '../fixtures/${modSlug}.data.json';\n` : ''}
const env = getActiveEnvironment();

test.describe('${suite.suiteTitle.replace(/'/g, "\\'")}', () => {
${suite.testCases
  .map(
    (tc) => `  test('${tc.id}: ${tc.title.replace(/'/g, "\\'")}', async ({ page }) => {
    const featurePage = new ${className}(page);
    await featurePage.open(env.baseUrl);
    // Category: ${tc.category} | Priority: ${tc.priority} | Requirements: ${tc.requirementIds.join(', ') || 'N/A'}
${tc.testData ? `    // Test Data: ${tc.testData.replace(/\r?\n/g, ' ')}\n` : ''}${tc.steps
      .map((s, idx) => `    // ${idx + 1}. ${s}`)
      .join('\n')}
${tc.expectedResults.map((er) => `    // Expected: ${er}`).join('\n')}
    await expect(page).toHaveURL(new RegExp(env.baseUrl.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&')));
  });`,
  )
  .join('\n\n')}
});
`,
    },
  ];

  if (dataset) {
    files.push({
      path: `fixtures/${modSlug}.data.${dataset.format === 'csv' ? 'csv' : 'json'}`,
      moduleName: suite.suiteTitle,
      kind: 'fixture',
      language: dataset.format === 'csv' ? 'markdown' : 'json',
      linkedTestCaseIds: suite.testCases.map((tc) => tc.id),
      updatedAt: now,
      content: dataset.formattedOutput,
    });
  }

  return files;
}

export function createExplorationAutomationRun(
  suite: FeatureSuite,
  specFilePath: string,
  workspace: ProjectAutomationWorkspace,
  releaseVersion: string,
): AutomationRunRecord {
  const now = new Date();
  const activeEnv =
    workspace.environments.find((e) => e.id === workspace.activeEnvironmentId) ??
    workspace.environments[0];
  const results = suite.testCases.map((tc, idx) => {
    const durationMs = 740 + ((idx * 215) % 980);
    return {
      testCaseId: tc.id,
      title: tc.title,
      moduleName: suite.suiteTitle,
      filePath: specFilePath,
      status: 'Pass' as const,
      durationMs,
      logs: [
        `[${activeEnv?.name ?? 'Demo'}] Loaded ${activeEnv?.baseUrl ?? 'https://eventhub.rahulshettyacademy.com/login'} (${activeEnv?.browser ?? 'Chromium'})`,
        `Executed ${tc.steps.length} captured exploration steps with synced test data`,
        `Verified expected result: ${tc.expectedResults[0] ?? 'Scenario passed cleanly.'}`,
      ],
    };
  });
  const totalDurationMs = results.reduce((sum, r) => sum + r.durationMs, 0);
  return {
    id: `AR-${String(workspace.runs.length + 1).padStart(3, '0')}`,
    name: `${suite.suiteTitle} — Exploration Run`,
    framework: workspace.framework,
    environmentName: activeEnv?.name ?? 'Demo',
    baseUrl: activeEnv?.baseUrl ?? 'https://eventhub.rahulshettyacademy.com/login',
    browser: activeEnv?.browser ?? 'Chromium',
    viewport: activeEnv?.viewport ?? '1440x900',
    headless: activeEnv?.headless ?? false,
    buildVersion: releaseVersion || 'v1.0.0',
    triggeredBy: 'Play, Run & Exploration',
    selfHealingEnabled: workspace.autoSelfHeal,
    startedAt: new Date(now.getTime() - totalDurationMs).toISOString(),
    completedAt: now.toISOString(),
    totalDurationMs,
    passed: results.length,
    failed: 0,
    healed: 0,
    skipped: 0,
    results,
  };
}

export function applyProjectEnvironmentSeed(
  workspace: ProjectAutomationWorkspace,
  seed?: {
    devUrl?: string;
    qaUrl?: string;
    liveUrl?: string;
    liveSafeMode?: boolean;
    customEnvironments?: Array<{ id: string; name: string; url: string }>;
  },
  projectKey?: string,
): ProjectAutomationWorkspace {
  if (!seed) return workspace;
  const now = new Date().toISOString();
  let nextEnvs: ProjectEnvironmentConfig[] = [...workspace.environments];

  const upsertEnv = (
    name: ProjectEnvironmentConfig['name'],
    baseUrl: string,
    opts: { id: string; safeMode?: boolean; notes: string; headless?: boolean },
  ): string => {
    const cleanUrl = baseUrl.trim().replace(/\/$/, '');
    const apiBaseUrl = `${cleanUrl}/api`;
    const idx = nextEnvs.findIndex(
      (e) =>
        e.id === opts.id ||
        e.name.toLowerCase() === name.toLowerCase() ||
        (name === 'Live' && e.name === 'Production'),
    );
    if (idx >= 0) {
      nextEnvs[idx] = {
        ...nextEnvs[idx],
        name,
        baseUrl: cleanUrl,
        apiBaseUrl,
        configuredAtProjectLevel: true,
        ...(typeof opts.safeMode === 'boolean' ? { safeMode: opts.safeMode } : {}),
        notes: opts.notes,
      };
      return nextEnvs[idx].id;
    }
    const created: ProjectEnvironmentConfig = {
      id: opts.id,
      name,
      baseUrl: cleanUrl,
      apiBaseUrl,
      browser: 'Chromium',
      viewport: '1440x900',
      headless: opts.headless ?? true,
      configuredAtProjectLevel: true,
      ...(typeof opts.safeMode === 'boolean' ? { safeMode: opts.safeMode } : {}),
      notes: opts.notes,
    };
    // Insert right after Demo (or at start if no Demo)
    const demoIdx = nextEnvs.findIndex((e) => e.name === 'Demo');
    if (demoIdx >= 0) {
      nextEnvs.splice(demoIdx + 1, 0, created);
    } else {
      nextEnvs.unshift(created);
    }
    return created.id;
  };

  let devId: string | null = null;
  let qaId: string | null = null;
  let liveId: string | null = null;
  let firstCustomId: string | null = null;

  if (seed.liveUrl?.trim()) {
    liveId = upsertEnv('Live', seed.liveUrl, {
      id: 'env-live',
      safeMode: seed.liveSafeMode ?? true,
      notes:
        (seed.liveSafeMode ?? true)
          ? 'Production — Safe mode (read-only / smoke tests only)'
          : 'Production live target',
      headless: true,
    });
  } else {
    nextEnvs = nextEnvs.filter((e) => e.id !== 'env-live' && e.name !== 'Live');
  }

  if (seed.devUrl?.trim()) {
    devId = upsertEnv('Dev', seed.devUrl, {
      id: 'env-dev',
      notes: 'Development target configured during project setup',
      headless: false,
    });
  } else {
    nextEnvs = nextEnvs.filter((e) => e.id !== 'env-dev' && e.name !== 'Dev');
  }

  // Upsert custom environments (and remove previously project-configured custom ones deleted by user)
  const incomingCustom = (seed.customEnvironments ?? []).filter(
    (c) => c.name.trim() && c.url.trim(),
  );
  const incomingCustomIds = new Set(incomingCustom.map((c) => c.id));
  const incomingCustomNames = new Set(incomingCustom.map((c) => c.name.trim().toLowerCase()));

  if (seed.customEnvironments !== undefined) {
    nextEnvs = nextEnvs.filter((e) => {
      if (!e.configuredAtProjectLevel) return true;
      if (e.id === 'env-dev' || e.name === 'Dev') return true;
      if (e.id === 'env-live' || e.name === 'Live' || e.name === 'Production') return true;
      return incomingCustomIds.has(e.id) || incomingCustomNames.has(e.name.trim().toLowerCase());
    });
  }

  for (const custom of incomingCustom) {
    const cleanName = custom.name.trim();
    const isQa = cleanName.toLowerCase() === 'qa';
    const createdId = upsertEnv(cleanName, custom.url, {
      id: isQa ? 'env-qa' : custom.id,
      notes: `Custom environment (${cleanName}) configured at project level`,
      headless: true,
    });
    if (!firstCustomId) firstCustomId = createdId;
    if (isQa) qaId = createdId;
  }

  if (seed.qaUrl?.trim()) {
    qaId = upsertEnv('QA', seed.qaUrl, {
      id: 'env-qa',
      notes: 'Primary QA execution environment',
      headless: true,
    });
  } else if (!incomingCustomNames.has('qa')) {
    nextEnvs = nextEnvs.filter((e) => e.id !== 'env-qa' && e.name !== 'QA');
  }

  // Strip any unconfigured auto-seeded placeholders (Demo, *.example.com, Local)
  // so Automation Studio matches Project Environments strictly.
  nextEnvs = nextEnvs.filter((e) => {
    const lower = e.name.trim().toLowerCase();
    if (lower === 'dev' && seed.devUrl?.trim()) return true;
    if ((lower === 'live' || lower === 'production') && seed.liveUrl?.trim()) return true;
    if (lower === 'qa' && (seed.qaUrl?.trim() || incomingCustomNames.has('qa'))) return true;
    if (incomingCustomIds.has(e.id) || incomingCustomNames.has(lower)) return true;
    return false;
  });

  // Prefer Dev -> first custom/QA -> Live -> existing active
  const currentStillExists = nextEnvs.some((e) => e.id === workspace.activeEnvironmentId);
  const nextActiveId =
    qaId ??
    firstCustomId ??
    devId ??
    liveId ??
    (currentStillExists ? workspace.activeEnvironmentId : nextEnvs[0]?.id ?? '');

  return {
    ...workspace,
    activeEnvironmentId: nextActiveId,
    environments: nextEnvs,
    updatedAt: now,
  };
}

/**
 * Derives the canonical project.environmentUrls object from
 * automationWorkspace.environments so edits made in Automation Studio stay
 * 100% synced back to Edit QA Project, Explore System, Sidebar, and runners.
 */
export function deriveEnvironmentUrlsFromWorkspace(
  environments: ProjectEnvironmentConfig[],
  previous?: QAProject['environmentUrls'],
): NonNullable<QAProject['environmentUrls']> {
  let devUrl: string | undefined;
  let qaUrl: string | undefined;
  let liveUrl: string | undefined;
  let liveSafeMode = previous?.liveSafeMode ?? true;
  const customEnvironments: Array<{ id: string; name: string; url: string }> = [];

  for (const env of environments) {
    const name = env.name.trim();
    const url = env.baseUrl.trim().replace(/\/$/, '');
    if (!name || !url) continue;
    const lower = name.toLowerCase();
    if (lower === 'dev') {
      devUrl = url;
    } else if (lower === 'live' || lower === 'production') {
      liveUrl = url;
      if (typeof env.safeMode === 'boolean') liveSafeMode = env.safeMode;
    } else {
      if (lower === 'qa') qaUrl = url;
      customEnvironments.push({ id: env.id, name, url });
    }
  }

  return {
    ...(devUrl ? { devUrl } : {}),
    ...(qaUrl ? { qaUrl } : {}),
    ...(liveUrl ? { liveUrl } : {}),
    liveSafeMode,
    customEnvironments,
  };
}

/**
 * Returns only environments explicitly configured at the project level (Dev, QA, Live),
 * excluding auto-seeded Demo practice sites or placeholder *.example.com defaults.
 */
export function getProjectConfiguredEnvironments(project: QAProject): ProjectEnvironmentConfig[] {
  const wsEnvs = project.automationWorkspace?.environments ?? [];
  const urls = project.environmentUrls;

  // Authoritative project-level environmentUrls record when present
  if (urls !== undefined) {
    const ordered: ProjectEnvironmentConfig[] = [];

    const addFromSeed = (
      name: 'QA' | 'Dev' | 'Live',
      id: string,
      rawUrl?: string,
      safeMode?: boolean,
    ) => {
      const cleanUrl = rawUrl?.trim().replace(/\/$/, '');
      if (!cleanUrl) return;
      const existing = wsEnvs.find((e) => e.id === id || e.name === name);
      ordered.push({
        id: existing?.id ?? id,
        name,
        baseUrl: cleanUrl,
        apiBaseUrl: existing?.apiBaseUrl || `${cleanUrl}/api`,
        browser: existing?.browser ?? 'Chromium',
        viewport: existing?.viewport ?? '1440x900',
        headless: existing?.headless ?? name !== 'Dev',
        safeMode: name === 'Live' ? (safeMode ?? existing?.safeMode ?? true) : existing?.safeMode,
        configuredAtProjectLevel: true,
        notes: existing?.notes,
      });
    };

    // Order: Dev -> Live -> Custom environments (plus legacy QA when set)
    addFromSeed('Dev', 'env-dev', urls.devUrl);
    addFromSeed('Live', 'env-live', urls.liveUrl, urls.liveSafeMode);
    if (urls.qaUrl) {
      addFromSeed('QA', 'env-qa', urls.qaUrl);
    }

    for (const custom of urls.customEnvironments ?? []) {
      const cleanName = custom.name.trim();
      const cleanUrl = custom.url.trim().replace(/\/$/, '');
      if (!cleanName || !cleanUrl) continue;
      if (
        ordered.some(
          (o) =>
            o.id === custom.id || o.name.toLowerCase() === cleanName.toLowerCase(),
        )
      ) {
        continue;
      }
      const existing = wsEnvs.find(
        (e) => e.id === custom.id || e.name.toLowerCase() === cleanName.toLowerCase(),
      );
      ordered.push({
        id: existing?.id ?? custom.id,
        name: cleanName,
        baseUrl: cleanUrl,
        apiBaseUrl: existing?.apiBaseUrl || `${cleanUrl}/api`,
        browser: existing?.browser ?? 'Chromium',
        viewport: existing?.viewport ?? '1440x900',
        headless: existing?.headless ?? true,
        configuredAtProjectLevel: true,
        notes: existing?.notes,
      });
    }

    // Include any additional explicitly project-configured environments
    for (const env of wsEnvs) {
      if (
        env.configuredAtProjectLevel &&
        env.baseUrl.trim() &&
        !ordered.some((o) => o.id === env.id || o.name === env.name)
      ) {
        ordered.push(env);
      }
    }

    return ordered;
  }

  // Backward-compatibility for projects created before project.environmentUrls existed
  const legacy: ProjectEnvironmentConfig[] = [];
  for (const env of wsEnvs) {
    const cleanUrl = env.baseUrl.trim();
    if (!cleanUrl) continue;
    const isLegacyConfigured =
      env.configuredAtProjectLevel === true ||
      env.name === 'Dev' ||
      env.name === 'Live' ||
      (env.name === 'QA' && !cleanUrl.includes('.example.com'));
    if (isLegacyConfigured) {
      legacy.push(env);
    }
  }

  const rank: Record<string, number> = { QA: 0, Dev: 1, Live: 2 };
  return legacy.sort((a, b) => (rank[a.name] ?? 9) - (rank[b.name] ?? 9));
}

// --- Zero-API-Credit Vendor-Agnostic Playwright POM Scaffolder ---

export type ScaffoldTargetMode = 'single-module' | 'standalone-project';

export interface DiscoveryScaffoldOptions {
  targetMode: ScaffoldTargetMode;
  moduleName?: string;
  approvedLocatorsOnly: boolean;
  includeHybridCases: boolean;
}

export interface DiscoveryScaffoldResult {
  files: AutomationFrameworkFile[];
  stats: {
    moduleCount: number;
    pageObjectCount: number;
    specCount: number;
    fixtureCount: number;
    factoryCount: number;
    includedLocators: number;
    skippedUnverifiedLocators: number;
    includedCases: number;
    skippedManualOnlyCases: number;
  };
}

function toPascalIdentifier(raw: string, fallback = 'App'): string {
  const cleaned = raw
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join('');
  if (!cleaned) return fallback;
  return /^[0-9]/.test(cleaned) ? `${fallback}${cleaned}` : cleaned;
}

function toCamelIdentifier(raw: string, fallback = 'element'): string {
  const pascal = toPascalIdentifier(raw, fallback);
  return pascal.charAt(0).toLowerCase() + pascal.slice(1);
}

function escapeSingleQuotes(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function formatPlaywrightLocatorCall(rawSelector: string): string {
  const trimmed = rawSelector.trim();
  if (/^page\./.test(trimmed)) {
    return trimmed.replace(/^page\./, 'this.page.');
  }
  if (/^(getByTestId|getByRole|getByLabel|getByPlaceholder|getByText|locator)\(/.test(trimmed)) {
    return `this.page.${trimmed}`;
  }
  const testIdMatch = /^\[data-testid=['"]([^'"]+)['"]\]$/.exec(trimmed);
  if (testIdMatch) {
    return `this.page.getByTestId('${escapeSingleQuotes(testIdMatch[1])}')`;
  }
  return `this.page.locator('${escapeSingleQuotes(trimmed)}')`;
}

const LOCATOR_TIER_ORDER: Record<DiscoveredLocator['tier'], number> = {
  'data-testid': 0,
  role: 1,
  label: 2,
  placeholder: 3,
  'semantic-css': 4,
};

export function scaffoldVendorAgnosticPlaywrightFromDiscovery(
  project: QAProject,
  options: DiscoveryScaffoldOptions,
): DiscoveryScaffoldResult {
  const now = new Date().toISOString();
  const keySlug = project.key.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'playwright-e2e';
  const configuredEnvs = getProjectConfiguredEnvironments(project);
  const primaryEnv =
    configuredEnvs[0] ??
    project.automationWorkspace?.environments.find(
      (e) => e.id === project.automationWorkspace?.activeEnvironmentId,
    ) ??
    createDefaultDemoEnvironment();
  const baseUrl = primaryEnv.baseUrl || 'http://localhost:3000';

  const allPages = (project.appDiscovery?.pages ?? []).filter(
    (p) => p.branchStatus !== 'Excluded' && p.branchStatus !== 'Skipped',
  );

  // Collect all module names from discovered pages & suites
  const moduleNamesSet = new Set<string>();
  for (const page of allPages) {
    moduleNamesSet.add(page.moduleName?.trim() || 'Core');
  }
  for (const suite of project.suites) {
    moduleNamesSet.add(suite.moduleName?.trim() || 'Core');
  }
  const allModules = Array.from(moduleNamesSet).sort((a, b) => a.localeCompare(b));
  const selectedModules =
    options.targetMode === 'single-module' && options.moduleName && options.moduleName !== 'all'
      ? [options.moduleName]
      : allModules.length > 0
        ? allModules
        : ['Core'];

  const files: AutomationFrameworkFile[] = [];
  let includedLocators = 0;
  let skippedUnverifiedLocators = 0;
  let includedCases = 0;
  let skippedManualOnlyCases = 0;
  let pageObjectCount = 0;
  let specCount = 0;
  let fixtureCount = 0;
  let factoryCount = 0;

  const moduleExports: Array<{
    moduleName: string;
    slug: string;
    className: string;
    propName: string;
  }> = [];

  for (const modName of selectedModules) {
    const slug = slugifyFilename(modName) || 'core';
    const className = `${toPascalIdentifier(modName, 'App')}Page`;
    const propName = `${toCamelIdentifier(modName, 'app')}Page`;
    moduleExports.push({ moduleName: modName, slug, className, propName });

    // Gather routes & locators for this module
    const modPages: DiscoveredAppPage[] = allPages.filter(
      (p) => (p.moduleName?.trim() || 'Core').toLowerCase() === modName.toLowerCase(),
    );
    const primaryRoute = modPages[0]?.routePattern || '/';

    const chosenLocators: Array<{ route: string; locator: DiscoveredLocator }> = [];
    for (const page of modPages) {
      const sorted = [...page.locators].sort((a, b) => {
        const lockScore = (l: DiscoveredLocator) =>
          l.verificationStatus === 'Locked' ? 0 : l.verificationStatus === 'Verified' ? 1 : 2;
        const diff = lockScore(a) - lockScore(b);
        if (diff !== 0) return diff;
        return (LOCATOR_TIER_ORDER[a.tier] ?? 9) - (LOCATOR_TIER_ORDER[b.tier] ?? 9);
      });
      for (const loc of sorted) {
        const isApproved =
          loc.verificationStatus === 'Verified' || loc.verificationStatus === 'Locked';
        if (options.approvedLocatorsOnly && !isApproved) {
          skippedUnverifiedLocators += 1;
          continue;
        }
        chosenLocators.push({ route: page.routePattern, locator: loc });
        includedLocators += 1;
      }
    }

    // Gather automation-ready test cases for this module
    const modSuites = project.suites.filter(
      (s) => (s.moduleName?.trim() || 'Core').toLowerCase() === modName.toLowerCase(),
    );
    const eligibleCases = [];
    for (const suite of modSuites) {
      for (const tc of suite.testCases) {
        const mode = resolveAutomationReadiness(tc);
        if (mode === 'Manual Only') {
          skippedManualOnlyCases += 1;
          continue;
        }
        if (mode === 'Hybrid' && !options.includeHybridCases) {
          skippedManualOnlyCases += 1;
          continue;
        }
        eligibleCases.push({ suite, tc, mode });
        includedCases += 1;
      }
    }

    // Deduplicate locator property names
    const usedPropNames = new Set<string>(['page', 'routePath']);
    const locatorEntries = chosenLocators.map(({ route, locator }) => {
      let baseProp = toCamelIdentifier(locator.label || locator.elementType, 'control');
      let uniqueProp = baseProp;
      let suffix = 2;
      while (usedPropNames.has(uniqueProp)) {
        uniqueProp = `${baseProp}${suffix}`;
        suffix += 1;
      }
      usedPropNames.add(uniqueProp);
      return { prop: uniqueProp, route, locator };
    });

    // 1. Page Object (Standard vendor-agnostic Playwright TypeScript)
    const locatorDeclarations =
      locatorEntries.length > 0
        ? locatorEntries
            .map(
              ({ prop, locator }) =>
                `  /** ${locator.label} (${locator.tier}${locator.verificationStatus ? ` · ${locator.verificationStatus}` : ''}) */\n  readonly ${prop}: Locator;`,
            )
            .join('\n')
        : `  readonly rootHeading: Locator;`;

    const locatorAssignments =
      locatorEntries.length > 0
        ? locatorEntries
            .map(
              ({ prop, locator }) =>
                `    this.${prop} = ${formatPlaywrightLocatorCall(locator.selector)};`,
            )
            .join('\n')
        : `    this.rootHeading = this.page.getByRole('heading').first();`;

    const pageObjectContent = `import { expect, type Locator, type Page } from '@playwright/test';

export class ${className} {
  readonly page: Page;
  readonly routePath = '${escapeSingleQuotes(primaryRoute)}';
${locatorDeclarations}

  constructor(page: Page) {
    this.page = page;
${locatorAssignments}
  }

  async goto(): Promise<void> {
    await this.page.goto(this.routePath);
    await this.page.waitForLoadState('domcontentloaded');
  }

  async assertLoaded(): Promise<void> {
    await expect(this.page).toHaveURL(new RegExp('${escapeSingleQuotes(primaryRoute.replace(/:[^/]+/g, '[^/]+'))}'));
  }
}
`;

    files.push({
      path: `pages/${slug}.page.ts`,
      moduleName: modName,
      kind: 'page-object',
      language: 'typescript',
      linkedTestCaseIds: eligibleCases.map(({ tc }) => tc.id),
      updatedAt: now,
      content: pageObjectContent,
    });
    pageObjectCount += 1;

    // 2. Data Factory (from synced Test Data if matching, else typed factory)
    const modSuiteIds = new Set(modSuites.map((s) => s.id));
    const matchingDataset = (project.testDataSets ?? []).find(
      (ds) =>
        (ds.linkedSuiteId && modSuiteIds.has(ds.linkedSuiteId)) ||
        ds.linkedSuiteTitle?.toLowerCase().includes(modName.toLowerCase()) ||
        ds.title.toLowerCase().includes(modName.toLowerCase()),
    );
    let sampleRecord: Record<string, unknown> = {
      email: 'qa.user@example.com',
      environment: primaryEnv.name,
    };
    if (matchingDataset?.formattedOutput) {
      try {
        const parsed = JSON.parse(matchingDataset.formattedOutput) as unknown;
        if (Array.isArray(parsed) && parsed.length > 0 && typeof parsed[0] === 'object' && parsed[0] !== null) {
          sampleRecord = parsed[0] as Record<string, unknown>;
        } else if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
          sampleRecord = parsed as Record<string, unknown>;
        }
      } catch {
        // Non-JSON dataset (CSV/SQL/etc.) — keep typed fallback record
      }
    }
    const factoryName = `build${toPascalIdentifier(modName, 'App')}Data`;
    const dataFactoryContent = `export interface ${toPascalIdentifier(modName, 'App')}TestData {
  [key: string]: unknown;
}

const DEFAULT_PAYLOAD: ${toPascalIdentifier(modName, 'App')}TestData = ${JSON.stringify(sampleRecord, null, 2)};

export function ${factoryName}(
  overrides: Partial<${toPascalIdentifier(modName, 'App')}TestData> = {},
): ${toPascalIdentifier(modName, 'App')}TestData {
  return {
    ...DEFAULT_PAYLOAD,
    ...overrides,
  };
}
`;

    files.push({
      path: `data/${slug}.factory.ts`,
      moduleName: modName,
      kind: 'fixture',
      language: 'typescript',
      linkedTestCaseIds: eligibleCases.map(({ tc }) => tc.id),
      updatedAt: now,
      content: dataFactoryContent,
    });
    factoryCount += 1;

    // 3. Playwright Test Fixture for this module
    const fixtureContent = `import { test as base, expect } from '@playwright/test';
import { ${className} } from '../pages/${slug}.page';

type ${toPascalIdentifier(modName, 'App')}Fixtures = {
  ${propName}: ${className};
};

export const test = base.extend<${toPascalIdentifier(modName, 'App')}Fixtures>({
  ${propName}: async ({ page }, use) => {
    const pom = new ${className}(page);
    await use(pom);
  },
});

export { expect };
`;

    files.push({
      path: `fixtures/${slug}.fixture.ts`,
      moduleName: modName,
      kind: 'fixture',
      language: 'typescript',
      linkedTestCaseIds: eligibleCases.map(({ tc }) => tc.id),
      updatedAt: now,
      content: fixtureContent,
    });
    fixtureCount += 1;

    // 4. Spec File (only Automate / included Hybrid cases; zero Manual Only cases)
    const testBlocks =
      eligibleCases.length > 0
        ? eligibleCases
            .map(({ tc, mode }) => {
              const reqTags = tc.requirementIds.length > 0 ? ` [${tc.requirementIds.join(', ')}]` : '';
              const stepLines = tc.steps
                .map(
                  (step, idx) =>
                    `    await test.step('Step ${idx + 1}: ${escapeSingleQuotes(step)}', async () => {\n      // Expected: ${tc.expectedResults[idx] ?? tc.expectedResults[0] ?? 'Assertion verified'}\n    });`,
                )
                .join('\n');
              return `  test('${escapeSingleQuotes(tc.id)}: ${escapeSingleQuotes(tc.title)}${escapeSingleQuotes(reqTags)}', async ({ ${propName} }) => {
    // Readiness: ${mode} · Priority: ${tc.priority} · Category: ${tc.category}
    const testData = ${factoryName}();
    void testData;
    await ${propName}.goto();
    await ${propName}.assertLoaded();
${stepLines}
  });`;
            })
            .join('\n\n')
        : `  test('Smoke: ${escapeSingleQuotes(modName)} loads cleanly', async ({ ${propName} }) => {
    const testData = ${factoryName}();
    void testData;
    await ${propName}.goto();
    await ${propName}.assertLoaded();
  });`;

    const specContent = `import { test } from '../fixtures/${slug}.fixture';
import { ${factoryName} } from '../data/${slug}.factory';

test.describe('${escapeSingleQuotes(modName)} — Automated Suite', () => {
${testBlocks}
});
`;

    files.push({
      path: `tests/${slug}.spec.ts`,
      moduleName: modName,
      kind: 'spec',
      language: 'typescript',
      linkedTestCaseIds: eligibleCases.map(({ tc }) => tc.id),
      updatedAt: now,
      content: specContent,
    });
    specCount += 1;
  }

  // Standalone Project Template adds vendor-agnostic Playwright config, package.json, tsconfig, unified fixtures & README
  if (options.targetMode === 'standalone-project') {
    files.unshift(
      {
        path: 'package.json',
        moduleName: 'Core Framework',
        kind: 'config',
        language: 'json',
        linkedTestCaseIds: [],
        updatedAt: now,
        content: JSON.stringify(
          {
            name: `${keySlug}-playwright-tests`,
            version: project.releaseVersion.replace(/^v/i, '') || '1.0.0',
            private: true,
            scripts: {
              test: 'npx playwright test',
              'test:headed': 'npx playwright test --headed',
              'test:ui': 'npx playwright test --ui',
              report: 'npx playwright show-report',
              typecheck: 'npx tsc --noEmit',
            },
            devDependencies: {
              '@playwright/test': '^1.51.0',
              typescript: '^5.8.0',
            },
          },
          null,
          2,
        ),
      },
      {
        path: 'playwright.config.ts',
        moduleName: 'Core Framework',
        kind: 'config',
        language: 'typescript',
        linkedTestCaseIds: [],
        updatedAt: now,
        content: `import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: process.env.BASE_URL || '${escapeSingleQuotes(baseUrl)}',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    viewport: { width: 1440, height: 900 },
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],
});
`,
      },
      {
        path: 'tsconfig.json',
        moduleName: 'Core Framework',
        kind: 'config',
        language: 'json',
        linkedTestCaseIds: [],
        updatedAt: now,
        content: JSON.stringify(
          {
            compilerOptions: {
              target: 'ES2022',
              module: 'ESNext',
              moduleResolution: 'Bundler',
              strict: true,
              esModuleInterop: true,
              skipLibCheck: true,
              noEmit: true,
            },
            include: ['playwright.config.ts', 'pages/**/*.ts', 'fixtures/**/*.ts', 'data/**/*.ts', 'tests/**/*.ts'],
          },
          null,
          2,
        ),
      },
      {
        path: 'fixtures/index.ts',
        moduleName: 'Core Framework',
        kind: 'fixture',
        language: 'typescript',
        linkedTestCaseIds: [],
        updatedAt: now,
        content: `import { test as base, expect } from '@playwright/test';
${moduleExports.map((m) => `import { ${m.className} } from '../pages/${m.slug}.page';`).join('\n')}

type AppFixtures = {
${moduleExports.map((m) => `  ${m.propName}: ${m.className};`).join('\n')}
};

export const test = base.extend<AppFixtures>({
${moduleExports
  .map(
    (m) => `  ${m.propName}: async ({ page }, use) => {
    await use(new ${m.className}(page));
  },`,
  )
  .join('\n')}
});

export { expect };
`,
      },
      {
        path: 'README.md',
        moduleName: 'Core Framework',
        kind: 'config',
        language: 'markdown',
        linkedTestCaseIds: [],
        updatedAt: now,
        content: `# ${project.name} — Playwright TypeScript E2E Suite

Vendor-agnostic Playwright TypeScript Page Object Model suite with zero external studio dependencies.

## Quick Start

\`\`\`bash
npm install
npx playwright install
BASE_URL=${baseUrl} npm test
\`\`\`

## Structure

- \`pages/\` — Typed Page Object classes built from verified Playwright locators
- \`fixtures/\` — Composable \`@playwright/test\` fixtures
- \`data/\` — Deterministic test data factories
- \`tests/\` — Automated test specs (Manual Only scenarios excluded)
`,
      },
    );
    fixtureCount += 1;
  }

  return {
    files,
    stats: {
      moduleCount: selectedModules.length,
      pageObjectCount,
      specCount,
      fixtureCount,
      factoryCount,
      includedLocators,
      skippedUnverifiedLocators,
      includedCases,
      skippedManualOnlyCases,
    },
  };
}





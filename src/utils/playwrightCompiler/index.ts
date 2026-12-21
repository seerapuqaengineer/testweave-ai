import {
  resolveAutomationReadiness,
  resolveSuiteTags,
  resolveTestType,
  type AutomationFrameworkFile,
  type DiscoveredAppPage,
  type DiscoveredLocator,
  type FeatureSuite,
  type QAProject,
  type TestType,
} from '../../types/qa';
import { buildKnowledgeBaseFromProject } from '../migrateProject';
import {
  emitDotNetProject,
  emitJavaProject,
  emitPythonProject,
  emitTypeScriptProject,
} from './emitters';
import {
  extractCustomBlocks,
  toKebab,
  toPascal,
  toSnake,
  type CompileContext,
  type CompiledModuleContext,
  type PlaywrightCompileOptions,
  type PlaywrightCompileResult,
  type PlaywrightTargetLanguage,
} from './types';

export {
  extractCustomBlocks,
  isPlaywrightCompilerTarget,
  type PlaywrightCompileOptions,
  type PlaywrightCompileResult,
  type PlaywrightTargetLanguage,
} from './types';
export {
  parseTwAnchors,
  reconcileRepoFilesWithProject,
  type ParsedTwAnchor,
  type SyncBackResult,
} from './syncBack';

function sortLocatorsByPriority(
  locators: DiscoveredLocator[],
  priority: CompileContext['kb']['locatorPriority'],
): DiscoveredLocator[] {
  const rank = new Map<string, number>();
  priority.forEach((tier, idx) => rank.set(tier, idx));
  return [...locators].sort(
    (a, b) => (rank.get(a.tier) ?? 99) - (rank.get(b.tier) ?? 99),
  );
}

function buildCompileContext(
  project: QAProject,
  options: PlaywrightCompileOptions,
): { ctx: CompileContext; skippedManualOnlyCases: number; byTestType: Partial<Record<TestType, number>> } {
  const now = new Date().toISOString();
  const kb = project.knowledgeBase ?? buildKnowledgeBaseFromProject(project, now);
  const activeEnv =
    project.automationWorkspace?.environments.find(
      (e) => e.id === project.automationWorkspace?.activeEnvironmentId,
    ) ?? project.automationWorkspace?.environments[0];
  const baseUrl =
    project.environmentUrls?.qaUrl ||
    project.environmentUrls?.devUrl ||
    activeEnv?.baseUrl ||
    'http://localhost:3000';
  const apiBaseUrl = activeEnv?.apiBaseUrl || `${baseUrl.replace(/\/$/, '')}/api`;

  const allPages = (project.appDiscovery?.pages ?? []).filter(
    (p) => p.branchStatus !== 'Excluded' && p.branchStatus !== 'Skipped',
  );
  const locatorById = new Map<string, DiscoveredLocator>();
  const pageById = new Map<string, DiscoveredAppPage>();
  for (const page of allPages) {
    pageById.set(page.id, page);
    for (const loc of page.locators) {
      locatorById.set(loc.id, loc);
    }
  }

  let skippedManualOnlyCases = 0;
  const byTestType: Partial<Record<TestType, number>> = {};
  const includeHybrid = options.includeHybridCases ?? true;

  const modules: CompiledModuleContext[] = [];
  for (const suite of project.suites) {
    const moduleName = suite.moduleName?.trim() || suite.suiteTitle;
    const slug = toKebab(suite.suiteTitle, 'module').slice(0, 32);
    const pascal = toPascal(suite.suiteTitle, 'Module');
    const snake = toSnake(suite.suiteTitle, 'module').slice(0, 32);

    const matchingPages = allPages.filter(
      (p) => p.moduleName.trim().toLowerCase() === moduleName.trim().toLowerCase(),
    );
    const rawLocators = matchingPages.flatMap((p) => p.locators);
    const filteredLocators = options.approvedLocatorsOnly
      ? rawLocators.filter(
          (l) => l.verificationStatus === 'Verified' || l.verificationStatus === 'Locked',
        )
      : rawLocators;
    const locators = sortLocatorsByPriority(filteredLocators, kb.locatorPriority);

    const testCases = [];
    for (const tc of suite.testCases) {
      const readiness = resolveAutomationReadiness(tc);
      if (readiness === 'Manual Only' || (!includeHybrid && readiness === 'Hybrid')) {
        skippedManualOnlyCases += 1;
        continue;
      }
      const testType = resolveTestType(tc);
      const suiteTags = resolveSuiteTags(tc);
      byTestType[testType] = (byTestType[testType] ?? 0) + 1;
      testCases.push({ tc, testType, suiteTags });
    }

    if (testCases.length === 0 && locators.length === 0) continue;

    modules.push({
      moduleName,
      slug,
      pascal,
      snake,
      suite,
      pages: matchingPages,
      locators,
      testCases,
    });
  }

  const customBlocks = extractCustomBlocks(
    options.existingFiles ?? project.automationWorkspace?.files ?? [],
  );

  return {
    ctx: {
      project,
      keySlug: toKebab(project.key || project.name, 'qa'),
      keyPascal: toPascal(project.key || project.name, 'Qa'),
      baseUrl,
      apiBaseUrl,
      kb,
      locatorById,
      pageById,
      modules,
      customBlocks,
      now,
    },
    skippedManualOnlyCases,
    byTestType,
  };
}

/**
 * Deterministically compiles a QAProject into a complete, runnable Playwright
 * project in TypeScript, Python, Java, or .NET with round-trip @tw-id anchors
 * and preserved @tw-custom blocks (0 API credits).
 */
export function compilePlaywrightProject(
  project: QAProject,
  options: PlaywrightCompileOptions,
): PlaywrightCompileResult {
  const { ctx, skippedManualOnlyCases, byTestType } = buildCompileContext(project, options);

  let files: AutomationFrameworkFile[];
  switch (options.target) {
    case 'playwright-python':
      files = emitPythonProject(ctx);
      break;
    case 'playwright-java':
      files = emitJavaProject(ctx);
      break;
    case 'playwright-dotnet':
      files = emitDotNetProject(ctx);
      break;
    case 'playwright-ts':
    default:
      files = emitTypeScriptProject(ctx);
      break;
  }

  return {
    files,
    stats: {
      target: options.target,
      moduleCount: ctx.modules.length,
      includedLocators: ctx.modules.reduce((sum, m) => sum + m.locators.length, 0),
      includedCases: ctx.modules.reduce((sum, m) => sum + m.testCases.length, 0),
      skippedManualOnlyCases,
      preservedCustomBlocks: ctx.customBlocks.size,
      byTestType,
    },
  };
}

/**
 * Compiles a single FeatureSuite into language-accurate Playwright Page Object
 * and Spec files for suite-sync workflows.
 */
export function compilePlaywrightSuiteFiles(
  suite: FeatureSuite,
  target: PlaywrightTargetLanguage,
  project?: QAProject,
): AutomationFrameworkFile[] {
  const syntheticProject: QAProject = project
    ? { ...project, suites: [suite] }
    : {
        id: 'sync',
        key: 'QA',
        name: suite.suiteTitle,
        description: suite.featureSummary,
        releaseVersion: 'v1.0.0',
        createdAt: suite.createdAt,
        updatedAt: suite.updatedAt,
        suites: [suite],
        testPlans: [],
        testRuns: [],
      };

  return compilePlaywrightProject(syntheticProject, {
    target,
    includeHybridCases: true,
    existingFiles: project?.automationWorkspace?.files,
  })
    .files.filter((f) => f.kind === 'page-object' || f.kind === 'spec');
}

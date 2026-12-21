import type {
  AutomationFrameworkFile,
  DiscoveredAppPage,
  DiscoveredLocator,
  FeatureSuite,
  ProjectKnowledgeBase,
  QAProject,
  SuiteTag,
  TestCase,
  TestType,
} from '../../types/qa';

export type PlaywrightTargetLanguage =
  | 'playwright-ts'
  | 'playwright-python'
  | 'playwright-java'
  | 'playwright-dotnet';

export function isPlaywrightCompilerTarget(
  framework: string,
): framework is PlaywrightTargetLanguage {
  return (
    framework === 'playwright-ts' ||
    framework === 'playwright-python' ||
    framework === 'playwright-java' ||
    framework === 'playwright-dotnet'
  );
}

export interface PlaywrightCompileOptions {
  target: PlaywrightTargetLanguage;
  approvedLocatorsOnly?: boolean;
  includeHybridCases?: boolean;
  existingFiles?: AutomationFrameworkFile[];
}

export interface CompiledModuleContext {
  moduleName: string;
  slug: string;
  pascal: string;
  snake: string;
  suite: FeatureSuite;
  pages: DiscoveredAppPage[];
  locators: DiscoveredLocator[];
  testCases: Array<{
    tc: TestCase;
    testType: TestType;
    suiteTags: SuiteTag[];
  }>;
}

export interface CompileContext {
  project: QAProject;
  keySlug: string;
  keyPascal: string;
  baseUrl: string;
  apiBaseUrl: string;
  kb: ProjectKnowledgeBase;
  locatorById: Map<string, DiscoveredLocator>;
  pageById: Map<string, DiscoveredAppPage>;
  modules: CompiledModuleContext[];
  customBlocks: Map<string, string>;
  now: string;
}

export interface PlaywrightCompileResult {
  files: AutomationFrameworkFile[];
  stats: {
    target: PlaywrightTargetLanguage;
    moduleCount: number;
    includedLocators: number;
    includedCases: number;
    skippedManualOnlyCases: number;
    preservedCustomBlocks: number;
    byTestType: Partial<Record<TestType, number>>;
  };
}

export function commentPrefixForTarget(target: PlaywrightTargetLanguage): '//' | '#' {
  return target === 'playwright-python' ? '#' : '//';
}

export function toWords(raw: string): string[] {
  return raw
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

export function toPascal(raw: string, fallback = 'Module'): string {
  const words = toWords(raw);
  if (words.length === 0) return fallback;
  const joined = words
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join('');
  return /^[0-9]/.test(joined) ? `${fallback}${joined}` : joined;
}

export function toCamel(raw: string, fallback = 'item'): string {
  const p = toPascal(raw, fallback);
  return p.charAt(0).toLowerCase() + p.slice(1);
}

export function toSnake(raw: string, fallback = 'module'): string {
  const words = toWords(raw);
  if (words.length === 0) return fallback;
  const joined = words.map((w) => w.toLowerCase()).join('_');
  return /^[0-9]/.test(joined) ? `${fallback}_${joined}` : joined;
}

export function toKebab(raw: string, fallback = 'module'): string {
  const words = toWords(raw);
  if (words.length === 0) return fallback;
  return words.map((w) => w.toLowerCase()).join('-');
}

export function escSingle(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r?\n/g, ' ');
}

export function escDouble(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ');
}

export function buildAnchorComment(
  prefix: '//' | '#',
  tcId: string,
  suiteSlug: string,
  testType: TestType,
  suiteTags: SuiteTag[],
): string {
  return `${prefix} @tw-id: ${tcId} | @tw-suite: ${suiteSlug} | @tw-type: ${testType} | @tw-tags: ${suiteTags.join(',')}`;
}

export function buildCustomBlock(
  prefix: '//' | '#',
  blockId: string,
  indent: string,
  preservedBody?: string,
): string {
  const body = preservedBody?.trimEnd();
  if (body && body.length > 0) {
    return `${indent}${prefix} @tw-custom-start:${blockId}\n${body}\n${indent}${prefix} @tw-custom-end:${blockId}`;
  }
  return `${indent}${prefix} @tw-custom-start:${blockId}\n${indent}${prefix} Add custom assertions or helper logic here (preserved on regeneration)\n${indent}${prefix} @tw-custom-end:${blockId}`;
}

/**
 * Extracts all `@tw-custom-start:<id> ... @tw-custom-end:<id>` regions from
 * existing source files so deterministic regeneration never wipes VS Code edits.
 */
export function extractCustomBlocks(
  files: AutomationFrameworkFile[],
): Map<string, string> {
  const blocks = new Map<string, string>();
  const pattern =
    /^[ \t]*(?:\/\/|#)\s*@tw-custom-start:([^\r\n]+)\r?\n([\s\S]*?)\r?\n[ \t]*(?:\/\/|#)\s*@tw-custom-end:\1[ \t]*$/gm;

  for (const file of files) {
    if (!file.content.includes('@tw-custom-start:')) continue;
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null = pattern.exec(file.content);
    while (match) {
      const id = match[1].trim();
      const body = match[2];
      if (id && body && !/Add custom assertions or helper logic here/.test(body)) {
        blocks.set(id, body);
      }
      match = pattern.exec(file.content);
    }
  }
  return blocks;
}

export function formatStepComment(
  prefix: '//' | '#',
  indent: string,
  index: number,
  total: number,
  text: string,
  bddStyle: boolean,
): string {
  const clean = text.replace(/\r?\n/g, ' ').trim();
  if (!bddStyle) {
    return `${indent}${prefix} Step ${index + 1}: ${clean}`;
  }
  const keyword =
    index === 0 ? 'Given' : index === total - 1 ? 'Then' : index === 1 ? 'When' : 'And';
  return `${indent}${prefix} ${keyword}: ${clean}`;
}

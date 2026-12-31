import type { AutomationFrameworkFile, AutomationFrameworkKind, QAProject } from '../../types/qa';
import { buildModel, envNamesOf, isCheck, kebab, pascal, type FrameworkBuild, type FrameworkLanguage, type FrameworkModel } from './model';
import { javascriptFiles } from './javascript';
import { pythonFiles, pyTestNames } from './python';
import { tsTestName, typescriptFiles } from './typescript';

export type { FrameworkBuild, FrameworkLanguage, FrameworkTest } from './model';

/** Languages of a Playwright project. One without an id can't be generated yet and is only shown. */
export const FRAMEWORK_LANGUAGES: Array<{ id?: FrameworkLanguage; label: string }> = [
  { id: 'playwright-ts', label: 'TypeScript' },
  { id: 'playwright-js', label: 'JavaScript' },
  { id: 'playwright-python', label: 'Python (pytest)' },
  { label: 'Java' },
  { label: 'C#' },
];

/** Only Playwright projects can be generated so far. */
export const FRAMEWORKS: Array<{ label: string; ready?: boolean }> = [
  { label: 'Playwright', ready: true }, { label: 'Selenium' }, { label: 'Cypress' }, { label: 'WebdriverIO' }, { label: 'Appium' },
];

export const languageOf = (kind: AutomationFrameworkKind | undefined): FrameworkLanguage => (kind === 'playwright-python' || kind === 'playwright-js' ? kind : 'playwright-ts');

const LANGUAGE_BY_EXTENSION: Record<string, AutomationFrameworkFile['language']> = { ts: 'typescript', js: 'javascript', py: 'python', json: 'json', yml: 'yaml' };

function kindOf(path: string): AutomationFrameworkFile['kind'] {
  if (path === 'README.md') return 'readme';
  if (path.startsWith('pages/')) return 'page-object';
  if (path.startsWith('tests/')) return 'spec';
  return path.startsWith('support/') || path === 'conftest.py' ? 'helper' : 'config';
}

/** The whole test project for the saved test cases and locators. The same input always gives the same files. No AI. */
export function buildFramework(project: QAProject, language: FrameworkLanguage = languageOf(project.automationWorkspace?.framework)): FrameworkBuild {
  const model = buildModel(project);
  const python = language === 'playwright-python';
  const files = (python ? pythonFiles(model) : language === 'playwright-js' ? javascriptFiles(model) : typescriptFiles(model)).map((f): AutomationFrameworkFile => ({
    path: f.path,
    content: f.content,
    kind: kindOf(f.path),
    language: LANGUAGE_BY_EXTENSION[f.path.split('.').pop() ?? ''] ?? 'markdown',
    moduleName: f.path.includes('/') ? f.path.split('/')[0] : 'Project',
    linkedTestCaseIds: f.caseIds ?? [],
    updatedAt: project.updatedAt,
  }));
  const tests = model.suites.flatMap((s) => {
    const names = python ? pyTestNames(s.tests) : null;
    return s.tests.map((t) => ({
      suiteId: s.suiteId, suiteTitle: s.title, caseId: t.tc.id, title: t.tc.title, todo: t.todo,
      file: python ? `tests/test_${s.words.join('_')}.py` : `tests/${kebab(s.words)}.spec.${language === 'playwright-js' ? 'js' : 'ts'}`,
      name: names?.get(t) ?? tsTestName(t),
      checks: t.calls.filter(isCheck).length,
      envNames: envNamesOf(t.calls),
    }));
  });
  return { files, tests, model };
}

/** The saved locator a healed step belongs to. */
export function locatorOf(model: FrameworkModel, pageClass: string, selector: string): string | undefined {
  return model.pages.find((p) => `${pascal(p.words)}Page` === pageClass)?.fields.find((f) => f.selector === selector)?.locatorId;
}

import type { AutomationFrameworkFile, AutomationFrameworkKind, QAProject } from '../../types/qa';
import { buildModel, isCheck, kebab, pascal, type FrameworkBuild, type FrameworkLanguage, type FrameworkModel } from './model';
import { pythonFiles, pyTestNames } from './python';
import { tsTestName, typescriptFiles } from './typescript';

export type { FrameworkBuild, FrameworkLanguage, FrameworkTest } from './model';

export const FRAMEWORK_LANGUAGES: Array<{ id: FrameworkLanguage; label: string; note: string }> = [
  { id: 'playwright-ts', label: 'TypeScript', note: 'Playwright Test' },
  { id: 'playwright-python', label: 'Python', note: 'Playwright with pytest' },
];

export const languageOf = (kind: AutomationFrameworkKind | undefined): FrameworkLanguage => (kind === 'playwright-python' ? kind : 'playwright-ts');

const LANGUAGE_BY_EXTENSION: Record<string, AutomationFrameworkFile['language']> = { ts: 'typescript', py: 'python', json: 'json', yml: 'yaml' };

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
  const files = (python ? pythonFiles(model) : typescriptFiles(model)).map((f): AutomationFrameworkFile => ({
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
      file: python ? `tests/test_${s.words.join('_')}.py` : `tests/${kebab(s.words)}.spec.ts`,
      name: names?.get(t) ?? tsTestName(t),
      checks: t.calls.filter(isCheck).length,
    }));
  });
  return { files, tests, model };
}

/** The saved locator a healed step belongs to. */
export function locatorOf(model: FrameworkModel, pageClass: string, selector: string): string | undefined {
  return model.pages.find((p) => `${pascal(p.words)}Page` === pageClass)?.fields.find((f) => f.selector === selector)?.locatorId;
}

/** Writes the project as Playwright Test in JavaScript: the TypeScript project without its types, so both always do the same. */
import type { FrameworkModel } from './model';
import { typescriptFiles } from './typescript';

/**
 * Knows the few type forms that typescript.ts writes, not TypeScript in general. Every pattern is tied to the start of a
 * line that only templates produce, so text from test cases and locators is never changed.
 */
function withoutTypes(code: string): string {
  return code
    .replace(/^import type .*;\n/gm, '')
    .replace(/^(?:export )?interface \w+ \{\n[\s\S]*?^\}\n\n/gm, '')
    .replace(/^import \{(.*)\} from/gm, (_, names: string) => `import { ${names.split(',').map((n) => n.trim()).filter((n) => n && !n.startsWith('type ')).join(', ')} } from`)
    .replace(/^  readonly (\w+): UiElement = /gm, '  $1 = ')
    .replace(/^  private readonly logins = new Map<string, string>\(\);/gm, '  logins = new Map();')
    .replace(/^  constructor\((.*)\) \{(\}?)/gm, (_, list: string, empty: string) => {
      const names = list.split(', ').map((p) => p.replace(/^(?:private )?readonly /, '').replace(/:.*$/, ''));
      return `  constructor(${names.join(', ')}) {\n${names.map((n) => `    this.${n} = ${n};`).join('\n')}${empty ? '\n  }' : ''}`;
    })
    .replace(/^(?:  (?:(?:protected|private) )?(?:async )?\w+|export (?:async )?function \w+)\(.*\{$/gm, (line) => line
      .replace(/^  (?:protected|private) /, '  ')
      .replace(/\): [\w<>]+ \{$/, ') {')
      .replace(/(\w+): (?:\{[^}]*\}|'phone' \| 'desktop'|string|number|boolean|Page|UiElement)/g, '$1'))
    .replace(/^      const problems: string\[\] = \[\];$/gm, '      const problems = [];')
    .replace(/base\.extend<Fixtures>\(/, 'base.extend(');
}

export function javascriptFiles(model: FrameworkModel): Array<{ path: string; content: string; caseIds?: string[] }> {
  return typescriptFiles(model).filter((f) => f.path !== 'tsconfig.json').map((f) => {
    if (f.path.endsWith('.ts')) return { ...f, path: f.path.replace(/\.ts$/, '.js'), content: withoutTypes(f.content) };
    if (f.path === 'package.json') {
      const list = JSON.parse(f.content) as { scripts: Record<string, string>; devDependencies: Record<string, string> };
      delete list.scripts.typecheck;
      list.devDependencies = { '@playwright/test': list.devDependencies['@playwright/test'] };
      return { ...f, content: `${JSON.stringify(list, null, 2)}\n` };
    }
    return f.path === 'README.md' ? { ...f, content: f.content.replace('Playwright and TypeScript', 'Playwright and JavaScript') } : f;
  });
}

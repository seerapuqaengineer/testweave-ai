/**
 * Reads someone's own Playwright tests (TypeScript or JavaScript) and says in plain words what each one does, without
 * running it. It follows page objects, fixtures, hooks, helpers and test data. What it can't follow, it reports.
 */
import fs from 'fs';
import path from 'path';
import { parseSync } from 'vite';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Node = any;

export interface ReadLocator { ref: string; label: string; code: string; elementType: string; tier: 'data-testid' | 'role' | 'label' | 'placeholder' | 'semantic-css' }
export interface ReadPage { key: string; title: string; route: string; locators: ReadLocator[] }
export interface ReadStep { check: boolean; text: string }
export interface ReadTest { steps: ReadStep[]; locators: string[]; unread: string[] }

interface Step { check: boolean; before: string; value?: string; after: string; secret: boolean; at: string; loc?: Loc; route: string }
interface Loc { k: 'loc'; code: string; base: string; more: string; named: boolean; type: string; tier: ReadLocator['tier']; ref: string }
interface Cls { name: string; node: Node; env: Env; mod: Mod; parent: Cls | null }
type V =
  | { k: 'lit'; v: string | number | boolean | null | undefined }
  | { k: 're'; v: string }
  | { k: 'env'; name: string }
  | { k: 'page' | 'request' | 'context' | 'browser' | 'expect' | 'env-all' | 'keyboard' }
  | { k: 'response' | 'status'; what: string }
  | Loc
  | { k: 'obj'; cls: Cls; fields: Map<string, V> }
  | { k: 'rec'; props: Map<string, V> }
  | { k: 'arr'; items: V[] }
  | { k: 'fn'; node: Node; env: Env; mod: Mod; self?: V; owner?: Cls }
  | { k: 'cls'; cls: Cls }
  | { k: 'module'; mod: Mod }
  | { k: 'test'; levels: Fixtures[]; path: string[] }
  | { k: 'use'; take: (v: V) => void }
  | { k: 'assert'; subject: V; source: string; not: boolean }
  | { k: 'native'; call: (args: V[]) => V }
  | { k: '?'; source: string; outside?: string };
type Fixtures = Map<string, { value: Node; env: Env; mod: Mod; auto: boolean }>;

class Env {
  vars = new Map<string, V>();
  constructor(readonly parent: Env | null, readonly self?: V, readonly owner?: Cls) {}
  find(name: string): Env | null { return this.vars.has(name) ? this : this.parent?.find(name) ?? null; }
  get this(): V | undefined { return this.self ?? this.parent?.this; }
  get in(): Cls | undefined { return this.owner ?? this.parent?.in; }
}

interface Mod {
  file: string; code: string; body: Node[]; env: Env; lines: number[];
  imports: Map<string, { from: string; name: string }>;
  exports: Map<string, { local?: string; from?: string; name?: string; node?: Node }>;
  stars: string[];
}

interface Group { hooks: Array<{ fn: V; test: V }> }
interface Registered { file: string; line: number; title: string; fn: V; test: V; groups: Group[] }

const UNKNOWN: V = { k: '?', source: '' };
const lit = (v: string | number | boolean | null | undefined): V => ({ k: 'lit', v });
const SECRET = /pass(word|wd|code|phrase)?\b|passw|\bpwd\b|secret|token|\botp\b|\bpin\b|\bcvv\b|card.?number|api.?key/i;
export const isSecretName = (name: string) => /pass|secret|token|key|otp|pin$|pwd|credential/i.test(name);
const words = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase();
const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const quote = (text: string) => `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const short = (text: string, max = 80) => { const t = text.replace(/\s+/g, ' ').trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };

const EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
const ACTIONS: Record<string, [string, string]> = {
  click: ['Click the ', ''], dblclick: ['Double-click the ', ''], tap: ['Tap the ', ''], hover: ['Hover over the ', ''], check: ['Tick the ', ''], uncheck: ['Untick the ', ''],
  clear: ['Clear the ', ''], focus: ['Move to the ', ''], blur: ['Leave the ', ''], dragTo: ['Drag the ', ''], scrollIntoViewIfNeeded: ['Scroll to the ', ''], selectText: ['Select the text of the ', ''],
};
const WITH_VALUE: Record<string, [string, string]> = {
  fill: ['Type ', ' into the '], type: ['Type ', ' into the '], pressSequentially: ['Type ', ' into the '], press: ['Press ', ' in the '],
  selectOption: ['Choose ', ' in the '], setInputFiles: ['Upload ', ' in the '], setChecked: ['Set to ', ': the '],
};
const FINDERS = new Set(['locator', 'frameLocator', 'getByRole', 'getByText', 'getByLabel', 'getByPlaceholder', 'getByAltText', 'getByTitle', 'getByTestId']);
const ROLE_WORD: Record<string, string> = { textbox: 'field', combobox: 'list', spinbutton: 'field', searchbox: 'field' };
const LIMIT = 60_000;

export class FrameworkReader {
  private mods = new Map<string, Mod | null>();
  private registered: Registered[] = [];
  private read = new Set<string>();
  private groups: Group[] = [];
  private byPlace = new Map<string, Step>();
  private classes = new Map<string, Cls>();
  private seenLocators = new Map<string, { loc: Loc; owner: string; route: string }>();
  private aliases: Array<{ pattern: string; targets: string[]; base: string }>;
  private hidden = new Set<string>();
  // The walk in progress
  private steps: Step[] = [];
  private unread = new Set<string>();
  private muted = false;
  private depth = 0;
  private work = 0;
  private route = '';
  private fixtures = new Map<string, V>();

  constructor(private readonly folder: string) {
    this.aliases = this.readAliases(path.join(folder, 'tsconfig.json')) ?? this.readAliases(path.join(folder, 'jsconfig.json')) ?? [];
  }

  /** Passwords written in the code. Never shown. */
  get secrets(): string[] { return [...this.hidden]; }

  hide(text: string): string {
    return this.secrets.reduce((t, s) => t.split(s).join('••••'), text);
  }

  // ── Results ──────────────────────────────────────────────────────────────

  /** What one listed test does, or null when its code was not found. */
  test(file: string, line: number, title: string): ReadTest | null {
    this.loadTests(file);
    const here = this.registered.filter((r) => r.file === file && r.line === line);
    const found = here.find((r) => r.title === title) ?? here[0];
    if (!found) return null;
    this.begin();
    this.runTest(found);
    if (!this.steps.length && !this.unread.size) this.unread.add('No steps were found in its code');
    return { ...this.finish(this.steps), unread: [...this.unread].map((u) => this.hide(u)).slice(0, 5) };
  }

  /** The same, from what Playwright really did, in the order it happened. */
  recorded(test: { file: string; line: number; title: string }, steps: Array<{ title: string; category: string; file: string; line: number; column: number }>): Omit<ReadTest, 'unread'> {
    this.test(test.file, test.line, test.title);
    // One line can run several times with other values, so take this test's own steps in their order first
    const own = [...this.steps];
    const list = steps.map((s): Step => {
      const place = `${s.file}:${s.line}:${s.column}`;
      const at = own.findIndex((x) => x.at === place);
      const known = at >= 0 ? own.splice(at, 1)[0] : this.byPlace.get(place);
      const typed = /^(?:Fill|Type|Press|Select option) "([\s\S]*)"$/.exec(s.title)?.[1];
      if (known) {
        if (known.secret && typed && typed.length >= 4) this.hidden.add(typed);
        return typed !== undefined && known.value !== undefined ? { ...known, value: JSON.stringify(typed) } : known;
      }
      // No locator is known here, so a typed value could be a password
      const text = /^(Fill|Type) /.test(s.title) ? 'Type a value' : s.title.replace(/^Expect "(.*)"$/, (_, m: string) => upper(words(m)));
      return { check: s.category === 'expect', before: `${text} (${this.name(s.file)}, line ${s.line})`, after: '', secret: false, at: '', route: '' };
    });
    return this.finish(list);
  }

  /** Every page object and the locators in it, plus locators written directly in tests. Call after the tests were read. */
  pages(): ReadPage[] {
    const pages = new Map<string, ReadPage>();
    const put = (key: string, title: string, route: string, loc: Loc, ref: string) => {
      const page = pages.get(key) ?? { key, title, route, locators: [] };
      pages.set(key, page);
      if (!page.locators.some((l) => l.ref === ref)) page.locators.push({ ref, label: this.hide(upper(loc.base.replace(/^"(.*)"( \w+)?$/, '$1'))), code: this.hide(loc.code), elementType: loc.type, tier: loc.tier });
    };
    const inTests = [...this.seenLocators.values()];
    for (const cls of [...this.classes.values()]) {
      this.begin();
      const self = this.create(cls, this.guess(cls));
      if (self.k !== 'obj') continue;
      const found: Array<{ loc: Loc; ref: string }> = [];
      const add = (loc: Loc) => { if (loc.ref) found.push({ loc, ref: loc.ref }); };
      for (const v of self.fields.values()) if (v.k === 'loc') add(v);
      const methods: Array<{ name: string; owner: Cls }> = [];
      for (let c: Cls | null = cls; c; c = c.parent) for (const m of c.node.body.body) {
        const name = m.key?.name;
        if (!name || m.static || m.kind === 'constructor') continue;
        if (m.type === 'MethodDefinition' || this.isFunction(m.value)) methods.push({ name, owner: c });
      }
      let route = '';
      for (const { name, owner } of methods.sort((a, b) => Number(/open|goto|visit|navigate|load/i.test(b.name)) - Number(/open|goto|visit|navigate|load/i.test(a.name)))) {
        this.begin();
        const member = this.member(self, name, name);
        const result = member.k === 'fn' ? this.call(member, (member.node.params ?? []).map((p: Node) => this.blank(p, member.mod))) : member;
        route ||= this.steps.find((s) => s.route)?.route ?? '';
        if (owner !== cls) continue;
        if (result.k === 'loc') add(result);
        for (const s of this.steps) if (s.loc) found.push({ loc: s.loc, ref: s.loc.ref || `${cls.name}.${name}: ${s.loc.code}` });
      }
      const own = found.filter((f) => f.ref.startsWith(`${cls.name}.`));
      for (const f of own) put(`${this.name(cls.mod.file)}#${cls.name}`, upper(words(cls.name)), route, f.loc, `${this.name(cls.mod.file)}#${f.ref}`);
    }
    for (const { loc, owner, route } of inTests) put(route ? `route:${route}` : owner, route ? `Page ${route}` : `Locators in ${owner}`, route, loc, `${owner}#${loc.code}`);
    return [...pages.values()];
  }

  private finish(steps: Step[]): Omit<ReadTest, 'unread'> {
    // Passwords first, so that one found in a later step is hidden in an earlier one too
    const text = (s: Step) => upper(this.hide(`${s.before}${s.value === undefined ? '' : s.secret && !s.value.startsWith('the setting ') ? 'a hidden value' : s.value}${s.after}`));
    return {
      steps: steps.map((s) => ({ check: s.check, text: text(s) })),
      locators: [...new Set(steps.flatMap((s) => (s.loc ? [this.hide(s.loc.code)] : [])))],
    };
  }

  private begin() {
    this.steps = [];
    this.unread = new Set();
    this.muted = false;
    this.depth = 0;
    this.work = 0;
    this.route = '';
    this.fixtures = new Map();
  }

  private name(file: string) { return path.relative(this.folder, file).split(path.sep).join('/'); }

  private runTest(t: Registered) {
    if (t.test.k === 'test') for (const level of t.test.levels) for (const [name, f] of level) if (f.auto) this.fixture(t.test, name);
    for (const group of t.groups) for (const hook of group.hooks) this.callWithFixtures(hook.fn, hook.test);
    this.callWithFixtures(t.fn, t.test);
  }

  private callWithFixtures(fn: V, test: V) {
    if (fn.k !== 'fn') { this.unread.add('Its steps are in a function that could not be found'); return; }
    this.call(fn, [this.fixtureArgument(fn, test)]);
  }

  /** The object a test or hook takes apart: { page, loginPage }. */
  private fixtureArgument(fn: V & { k: 'fn' }, test: V): V {
    const props = new Map<string, V>();
    const first = fn.node.params?.[0];
    const pattern = first?.type === 'AssignmentPattern' ? first.left : first;
    if (pattern?.type === 'ObjectPattern') for (const p of pattern.properties) if (p.type === 'Property' && p.key.type === 'Identifier') props.set(p.key.name, this.fixture(test, p.key.name));
    return { k: 'rec', props };
  }

  private fixture(test: V, name: string, below = Infinity): V {
    const levels = test.k === 'test' ? test.levels : [];
    let at = Math.min(levels.length, below) - 1;
    while (at >= 0 && !levels[at].has(name)) at -= 1;
    const key = `${name}@${at}`;
    const known = this.fixtures.get(key);
    if (known) return known;
    if (at < 0) {
      const v: V = name === 'page' || name === 'request' || name === 'context' || name === 'browser' ? { k: name } : { k: '?', source: name };
      this.fixtures.set(key, v);
      return v;
    }
    const f = levels[at].get(name)!;
    const value = this.eval(f.value, f.env, f.mod);
    if (value.k !== 'fn') { this.fixtures.set(key, value); return value; }
    let result: V = UNKNOWN;
    const wasMuted = this.muted;
    const props = new Map<string, V>();
    const pattern = value.node.params?.[0];
    if (pattern?.type === 'ObjectPattern') for (const p of pattern.properties) if (p.key?.name) props.set(p.key.name, this.fixture(test, p.key.name, p.key.name === name ? at : Infinity));
    // What comes after use() is cleaning up, not part of the test
    this.call(value, [{ k: 'rec', props }, { k: 'use', take: (v) => { result = v; this.muted = true; } }, UNKNOWN]);
    this.muted = wasMuted;
    this.fixtures.set(key, result);
    return result;
  }

  // ── Files ────────────────────────────────────────────────────────────────

  private readAliases(file: string, depth = 0): FrameworkReader['aliases'] | null {
    if (!fs.existsSync(file) || depth > 4) return null;
    try {
      const text = fs.readFileSync(file, 'utf8');
      // JSON with comments and trailing commas is an object literal, which the parser already understands
      const found = parseSync('config.ts', `(${text.replace(/^\uFEFF/, '').replace(/;?\s*$/, '')}\n)`).program.body[0] as Node;
      const plain = (n: Node): any => (n?.type === 'ParenthesizedExpression' ? plain(n.expression) : n?.type === 'ObjectExpression' ? Object.fromEntries(n.properties.map((p: Node) => [p.key.value ?? p.key.name, plain(p.value)])) : n?.type === 'ArrayExpression' ? n.elements.map(plain) : n?.value);
      const config = plain(found?.expression) ?? {};
      const options = config.compilerOptions ?? {};
      const base = path.resolve(path.dirname(file), options.baseUrl ?? '.');
      if (options.paths) return Object.entries(options.paths as Record<string, string[]>).map(([pattern, targets]) => ({ pattern, targets, base }));
      const parent = typeof config.extends === 'string' && config.extends.startsWith('.') ? path.resolve(path.dirname(file), config.extends) : '';
      return parent ? this.readAliases(parent.endsWith('.json') ? parent : `${parent}.json`, depth + 1) : null;
    } catch {
      return null;
    }
  }

  private resolve(from: string, spec: string): string | null {
    const candidates: string[] = [];
    if (spec.startsWith('.')) candidates.push(path.resolve(path.dirname(from), spec));
    else for (const { pattern, targets, base } of this.aliases) {
      const [head, tail] = pattern.split('*');
      if (pattern.includes('*') ? spec.startsWith(head) && spec.endsWith(tail ?? '') : spec === pattern) {
        const middle = spec.slice(head.length, spec.length - (tail ?? '').length);
        for (const t of targets) candidates.push(path.resolve(base, pattern.includes('*') ? t.replace('*', middle) : t));
      }
    }
    for (const c of candidates) {
      const bare = c.replace(/\.(m|c)?jsx?$/, '');
      for (const f of [c, ...EXTENSIONS.map((e) => c + e), ...EXTENSIONS.map((e) => bare + e), ...EXTENSIONS.map((e) => path.join(c, `index${e}`)), `${c}.json`]) {
        if (fs.existsSync(f) && fs.statSync(f).isFile()) return f;
      }
    }
    return null;
  }

  private load(file: string): Mod | null {
    const known = this.mods.get(file);
    if (known !== undefined) return known;
    this.mods.set(file, null);
    if (file.includes(`${path.sep}node_modules${path.sep}`) || fs.statSync(file).size > 1_000_000) return null;
    let code = fs.readFileSync(file, 'utf8');
    if (file.endsWith('.json')) code = `export default ${code}`;
    const parsed = parseSync(file.endsWith('.json') ? `${file}.ts` : file, code);
    if (parsed.errors.length && !parsed.program.body.length) return null;
    const lines = [0];
    for (let i = code.indexOf('\n'); i >= 0; i = code.indexOf('\n', i + 1)) lines.push(i + 1);
    const mod: Mod = { file, code, body: parsed.program.body as Node[], env: new Env(null), lines, imports: new Map(), exports: new Map(), stars: [] };
    this.mods.set(file, mod);
    const given: V = { k: 'rec', props: new Map() };
    mod.env.vars.set('exports', given);
    mod.env.vars.set('module', { k: 'rec', props: new Map([['exports', given]]) });
    for (const n of mod.body) this.header(n, mod);
    this.block(mod.body.map((n) => (/^Export(Named|Default)/.test(n.type) && n.declaration ? n.declaration : n)), mod.env, mod);
    return mod;
  }

  private header(n: Node, mod: Mod) {
    const nameOf = (x: Node) => x.name ?? x.value;
    if (n.type === 'ImportDeclaration') {
      for (const s of n.specifiers) mod.imports.set(s.local.name, { from: n.source.value, name: s.type === 'ImportSpecifier' ? nameOf(s.imported) : s.type === 'ImportDefaultSpecifier' ? 'default' : '*' });
    } else if (n.type === 'ExportAllDeclaration') {
      if (n.exported) mod.exports.set(nameOf(n.exported), { from: n.source.value, name: '*' });
      else mod.stars.push(n.source.value);
    } else if (n.type === 'ExportDefaultDeclaration') {
      mod.exports.set('default', n.declaration.id ? { local: n.declaration.id.name } : { node: n.declaration });
    } else if (n.type === 'ExportNamedDeclaration') {
      for (const s of n.specifiers ?? []) mod.exports.set(nameOf(s.exported), n.source ? { from: n.source.value, name: nameOf(s.local) } : { local: nameOf(s.local) });
      const d = n.declaration;
      if (d?.id) mod.exports.set(d.id.name, { local: d.id.name });
      for (const v of d?.declarations ?? []) for (const name of this.names(v.id)) mod.exports.set(name, { local: name });
    }
  }

  private names(p: Node): string[] {
    if (!p) return [];
    if (p.type === 'Identifier') return [p.name];
    if (p.type === 'ObjectPattern') return p.properties.flatMap((x: Node) => this.names(x.value ?? x.argument));
    if (p.type === 'ArrayPattern') return p.elements.flatMap((x: Node) => this.names(x));
    return this.names(p.left ?? p.argument);
  }

  private imported(from: string, name: string, mod: Mod): V {
    if (/^(@playwright\/test|playwright\/test)$/.test(from)) {
      if (name === 'test' || name === 'default') return { k: 'test', levels: [], path: [] };
      if (name === 'expect') return { k: 'expect' };
      if (name === '*') return { k: 'rec', props: new Map<string, V>([['test', { k: 'test', levels: [], path: [] }], ['expect', { k: 'expect' }]]) };
      if (name === 'devices') return UNKNOWN;
    }
    const file = this.resolve(mod.file, from);
    const target = file ? this.load(file) : null;
    if (!target) return { k: '?', source: name === '*' || name === 'default' ? from : name, outside: from };
    if (name === '*' && file!.endsWith('.json')) return this.exported(target, 'default') ?? UNKNOWN;
    if (name === '*' && !target.exports.size && !target.stars.length) return this.member(target.env.vars.get('module')!, 'exports', from);
    return name === '*' ? { k: 'module', mod: target } : this.exported(target, name) ?? { k: '?', source: name };
  }

  private exported(mod: Mod, name: string, seen = new Set<Mod>()): V | null {
    if (seen.has(mod)) return null;
    seen.add(mod);
    const e = mod.exports.get(name);
    if (e?.from) return this.imported(e.from, e.name!, mod);
    if (e?.local) return this.lookup(e.local, mod.env, mod);
    if (e?.node) return this.eval(e.node, mod.env, mod);
    if (name !== 'default') for (const from of mod.stars) {
      if (/^@?playwright/.test(from)) { if (name === 'test' || name === 'expect') return this.imported(from, name, mod); continue; }
      const file = this.resolve(mod.file, from);
      const target = file ? this.load(file) : null;
      const v = target && this.exported(target, name, seen);
      if (v) return v;
    }
    if (mod.exports.size) return null;
    const all = this.member(mod.env.vars.get('module')!, 'exports', '');
    return name === 'default' ? all : all.k === 'rec' ? all.props.get(name) ?? null : null;
  }

  private loadTests(file: string) {
    if (this.read.has(file)) return;
    this.read.add(file);
    this.begin();
    this.groups = [{ hooks: [] }];
    this.load(file);
  }

  // ── Statements ───────────────────────────────────────────────────────────

  /** Runs a list of statements. The value is what the code returns, or null when it goes on. */
  private block(list: Node[], env: Env, mod: Mod): V | null {
    for (const n of list) {
      if (n?.type === 'FunctionDeclaration' && n.id) env.vars.set(n.id.name, { k: 'fn', node: n, env, mod });
    }
    for (const n of list) {
      const r = this.statement(n, env, mod);
      if (r) return r;
    }
    return null;
  }

  private statement(n: Node, env: Env, mod: Mod): V | null {
    this.work += 1;
    if (this.work > LIMIT) { this.unread.add('It is too long to read'); return UNKNOWN; }
    switch (n?.type) {
      case 'ExpressionStatement': this.eval(n.expression, env, mod); return null;
      case 'VariableDeclaration':
        for (const d of n.declarations) {
          let v = d.init ? this.eval(d.init, env, mod) : lit(undefined);
          if (v.k === 'loc' && d.id.type === 'Identifier' && !v.named) v = { ...v, base: words(d.id.name), named: true };
          this.bind(d.id, v, env, mod);
        }
        return null;
      case 'ClassDeclaration': env.vars.set(n.id.name, { k: 'cls', cls: this.classOf(n, env, mod) }); return null;
      case 'ReturnStatement': return n.argument ? this.eval(n.argument, env, mod) : lit(undefined);
      case 'BlockStatement': return this.block(n.body, new Env(env), mod);
      case 'IfStatement': {
        const known = this.truth(this.eval(n.test, env, mod));
        if (known !== null) return known ? this.statement(n.consequent, env, mod) : n.alternate ? this.statement(n.alternate, env, mod) : null;
        const before = this.steps.length;
        const a = this.statement(n.consequent, new Env(env), mod);
        const b = n.alternate ? this.statement(n.alternate, new Env(env), mod) : null;
        if (this.steps.length > before) this.unread.add('Some steps depend on a condition');
        return n.alternate && a && b ? a : null;
      }
      case 'ForOfStatement': case 'ForInStatement': {
        const over = this.eval(n.right, env, mod);
        const target = n.left.type === 'VariableDeclaration' ? n.left.declarations[0].id : n.left;
        const items = n.type === 'ForInStatement' ? (over.k === 'rec' ? [...over.props.keys()].map(lit) : null) : over.k === 'arr' ? over.items : null;
        for (const item of items?.slice(0, 100) ?? [this.blank(target, mod)]) {
          const inner = new Env(env);
          this.bind(target, item, inner, mod);
          const r = this.statement(n.body, inner, mod);
          if (r) return r;
        }
        return null;
      }
      case 'ForStatement': case 'WhileStatement': case 'DoWhileStatement': {
        const inner = new Env(env);
        if (n.init?.type === 'VariableDeclaration') for (const d of n.init.declarations) this.bind(d.id, this.blank(d.id, mod), inner, mod);
        const before = this.steps.length;
        this.statement(n.body, inner, mod);
        if (this.steps.length > before) this.unread.add('Some steps are repeated in a loop');
        return null;
      }
      case 'TryStatement': return this.statement(n.block, env, mod) ?? (n.finalizer ? this.statement(n.finalizer, env, mod) : null);
      case 'SwitchStatement': {
        const value = this.eval(n.discriminant, env, mod);
        const at = value.k === 'lit' ? n.cases.findIndex((c: Node) => { const t = c.test && this.eval(c.test, env, mod); return t?.k === 'lit' && t.v === value.v; }) : -1;
        const start = at >= 0 ? at : value.k === 'lit' ? n.cases.findIndex((c: Node) => !c.test) : 0;
        if (start < 0) return null;
        if (value.k !== 'lit') this.unread.add('Some steps depend on a condition');
        for (const c of n.cases.slice(start)) {
          const r = this.block(c.consequent.filter((x: Node) => x.type !== 'BreakStatement'), new Env(env), mod);
          if (r) return r;
          if (value.k === 'lit' && c.consequent.some((x: Node) => x.type === 'BreakStatement')) return null;
        }
        return null;
      }
      case 'TSEnumDeclaration': {
        let next = 0;
        const props = new Map<string, V>();
        for (const m of n.body?.members ?? n.members ?? []) {
          const v = m.initializer ? this.eval(m.initializer, env, mod) : lit(next);
          if (v.k === 'lit' && typeof v.v === 'number') next = v.v + 1;
          props.set(m.id.name ?? m.id.value, v);
        }
        env.vars.set(n.id.name, { k: 'rec', props });
        return null;
      }
      case 'LabeledStatement': return this.statement(n.body, env, mod);
      default: return null;
    }
  }

  private bind(p: Node, v: V, env: Env, mod: Mod) {
    switch (p?.type) {
      case 'Identifier': env.vars.set(p.name, v); break;
      case 'AssignmentPattern': this.bind(p.left, v.k === 'lit' && v.v === undefined ? this.eval(p.right, env, mod) : v, env, mod); break;
      case 'ObjectPattern': {
        const taken = new Set<string>();
        for (const x of p.properties) {
          if (x.type === 'RestElement') { this.bind(x.argument, v.k === 'rec' ? { k: 'rec', props: new Map([...v.props].filter(([k]) => !taken.has(k))) } : UNKNOWN, env, mod); continue; }
          const key = x.key.name ?? String(x.key.value);
          taken.add(key);
          this.bind(x.value, this.member(v, key, key), env, mod);
        }
        break;
      }
      case 'ArrayPattern':
        p.elements.forEach((x: Node, i: number) => {
          if (x?.type === 'RestElement') this.bind(x.argument, v.k === 'arr' ? { k: 'arr', items: v.items.slice(i) } : UNKNOWN, env, mod);
          else if (x) this.bind(x, v.k === 'arr' ? v.items[i] ?? lit(undefined) : this.blank(x, mod), env, mod);
        });
        break;
      case 'TSParameterProperty': this.bind(p.parameter, v, env, mod); break;
      default:
    }
  }

  /** A value we know nothing about but its name, or a page when the code says it is one. */
  private blank(p: Node, mod: Mod): V {
    const id = p?.type === 'TSParameterProperty' ? p.parameter : p;
    if (id?.type === 'AssignmentPattern') return lit(undefined);
    const type = id?.typeAnnotation?.typeAnnotation?.typeName?.name ?? '';
    const name = id?.name ?? (id ? mod.code.slice(id.start, id.end) : '');
    if (type === 'Page' || (!type && name === 'page')) return { k: 'page' };
    if (type === 'APIRequestContext' || (!type && name === 'request')) return { k: 'request' };
    if (type === 'BrowserContext' || (!type && name === 'context')) return { k: 'context' };
    if (type) {
      const v = this.lookup(type, mod.env, mod);
      if (v.k === 'cls' && this.depth < 6) return this.create(v.cls, this.guess(v.cls));
    }
    return { k: '?', source: short(name, 40) };
  }

  // ── Classes ──────────────────────────────────────────────────────────────

  private classOf(n: Node, env: Env, mod: Mod): Cls {
    const key = `${mod.file}:${n.start}`;
    const known = this.classes.get(key);
    if (known) return known;
    const base = n.superClass ? this.eval(n.superClass, env, mod) : null;
    const cls: Cls = { name: n.id?.name ?? 'Page', node: n, env, mod, parent: base?.k === 'cls' ? base.cls : null };
    this.classes.set(key, cls);
    return cls;
  }

  private constructorOf(cls: Cls): { node: Node; owner: Cls } | null {
    for (let c: Cls | null = cls; c; c = c.parent) {
      const m = c.node.body.body.find((x: Node) => x.kind === 'constructor' && x.value?.body);
      if (m) return { node: m.value, owner: c };
    }
    return null;
  }

  private guess(cls: Cls): V[] {
    const c = this.constructorOf(cls);
    this.depth += 1;
    const args = (c?.node.params ?? []).map((p: Node, i: number) => { const v = this.blank(p, c!.owner.mod); return v.k === '?' && i === 0 && !(p.parameter ?? p).typeAnnotation ? { k: 'page' } as V : v; });
    this.depth -= 1;
    return args;
  }

  private create(cls: Cls, args: V[]): V {
    if (this.depth > 14) return UNKNOWN;
    const self: V = { k: 'obj', cls, fields: new Map() };
    this.depth += 1;
    this.construct(cls, self, args);
    this.depth -= 1;
    return self;
  }

  private construct(cls: Cls, self: V & { k: 'obj' }, args: V[]) {
    const own = cls.node.body.body.find((x: Node) => x.kind === 'constructor' && x.value?.body)?.value;
    const env = new Env(cls.env, self, cls);
    const fields = () => {
      own?.params.forEach((p: Node, i: number) => { if (p.type === 'TSParameterProperty') { const id = p.parameter.left ?? p.parameter; self.fields.set(id.name, env.vars.get(id.name) ?? args[i] ?? UNKNOWN); } });
      for (const m of cls.node.body.body) {
        const key = m.key?.name;
        if (m.type === 'PropertyDefinition' && !m.static && key && m.value) self.fields.set(key, this.owned(this.eval(m.value, env, cls.mod), cls, key));
      }
    };
    own?.params.forEach((p: Node, i: number) => this.bind(p, args[i] ?? lit(undefined), env, cls.mod));
    if (!own) {
      if (cls.parent) this.construct(cls.parent, self, args);
      fields();
      return;
    }
    if (!cls.parent) fields();
    env.vars.set('super()', { k: 'native', call: (given) => { if (cls.parent) { this.construct(cls.parent, self, given); fields(); } return UNKNOWN; } });
    this.block(own.body.body, env, cls.mod);
  }

  /** A locator kept in a page object is known by the name it has there. */
  private owned(v: V, cls: Cls, name: string): V {
    return v.k === 'loc' && !v.ref ? { ...v, ref: `${cls.name}.${name}`, ...(v.named ? {} : { base: words(name), named: true }) } : v;
  }

  // ── Expressions ──────────────────────────────────────────────────────────

  private isFunction = (n: Node) => n?.type === 'ArrowFunctionExpression' || n?.type === 'FunctionExpression' || n?.type === 'FunctionDeclaration';

  private lookup(name: string, env: Env, mod: Mod): V {
    const at = env.find(name);
    if (at) return at.vars.get(name)!;
    const i = mod.imports.get(name);
    if (i) return this.imported(i.from, i.name, mod);
    // Used before its line was reached, as in two files that import each other
    const later = mod.body.map((n) => n.declaration ?? n).find((n) => n.type === 'ClassDeclaration' && n.id?.name === name);
    if (later) return { k: 'cls', cls: this.classOf(later, mod.env, mod) };
    return { k: '?', source: name };
  }

  private truth(v: V): boolean | null {
    if (v.k === 'lit') return Boolean(v.v);
    return v.k === '?' || v.k === 'env' || v.k === 'status' ? null : true;
  }

  private eval(n: Node, env: Env, mod: Mod): V {
    this.work += 1;
    const source = (): V => ({ k: '?', source: n ? short(mod.code.slice(n.start, n.end), 60) : '' });
    if (!n || this.work > LIMIT) return source();
    switch (n.type) {
      case 'Literal': return n.regex ? { k: 're', v: `/${n.regex.pattern}/${n.regex.flags}` } : lit(typeof n.value === 'bigint' ? Number(n.value) : n.value);
      case 'TemplateLiteral': {
        const parts = n.expressions.map((x: Node) => this.eval(x, env, mod));
        return lit(n.quasis.map((q: Node, i: number) => (q.value.cooked ?? q.value.raw) + (i < parts.length ? this.inText(parts[i]) : '')).join(''));
      }
      case 'Identifier': return n.name === 'undefined' ? lit(undefined) : this.lookup(n.name, env, mod);
      case 'ThisExpression': return env.this ?? UNKNOWN;
      case 'AwaitExpression': case 'TSAsExpression': case 'TSNonNullExpression': case 'TSSatisfiesExpression': case 'TSTypeAssertion': case 'ParenthesizedExpression': case 'ChainExpression': case 'TSInstantiationExpression': case 'YieldExpression':
        return this.eval(n.expression ?? n.argument, env, mod);
      case 'ArrowFunctionExpression': case 'FunctionExpression': return { k: 'fn', node: n, env, mod, self: n.type === 'ArrowFunctionExpression' ? env.this : undefined, owner: env.in };
      case 'ClassExpression': return { k: 'cls', cls: this.classOf(n, env, mod) };
      case 'ObjectExpression': {
        const props = new Map<string, V>();
        for (const p of n.properties) {
          if (p.type === 'SpreadElement') { const v = this.eval(p.argument, env, mod); if (v.k === 'rec') v.props.forEach((x, k) => props.set(k, x)); continue; }
          const key = p.computed ? this.eval(p.key, env, mod) : lit(p.key.name ?? String(p.key.value));
          if (key.k !== 'lit') continue;
          const v = this.eval(p.value, env, mod);
          props.set(String(key.v), v);
          // { password: 'x1!' } in test data. A plain word there is more likely a label.
          if (v.k === 'lit' && typeof v.v === 'string' && v.v.length >= 4 && isSecretName(String(key.v)) && !/^[\p{L}\s:*]+$/u.test(v.v)) this.hidden.add(v.v);
        }
        return { k: 'rec', props };
      }
      case 'ArrayExpression': return { k: 'arr', items: this.list(n.elements, env, mod) };
      case 'MemberExpression': {
        if (n.object.type === 'Super') return this.member(env.this ?? UNKNOWN, n.property.name, '', env.in?.parent ?? undefined);
        const object = this.eval(n.object, env, mod);
        const key = n.computed ? this.eval(n.property, env, mod) : lit(n.property.name);
        return key.k === 'lit' ? this.member(object, String(key.v), short(mod.code.slice(n.start, n.end), 60)) : source();
      }
      case 'NewExpression': {
        const cls = this.eval(n.callee, env, mod);
        const args = this.list(n.arguments, env, mod);
        if (cls.k === 'cls') return this.create(cls.cls, args);
        if (cls.k === '?' && cls.outside && args.some((a) => this.isPageLike(a))) return { k: '?', source: cls.source, outside: cls.outside };
        return source();
      }
      case 'CallExpression': return this.callExpression(n, env, mod);
      case 'AssignmentExpression': {
        const v = this.eval(n.right, env, mod);
        if (n.operator !== '=') return source();
        if (n.left.type === 'Identifier') {
          (env.find(n.left.name) ?? env).vars.set(n.left.name, v);
        } else if (n.left.type === 'MemberExpression' && !n.left.computed) {
          const target = this.eval(n.left.object, env, mod);
          if (target.k === 'obj') target.fields.set(n.left.property.name, this.owned(v, env.in ?? target.cls, n.left.property.name));
          else if (target.k === 'rec') target.props.set(n.left.property.name, v);
        } else this.bind(n.left, v, env, mod);
        return v;
      }
      case 'LogicalExpression': {
        const left = this.eval(n.left, env, mod);
        if (left.k === 'env' && n.operator !== '&&') return left;
        const known = n.operator === '??' ? (left.k === 'lit' ? left.v != null : left.k === '?' ? null : true) : this.truth(left);
        if (known === null) return n.operator === '&&' ? this.eval(n.right, env, mod) : left;
        return (n.operator === '&&') === known ? this.eval(n.right, env, mod) : left;
      }
      case 'ConditionalExpression': {
        const known = this.truth(this.eval(n.test, env, mod));
        return known === null ? source() : this.eval(known ? n.consequent : n.alternate, env, mod);
      }
      case 'BinaryExpression': {
        const [a, b] = [this.eval(n.left, env, mod), this.eval(n.right, env, mod)];
        if (n.operator === '+' && (a.k !== '?' || b.k !== '?')) return a.k === 'lit' && b.k === 'lit' ? lit((a.v as any) + (b.v as any)) : lit(this.inText(a) + this.inText(b));
        if (a.k !== 'lit' || b.k !== 'lit') return source();
        if (/^===?$/.test(n.operator)) return lit(a.v === b.v);
        if (/^!==?$/.test(n.operator)) return lit(a.v !== b.v);
        return source();
      }
      case 'UnaryExpression': {
        const v = this.eval(n.argument, env, mod);
        if (n.operator === '!') { const t = this.truth(v); return t === null ? source() : lit(!t); }
        return n.operator === '-' && v.k === 'lit' && typeof v.v === 'number' ? lit(-v.v) : source();
      }
      case 'SequenceExpression': return n.expressions.map((x: Node) => this.eval(x, env, mod)).pop();
      default: return source();
    }
  }

  private list(nodes: Node[], env: Env, mod: Mod): V[] {
    return nodes.flatMap((x) => {
      if (x?.type !== 'SpreadElement') return [x ? this.eval(x, env, mod) : lit(undefined)];
      const v = this.eval(x.argument, env, mod);
      return v.k === 'arr' ? v.items : [];
    });
  }

  private member(object: V, name: string, source: string, from?: Cls): V {
    switch (object.k) {
      case 'obj': {
        const field = from ? undefined : object.fields.get(name);
        if (field) return field;
        for (let c: Cls | null = from ?? object.cls; c; c = c.parent) {
          const m = c.node.body.body.find((x: Node) => x.type === 'MethodDefinition' && x.key?.name === name && x.value?.body && !x.static && x.kind !== 'set');
          if (!m) continue;
          const fn: V = { k: 'fn', node: { ...m.value, method: name }, env: new Env(c.env, object, c), mod: c.mod, self: object, owner: c };
          return m.kind === 'get' ? this.call(fn, []) : fn;
        }
        return { k: '?', source };
      }
      case 'cls':
        for (let c: Cls | null = object.cls; c; c = c.parent) {
          const m = c.node.body.body.find((x: Node) => x.static && x.key?.name === name);
          if (m) return m.type === 'MethodDefinition' ? { k: 'fn', node: { ...m.value, method: name }, env: new Env(c.env, object, c), mod: c.mod, self: object, owner: c } : this.eval(m.value, new Env(c.env, object, c), c.mod);
        }
        return { k: '?', source };
      case 'rec': return object.props.get(name) ?? lit(undefined);
      case 'module': return this.exported(object.mod, name) ?? { k: '?', source };
      case 'env-all': return { k: 'env', name };
      case 'arr': return name === 'length' ? lit(object.items.length) : /^\d+$/.test(name) ? object.items[Number(name)] ?? lit(undefined) : { k: '?', source };
      case 'page': return name === 'request' ? { k: 'request' } : name === 'keyboard' ? { k: 'keyboard' } : { k: '?', source };
      case 'assert': return name === 'not' ? { ...object, not: !object.not } : object;
      case 'test': return { ...object, path: [...object.path, name] };
      case 'expect': return object;
      case '?':
        if (object.source === 'process' && name === 'env') return { k: 'env-all' };
        return { k: '?', source, outside: object.outside };
      default: return { k: '?', source };
    }
  }

  private isPageLike = (v: V) => ['page', 'loc', 'request', 'context', 'obj'].includes(v.k);

  private call(fn: V, args: V[]): V {
    if (fn.k === 'native') return fn.call(args);
    if (fn.k === 'use') { fn.take(args[0] ?? lit(undefined)); return UNKNOWN; }
    if (fn.k !== 'fn' || !fn.node.body) return UNKNOWN;
    if (this.depth > 14) { this.unread.add('Its functions call each other too deeply to read'); return UNKNOWN; }
    this.depth += 1;
    const env = new Env(fn.env, fn.self, fn.owner);
    fn.node.params.forEach((p: Node, i: number) => (p.type === 'RestElement' ? this.bind(p.argument, { k: 'arr', items: args.slice(i) }, env, fn.mod) : this.bind(p, args[i] ?? lit(undefined), env, fn.mod)));
    let result = fn.node.body.type === 'BlockStatement' ? this.block(fn.node.body.body, env, fn.mod) ?? lit(undefined) : this.eval(fn.node.body, env, fn.mod);
    if (result.k === 'loc' && fn.node.method && fn.owner) {
      result = result.ref ? result : { ...result, ref: `${fn.owner.name}.${fn.node.method}`, ...(result.named ? {} : { base: words(fn.node.method).replace(/^get /, ''), named: true }) };
    }
    this.depth -= 1;
    return result;
  }

  private callExpression(n: Node, env: Env, mod: Mod): V {
    const callee = n.callee.type === 'ChainExpression' ? n.callee.expression : n.callee;
    const at = (() => {
      const pos = callee.type === 'MemberExpression' ? callee.property.start : callee.start;
      let lo = 0; let hi = mod.lines.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (mod.lines[mid] <= pos) lo = mid; else hi = mid - 1; }
      return { line: lo + 1, column: pos - mod.lines[lo] + 1 };
    })();
    const place = `${mod.file}:${at.line}:${at.column}`;
    const source = short(mod.code.slice(n.start, n.end), 60);
    const args = () => this.list(n.arguments, env, mod);

    if (callee.type === 'Super') return this.call(this.lookup('super()', env, mod), args());
    if (callee.type === 'MemberExpression' && callee.object.type !== 'Super') {
      const object = this.eval(callee.object, env, mod);
      const key = callee.computed ? this.eval(callee.property, env, mod) : lit(callee.property.name);
      const name = key.k === 'lit' ? String(key.v) : '';
      if (object.k === 'test') return this.testCall({ ...object, path: [...object.path, name] }, n, env, mod);
      if (object.k === 'assert') { this.check(object, name, args(), place); return UNKNOWN; }
      if (object.k === 'expect') return name === 'extend' || name === 'configure' ? object : this.expectCall(n, env, mod);
      const typed = n.arguments.map((x: Node) => words(mod.code.slice(x.start, x.end))).join(' ');
      const known = this.builtin(object, name, args, place, source, env.in, typed);
      if (known) return known;
      return this.follow(this.member(object, name, short(mod.code.slice(callee.start, callee.end), 60)), args(), source);
    }
    if (callee.type === 'Identifier' && callee.name === 'require') { const [from] = args(); return from?.k === 'lit' ? this.imported(String(from.v), '*', mod) : UNKNOWN; }
    const fn = this.eval(callee, env, mod);
    if (fn.k === 'test') return this.testCall(fn, n, env, mod);
    if (fn.k === 'expect') return this.expectCall(n, env, mod);
    return this.follow(fn, args(), source);
  }

  private follow(fn: V, args: V[], source: string): V {
    if (fn.k === 'fn' || fn.k === 'native' || fn.k === 'use') return this.call(fn, args);
    const name = source.replace(/\(.*$/s, '').replace(/^await /, '');
    if (!this.muted && fn.k === '?' && (fn.outside || args.some(this.isPageLike)) && !/^(console|Object|JSON|Math)\b/.test(name)) this.unread.add(fn.outside ? `Uses ${name}() from ${fn.outside}` : `Uses ${name}(), which could not be found`);
    // Something like report.step('Pay', async () => { … }) still runs the code it is given
    for (const a of args) if (a.k === 'fn') this.call(a, (a.node.params ?? []).map((p: Node) => this.blank(p, a.mod)));
    return { k: '?', source, outside: fn.k === '?' ? fn.outside : undefined };
  }

  private expectCall(n: Node, env: Env, mod: Mod): V {
    const first = n.arguments[0];
    let subject = this.eval(first, env, mod);
    if (subject.k === 'fn') subject = this.call(subject, []);
    return { k: 'assert', subject, source: first ? short(mod.code.slice(first.start, first.end).replace(/^await /, ''), 60) : '', not: false };
  }

  private testCall(t: V & { k: 'test' }, n: Node, env: Env, mod: Mod): V {
    const [kind = ''] = t.path;
    const last = t.path[t.path.length - 1] ?? '';
    const base: V = { k: 'test', levels: t.levels, path: [] };
    if (kind === 'extend') {
      const level: Fixtures = new Map();
      const given = n.arguments[0]?.type === 'Identifier' ? null : n.arguments[0];
      for (const p of given?.properties ?? []) {
        if (p.type !== 'Property' || !p.key.name) continue;
        const list = p.value.type === 'ArrayExpression' && p.value.elements.length === 2 && p.value.elements[1]?.type === 'ObjectExpression';
        level.set(p.key.name, { value: list ? p.value.elements[0] : p.value, env, mod, auto: list && /auto:\s*true/.test(mod.code.slice(p.value.elements[1].start, p.value.elements[1].end)) });
      }
      return { ...base, levels: [...t.levels, level] };
    }
    if (kind === 'step') {
      const fn = this.eval(n.arguments[1], env, mod);
      return fn.k === 'fn' ? this.call(fn, []) : UNKNOWN;
    }
    const args = this.list(n.arguments, env, mod);
    const fn = args[args.length - 1];
    if (kind === 'describe') {
      if (last === 'configure' || fn?.k !== 'fn') return UNKNOWN;
      this.groups = [...this.groups, { hooks: [] }];
      this.call(fn, []);
      this.groups = this.groups.slice(0, -1);
      return UNKNOWN;
    }
    if (kind === 'beforeEach' || kind === 'beforeAll') {
      if (fn) this.groups[this.groups.length - 1]?.hooks.push({ fn, test: base });
      return UNKNOWN;
    }
    if ((!kind || ['only', 'skip', 'fixme', 'fail', 'slow'].includes(kind)) && args.length > 1 && fn?.k === 'fn') {
      let line = 1;
      const pos = n.callee.type === 'MemberExpression' ? n.callee.property.start : n.callee.start;
      while (line < mod.lines.length && mod.lines[line] <= pos) line += 1;
      this.registered.push({ file: mod.file, line, title: this.inText(args[0]), fn, test: base, groups: this.groups });
    }
    return UNKNOWN;
  }

  // ── Playwright ───────────────────────────────────────────────────────────

  /** A value inside a sentence or a longer text. */
  private inText(v: V): string {
    if (v.k === 'lit') return String(v.v);
    if (v.k === 're') return v.v;
    return v.k === 'env' ? `‹${v.name}›` : v.k === '?' ? `‹${v.source}›` : '‹…›';
  }

  /** A value on its own: quoted when it is known, so that a password can be told from the name of a setting. */
  private shown(v: V | undefined): string {
    if (!v) return '';
    if (v.k === 'lit') return typeof v.v === 'string' ? JSON.stringify(v.v) : String(v.v);
    if (v.k === 're') return v.v;
    if (v.k === 'env') return `the setting ${v.name}`;
    if (v.k === 'arr') return v.items.map((x) => this.shown(x)).join(', ');
    if (v.k === 'rec') { const first = [...v.props.values()][0]; return first ? this.shown(first) : 'data'; }
    return v.k === '?' && v.source ? `‹${v.source}›` : 'a value';
  }

  private push(step: Omit<Step, 'route'> & { route?: string }) {
    if (this.muted) return;
    const full = { ...step, route: step.route ?? '' };
    if (full.secret && full.value?.startsWith('"')) { const v = JSON.parse(full.value) as string; if (v.length >= 4 && !/^(password|secret|token)$/i.test(v) && !v.includes('‹')) this.hidden.add(v); }
    this.byPlace.set(full.at, full);
    this.steps.push(full);
  }

  private phrase = (l: Loc) => `${l.base}${l.more}`;

  private find(name: string, args: V[], parent: Loc | null): Loc {
    const first = args[0] ?? UNKNOWN;
    const options = args[1]?.k === 'rec' ? args[1].props : new Map<string, V>();
    const inner = [first.k === 'lit' ? quote(this.inText(first)) : first.k === 'loc' ? `page.${first.code}` : this.inText(first)];
    const code = (v: V) => (v.k === 'lit' && typeof v.v === 'string' ? quote(v.v) : v.k === 'loc' ? `page.${v.code}` : this.inText(v));
    if (options.size) inner.push(`{ ${[...options].map(([k, v]) => `${k}: ${code(v)}`).join(', ')} }`);
    const text = this.inText(first).replace(/^\/(.*)\/\w*$/, '$1').replace(/^\^|\$$/g, '');
    const title = options.get('name');
    let [base, named, type, tier]: [string, boolean, string, ReadLocator['tier']] = [`"${text}"`, true, 'element', 'semantic-css'];
    if (name === 'getByRole') {
      const label = title ? this.inText(title).replace(/^\/(.*)\/\w*$/, '$1').replace(/^\^|\$$/g, '') : '';
      [base, named, type, tier] = [label ? `"${label}" ${ROLE_WORD[text] ?? text}` : text, Boolean(label), text, 'role'];
    } else if (name === 'getByLabel') [base, type, tier] = [`"${text}" field`, 'textbox', 'label'];
    else if (name === 'getByPlaceholder') [base, type, tier] = [`"${text}" field`, 'textbox', 'placeholder'];
    else if (name === 'getByTestId') [named, tier] = [false, 'data-testid'];
    else if (name === 'getByText') base = `"${text}" text`;
    else if (name === 'locator' || name === 'frameLocator') [base, named] = [`"${text}" element`, false];
    // "Add to cart" of which product? Only worth saying when the parent is one of several
    const more = parent?.more ? ` in the ${this.phrase(parent)}` : '';
    return { k: 'loc', code: `${parent ? `${parent.code}.` : ''}${name}(${inner.join(', ')})`, base, more, named, type, tier, ref: '' };
  }

  private builtin(object: V, name: string, args: () => V[], at: string, source: string, owner?: Cls, typed = ''): V | null {
    if (object.k === 'loc') {
      if (FINDERS.has(name)) return this.find(name, args(), object);
      if (['first', 'last', 'nth', 'filter', 'and', 'or', 'contentFrame', 'owner', 'describe'].includes(name)) {
        const given = args();
        const inside = given.map((v) => (v.k === 'rec' ? `{ ${[...v.props].map(([k, x]) => `${k}: ${x.k === 'loc' ? `page.${x.code}` : x.k === 'lit' && typeof x.v === 'string' ? quote(x.v) : this.inText(x)}`).join(', ')} }` : v.k === 'loc' ? `page.${v.code}` : v.k === 'lit' && typeof v.v === 'string' ? quote(v.v) : this.inText(v))).join(', ');
        const filter = given[0]?.k === 'rec' ? given[0].props : null;
        const has = filter?.get('hasText') ?? filter?.get('has');
        const more = name === 'first' ? ' (first one)' : name === 'last' ? ' (last one)' : name === 'nth' ? ` (number ${given[0]?.k === 'lit' ? Number(given[0].v) + 1 : this.inText(given[0] ?? UNKNOWN)})`
          : has ? ` with ${has.k === 'loc' ? `the ${this.phrase(has)}` : this.shown(has)}` : '';
        return { ...object, code: `${object.code}.${name}(${inside})`, more: object.more + more, ref: '' };
      }
      const label = `the ${this.phrase(object)}`;
      this.see(object, at, owner);
      const secret = SECRET.test(`${object.base} ${object.code} ${object.ref} ${typed}`);
      if (ACTIONS[name]) { args(); this.push({ check: false, before: ACTIONS[name][0].replace(/the $/, '') + label, after: '', secret: false, at, loc: object }); if (/click|tap/i.test(name)) this.route = ''; return UNKNOWN; }
      if (WITH_VALUE[name]) { this.push({ check: false, before: WITH_VALUE[name][0], value: this.shown(args()[0]), after: WITH_VALUE[name][1].replace(/the $/, '') + label, secret, at, loc: object }); return UNKNOWN; }
      if (name === 'waitFor') return UNKNOWN;
      if (name === 'all') { args(); return { k: 'arr', items: [object] }; }
      args();
      return { k: '?', source: `${name} of ${label}` };
    }
    if (object.k === 'page') {
      if (FINDERS.has(name)) return this.find(name, args(), null);
      if (ACTIONS[name] || WITH_VALUE[name]) {
        const [selector, ...rest] = args();
        const loc = this.find('locator', [selector ?? UNKNOWN], null);
        return this.builtin(loc, name, () => rest, at, source, owner, typed);
      }
      const given = args();
      const say = (before: string, value?: string, route?: string) => { this.push({ check: false, before, value, after: '', secret: false, at, route }); return UNKNOWN; };
      switch (name) {
        case 'goto': {
          const url = this.inText(given[0] ?? UNKNOWN).replace(/^https?:\/\/[^/]+(?=\/|$)/, '').replace(/^‹[^›]*(url|URL|host|HOST)[^›]*›/, '') || '/';
          this.route = url.replace(/[?#].*$/, '').replace(/‹[^›]*›/g, ':id') || '/';
          if (!this.route.startsWith('/')) this.route = this.route === ':id' ? '' : `/${this.route}`;
          return say(`Open ${url}`, undefined, this.route);
        }
        case 'reload': return say('Reload the page');
        case 'goBack': return say('Go back to the previous page');
        case 'goForward': return say('Go forward to the next page');
        case 'waitForURL': return say('Wait for the address ', this.shown(given[0]));
        case 'setViewportSize': return say('Change the size of the window');
        case 'route': return say('Replace the answer of ', this.shown(given[0]));
        case 'evaluate': return say('Run a script in the page');
        case 'context': return { k: 'context' };
        case 'mainFrame': case 'frame': return { k: 'page' };
        case 'waitForEvent': return given[0]?.k === 'lit' && given[0].v === 'popup' ? { k: 'page' } : { k: '?', source };
        default: return { k: '?', source: name === 'url' ? 'the address' : name === 'title' ? 'the title of the page' : source };
      }
    }
    if (object.k === 'keyboard') {
      if (name === 'press' || name === 'type' || name === 'insertText') this.push({ check: false, before: name === 'press' ? 'Press ' : 'Type ', value: this.shown(args()[0]), after: '', secret: false, at });
      return UNKNOWN;
    }
    if (object.k === 'context' || object.k === 'browser') {
      if (name === 'newPage') return { k: 'page' };
      if (name === 'newContext') return { k: 'context' };
      args();
      return UNKNOWN;
    }
    if (object.k === 'request') {
      if (name === 'dispose' || name === 'storageState') return UNKNOWN;
      const given = args();
      const what = `${name === 'fetch' ? 'a request to' : name.toUpperCase()} ${this.inText(given[0] ?? UNKNOWN)}`;
      this.push({ check: false, before: `Send ${what}`, after: '', secret: false, at });
      return { k: 'response', what };
    }
    if (object.k === 'response') {
      if (name === 'status') return { k: 'status', what: object.what };
      return { k: '?', source: `the answer of ${object.what}` };
    }
    if (object.k === 'arr' && /^(forEach|map|filter|flatMap|entries|values)$/.test(name)) {
      if (name === 'entries') return { k: 'arr', items: object.items.map((x, i): V => ({ k: 'arr', items: [lit(i), x] })) };
      if (name === 'values') return object;
      const [fn] = args();
      const results = object.items.slice(0, 100).map((x, i) => this.call(fn ?? UNKNOWN, [x, lit(i), object]));
      return name === 'filter' ? { k: 'arr', items: object.items.filter((_, i) => this.truth(results[i] ?? UNKNOWN) !== false) } : { k: 'arr', items: results };
    }
    if (object.k === '?' && object.source === 'Object' && /^(entries|keys|values)$/.test(name)) {
      const [o] = args();
      if (o?.k !== 'rec') return UNKNOWN;
      return { k: 'arr', items: [...o.props].map(([key, v]): V => (name === 'keys' ? lit(key) : name === 'values' ? v : { k: 'arr', items: [lit(key), v] })) };
    }
    if (object.k === '?' && object.source === 'Promise') {
      const [list] = args();
      return list?.k === 'arr' ? list : UNKNOWN;
    }
    if (object.k === 'lit' && typeof object.v === 'string' && /^(trim|toLowerCase|toUpperCase|toString)$/.test(name)) return lit((object.v[name as 'trim'])());
    if (object.k === 'env') { args(); return object; }
    return null;
  }

  /** Remembers a locator that is written in a test or helper and not in a page object. */
  private see(loc: Loc, at: string, owner?: Cls) {
    if (this.muted || loc.ref || owner) return;
    const file = this.name(at.replace(/:\d+:\d+$/, ''));
    const key = `${this.route}|${loc.code}`;
    if (!this.seenLocators.has(key)) this.seenLocators.set(key, { loc, owner: file, route: this.route });
  }

  private check(a: V & { k: 'assert' }, matcher: string, args: V[], at: string) {
    const { subject, not } = a;
    const v = this.shown(args[0]);
    const is = not ? 'is not' : 'is';
    const does = (yes: string, no: string) => (not ? `does not ${no}` : yes);
    if (subject.k === 'loc') this.see(subject, at);
    const what = subject.k === 'loc' ? `The ${this.phrase(subject)}` : subject.k === 'page' ? 'The page' : subject.k === 'response' ? `The answer of ${subject.what}` : subject.k === '?' && subject.source ? upper(subject.source) : upper(a.source);
    const plain: Record<string, string> = {
      toBeVisible: `${is} visible`, toBeHidden: `${not ? 'is' : 'is not'} visible`, toBeEnabled: `${is} enabled`, toBeDisabled: `${is} disabled`, toBeChecked: `${is} ticked`, toBeEmpty: `${is} empty`,
      toBeEditable: `${is} editable`, toBeFocused: `${is} focused`, toBeAttached: `${not ? 'is not' : 'is'} on the page`, toBeInViewport: `${is} on the screen`, toBeOK: `${is} successful`,
      toBeTruthy: `${is} true`, toBeFalsy: `${not ? 'is' : 'is not'} true`, toBeDefined: `${is} there`, toBeNull: `${is} empty`, toBeUndefined: `${is} missing`,
      toHaveScreenshot: 'looks the same as the saved picture', toMatchSnapshot: 'is the same as the saved copy', toMatchAriaSnapshot: 'has the same structure as the saved one',
    };
    const withValue: Record<string, string> = {
      toHaveText: does('shows ', 'show '), toContainText: does('contains ', 'contain '), toHaveValue: does('has the value ', 'have the value '), toHaveTitle: does('has the title ', 'have the title '),
      toHaveAccessibleName: does('has the name ', 'have the name '), toHaveClass: does('has the style ', 'have the style '), toHaveId: does('has the id ', 'have the id '), toHaveRole: does('has the role ', 'have the role '),
      toBe: `${is} `, toEqual: `${is} `, toStrictEqual: `${is} `, toMatchObject: does('contains ', 'contain '), toContain: does('contains ', 'contain '), toMatch: does('matches ', 'match '),
      toBeGreaterThan: `${is} more than `, toBeGreaterThanOrEqual: `${is} at least `, toBeLessThan: `${is} less than `, toBeLessThanOrEqual: `${is} at most `, toHaveLength: does('has a length of ', 'have a length of '),
    };
    let text: string;
    if (matcher === 'toHaveURL') text = `The address ${args[0]?.k === 're' ? does('matches', 'match') : is} ${v}`;
    else if (matcher === 'toHaveCount') text = `The number of "${subject.k === 'loc' ? this.phrase(subject).replace(/"/g, '') : 'items'}" ${is} ${v}`;
    else if (matcher === 'toHaveAttribute' || matcher === 'toHaveCSS') text = `${what} ${does('has', 'have')} ${this.inText(args[0] ?? UNKNOWN)}${args[1] ? ` ${this.shown(args[1])}` : ''}`;
    else if (subject.k === 'status') text = `${subject.what} ${does('returns', 'return')} ${v}`;
    else if (plain[matcher]) text = `${what} ${plain[matcher]}`;
    else text = `${what} ${withValue[matcher] ?? `${not ? 'not ' : ''}${words(matcher)} `}${v}`;
    this.push({ check: true, before: text.trim(), after: '', secret: false, at, loc: subject.k === 'loc' ? subject : undefined });
  }
}

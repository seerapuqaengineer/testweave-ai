/** Writes the project as pytest with Playwright for Python. */
import {
  envExample, methodWords, pascal, readme, snake, usedActions, valueParts, wordsOf, workflow,
  type Call, type Field, type FieldAction, type FrameworkModel, type PageModel, type TestModel,
} from './model';

// JSON escapes are valid in a Python string, except for characters outside the basic plane, which are written as they are
const str = (v: string) => JSON.stringify(v).replace(/[\u007f\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
const comment = (v: string) => v.replace(/\s+/g, ' ').trim();
const docstring = (v: string) => comment(v).replace(/\\/g, '\\\\').replace(/"/g, "'");

const value = (v: string) => valueParts(v).map((p) => ('env' in p ? `env(${str(p.env)})` : str(p.text))).join(' + ');

function literal(v: unknown): string {
  if (typeof v === 'string') return value(v);
  if (v === true) return 'True';
  if (v === false) return 'False';
  if (v === null || v === undefined) return 'None';
  if (Array.isArray(v)) return `[${v.map(literal).join(', ')}]`;
  if (typeof v === 'object') return `{${Object.entries(v).map(([k, x]) => `${str(k)}: ${literal(x)}`).join(', ')}}`;
  return String(v);
}

const pageVar = (p: PageModel) => `${snake(p.words)}_page`;
const pageClass = (p: PageModel) => `${pascal(p.words)}Page`;
const method = (f: Field, a: FieldAction) => snake(methodWords(f, a));

const BASE_CALL: Record<FieldAction, (el: string) => { args: string; call: string }> = {
  click: (el) => ({ args: '', call: `self.click(${el})` }),
  fill: (el) => ({ args: ', value: str', call: `self.fill(${el}, value)` }),
  select: (el) => ({ args: ', option: str', call: `self.select(${el}, option)` }),
  check: (el) => ({ args: '', call: `self.set_checked(${el}, True)` }),
  uncheck: (el) => ({ args: '', call: `self.set_checked(${el}, False)` }),
  hover: (el) => ({ args: '', call: `self.hover(${el})` }),
  visible: (el) => ({ args: '', call: `self.expect_visible(${el})` }),
  disabled: (el) => ({ args: '', call: `self.expect_disabled(${el})` }),
};

function pageObject(model: FrameworkModel, page: PageModel): string {
  const fields = page.fields.map((f) => `    ${snake(f.words)} = UiElement(\n        name=${str(f.label)},\n        selector=${str(f.selector)},\n${f.fallbacks.length ? `        fallbacks=[${f.fallbacks.map(str).join(', ')}],\n` : ''}    )`);
  const methods = usedActions(model, page).map(({ field, action }) => {
    const { args, call } = BASE_CALL[action](`self.${snake(field.words)}`);
    return `    def ${method(field, action)}(self${args}) -> None:\n        ${call}`;
  });
  return `from pages.base_page import BasePage
from support.healing import UiElement


class ${pageClass(page)}(BasePage):
    """${docstring(`${page.title || page.route} (${page.route})`)}"""

${fields.join('\n')}${methods.length ? `\n\n${methods.join('\n\n')}` : ''}
`;
}

function emitCall(c: Call): string {
  switch (c.kind) {
    case 'field': return `${pageVar(c.page)}.${method(c.field, c.action)}(${c.action === 'fill' || c.action === 'select' ? value(c.value) : ''})`;
    case 'open': return `app.open(${str(c.path)})`;
    case 'press': return `app.press(${str(c.key)})`;
    case 'text': return `app.expect_text(${value(c.value)})`;
    case 'noText': return `app.expect_no_text(${value(c.value)})`;
    case 'url': return `app.expect_url(${str(c.value)})`;
    case 'layout': return `app.expect_good_layout(phone=${c.phone ? 'True' : 'False'})`;
    case 'noErrors': return `app.expect_no_errors(${str(c.site)})`;
    case 'back': return 'app.go_back()';
    case 'api': return `api.expect_status(${str(c.method)}, ${value(c.path)}, ${c.status}${c.body === undefined ? '' : `, body=${literal(c.body)}`}${c.loggedIn ? ', logged_in=True' : ''})`;
  }
}

/** Function names must be unique in a file, or Python silently drops the first one. */
export function pyTestNames(tests: TestModel[]): Map<TestModel, string> {
  const used = new Set<string>();
  return new Map(tests.map((t) => {
    const base = `test_${[...wordsOf(t.tc.id, 8), ...wordsOf(t.tc.title, 8)].join('_')}`;
    let name = base;
    for (let n = 2; used.has(name); n += 1) name = `${base}_${n}`;
    used.add(name);
    return [t, name];
  }));
}

function emitTest(t: TestModel, name: string): string {
  const marks = t.tags.map((x) => `@pytest.mark.${snake([x])}\n`).join('');
  const doc = `    """${docstring(`${t.tc.id}: ${t.tc.title}${t.tc.requirementIds.length ? ` (${t.tc.requirementIds.join(', ')})` : ''}`)}"""`;
  if (t.todo) {
    const lines = [...t.tc.steps.map((s, i) => `${i + 1}. ${s}`), ...t.tc.expectedResults.map((e) => `Expected: ${e}`)];
    return `${marks}@pytest.mark.skip(reason=${str(comment(t.todo))})\ndef ${name}() -> None:\n${doc}\n${lines.map((l) => `    # ${comment(l)}`).join('\n')}`;
  }
  const code = t.calls.map(emitCall);
  const fixtures = [...new Set(code.map((c) => c.slice(0, c.indexOf('.'))))];
  return `${marks}def ${name}(${fixtures.join(', ')}) -> None:\n${doc}\n${code.map((c) => `    ${c}`).join('\n')}`;
}

const HEALING = `import json
import os
from dataclasses import dataclass, field
from pathlib import Path

from playwright.sync_api import Error, Locator, Page

LOG = Path(__file__).resolve().parent.parent / "reports" / "healing.jsonl"
WAIT_MS = 5_000


@dataclass(frozen=True)
class UiElement:
    name: str
    selector: str
    # Other locators known for the same control, best first
    fallbacks: list[str] = field(default_factory=list)


def find(page: Page, element: UiElement, page_name: str) -> Locator:
    """Finds a control for an action. When its locator is broken, uses a fallback that matches exactly one visible element."""
    saved = page.locator(element.selector)
    if os.getenv("SELF_HEAL") == "off" or not element.fallbacks:
        return saved
    try:
        saved.first.wait_for(state="attached", timeout=WAIT_MS)
        return saved
    except Error:
        pass  # Not there: try the other locators
    for selector in element.fallbacks:
        candidate = page.locator(selector).filter(visible=True)
        if candidate.count() != 1:
            continue
        LOG.parent.mkdir(exist_ok=True)
        test = os.getenv("PYTEST_CURRENT_TEST", "").rsplit(" ", 1)[0]
        entry = {"test": test, "page": page_name, "name": element.name, "selector": element.selector, "healed": selector}
        with LOG.open("a", encoding="utf-8") as log:
            log.write(json.dumps(entry) + "\\n")
        return candidate
    return saved  # Playwright then reports the missing control as usual
`;

const BASE_PAGE = `import re
from urllib.parse import urlparse

from playwright.sync_api import Locator, Page, expect

from support.healing import UiElement, find


class BasePage:
    """What every page can do."""

    def __init__(self, page: Page) -> None:
        self.page = page

    def open(self, path: str = "/") -> None:
        self.page.goto(path, wait_until="domcontentloaded")

    def go_back(self) -> None:
        self.page.go_back()

    def press(self, key: str) -> None:
        self.page.keyboard.press(key)

    def expect_text(self, text: str) -> None:
        expect(self.page.get_by_text(text).filter(visible=True).first).to_be_visible()

    def expect_no_text(self, text: str) -> None:
        expect(self.page.get_by_text(text).filter(visible=True)).to_have_count(0)

    def expect_url(self, part: str) -> None:
        expect(self.page).to_have_url(re.compile(re.escape(part)))

    def expect_no_errors(self, site: str) -> None:
        """Loads the page again: no crashed scripts, failed requests or answers of 500 and up from this site."""
        problems: list[str] = []

        def own(url: str) -> bool:
            return (urlparse(url).hostname or "").endswith(site)

        def on_crash(error) -> None:
            problems.append(f"Script crashed: {error}")

        def on_response(response) -> None:
            if response.status >= 500 and own(response.url):
                problems.append(f"{response.status} {response.request.method} {response.url}")

        def on_failed(request) -> None:
            reason = request.failure or ""
            if own(request.url) and not re.search("ABORTED|cancell?ed", reason, re.I):
                problems.append(f"Request failed: {request.url} {reason}")

        handlers = {"pageerror": on_crash, "response": on_response, "requestfailed": on_failed}
        for event, handler in handlers.items():
            self.page.on(event, handler)
        self.page.reload()
        self.page.wait_for_timeout(1000)  # scripts often fail just after the page has loaded
        for event, handler in handlers.items():
            self.page.remove_listener(event, handler)
        assert problems == [], "The page must load without errors"

    def expect_good_layout(self, phone: bool) -> None:
        """No sideways scrolling and no broken images."""
        before = self.page.viewport_size
        self.page.set_viewport_size({"width": 390, "height": 844} if phone else {"width": 1280, "height": 800})
        extra = self.page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
        assert extra <= 2, "The page must not scroll sideways"
        broken = self.page.evaluate(
            "[...document.images].filter((i) => i.currentSrc && i.complete && i.naturalWidth === 0).map((i) => i.currentSrc)"
        )
        assert broken == [], "Images must load"
        if before:
            self.page.set_viewport_size(before)

    def click(self, element: UiElement) -> None:
        self._find(element).click()

    def fill(self, element: UiElement, value: str) -> None:
        self._find(element).fill(value)

    def select(self, element: UiElement, option: str) -> None:
        self._find(element).select_option(label=option)

    def set_checked(self, element: UiElement, checked: bool) -> None:
        self._find(element).set_checked(checked)

    def hover(self, element: UiElement) -> None:
        self._find(element).hover()

    # Checks use the saved locator only: healing here could hide a real defect
    def expect_visible(self, element: UiElement) -> None:
        expect(self.page.locator(element.selector)).to_be_visible()

    def expect_disabled(self, element: UiElement) -> None:
        expect(self.page.locator(element.selector)).to_be_disabled()

    def _find(self, element: UiElement) -> Locator:
        return find(self.page, element, type(self).__name__)
`;

const API = `from typing import Any
from urllib.parse import urljoin, urlsplit

from playwright.sync_api import Page, Playwright, Request


def _origin(url: str) -> str:
    parts = urlsplit(url)
    return f"{parts.scheme}://{parts.netloc}"


class Api:
    """Calls the application's API, with or without the login of the page."""

    def __init__(self, page: Page, playwright: Playwright, base_url: str) -> None:
        self._page = page
        self._playwright = playwright
        self._base_url = base_url
        self._logins: dict[str, str] = {}
        # Many applications send their login as a header, which the browser does not share by itself
        page.on("request", self._remember_login)

    def _remember_login(self, request: Request) -> None:
        login = request.headers.get("authorization")
        if login:
            self._logins[_origin(request.url)] = login

    def expect_status(self, method: str, path: str, status: int, body: Any = None, logged_in: bool = False) -> None:
        url = urljoin(self._base_url, path)
        if logged_in:
            login = self._logins.get(_origin(url))
            response = self._page.request.fetch(url, method=method, data=body, headers={"authorization": login} if login else None)
            actual = response.status
        else:
            client = self._playwright.request.new_context()
            try:
                actual = client.fetch(url, method=method, data=body).status
            finally:
                client.dispose()
        assert actual == status, f"{method} {path} returned {actual}, expected {status}"
`;

export function pythonFiles(model: FrameworkModel): Array<{ path: string; content: string; caseIds?: string[] }> {
  const { pages } = model;
  const marks = [...new Set(model.suites.flatMap((s) => s.tests.flatMap((t) => t.tags.map((x) => snake([x])))))].sort();
  return [
    { path: 'requirements.txt', content: 'playwright>=1.51\npytest>=8.3\npytest-html>=4.1\npytest-playwright>=0.7\npython-dotenv>=1.0\n' },
    {
      path: 'pytest.ini',
      content: `[pytest]
testpaths = tests
pythonpath = .
addopts =
    --screenshot=only-on-failure
    --tracing=retain-on-failure
    --output=reports/artifacts
    --html=reports/report.html
    --self-contained-html
    --junitxml=reports/junit.xml
markers =
${marks.map((m) => `    ${m}\n`).join('')}`,
    },
    {
      path: 'conftest.py',
      content: `import os
from pathlib import Path

import pytest
from dotenv import load_dotenv
from playwright.sync_api import Page, Playwright

from pages.base_page import BasePage
${pages.map((p) => `from pages.${pageVar(p)} import ${pageClass(p)}\n`).join('')}from support.api import Api

load_dotenv(Path(__file__).with_name(".env"))


@pytest.fixture(scope="session")
def base_url() -> str:
    return os.getenv("BASE_URL") or ${str(model.baseUrl)}


@pytest.fixture
def app(page: Page) -> BasePage:
    return BasePage(page)


@pytest.fixture
def api(page: Page, playwright: Playwright, base_url: str) -> Api:
    return Api(page, playwright, base_url)
${pages.map((p) => `\n\n@pytest.fixture\ndef ${pageVar(p)}(page: Page) -> ${pageClass(p)}:\n    return ${pageClass(p)}(page)\n`).join('')}`,
    },
    { path: 'pages/__init__.py', content: '' },
    { path: 'pages/base_page.py', content: BASE_PAGE },
    ...pages.map((p) => ({ path: `pages/${pageVar(p)}.py`, content: pageObject(model, p) })),
    { path: 'support/__init__.py', content: '' },
    { path: 'support/healing.py', content: HEALING },
    { path: 'support/api.py', content: API },
    {
      path: 'support/env.py',
      content: `import os


def env(name: str) -> str:
    """A setting from .env, such as a test login."""
    value = os.getenv(name)
    if not value:
        raise RuntimeError(f"Set {name} in the .env file (see .env.example).")
    return value
`,
    },
    ...model.suites.map((s) => {
      const names = pyTestNames(s.tests);
      const body = s.tests.map((t) => emitTest(t, names.get(t)!)).join('\n\n\n');
      return {
        path: `tests/test_${s.words.join('_')}.py`,
        caseIds: s.tests.map((t) => t.tc.id),
        content: `"""${docstring(s.title)}"""\n\nimport pytest\n${/\benv\("/.test(body) ? '\nfrom support.env import env\n' : ''}\n\n${body}\n`,
      };
    }),
    { path: '.env.example', content: envExample(model) },
    { path: '.gitignore', content: '.venv/\n__pycache__/\n.pytest_cache/\nreports/\n.env\n.DS_Store\n' },
    {
      path: '.github/workflows/tests.yml',
      content: workflow(model, `      - uses: actions/setup-python@v5
        with:
          python-version: '3.12'
      - run: pip install -r requirements.txt
      - run: python -m playwright install --with-deps chromium
      - run: python -m pytest`),
    },
    {
      path: 'README.md',
      content: readme(model, {
        language: 'Playwright, Python and pytest',
        install: 'python3 -m venv .venv\nsource .venv/bin/activate\npip install -r requirements.txt\nplaywright install',
        run: 'pytest',
        more: 'Other commands: `pytest --headed`, `pytest -m smoke`, `pytest --browser firefox`. The report is `reports/report.html`.',
        tree: 'pages/       one class per page: its locators and actions\ntests/       one file per test suite\nsupport/     self-healing, API calls, settings\nconftest.py  fixtures\nreports/     HTML and JUnit results of the last run',
      }),
    },
  ];
}

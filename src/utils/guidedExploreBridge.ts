import type { LiveRecorderSessionStep } from '../services/qaAgentApi';

export function buildExploreBookmarkletHref(origin: string, sessionId: string): string {
  const cleanOrigin = origin.replace(/\/$/, '');
  const code = `(()=>{if(window.__IT_RECORDER_ACTIVE__)return;const s=document.createElement('script');s.src='${cleanOrigin}/api/recorder/agent.js?session=${encodeURIComponent(sessionId)}&mode=explore&t='+Date.now();document.head.appendChild(s);})();`;
  return `javascript:${encodeURIComponent(code)}`;
}

export function buildExploreConsoleSnippet(origin: string, sessionId: string): string {
  const cleanOrigin = origin.replace(/\/$/, '');
  return `(() => { const s = document.createElement('script'); s.src = '${cleanOrigin}/api/recorder/agent.js?session=${encodeURIComponent(sessionId)}&mode=explore&t=' + Date.now(); document.head.appendChild(s); })();`;
}

export function extractMatchPattern(targetUrl: string): string {
  try {
    const parsed = new URL(targetUrl.trim());
    return `${parsed.protocol}//${parsed.host}/*`;
  } catch {
    return '<all_urls>';
  }
}

export function buildChromeExtensionFiles(params: {
  origin: string;
  sessionId: string;
  targetUrl: string;
  projectName: string;
}): { manifestJson: string; contentJs: string; readmeTxt: string } {
  const cleanOrigin = params.origin.replace(/\/$/, '');
  const matchPattern = extractMatchPattern(params.targetUrl);
  const endpoint = `${cleanOrigin}/api/recorder/sessions/${encodeURIComponent(params.sessionId)}/steps`;
  const agentUrl = `${cleanOrigin}/api/recorder/agent.js?session=${encodeURIComponent(params.sessionId)}&mode=explore`;

  const manifest = {
    manifest_version: 3,
    name: `Explore System Capture · ${params.projectName.slice(0, 32)}`,
    version: '1.0.0',
    description:
      'Auto-attaches Guided Explore System capture HUD across page reloads and SSO redirects.',
    host_permissions: [matchPattern, `${cleanOrigin}/*`],
    content_scripts: [
      {
        matches: [matchPattern],
        js: ['content.js'],
        run_at: 'document_idle',
      },
    ],
  };

  // Content script injects the Explore System agent (or runs an inline fallback if CSP blocks external scripts)
  const contentJs = `// Explore System Live Capture Extension Content Script
(function () {
  if (window.__IT_RECORDER_ACTIVE__) return;
  const AGENT_URL = ${JSON.stringify(agentUrl)};
  const ENDPOINT = ${JSON.stringify(endpoint)};

  function attachInlineFallback() {
    if (window.__IT_RECORDER_ACTIVE__) return;
    window.__IT_RECORDER_ACTIVE__ = true;
    const post = (payload) => {
      try {
        fetch(ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(Object.assign({
            pageUrl: location.href,
            routePath: location.pathname || '/',
            pageTitle: document.title || '',
          }, payload)),
          keepalive: true,
        }).catch(() => {});
      } catch {}
    };
    const getLabel = (el) =>
      (el.getAttribute && (el.getAttribute('aria-label') || el.getAttribute('placeholder'))) ||
      (el.innerText || el.textContent || el.getAttribute('name') || el.tagName || 'Control').trim().slice(0, 80);
    const getSelector = (el) => {
      const tid = el.getAttribute && (el.getAttribute('data-testid') || el.getAttribute('data-cy'));
      if (tid) return { css: '[data-testid="' + tid + '"]', pw: "page.getByTestId('" + tid + "')", tier: 'data-testid' };
      const aria = el.getAttribute && el.getAttribute('aria-label');
      if (aria) return { css: '[aria-label="' + aria + '"]', pw: "page.getByLabel('" + aria + "')", tier: 'label' };
      const ph = el.getAttribute && el.getAttribute('placeholder');
      if (ph) return { css: el.tagName.toLowerCase() + '[placeholder="' + ph + '"]', pw: "page.getByPlaceholder('" + ph + "')", tier: 'placeholder' };
      if (el.id) return { css: '#' + el.id, pw: "page.locator('#" + el.id + "')", tier: 'semantic-css' };
      return { css: el.tagName.toLowerCase(), pw: "page.locator('" + el.tagName.toLowerCase() + "')", tier: 'semantic-css' };
    };
    post({ action: 'navigate', eventKind: 'route', targetLabel: 'Open ' + (location.pathname || '/'), selector: 'url:' + (location.pathname || '/'), fallbackSelectors: [], value: location.href, expectedOutcome: 'Loaded ' + (location.pathname || '/') });
    document.addEventListener('click', (e) => {
      const el = e.target && e.target.closest ? (e.target.closest('button,a,[role="button"],input[type="submit"]') || e.target) : e.target;
      if (!el || el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA') return;
      const sel = getSelector(el);
      const lbl = getLabel(el);
      post({ action: 'click', eventKind: 'action', targetLabel: lbl, selector: sel.css, playwrightLocator: sel.pw, locatorTier: sel.tier, elementType: el.tagName.toLowerCase(), fallbackSelectors: [], expectedOutcome: 'Clicks ' + lbl });
    }, true);
    document.addEventListener('change', (e) => {
      const el = e.target;
      if (!el || !el.tagName) return;
      const sel = getSelector(el);
      const lbl = getLabel(el);
      const isPwd = el.type === 'password';
      post({ action: el.tagName === 'SELECT' ? 'select' : 'fill', eventKind: 'action', targetLabel: lbl, selector: sel.css, playwrightLocator: sel.pw, locatorTier: sel.tier, elementType: el.tagName.toLowerCase(), inputType: el.type || 'text', required: Boolean(el.required), isPassword: isPwd, value: isPwd ? '********' : String(el.value || '').slice(0, 140), fallbackSelectors: [], expectedOutcome: 'Updates ' + lbl });
    }, true);
  }

  const s = document.createElement('script');
  s.src = AGENT_URL + '&t=' + Date.now();
  s.onerror = attachInlineFallback;
  (document.head || document.documentElement).appendChild(s);
  setTimeout(() => {
    if (!window.__IT_RECORDER_ACTIVE__) attachInlineFallback();
  }, 1500);
})();
`;

  const readmeTxt = [
    `Explore System Live Capture Chrome Extension (${params.projectName})`,
    '==============================================================',
    '',
    `Target Match Pattern: ${matchPattern}`,
    `Active Session ID:    ${params.sessionId}`,
    '',
    'How to load in Chrome or Edge (takes 15 seconds):',
    '1. Run the downloaded setup script: node explore-extension-setup.mjs',
    '   (This creates the folder ./explore-system-extension/ with manifest.json and content.js)',
    '2. Open chrome://extensions (or edge://extensions) in your browser.',
    '3. Enable "Developer mode" in the top-right corner.',
    '4. Click "Load unpacked" and select the ./explore-system-extension/ folder.',
    '5. Open or refresh your target website — the Explore System floating capture bar',
    '   attaches automatically and survives full page reloads and SSO redirects!',
  ].join('\n');

  return {
    manifestJson: JSON.stringify(manifest, null, 2),
    contentJs,
    readmeTxt,
  };
}

export function buildChromeExtensionInstallerScript(params: {
  origin: string;
  sessionId: string;
  targetUrl: string;
  projectName: string;
}): string {
  const { manifestJson, contentJs, readmeTxt } = buildChromeExtensionFiles(params);
  return [
    '#!/usr/bin/env node',
    "import fs from 'fs';",
    "import path from 'path';",
    '',
    "const outDir = path.resolve(process.cwd(), 'explore-system-extension');",
    'fs.mkdirSync(outDir, { recursive: true });',
    `fs.writeFileSync(path.join(outDir, 'manifest.json'), ${JSON.stringify(manifestJson)}, 'utf8');`,
    `fs.writeFileSync(path.join(outDir, 'content.js'), ${JSON.stringify(contentJs)}, 'utf8');`,
    `fs.writeFileSync(path.join(outDir, 'README.txt'), ${JSON.stringify(readmeTxt)}, 'utf8');`,
    "console.log('\\nExplore System Chrome Extension created at:', outDir);",
    "console.log('Next: Open chrome://extensions -> enable Developer mode -> Load unpacked -> select that folder.\\n');",
  ].join('\n');
}

export function parsePlaywrightOrManualStepsToEvents(
  rawText: string,
  baseUrl: string,
): LiveRecorderSessionStep[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('//') && !l.startsWith('import '));

  const now = new Date().toISOString();
  let currentRoute = '/';
  try {
    currentRoute = new URL(baseUrl).pathname || '/';
  } catch {
    currentRoute = '/';
  }

  const events: LiveRecorderSessionStep[] = [];

  lines.forEach((line, idx) => {
    const gotoMatch = line.match(/page\.goto\(['"`]([^'"`]+)['"`]\)/);
    if (gotoMatch) {
      const url = gotoMatch[1];
      try {
        currentRoute = new URL(url).pathname || '/';
      } catch {
        currentRoute = url.startsWith('/') ? url : `/${url}`;
      }
      events.push({
        id: `imp-step-${Date.now()}-${idx}`,
        action: 'navigate',
        eventKind: 'route',
        routePath: currentRoute,
        pageUrl: url,
        targetLabel: `Navigate to ${currentRoute}`,
        selector: `url:${currentRoute}`,
        fallbackSelectors: [],
        value: url,
        expectedOutcome: `Opens ${currentRoute} cleanly.`,
        timestamp: now,
      });
      return;
    }

    const pwLocatorMatch = line.match(
      /(page\.(?:getByTestId|getByRole|getByLabel|getByPlaceholder|getByText|locator)\([^)]+\))(?:\.(click|fill|selectOption|check|uncheck)\(([^)]*)\))?/,
    );
    if (pwLocatorMatch) {
      const pwLoc = pwLocatorMatch[1];
      const method = (pwLocatorMatch[2] || 'click').toLowerCase();
      const rawArg = (pwLocatorMatch[3] || '').replace(/^['"`]|['"`]$/g, '').trim();
      const tier: LiveRecorderSessionStep['locatorTier'] = pwLoc.includes('getByTestId')
        ? 'data-testid'
        : pwLoc.includes('getByRole')
          ? 'role'
          : pwLoc.includes('getByLabel')
            ? 'label'
            : pwLoc.includes('getByPlaceholder')
              ? 'placeholder'
              : 'semantic-css';
      const labelMatch = pwLoc.match(/name:\s*['"`]([^'"`]+)['"`]|getBy\w+\(['"`]([^'"`]+)['"`]/);
      const targetLabel = (labelMatch?.[1] || labelMatch?.[2] || pwLoc).slice(0, 80);
      const action: LiveRecorderSessionStep['action'] =
        method === 'fill'
          ? 'fill'
          : method === 'selectoption'
            ? 'select'
            : method === 'check' || method === 'uncheck'
              ? 'check'
              : 'click';

      events.push({
        id: `imp-step-${Date.now()}-${idx}`,
        action,
        eventKind: 'action',
        routePath: currentRoute,
        pageUrl: baseUrl,
        targetLabel,
        selector: pwLoc,
        playwrightLocator: pwLoc,
        locatorTier: tier,
        region: action === 'fill' || action === 'select' ? 'form' : 'content',
        elementType: action === 'fill' ? 'textbox' : action === 'select' ? 'combobox' : 'button',
        fallbackSelectors: [],
        value: rawArg || undefined,
        expectedOutcome:
          action === 'fill'
            ? `Populates "${targetLabel}" with "${rawArg}".`
            : `Executes ${action} on "${targetLabel}".`,
        timestamp: now,
      });
      return;
    }

    const expectMatch = line.match(/expect\((.+?)\)\.(toContainText|toHaveText|toBeVisible)\(([^)]*)\)/);
    if (expectMatch) {
      const loc = expectMatch[1].trim();
      const val = expectMatch[3].replace(/^['"`]|['"`]$/g, '').trim();
      events.push({
        id: `imp-step-${Date.now()}-${idx}`,
        action: 'assert-text',
        eventKind: 'validation-error',
        routePath: currentRoute,
        pageUrl: baseUrl,
        targetLabel: val || 'Assertion Check',
        selector: loc,
        playwrightLocator: loc,
        locatorTier: loc.includes('getByTestId')
          ? 'data-testid'
          : loc.includes('getByRole')
            ? 'role'
            : 'semantic-css',
        region: 'content',
        elementType: 'assertion',
        fallbackSelectors: [],
        value: val || 'Visible',
        expectedOutcome: `Confirms "${val || loc}" is visible.`,
        timestamp: now,
      });
      return;
    }

    // Plain-text step fallback (e.g., "1. Click Register button on /register")
    if (line.length >= 4 && !/^(test\(|async\s*\(|\}\);?$|\{$|\}$)/.test(line)) {
      const cleaned = line.replace(/^\d+[.)]\s*/, '');
      events.push({
        id: `imp-step-${Date.now()}-${idx}`,
        action: /fill|enter|type/i.test(cleaned)
          ? 'fill'
          : /verify|assert|error|message/i.test(cleaned)
            ? 'assert-text'
            : /open|go to|navigate/i.test(cleaned)
              ? 'navigate'
              : 'click',
        eventKind: /verify|assert|error/i.test(cleaned) ? 'validation-error' : 'action',
        routePath: currentRoute,
        pageUrl: baseUrl,
        targetLabel: cleaned.slice(0, 90),
        selector: `text=${cleaned.slice(0, 60)}`,
        playwrightLocator: `page.getByText('${cleaned.slice(0, 50).replace(/'/g, "\\'")}')`,
        locatorTier: 'semantic-css',
        region: 'content',
        elementType: 'element',
        fallbackSelectors: [],
        expectedOutcome: cleaned,
        timestamp: now,
      });
    }
  });

  return events;
}

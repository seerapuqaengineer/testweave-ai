import type { RecordedActionType, RecordedStep } from '../types/qa';

export interface ParsedImportedRecording {
  flowName: string;
  startUrl: string;
  sourceType: 'chrome-recorder-json' | 'playwright-codegen' | 'studio-json';
  steps: RecordedStep[];
}

function makeStepId(idx: number): string {
  return `rs-imp-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`;
}

function sanitizeSelectorCandidate(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, 220);
}

function pickBestChromeSelector(selectorsRaw: unknown): {
  primary: string;
  fallbacks: string[];
} {
  const flat: string[] = [];
  if (Array.isArray(selectorsRaw)) {
    for (const group of selectorsRaw) {
      if (Array.isArray(group) && typeof group[0] === 'string') {
        flat.push(group[0].trim());
      } else if (typeof group === 'string') {
        flat.push(group.trim());
      }
    }
  }
  const cleaned = flat.filter(Boolean).map((s) => s.slice(0, 220));
  if (cleaned.length === 0) {
    return { primary: 'body', fallbacks: [] };
  }

  // Prefer data-testid / aria / role over brittle xpath/pierce selectors
  const ranked = [...cleaned].sort((a, b) => {
    const score = (sel: string) => {
      if (/data-testid|data-cy|data-test/i.test(sel)) return 0;
      if (sel.startsWith('aria/')) return 1;
      if (sel.startsWith('#') && !/\d{4,}/.test(sel)) return 2;
      if (!sel.startsWith('xpath/') && !sel.startsWith('pierce/')) return 3;
      return 4;
    };
    return score(a) - score(b);
  });

  const normalize = (sel: string) => {
    if (sel.startsWith('aria/')) {
      const label = sel.slice(5).replace(/\[role="[^"]+"\]/g, '').trim();
      return `[aria-label="${label}"]`;
    }
    return sel;
  };

  const normalized = Array.from(new Set(ranked.map(normalize)));
  return {
    primary: normalized[0] || 'body',
    fallbacks: normalized.slice(1, 4),
  };
}

function deriveLabelFromSelector(selector: string, fallback: string): string {
  const ariaMatch = selector.match(/aria-label=["']([^"']+)["']/i);
  if (ariaMatch?.[1]) return ariaMatch[1];
  const testIdMatch = selector.match(/data-testid=["']([^"']+)["']/i);
  if (testIdMatch?.[1]) {
    return testIdMatch[1]
      .replace(/[-_]+/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }
  const nameMatch = selector.match(/name=["']([^"']+)["']/i);
  if (nameMatch?.[1]) return `${nameMatch[1]} field`;
  return fallback;
}

/**
 * Parses Chrome DevTools Recorder JSON exports (F12 -> Recorder -> Export JSON),
 * Studio JSON flow exports, or Playwright Codegen scripts into No-Code RecordedSteps.
 */
export function parseImportedRecording(
  rawText: string,
  fallbackUrl: string,
): ParsedImportedRecording {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('Paste or upload a Chrome Recorder JSON or Playwright Codegen recording first.');
  }

  // 1. Try JSON (Chrome DevTools Recorder JSON or Intelligent Testing flow JSON)
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('Invalid JSON format. Export your recording as JSON from Chrome DevTools Recorder.');
    }

    const now = new Date().toISOString();

    // Intelligent Testing native array/object export
    if (
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      Array.isArray((parsed as { steps?: unknown[] }).steps)
    ) {
      const obj = parsed as {
        title?: string;
        name?: string;
        startUrl?: string;
        steps: Array<Record<string, unknown>>;
      };

      const isStudioFormat = obj.steps.some(
        (s) => typeof s.action === 'string' && typeof s.targetLabel === 'string',
      );

      if (isStudioFormat) {
        const validActions = new Set<RecordedActionType>([
          'navigate',
          'click',
          'fill',
          'select',
          'check',
          'assert-text',
          'assert-url',
          'api-wait',
        ]);
        const steps: RecordedStep[] = obj.steps.slice(0, 120).map((s, idx) => ({
          id: makeStepId(idx),
          action: validActions.has(s.action as RecordedActionType)
            ? (s.action as RecordedActionType)
            : 'click',
          targetLabel: String(s.targetLabel || `Step ${idx + 1}`).slice(0, 120),
          selector: sanitizeSelectorCandidate(s.selector) || 'body',
          fallbackSelectors: Array.isArray(s.fallbackSelectors)
            ? s.fallbackSelectors.filter((x): x is string => typeof x === 'string').slice(0, 4)
            : [],
          value: typeof s.value === 'string' ? s.value.slice(0, 200) : undefined,
          expectedOutcome:
            typeof s.expectedOutcome === 'string' && s.expectedOutcome.trim()
              ? s.expectedOutcome.trim().slice(0, 220)
              : 'Step completes cleanly.',
          timestamp: now,
        }));
        return {
          flowName: String(obj.name || obj.title || 'Imported Recorded Flow').slice(0, 120),
          startUrl: String(obj.startUrl || fallbackUrl).slice(0, 240),
          sourceType: 'studio-json',
          steps,
        };
      }

      // Chrome DevTools Recorder JSON format
      let startUrl = fallbackUrl;
      const steps: RecordedStep[] = [];

      for (let i = 0; i < obj.steps.length && steps.length < 120; i += 1) {
        const rawStep = obj.steps[i];
        const stepType = String(rawStep.type || '').toLowerCase();

        if (stepType === 'setviewport' || stepType === 'scroll') continue;

        if (stepType === 'navigate' && typeof rawStep.url === 'string') {
          if (steps.length === 0) startUrl = rawStep.url;
          steps.push({
            id: makeStepId(i),
            action: 'navigate',
            targetLabel: `Navigate to ${rawStep.url.replace(/^https?:\/\/[^/]+/, '') || '/'}`,
            selector: `url:${rawStep.url}`,
            fallbackSelectors: [],
            value: rawStep.url.slice(0, 240),
            expectedOutcome: `Loads ${rawStep.url} cleanly.`,
            timestamp: now,
          });
          continue;
        }

        const { primary, fallbacks } = pickBestChromeSelector(rawStep.selectors);

        if (stepType === 'click' || stepType === 'doubleclick') {
          const label = deriveLabelFromSelector(primary, 'Clicked Element');
          steps.push({
            id: makeStepId(i),
            action: 'click',
            targetLabel: label,
            selector: primary,
            fallbackSelectors: fallbacks,
            expectedOutcome: `Clicks "${label}" and updates page state.`,
            timestamp: now,
          });
          continue;
        }

        if (stepType === 'change') {
          const label = deriveLabelFromSelector(primary, 'Form Input');
          const rawVal = typeof rawStep.value === 'string' ? rawStep.value : '';
          const isPassword = /pass|secret|token/i.test(primary) || /pass/i.test(label);
          steps.push({
            id: makeStepId(i),
            action: 'fill',
            targetLabel: label,
            selector: primary,
            fallbackSelectors: fallbacks,
            value: isPassword ? '********' : rawVal.slice(0, 200),
            expectedOutcome: `Enters value into "${label}".`,
            timestamp: now,
          });
          continue;
        }

        if (stepType === 'waitforelement') {
          const label = deriveLabelFromSelector(primary, 'Visible Element');
          steps.push({
            id: makeStepId(i),
            action: 'assert-text',
            targetLabel: label,
            selector: primary,
            fallbackSelectors: fallbacks,
            expectedOutcome: `Confirms "${label}" is visible on screen.`,
            timestamp: now,
          });
        }
      }

      if (steps.length === 0) {
        throw new Error('No runnable interaction steps were found inside this JSON recording.');
      }

      return {
        flowName: String(obj.title || obj.name || 'Chrome Recorded Flow').slice(0, 120),
        startUrl,
        sourceType: 'chrome-recorder-json',
        steps,
      };
    }
  }

  // 2. Parse Playwright Codegen snippet (npx playwright codegen <url>)
  const now = new Date().toISOString();
  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const steps: RecordedStep[] = [];
  let startUrl = fallbackUrl;

  for (let i = 0; i < lines.length && steps.length < 120; i += 1) {
    const line = lines[i];

    const gotoMatch = line.match(/page\.goto\(['"]([^'"]+)['"]/);
    if (gotoMatch?.[1]) {
      if (steps.length === 0) startUrl = gotoMatch[1];
      steps.push({
        id: makeStepId(i),
        action: 'navigate',
        targetLabel: `Navigate to ${gotoMatch[1].replace(/^https?:\/\/[^/]+/, '') || '/'}`,
        selector: `url:${gotoMatch[1]}`,
        fallbackSelectors: [],
        value: gotoMatch[1],
        expectedOutcome: `Opens ${gotoMatch[1]} cleanly.`,
        timestamp: now,
      });
      continue;
    }

    const fillMatch = line.match(/page\.(.+?)\.fill\(['"]([^'"]*)['"]\)/);
    if (fillMatch) {
      const sel = fillMatch[1].trim().slice(0, 200);
      const val = fillMatch[2];
      const isPassword = /password|passcode|secret/i.test(sel);
      steps.push({
        id: makeStepId(i),
        action: 'fill',
        targetLabel: deriveLabelFromSelector(sel, 'Input Field'),
        selector: sel,
        fallbackSelectors: [],
        value: isPassword ? '********' : val.slice(0, 200),
        expectedOutcome: 'Populates input field with recorded value.',
        timestamp: now,
      });
      continue;
    }

    const clickMatch = line.match(/page\.(.+?)\.click\(\)/);
    if (clickMatch) {
      const sel = clickMatch[1].trim().slice(0, 200);
      const label = deriveLabelFromSelector(sel, 'Button / Link');
      steps.push({
        id: makeStepId(i),
        action: 'click',
        targetLabel: label,
        selector: sel,
        fallbackSelectors: [],
        expectedOutcome: `Triggers "${label}" action.`,
        timestamp: now,
      });
      continue;
    }

    const selectMatch = line.match(/page\.(.+?)\.selectOption\(['"]([^'"]+)['"]\)/);
    if (selectMatch) {
      const sel = selectMatch[1].trim().slice(0, 200);
      steps.push({
        id: makeStepId(i),
        action: 'select',
        targetLabel: deriveLabelFromSelector(sel, 'Dropdown'),
        selector: sel,
        fallbackSelectors: [],
        value: selectMatch[2].slice(0, 120),
        expectedOutcome: `Selects option "${selectMatch[2]}".`,
        timestamp: now,
      });
      continue;
    }

    const checkMatch = line.match(/page\.(.+?)\.(check|uncheck)\(\)/);
    if (checkMatch) {
      const sel = checkMatch[1].trim().slice(0, 200);
      steps.push({
        id: makeStepId(i),
        action: 'check',
        targetLabel: deriveLabelFromSelector(sel, 'Checkbox'),
        selector: sel,
        fallbackSelectors: [],
        value: checkMatch[2] === 'check' ? 'true' : 'false',
        expectedOutcome: `${checkMatch[2] === 'check' ? 'Checks' : 'Unchecks'} option.`,
        timestamp: now,
      });
      continue;
    }

    const expectTextMatch = line.match(/expect\(page\.(.+?)\)\.toContainText\(['"]([^'"]+)['"]\)/);
    if (expectTextMatch) {
      const sel = expectTextMatch[1].trim().slice(0, 200);
      steps.push({
        id: makeStepId(i),
        action: 'assert-text',
        targetLabel: deriveLabelFromSelector(sel, 'Text Assertion'),
        selector: sel,
        fallbackSelectors: [],
        value: expectTextMatch[2].slice(0, 200),
        expectedOutcome: `Verifies text "${expectTextMatch[2]}" is visible.`,
        timestamp: now,
      });
    }
  }

  if (steps.length === 0) {
    throw new Error(
      'Could not detect Chrome Recorder JSON or Playwright Codegen steps. Export JSON from Chrome DevTools Recorder or paste page.goto/click/fill lines.',
    );
  }

  return {
    flowName: 'Imported Playwright Recording',
    startUrl,
    sourceType: 'playwright-codegen',
    steps,
  };
}

/**
 * Generates a one-command setup script that creates a ready-to-load Manifest V3
 * Chrome / Edge No-Code Recorder Extension pre-configured for this Intelligent Testing workspace.
 */
export function generateChromeExtensionInstallerScript(studioOrigin: string): string {
  const safeOrigin = studioOrigin.replace(/\/$/, '');

  const manifestJson = JSON.stringify(
    {
      manifest_version: 3,
      name: 'Intelligent Testing — No-Code Flow Recorder',
      version: '1.0.0',
      description:
        'Record clicks, inputs, dropdowns, and assertions on any website and stream them live to Intelligent Testing Studio.',
      permissions: ['activeTab', 'scripting', 'storage'],
      action: {
        default_title: 'Record User Flow',
        default_popup: 'popup.html',
      },
    },
    null,
    2,
  );

  const popupHtml = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; width: 290px; margin: 0; padding: 14px; color: #0f172a; background: #ffffff; }
      h1 { font-size: 14px; margin: 0 0 4px; }
      p { font-size: 11px; color: #475569; margin: 0 0 10px; line-height: 1.4; }
      label { display: block; font-size: 11px; font-weight: 600; margin-bottom: 4px; color: #334155; }
      input { width: 100%; box-sizing: border-box; padding: 7px 9px; font-size: 12px; border: 1px solid #cbd5e1; border-radius: 6px; margin-bottom: 10px; font-family: monospace; }
      button { width: 100%; padding: 8px 12px; border: 0; border-radius: 7px; font-size: 12px; font-weight: 600; cursor: pointer; background: #dc2626; color: #fff; }
      button:hover { background: #b91c1c; }
      .status { margin-top: 8px; font-size: 11px; color: #047857; }
    </style>
  </head>
  <body>
    <h1>Intelligent Testing Recorder</h1>
    <p>Paste the Live Session ID from Play &amp; Record and click Start to capture flows on the current website.</p>
    <label for="studioUrl">Studio URL</label>
    <input id="studioUrl" type="url" value="${safeOrigin}" />
    <label for="sessionId">Live Session ID</label>
    <input id="sessionId" type="text" placeholder="Paste session ID from Studio..." />
    <button id="startBtn" type="button">Attach Recorder to This Tab</button>
    <div id="status" class="status"></div>
    <script src="popup.js"></script>
  </body>
</html>`;

  const popupJs = `const studioInput = document.getElementById('studioUrl');
const sessionInput = document.getElementById('sessionId');
const statusEl = document.getElementById('status');

chrome.storage.local.get(['studioUrl', 'sessionId'], (saved) => {
  if (saved.studioUrl) studioInput.value = saved.studioUrl;
  if (saved.sessionId) sessionInput.value = saved.sessionId;
});

document.getElementById('startBtn').addEventListener('click', async () => {
  const studioUrl = studioInput.value.trim().replace(/\\/$/, '');
  const sessionId = sessionInput.value.trim();
  if (!/^https?:\/\//i.test(studioUrl) || !/^[a-f0-9]{24,64}$/.test(sessionId)) {
    statusEl.style.color = '#b91c1c';
    statusEl.textContent = 'Enter a valid http(s) Studio URL and Live Session ID.';
    return;
  }
  chrome.storage.local.set({ studioUrl, sessionId });
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;

  await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: (origin, sid) => {
      if (window.__IT_RECORDER_ACTIVE__) return;
      const script = document.createElement('script');
      script.src = origin + '/api/recorder/agent.js?session=' + encodeURIComponent(sid);
      document.head.appendChild(script);
    },
    args: [studioUrl, sessionId],
  });

  statusEl.style.color = '#047857';
  statusEl.textContent = 'Recorder attached! Navigate the page — steps stream live to Studio.';
});`;

  const files: Record<string, string> = {
    'manifest.json': manifestJson,
    'popup.html': popupHtml,
    'popup.js': popupJs,
  };

  return `#!/usr/bin/env node
// Creates the ready-to-load Chrome / Edge No-Code Recorder Extension folder
// Usage:
//   1. Run: node install-chrome-recorder-extension.mjs
//   2. Open chrome://extensions -> enable "Developer mode" -> "Load unpacked" -> select ./intelligent-testing-recorder-extension
import fs from 'fs';
import path from 'path';

const targetDir = path.resolve(process.cwd(), 'intelligent-testing-recorder-extension');
const files = ${JSON.stringify(files, null, 2)};

fs.mkdirSync(targetDir, { recursive: true });
for (const [name, content] of Object.entries(files)) {
  fs.writeFileSync(path.join(targetDir, name), content, 'utf8');
  console.log('Created:', path.join(targetDir, name));
}
console.log('\\nDone! Load this folder in chrome://extensions ("Load unpacked"):');
console.log('  ' + targetDir);
`;
}

/**
 * Generates a single-line console loader for instant zero-install live recording
 * on any open website tab.
 */
export function buildLiveCaptureLoaderSnippet(studioOrigin: string, sessionId: string): string {
  const cleanOrigin = studioOrigin.replace(/\/$/, '');
  return `(() => { const s = document.createElement('script'); s.src = '${cleanOrigin}/api/recorder/agent.js?session=${encodeURIComponent(sessionId)}'; document.head.appendChild(s); })();`;
}

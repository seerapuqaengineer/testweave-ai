import crypto from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import path from 'path';
import zlib from 'zlib';

const require = createRequire(import.meta.url);

export type RunnerMode = 'cdp' | 'local-playwright' | 'http-audit';

export interface RunnerCapabilities {
  mode: RunnerMode;
  localPlaywrightAvailable: boolean;
  cdpConfigured: boolean;
  cdpProviderHint: string | null;
  realBrowserReady: boolean;
  capabilities: {
    ariaSnapshot: boolean;
    screenshots: boolean;
    consoleErrors: boolean;
    networkFailures: boolean;
    performanceVitals: boolean;
    cookieAudit: boolean;
    authStorageState: boolean;
  };
  setupNote: string;
}

export interface BrowserConsoleEntry {
  type: 'error' | 'warning' | 'pageerror';
  text: string;
  location?: string;
}

export interface BrowserNetworkEntry {
  url: string;
  method: string;
  status: number;
  resourceType: string;
  durationMs?: number;
  failed: boolean;
  failureText?: string;
}

export interface BrowserPerformanceMetrics {
  ttfbMs: number;
  domContentLoadedMs: number;
  loadEventMs: number;
  fcpMs: number | null;
  transferBytes: number;
  requestCount: number;
}

export interface BrowserCookieAudit {
  name: string;
  domain: string;
  httpOnly: boolean;
  secure: boolean;
  sameSite: string;
}

export interface PlaywrightCapturedEvidence {
  url: string;
  finalUrl: string;
  title: string;
  httpStatus: number;
  headers: Record<string, string>;
  ariaSnapshot: string;
  html: string;
  screenshotDataUrl?: string;
  consoleErrors: BrowserConsoleEntry[];
  networkEntries: BrowserNetworkEntry[];
  performanceMetrics: BrowserPerformanceMetrics;
  cookieAudit: BrowserCookieAudit[];
}

export interface SafeStorageState {
  cookies?: Array<{
    name: string;
    value: string;
    domain: string;
    path?: string;
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: 'Strict' | 'Lax' | 'None';
  }>;
  origins?: Array<{
    origin: string;
    localStorage: Array<{ name: string; value: string }>;
  }>;
}

let cachedLocalPlaywright: boolean | null = null;

function isLocalPlaywrightInstalled(): boolean {
  if (cachedLocalPlaywright !== null) return cachedLocalPlaywright;
  try {
    require.resolve('playwright');
    cachedLocalPlaywright = true;
    return true;
  } catch {
    try {
      require.resolve('@playwright/test');
      cachedLocalPlaywright = true;
      return true;
    } catch {
      cachedLocalPlaywright = false;
      return false;
    }
  }
}

export function isValidCdpUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'ws:' && u.protocol !== 'wss:' && u.protocol !== 'http:' && u.protocol !== 'https:') {
      return false;
    }
    const host = u.hostname.toLowerCase();
    // Block cloud metadata addresses
    if (host === '169.254.169.254' || host === 'metadata.google.internal') {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function getConfiguredCdpUrl(): string | null {
  const envUrl = (process.env.PLAYWRIGHT_CDP_URL || '').trim();
  if (envUrl && isValidCdpUrl(envUrl)) return envUrl;
  return null;
}

function inferCdpProvider(cdpUrl: string | null): string | null {
  if (!cdpUrl) return null;
  const lower = cdpUrl.toLowerCase();
  if (lower.includes('browserbase')) return 'Browserbase';
  if (lower.includes('browserless')) return 'Browserless';
  if (lower.includes('steel')) return 'Steel';
  if (lower.includes('127.0.0.1') || lower.includes('localhost')) return 'Local Chromium CDP';
  return 'Remote CDP Browser';
}

export function getRunnerCapabilities(): RunnerCapabilities {
  const localPlaywrightAvailable = isLocalPlaywrightInstalled();
  const cdpUrl = getConfiguredCdpUrl();
  const cdpConfigured = Boolean(cdpUrl);
  const mode: RunnerMode = cdpConfigured
    ? 'cdp'
    : localPlaywrightAvailable
      ? 'local-playwright'
      : 'http-audit';
  const realBrowserReady = mode !== 'http-audit';

  let setupNote = '';
  if (mode === 'cdp') {
    setupNote = `Connected to ${inferCdpProvider(cdpUrl)} via PLAYWRIGHT_CDP_URL for real Chromium execution, screenshots, console, and network capture.`;
  } else if (mode === 'local-playwright') {
    setupNote =
      'Local Playwright runtime detected. Real headless Chromium execution, screenshots, console errors, and network capture are active.';
  } else {
    setupNote =
      'No Chromium/Playwright runtime is installed in this container, so AI Explore uses live HTTP/HTML audits. To enable real browser execution, either run locally after installing Playwright or configure PLAYWRIGHT_CDP_URL (Browserbase, Browserless, or Steel) in server secrets.';
  }

  return {
    mode,
    localPlaywrightAvailable,
    cdpConfigured,
    cdpProviderHint: inferCdpProvider(cdpUrl),
    realBrowserReady,
    capabilities: {
      ariaSnapshot: realBrowserReady,
      screenshots: realBrowserReady,
      consoleErrors: realBrowserReady,
      networkFailures: realBrowserReady,
      performanceVitals: realBrowserReady,
      cookieAudit: realBrowserReady,
      authStorageState: true,
    },
    setupNote,
  };
}

/**
 * Sanitizes an optional Playwright storageState JSON object supplied for authenticated
 * staging test accounts. Drops invalid entries and caps payload size.
 */
export function sanitizeStorageState(input: unknown): SafeStorageState | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const raw = input as Record<string, unknown>;
  const out: SafeStorageState = {};

  if (Array.isArray(raw.cookies)) {
    out.cookies = raw.cookies
      .slice(0, 50)
      .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
      .map((c) => {
        const sameSiteRaw = String(c.sameSite || 'Lax');
        const sameSite: 'Strict' | 'Lax' | 'None' =
          sameSiteRaw === 'Strict' || sameSiteRaw === 'None' ? sameSiteRaw : 'Lax';
        return {
          name: String(c.name || '').slice(0, 128),
          value: String(c.value || '').slice(0, 4096),
          domain: String(c.domain || '').slice(0, 255),
          path: String(c.path || '/').slice(0, 255),
          httpOnly: Boolean(c.httpOnly),
          secure: Boolean(c.secure),
          sameSite,
        };
      })
      .filter((c) => c.name.length > 0 && c.domain.length > 0);
  }

  if (Array.isArray(raw.origins)) {
    out.origins = raw.origins
      .slice(0, 10)
      .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
      .map((o) => ({
        origin: String(o.origin || '').slice(0, 255),
        localStorage: Array.isArray(o.localStorage)
          ? o.localStorage
              .slice(0, 50)
              .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
              .map((item) => ({
                name: String(item.name || '').slice(0, 128),
                value: String(item.value || '').slice(0, 4096),
              }))
              .filter((item) => item.name.length > 0)
          : [],
      }))
      .filter((o) => /^https?:\/\//i.test(o.origin));
  }

  if (!out.cookies?.length && !out.origins?.length) return undefined;
  return out;
}

/**
 * Formats cookies from a sanitized storageState into an outbound HTTP Cookie header
 * scoped strictly to the target hostname.
 */
export function buildScopedCookieHeader(
  storageState: SafeStorageState | undefined,
  targetUrl: URL,
): string | undefined {
  if (!storageState?.cookies?.length) return undefined;
  const host = targetUrl.hostname.toLowerCase();
  const matched = storageState.cookies.filter((c) => {
    const cd = c.domain.replace(/^\./, '').toLowerCase();
    return host === cd || host.endsWith(`.${cd}`);
  });
  if (matched.length === 0) return undefined;
  return matched.map((c) => `${c.name}=${c.value}`).join('; ');
}

/**
 * Captures real rendered browser evidence (ariaSnapshot, screenshot, console errors,
 * XHR/fetch failures, performance metrics, cookie security flags) when either
 * PLAYWRIGHT_CDP_URL or a local Playwright package is available.
 * Returns null cleanly when no real browser runtime is present.
 */
export async function captureWithPlaywrightIfAvailable(params: {
  url: string;
  viewport: 'desktop' | 'tablet' | 'mobile';
  storageState?: SafeStorageState;
  timeoutMs?: number;
}): Promise<PlaywrightCapturedEvidence | null> {
  const caps = getRunnerCapabilities();
  if (!caps.realBrowserReady) return null;

  let playwrightPkg: Record<string, unknown> | null = null;
  try {
    playwrightPkg = require('playwright') as Record<string, unknown>;
  } catch {
    try {
      playwrightPkg = require('@playwright/test') as Record<string, unknown>;
    } catch {
      return null;
    }
  }

  const chromium = playwrightPkg?.chromium as {
    connectOverCDP: (url: string) => Promise<Record<string, unknown>>;
    launch: (opts: Record<string, unknown>) => Promise<Record<string, unknown>>;
  } | undefined;
  if (!chromium) return null;

  const viewportSize =
    params.viewport === 'mobile'
      ? { width: 390, height: 844 }
      : params.viewport === 'tablet'
        ? { width: 768, height: 1024 }
        : { width: 1440, height: 900 };

  let browser: Record<string, unknown> | null = null;
  let context: Record<string, unknown> | null = null;

  try {
    const cdpUrl = getConfiguredCdpUrl();
    browser = cdpUrl
      ? await chromium.connectOverCDP(cdpUrl)
      : await chromium.launch({ headless: true });

    const newContext = browser.newContext as (opts: Record<string, unknown>) => Promise<Record<string, unknown>>;
    context = await newContext.call(browser, {
      viewport: viewportSize,
      ...(params.storageState ? { storageState: params.storageState } : {}),
    });

    const newPage = context.newPage as () => Promise<Record<string, unknown>>;
    const page = await newPage.call(context);

    const consoleErrors: BrowserConsoleEntry[] = [];
    const networkEntries: BrowserNetworkEntry[] = [];

    const on = page.on as (event: string, fn: (...args: unknown[]) => void) => void;
    on.call(page, 'console', (msg: unknown) => {
      const m = msg as { type: () => string; text: () => string; location?: () => { url?: string } };
      const t = m.type();
      if (t === 'error' || t === 'warning') {
        consoleErrors.push({
          type: t,
          text: String(m.text() || '').slice(0, 400),
          location: m.location?.()?.url ? String(m.location().url).slice(0, 200) : undefined,
        });
      }
    });
    on.call(page, 'pageerror', (err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      consoleErrors.push({
        type: 'pageerror',
        text: message.slice(0, 400),
      });
    });
    on.call(page, 'response', (res: unknown) => {
      const r = res as {
        url: () => string;
        status: () => number;
        request: () => { method: () => string; resourceType: () => string };
      };
      const req = r.request();
      const status = r.status();
      if (status >= 400 || networkEntries.length < 40) {
        networkEntries.push({
          url: String(r.url()).slice(0, 300),
          method: req.method(),
          status,
          resourceType: req.resourceType(),
          failed: status >= 400,
        });
      }
    });
    on.call(page, 'requestfailed', (req: unknown) => {
      const r = req as {
        url: () => string;
        method: () => string;
        resourceType: () => string;
        failure: () => { errorText?: string } | null;
      };
      networkEntries.push({
        url: String(r.url()).slice(0, 300),
        method: r.method(),
        status: 0,
        resourceType: r.resourceType(),
        failed: true,
        failureText: r.failure()?.errorText?.slice(0, 200),
      });
    });

    const goto = page.goto as (url: string, opts: Record<string, unknown>) => Promise<{
      status: () => number;
      headers: () => Record<string, string>;
    } | null>;
    const navResponse = await goto.call(page, params.url, {
      waitUntil: 'domcontentloaded',
      timeout: params.timeoutMs ?? 15000,
    });

    // Give SPA hydration a brief window to settle without hanging on long-polling sockets
    const waitForTimeout = page.waitForTimeout as (ms: number) => Promise<void>;
    await waitForTimeout.call(page, 900);

    const evaluate = page.evaluate as <T>(fn: () => T) => Promise<T>;
    const content = page.content as () => Promise<string>;
    const title = page.title as () => Promise<string>;
    const urlFn = page.url as () => string;
    const locator = page.locator as (sel: string) => { ariaSnapshot?: () => Promise<string> };
    const screenshot = page.screenshot as (opts: Record<string, unknown>) => Promise<Buffer>;
    const cookiesFn = context.cookies as () => Promise<Array<{
      name: string;
      domain: string;
      httpOnly: boolean;
      secure: boolean;
      sameSite: string;
    }>>;

    const html = await content.call(page);
    const pageTitle = await title.call(page);
    const finalUrl = urlFn.call(page);

    let ariaSnapshot = '';
    try {
      const bodyLoc = locator.call(page, 'body');
      if (typeof bodyLoc.ariaSnapshot === 'function') {
        ariaSnapshot = await bodyLoc.ariaSnapshot();
      }
    } catch {
      ariaSnapshot = '';
    }

    const perf = (await evaluate.call(page, () => {
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
      const paint = performance.getEntriesByName('first-contentful-paint')[0] as PerformanceEntry | undefined;
      const resources = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
      const transferBytes = resources.reduce((sum, r) => sum + (r.transferSize || 0), 0);
      return {
        ttfbMs: Math.round(nav ? nav.responseStart - nav.startTime : 0),
        domContentLoadedMs: Math.round(nav ? nav.domContentLoadedEventEnd - nav.startTime : 0),
        loadEventMs: Math.round(nav ? nav.loadEventEnd - nav.startTime : 0),
        fcpMs: paint ? Math.round(paint.startTime) : null,
        transferBytes: Math.round(transferBytes + (nav?.transferSize || 0)),
        requestCount: resources.length + 1,
      };
    })) as BrowserPerformanceMetrics;

    const screenshotBuf = await screenshot.call(page, { type: 'png', fullPage: false });
    const screenshotDataUrl = `data:image/png;base64,${screenshotBuf.toString('base64')}`;

    const rawCookies = await cookiesFn.call(context);
    const cookieAudit: BrowserCookieAudit[] = rawCookies.slice(0, 40).map((c) => ({
      name: c.name,
      domain: c.domain,
      httpOnly: Boolean(c.httpOnly),
      secure: Boolean(c.secure),
      sameSite: c.sameSite || 'Lax',
    }));

    return {
      url: params.url,
      finalUrl,
      title: pageTitle,
      httpStatus: navResponse?.status() ?? 0,
      headers: navResponse?.headers() ?? {},
      ariaSnapshot: ariaSnapshot.slice(0, 12000),
      html,
      screenshotDataUrl,
      consoleErrors: consoleErrors.slice(0, 40),
      networkEntries: networkEntries.slice(0, 50),
      performanceMetrics: perf,
      cookieAudit,
    };
  } catch {
    return null;
  } finally {
    try {
      const closeCtx = context?.close as (() => Promise<void>) | undefined;
      if (closeCtx) await closeCtx.call(context);
    } catch {
      // Ignore cleanup error
    }
    try {
      const closeBrowser = browser?.close as (() => Promise<void>) | undefined;
      if (closeBrowser) await closeBrowser.call(browser);
    } catch {
      // Ignore cleanup error
    }
  }
}

// ---------------------------------------------------------------------------
// Zero-dependency ZIP archive builder for downloadable standalone Playwright repos
// ---------------------------------------------------------------------------

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function sanitizeZipEntryPath(rawPath: string): string | null {
  const normalized = path.posix
    .normalize(String(rawPath || '').replace(/\\/g, '/').replace(/^\/+/, ''))
    .replace(/^(\.\.\/)+/, '');
  if (!normalized || normalized === '.' || normalized.startsWith('..') || normalized.includes('\0')) {
    return null;
  }
  return normalized;
}

export interface ZipFileEntry {
  path: string;
  content: string;
}

export function buildZipArchive(files: ZipFileEntry[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const cleanPath = sanitizeZipEntryPath(file.path);
    if (!cleanPath) continue;

    const nameBuf = Buffer.from(cleanPath, 'utf8');
    const rawData = Buffer.from(String(file.content ?? ''), 'utf8');
    const compressedData = zlib.deflateRawSync(rawData);
    const crc = crc32(rawData);

    // Local file header
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // signature
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(8, 8); // deflate
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0x5421, 12); // mod date
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressedData.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localParts.push(localHeader, nameBuf, compressedData);

    // Central directory header
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(8, 10); // deflate
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x5421, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressedData.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressedData.length;
  }

  const centralDirSize = centralParts.reduce((sum, b) => sum + b.length, 0);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(0, 4);
  endRecord.writeUInt16LE(0, 6);
  endRecord.writeUInt16LE(centralParts.length / 2, 8);
  endRecord.writeUInt16LE(centralParts.length / 2, 10);
  endRecord.writeUInt32LE(centralDirSize, 12);
  endRecord.writeUInt32LE(offset, 16);
  endRecord.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, endRecord]);
}

export function buildGitHubActionsWorkflow(framework: string, syncHintOrigin: string): string {
  const safeOrigin = /^https?:\/\//i.test(syncHintOrigin) ? syncHintOrigin.replace(/\/$/, '') : 'https://your-testweave-url';
  if (framework === 'playwright-python') {
    return `name: Playwright Python Tests
on: [push, workflow_dispatch]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-python@v5
        with:
          python-version: '3.12'
      - run: pip install -r requirements.txt && playwright install --with-deps chromium
      - run: pytest -v --junitxml=junit.xml
      - if: always()
        uses: actions/upload-artifact@v4
        with:
          name: junit-report
          path: junit.xml
# Import junit.xml into TestWeave via POST ${safeOrigin}/api/automation/import-report
`;
  }
  return `name: Playwright E2E Tests
on: [push, workflow_dispatch]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci
      - run: npx playwright install --with-deps chromium
      - run: npx playwright test
        env:
          BASE_URL: \${{ secrets.BASE_URL }}
      - if: always()
        uses: actions/upload-artifact@v4
        with:
          name: playwright-report
          path: playwright-report/
# Import playwright-report/results.json into TestWeave via POST ${safeOrigin}/api/automation/import-report
`;
}

export function hashEvidenceToken(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex').slice(0, 12);
}

export function ensureDirExists(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

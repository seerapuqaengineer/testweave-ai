import { usageSoFar } from './aiUsage.ts';
import { GoogleGenAI } from '@google/genai';
import crypto from 'crypto';
import type { Express, Request, Response } from 'express';
import {
  buildScopedCookieHeader,
  captureWithPlaywrightIfAvailable,
  getRunnerCapabilities,
  sanitizeStorageState,
  type BrowserConsoleEntry,
  type BrowserCookieAudit,
  type BrowserNetworkEntry,
  type BrowserPerformanceMetrics,
  type RunnerMode,
  type SafeStorageState,
} from './playwrightBridge.ts';

// ---------------------------------------------------------------------------
// Shared Safe Public URL Validation (blocks loopback, private, metadata IPs)
// ---------------------------------------------------------------------------

export function isSafePublicHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return false;
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === 'metadata.google.internal' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost') ||
    /^10\./.test(host) ||
    /^127\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^0\./.test(host) ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host) ||
    /^fc|^fd|^fe80:/i.test(host)
  ) {
    return false;
  }
  return true;
}

export function validateSafeHttpUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!isSafePublicHost(parsed.hostname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function normalizeRoutePattern(rawPath: string): string {
  let candidate = String(rawPath || '/').trim();
  if (/^https?:\/\//i.test(candidate)) {
    try {
      candidate = new URL(candidate).pathname;
    } catch {
      // keep raw
    }
  }
  const clean = (candidate || '/').split('?')[0].split('#')[0].trim() || '/';
  const segments = clean
    .split('/')
    .filter(Boolean)
    .map((seg) => {
      if (seg.startsWith(':')) return seg;
      if (/^\d+$/.test(seg)) return ':id';
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg)) {
        return ':id';
      }
      if (/^[0-9a-f]{20,}$/i.test(seg)) return ':id';
      return seg;
    });
  return segments.length === 0 ? '/' : `/${segments.join('/')}`;
}

function escapeSingleQuote(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function stripTags(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function safeFetchManualRedirect(
  url: string,
  options: { method?: 'GET' | 'HEAD'; timeoutMs?: number; cookieHeader?: string } = {},
  maxHops = 4,
): Promise<{ response: globalThis.Response; finalUrl: string } | { error: string }> {
  return (async () => {
    let currentUrl = url;
    const initialOrigin = validateSafeHttpUrl(url)?.origin;
    for (let hop = 0; hop <= maxHops; hop++) {
      const parsed = validateSafeHttpUrl(currentUrl);
      if (!parsed) {
        return { error: `Blocked non-public or unsupported URL: ${currentUrl}` };
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 6500);
      try {
        const headers: Record<string, string> = {
          'User-Agent': 'TestWeave-Agentic-QA/1.0 (BrowserQA-Mode)',
          Accept: 'text/html,application/xhtml+xml,application/json;q=0.8,*/*;q=0.5',
        };
        if (options.cookieHeader && initialOrigin && parsed.origin === initialOrigin) {
          headers.Cookie = options.cookieHeader;
        }
        const res = await fetch(parsed.toString(), {
          method: options.method ?? 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers,
        });
        clearTimeout(timer);
        if (res.status >= 300 && res.status < 400) {
          const location = res.headers.get('location');
          if (!location) return { response: res, finalUrl: parsed.toString() };
          const next = new URL(location, parsed.toString()).toString();
          if (!validateSafeHttpUrl(next)) {
            return { error: `Redirect blocked to non-public URL: ${next}` };
          }
          currentUrl = next;
          continue;
        }
        return { response: res, finalUrl: parsed.toString() };
      } catch (err) {
        clearTimeout(timer);
        const msg = err instanceof Error ? err.message : 'Network error';
        return { error: msg };
      }
    }
    return { error: 'Too many redirects.' };
  })();
}

// ---------------------------------------------------------------------------
// Token-Efficient Snapshot & Automated Bug / Health Auditor
// ---------------------------------------------------------------------------

type LocatorTier = 'data-testid' | 'role' | 'label' | 'placeholder' | 'semantic-css';
type RegionKind = 'nav' | 'form' | 'table' | 'modal' | 'auth' | 'search-filter' | 'crud' | 'content';

export interface SnapshotElement {
  ref: string;
  role: string;
  label: string;
  selector: string;
  tier: LocatorTier;
  region: RegionKind;
  redacted?: boolean;
  href?: string;
  inputType?: string;
  required?: boolean;
}

export interface AutoBugFinding {
  id: string;
  title: string;
  description: string;
  category:
    | 'broken-link'
    | 'http-error'
    | 'security-header'
    | 'accessibility'
    | 'form-validation'
    | 'seo-meta'
    | 'ux-safety'
    | 'functional'
    | 'console-error'
    | 'network-error'
    | 'performance';
  severity: 'Critical' | 'High' | 'Medium' | 'Low';
  priority: 'P0' | 'P1' | 'P2' | 'P3';
  routePattern: string;
  sampleUrl?: string;
  selector?: string;
  httpStatus?: number;
  evidence: string;
  recommendation: string;
  status: 'open' | 'logged' | 'dismissed';
  detectedAt: string;
}

export interface PageSnapshotResult {
  url: string;
  routePattern: string;
  title: string;
  httpStatus: number;
  contentType: string;
  viewport: 'desktop' | 'tablet' | 'mobile';
  runnerMode: RunnerMode;
  rawHtmlBytes: number;
  snapshotBytes: number;
  estimatedTokensSaved: number;
  textTree: string;
  elements: SnapshotElement[];
  headings: string[];
  internalLinks: string[];
  externalLinks: string[];
  hasAuthGate: boolean;
  hasDestructiveAction: boolean;
  missingHeaders: string[];
  screenshotDataUrl?: string;
  consoleErrors?: BrowserConsoleEntry[];
  networkEntries?: BrowserNetworkEntry[];
  performanceMetrics?: BrowserPerformanceMetrics;
  cookieAudit?: BrowserCookieAudit[];
  findings: AutoBugFinding[];
  isSpa: boolean;
  spaRoutes: string[];
  capturedAt: string;
}

function makeFindingId(): string {
  return `afind-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
}

export async function snapshotAndAuditPage(params: {
  url: string;
  baseOrigin: string;
  viewport?: 'desktop' | 'tablet' | 'mobile';
  safeMode?: boolean;
  storageState?: SafeStorageState;
}): Promise<PageSnapshotResult> {
  const viewport = params.viewport ?? 'desktop';
  const now = new Date().toISOString();
  const parsedReq = validateSafeHttpUrl(params.url);
  if (!parsedReq) {
    const routePattern = '/';
    return {
      url: params.url,
      routePattern,
      title: 'Blocked URL',
      httpStatus: 0,
      contentType: '',
      viewport,
      rawHtmlBytes: 0,
      snapshotBytes: 0,
      estimatedTokensSaved: 0,
      runnerMode: 'http-audit',
      textTree: `[BLOCKED] Non-public or invalid URL: ${params.url}`,
      elements: [],
      headings: [],
      internalLinks: [],
      externalLinks: [],
      hasAuthGate: false,
      hasDestructiveAction: false,
      missingHeaders: [],
      findings: [],
      isSpa: false,
      spaRoutes: [],
      capturedAt: now,
    };
  }

  // Prefer real Playwright/CDP headless Chromium when configured; fall back cleanly to HTTP fetch
  const pwEvidence = await captureWithPlaywrightIfAvailable({
    url: parsedReq.toString(),
    viewport,
    storageState: params.storageState,
    timeoutMs: 14000,
  });

  const runnerCaps = getRunnerCapabilities();
  let runnerMode: RunnerMode = 'http-audit';
  let finalUrl = parsedReq.toString();
  let httpStatus = 0;
  let httpStatusText = '';
  let contentType = 'text/html';
  let rawHtml = '';
  let getHeader: (name: string) => string | null = () => null;
  let screenshotDataUrl: string | undefined;
  let consoleErrors: BrowserConsoleEntry[] | undefined;
  let networkEntries: BrowserNetworkEntry[] | undefined;
  let performanceMetrics: BrowserPerformanceMetrics | undefined;
  let cookieAudit: BrowserCookieAudit[] | undefined;
  let pwAriaSnapshot = '';

  if (pwEvidence) {
    runnerMode = runnerCaps.mode;
    finalUrl = pwEvidence.finalUrl || parsedReq.toString();
    httpStatus = pwEvidence.httpStatus;
    contentType = pwEvidence.headers['content-type'] || 'text/html';
    rawHtml = pwEvidence.html.slice(0, 180_000);
    const lowerHeaders = Object.fromEntries(
      Object.entries(pwEvidence.headers).map(([k, v]) => [k.toLowerCase(), v]),
    );
    getHeader = (name: string) => lowerHeaders[name.toLowerCase()] ?? null;
    screenshotDataUrl = pwEvidence.screenshotDataUrl;
    consoleErrors = pwEvidence.consoleErrors;
    networkEntries = pwEvidence.networkEntries;
    performanceMetrics = pwEvidence.performanceMetrics;
    cookieAudit = pwEvidence.cookieAudit;
    pwAriaSnapshot = pwEvidence.ariaSnapshot;
  } else {
    const cookieHeader = buildScopedCookieHeader(params.storageState, parsedReq);
    const fetched = await safeFetchManualRedirect(parsedReq.toString(), {
      method: 'GET',
      timeoutMs: 7000,
      cookieHeader,
    });
    if ('error' in fetched) {
      const rp = normalizeRoutePattern(parsedReq.pathname);
      return {
        url: parsedReq.toString(),
        routePattern: rp,
        title: `Unreachable (${rp})`,
        httpStatus: 0,
        contentType: '',
        viewport,
        runnerMode: 'http-audit',
        rawHtmlBytes: 0,
        snapshotBytes: 0,
        estimatedTokensSaved: 0,
        textTree: `[UNREACHABLE] ${parsedReq.toString()} — ${fetched.error}`,
        elements: [],
        headings: [],
        internalLinks: [],
        externalLinks: [],
        hasAuthGate: false,
        hasDestructiveAction: false,
        missingHeaders: [],
        findings: [
          {
            id: makeFindingId(),
            title: `Route ${rp} unreachable`,
            description: `Automated agent could not fetch ${parsedReq.toString()} during exploration.`,
            category: 'http-error',
            severity: 'High',
            priority: 'P1',
            routePattern: rp,
            sampleUrl: parsedReq.toString(),
            evidence: fetched.error,
            recommendation: 'Verify DNS, TLS certificate, uptime, and firewall/CORS accessibility for this route.',
            status: 'open',
            detectedAt: now,
          },
        ],
        isSpa: false,
        spaRoutes: [],
        capturedAt: now,
      };
    }
    const { response: res, finalUrl: resolvedFinalUrl } = fetched;
    finalUrl = resolvedFinalUrl;
    httpStatus = res.status;
    httpStatusText = res.statusText || '';
    contentType = res.headers.get('content-type') || '';
    rawHtml = (await res.text()).slice(0, 180_000);
    getHeader = (name: string) => res.headers.get(name);
  }

  const finalParsed = new URL(finalUrl);
  const routePattern = normalizeRoutePattern(finalParsed.pathname);
  const rawHtmlBytes = Buffer.byteLength(rawHtml, 'utf8');
  const findings: AutoBugFinding[] = [];
  const res = {
    status: httpStatus,
    statusText: httpStatusText,
    headers: { get: getHeader },
  };

  // 1. HTTP status check
  if (res.status >= 400) {
    findings.push({
      id: makeFindingId(),
      title: `HTTP ${res.status} error on ${routePattern}`,
      description: `Requesting ${finalUrl} returned status code HTTP ${res.status}.`,
      category: 'http-error',
      severity: res.status >= 500 ? 'Critical' : 'High',
      priority: res.status >= 500 ? 'P0' : 'P1',
      routePattern,
      sampleUrl: finalUrl,
      httpStatus: res.status,
      evidence: `GET ${finalUrl} → HTTP ${res.status} ${res.statusText || ''}`.trim(),
      recommendation:
        res.status >= 500
          ? 'Inspect server logs and fix the unhandled exception before release.'
          : 'Confirm whether this route should exist or update broken links pointing to it.',
      status: 'open',
      detectedAt: now,
    });
  }

  // 2. Security headers check (BrowserQA-style passive security sweep)
  const missingHeaders: string[] = [];
  const csp = res.headers.get('content-security-policy');
  const xfo = res.headers.get('x-frame-options');
  const xcto = res.headers.get('x-content-type-options');
  const hsts = res.headers.get('strict-transport-security');
  const referrer = res.headers.get('referrer-policy');

  if (!csp) missingHeaders.push('Content-Security-Policy');
  if (!xfo && !(csp && /frame-ancestors/i.test(csp))) missingHeaders.push('X-Frame-Options');
  if (!xcto) missingHeaders.push('X-Content-Type-Options');
  if (finalParsed.protocol === 'https:' && !hsts) missingHeaders.push('Strict-Transport-Security');
  if (!referrer) missingHeaders.push('Referrer-Policy');

  if (missingHeaders.length >= 2) {
    findings.push({
      id: makeFindingId(),
      title: `Missing security headers on ${routePattern}`,
      description: `Response for ${routePattern} omitted ${missingHeaders.length} recommended browser defense headers.`,
      category: 'security-header',
      severity: missingHeaders.includes('Content-Security-Policy') ? 'Medium' : 'Low',
      priority: 'P2',
      routePattern,
      sampleUrl: finalUrl,
      httpStatus: res.status,
      evidence: `Missing headers: ${missingHeaders.join(', ')}`,
      recommendation: 'Configure CSP, X-Frame-Options (or frame-ancestors), X-Content-Type-Options: nosniff, Referrer-Policy, and HSTS on HTTPS.',
      status: 'open',
      detectedAt: now,
    });
  }

  if (finalParsed.protocol === 'http:') {
    findings.push({
      id: makeFindingId(),
      title: `Unencrypted HTTP transport on ${routePattern}`,
      description: `Page is served over plain HTTP instead of HTTPS.`,
      category: 'security-header',
      severity: 'High',
      priority: 'P1',
      routePattern,
      sampleUrl: finalUrl,
      evidence: `Scheme is http:// (${finalUrl})`,
      recommendation: 'Enforce HTTPS with a 301 redirect and enable HSTS.',
      status: 'open',
      detectedAt: now,
    });
  }

  // 3. Title, lang & headings
  const titleMatch = rawHtml.match(/<title[^>]*>([\s\S]{0,200}?)<\/title>/i);
  const title = titleMatch ? stripTags(titleMatch[1]).slice(0, 120) : '';
  const hasHtmlLang = /<html\b[^>]*\blang=["'][^"']+["']/i.test(rawHtml);
  const isSpa =
    /<div[^>]+id=["'](root|app|__next|__nuxt|svelte)["']/i.test(rawHtml) ||
    /<script[^>]+type=["']module["'][^>]+src=/i.test(rawHtml);

  if (!title && contentType.includes('text/html')) {
    findings.push({
      id: makeFindingId(),
      title: `Missing <title> on ${routePattern}`,
      description: `The page does not define a document title, hurting tab usability and screen readers.`,
      category: 'seo-meta',
      severity: 'Low',
      priority: 'P3',
      routePattern,
      sampleUrl: finalUrl,
      evidence: '<title> tag absent or empty in HTML head.',
      recommendation: 'Add a unique, descriptive <title> element for this route.',
      status: 'open',
      detectedAt: now,
    });
  }
  if (!hasHtmlLang && contentType.includes('text/html')) {
    findings.push({
      id: makeFindingId(),
      title: `Missing lang attribute on <html> (${routePattern})`,
      description: 'Assistive technologies need <html lang="..."> to choose the right pronunciation profile.',
      category: 'accessibility',
      severity: 'Low',
      priority: 'P3',
      routePattern,
      sampleUrl: finalUrl,
      evidence: 'No lang attribute found on opening <html> tag.',
      recommendation: 'Add lang="en" (or appropriate BCP 47 tag) to the root <html> element.',
      status: 'open',
      detectedAt: now,
    });
  }

  const headings: string[] = [];
  const headingRe = /<h([1-3])\b[^>]*>([\s\S]{0,220}?)<\/h\1>/gi;
  let hm: RegExpExecArray | null;
  let hasH1 = false;
  while ((hm = headingRe.exec(rawHtml)) && headings.length < 10) {
    if (hm[1] === '1') hasH1 = true;
    const text = stripTags(hm[2]).slice(0, 90);
    if (text) headings.push(`h${hm[1]}: ${text}`);
  }
  if (!hasH1 && !isSpa && contentType.includes('text/html') && res.status < 400) {
    findings.push({
      id: makeFindingId(),
      title: `Missing primary <h1> heading on ${routePattern}`,
      description: 'No H1 heading was detected on the rendered document.',
      category: 'accessibility',
      severity: 'Low',
      priority: 'P3',
      routePattern,
      sampleUrl: finalUrl,
      evidence: headings.length ? `Found: ${headings.slice(0, 3).join(', ')}` : 'Zero headings found.',
      recommendation: 'Include one clear <h1> describing the main purpose of this page.',
      status: 'open',
      detectedAt: now,
    });
  }

  // 4. Token-efficient @ref element snapshot + accessibility/form audits
  const elements: SnapshotElement[] = [];
  const seenSelectors = new Set<string>();
  let refCounter = 1;
  let hasAuthGate = /\/(login|signin|sign-in|auth|sso|signup|register)\b/i.test(routePattern);
  let hasDestructiveAction = false;
  let unlabeledInputsCount = 0;
  let unlabeledButtonsCount = 0;
  let deadLinksCount = 0;
  let missingAltImages = 0;

  const pushElement = (el: Omit<SnapshotElement, 'ref'>) => {
    if (elements.length >= 40) return;
    if (seenSelectors.has(el.selector)) return;
    seenSelectors.add(el.selector);
    elements.push({ ref: `@e${refCounter++}`, ...el });
  };

  // Inputs / selects / textareas (always mask password fields like BrowserQA!)
  const inputRe = /<(input|select|textarea)\b([^>]{0,700})>/gi;
  let im: RegExpExecArray | null;
  while ((im = inputRe.exec(rawHtml)) && elements.length < 35) {
    const tag = im[1].toLowerCase();
    const attrs = im[2];
    const type = (attrs.match(/\btype=["']([^"']+)["']/i)?.[1] || (tag === 'input' ? 'text' : tag)).toLowerCase();
    if (type === 'hidden') continue;
    const testId = attrs.match(/\bdata-testid=["']([^"']+)["']/i)?.[1] || '';
    const ariaLabel = attrs.match(/\baria-label=["']([^"']+)["']/i)?.[1] || '';
    const placeholder = attrs.match(/\bplaceholder=["']([^"']+)["']/i)?.[1] || '';
    const name = attrs.match(/\bname=["']([^"']+)["']/i)?.[1] || '';
    const id = attrs.match(/\bid=["']([^"']+)["']/i)?.[1] || '';
    const autocomplete = attrs.match(/\bautocomplete=["']([^"']+)["']/i)?.[1] || '';
    const required = /\brequired\b/i.test(attrs);
    const hasLabelFor = id ? new RegExp(`<label\\b[^>]*for=["']${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`, 'i').test(rawHtml) : false;

    const isSecret = type === 'password' || /password|passcode|secret|api[_-]?key|token/i.test(`${name} ${id}`);
    if (type === 'password') {
      hasAuthGate = true;
      if (finalParsed.protocol === 'http:') {
        findings.push({
          id: makeFindingId(),
          title: `Password input over plain HTTP on ${routePattern}`,
          description: 'Credentials entered into this password field would be transmitted without encryption.',
          category: 'security-header',
          severity: 'Critical',
          priority: 'P0',
          routePattern,
          sampleUrl: finalUrl,
          selector: testId ? `[data-testid="${testId}"]` : name ? `input[name="${name}"]` : 'input[type="password"]',
          evidence: `Detected <input type="password" name="${name || id || 'unnamed'}"> on HTTP page.`,
          recommendation: 'Serve all authentication pages strictly over HTTPS.',
          status: 'open',
          detectedAt: now,
        });
      }
      if (!autocomplete) {
        findings.push({
          id: makeFindingId(),
          title: `Password field missing autocomplete hint on ${routePattern}`,
          description: 'Setting autocomplete="current-password" or "new-password" improves password manager compatibility.',
          category: 'form-validation',
          severity: 'Low',
          priority: 'P3',
          routePattern,
          sampleUrl: finalUrl,
          selector: testId ? `[data-testid="${testId}"]` : name ? `input[name="${name}"]` : 'input[type="password"]',
          evidence: `Password input lacks autocomplete attribute.`,
          recommendation: 'Add autocomplete="current-password" (login) or "new-password" (signup/reset).',
          status: 'open',
          detectedAt: now,
        });
      }
    }

    if (!ariaLabel && !hasLabelFor && !placeholder) {
      unlabeledInputsCount += 1;
    }

    const label = isSecret
      ? `${ariaLabel || placeholder || name || 'Password'} [REDACTED]`
      : ariaLabel || placeholder || name || id || testId || `${tag} (${type})`;

    let selector = '';
    let tier: LocatorTier = 'semantic-css';
    if (testId) {
      selector = `[data-testid="${testId}"]`;
      tier = 'data-testid';
    } else if (ariaLabel) {
      selector = `page.getByLabel('${escapeSingleQuote(ariaLabel)}')`;
      tier = 'label';
    } else if (placeholder) {
      selector = `page.getByPlaceholder('${escapeSingleQuote(placeholder)}')`;
      tier = 'placeholder';
    } else if (name) {
      selector = `${tag}[name="${name}"]`;
    } else if (id) {
      selector = `#${id}`;
    } else {
      selector = `${tag}[type="${type}"]`;
    }

    const combined = `${type} ${name} ${id} ${placeholder} ${ariaLabel}`.toLowerCase();
    const region: RegionKind = isSecret || /\b(login|email|otp|mfa|signin|auth)\b/.test(combined)
      ? 'auth'
      : type === 'search' || /\b(search|filter|query)\b/.test(combined)
        ? 'search-filter'
        : 'form';

    pushElement({
      role: tag === 'select' ? 'combobox' : type === 'checkbox' ? 'checkbox' : type === 'radio' ? 'radio' : 'textbox',
      label: label.slice(0, 72),
      selector,
      tier,
      region,
      redacted: isSecret,
      inputType: type,
      required,
    });
  }

  if (unlabeledInputsCount > 0) {
    findings.push({
      id: makeFindingId(),
      title: `${unlabeledInputsCount} form input(s) missing accessible labels on ${routePattern}`,
      description: 'Inputs without <label for>, aria-label, or placeholder reduce accessibility and make automation brittle.',
      category: 'accessibility',
      severity: 'Medium',
      priority: 'P2',
      routePattern,
      sampleUrl: finalUrl,
      evidence: `${unlabeledInputsCount} input/select/textarea element(s) lacked associated label metadata.`,
      recommendation: 'Add explicit <label htmlFor="..."> or aria-label attributes to every form control.',
      status: 'open',
      detectedAt: now,
    });
  }

  // Buttons
  const buttonRe = /<button\b([^>]*)>([\s\S]{0,200}?)<\/button>/gi;
  let bm: RegExpExecArray | null;
  while ((bm = buttonRe.exec(rawHtml)) && elements.length < 38) {
    const attrs = bm[1];
    const text = stripTags(bm[2]).slice(0, 70);
    const testId = attrs.match(/\bdata-testid=["']([^"']+)["']/i)?.[1] || '';
    const ariaLabel = attrs.match(/\baria-label=["']([^"']+)["']/i)?.[1] || '';
    const label = text || ariaLabel || testId;
    if (!label) {
      unlabeledButtonsCount += 1;
      continue;
    }
    if (/\b(delete|remove|cancel subscription|pay now|charge|terminate|purge|refund|destroy)\b/i.test(label)) {
      hasDestructiveAction = true;
    }
    const selector = testId
      ? `[data-testid="${testId}"]`
      : `page.getByRole('button', { name: '${escapeSingleQuote(label)}' })`;
    const tier: LocatorTier = testId ? 'data-testid' : 'role';
    const region: RegionKind = /\b(sign in|log in|login|sign up|register|verify)\b/i.test(label)
      ? 'auth'
      : /\b(delete|create|save|edit|update|add)\b/i.test(label)
        ? 'crud'
        : 'form';
    pushElement({ role: 'button', label, selector, tier, region });
  }

  if (unlabeledButtonsCount > 0) {
    findings.push({
      id: makeFindingId(),
      title: `${unlabeledButtonsCount} button(s) missing accessible name on ${routePattern}`,
      description: 'Icon-only or empty buttons lack text or aria-label, leaving screen reader users and Playwright role locators blind.',
      category: 'accessibility',
      severity: 'Medium',
      priority: 'P2',
      routePattern,
      sampleUrl: finalUrl,
      evidence: `${unlabeledButtonsCount} <button> element(s) had empty text content and no aria-label.`,
      recommendation: 'Add visible text or an aria-label describing each button action.',
      status: 'open',
      detectedAt: now,
    });
  }

  // Links (internal & external + dead link check)
  const internalLinksSet = new Set<string>();
  const externalLinksSet = new Set<string>();
  const linkRe = /<a\b([^>]*href=["']([^"']*)["'][^>]*)>([\s\S]{0,160}?)<\/a>/gi;
  let lm: RegExpExecArray | null;
  while ((lm = linkRe.exec(rawHtml))) {
    const attrs = lm[1];
    const rawHref = lm[2].trim();
    const label = stripTags(lm[3]).slice(0, 60) || attrs.match(/\baria-label=["']([^"']+)["']/i)?.[1] || '';
    if (!rawHref || rawHref === '#' || /^javascript:/i.test(rawHref)) {
      deadLinksCount += 1;
      continue;
    }
    if (rawHref.startsWith('mailto:') || rawHref.startsWith('tel:')) continue;
    try {
      const resolved = new URL(rawHref, finalUrl);
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;
      if (resolved.origin === params.baseOrigin) {
        const lp = normalizeRoutePattern(resolved.pathname);
        if (!/\.(png|jpe?g|gif|svg|webp|ico|css|js|pdf|zip|woff2?)$/i.test(resolved.pathname)) {
          internalLinksSet.add(lp);
        }
        if (label && elements.length < 40) {
          const testId = attrs.match(/\bdata-testid=["']([^"']+)["']/i)?.[1] || '';
          pushElement({
            role: 'link',
            label,
            selector: testId
              ? `[data-testid="${testId}"]`
              : `page.getByRole('link', { name: '${escapeSingleQuote(label)}' })`,
            tier: testId ? 'data-testid' : 'role',
            region: 'nav',
            href: lp,
          });
        }
      } else {
        externalLinksSet.add(resolved.origin);
      }
    } catch {
      // malformed href
    }
  }

  if (deadLinksCount >= 2) {
    findings.push({
      id: makeFindingId(),
      title: `${deadLinksCount} placeholder/dead links (# or javascript:) on ${routePattern}`,
      description: 'Anchor elements pointing to "#" or "javascript:" often indicate stubbed actions or broken keyboard navigation.',
      category: 'broken-link',
      severity: 'Low',
      priority: 'P3',
      routePattern,
      sampleUrl: finalUrl,
      evidence: `Found ${deadLinksCount} <a> tag(s) with empty, "#", or "javascript:" href.`,
      recommendation: 'Use real URLs for navigation links or switch interactive triggers to semantic <button> elements.',
      status: 'open',
      detectedAt: now,
    });
  }

  // Images missing alt text
  const imgRe = /<img\b([^>]*)>/gi;
  let imgM: RegExpExecArray | null;
  while ((imgM = imgRe.exec(rawHtml))) {
    if (!/\balt\s*=/i.test(imgM[1])) {
      missingAltImages += 1;
    }
  }
  if (missingAltImages > 0) {
    findings.push({
      id: makeFindingId(),
      title: `${missingAltImages} image(s) missing alt attribute on ${routePattern}`,
      description: 'Images without alt attributes degrade accessibility for screen-reader users.',
      category: 'accessibility',
      severity: 'Low',
      priority: 'P3',
      routePattern,
      sampleUrl: finalUrl,
      evidence: `${missingAltImages} <img> element(s) lack an alt attribute.`,
      recommendation: 'Add meaningful alt text (or alt="" for purely decorative images).',
      status: 'open',
      detectedAt: now,
    });
  }

  if (hasDestructiveAction && params.safeMode) {
    findings.push({
      id: makeFindingId(),
      title: `Sensitive/destructive control detected on ${routePattern}`,
      description: 'Safe Mode paused before exercising a potentially destructive action (e.g., Delete, Pay, Refund).',
      category: 'ux-safety',
      severity: 'Medium',
      priority: 'P2',
      routePattern,
      sampleUrl: finalUrl,
      evidence: 'Destructive keyword detected on button control during Safe Mode sweep.',
      recommendation: 'Confirm destructive actions require an explicit confirmation dialog and proper authorization checks.',
      status: 'open',
      detectedAt: now,
    });
  }

  // SPA bundle inspection (real routes & test IDs from same-origin JS)
  const spaRoutesSet = new Set<string>();
  if (isSpa && elements.length < 6) {
    const scriptRe = /<script\b[^>]*\bsrc=["']([^"']+\.m?js(?:\?[^"']*)?)["'][^>]*>/gi;
    let sm: RegExpExecArray | null;
    let checked = 0;
    while ((sm = scriptRe.exec(rawHtml)) && checked < 2) {
      checked += 1;
      try {
        const sUrl = new URL(sm[1], finalUrl);
        if (sUrl.origin !== params.baseOrigin) continue;
        const jsFetch = await safeFetchManualRedirect(sUrl.toString(), { timeoutMs: 4500 });
        if ('error' in jsFetch || !jsFetch.response.ok) continue;
        const jsText = (await jsFetch.response.text()).slice(0, 2_000_000);
        for (const m of jsText.matchAll(/\bpath\s*:\s*["'](\/[a-zA-Z0-9_:\-\/]{1,60})["']/g)) {
          const cand = m[1];
          if (!cand.startsWith('/api/') && !cand.startsWith('/assets/') && !/\.(js|css|png|svg|json)$/i.test(cand)) {
            const norm = normalizeRoutePattern(cand);
            spaRoutesSet.add(norm);
            internalLinksSet.add(norm);
          }
          if (spaRoutesSet.size >= 25) break;
        }
        for (const m of jsText.matchAll(/["']data-testid["']\s*:\s*["']([a-zA-Z0-9_\-]{2,60})["']/g)) {
          pushElement({
            role: 'element',
            label: m[1],
            selector: `[data-testid="${m[1]}"]`,
            tier: 'data-testid',
            region: 'content',
          });
          if (elements.length >= 38) break;
        }
      } catch {
        // skip unreachable script
      }
    }
  }

  // Real Playwright/CDP runtime evidence checks (console errors, failed XHR/fetch, cookie flags, slow load)
  if (consoleErrors && consoleErrors.length > 0) {
    const severeConsole = consoleErrors.filter((c) => c.type === 'pageerror' || c.type === 'error');
    if (severeConsole.length > 0) {
      findings.push({
        id: makeFindingId(),
        title: `${severeConsole.length} runtime console/JS error(s) on ${routePattern}`,
        description: 'Unhandled JavaScript exceptions or console errors occurred while rendering this route in Chromium.',
        category: 'console-error',
        severity: severeConsole.some((c) => c.type === 'pageerror') ? 'High' : 'Medium',
        priority: 'P1',
        routePattern,
        sampleUrl: finalUrl,
        evidence: severeConsole.slice(0, 3).map((e) => e.text).join(' | ').slice(0, 320),
        recommendation: 'Fix the failing script or unhandled promise rejection and re-run verification.',
        status: 'open',
        detectedAt: now,
      });
    }
  }
  if (networkEntries && networkEntries.length > 0) {
    const failedReqs = networkEntries.filter((n) => n.failed);
    if (failedReqs.length > 0) {
      findings.push({
        id: makeFindingId(),
        title: `${failedReqs.length} failed network request(s) on ${routePattern}`,
        description: 'One or more API/XHR or asset requests returned 4xx/5xx or failed to complete during page load.',
        category: 'network-error',
        severity: failedReqs.some((n) => n.status >= 500 || n.status === 0) ? 'High' : 'Medium',
        priority: 'P1',
        routePattern,
        sampleUrl: finalUrl,
        evidence: failedReqs.slice(0, 3).map((n) => `${n.method} ${n.url} (${n.status || n.failureText || 'ERR'})`).join(' | ').slice(0, 320),
        recommendation: 'Resolve the broken endpoint, CORS policy, or missing asset before release.',
        status: 'open',
        detectedAt: now,
      });
    }
  }
  if (cookieAudit && cookieAudit.length > 0 && finalParsed.protocol === 'https:') {
    const insecureCookies = cookieAudit.filter((c) => !c.secure || !c.httpOnly);
    if (insecureCookies.length > 0) {
      findings.push({
        id: makeFindingId(),
        title: `${insecureCookies.length} cookie(s) missing Secure/HttpOnly flag on ${routePattern}`,
        description: 'Cookies without Secure or HttpOnly flags are exposed to interception or client-side scripts.',
        category: 'security-header',
        severity: 'Medium',
        priority: 'P2',
        routePattern,
        sampleUrl: finalUrl,
        evidence: insecureCookies
          .slice(0, 4)
          .map((c) => `${c.name} (Secure=${c.secure}, HttpOnly=${c.httpOnly}, SameSite=${c.sameSite})`)
          .join(', '),
        recommendation: 'Set Secure, HttpOnly, and SameSite=Lax/Strict flags on session and sensitive cookies.',
        status: 'open',
        detectedAt: now,
      });
    }
  }
  if (performanceMetrics && (performanceMetrics.ttfbMs > 1500 || (performanceMetrics.fcpMs ?? 0) > 3500)) {
    findings.push({
      id: makeFindingId(),
      title: `Slow initial render on ${routePattern}`,
      description: 'Page timing exceeded target responsiveness thresholds during headless Chromium load.',
      category: 'performance',
      severity: 'Low',
      priority: 'P3',
      routePattern,
      sampleUrl: finalUrl,
      evidence: `TTFB: ${performanceMetrics.ttfbMs}ms · FCP: ${performanceMetrics.fcpMs ?? 'n/a'}ms · Load: ${performanceMetrics.loadEventMs}ms · Requests: ${performanceMetrics.requestCount}`,
      recommendation: 'Optimize server TTFB, defer non-critical bundles, and compress large media assets.',
      status: 'open',
      detectedAt: now,
    });
  }

  // Build compact, token-efficient BrowserQA-style text snapshot!
  const lines: string[] = [
    `PAGE ${routePattern} | HTTP ${res.status} | viewport=${viewport} | mode=${runnerMode}${isSpa ? ' | SPA' : ''}`,
    `Title: ${title || '(none)'}`,
  ];
  if (headings.length > 0) lines.push(`Headings: ${headings.slice(0, 6).join(' · ')}`);
  if (hasAuthGate) lines.push('State: [AUTH_GATE detected — password/secret fields redacted]');
  if (hasDestructiveAction) lines.push('State: [DESTRUCTIVE_CONTROL detected — Safe Mode guarded]');
  if (missingHeaders.length > 0) lines.push(`Missing headers: ${missingHeaders.join(', ')}`);
  if (pwAriaSnapshot) {
    lines.push('ARIA Accessibility Tree (Playwright):');
    lines.push(pwAriaSnapshot.slice(0, 3200));
  }
  if (elements.length > 0) {
    lines.push('Interactive Elements:');
    for (const el of elements.slice(0, 28)) {
      const target = el.href ? ` -> ${el.href}` : '';
      const reqTag = el.required ? ' *required' : '';
      lines.push(`  ${el.ref} [${el.role}] "${el.label}"${target}${reqTag} | ${el.selector}`);
    }
  } else {
    lines.push('Interactive Elements: (none visible in static HTML — check SPA routes)');
  }
  const internalLinks = Array.from(internalLinksSet).slice(0, 20);
  if (internalLinks.length > 0) lines.push(`Internal Routes: ${internalLinks.join(', ')}`);
  const externalLinks = Array.from(externalLinksSet).slice(0, 8);
  if (externalLinks.length > 0) lines.push(`External Origins (Safe Mode gated): ${externalLinks.join(', ')}`);

  const textTree = lines.join('\n');
  const snapshotBytes = Buffer.byteLength(textTree, 'utf8');
  const estimatedTokensSaved = Math.max(0, Math.round((rawHtmlBytes - snapshotBytes) / 4));

  return {
    url: finalUrl,
    routePattern,
    title: title || routePattern,
    httpStatus: res.status,
    contentType,
    viewport,
    runnerMode,
    rawHtmlBytes,
    snapshotBytes,
    estimatedTokensSaved,
    textTree,
    elements,
    headings,
    internalLinks,
    externalLinks,
    hasAuthGate,
    hasDestructiveAction,
    missingHeaders,
    screenshotDataUrl,
    consoleErrors,
    networkEntries,
    performanceMetrics,
    cookieAudit,
    findings,
    isSpa,
    spaRoutes: Array.from(spaRoutesSet),
    capturedAt: now,
  };
}

// ---------------------------------------------------------------------------
// Playwright Spec Compiler from Discovered Flows + Ranked Locators
// ---------------------------------------------------------------------------

function buildPlaywrightSpec(params: {
  projectName: string;
  baseUrl: string;
  flows: Array<{
    title: string;
    startRoute: string;
    steps: Array<{
      action: string;
      targetLabel: string;
      locator: string;
      toRoute: string;
      expectedOutcome: string;
    }>;
  }>;
}): string {
  const cleanBase = params.baseUrl.replace(/\/$/, '');
  const lines: string[] = [
    `import { test, expect } from '@playwright/test';`,
    ``,
    `// Generated autonomously by TestWeave AI Agent (BrowserQA Mode)`,
    `// Project: ${params.projectName}`,
    `const BASE_URL = process.env.BASE_URL ?? '${escapeSingleQuote(cleanBase)}';`,
    ``,
  ];

  if (params.flows.length === 0) {
    lines.push(
      `test('smoke: landing page loads cleanly', async ({ page }) => {`,
      `  await page.goto(BASE_URL);`,
      `  await expect(page).toHaveTitle(/.+/);`,
      `});`,
    );
    return lines.join('\n');
  }

  for (const flow of params.flows) {
    const safeName = escapeSingleQuote(flow.title || 'discovered flow');
    lines.push(`test('${safeName}', async ({ page }) => {`);
    const startPath = flow.startRoute.startsWith('/') ? flow.startRoute : `/${flow.startRoute}`;
    lines.push(`  await page.goto(\`\${BASE_URL}${startPath === '/' ? '' : startPath}\`);`);
    for (const step of flow.steps.slice(0, 10)) {
      const action = step.action.toLowerCase();
      const rawLoc = (step.locator || '').trim();
      const pwExpr = rawLoc.startsWith('page.')
        ? rawLoc
        : rawLoc.startsWith('getBy')
          ? `page.${rawLoc}`
          : `page.locator('${escapeSingleQuote(rawLoc || 'body')}')`;
      if (action.includes('nav') || action.includes('open')) {
        const dest = step.toRoute?.startsWith('/') ? step.toRoute : startPath;
        lines.push(`  await page.goto(\`\${BASE_URL}${dest === '/' ? '' : dest}\`);`);
      } else if (action.includes('fill') || action.includes('type')) {
        const isSecret = /password|passcode|secret|token/i.test(step.targetLabel);
        const val = isSecret ? `process.env.TEST_PASSWORD ?? ''` : `'sample-value'`;
        lines.push(`  await ${pwExpr}.fill(${val});`);
      } else if (action.includes('assert') || action.includes('verify')) {
        lines.push(`  await expect(${pwExpr}).toBeVisible();`);
      } else {
        lines.push(`  await ${pwExpr}.click();`);
      }
      if (step.expectedOutcome) {
        lines.push(`  // Expect: ${step.expectedOutcome.replace(/\n/g, ' ').slice(0, 110)}`);
      }
    }
    lines.push(`});`, ``);
  }

  return lines.join('\n').trim() + '\n';
}

// ---------------------------------------------------------------------------
// Register SSE Autonomous QA Agent Endpoint + MCP JSON-RPC Server Endpoint
// ---------------------------------------------------------------------------

export function registerAgenticQaRoutes(
  app: Express,
  getGeminiClient: () => GoogleGenAI,
): void {
  app.post('/api/agent/qa-browser/run', async (req: Request, res: Response) => {
    const {
      projectName = 'QA Project',
      environmentName = 'QA',
      baseUrl = '',
      goal = 'Explore the site autonomously, map routes and resilient Playwright locators, generate user flows and requirements, and flag real bugs/accessibility/security issues.',
      viewport = 'desktop',
      safeMode = true,
      maxPages = 5,
      excludePatterns = ['/logout', '/signout', '/admin/*', '/billing/*', 'delete'],
      knowledgeBaseContext = '',
      storageState: rawStorageState,
    } = req.body ?? {};
    const storageState = sanitizeStorageState(rawStorageState);

    const parsedBase = validateSafeHttpUrl(String(baseUrl || ''));
    if (!parsedBase) {
      res.status(400).json({
        error: 'Provide a valid public http:// or https:// target URL for autonomous exploration.',
      });
      return;
    }

    const cappedMaxPages = Math.min(Math.max(Number(maxPages) || 5, 1), 8);
    const safeViewport: 'desktop' | 'tablet' | 'mobile' =
      viewport === 'tablet' || viewport === 'mobile' ? viewport : 'desktop';
    const safeExcludes = Array.isArray(excludePatterns)
      ? excludePatterns.map((x) => String(x).trim().toLowerCase()).filter(Boolean).slice(0, 20)
      : [];

    // Set up Server-Sent Events (SSE) stream
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;
    // Not req: that one closes as soon as the request has been read
    res.on('close', () => {
      closed = true;
    });

    const emit = (event: string, data: unknown) => {
      if (closed || res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const traceStep = (
      kind: string,
      title: string,
      detail?: string,
      extra?: { toolName?: string; routePattern?: string },
    ) => {
      emit('trace', {
        id: `tr-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        kind,
        title,
        detail,
        toolName: extra?.toolName,
        routePattern: extra?.routePattern,
        timestamp: new Date().toISOString(),
      });
    };

    const isExcluded = (routePath: string): string | null => {
      const lower = routePath.toLowerCase();
      for (const pat of safeExcludes) {
        if (pat.includes('*')) {
          const rx = new RegExp(pat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\\\*/g, '.*'), 'i');
          if (rx.test(lower)) return pat;
        } else if (lower.includes(pat)) {
          return pat;
        }
      }
      return null;
    };

    const visitedSnapshots = new Map<string, PageSnapshotResult>();
    const allBugs: AutoBugFinding[] = [];
    const bugFingerprints = new Set<string>();
    const addBug = (bug: AutoBugFinding) => {
      const fp = `${bug.routePattern}::${bug.category}::${bug.title.toLowerCase()}`;
      if (bugFingerprints.has(fp)) return;
      bugFingerprints.add(fp);
      allBugs.push(bug);
      emit('bug', bug);
    };

    const agentFlows: Array<{
      id: string;
      title: string;
      moduleName: string;
      startRoute: string;
      description: string;
      acceptanceCriteria: string;
      priority: 'P0' | 'P1' | 'P2' | 'P3';
      observedStates: string[];
      steps: Array<{
        fromRoute: string;
        action: string;
        targetLabel: string;
        locator: string;
        toRoute: string;
        expectedOutcome: string;
      }>;
      lastDiscoveredAt: string;
    }> = [];

    const agentQuestions: Array<{
      id: string;
      category: 'auth' | 'test-input' | 'destructive' | 'business-rule';
      routePattern: string;
      branchLabel: string;
      question: string;
      rationale: string;
      quickOptions: string[];
      status: 'pending';
      createdAt: string;
    }> = [];

    try {
      const ai = getGeminiClient();
      const activeCaps = getRunnerCapabilities();
      traceStep(
        'status',
        `Agent initialized for ${parsedBase.origin} (${activeCaps.mode})`,
        `Engine: ${activeCaps.realBrowserReady ? activeCaps.cdpProviderHint || 'Local Playwright Chromium' : 'HTTP Audit Fallback (set PLAYWRIGHT_CDP_URL for real Chromium)'} · Viewport: ${safeViewport} · Safe Mode: ${safeMode ? 'ON' : 'OFF'}${storageState ? ' · Auth session loaded' : ''}`,
      );

      // Step 1: Take initial entry snapshot immediately so user sees live output fast!
      traceStep('tool_call', `open_page("${parsedBase.pathname || '/'}")`, 'Capturing token-efficient @ref snapshot & auditing headers/a11y…', {
        toolName: 'open_page',
        routePattern: normalizeRoutePattern(parsedBase.pathname),
      });

      const entrySnap = await snapshotAndAuditPage({
        url: parsedBase.toString(),
        baseOrigin: parsedBase.origin,
        viewport: safeViewport,
        safeMode: Boolean(safeMode),
        storageState,
      });
      visitedSnapshots.set(entrySnap.routePattern, entrySnap);
      emit('snapshot', entrySnap);
      entrySnap.findings.forEach(addBug);

      traceStep(
        'tool_result',
        `Snapshot captured: ${entrySnap.routePattern} (HTTP ${entrySnap.httpStatus || 'ERR'})`,
        `${entrySnap.elements.length} @ref controls · ${entrySnap.internalLinks.length} routes · ~${entrySnap.estimatedTokensSaved} tokens saved vs raw HTML`,
        { toolName: 'open_page', routePattern: entrySnap.routePattern },
      );

      // Step 2: Autonomous Gemini Agentic Loop via Interactions API + Function Calling
      const tools = [
        {
          type: 'function' as const,
          name: 'open_page',
          description:
            'Navigate to a same-origin route path (e.g., "/pricing", "/login") and capture a compact @ref element snapshot plus automatic HTTP, header, SEO, and accessibility bug findings.',
          parameters: {
            type: 'object',
            properties: {
              path: {
                type: 'string',
                description: 'Same-origin relative route path starting with "/" (e.g. "/about", "/login").',
              },
              reason: {
                type: 'string',
                description: 'Brief reason why this route matters for QA exploration.',
              },
            },
            required: ['path'],
          },
        },
        {
          type: 'function' as const,
          name: 'check_link_health',
          description: 'Perform a fast HEAD/GET status check on a same-origin link or API endpoint to catch 404/500 broken links.',
          parameters: {
            type: 'object',
            properties: {
              path: { type: 'string', description: 'Same-origin path starting with "/".' },
            },
            required: ['path'],
          },
        },
        {
          type: 'function' as const,
          name: 'flag_bug',
          description: 'Report a concrete, evidence-backed QA, UX, accessibility, functional, or security finding discovered during exploration.',
          parameters: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              description: { type: 'string' },
              category: {
                type: 'string',
                enum: [
                  'broken-link',
                  'http-error',
                  'security-header',
                  'accessibility',
                  'form-validation',
                  'seo-meta',
                  'ux-safety',
                  'functional',
                ],
              },
              severity: { type: 'string', enum: ['Critical', 'High', 'Medium', 'Low'] },
              priority: { type: 'string', enum: ['P0', 'P1', 'P2', 'P3'] },
              routePattern: { type: 'string' },
              selector: { type: 'string' },
              evidence: { type: 'string' },
              recommendation: { type: 'string' },
            },
            required: ['title', 'description', 'category', 'severity', 'priority', 'routePattern', 'evidence', 'recommendation'],
          },
        },
        {
          type: 'function' as const,
          name: 'record_flow',
          description: 'Record a complete discovered end-to-end user flow with exact Playwright locators and Given/When/Then acceptance criteria.',
          parameters: {
            type: 'object',
            properties: {
              title: { type: 'string', description: 'Short 2-5 word flow title.' },
              moduleName: { type: 'string' },
              startRoute: { type: 'string' },
              description: { type: 'string' },
              acceptanceCriteria: { type: 'string' },
              priority: { type: 'string', enum: ['P0', 'P1', 'P2', 'P3'] },
              observedStates: { type: 'array', items: { type: 'string' } },
              steps: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    fromRoute: { type: 'string' },
                    action: { type: 'string' },
                    targetLabel: { type: 'string' },
                    locator: { type: 'string' },
                    toRoute: { type: 'string' },
                    expectedOutcome: { type: 'string' },
                  },
                  required: ['fromRoute', 'action', 'targetLabel', 'locator', 'toRoute', 'expectedOutcome'],
                },
              },
            },
            required: ['title', 'moduleName', 'startRoute', 'description', 'acceptanceCriteria', 'priority', 'steps'],
          },
        },
        {
          type: 'function' as const,
          name: 'request_approval',
          description: 'Request human Safe Mode approval when encountering an auth/MFA wall, external origin, destructive action, or ambiguous business rule — without blocking the rest of exploration.',
          parameters: {
            type: 'object',
            properties: {
              category: { type: 'string', enum: ['auth', 'test-input', 'destructive', 'business-rule'] },
              routePattern: { type: 'string' },
              branchLabel: { type: 'string' },
              question: { type: 'string' },
              rationale: { type: 'string' },
              quickOptions: { type: 'array', items: { type: 'string' } },
            },
            required: ['category', 'routePattern', 'branchLabel', 'question', 'rationale', 'quickOptions'],
          },
        },
      ];

      const systemInstruction = `You are an Autonomous BrowserQA-style AI Testing Agent for "${projectName}" (${environmentName}).
You drive the browser autonomously via tools without requiring manual recording.
Core Behavior:
- Read pages using compact @ref snapshots (never ask for screenshots).
- Respect Safe Mode (${safeMode ? 'ON' : 'OFF'}): NEVER submit real passwords or trigger destructive actions; call request_approval instead for gated auth/MFA walls, destructive controls, or external origins.
- Explore up to ${cappedMaxPages} high-value internal routes using open_page.
- Use check_link_health on suspicious links/endpoints.
- Call flag_bug ONLY for genuine, evidence-backed defects observed in snapshots (do not fabricate bugs or duplicate already-emitted findings).
- Call record_flow for 2 to 5 concrete end-to-end user journeys using REAL Playwright locators seen in snapshots.
- When finished exploring, provide a crisp 2-3 sentence summary of what you tested, what flows were mapped, and what bugs were caught.
${knowledgeBaseContext ? `\nProject Knowledge Base Rules:\n${String(knowledgeBaseContext).slice(0, 2000)}` : ''}`;

      const initialPrompt = `Target Origin: ${parsedBase.origin}
Start URL: ${parsedBase.toString()}
Viewport: ${safeViewport}
QA Goal: ${String(goal).slice(0, 1200)}
Excluded patterns (skip these): ${safeExcludes.join(', ') || 'none'}
Already emitted automatic findings on entry page: ${entrySnap.findings.map((f) => f.title).join('; ') || 'none'}

Initial Entry Page Snapshot:
${entrySnap.textTree}

Explore the most important discovered routes, check link/form/security health, call record_flow for key user journeys, call request_approval if you hit auth/destructive/external gates, and call flag_bug for any additional real issues found.`;

      let priorHistory: unknown[] = [];
      let finalSummary = '';
      let previousInteractionId: string | undefined;
      const MAX_TURNS = 6;
      const modelName = 'gemini-helium';

      for (let turn = 0; turn < MAX_TURNS && !closed; turn++) {
        let interaction: Awaited<ReturnType<typeof ai.interactions.create>>;
        try {
          if (turn === 0) {
            interaction = await ai.interactions.create({
              model: modelName,
              input: initialPrompt,
              system_instruction: systemInstruction,
              tools,
              generation_config: { thinking_level: 'low', max_output_tokens: 8_000 },
            } as Parameters<typeof ai.interactions.create>[0]);
          } else {
            interaction = await ai.interactions.create({
              model: modelName,
              previous_interaction_id: previousInteractionId,
              input: priorHistory,
              system_instruction: systemInstruction,
              tools,
              generation_config: { thinking_level: 'low', max_output_tokens: 8_000 },
            } as Parameters<typeof ai.interactions.create>[0]);
          }
        } catch (err) {
          // Graceful single fallback to gemini-3.5-flash-lite if primary fails with 429/503
          const msg = err instanceof Error ? err.message : String(err);
          if (turn === 0 && /429|503|UNAVAILABLE|RESOURCE_EXHAUSTED|high demand/i.test(msg)) {
            traceStep('warning', 'Switching to fast fallback model', 'Primary model busy; retrying with gemini-3.5-flash-lite.');
            interaction = await ai.interactions.create({
              model: 'gemini-3.5-flash-lite',
              input: initialPrompt,
              system_instruction: systemInstruction,
              tools,
            } as Parameters<typeof ai.interactions.create>[0]);
          } else {
            throw err;
          }
        }

        previousInteractionId = (interaction as { id?: string }).id;
        const steps = (interaction as { steps?: Array<Record<string, unknown>> }).steps ?? [];

        // Emit concise agent thoughts if any
        for (const step of steps) {
          if (step.type === 'thought' && Array.isArray(step.summary)) {
            const thoughtText = step.summary
              .filter((c: { type?: string; text?: string }) => c?.type === 'text' && c.text)
              .map((c: { text?: string }) => c.text)
              .join('')
              .trim();
            if (thoughtText) {
              traceStep('thought', 'Agent reasoning', thoughtText.slice(0, 260));
            }
          }
        }

        const functionCalls = steps.filter((s) => s.type === 'function_call') as Array<{
          type: 'function_call';
          id: string;
          name: string;
          arguments: Record<string, unknown>;
        }>;

        if (functionCalls.length === 0) {
          finalSummary = String((interaction as { output_text?: string }).output_text ?? '').trim();
          break;
        }

        const resultSteps: Array<{
          type: 'function_result';
          call_id: string;
          name: string;
          result: string;
        }> = [];

        for (const call of functionCalls) {
          if (closed) break;
          const args = (call.arguments && typeof call.arguments === 'object' ? call.arguments : {}) as Record<string, unknown>;
          let toolOutput: Record<string, unknown> = { ok: true };

          if (call.name === 'open_page') {
            const rawPath = String(args.path || '/').trim();
            const safePath = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
            const routePat = normalizeRoutePattern(safePath);
            const excludedMatch = isExcluded(routePat);

            if (excludedMatch) {
              traceStep('warning', `Skipped excluded route ${routePat}`, `Matched Safe Mode exclude rule: "${excludedMatch}"`, {
                toolName: 'open_page',
                routePattern: routePat,
              });
              toolOutput = { skipped: true, reason: `Matched exclude rule "${excludedMatch}"` };
            } else if (visitedSnapshots.has(routePat)) {
              const cached = visitedSnapshots.get(routePat)!;
              toolOutput = { cached: true, snapshot: cached.textTree };
            } else if (visitedSnapshots.size >= cappedMaxPages) {
              toolOutput = { skipped: true, reason: `Page budget reached (${cappedMaxPages} pages). Finish recording flows and summarize.` };
            } else {
              const fullTarget = new URL(safePath, parsedBase.origin).toString();
              traceStep('tool_call', `open_page("${routePat}")`, String(args.reason || 'Inspecting route snapshot & auditing controls…'), {
                toolName: 'open_page',
                routePattern: routePat,
              });
              const snap = await snapshotAndAuditPage({
                url: fullTarget,
                baseOrigin: parsedBase.origin,
                viewport: safeViewport,
                safeMode: Boolean(safeMode),
                storageState,
              });
              visitedSnapshots.set(snap.routePattern, snap);
              emit('snapshot', snap);
              snap.findings.forEach(addBug);
              traceStep(
                'tool_result',
                `Visited ${snap.routePattern} (HTTP ${snap.httpStatus || 'ERR'})`,
                `${snap.elements.length} @ref elements · ${snap.findings.length} auto-audit finding(s) · ~${snap.estimatedTokensSaved} tokens saved`,
                { toolName: 'open_page', routePattern: snap.routePattern },
              );
              toolOutput = {
                httpStatus: snap.httpStatus,
                autoFindings: snap.findings.map((f) => f.title),
                snapshot: snap.textTree,
              };
            }
          } else if (call.name === 'check_link_health') {
            const rawPath = String(args.path || '/').trim();
            const targetUrl = rawPath.startsWith('http')
              ? rawPath
              : new URL(rawPath.startsWith('/') ? rawPath : `/${rawPath}`, parsedBase.origin).toString();
            const safeTarget = validateSafeHttpUrl(targetUrl);
            if (!safeTarget || safeTarget.origin !== parsedBase.origin) {
              toolOutput = { skipped: true, reason: 'External or blocked URL skipped under Safe Mode.' };
            } else {
              const routePat = normalizeRoutePattern(safeTarget.pathname);
              traceStep('tool_call', `check_link_health("${routePat}")`, `Checking response status…`, {
                toolName: 'check_link_health',
                routePattern: routePat,
              });
              const check = await safeFetchManualRedirect(safeTarget.toString(), { method: 'HEAD', timeoutMs: 4000 });
              if ('error' in check) {
                toolOutput = { ok: false, error: check.error };
                traceStep('tool_result', `Link check failed: ${routePat}`, check.error, {
                  toolName: 'check_link_health',
                  routePattern: routePat,
                });
              } else {
                const status = check.response.status;
                toolOutput = { ok: status < 400, status, url: check.finalUrl };
                traceStep('tool_result', `${routePat} → HTTP ${status}`, status >= 400 ? 'Broken/error status detected.' : 'Healthy response.', {
                  toolName: 'check_link_health',
                  routePattern: routePat,
                });
                if (status >= 400 && status !== 405) {
                  addBug({
                    id: makeFindingId(),
                    title: `Broken link ${routePat} (HTTP ${status})`,
                    description: `Health check on ${safeTarget.toString()} returned HTTP ${status}.`,
                    category: 'broken-link',
                    severity: status >= 500 ? 'High' : 'Medium',
                    priority: status >= 500 ? 'P1' : 'P2',
                    routePattern: routePat,
                    sampleUrl: safeTarget.toString(),
                    httpStatus: status,
                    evidence: `HEAD ${safeTarget.toString()} → HTTP ${status}`,
                    recommendation: 'Fix the target route or remove/update the broken link.',
                    status: 'open',
                    detectedAt: new Date().toISOString(),
                  });
                }
              }
            }
          } else if (call.name === 'flag_bug') {
            const newBug: AutoBugFinding = {
              id: makeFindingId(),
              title: String(args.title || 'Detected QA Issue').slice(0, 140),
              description: String(args.description || '').slice(0, 500),
              category: (args.category as AutoBugFinding['category']) || 'functional',
              severity: (args.severity as AutoBugFinding['severity']) || 'Medium',
              priority: (args.priority as AutoBugFinding['priority']) || 'P2',
              routePattern: normalizeRoutePattern(String(args.routePattern || '/')),
              sampleUrl: new URL(normalizeRoutePattern(String(args.routePattern || '/')), parsedBase.origin).toString(),
              selector: args.selector ? String(args.selector).slice(0, 200) : undefined,
              evidence: String(args.evidence || '').slice(0, 360),
              recommendation: String(args.recommendation || '').slice(0, 300),
              status: 'open',
              detectedAt: new Date().toISOString(),
            };
            addBug(newBug);
            traceStep('bug', `Flagged [${newBug.severity}] ${newBug.title}`, newBug.evidence, {
              toolName: 'flag_bug',
              routePattern: newBug.routePattern,
            });
            toolOutput = { recorded: true, bugId: newBug.id };
          } else if (call.name === 'record_flow') {
            const now = new Date().toISOString();
            const rawSteps = Array.isArray(args.steps) ? args.steps : [];
            const flow = {
              id: `aflow-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
              title: String(args.title || `Discovered Flow ${agentFlows.length + 1}`).slice(0, 100),
              moduleName: String(args.moduleName || 'Core').slice(0, 50),
              startRoute: normalizeRoutePattern(String(args.startRoute || '/')),
              description: String(args.description || '').slice(0, 500),
              acceptanceCriteria: String(args.acceptanceCriteria || '').slice(0, 800),
              priority: (['P0', 'P1', 'P2', 'P3'].includes(String(args.priority)) ? String(args.priority) : 'P1') as
                | 'P0'
                | 'P1'
                | 'P2'
                | 'P3',
              observedStates: Array.isArray(args.observedStates)
                ? args.observedStates.map((s) => String(s).trim()).filter(Boolean).slice(0, 6)
                : ['default', 'success'],
              steps: rawSteps.slice(0, 10).map((s: Record<string, unknown>) => ({
                fromRoute: normalizeRoutePattern(String(s.fromRoute || '/')),
                action: String(s.action || 'click').slice(0, 30),
                targetLabel: String(s.targetLabel || 'Control').slice(0, 80),
                locator: String(s.locator || '').slice(0, 200),
                toRoute: normalizeRoutePattern(String(s.toRoute || '/')),
                expectedOutcome: String(s.expectedOutcome || '').slice(0, 240),
              })),
              lastDiscoveredAt: now,
            };
            agentFlows.push(flow);
            emit('flow', flow);
            traceStep('flow', `Mapped flow: ${flow.title}`, `${flow.steps.length} steps starting at ${flow.startRoute}`, {
              toolName: 'record_flow',
              routePattern: flow.startRoute,
            });
            toolOutput = { recorded: true, flowId: flow.id };
          } else if (call.name === 'request_approval') {
            const q = {
              id: `aq-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
              category: (['auth', 'test-input', 'destructive', 'business-rule'].includes(String(args.category))
                ? String(args.category)
                : 'business-rule') as 'auth' | 'test-input' | 'destructive' | 'business-rule',
              routePattern: normalizeRoutePattern(String(args.routePattern || '/')),
              branchLabel: String(args.branchLabel || 'Gated branch').slice(0, 80),
              question: String(args.question || '').slice(0, 300),
              rationale: String(args.rationale || '').slice(0, 300),
              quickOptions: Array.isArray(args.quickOptions)
                ? args.quickOptions.map((o) => String(o).slice(0, 60)).filter(Boolean).slice(0, 4)
                : ['Skip for now', 'Provide test account'],
              status: 'pending' as const,
              createdAt: new Date().toISOString(),
            };
            agentQuestions.push(q);
            emit('approval', q);
            traceStep('approval', `Safe Mode pause: ${q.branchLabel}`, q.question, {
              toolName: 'request_approval',
              routePattern: q.routePattern,
            });
            toolOutput = { queued: true, message: 'Safe Mode parked this branch for human review. Continue exploring other routes.' };
          }

          resultSteps.push({
            type: 'function_result',
            call_id: call.id,
            name: call.name,
            result: JSON.stringify(toolOutput),
          });
        }

        priorHistory = resultSteps;
      }

      // Build unified DiscoveredAppPage[] from visited snapshots
      const now = new Date().toISOString();
      const pages = Array.from(visitedSnapshots.values()).map((snap, idx) => ({
        id: `apage-${Date.now()}-${idx}`,
        routePattern: snap.routePattern,
        sampleUrl: snap.url,
        title: snap.title,
        moduleName: snap.routePattern === '/' ? 'Home' : snap.routePattern.split('/').filter(Boolean)[0] || 'Core',
        depth: idx === 0 ? 0 : 1,
        branchStatus: (snap.hasAuthGate ? 'Needs Input' : 'Discovered') as 'Discovered' | 'Needs Input',
        skipByDefault: false,
        locators: snap.elements.slice(0, 20).map((el, lIdx) => ({
          id: `aloc-${Date.now()}-${idx}-${lIdx}`,
          label: el.label,
          selector: el.selector,
          tier: el.tier,
          region: el.region,
          elementType: el.role,
          verificationStatus: (el.tier === 'data-testid' || el.tier === 'role' || el.tier === 'label'
            ? 'Verified'
            : 'Discovered') as 'Verified' | 'Discovered',
        })),
        functions: [
          {
            region: (snap.hasAuthGate ? 'auth' : 'content') as 'auth' | 'content',
            name: snap.title || snap.routePattern,
            summary: `${snap.elements.length} interactive controls captured via token-efficient @ref snapshot (HTTP ${snap.httpStatus || 'ERR'}).`,
            controls: snap.elements.slice(0, 8).map((e) => `${e.ref} ${e.label}`),
          },
        ],
        observedStates: [
          snap.httpStatus >= 400 ? `http-${snap.httpStatus}` : 'loaded',
          ...(snap.hasAuthGate ? ['auth-gated'] : []),
          ...(snap.hasDestructiveAction ? ['destructive-guarded'] : []),
        ],
        notes: snap.isSpa
          ? `SPA shell detected (${snap.spaRoutes.length} bundle routes found). ~${snap.estimatedTokensSaved} tokens saved.`
          : `~${snap.estimatedTokensSaved} tokens saved via structured snapshot.`,
        lastDiscoveredAt: now,
      }));

      const playwrightSpec = buildPlaywrightSpec({
        projectName: String(projectName),
        baseUrl: parsedBase.origin,
        flows: agentFlows,
      });

      const totalTokensSaved = Array.from(visitedSnapshots.values()).reduce(
        (sum, s) => sum + s.estimatedTokensSaved,
        0,
      );

      const summary =
        finalSummary ||
        `Explored ${pages.length} route(s), mapped ${agentFlows.length} flow(s), captured ${pages.reduce((s, p) => s + p.locators.length, 0)} Playwright locators, and flagged ${allBugs.length} finding(s) (~${totalTokensSaved} tokens saved).`;

      traceStep('done', 'Autonomous QA run complete', summary);
      emit('done', {
        summary,
        pages,
        flows: agentFlows,
        bugs: allBugs,
        questions: agentQuestions,
        playwrightSpec,
        stats: {
          pagesVisited: pages.length,
          locatorsCaptured: pages.reduce((s, p) => s + p.locators.length, 0),
          flowsMapped: agentFlows.length,
          bugsFound: allBugs.length,
          approvalsPending: agentQuestions.length,
          estimatedTokensSaved: totalTokensSaved,
        },
        usage: { feature: 'Autonomous browser run', ...usageSoFar() },
      });
      res.end();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Autonomous agent run failed.';
      emit('error', { error: msg });
      res.end();
    }
  });

  // -------------------------------------------------------------------------
  // Built-in HTTP MCP Server Endpoint (JSON-RPC 2.0) — BrowserQA Bridge!
  // Lets external AI tools (Claude Code, Cursor, VS Code, Codex) call
  // TestWeave's token-efficient browser snapshot & QA audit tools directly.
  // -------------------------------------------------------------------------
  app.post('/api/mcp', async (req: Request, res: Response) => {
    const body = req.body ?? {};
    const id = body.id ?? null;
    const method = String(body.method ?? '');

    if (method === 'initialize') {
      res.json({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: {
            name: 'testweave-qa-browser-mcp',
            version: '1.0.0',
          },
        },
      });
      return;
    }

    if (method === 'tools/list') {
      res.json({
        jsonrpc: '2.0',
        id,
        result: {
          tools: [
            {
              name: 'testweave_snapshot_page',
              description:
                'Open a public web page and return a compact, token-efficient @ref accessibility & locator snapshot (with password fields redacted) plus security/a11y findings.',
              inputSchema: {
                type: 'object',
                properties: {
                  url: { type: 'string', description: 'Public http:// or https:// URL to snapshot.' },
                  viewport: { type: 'string', enum: ['desktop', 'tablet', 'mobile'] },
                  safeMode: { type: 'boolean' },
                },
                required: ['url'],
              },
            },
            {
              name: 'testweave_check_link',
              description: 'Verify HTTP response status and basic security headers for a public URL.',
              inputSchema: {
                type: 'object',
                properties: {
                  url: { type: 'string', description: 'Public http:// or https:// URL to check.' },
                },
                required: ['url'],
              },
            },
          ],
        },
      });
      return;
    }

    if (method === 'tools/call') {
      const toolName = String(body.params?.name ?? '');
      const toolArgs = (body.params?.arguments ?? {}) as Record<string, unknown>;
      const rawUrl = String(toolArgs.url ?? '');
      const parsed = validateSafeHttpUrl(rawUrl);
      if (!parsed) {
        res.json({
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: 'Invalid or non-public URL. Provide a valid http:// or https:// address.' }],
          },
        });
        return;
      }

      if (toolName === 'testweave_snapshot_page') {
        const snap = await snapshotAndAuditPage({
          url: parsed.toString(),
          baseOrigin: parsed.origin,
          viewport: toolArgs.viewport === 'tablet' || toolArgs.viewport === 'mobile' ? toolArgs.viewport : 'desktop',
          safeMode: toolArgs.safeMode !== false,
        });
        res.json({
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: `${snap.textTree}\n\nAuto-Audit Findings (${snap.findings.length}):\n${snap.findings.map((f) => `- [${f.severity}] ${f.title}: ${f.evidence}`).join('\n') || 'None'}`,
              },
            ],
          },
        });
        return;
      }

      if (toolName === 'testweave_check_link') {
        const check = await safeFetchManualRedirect(parsed.toString(), { method: 'HEAD', timeoutMs: 5000 });
        if ('error' in check) {
          res.json({
            jsonrpc: '2.0',
            id,
            result: {
              isError: true,
              content: [{ type: 'text', text: `Link check failed: ${check.error}` }],
            },
          });
          return;
        }
        res.json({
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify(
                  {
                    url: check.finalUrl,
                    status: check.response.status,
                    ok: check.response.status < 400,
                    contentType: check.response.headers.get('content-type') || '',
                    csp: Boolean(check.response.headers.get('content-security-policy')),
                    hsts: Boolean(check.response.headers.get('strict-transport-security')),
                  },
                  null,
                  2,
                ),
              },
            ],
          },
        });
        return;
      }

      res.json({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Unknown MCP tool: ${toolName}` },
      });
      return;
    }

    res.json({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Unsupported MCP method: ${method}` },
    });
  });

  // -------------------------------------------------------------------------
  // Runner Capabilities Probe — honestly reports CDP vs local Playwright vs HTTP fallback
  // -------------------------------------------------------------------------
  app.get('/api/agent/runner-capabilities', (_req: Request, res: Response) => {
    res.json(getRunnerCapabilities());
  });

  // -------------------------------------------------------------------------
  // AI QA Browser Resume Endpoint — closes the Questions -> Agent loop
  // -------------------------------------------------------------------------
  app.post('/api/agent/qa-browser/resume', async (req: Request, res: Response) => {
    try {
      const {
        projectName = 'QA Project',
        environmentName = 'QA',
        baseUrl = '',
        safeMode = true,
        question,
        answer = '',
        existingRoutes = [],
        knowledgeBaseContext = '',
        storageState: rawStorageState,
      } = req.body ?? {};

      if (!question || !String(answer).trim()) {
        res.status(400).json({ error: 'Both the queued question and your answer are required to resume.' });
        return;
      }

      const parsedBase = validateSafeHttpUrl(String(baseUrl || ''));
      if (!parsedBase) {
        res.status(400).json({ error: 'Provide a valid public http:// or https:// base URL to resume exploration.' });
        return;
      }

      const storageState = sanitizeStorageState(rawStorageState);
      const routePattern = normalizeRoutePattern(String(question.routePattern || '/'));
      const targetUrl = new URL(routePattern.replace(/:id/g, '1'), parsedBase.origin).toString();

      const snap = await snapshotAndAuditPage({
        url: targetUrl,
        baseOrigin: parsedBase.origin,
        viewport: 'desktop',
        safeMode: Boolean(safeMode),
        storageState,
      });

      const now = new Date().toISOString();
      const page = {
        id: `apage-resume-${Date.now()}`,
        routePattern: snap.routePattern,
        sampleUrl: snap.url,
        title: snap.title,
        moduleName: snap.routePattern === '/' ? 'Home' : snap.routePattern.split('/').filter(Boolean)[0] || 'Core',
        depth: 1,
        branchStatus: 'Discovered' as const,
        skipByDefault: false,
        locators: snap.elements.slice(0, 20).map((el, idx) => ({
          id: `aloc-resume-${Date.now()}-${idx}`,
          label: el.label,
          selector: el.selector,
          tier: el.tier,
          region: el.region,
          elementType: el.role,
          verificationStatus: (el.tier === 'data-testid' || el.tier === 'role' || el.tier === 'label'
            ? 'Verified'
            : 'Discovered') as 'Verified' | 'Discovered',
        })),
        functions: [
          {
            region: 'content' as const,
            name: snap.title || snap.routePattern,
            summary: `Resumed branch using your answer ("${String(answer).slice(0, 80)}") via ${snap.runnerMode}.`,
            controls: snap.elements.slice(0, 8).map((e) => `${e.ref} ${e.label}`),
          },
        ],
        observedStates: ['resumed', snap.httpStatus >= 400 ? `http-${snap.httpStatus}` : 'loaded'],
        notes: `Resumed via AI QA Browser (${snap.runnerMode}).`,
        lastDiscoveredAt: now,
      };

      const ai = getGeminiClient();
      const prompt = [
        `You resumed a gated QA branch on "${projectName}" (${environmentName}) after the user answered a question.`,
        `Route: ${routePattern}`,
        `Question: ${String(question.question || '').slice(0, 300)}`,
        `User Answer: ${String(answer).slice(0, 400)}`,
        `Known routes: ${Array.isArray(existingRoutes) ? existingRoutes.slice(0, 20).join(', ') : ''}`,
        knowledgeBaseContext ? `Knowledge Base: ${String(knowledgeBaseContext).slice(0, 800)}` : '',
        '',
        'Live page snapshot after resuming:',
        snap.textTree,
        '',
        'Produce 1-2 realistic DiscoveredAppFlow objects capturing the resumed business rule / user journey using ONLY locators visible above (or sensible Playwright role/label locators for the answered rule). Return concise JSON: { "resumeSummary": string, "flows": [{ "title": string, "moduleName": string, "startRoute": string, "description": string, "acceptanceCriteria": string, "priority": "P0"|"P1"|"P2"|"P3", "observedStates": string[], "steps": [{ "fromRoute": string, "action": string, "targetLabel": string, "locator": string, "toRoute": string, "expectedOutcome": string }] }] }',
      ].join('\n');

      let resumeSummary = `Resumed ${routePattern} with your answer (${snap.elements.length} locator(s) captured via ${snap.runnerMode}).`;
      let flows: Array<Record<string, unknown>> = [];

      try {
        const result = await ai.models.generateContent({
          model: 'gemini-3.5-flash-lite',
          contents: prompt,
          config: { responseMimeType: 'application/json', maxOutputTokens: 4_000 },
        });
        const parsed = JSON.parse((result.text ?? '{}').trim()) as {
          resumeSummary?: string;
          flows?: Array<Record<string, unknown>>;
        };
        if (parsed.resumeSummary) resumeSummary = String(parsed.resumeSummary).slice(0, 400);
        if (Array.isArray(parsed.flows)) {
          flows = parsed.flows.slice(0, 3).map((f, idx) => ({
            id: `aflow-resume-${Date.now()}-${idx}`,
            title: String(f.title || `${routePattern} Resumed Flow`).slice(0, 80),
            moduleName: String(f.moduleName || page.moduleName).slice(0, 60),
            startRoute: normalizeRoutePattern(String(f.startRoute || routePattern)),
            description: String(f.description || '').slice(0, 400),
            acceptanceCriteria: String(f.acceptanceCriteria || '').slice(0, 600),
            priority: ['P0', 'P1', 'P2', 'P3'].includes(String(f.priority)) ? String(f.priority) : 'P1',
            observedStates: Array.isArray(f.observedStates) ? f.observedStates.map(String).slice(0, 6) : ['resumed'],
            steps: Array.isArray(f.steps)
              ? f.steps.slice(0, 8).map((s: Record<string, unknown>) => ({
                  fromRoute: normalizeRoutePattern(String(s.fromRoute || routePattern)),
                  action: String(s.action || 'click').slice(0, 30),
                  targetLabel: String(s.targetLabel || 'Control').slice(0, 80),
                  locator: String(s.locator || '').slice(0, 200),
                  toRoute: normalizeRoutePattern(String(s.toRoute || routePattern)),
                  expectedOutcome: String(s.expectedOutcome || '').slice(0, 240),
                }))
              : [],
            lastDiscoveredAt: now,
          }));
        }
      } catch {
        // Keep captured page snapshot even if AI synthesis fails
      }

      res.json({
        resumeSummary,
        runnerMode: snap.runnerMode,
        pages: [page],
        flows,
        bugs: snap.findings,
        snapshot: snap,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to resume AI QA Browser branch.',
      });
    }
  });
}

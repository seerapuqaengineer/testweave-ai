
export interface ParsedLocalTestResult {
  title: string;
  file: string;
  status: 'Pass' | 'Fail' | 'Skipped';
  durationMs: number;
  errorMessage?: string;
  /** Titles of the describe blocks around the test */
  groups?: string[];
  /** Locators that no longer worked, and what was used instead */
  healed?: Array<{ page: string; name: string; selector: string; healed: string }>;
  /** Path of the picture taken when the test failed */
  screenshot?: string;
}

// eslint-disable-next-line no-control-regex
const plain = (text: string) => text.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '');

function healedLocators(annotations: unknown): NonNullable<ParsedLocalTestResult['healed']> {
  if (!Array.isArray(annotations)) return [];
  return (annotations as Array<{ type?: string; description?: string }>).flatMap((a) => {
    if (a.type !== 'healed') return [];
    try {
      const { page, name, selector, healed } = JSON.parse(a.description ?? '');
      return [{ page: String(page), name: String(name), selector: String(selector), healed: String(healed) }];
    } catch {
      return [];
    }
  });
}

export interface ParsedLocalReport {
  passed: number;
  failed: number;
  skipped: number;
  results: ParsedLocalTestResult[];
  reportFormat?: 'playwright-json' | 'junit-xml' | 'trx-xml';
}

function unescapeXml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function readAttr(attrs: string, name: string): string {
  const re = new RegExp(`\\b${name}="([^"]*)"`, 'i');
  const m = re.exec(attrs);
  return m ? unescapeXml(m[1]) : '';
}

export function parsePlaywrightJsonReport(rawJson: string): ParsedLocalReport {
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  const results: ParsedLocalTestResult[] = [];

  const parsed = JSON.parse(rawJson) as {
    suites?: Array<Record<string, unknown>>;
  };

  const walk = (suiteObj: Record<string, unknown>, fileLabel: string, groups: string[]) => {
    const currentFile = String(suiteObj.file || fileLabel || '');
    const specs = Array.isArray(suiteObj.specs)
      ? (suiteObj.specs as Array<Record<string, unknown>>)
      : [];
    for (const spec of specs) {
      const tests = Array.isArray(spec.tests)
        ? (spec.tests as Array<Record<string, unknown>>)
        : [];
      // One entry per browser. The test failed when it failed in one of them.
      const lastOf = (t: Record<string, unknown> | undefined) => (Array.isArray(t?.results) ? (t!.results as Array<Record<string, unknown>>).at(-1) : undefined);
      const rank = (t: Record<string, unknown>) => { const s = String(lastOf(t)?.status || 'skipped'); return s === 'skipped' ? 2 : s === 'passed' ? 1 : 0; };
      const firstTest = [...tests].sort((a, b) => rank(a) - rank(b))[0];
      const lastRes = lastOf(firstTest);
      const rawStatus = String(lastRes?.status || 'skipped');
      const status: 'Pass' | 'Fail' | 'Skipped' =
        rawStatus === 'passed' ? 'Pass' : rawStatus === 'skipped' ? 'Skipped' : 'Fail';
      if (status === 'Pass') passed += 1;
      else if (status === 'Fail') failed += 1;
      else skipped += 1;
      const errObj = lastRes?.error as { message?: string } | undefined;
      const healed = healedLocators(lastRes?.annotations ?? firstTest?.annotations);
      const screenshot = (lastRes?.attachments as Array<{ name?: string; path?: string }> | undefined)?.find((a) => a.name === 'screenshot')?.path;
      results.push({
        title: String(spec.title || 'Unnamed test'),
        ...(groups.length ? { groups } : {}),
        file: currentFile,
        status,
        durationMs: Number(lastRes?.duration || 0),
        ...(errObj?.message ? { errorMessage: plain(errObj.message).slice(0, 1000) } : {}),
        ...(healed.length ? { healed } : {}),
        ...(screenshot ? { screenshot } : {}),
      });
    }
    const children = Array.isArray(suiteObj.suites)
      ? (suiteObj.suites as Array<Record<string, unknown>>)
      : [];
    for (const child of children) walk(child, currentFile, [...groups, String(child.title ?? '')]);
  };

  for (const s of parsed.suites ?? []) walk(s, '', []);
  return { passed, failed, skipped, results, reportFormat: 'playwright-json' };
}

/**
 * Parses JUnit XML reports produced by pytest (`--junitxml`) or Maven Surefire
 * (`target/surefire-reports/TEST-*.xml`) without external XML dependencies.
 */
export function parseJUnitXmlReport(xml: string, defaultFile = ''): ParsedLocalReport {
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  const results: ParsedLocalTestResult[] = [];

  const caseRegex = /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/gi;
  let match: RegExpExecArray | null = caseRegex.exec(xml);
  while (match) {
    const attrs = match[1] ?? '';
    const body = match[2] ?? '';
    const name = readAttr(attrs, 'name') || 'Unnamed test';
    const classname = readAttr(attrs, 'classname') || readAttr(attrs, 'file') || defaultFile;
    const timeSec = Number.parseFloat(readAttr(attrs, 'time') || '0');
    const durationMs = Number.isFinite(timeSec) ? Math.round(timeSec * 1000) : 0;

    const failureMatch = /<(failure|error)\b([^>]*)>([\s\S]*?)<\/\1>/i.exec(body);
    const selfClosingFailure = /<(failure|error)\b([^>]*)\/>/i.exec(body);
    const hasSkipped = /<skipped\b/i.test(body);

    let status: 'Pass' | 'Fail' | 'Skipped' = 'Pass';
    let errorMessage: string | undefined;

    if (failureMatch) {
      status = 'Fail';
      const msg = readAttr(failureMatch[2] ?? '', 'message');
      const text = unescapeXml((failureMatch[3] ?? '').trim());
      errorMessage = (msg || text).slice(0, 500) || undefined;
    } else if (selfClosingFailure) {
      status = 'Fail';
      errorMessage = readAttr(selfClosingFailure[2] ?? '', 'message').slice(0, 500) || undefined;
    } else if (hasSkipped) {
      status = 'Skipped';
    }

    if (status === 'Pass') passed += 1;
    else if (status === 'Fail') failed += 1;
    else skipped += 1;

    results.push({
      title: name,
      file: classname,
      status,
      durationMs,
      ...(errorMessage ? { errorMessage } : {}),
    });

    match = caseRegex.exec(xml);
  }

  return { passed, failed, skipped, results, reportFormat: 'junit-xml' };
}

function parseDurationToMs(raw: string): number {
  const m = /(\d+):(\d+):(\d+)(?:\.(\d+))?/.exec(raw.trim());
  if (!m) return 0;
  const hrs = Number.parseInt(m[1], 10);
  const mins = Number.parseInt(m[2], 10);
  const secs = Number.parseInt(m[3], 10);
  const frac = m[4] ? Number.parseFloat(`0.${m[4]}`) : 0;
  return Math.round(((hrs * 3600 + mins * 60 + secs) + frac) * 1000);
}

/**
 * Parses .NET VSTest / NUnit TRX XML files (`TestResults/*.trx`).
 */
export function parseTrxXmlReport(xml: string, defaultFile = ''): ParsedLocalReport {
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  const results: ParsedLocalTestResult[] = [];

  const resultRegex = /<UnitTestResult\b([^>]*?)(?:\/>|>([\s\S]*?)<\/UnitTestResult>)/gi;
  let match: RegExpExecArray | null = resultRegex.exec(xml);
  while (match) {
    const attrs = match[1] ?? '';
    const body = match[2] ?? '';
    const title = readAttr(attrs, 'testName') || 'Unnamed test';
    const outcome = readAttr(attrs, 'outcome').toLowerCase();
    const durationMs = parseDurationToMs(readAttr(attrs, 'duration'));

    let status: 'Pass' | 'Fail' | 'Skipped' = 'Skipped';
    if (outcome === 'passed') status = 'Pass';
    else if (outcome === 'failed' || outcome === 'error' || outcome === 'timeout') status = 'Fail';

    let errorMessage: string | undefined;
    if (status === 'Fail') {
      const msgMatch = /<Message>([\s\S]*?)<\/Message>/i.exec(body);
      if (msgMatch) {
        errorMessage = unescapeXml(msgMatch[1].trim()).slice(0, 500) || undefined;
      }
    }

    if (status === 'Pass') passed += 1;
    else if (status === 'Fail') failed += 1;
    else skipped += 1;

    results.push({
      title,
      file: defaultFile,
      status,
      durationMs,
      ...(errorMessage ? { errorMessage } : {}),
    });

    match = resultRegex.exec(xml);
  }

  return { passed, failed, skipped, results, reportFormat: 'trx-xml' };
}

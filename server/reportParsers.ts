import fs from 'fs';
import path from 'path';

export interface ParsedLocalTestResult {
  title: string;
  file: string;
  status: 'Pass' | 'Fail' | 'Skipped';
  durationMs: number;
  errorMessage?: string;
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

  const walk = (suiteObj: Record<string, unknown>, fileLabel: string) => {
    const currentFile = String(suiteObj.file || fileLabel || '');
    const specs = Array.isArray(suiteObj.specs)
      ? (suiteObj.specs as Array<Record<string, unknown>>)
      : [];
    for (const spec of specs) {
      const tests = Array.isArray(spec.tests)
        ? (spec.tests as Array<Record<string, unknown>>)
        : [];
      const firstTest = tests[0];
      const testResults = Array.isArray(firstTest?.results)
        ? (firstTest!.results as Array<Record<string, unknown>>)
        : [];
      const lastRes = testResults[testResults.length - 1];
      const rawStatus = String(lastRes?.status || 'skipped');
      const status: 'Pass' | 'Fail' | 'Skipped' =
        rawStatus === 'passed' ? 'Pass' : rawStatus === 'skipped' ? 'Skipped' : 'Fail';
      if (status === 'Pass') passed += 1;
      else if (status === 'Fail') failed += 1;
      else skipped += 1;
      const errObj = lastRes?.error as { message?: string } | undefined;
      results.push({
        title: String(spec.title || 'Unnamed test'),
        file: currentFile,
        status,
        durationMs: Number(lastRes?.duration || 0),
        ...(errObj?.message ? { errorMessage: errObj.message.slice(0, 500) } : {}),
      });
    }
    const children = Array.isArray(suiteObj.suites)
      ? (suiteObj.suites as Array<Record<string, unknown>>)
      : [];
    for (const child of children) walk(child, currentFile);
  };

  for (const s of parsed.suites ?? []) walk(s, '');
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

function findFilesByExtension(dir: string, predicate: (name: string) => boolean): string[] {
  if (!fs.existsSync(dir)) return [];
  try {
    return fs
      .readdirSync(dir)
      .filter(predicate)
      .map((name) => path.join(dir, name))
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  } catch {
    return [];
  }
}

export function readLocalFrameworkReport(
  resolvedDir: string,
  framework: string,
): ParsedLocalReport {
  if (framework === 'playwright-ts') {
    const jsonPath = path.join(resolvedDir, 'playwright-report', 'results.json');
    if (fs.existsSync(jsonPath)) {
      try {
        return parsePlaywrightJsonReport(fs.readFileSync(jsonPath, 'utf8'));
      } catch {
        // Fall through to empty report
      }
    }
  } else if (framework === 'playwright-python') {
    const candidates = [
      path.join(resolvedDir, 'junit.xml'),
      path.join(resolvedDir, 'reports', 'junit.xml'),
      path.join(resolvedDir, 'test-results', 'junit.xml'),
    ];
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        try {
          return parseJUnitXmlReport(fs.readFileSync(candidate, 'utf8'), path.basename(candidate));
        } catch {
          // Ignore malformed XML
        }
      }
    }
  } else if (framework === 'playwright-java') {
    const surefireDir = path.join(resolvedDir, 'target', 'surefire-reports');
    const xmlFiles = findFilesByExtension(
      surefireDir,
      (name) => name.startsWith('TEST-') && name.endsWith('.xml'),
    );
    if (xmlFiles.length > 0) {
      let passed = 0;
      let failed = 0;
      let skipped = 0;
      const results: ParsedLocalTestResult[] = [];
      for (const file of xmlFiles) {
        try {
          const parsed = parseJUnitXmlReport(fs.readFileSync(file, 'utf8'), path.basename(file));
          passed += parsed.passed;
          failed += parsed.failed;
          skipped += parsed.skipped;
          results.push(...parsed.results);
        } catch {
          // Ignore individual unreadable XML files
        }
      }
      return { passed, failed, skipped, results, reportFormat: 'junit-xml' };
    }
  } else if (framework === 'playwright-dotnet') {
    const trxDir = path.join(resolvedDir, 'TestResults');
    const trxFiles = findFilesByExtension(trxDir, (name) => name.endsWith('.trx'));
    if (trxFiles.length > 0) {
      try {
        return parseTrxXmlReport(fs.readFileSync(trxFiles[0], 'utf8'), path.basename(trxFiles[0]));
      } catch {
        // Ignore malformed TRX
      }
    }
  }

  return { passed: 0, failed: 0, skipped: 0, results: [] };
}

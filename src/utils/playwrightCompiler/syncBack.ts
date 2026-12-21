import {
  ALL_TEST_TYPES,
  resolveSuiteTags,
  resolveTestType,
  type AutomationFrameworkFile,
  type FeatureSuite,
  type QAProject,
  type SuiteTag,
  type SyncConflictRecord,
  type TestCase,
  type TestType,
} from '../../types/qa';
import { extractCustomBlocks } from './types';

export interface ParsedTwAnchor {
  testCaseId: string;
  suiteSlug?: string;
  testType?: TestType;
  suiteTags?: SuiteTag[];
  filePath: string;
  line: number;
}

export interface SyncBackResult {
  updatedSuites: FeatureSuite[];
  updatedTestCases: Array<{ suiteId: string; testCase: TestCase }>;
  conflicts: SyncConflictRecord[];
  stats: {
    anchorsFound: number;
    casesUpdated: number;
    conflictsDetected: number;
    customBlocksFound: number;
    pageFilesScanned: number;
  };
}

const VALID_TEST_TYPES = new Set<string>(ALL_TEST_TYPES);

/**
 * Parses `@tw-id: ... | @tw-suite: ... | @tw-type: ... | @tw-tags: ...` anchor
 * comments from TypeScript, Python, Java, or .NET Playwright files.
 */
export function parseTwAnchors(files: AutomationFrameworkFile[]): ParsedTwAnchor[] {
  const anchors: ParsedTwAnchor[] = [];
  const lineRegex =
    /^\s*(?:\/\/|#)\s*@tw-id:\s*([A-Za-z0-9_-]+)(?:\s*\|\s*(.*))?$/;

  for (const file of files) {
    if (!file.content.includes('@tw-id:')) continue;
    const lines = file.content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const m = lineRegex.exec(lines[i]);
      if (!m) continue;
      const testCaseId = m[1].trim();
      const rest = m[2] ?? '';
      const anchor: ParsedTwAnchor = {
        testCaseId,
        filePath: file.path,
        line: i + 1,
      };

      const parts = rest.split('|').map((p) => p.trim()).filter(Boolean);
      for (const part of parts) {
        const kv = /^@tw-(suite|type|tags):\s*(.*)$/.exec(part);
        if (!kv) continue;
        const key = kv[1];
        const value = kv[2].trim();
        if (key === 'suite' && value) {
          anchor.suiteSlug = value;
        } else if (key === 'type' && VALID_TEST_TYPES.has(value)) {
          anchor.testType = value as TestType;
        } else if (key === 'tags') {
          anchor.suiteTags = value
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean);
        }
      }

      anchors.push(anchor);
    }
  }

  return anchors;
}

function sameTagSet(a: SuiteTag[], b: SuiteTag[]): boolean {
  const sa = Array.from(new Set(a)).sort();
  const sb = Array.from(new Set(b)).sort();
  return sa.length === sb.length && sa.every((v, idx) => v === sb[idx]);
}

function simpleHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

/**
 * Reconciles pulled VS Code / Git files back into the Studio's canonical
 * TestCase metadata (`testType`, `suiteTags`, `syncMeta`) without silently
 * overwriting conflicting Studio-side edits.
 */
export function reconcileRepoFilesWithProject(
  project: QAProject,
  pulledFiles: AutomationFrameworkFile[],
): SyncBackResult {
  const now = new Date().toISOString();
  const anchors = parseTwAnchors(pulledFiles);
  const customBlocks = extractCustomBlocks(pulledFiles);
  const pageFilesScanned = pulledFiles.filter((f) => f.content.includes('@tw-page:')).length;

  const anchorById = new Map<string, ParsedTwAnchor>();
  for (const a of anchors) {
    anchorById.set(a.testCaseId, a);
  }

  const updatedTestCases: Array<{ suiteId: string; testCase: TestCase }> = [];
  const conflicts: SyncConflictRecord[] = [];
  let casesUpdated = 0;

  const updatedSuites = project.suites.map((suite) => {
    let suiteChanged = false;
    const nextCases = suite.testCases.map((tc) => {
      const anchor = anchorById.get(tc.id);
      if (!anchor) return tc;

      const currentType = resolveTestType(tc);
      const currentTags = resolveSuiteTags(tc);
      const incomingType = anchor.testType ?? currentType;
      const incomingTags = anchor.suiteTags ?? currentTags;

      const typeChanged = incomingType !== currentType;
      const tagsChanged = !sameTagSet(incomingTags, currentTags);
      const repoChanged = typeChanged || tagsChanged;
      const repoHash = simpleHash(`${incomingType}|${[...incomingTags].sort().join(',')}`);

      // Conflict check: both Studio and Repo diverged since last sync
      if (repoChanged && tc.syncMeta?.syncState === 'studio-ahead') {
        conflicts.push({
          testCaseId: tc.id,
          filePath: anchor.filePath,
          studioSummary: `type=${currentType}, tags=[${currentTags.join(', ')}]`,
          repoSummary: `type=${incomingType}, tags=[${incomingTags.join(', ')}]`,
          detectedAt: now,
        });
        suiteChanged = true;
        return {
          ...tc,
          syncMeta: {
            ...tc.syncMeta,
            externalSpecPath: anchor.filePath,
            externalLine: anchor.line,
            syncState: 'conflict' as const,
          },
        };
      }

      const metaChanged =
        tc.syncMeta?.externalSpecPath !== anchor.filePath ||
        tc.syncMeta?.externalLine !== anchor.line ||
        tc.syncMeta?.lastSyncedHash !== repoHash ||
        tc.syncMeta?.syncState !== 'in-sync';

      if (!repoChanged && !metaChanged) return tc;

      suiteChanged = true;
      const nextCase: TestCase = {
        ...tc,
        testType: incomingType,
        suiteTags: incomingTags,
        syncMeta: {
          externalSpecPath: anchor.filePath,
          externalLine: anchor.line,
          lastSyncedAt: now,
          lastSyncedHash: repoHash,
          syncState: 'in-sync',
        },
      };

      if (repoChanged) {
        casesUpdated += 1;
        updatedTestCases.push({ suiteId: suite.id, testCase: nextCase });
      }
      return nextCase;
    });

    return suiteChanged ? { ...suite, testCases: nextCases, updatedAt: now } : suite;
  });

  return {
    updatedSuites,
    updatedTestCases,
    conflicts,
    stats: {
      anchorsFound: anchors.length,
      casesUpdated,
      conflictsDetected: conflicts.length,
      customBlocksFound: customBlocks.size,
      pageFilesScanned,
    },
  };
}

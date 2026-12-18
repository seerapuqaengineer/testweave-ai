import {
  isBugActive,
  type BugReport,
  type BugRunEvidence,
  type ExecutionSource,
  type TestPriority,
  type TestSeverity,
} from '../types/qa';

export interface IncomingBugFailureDraft {
  title: string;
  summary: string;
  severity: TestSeverity;
  priority: TestPriority;
  executionSource: ExecutionSource;
  environment: string;
  buildVersion: string;
  runId?: string;
  runName?: string;
  suiteId?: string;
  suiteTitle?: string;
  testCaseId?: string;
  testCaseTitle?: string;
  failedStepIndex?: number;
  failedStepText?: string;
  stepsToReproduce: string[];
  expectedResult: string;
  actualResult: string;
  suspectedRootCause?: string;
  playwrightTrace?: string;
  domSnippet?: string;
  screenshotUrl?: string;
  requirementIds: string[];
  assignee?: string;
}

export function getNextBugNumber(bugs: BugReport[]): number {
  return bugs.reduce((max, b) => {
    const m = b.id.match(/(\d+)$/);
    return m ? Math.max(max, Number(m[1])) : max;
  }, bugs.length);
}

export function formatBugId(num: number): string {
  return `BUG-${String(num).padStart(3, '0')}`;
}

export function isSameFailureSignature(
  existing: BugReport,
  incoming: Pick<IncomingBugFailureDraft, 'suiteId' | 'testCaseId' | 'failedStepIndex'>,
): boolean {
  if (!isBugActive(existing.status)) return false;
  if (!existing.testCaseId || !incoming.testCaseId) return false;
  if (existing.testCaseId !== incoming.testCaseId) return false;
  if (existing.suiteId && incoming.suiteId && existing.suiteId !== incoming.suiteId) {
    return false;
  }
  const existingStep =
    typeof existing.failedStepIndex === 'number' ? existing.failedStepIndex : -1;
  const incomingStep =
    typeof incoming.failedStepIndex === 'number' ? incoming.failedStepIndex : -1;
  return existingStep === incomingStep;
}

function buildEvidenceEntry(
  draft: IncomingBugFailureDraft,
  capturedAt: string,
): BugRunEvidence {
  return {
    id: `EV-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    runId: draft.runId,
    runName: draft.runName,
    environment: draft.environment,
    buildVersion: draft.buildVersion,
    failedStepIndex: draft.failedStepIndex,
    failedStepText: draft.failedStepText,
    expectedResult: draft.expectedResult,
    actualResult: draft.actualResult,
    errorMessage: draft.suspectedRootCause,
    playwrightTrace: draft.playwrightTrace,
    domSnippet: draft.domSnippet,
    screenshotUrl: draft.screenshotUrl,
    capturedAt,
  };
}

function ensureBaselineEvidence(bug: BugReport): BugRunEvidence[] {
  if (bug.evidenceHistory && bug.evidenceHistory.length > 0) {
    return bug.evidenceHistory;
  }
  if (!bug.playwrightTrace && !bug.actualResult && typeof bug.failedStepIndex !== 'number') {
    return [];
  }
  return [
    {
      id: `EV-INIT-${bug.id}`,
      runId: bug.runId,
      runName: bug.runName,
      environment: bug.environment,
      buildVersion: bug.buildVersion,
      failedStepIndex: bug.failedStepIndex,
      failedStepText: bug.failedStepText,
      expectedResult: bug.expectedResult,
      actualResult: bug.actualResult,
      errorMessage: bug.suspectedRootCause,
      playwrightTrace: bug.playwrightTrace,
      capturedAt: bug.createdAt,
    },
  ];
}

export interface UpsertBugBatchResult {
  mergedBugs: BugReport[];
  createdBugs: BugReport[];
  updatedBugs: BugReport[];
  bugIdByKey: Map<string, string>;
}

/**
 * Deduplicates incoming failure drafts against active bugs matching
 * (suiteId, testCaseId, failedStepIndex).
 *
 * - If an active match exists: increments occurrenceCount, prepends raw execution
 *   evidence to evidenceHistory, and respects `userEdited` lock so human-edited
 *   fields (title, summary, severity, priority, steps, expected/actual) are never
 *   overwritten by subsequent re-runs.
 * - Otherwise: creates a new BugReport with initial evidenceHistory.
 */
export function upsertFailureBugs(
  existingBugs: BugReport[],
  incomingDrafts: Array<{ key: string; draft: IncomingBugFailureDraft }>,
  now = new Date().toISOString(),
): UpsertBugBatchResult {
  const working = [...existingBugs];
  let nextNum = getNextBugNumber(working);
  const createdBugs: BugReport[] = [];
  const updatedBugs: BugReport[] = [];
  const bugIdByKey = new Map<string, string>();

  for (const { key, draft } of incomingDrafts) {
    const evidence = buildEvidenceEntry(draft, now);
    const matchIndex = working.findIndex((b) => isSameFailureSignature(b, draft));

    if (matchIndex >= 0) {
      const existing = working[matchIndex];
      const priorEvidence = ensureBaselineEvidence(existing);
      const nextOccurrences = (existing.occurrenceCount ?? 1) + 1;
      const mergedReqIds = Array.from(
        new Set([...(existing.requirementIds ?? []), ...(draft.requirementIds ?? [])]),
      );

      const updated: BugReport = existing.userEdited
        ? {
            ...existing,
            runId: draft.runId ?? existing.runId,
            runName: draft.runName ?? existing.runName,
            requirementIds: mergedReqIds,
            playwrightTrace: draft.playwrightTrace || existing.playwrightTrace,
            occurrenceCount: nextOccurrences,
            evidenceHistory: [evidence, ...priorEvidence],
            updatedAt: now,
          }
        : {
            ...existing,
            environment: draft.environment || existing.environment,
            buildVersion: draft.buildVersion || existing.buildVersion,
            runId: draft.runId ?? existing.runId,
            runName: draft.runName ?? existing.runName,
            summary: draft.summary || existing.summary,
            actualResult: draft.actualResult || existing.actualResult,
            expectedResult: draft.expectedResult || existing.expectedResult,
            suspectedRootCause: draft.suspectedRootCause || existing.suspectedRootCause,
            playwrightTrace: draft.playwrightTrace || existing.playwrightTrace,
            failedStepText: draft.failedStepText || existing.failedStepText,
            requirementIds: mergedReqIds,
            occurrenceCount: nextOccurrences,
            evidenceHistory: [evidence, ...priorEvidence],
            updatedAt: now,
          };

      working[matchIndex] = updated;
      updatedBugs.push(updated);
      bugIdByKey.set(key, updated.id);
    } else {
      nextNum += 1;
      const bugId = formatBugId(nextNum);
      const created: BugReport = {
        id: bugId,
        title: draft.title,
        summary: draft.summary,
        severity: draft.severity,
        priority: draft.priority,
        status: 'Open',
        executionSource: draft.executionSource,
        environment: draft.environment,
        buildVersion: draft.buildVersion,
        runId: draft.runId,
        runName: draft.runName,
        suiteId: draft.suiteId,
        suiteTitle: draft.suiteTitle,
        testCaseId: draft.testCaseId,
        testCaseTitle: draft.testCaseTitle,
        failedStepIndex: draft.failedStepIndex,
        failedStepText: draft.failedStepText,
        stepsToReproduce: draft.stepsToReproduce,
        expectedResult: draft.expectedResult,
        actualResult: draft.actualResult,
        suspectedRootCause: draft.suspectedRootCause,
        playwrightTrace: draft.playwrightTrace,
        requirementIds: draft.requirementIds,
        assignee: draft.assignee || 'Engineering Team',
        occurrenceCount: 1,
        userEdited: false,
        evidenceHistory: [evidence],
        createdAt: now,
        updatedAt: now,
      };
      working.unshift(created);
      createdBugs.push(created);
      bugIdByKey.set(key, created.id);
    }
  }

  return {
    mergedBugs: working,
    createdBugs,
    updatedBugs,
    bugIdByKey,
  };
}

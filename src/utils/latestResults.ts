import type { ExecutionStatus, QAProject, TestCaseRef } from '../types/qa';

export interface LatestResult { runId: string; runName: string; status: ExecutionStatus }

export const caseKey = (ref: TestCaseRef) => `${ref.suiteId}::${ref.testCaseId}`;

/** The newest real result of every test case. A new run that has not reached a case yet does not hide its last result. */
export function latestResults(project: QAProject): Map<string, LatestResult> {
  const found = new Map<string, LatestResult>();
  const newestFirst = [...project.testRuns].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  for (const run of newestFirst) {
    for (const entry of run.entries) {
      const key = caseKey(entry);
      if (entry.status !== 'Not Run' && !found.has(key)) found.set(key, { runId: run.id, runName: run.name, status: entry.status });
    }
  }
  return found;
}

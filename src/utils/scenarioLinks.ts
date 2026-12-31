import type { QAProject } from '../types/qa';

/** Test cases linked to a test scenario that exists: one of their own suite, or one of the project (AI Tester). */
export function casesWithScenario(project: QAProject): number {
  const shared = (project.customRequirements ?? []).map((r) => r.id);
  return project.suites.reduce((n, suite) => {
    const ids = new Set([...shared, ...suite.requirements.map((r) => r.id)]);
    return n + suite.testCases.filter((tc) => tc.requirementIds.some((id) => ids.has(id))).length;
  }, 0);
}

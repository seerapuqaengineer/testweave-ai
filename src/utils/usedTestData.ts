import type { QAProject, TestCaseRef } from '../types/qa';

export interface UsedValue { field: string; value: string; cases: TestCaseRef[] }

/** Every value that saved tests type or choose, and the test cases that use it. */
export function usedTestData(project: QAProject): UsedValue[] {
  const labels = new Map((project.appDiscovery?.pages ?? []).flatMap((p) => p.locators.map((l) => [l.id, l.label] as const)));
  const found = new Map<string, UsedValue>();
  for (const suite of project.suites) for (const tc of suite.testCases) for (const step of tc.structuredSteps ?? []) {
    if ((step.action !== 'fill' && step.action !== 'select') || !step.value) continue;
    const field = (step.locatorId && labels.get(step.locatorId)) || step.intent;
    const key = `${field}|${step.value}`;
    const entry = found.get(key) ?? { field, value: step.value, cases: [] };
    if (!entry.cases.some((c) => c.suiteId === suite.id && c.testCaseId === tc.id)) entry.cases.push({ suiteId: suite.id, testCaseId: tc.id });
    found.set(key, entry);
  }
  return [...found.values()].sort((a, b) => a.field.localeCompare(b.field));
}

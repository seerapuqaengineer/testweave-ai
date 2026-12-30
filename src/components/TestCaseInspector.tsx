import { useEffect, useState } from 'react';
import { Check, Copy, Pencil, PlayCircle, Trash2, X } from 'lucide-react';
import {
  ALL_AUTOMATION_READINESS,
  ALL_CATEGORIES,
  ALL_REVIEW_STATUSES,
  ALL_TEST_TYPES,
  CATEGORY_META,
  CORE_SUITE_TAGS,
  TEST_TYPE_META,
  resolveAutomationReadiness,
  resolveSuiteTags,
  resolveTestType,
  type AutomationReadiness,
  type ExecutionStatus,
  type RequirementItem,
  type SuiteTag,
  type TestCase,
  type TestCaseReviewStatus,
  type TestCategory,
  type TestPriority,
  type TestSeverity,
  type TestType,
} from '../types/qa';
import { formatSingleTestCaseMarkdown } from '../utils/exportSuite';

interface TestCaseInspectorProps {
  testCase: TestCase;
  requirements: RequirementItem[];
  linkedPlanNames: string[];
  latestRunSummary?: { runName: string; status: ExecutionStatus } | null;
  onRunInBrowser: () => void;
  onUpdate: (updated: TestCase) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}

export function TestCaseInspector({
  testCase,
  requirements,
  linkedPlanNames,
  latestRunSummary,
  onRunInBrowser,
  onUpdate,
  onDelete,
  onClose,
}: TestCaseInspectorProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [draftTitle, setDraftTitle] = useState(testCase.title);
  const [draftCategory, setDraftCategory] = useState<TestCategory>(testCase.category);
  const [draftPriority, setDraftPriority] = useState<TestPriority>(testCase.priority);
  const [draftSeverity, setDraftSeverity] = useState<TestSeverity>(testCase.severity);
  const [draftReviewStatus, setDraftReviewStatus] = useState<TestCaseReviewStatus>(
    testCase.reviewStatus ?? 'Draft',
  );
  const [draftAutomationReadiness, setDraftAutomationReadiness] = useState<AutomationReadiness>(
    resolveAutomationReadiness(testCase),
  );
  const [draftReqIds, setDraftReqIds] = useState<string[]>(testCase.requirementIds);
  const [draftPreconditions, setDraftPreconditions] = useState(
    testCase.preconditions.join('\n'),
  );
  const [draftTestData, setDraftTestData] = useState(testCase.testData);
  const [draftSteps, setDraftSteps] = useState(testCase.steps.join('\n'));
  const [draftExpected, setDraftExpected] = useState(testCase.expectedResults.join('\n'));

  useEffect(() => {
    setIsEditing(false);
    setDraftTitle(testCase.title);
    setDraftCategory(testCase.category);
    setDraftPriority(testCase.priority);
    setDraftSeverity(testCase.severity);
    setDraftReviewStatus(testCase.reviewStatus ?? 'Draft');
    setDraftAutomationReadiness(resolveAutomationReadiness(testCase));
    setDraftReqIds(testCase.requirementIds);
    setDraftPreconditions(testCase.preconditions.join('\n'));
    setDraftTestData(testCase.testData);
    setDraftSteps(testCase.steps.join('\n'));
    setDraftExpected(testCase.expectedResults.join('\n'));
  }, [testCase.id, testCase.reviewStatus, testCase.automationReadiness]);

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const toggleDraftReq = (id: string) => {
    setDraftReqIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSaveEdits = () => {
    const updatedSteps = draftSteps
      .split('\n')
      .map((s) => s.replace(/^\d+\.\s*/, '').trim())
      .filter(Boolean);
    const updatedExpected = draftExpected
      .split('\n')
      .map((s) => s.replace(/^[-*]\s*/, '').trim())
      .filter(Boolean);

    onUpdate({
      ...testCase,
      title: draftTitle.trim() || testCase.title,
      category: draftCategory,
      priority: draftPriority,
      severity: draftSeverity,
      reviewStatus: draftReviewStatus,
      automationReadiness: draftAutomationReadiness,
      requirementIds: draftReqIds,
      preconditions: draftPreconditions
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      testData: draftTestData.trim(),
      steps: updatedSteps.length > 0 ? updatedSteps : testCase.steps,
      expectedResults: updatedExpected.length > 0 ? updatedExpected : testCase.expectedResults,
    });
    setIsEditing(false);
  };

  const linkedReqObjects = requirements.filter((r) => testCase.requirementIds.includes(r.id));

  return (
    <aside
      aria-label={`Test case inspector for ${testCase.id}`}
      className="flex h-full flex-col border-l border-slate-200 bg-white"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
            <span className="font-mono font-semibold text-slate-900">{testCase.id}</span>
            <span aria-hidden="true">·</span>
            <span className="font-medium text-slate-700">
              {CATEGORY_META[testCase.category].label}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-slate-700">{testCase.priority}</span>
            <span aria-hidden="true">·</span>
            <span>{testCase.severity} severity</span>
            {testCase.isCustom && (
              <>
                <span aria-hidden="true">·</span>
                <span>Manual</span>
              </>
            )}
          </div>
          {!isEditing && (
            <h2 className="mt-1.5 font-display text-base font-bold leading-snug text-slate-900">
              {testCase.title}
            </h2>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {!isEditing && (
            <button
              type="button"
              onClick={onRunInBrowser}
              title="The AI runs this case in a real browser"
              className="mr-1 inline-flex h-8 items-center gap-1.5 rounded-md bg-blue-700 px-2.5 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap"
            >
              <PlayCircle className="h-3.5 w-3.5" />
              <span>Run in browser</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => copyText(formatSingleTestCaseMarkdown(testCase), 'markdown')}
            title="Copy test case as Markdown"
            className="inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 whitespace-nowrap"
          >
            {copiedKey === 'markdown' ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-600" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span>Copy</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setIsEditing((prev) => !prev)}
            title="Edit test case"
            className={`inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
              isEditing
                ? 'bg-slate-900 text-white'
                : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={() => onDelete(testCase.id)}
            title="Delete test case"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-red-50 hover:text-red-700"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close inspector"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Traceability, Review, Type & Suite Tag Context Strip */}
      <div className="space-y-2 border-b border-slate-200 bg-slate-50/70 px-6 py-2.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-slate-500">Type:</span>
            <select
              aria-label={`Testing type for ${testCase.id}`}
              value={resolveTestType(testCase)}
              onChange={(e) =>
                onUpdate({
                  ...testCase,
                  testType: e.target.value as TestType,
                })
              }
              className="rounded border border-slate-300 bg-white px-2 py-0.5 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none"
            >
              {ALL_TEST_TYPES.map((t) => (
                <option key={t} value={t}>
                  {TEST_TYPE_META[t].label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-slate-500">Review:</span>
            <select
              aria-label="Test case review status"
              value={testCase.reviewStatus ?? 'Draft'}
              onChange={(e) =>
                onUpdate({
                  ...testCase,
                  reviewStatus: e.target.value as TestCaseReviewStatus,
                })
              }
              className={`rounded border border-slate-300 bg-white px-2 py-0.5 text-xs font-medium focus:border-blue-600 focus:outline-none ${
                (testCase.reviewStatus ?? 'Draft') === 'Approved'
                  ? 'text-emerald-700'
                  : (testCase.reviewStatus ?? 'Draft') === 'Needs Update'
                    ? 'text-amber-700'
                    : 'text-slate-700'
              }`}
            >
              {ALL_REVIEW_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-slate-500">Mode:</span>
            <select
              aria-label={`Automation readiness for ${testCase.id}`}
              value={resolveAutomationReadiness(testCase)}
              onChange={(e) => {
                const nextMode = e.target.value as AutomationReadiness;
                setDraftAutomationReadiness(nextMode);
                onUpdate({
                  ...testCase,
                  automationReadiness: nextMode,
                });
              }}
              className={`rounded border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium hover:border-slate-300 focus:border-blue-600 focus:outline-none ${
                resolveAutomationReadiness(testCase) === 'Automate'
                  ? 'text-blue-700'
                  : resolveAutomationReadiness(testCase) === 'Hybrid'
                    ? 'text-indigo-700'
                    : 'text-slate-600'
              }`}
            >
              {ALL_AUTOMATION_READINESS.map((mode) => (
                <option key={mode} value={mode}>
                  {mode}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/70">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-slate-500 mr-0.5">Suites:</span>
            {CORE_SUITE_TAGS.map((tag) => {
              const currentTags = resolveSuiteTags(testCase);
              const active = currentTags.includes(tag);
              const toggleTag = () => {
                const nextTags: SuiteTag[] = active
                  ? currentTags.filter((t) => t !== tag)
                  : [...currentTags, tag];
                onUpdate({
                  ...testCase,
                  suiteTags: nextTags,
                });
              };
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={toggleTag}
                  className={`rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                    active
                      ? tag === 'smoke'
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                        : tag === 'sanity'
                          ? 'border-amber-300 bg-amber-50 text-amber-800'
                          : tag === 'flaky'
                            ? 'border-red-300 bg-red-50 text-red-700'
                            : 'border-blue-300 bg-blue-50 text-blue-800'
                      : 'border-slate-200 bg-white text-slate-500 hover:border-slate-300 hover:text-slate-700'
                  }`}
                >
                  {active ? `✓ ${tag}` : `+ ${tag}`}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-3 text-slate-600">
            <span>
              <span className="text-slate-500">Plans: </span>
              <span className="font-medium text-slate-800">
                {linkedPlanNames.length > 0 ? linkedPlanNames.join(', ') : 'Unplanned'}
              </span>
            </span>
            <span>
              <span className="text-slate-500">Run: </span>
              <span className="font-medium text-slate-800">
                {latestRunSummary ? latestRunSummary.status : 'Not run'}
              </span>
            </span>
          </div>
        </div>
      </div>

      {/* Scrollable Inspector Body */}
      <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
        {isEditing ? (
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700">Title</label>
              <input
                type="text"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700">Category</label>
                <select
                  value={draftCategory}
                  onChange={(e) => setDraftCategory(e.target.value as TestCategory)}
                  className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                >
                  {ALL_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {CATEGORY_META[c].label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Priority</label>
                <select
                  value={draftPriority}
                  onChange={(e) => setDraftPriority(e.target.value as TestPriority)}
                  className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                >
                  <option value="P0">P0</option>
                  <option value="P1">P1</option>
                  <option value="P2">P2</option>
                  <option value="P3">P3</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Severity</label>
                <select
                  value={draftSeverity}
                  onChange={(e) => setDraftSeverity(e.target.value as TestSeverity)}
                  className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                >
                  <option value="Critical">Critical</option>
                  <option value="High">High</option>
                  <option value="Medium">Medium</option>
                  <option value="Low">Low</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Review Status</label>
                <select
                  value={draftReviewStatus}
                  onChange={(e) => setDraftReviewStatus(e.target.value as TestCaseReviewStatus)}
                  className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                >
                  {ALL_REVIEW_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
              <div className="col-span-2 sm:col-span-4">
                <label className="block text-xs font-semibold text-slate-700">
                  Automation Readiness
                </label>
                <select
                  value={draftAutomationReadiness}
                  onChange={(e) =>
                    setDraftAutomationReadiness(e.target.value as AutomationReadiness)
                  }
                  className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                >
                  {ALL_AUTOMATION_READINESS.map((mode) => (
                    <option key={mode} value={mode}>
                      {mode}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {requirements.length > 0 && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Linked Requirements
                </label>
                <div className="space-y-1">
                  {requirements.map((req) => {
                    const checked = draftReqIds.includes(req.id);
                    return (
                      <button
                        key={req.id}
                        type="button"
                        onClick={() => toggleDraftReq(req.id)}
                        className={`flex w-full items-center gap-2 rounded-md border px-2.5 py-1.5 text-left text-xs ${
                          checked
                            ? 'border-blue-600 bg-blue-50/40 text-slate-900'
                            : 'border-slate-200 bg-white text-slate-600'
                        }`}
                      >
                        <span
                          className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border ${
                            checked
                              ? 'border-blue-600 bg-blue-600 text-white'
                              : 'border-slate-300 bg-white'
                          }`}
                        >
                          {checked && <Check className="h-2.5 w-2.5" />}
                        </span>
                        <span className="font-mono font-medium">{req.id}</span>
                        <span className="truncate">{req.title}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Preconditions (one per line)
              </label>
              <textarea
                rows={2}
                value={draftPreconditions}
                onChange={(e) => setDraftPreconditions(e.target.value)}
                className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">Test Data</label>
              <textarea
                rows={2}
                value={draftTestData}
                onChange={(e) => setDraftTestData(e.target.value)}
                className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Steps (one per line)
              </label>
              <textarea
                rows={4}
                value={draftSteps}
                onChange={(e) => setDraftSteps(e.target.value)}
                className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Expected Results (one per line)
              </label>
              <textarea
                rows={4}
                value={draftExpected}
                onChange={(e) => setDraftExpected(e.target.value)}
                className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsEditing(false)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveEdits}
                className="rounded-md bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-800"
              >
                Save Changes
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Linked Requirements */}
            {linkedReqObjects.length > 0 && (
              <section>
                <h3 className="text-xs font-semibold text-slate-500">Linked Requirements</h3>
                <ul className="mt-2 space-y-1.5 text-sm">
                  {linkedReqObjects.map((req) => (
                    <li key={req.id} className="text-slate-800">
                      <span className="font-mono text-xs font-semibold text-blue-700">
                        {req.id}
                      </span>
                      <span aria-hidden="true" className="text-slate-400">
                        {' '}
                        ·{' '}
                      </span>
                      <span className="font-medium">{req.title}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* Preconditions */}
            {testCase.preconditions.length > 0 && (
              <section className={linkedReqObjects.length > 0 ? 'pt-5 border-t border-slate-200' : ''}>
                <h3 className="text-xs font-semibold text-slate-500">Preconditions</h3>
                <ul className="mt-2 space-y-1.5 text-sm text-slate-700 list-disc pl-4">
                  {testCase.preconditions.map((item, idx) => (
                    <li key={idx} className="leading-relaxed">
                      {item}
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* Test Data */}
            {testCase.testData && (
              <section className="pt-5 border-t border-slate-200">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-500">Test Data</h3>
                  <button
                    type="button"
                    onClick={() => copyText(testCase.testData, 'testdata')}
                    className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-900"
                  >
                    {copiedKey === 'testdata' ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-600" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
                <pre className="mt-2 overflow-x-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs leading-relaxed text-slate-800 whitespace-pre-wrap">
                  {testCase.testData}
                </pre>
              </section>
            )}

            {/* API Contract */}
            {testCase.apiDetails && (testCase.apiDetails.endpoint || testCase.apiDetails.method) && (
              <section className="pt-5 border-t border-slate-200">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-slate-500">API Request Contract</h3>
                  {testCase.apiDetails.expectedStatus && (
                    <span className="font-mono text-xs font-medium text-slate-700">
                      Expect {testCase.apiDetails.expectedStatus}
                    </span>
                  )}
                </div>

                <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 divide-y divide-slate-200">
                  <div className="flex items-center gap-2 px-3 py-2 font-mono text-xs">
                    <span className="font-semibold text-blue-700">
                      {testCase.apiDetails.method || 'GET'}
                    </span>
                    <span className="text-slate-900 break-all">
                      {testCase.apiDetails.endpoint}
                    </span>
                  </div>

                  {testCase.apiDetails.headers && (
                    <div className="px-3 py-2">
                      <div className="text-[11px] font-medium text-slate-500 mb-1">Headers</div>
                      <pre className="font-mono text-xs text-slate-700 whitespace-pre-wrap">
                        {testCase.apiDetails.headers}
                      </pre>
                    </div>
                  )}

                  {testCase.apiDetails.payload && (
                    <div className="px-3 py-2">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[11px] font-medium text-slate-500">Payload</span>
                        <button
                          type="button"
                          onClick={() => copyText(testCase.apiDetails?.payload || '', 'payload')}
                          className="text-[11px] text-slate-500 hover:text-slate-900"
                        >
                          {copiedKey === 'payload' ? 'Copied' : 'Copy JSON'}
                        </button>
                      </div>
                      <pre className="overflow-x-auto font-mono text-xs text-slate-800 whitespace-pre-wrap">
                        {testCase.apiDetails.payload}
                      </pre>
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* Numbered Test Steps */}
            <section className="pt-5 border-t border-slate-200">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-500">Test Steps</h3>
                <span className="font-mono text-xs tabular-nums text-slate-500">
                  {testCase.steps.length} steps
                </span>
              </div>

              <ol className="mt-2.5 space-y-2.5">
                {testCase.steps.map((step, idx) => (
                  <li key={idx} className="flex items-start gap-3 text-sm leading-relaxed text-slate-800">
                    <span className="mt-0.5 font-mono text-xs font-medium text-slate-400 tabular-nums shrink-0">
                      {String(idx + 1).padStart(2, '0')}.
                    </span>
                    <span>{step}</span>
                  </li>
                ))}
              </ol>
            </section>

            {/* Expected Results */}
            <section className="pt-5 border-t border-slate-200">
              <h3 className="text-xs font-semibold text-slate-500">Expected Results</h3>
              <ul className="mt-2.5 space-y-2">
                {testCase.expectedResults.map((result, idx) => (
                  <li
                    key={idx}
                    className="flex items-start gap-2.5 text-sm leading-relaxed text-slate-900"
                  >
                    <span className="mt-0.5 font-mono text-xs font-medium text-emerald-700 tabular-nums shrink-0">
                      {String(idx + 1).padStart(2, '0')}.
                    </span>
                    <span>{result}</span>
                  </li>
                ))}
              </ul>
            </section>
          </>
        )}
      </div>
    </aside>
  );
}

import { useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, Bug, Loader2, Wand2, X } from 'lucide-react';
import { draftBugWithAI } from '../services/qaAgentApi';
import {
  ALL_BUG_STATUSES,
  type BugReport,
  type BugStatus,
  type ExecutionSource,
  type QAProject,
  type TestPriority,
  type TestSeverity,
} from '../types/qa';

export interface BugDraftContext {
  executionSource: ExecutionSource;
  environment: string;
  buildVersion: string;
  runId?: string;
  runName?: string;
  suiteId?: string;
  suiteTitle?: string;
  testCaseId?: string;
  testCaseTitle: string;
  priority?: TestPriority;
  severity?: TestSeverity;
  steps: string[];
  expectedResults: string[];
  failedStepIndex?: number;
  failedStepText?: string;
  actualResult: string;
  playwrightTrace?: string;
  notes?: string;
  requirementIds: string[];
}

interface BugReportModalProps {
  project: QAProject;
  context?: BugDraftContext | null;
  autoDraftWithAI?: boolean;
  onSaveBug: (bug: BugReport) => void;
  onClose: () => void;
}

const SEVERITIES: TestSeverity[] = ['Critical', 'High', 'Medium', 'Low'];
const PRIORITIES: TestPriority[] = ['P0', 'P1', 'P2', 'P3'];
const BUG_STATUSES: BugStatus[] = ALL_BUG_STATUSES;

export function BugReportModal({
  project,
  context,
  autoDraftWithAI = false,
  onSaveBug,
  onClose,
}: BugReportModalProps) {
  const nextBugId = (() => {
    const existing = project.bugs ?? [];
    let maxNum = existing.length;
    for (const b of existing) {
      const m = b.id.match(/(\d+)$/);
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    }
    return `BUG-${String(maxNum + 1).padStart(3, '0')}`;
  })();

  const [title, setTitle] = useState(
    context
      ? typeof context.failedStepIndex === 'number'
        ? `${context.testCaseId || 'Case'} Step ${context.failedStepIndex + 1} failed: ${context.testCaseTitle}`
        : `${context.testCaseId || 'Case'} failed: ${context.testCaseTitle}`
      : '',
  );
  const [summary, setSummary] = useState(
    context?.actualResult || '',
  );
  const [severity, setSeverity] = useState<TestSeverity>(context?.severity ?? 'High');
  const [priority, setPriority] = useState<TestPriority>(context?.priority ?? 'P1');
  const [status, setStatus] = useState<BugStatus>('Open');
  const [executionSource, setExecutionSource] = useState<ExecutionSource>(
    context?.executionSource ?? 'Manual',
  );
  const [environment, setEnvironment] = useState(context?.environment || 'Staging');
  const [buildVersion, setBuildVersion] = useState(
    context?.buildVersion || project.releaseVersion || 'v1.0.0',
  );
  const [assignee, setAssignee] = useState('Engineering Team');
  const [stepsText, setStepsText] = useState(
    context
      ? context.steps
          .slice(
            0,
            typeof context.failedStepIndex === 'number'
              ? context.failedStepIndex + 1
              : context.steps.length,
          )
          .join('\n')
      : '',
  );
  const [expectedResult, setExpectedResult] = useState(
    context?.expectedResults.join('; ') || '',
  );
  const [actualResult, setActualResult] = useState(context?.actualResult || '');
  const [suspectedRootCause, setSuspectedRootCause] = useState('');
  const [playwrightTrace, setPlaywrightTrace] = useState(context?.playwrightTrace || '');
  const [isDraftingAI, setIsDraftingAI] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runAiDraft = async () => {
    if (!context) return;
    setIsDraftingAI(true);
    setError(null);
    try {
      const draft = await draftBugWithAI({
        projectName: project.name,
        environment,
        buildVersion,
        executionSource,
        suiteTitle: context.suiteTitle,
        testCaseId: context.testCaseId,
        testCaseTitle: context.testCaseTitle,
        priority: context.priority,
        severity: context.severity,
        steps: context.steps,
        expectedResults: context.expectedResults,
        failedStepIndex: context.failedStepIndex,
        failedStepText: context.failedStepText,
        actualResult: actualResult || context.actualResult,
        playwrightTrace: playwrightTrace || context.playwrightTrace,
        notes: context.notes,
      });
      setTitle(draft.title);
      setSummary(draft.summary);
      setSeverity(draft.severity);
      setPriority(draft.priority);
      if (draft.stepsToReproduce.length > 0) {
        setStepsText(draft.stepsToReproduce.join('\n'));
      }
      setExpectedResult(draft.expectedResult);
      setActualResult(draft.actualResult);
      setSuspectedRootCause(draft.suspectedRootCause);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to draft bug report with AI.');
    } finally {
      setIsDraftingAI(false);
    }
  };

  useEffect(() => {
    if (autoDraftWithAI && context) {
      void runAiDraft();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (title.trim().length < 4) {
      setError('Enter a descriptive bug title (at least 4 characters).');
      return;
    }
    const now = new Date().toISOString();
    const cleanedSteps = stepsText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const cleanedTrace = playwrightTrace.trim() || undefined;
    const initialEvidence =
      context?.runId || cleanedTrace
        ? [
            {
              id: `EV-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              runId: context?.runId,
              runName: context?.runName,
              environment: environment.trim() || 'Staging',
              buildVersion: buildVersion.trim() || project.releaseVersion,
              failedStepIndex: context?.failedStepIndex,
              failedStepText: context?.failedStepText,
              expectedResult: context?.expectedResults.join('; ') || expectedResult.trim(),
              actualResult: context?.actualResult || actualResult.trim(),
              errorMessage: suspectedRootCause.trim() || undefined,
              playwrightTrace: cleanedTrace,
              capturedAt: now,
            },
          ]
        : undefined;

    const bug: BugReport = {
      id: nextBugId,
      title: title.trim(),
      summary: summary.trim() || actualResult.trim(),
      severity,
      priority,
      status,
      executionSource,
      environment: environment.trim() || 'Staging',
      buildVersion: buildVersion.trim() || project.releaseVersion,
      runId: context?.runId,
      runName: context?.runName,
      suiteId: context?.suiteId,
      suiteTitle: context?.suiteTitle,
      testCaseId: context?.testCaseId,
      testCaseTitle: context?.testCaseTitle,
      failedStepIndex: context?.failedStepIndex,
      failedStepText: context?.failedStepText,
      stepsToReproduce: cleanedSteps,
      expectedResult: expectedResult.trim(),
      actualResult: actualResult.trim(),
      suspectedRootCause: suspectedRootCause.trim() || undefined,
      playwrightTrace: cleanedTrace,
      requirementIds: context?.requirementIds ?? [],
      assignee: assignee.trim() || 'Engineering Team',
      occurrenceCount: 1,
      userEdited: false,
      evidenceHistory: initialEvidence,
      createdAt: now,
      updatedAt: now,
    };
    onSaveBug(bug);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bug-report-modal-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-6 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Bug className="h-3.5 w-3.5 text-red-600" />
              <span className="font-mono font-semibold text-slate-800">{nextBugId}</span>
              {context?.testCaseId && (
                <>
                  <span>·</span>
                  <span className="font-mono">{context.testCaseId}</span>
                </>
              )}
              {typeof context?.failedStepIndex === 'number' && (
                <>
                  <span>·</span>
                  <span className="text-red-700 font-medium">
                    Step {context.failedStepIndex + 1} Failed
                  </span>
                </>
              )}
            </div>
            <h2
              id="bug-report-modal-title"
              className="mt-0.5 font-display text-base font-bold text-slate-900"
            >
              Report Defect
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {context && (
              <button
                type="button"
                disabled={isDraftingAI}
                onClick={runAiDraft}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-700 bg-white px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 disabled:opacity-50 whitespace-nowrap"
              >
                {isDraftingAI ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Drafting...</span>
                  </>
                ) : (
                  <>
                    <Wand2 className="h-3.5 w-3.5" />
                    <span>AI Draft Report</span>
                  </>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close bug report dialog"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <span>{error}</span>
            </div>
          )}

          {isDraftingAI && (
            <div className="flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50/60 px-3.5 py-2.5 text-xs text-blue-900">
              <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
              <span>
                Synthesizing structured reproduction steps, expected vs. actual results, and root-cause hypothesis...
              </span>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-800">Bug Title</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Concise, specific failure description"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label className="block text-xs font-semibold text-slate-800">Severity</label>
              <select
                value={severity}
                onChange={(e) => setSeverity(e.target.value as TestSeverity)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
              >
                {SEVERITIES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-800">Priority</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as TestPriority)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs text-slate-900"
              >
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-800">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as BugStatus)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
              >
                {BUG_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-800">Found By</label>
              <select
                value={executionSource}
                onChange={(e) => setExecutionSource(e.target.value as ExecutionSource)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
              >
                <option value="AI Playwright">AI Testing</option>
                <option value="Manual">Manual QA</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold text-slate-800">Environment</label>
              <input
                type="text"
                value={environment}
                onChange={(e) => setEnvironment(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-800">Build Version</label>
              <input
                type="text"
                value={buildVersion}
                onChange={(e) => setBuildVersion(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs text-slate-900"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-800">Assignee</label>
              <input
                type="text"
                value={assignee}
                onChange={(e) => setAssignee(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-800">Summary</label>
            <textarea
              rows={2}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-800">
              Steps to Reproduce <span className="font-normal text-slate-400">(one per line)</span>
            </label>
            <textarea
              rows={3}
              value={stepsText}
              onChange={(e) => setStepsText(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-800">Expected Result</label>
              <textarea
                rows={2}
                value={expectedResult}
                onChange={(e) => setExpectedResult(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-800">Actual Result</label>
              <textarea
                rows={2}
                value={actualResult}
                onChange={(e) => setActualResult(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-800">
              Suspected Root Cause{' '}
              <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <textarea
              rows={2}
              value={suspectedRootCause}
              onChange={(e) => setSuspectedRootCause(e.target.value)}
              placeholder="AI diagnosis or engineering notes"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          {playwrightTrace && (
            <div>
              <label className="block text-xs font-semibold text-slate-800">
                Execution Trace / Error Details
              </label>
              <textarea
                rows={3}
                value={playwrightTrace}
                onChange={(e) => setPlaywrightTrace(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-[11px] text-slate-800 focus:border-blue-600 focus:outline-none"
              />
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isDraftingAI}
              className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50"
            >
              Log Bug ({nextBugId})
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

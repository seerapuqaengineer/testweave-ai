import { useState } from 'react';
import { Check, Copy, RefreshCw } from 'lucide-react';
import type { FeatureSuite, TestSeverity } from '../types/qa';

interface RiskAnalysisViewProps {
  suite: FeatureSuite;
  onRefineRequirement: () => void;
}

function getSeverityTextClass(severity: TestSeverity): string {
  switch (severity) {
    case 'Critical':
      return 'text-red-700 font-semibold';
    case 'High':
      return 'text-amber-700 font-semibold';
    case 'Medium':
      return 'text-slate-700 font-medium';
    default:
      return 'text-slate-500';
  }
}

export function RiskAnalysisView({ suite, onRefineRequirement }: RiskAnalysisViewProps) {
  const [copiedQuestions, setCopiedQuestions] = useState(false);

  const handleCopyQuestions = async () => {
    const lines = [
      `## QA Risk Review & Clarifying Questions — ${suite.suiteTitle}`,
      '',
      ...suite.riskAreas.map(
        (risk, idx) =>
          `${idx + 1}. **[${risk.severity}] ${risk.area}**\n   - Risk: ${risk.rationale}\n   - Question: ${risk.clarifyingQuestion}`,
      ),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedQuestions(true);
      setTimeout(() => setCopiedQuestions(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-7 space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
        <div className="max-w-2xl">
          <h2 className="font-display text-lg font-bold tracking-tight text-slate-900">
            Extracted Requirements, QA Risks & Assumptions
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-slate-600">
            Traceable requirements and shift-left review questions for{' '}
            <span className="font-medium text-slate-900">{suite.suiteTitle}</span>.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {suite.riskAreas.length > 0 && (
            <button
              type="button"
              onClick={handleCopyQuestions}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              {copiedQuestions ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Copied Questions</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy Grooming Questions</span>
                </>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={onRefineRequirement}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Refine & Regenerate</span>
          </button>
        </div>
      </div>

      {/* Tracked Requirements */}
      <section>
        <div className="flex items-baseline justify-between mb-3">
          <h3 className="font-display text-sm font-bold text-slate-900">
            Tracked Requirements
          </h3>
          <span className="font-mono text-xs tabular-nums text-slate-500">
            {suite.requirements.length} requirements
          </span>
        </div>

        {suite.requirements.length === 0 ? (
          <div className="rounded-lg border border-slate-200 bg-white px-5 py-6 text-sm text-slate-500">
            No discrete requirements extracted for this suite.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
            {suite.requirements.map((req) => {
              const linkedCount = suite.testCases.filter((tc) =>
                tc.requirementIds.includes(req.id),
              ).length;
              return (
                <div key={req.id} className="flex items-start justify-between gap-4 px-5 py-3.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-sm">
                      <span className="font-mono text-xs font-semibold text-blue-700">
                        {req.id}
                      </span>
                      <span className="font-semibold text-slate-900">{req.title}</span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">
                      {req.description}
                    </p>
                  </div>
                  <div className="text-right text-xs text-slate-500 whitespace-nowrap shrink-0 tabular-nums">
                    <span className="font-mono font-medium text-slate-700">{req.priority}</span>
                    <span aria-hidden="true"> · </span>
                    <span>{linkedCount} linked cases</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Risk Areas */}
      <section>
        <div className="flex items-baseline justify-between mb-3">
          <h3 className="font-display text-sm font-bold text-slate-900">
            Identified Quality Risks
          </h3>
          <span className="font-mono text-xs tabular-nums text-slate-500">
            {suite.riskAreas.length} items
          </span>
        </div>

        {suite.riskAreas.length === 0 ? (
          <div className="rounded-lg border border-slate-200 bg-white px-6 py-8 text-center text-sm text-slate-500">
            No requirement risk areas were recorded for this suite.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
            {suite.riskAreas.map((risk, idx) => (
              <div key={idx} className="p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h4 className="font-display text-sm font-bold text-slate-900">
                    {String(idx + 1).padStart(2, '0')}. {risk.area}
                  </h4>
                  <span className={`text-xs ${getSeverityTextClass(risk.severity)}`}>
                    {risk.severity} Risk
                  </span>
                </div>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{risk.rationale}</p>
                <div className="mt-3 pt-3 border-t border-slate-100 text-sm">
                  <span className="text-xs font-semibold text-slate-500">
                    Question for Product / Dev:{' '}
                  </span>
                  <span className="text-slate-900">{risk.clarifyingQuestion}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Assumptions & Source Requirement */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2 pt-2 border-t border-slate-200">
        <section>
          <h3 className="font-display text-sm font-bold text-slate-900">Testing Assumptions</h3>
          {suite.assumptions.length === 0 ? (
            <p className="mt-2 text-sm text-slate-500">No explicit assumptions listed.</p>
          ) : (
            <ul className="mt-3 space-y-2 text-sm leading-relaxed text-slate-700 list-disc pl-5">
              {suite.assumptions.map((assumption, idx) => (
                <li key={idx}>{assumption}</li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <h3 className="font-display text-sm font-bold text-slate-900">
            Source Feature Specification
          </h3>
          <div className="mt-3 space-y-3 rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-700">
            <div>
              <div className="text-xs font-semibold text-slate-500">Feature Requirement</div>
              <p className="mt-1 whitespace-pre-wrap leading-relaxed">{suite.requirement}</p>
            </div>
            {suite.acceptanceCriteria && (
              <div className="pt-3 border-t border-slate-100">
                <div className="text-xs font-semibold text-slate-500">Acceptance Criteria</div>
                <p className="mt-1 whitespace-pre-wrap leading-relaxed">
                  {suite.acceptanceCriteria}
                </p>
              </div>
            )}
            {suite.apiContext && (
              <div className="pt-3 border-t border-slate-100">
                <div className="text-xs font-semibold text-slate-500">API Context</div>
                <pre className="mt-1 overflow-x-auto font-mono text-xs leading-relaxed text-slate-800 whitespace-pre-wrap">
                  {suite.apiContext}
                </pre>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

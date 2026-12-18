import {
  CATEGORY_META,
  formatExecutionSource,
  type BugReport,
  type ExecutionStatus,
  type FeatureSuite,
  type QAProject,
  type ReleaseReportBrief,
  type TestCase,
  type TestPlan,
  type TestRun,
} from '../types/qa';

function escapeCsvCell(value: string): string {
  const normalized = value.replace(/\r\n/g, '\n');
  if (/[",\n]/.test(normalized)) {
    return `"${normalized.replace(/"/g, '""')}"`;
  }
  return normalized;
}

export function exportSuiteToCsv(suite: FeatureSuite): string {
  const headers = [
    'Test ID',
    'Title',
    'Category',
    'Priority',
    'Severity',
    'Requirement IDs',
    'Preconditions',
    'Test Data',
    'Test Steps',
    'Expected Results',
    'API Spec',
  ];

  const rows = suite.testCases.map((tc) => {
    const apiSpec = tc.apiDetails?.endpoint
      ? `${tc.apiDetails.method || 'GET'} ${tc.apiDetails.endpoint} -> ${tc.apiDetails.expectedStatus || ''}`
      : '';

    return [
      tc.id,
      tc.title,
      CATEGORY_META[tc.category].label,
      tc.priority,
      tc.severity,
      tc.requirementIds.join(', '),
      tc.preconditions.join('\n'),
      tc.testData,
      tc.steps.map((s, idx) => `${idx + 1}. ${s}`).join('\n'),
      tc.expectedResults.map((r, idx) => `${idx + 1}. ${r}`).join('\n'),
      apiSpec,
    ].map((cell) => escapeCsvCell(cell));
  });

  return [headers.map(escapeCsvCell).join(','), ...rows.map((r) => r.join(','))].join('\n');
}

export function exportSuiteToMarkdown(suite: FeatureSuite): string {
  const lines: string[] = [];
  lines.push(`# ${suite.suiteTitle}`);
  lines.push('');
  lines.push(`**Summary:** ${suite.featureSummary}`);
  lines.push(
    `**Requirements:** ${suite.requirements.length} | **Test Cases:** ${suite.testCases.length} | **Updated:** ${new Date(suite.updatedAt).toLocaleString()}`,
  );
  lines.push('');

  if (suite.requirements.length > 0) {
    lines.push('## Tracked Requirements');
    lines.push('');
    suite.requirements.forEach((req) => {
      lines.push(`- **${req.id} (${req.priority}) — ${req.title}:** ${req.description}`);
    });
    lines.push('');
  }

  if (suite.riskAreas.length > 0) {
    lines.push('## QA Risk Areas & Clarifying Questions');
    lines.push('');
    suite.riskAreas.forEach((risk, idx) => {
      lines.push(`${idx + 1}. **${risk.area}** (${risk.severity})`);
      lines.push(`   - Risk: ${risk.rationale}`);
      lines.push(`   - Question for Product/Dev: ${risk.clarifyingQuestion}`);
    });
    lines.push('');
  }

  lines.push('## Test Cases');
  lines.push('');

  suite.testCases.forEach((tc) => {
    lines.push(formatSingleTestCaseMarkdown(tc));
    lines.push('');
    lines.push('---');
    lines.push('');
  });

  return lines.join('\n');
}

export function formatSingleTestCaseMarkdown(tc: TestCase): string {
  const lines: string[] = [];
  lines.push(`### ${tc.id}: ${tc.title}`);
  const reqText = tc.requirementIds.length > 0 ? ` | **Requirements:** ${tc.requirementIds.join(', ')}` : '';
  lines.push(
    `**Category:** ${CATEGORY_META[tc.category].label} | **Priority:** ${tc.priority} | **Severity:** ${tc.severity}${reqText}`,
  );
  lines.push('');

  if (tc.preconditions.length > 0) {
    lines.push('**Preconditions:**');
    tc.preconditions.forEach((p) => lines.push(`- ${p}`));
    lines.push('');
  }

  if (tc.testData) {
    lines.push(`**Test Data:** \`${tc.testData}\``);
    lines.push('');
  }

  if (tc.apiDetails?.endpoint) {
    lines.push('**API Request Contract:**');
    lines.push(`- Endpoint: \`${tc.apiDetails.method || 'GET'} ${tc.apiDetails.endpoint}\``);
    if (tc.apiDetails.expectedStatus) {
      lines.push(`- Expected HTTP Status: \`${tc.apiDetails.expectedStatus}\``);
    }
    if (tc.apiDetails.payload) {
      lines.push('```json');
      lines.push(tc.apiDetails.payload);
      lines.push('```');
    }
    lines.push('');
  }

  lines.push('**Steps:**');
  tc.steps.forEach((s, i) => lines.push(`${i + 1}. ${s}`));
  lines.push('');

  lines.push('**Expected Results:**');
  tc.expectedResults.forEach((r) => lines.push(`- ${r}`));

  return lines.join('\n');
}

export function exportTestPlanToMarkdown(project: QAProject, plan: TestPlan): string {
  const lines: string[] = [];
  lines.push(`# Test Plan: ${plan.name} (${plan.id})`);
  lines.push('');
  lines.push(
    `**Project:** ${project.name} (${project.key}) | **Release Target:** ${plan.releaseTarget} | **Status:** ${plan.status}`,
  );
  lines.push('');
  lines.push(`## Objective`);
  lines.push(plan.objective || 'N/A');
  lines.push('');
  lines.push(`## Scope`);
  lines.push(plan.scope || 'N/A');
  lines.push('');

  if (plan.entryCriteria.length > 0) {
    lines.push('## Entry Criteria');
    plan.entryCriteria.forEach((c) => lines.push(`- ${c}`));
    lines.push('');
  }

  if (plan.exitCriteria.length > 0) {
    lines.push('## Exit Criteria');
    plan.exitCriteria.forEach((c) => lines.push(`- ${c}`));
    lines.push('');
  }

  lines.push(`## Included Test Cases (${plan.testCaseRefs.length})`);
  lines.push('');
  lines.push('| ID | Feature Suite | Scenario | Category | Priority | Requirements |');
  lines.push('| --- | --- | --- | --- | --- | --- |');

  plan.testCaseRefs.forEach((ref) => {
    const suite = project.suites.find((s) => s.id === ref.suiteId);
    const tc = suite?.testCases.find((c) => c.id === ref.testCaseId);
    if (!suite || !tc) return;
    lines.push(
      `| ${tc.id} | ${suite.suiteTitle} | ${tc.title.replace(/\|/g, '\\|')} | ${CATEGORY_META[tc.category].label} | ${tc.priority} | ${tc.requirementIds.join(', ') || '—'} |`,
    );
  });

  return lines.join('\n');
}

export function exportTestRunToCsv(project: QAProject, run: TestRun): string {
  const headers = [
    'Run ID',
    'Run Name',
    'Environment',
    'Build',
    'Feature Suite',
    'Test ID',
    'Scenario',
    'Category',
    'Priority',
    'Status',
    'Step Results',
    'Actual Result',
    'Defect ID',
    'Notes',
    'Executed At',
  ];

  const rows = run.entries.map((entry) => {
    const suite = project.suites.find((s) => s.id === entry.suiteId);
    const tc = suite?.testCases.find((c) => c.id === entry.testCaseId);
    const stepSummary = tc
      ? tc.steps
          .map((stepText, idx) => {
            const stepResult = entry.stepResults?.[idx];
            const status =
              stepResult?.status ?? (entry.completedSteps.includes(idx) ? 'Pass' : 'Not Run');
            const note = stepResult?.actualResult?.trim()
              ? ` (${stepResult.actualResult.trim()})`
              : '';
            return `${idx + 1}. [${status}] ${stepText}${note}`;
          })
          .join('\n')
      : '';

    return [
      run.id,
      run.name,
      run.environment,
      run.buildVersion,
      suite?.suiteTitle || entry.suiteId,
      entry.testCaseId,
      tc?.title || '',
      tc ? CATEGORY_META[tc.category].label : '',
      tc?.priority || '',
      entry.status,
      stepSummary,
      entry.actualResult,
      entry.defectId,
      entry.notes,
      entry.executedAt || '',
    ].map(escapeCsvCell);
  });

  return [headers.map(escapeCsvCell).join(','), ...rows.map((r) => r.join(','))].join('\n');
}

export interface TraceabilityExportRow {
  suiteTitle: string;
  requirementId: string;
  requirementTitle: string;
  priority: string;
  linkedCaseIds: string[];
  categoriesCovered: string[];
  planNames: string[];
  latestStatus: ExecutionStatus | 'Unrun';
}

export function exportTraceabilityToCsv(
  project: QAProject,
  rows: TraceabilityExportRow[],
): string {
  const headers = [
    'Project',
    'Feature Suite',
    'Requirement ID',
    'Requirement Title',
    'Priority',
    'Linked Test Cases',
    'Coverage Categories',
    'Test Plans',
    'Latest Execution Status',
  ];

  const csvRows = rows.map((row) =>
    [
      `${project.name} (${project.key})`,
      row.suiteTitle,
      row.requirementId,
      row.requirementTitle,
      row.priority,
      row.linkedCaseIds.join(', '),
      row.categoriesCovered.join(', '),
      row.planNames.join(', '),
      row.latestStatus,
    ].map(escapeCsvCell),
  );

  return [headers.map(escapeCsvCell).join(','), ...csvRows.map((r) => r.join(','))].join('\n');
}

export function triggerFileDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function slugifyFilename(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '')
      .slice(0, 60) || 'qa-export'
  );
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function exportBugsToCsv(project: QAProject, bugs: BugReport[]): string {
  const headers = [
    'Bug ID',
    'Project',
    'Summary',
    'Severity',
    'Priority',
    'Status',
    'Source',
    'Environment',
    'Build',
    'Test Run',
    'Test Case',
    'Failed Step',
    'Requirements',
    'Expected Result',
    'Actual Result',
    'Steps to Reproduce',
    'Root Cause Hypothesis',
    'Occurrences',
    'Edited By User',
    'Assignee',
    'Created At',
  ];

  const rows = bugs.map((bug) =>
    [
      bug.id,
      `${project.name} (${project.key})`,
      bug.title,
      bug.severity,
      bug.priority,
      bug.status,
      formatExecutionSource(bug.executionSource),
      bug.environment,
      bug.buildVersion,
      bug.runId || '',
      bug.testCaseId ? `${bug.testCaseId} ${bug.testCaseTitle || ''}`.trim() : '',
      typeof bug.failedStepIndex === 'number'
        ? `Step ${bug.failedStepIndex + 1}: ${bug.failedStepText || ''}`
        : '',
      bug.requirementIds.join(', '),
      bug.expectedResult,
      bug.actualResult,
      bug.stepsToReproduce.map((s, idx) => `${idx + 1}. ${s}`).join('\n'),
      bug.suspectedRootCause || '',
      String(bug.occurrenceCount ?? 1),
      bug.userEdited ? 'Yes' : 'No',
      bug.assignee,
      bug.createdAt,
    ].map(escapeCsvCell),
  );

  return [headers.map(escapeCsvCell).join(','), ...rows.map((r) => r.join(','))].join('\n');
}

export function exportBugsToMarkdown(project: QAProject, bugs: BugReport[]): string {
  const lines: string[] = [];
  lines.push(`# Bug Report Log — ${project.name} (${project.key})`);
  lines.push('');
  lines.push(`**Release:** ${project.releaseVersion} | **Total Bugs:** ${bugs.length} | **Exported:** ${new Date().toLocaleString()}`);
  lines.push('');

  bugs.forEach((bug) => {
    lines.push(`## ${bug.id}: ${bug.title}`);
    const occurrencesTag =
      (bug.occurrenceCount ?? 1) > 1 ? ` | **Occurrences:** ${bug.occurrenceCount}×` : '';
    const editedTag = bug.userEdited ? ' | **Edited by user**' : '';
    lines.push(
      `**Severity:** ${bug.severity} | **Priority:** ${bug.priority} | **Status:** ${bug.status} | **Source:** ${formatExecutionSource(bug.executionSource)} | **Env:** ${bug.environment} (${bug.buildVersion})${occurrencesTag}${editedTag}`,
    );
    if (bug.testCaseId) {
      lines.push(
        `**Linked Case:** ${bug.testCaseId}${bug.testCaseTitle ? ` — ${bug.testCaseTitle}` : ''}${typeof bug.failedStepIndex === 'number' ? ` (Step ${bug.failedStepIndex + 1})` : ''}`,
      );
    }
    if (bug.requirementIds.length > 0) {
      lines.push(`**Requirements:** ${bug.requirementIds.join(', ')}`);
    }
    lines.push('');
    lines.push(bug.summary);
    lines.push('');
    if (bug.stepsToReproduce.length > 0) {
      lines.push('**Steps to Reproduce:**');
      bug.stepsToReproduce.forEach((s, idx) => {
        const failedMarker =
          typeof bug.failedStepIndex === 'number' && bug.failedStepIndex === idx
            ? ' [FAILED STEP]'
            : '';
        lines.push(`${idx + 1}. ${s}${failedMarker}`);
      });
      lines.push('');
    }
    lines.push(`**Expected Result:** ${bug.expectedResult}`);
    lines.push(`**Actual Result:** ${bug.actualResult}`);
    if (bug.suspectedRootCause) {
      lines.push(`**Suspected Root Cause:** ${bug.suspectedRootCause}`);
    }
    if (bug.playwrightTrace) {
      lines.push('');
      lines.push('```text');
      lines.push(bug.playwrightTrace);
      lines.push('```');
    }
    lines.push('');
    lines.push('---');
    lines.push('');
  });

  return lines.join('\n');
}

export interface UnifiedReportExportRow {
  suiteTitle: string;
  requirementId: string;
  requirementTitle: string;
  priority: string;
  linkedCases: number;
  manualStatus: string;
  playwrightStatus: string;
  reconciledStatus: string;
  openBugs: string;
}

export function exportUnifiedReportToCsv(
  project: QAProject,
  scopeLabel: string,
  rows: UnifiedReportExportRow[],
): string {
  const headers = [
    'Project',
    'Report Scope',
    'Feature Suite',
    'Requirement ID',
    'Requirement Title',
    'Priority',
    'Linked Cases',
    'Manual QA Status',
    'AI Testing Status',
    'Combined Status',
    'Open Bugs',
  ];

  const csvRows = rows.map((r) =>
    [
      `${project.name} (${project.key})`,
      scopeLabel,
      r.suiteTitle,
      r.requirementId,
      r.requirementTitle,
      r.priority,
      String(r.linkedCases),
      r.manualStatus,
      r.playwrightStatus,
      r.reconciledStatus,
      r.openBugs || 'None',
    ].map(escapeCsvCell),
  );

  return [headers.map(escapeCsvCell).join(','), ...csvRows.map((r) => r.join(','))].join('\n');
}

export function exportUnifiedReportToHtml(params: {
  project: QAProject;
  scopeLabel: string;
  effectivePassRate: number;
  requirementCoveragePct: number;
  manualExecuted: number;
  playwrightExecuted: number;
  openBugsCount: number;
  blockingBugsCount: number;
  rows: UnifiedReportExportRow[];
  bugs: BugReport[];
  brief?: ReleaseReportBrief;
}): string {
  const {
    project,
    scopeLabel,
    effectivePassRate,
    requirementCoveragePct,
    manualExecuted,
    playwrightExecuted,
    openBugsCount,
    blockingBugsCount,
    rows,
    bugs,
    brief,
  } = params;

  const tableRowsHtml = rows
    .map(
      (r) => `<tr>
        <td><code>${escapeHtml(r.requirementId)}</code></td>
        <td>${escapeHtml(r.requirementTitle)}<div class="sub">${escapeHtml(r.suiteTitle)}</div></td>
        <td>${escapeHtml(r.priority)}</td>
        <td>${r.linkedCases}</td>
        <td>${escapeHtml(r.manualStatus)}</td>
        <td>${escapeHtml(r.playwrightStatus)}</td>
        <td><strong>${escapeHtml(r.reconciledStatus)}</strong></td>
        <td>${escapeHtml(r.openBugs || '—')}</td>
      </tr>`,
    )
    .join('\n');

  const bugRowsHtml =
    bugs.length === 0
      ? '<p class="muted">No open defects in this report scope.</p>'
      : `<table>
          <thead><tr><th>ID</th><th>Title</th><th>Severity</th><th>Status</th><th>Source</th><th>Case</th></tr></thead>
          <tbody>
            ${bugs
              .map(
                (b) => `<tr>
                  <td><code>${escapeHtml(b.id)}</code></td>
                  <td>${escapeHtml(b.title)}</td>
                  <td>${escapeHtml(b.severity)}</td>
                  <td>${escapeHtml(b.status)}</td>
                  <td>${escapeHtml(formatExecutionSource(b.executionSource))}</td>
                  <td><code>${escapeHtml(b.testCaseId || '—')}</code></td>
                </tr>`,
              )
              .join('\n')}
          </tbody>
        </table>`;

  const briefHtml = brief
    ? `<section class="card">
        <h2>AI Release Readiness Brief — ${escapeHtml(brief.verdict)}</h2>
        <p><strong>${escapeHtml(brief.headline)}</strong></p>
        <p>${escapeHtml(brief.executiveSummary)}</p>
        ${
          brief.releaseRisks.length > 0
            ? `<h3>Key Risks</h3><ul>${brief.releaseRisks.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}</ul>`
            : ''
        }
        ${
          brief.recommendedActions.length > 0
            ? `<h3>Recommended Next Steps</h3><ul>${brief.recommendedActions.map((a) => `<li>${escapeHtml(a)}</li>`).join('')}</ul>`
            : ''
        }
      </section>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>QA Quality Report — ${escapeHtml(project.name)} (${escapeHtml(project.releaseVersion)})</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0f172a; background: #f8fafc; margin: 0; padding: 32px; line-height: 1.5; }
    .wrap { max-width: 1080px; margin: 0 auto; }
    h1 { font-size: 24px; margin: 0 0 4px; }
    h2 { font-size: 16px; margin: 24px 0 10px; }
    h3 { font-size: 13px; margin: 14px 0 6px; color: #334155; }
    .meta { color: #475569; font-size: 13px; margin-bottom: 20px; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 20px; }
    .kpi, .card { background: #fff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px 16px; }
    .kpi-label { font-size: 12px; color: #64748b; }
    .kpi-val { font-size: 24px; font-weight: 700; margin-top: 4px; font-variant-numeric: tabular-nums; }
    table { width: 100%; border-collapse: collapse; background: #fff; border: 1px solid #e2e8f0; font-size: 13px; }
    th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    th { background: #f8fafc; color: #475569; font-weight: 600; font-size: 12px; }
    .sub, .muted { color: #64748b; font-size: 12px; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>Unified QA Quality Report — ${escapeHtml(project.name)}</h1>
    <div class="meta">${escapeHtml(project.key)} · Release ${escapeHtml(project.releaseVersion)} · Scope: ${escapeHtml(scopeLabel)} · Generated ${escapeHtml(new Date().toLocaleString())}</div>
    <div class="kpis">
      <div class="kpi"><div class="kpi-label">Combined Pass Rate</div><div class="kpi-val">${effectivePassRate}%</div></div>
      <div class="kpi"><div class="kpi-label">Requirement Coverage</div><div class="kpi-val">${requirementCoveragePct}%</div></div>
      <div class="kpi"><div class="kpi-label">Manual QA / AI Testing</div><div class="kpi-val">${manualExecuted} / ${playwrightExecuted}</div></div>
      <div class="kpi"><div class="kpi-label">Open / Blocking Bugs</div><div class="kpi-val">${openBugsCount} / ${blockingBugsCount}</div></div>
    </div>
    ${briefHtml}
    <h2>Requirement Traceability &amp; Unified Verification</h2>
    <table>
      <thead>
        <tr><th>Req ID</th><th>Requirement</th><th>Priority</th><th>Cases</th><th>Manual QA</th><th>AI Testing</th><th>Combined</th><th>Open Bugs</th></tr>
      </thead>
      <tbody>${tableRowsHtml}</tbody>
    </table>
    <h2>Open Defects</h2>
    ${bugRowsHtml}
  </div>
</body>
</html>`;
}


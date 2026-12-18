import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Code2,
  Copy,
  Database,
  Download,
  Link2,
  Loader2,
  Plus,
  Sparkles,
  Table as TableIcon,
  Trash2,
} from 'lucide-react';
import { generateTestData } from '../services/qaAgentApi';
import type {
  GeneratedTestDataset,
  QAProject,
  TestCaseRef,
  TestDataConstraint,
  TestDataFormat,
} from '../types/qa';
import { slugifyFilename, triggerFileDownload } from '../utils/exportSuite';

interface TestDataGeneratorViewProps {
  project: QAProject;
  onSaveDataset: (dataset: GeneratedTestDataset) => void;
  onDeleteDataset: (datasetId: string) => void;
  onJumpToTestCase?: (suiteId: string, testCaseId: string) => void;
}

interface DataSchemaPreset {
  id: string;
  label: string;
  domain: string;
  format: TestDataFormat;
  constraint: TestDataConstraint;
  structure: string;
  sample: string;
}

const SCHEMA_PRESETS: DataSchemaPreset[] = [
  {
    id: 'user-registration',
    label: 'User Registration & Auth',
    domain: 'Identity',
    format: 'json',
    constraint: 'boundary',
    structure: `User Registration Payload:
- fullName: string (2-80 chars, alphabetic, hyphens, Unicode accents allowed)
- email: string (valid RFC email, max 254 chars, unique)
- password: string (12-64 chars, uppercase, lowercase, digit, special char)
- role: enum ("Admin", "QA_Lead", "Tester", "Viewer")
- mfaEnabled: boolean
- phoneE164: string (optional, E.164 format e.g. +14155552671)`,
    sample: `{
  "fullName": "Elena Rostova",
  "email": "elena.rostova@acme.example",
  "password": "V3rify!StrongPass#2026",
  "role": "QA_Lead",
  "mfaEnabled": true,
  "phoneE164": "+14155552671"
}`,
  },
  {
    id: 'ecommerce-order',
    label: 'Checkout Order & Promo',
    domain: 'Commerce',
    format: 'json',
    constraint: 'mixed',
    structure: `E-Commerce Checkout Order:
- orderId: string (format ORD-XXXXXX)
- customerId: string (UUID v4)
- currency: enum ("USD", "EUR", "GBP", "JPY")
- subtotalCents: integer (0 to 50000000)
- discountCode: string | null (max 20 uppercase alphanumeric chars)
- shippingCountry: string (ISO 3166-1 alpha-2)
- itemCount: integer (1 to 99)`,
    sample: `{
  "orderId": "ORD-482910",
  "customerId": "8b7d42c1-3f8a-4e2a-a2d1-9046c3b71a12",
  "currency": "USD",
  "subtotalCents": 14950,
  "discountCode": "SAVE20",
  "shippingCountry": "US",
  "itemCount": 3
}`,
  },
  {
    id: 'customer-csv',
    label: 'Customer Bulk Import CSV',
    domain: 'Data Import',
    format: 'csv',
    constraint: 'invalid',
    structure: `Bulk Customer CSV Import Columns:
- external_id (required, alphanumeric 6-16 chars)
- company_name (required, 2-120 chars, may contain commas/quotes)
- billing_email (required, valid email)
- seat_limit (integer, min 1, max 5000)
- plan_tier (enum: starter, growth, enterprise)
- renewal_date (ISO date YYYY-MM-DD)`,
    sample: `external_id,company_name,billing_email,seat_limit,plan_tier,renewal_date
CUST9012,"Northwind Logistics, LLC",ap@northwind.example,45,growth,2026-09-30`,
  },
  {
    id: 'api-search-security',
    label: 'REST Search & Filter Params',
    domain: 'API Security',
    format: 'form',
    constraint: 'security',
    structure: `GET /api/v2/records Search Query Parameters:
- q: search keyword (max 200 chars, untrusted user input)
- page: integer (>= 1)
- limit: integer (1 to 100)
- sortBy: enum ("createdAt", "name", "status")
- sortOrder: enum ("asc", "desc")
- tenantId: string (org identifier for authorization check)`,
    sample: `q=quarterly+audit&page=1&limit=25&sortBy=createdAt&sortOrder=desc&tenantId=org_4102`,
  },
];

const FORMAT_OPTIONS: Array<{
  value: TestDataFormat;
  label: string;
  extension: string;
  mime: string;
}> = [
  { value: 'json', label: 'JSON', extension: 'json', mime: 'application/json;charset=utf-8' },
  { value: 'csv', label: 'CSV', extension: 'csv', mime: 'text/csv;charset=utf-8' },
  { value: 'sql', label: 'SQL INSERT', extension: 'sql', mime: 'application/sql;charset=utf-8' },
  { value: 'xml', label: 'XML', extension: 'xml', mime: 'application/xml;charset=utf-8' },
  { value: 'yaml', label: 'YAML', extension: 'yaml', mime: 'text/yaml;charset=utf-8' },
  {
    value: 'form',
    label: 'Key-Value / Form Data',
    extension: 'txt',
    mime: 'text/plain;charset=utf-8',
  },
];

const CONSTRAINT_OPTIONS: Array<{
  value: TestDataConstraint;
  label: string;
  hint: string;
}> = [
  {
    value: 'valid',
    label: 'Valid test data',
    hint: 'Realistic, schema-compliant positive inputs',
  },
  {
    value: 'invalid',
    label: 'Invalid test data',
    hint: 'Malformed formats, wrong types, missing required fields',
  },
  {
    value: 'boundary',
    label: 'Boundary test data',
    hint: 'Min/max lengths, zero/negative values, leap dates, Unicode',
  },
  {
    value: 'security',
    label: 'Security testing payloads',
    hint: 'Safe SQLi, XSS, path traversal, and oversize strings',
  },
  {
    value: 'mixed',
    label: 'Mixed QA dataset',
    hint: 'Balanced blend of valid, invalid, and boundary rows',
  },
];

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}

function tryParseTable(
  format: TestDataFormat,
  rawOutput: string,
): { headers: string[]; rows: string[][] } | null {
  const trimmed = rawOutput.trim();
  if (!trimmed) return null;

  if (format === 'json') {
    try {
      const parsed = JSON.parse(trimmed);
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === 'object'
          ? Object.values(parsed).find((v) => Array.isArray(v))
          : null;
      if (!Array.isArray(list) || list.length === 0) return null;
      const objectRows = list.filter(
        (item): item is Record<string, unknown> =>
          item !== null && typeof item === 'object' && !Array.isArray(item),
      );
      if (objectRows.length === 0) return null;
      const headerSet = new Set<string>();
      for (const row of objectRows) {
        for (const key of Object.keys(row)) headerSet.add(key);
      }
      const headers = Array.from(headerSet);
      if (headers.length === 0) return null;
      const rows = objectRows.map((row) =>
        headers.map((key) => {
          const val = row[key];
          if (val === null) return 'null';
          if (val === undefined) return '';
          if (typeof val === 'object') return JSON.stringify(val);
          return String(val);
        }),
      );
      return { headers, rows };
    } catch {
      return null;
    }
  }

  if (format === 'csv') {
    const lines = trimmed
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2) return null;
    const headers = parseCsvLine(lines[0]);
    if (headers.length === 0) return null;
    const rows = lines.slice(1).map((line) => parseCsvLine(line));
    return { headers, rows };
  }

  return null;
}

export function TestDataGeneratorView({
  project,
  onSaveDataset,
  onDeleteDataset,
  onJumpToTestCase,
}: TestDataGeneratorViewProps) {
  const savedDatasets = project.testDataSets ?? [];

  const [authorMode, setAuthorMode] = useState<'ai' | 'manual'>('ai');
  const [structure, setStructure] = useState('');
  const [sample, setSample] = useState('');
  const [format, setFormat] = useState<TestDataFormat>('json');
  const [constraint, setConstraint] = useState<TestDataConstraint>('valid');
  const [recordCount, setRecordCount] = useState<number>(10);

  // Manual dataset authoring state
  const [manualTitle, setManualTitle] = useState('');
  const [manualSummary, setManualSummary] = useState('');
  const [manualContent, setManualContent] = useState('');
  const [linkedRefKeys, setLinkedRefKeys] = useState<Set<string>>(() => new Set());

  const [isGenerating, setIsGenerating] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [activeDatasetId, setActiveDatasetId] = useState<string | null>(
    savedDatasets[0]?.id ?? null,
  );
  const [previewMode, setPreviewMode] = useState<'raw' | 'table'>('raw');
  const [copiedOutput, setCopiedOutput] = useState(false);

  const allCaseOptions = useMemo(
    () =>
      project.suites.flatMap((suite) =>
        suite.testCases.map((tc) => ({
          key: `${suite.id}::${tc.id}`,
          suiteId: suite.id,
          suiteTitle: suite.suiteTitle,
          testCaseId: tc.id,
          title: tc.title,
        })),
      ),
    [project.suites],
  );

  const activeDataset = useMemo(
    () => savedDatasets.find((d) => d.id === activeDatasetId) ?? savedDatasets[0] ?? null,
    [savedDatasets, activeDatasetId],
  );

  const parsedTable = useMemo(() => {
    if (!activeDataset) return null;
    return tryParseTable(activeDataset.format, activeDataset.formattedOutput);
  }, [activeDataset]);

  const effectivePreviewMode = previewMode === 'table' && parsedTable ? 'table' : 'raw';

  const toggleLinkedRefKey = (key: string) => {
    setLinkedRefKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const resolveLinkedRefs = (): {
    refs: TestCaseRef[];
    suiteId?: string;
    suiteTitle?: string;
  } => {
    const refs: TestCaseRef[] = [];
    let firstSuiteId: string | undefined;
    let firstSuiteTitle: string | undefined;
    for (const opt of allCaseOptions) {
      if (linkedRefKeys.has(opt.key)) {
        refs.push({ suiteId: opt.suiteId, testCaseId: opt.testCaseId });
        if (!firstSuiteId) {
          firstSuiteId = opt.suiteId;
          firstSuiteTitle = opt.suiteTitle;
        }
      }
    }
    return { refs, suiteId: firstSuiteId, suiteTitle: firstSuiteTitle };
  };

  const handleLoadPreset = (preset: DataSchemaPreset) => {
    setAuthorMode('ai');
    setStructure(preset.structure);
    setSample(preset.sample);
    setFormat(preset.format);
    setConstraint(preset.constraint);
    setErrorMessage(null);
  };

  const handleRecordCountChange = (value: number) => {
    if (Number.isNaN(value)) return;
    setRecordCount(Math.max(1, Math.min(50, Math.round(value))));
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedStructure = structure.trim();
    if (cleanedStructure.length < 5) {
      setErrorMessage('Please describe your test data structure or fields first.');
      return;
    }

    setIsGenerating(true);
    setErrorMessage(null);

    try {
      const result = await generateTestData({
        structure: cleanedStructure,
        sample: sample.trim() || undefined,
        format,
        constraint,
        recordCount,
        projectName: project.name,
      });

      const linked = resolveLinkedRefs();
      const dataset: GeneratedTestDataset = {
        id: `data-${Date.now()}`,
        title: result.title,
        summary: result.summary,
        structure: cleanedStructure,
        sample: sample.trim() || undefined,
        format: result.format,
        constraint: result.constraint,
        recordCount: result.recordCount,
        formattedOutput: result.formattedOutput,
        qaNotes: result.qaNotes,
        createdAt: new Date().toISOString(),
        sourceType: 'ai-generated',
        linkedSuiteId: linked.suiteId,
        linkedSuiteTitle: linked.suiteTitle,
        linkedTestCaseRefs: linked.refs.length > 0 ? linked.refs : undefined,
      };

      onSaveDataset(dataset);
      setActiveDatasetId(dataset.id);
      setPreviewMode('raw');
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to generate test data right now.',
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const handleSaveManualDataset = (e: React.FormEvent) => {
    e.preventDefault();
    if (manualTitle.trim().length < 2) {
      setErrorMessage('Enter a title for this manual dataset.');
      return;
    }
    if (manualContent.trim().length < 2) {
      setErrorMessage('Enter dataset values (JSON, CSV, credentials, or key-value pairs).');
      return;
    }

    const parsed = tryParseTable(format, manualContent.trim());
    const estimatedRecords =
      parsed?.rows.length ??
      Math.max(
        1,
        manualContent
          .trim()
          .split(/\r?\n/)
          .filter((l) => l.trim().length > 0).length,
      );

    const linked = resolveLinkedRefs();
    const dataset: GeneratedTestDataset = {
      id: `data-${Date.now()}`,
      title: manualTitle.trim(),
      summary:
        manualSummary.trim() || 'Manually authored reusable credentials, roles, or boundary inputs.',
      structure: manualSummary.trim() || manualTitle.trim(),
      format,
      constraint,
      recordCount: estimatedRecords,
      formattedOutput: manualContent.trim(),
      qaNotes: ['Manually created dataset ready for reference across test case steps.'],
      createdAt: new Date().toISOString(),
      sourceType: 'manual',
      linkedSuiteId: linked.suiteId,
      linkedSuiteTitle: linked.suiteTitle,
      linkedTestCaseRefs: linked.refs.length > 0 ? linked.refs : undefined,
    };

    onSaveDataset(dataset);
    setActiveDatasetId(dataset.id);
    setManualTitle('');
    setManualSummary('');
    setManualContent('');
    setLinkedRefKeys(new Set());
    setErrorMessage(null);
    setPreviewMode('raw');
  };

  const handleCopyOutput = async () => {
    if (!activeDataset) return;
    try {
      await navigator.clipboard.writeText(activeDataset.formattedOutput);
      setCopiedOutput(true);
      setTimeout(() => setCopiedOutput(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleDownloadOutput = () => {
    if (!activeDataset) return;
    const fmtMeta =
      FORMAT_OPTIONS.find((f) => f.value === activeDataset.format) ?? FORMAT_OPTIONS[0];
    const filename = `${slugifyFilename(activeDataset.title)}.${fmtMeta.extension}`;
    triggerFileDownload(filename, activeDataset.formattedOutput, fmtMeta.mime);
  };

  const handleLoadFromSaved = (dataset: GeneratedTestDataset) => {
    setActiveDatasetId(dataset.id);
    setStructure(dataset.structure);
    setSample(dataset.sample ?? '');
    setFormat(dataset.format);
    setConstraint(dataset.constraint);
    setRecordCount(dataset.recordCount);
  };

  const constraintLabel = (value: TestDataConstraint) =>
    CONSTRAINT_OPTIONS.find((c) => c.value === value)?.label ?? value;

  const formatLabel = (value: TestDataFormat) =>
    FORMAT_OPTIONS.find((f) => f.value === value)?.label ?? value.toUpperCase();

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8 space-y-5">
        {/* Header */}
        <div className="flex flex-col gap-1">
          <div className="font-mono text-xs text-slate-500">
            {project.key} · {project.name} · Design
          </div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            Test Data &amp; Datasets
          </h1>
          <p className="text-sm text-slate-600">
            Reusable datasets, credentials, and boundary inputs referenced by test steps.
          </p>
        </div>

        {/* Quick Schema Presets */}
        <div className="space-y-2">
          <div className="text-xs font-medium text-slate-600">Load a sample schema</div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {SCHEMA_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleLoadPreset(preset)}
                className="flex flex-col rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-left transition-colors hover:border-blue-300 hover:bg-blue-50/30"
              >
                <span className="font-mono text-[11px] text-slate-500">
                  {preset.domain} · {formatLabel(preset.format)}
                </span>
                <span className="mt-0.5 text-xs font-semibold text-slate-900">{preset.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Split Pane Workspace (Matches Reference Layout) */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          {/* Left Configuration Panel (AI Generation OR Manual Dataset Entry) */}
          <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 space-y-5">
            {/* Segmented Author Mode Toggle */}
            <div className="grid grid-cols-2 rounded-lg bg-slate-100 p-0.5 text-xs font-medium">
              <button
                type="button"
                onClick={() => {
                  setAuthorMode('ai');
                  setErrorMessage(null);
                }}
                className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 transition-colors whitespace-nowrap ${
                  authorMode === 'ai'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5 text-blue-700" />
                <span>Generate with AI</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthorMode('manual');
                  setErrorMessage(null);
                }}
                className={`inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 transition-colors whitespace-nowrap ${
                  authorMode === 'manual'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Plus className="h-3.5 w-3.5 text-slate-700" />
                <span>Manual Dataset</span>
              </button>
            </div>

            {authorMode === 'ai' ? (
              <form onSubmit={handleGenerate} className="space-y-5">
                {/* Test Data Structure */}
                <div>
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="test-data-structure"
                      className="text-sm font-semibold text-slate-900"
                    >
                      Test Data Structure
                    </label>
                    {structure.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setStructure('')}
                        className="text-xs text-slate-500 hover:text-slate-900"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <textarea
                    id="test-data-structure"
                    value={structure}
                    onChange={(e) => setStructure(e.target.value)}
                    maxLength={10000}
                    rows={5}
                    placeholder="Define your test data structure (fields, types, validation rules, enums, or JSON schema)..."
                    className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                  <div className="mt-1 font-mono text-[11px] text-slate-500 tabular-nums">
                    {structure.length.toLocaleString()}/10,000 characters
                  </div>
                </div>

                {/* Test Data Sample */}
                <div>
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="test-data-sample"
                      className="text-sm font-semibold text-slate-900"
                    >
                      Test Data Sample
                    </label>
                    <span className="text-[11px] text-slate-400">Optional</span>
                  </div>
                  <textarea
                    id="test-data-sample"
                    value={sample}
                    onChange={(e) => setSample(e.target.value)}
                    maxLength={2000}
                    rows={3}
                    placeholder="Provide a sample of your test data (e.g., an example JSON object or CSV row)..."
                    className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-xs leading-relaxed text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>

                {/* Output Format */}
                <div>
                  <label
                    htmlFor="test-data-format"
                    className="block text-sm font-semibold text-slate-900"
                  >
                    Output Format
                  </label>
                  <select
                    id="test-data-format"
                    value={format}
                    onChange={(e) => setFormat(e.target.value as TestDataFormat)}
                    className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  >
                    {FORMAT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Constraints Radio Group */}
                <fieldset>
                  <legend className="text-sm font-semibold text-slate-900">Constraints</legend>
                  <div className="mt-2.5 space-y-2">
                    {CONSTRAINT_OPTIONS.map((opt) => {
                      const checked = constraint === opt.value;
                      return (
                        <label
                          key={opt.value}
                          className="flex cursor-pointer items-start gap-2.5 text-xs"
                        >
                          <input
                            type="radio"
                            name="test-data-constraint"
                            value={opt.value}
                            checked={checked}
                            onChange={() => setConstraint(opt.value)}
                            className="mt-0.5 h-4 w-4 border-slate-300 text-blue-700 accent-blue-700 focus:ring-blue-600"
                          />
                          <span className="leading-snug">
                            <span className="block font-medium text-slate-900">{opt.label}</span>
                            <span className="block text-[11px] text-slate-500">{opt.hint}</span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>

                {/* Number of Records Slider + Numeric Input */}
                <div>
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="record-count-range"
                      className="text-sm font-semibold text-slate-900"
                    >
                      Number of Records:{' '}
                      <span className="font-mono tabular-nums text-blue-700">{recordCount}</span>
                    </label>
                    <span className="font-mono text-[11px] text-slate-400">1–50</span>
                  </div>
                  <div className="mt-2.5 flex items-center gap-3">
                    <input
                      id="record-count-range"
                      type="range"
                      min={1}
                      max={50}
                      value={recordCount}
                      onChange={(e) => handleRecordCountChange(Number(e.target.value))}
                      className="h-1.5 flex-1 cursor-pointer appearance-none rounded-lg bg-slate-200 accent-blue-700"
                    />
                    <input
                      aria-label="Number of records"
                      type="number"
                      min={1}
                      max={50}
                      value={recordCount}
                      onChange={(e) => handleRecordCountChange(Number(e.target.value))}
                      className="w-16 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-center font-mono text-xs tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                    />
                  </div>
                </div>

                {/* Optional Linked Test Cases */}
                {allCaseOptions.length > 0 && (
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-800">
                        Link to Test Cases ({linkedRefKeys.size} selected)
                      </span>
                      {linkedRefKeys.size > 0 && (
                        <button
                          type="button"
                          onClick={() => setLinkedRefKeys(new Set())}
                          className="text-[11px] text-slate-500 hover:text-slate-900"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    <div className="mt-1.5 max-h-32 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                      {allCaseOptions.map((opt) => {
                        const checked = linkedRefKeys.has(opt.key);
                        return (
                          <label
                            key={opt.key}
                            className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-xs hover:bg-slate-50"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleLinkedRefKey(opt.key)}
                              className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                            />
                            <span className="font-mono text-slate-500 shrink-0">
                              {opt.testCaseId}
                            </span>
                            <span className="truncate text-slate-800">{opt.title}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                {errorMessage && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                    <span>{errorMessage}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isGenerating}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isGenerating ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Generating Test Data...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4" />
                      <span>Generate Test Data</span>
                    </>
                  )}
                </button>
              </form>
            ) : (
              <form onSubmit={handleSaveManualDataset} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-800">
                    Dataset Name
                  </label>
                  <input
                    type="text"
                    value={manualTitle}
                    onChange={(e) => setManualTitle(e.target.value)}
                    placeholder="e.g. Staging QA Role Credentials & MFA Seeds"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-800">Format</label>
                    <select
                      value={format}
                      onChange={(e) => setFormat(e.target.value as TestDataFormat)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
                    >
                      {FORMAT_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-800">
                      Data Category
                    </label>
                    <select
                      value={constraint}
                      onChange={(e) => setConstraint(e.target.value as TestDataConstraint)}
                      className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900"
                    >
                      {CONSTRAINT_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-800">
                    Purpose / Notes <span className="font-normal text-slate-400">(optional)</span>
                  </label>
                  <input
                    type="text"
                    value={manualSummary}
                    onChange={(e) => setManualSummary(e.target.value)}
                    placeholder="Used by authentication, role-guard, and boundary test steps"
                    className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-800">
                    Dataset Content (JSON, CSV, credentials, or key-value pairs)
                  </label>
                  <textarea
                    rows={7}
                    value={manualContent}
                    onChange={(e) => setManualContent(e.target.value)}
                    placeholder={'[\n  { "role": "Organizer", "email": "org@acme.test", "mfa": true },\n  { "role": "Attendee", "email": "guest@acme.test", "mfa": false }\n]'}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                {allCaseOptions.length > 0 && (
                  <div>
                    <span className="block text-xs font-semibold text-slate-800">
                      Link to Test Cases ({linkedRefKeys.size} selected)
                    </span>
                    <div className="mt-1.5 max-h-32 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                      {allCaseOptions.map((opt) => {
                        const checked = linkedRefKeys.has(opt.key);
                        return (
                          <label
                            key={opt.key}
                            className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-xs hover:bg-slate-50"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleLinkedRefKey(opt.key)}
                              className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                            />
                            <span className="font-mono text-slate-500 shrink-0">
                              {opt.testCaseId}
                            </span>
                            <span className="truncate text-slate-800">{opt.title}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                {errorMessage && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                    <span>{errorMessage}</span>
                  </div>
                )}

                <button
                  type="submit"
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800"
                >
                  <Plus className="h-4 w-4" />
                  <span>Save Manual Dataset</span>
                </button>
              </form>
            )}
          </div>

          {/* Right Output Preview + Saved Datasets */}
          <div className="lg:col-span-7 space-y-5">
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              {!activeDataset ? (
                <div className="flex min-h-[360px] flex-col items-center justify-center px-6 py-16 text-center">
                  <Database className="h-7 w-7 text-slate-300" />
                  <p className="mt-3 text-sm font-medium text-slate-600">
                    Generated test data will appear here
                  </p>
                  <p className="mt-1 max-w-sm text-xs text-slate-400">
                    Describe your data structure on the left or pick a sample schema above, then click Generate Test Data.
                  </p>
                </div>
              ) : (
                <>
                  {/* Dataset Output Header */}
                  <div className="border-b border-slate-200 px-5 py-4">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <h2 className="font-display text-base font-semibold text-slate-900">
                          {activeDataset.title}
                        </h2>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-slate-500">
                          <span className="font-semibold text-blue-700">
                            {formatLabel(activeDataset.format)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{activeDataset.recordCount} records</span>
                          <span aria-hidden="true">·</span>
                          <span>{constraintLabel(activeDataset.constraint)}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {parsedTable && (
                          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
                            <button
                              type="button"
                              onClick={() => setPreviewMode('raw')}
                              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                                effectivePreviewMode === 'raw'
                                  ? 'bg-white text-slate-900 shadow-xs'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              <Code2 className="h-3 w-3" />
                              <span>Raw</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setPreviewMode('table')}
                              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                                effectivePreviewMode === 'table'
                                  ? 'bg-white text-slate-900 shadow-xs'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              <TableIcon className="h-3 w-3" />
                              <span>Table</span>
                            </button>
                          </div>
                        )}

                        <button
                          type="button"
                          onClick={handleCopyOutput}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          {copiedOutput ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-700" />
                              <span className="text-emerald-700">Copied</span>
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
                          onClick={handleDownloadOutput}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>Download</span>
                        </button>
                      </div>
                    </div>

                    {activeDataset.summary && (
                      <p className="mt-2 text-xs text-slate-600">{activeDataset.summary}</p>
                    )}

                    {activeDataset.linkedTestCaseRefs &&
                      activeDataset.linkedTestCaseRefs.length > 0 && (
                        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                          <Link2 className="h-3.5 w-3.5 text-slate-400" />
                          <span className="text-slate-500">Linked Test Cases:</span>
                          {activeDataset.linkedTestCaseRefs.map((ref) => (
                            <button
                              key={`${ref.suiteId}-${ref.testCaseId}`}
                              type="button"
                              onClick={() => onJumpToTestCase?.(ref.suiteId, ref.testCaseId)}
                              className="font-mono text-blue-700 hover:underline"
                            >
                              {ref.testCaseId}
                            </button>
                          ))}
                        </div>
                      )}
                  </div>

                  {/* Output Body */}
                  {effectivePreviewMode === 'table' && parsedTable ? (
                    <div className="max-h-[460px] overflow-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-600">
                          <tr>
                            <th className="px-3 py-2 font-mono text-slate-400">#</th>
                            {parsedTable.headers.map((header) => (
                              <th key={header} className="px-3 py-2 font-mono whitespace-nowrap">
                                {header}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 font-mono text-[11px]">
                          {parsedTable.rows.map((row, rowIndex) => (
                            <tr key={rowIndex} className="hover:bg-slate-50/70">
                              <td className="px-3 py-2 text-slate-400 tabular-nums">
                                {rowIndex + 1}
                              </td>
                              {parsedTable.headers.map((_, colIndex) => (
                                <td
                                  key={colIndex}
                                  className="max-w-[260px] truncate px-3 py-2 text-slate-800"
                                  title={row[colIndex] ?? ''}
                                >
                                  {row[colIndex] ?? ''}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <pre className="max-h-[460px] overflow-auto bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100">
                      <code>{activeDataset.formattedOutput}</code>
                    </pre>
                  )}

                  {/* QA Pattern Notes */}
                  {activeDataset.qaNotes.length > 0 && (
                    <div className="border-t border-slate-200 bg-slate-50/60 px-5 py-3.5">
                      <div className="text-xs font-semibold text-slate-800">
                        QA Coverage & Pattern Notes
                      </div>
                      <ul className="mt-1.5 space-y-1 text-xs text-slate-600">
                        {activeDataset.qaNotes.map((note, idx) => (
                          <li key={idx} className="flex items-start gap-2">
                            <span className="font-mono text-slate-400">·</span>
                            <span>{note}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Saved Datasets History for Active Project */}
            {savedDatasets.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
                  <span className="text-xs font-semibold text-slate-900">
                    Saved Datasets in {project.key}
                  </span>
                  <span className="font-mono text-xs text-slate-500 tabular-nums">
                    {savedDatasets.length}
                  </span>
                </div>
                <div className="divide-y divide-slate-100">
                  {savedDatasets.map((item) => {
                    const selected = activeDataset?.id === item.id;
                    return (
                      <div
                        key={item.id}
                        className={`flex items-center justify-between gap-3 px-5 py-3 transition-colors ${
                          selected ? 'bg-blue-50/40' : 'hover:bg-slate-50'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleLoadFromSaved(item)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="truncate text-xs font-semibold text-slate-900">
                            {item.title}
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                            {formatLabel(item.format)} · {item.recordCount} records ·{' '}
                            {constraintLabel(item.constraint)}
                            {item.jiraId ? ` · ${item.jiraId}` : ''}
                            {item.sourceType === 'exploration'
                              ? ' · Synced from Exploration'
                              : item.sourceType === 'suite-sync'
                                ? ' · Synced with Test Suite'
                                : item.sourceType === 'manual'
                                  ? ' · Manual Dataset'
                                  : ' · AI Generated'}
                          </div>
                          {(item.linkedSuiteTitle ||
                            (item.linkedTestCaseRefs && item.linkedTestCaseRefs.length > 0)) && (
                            <div className="mt-0.5 truncate text-[11px] text-blue-700">
                              {item.linkedTestCaseRefs && item.linkedTestCaseRefs.length > 0
                                ? `Linked Cases: ${item.linkedTestCaseRefs
                                    .map((r) => r.testCaseId)
                                    .join(', ')}`
                                : `Linked Suite: ${item.linkedSuiteTitle}`}
                            </div>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteDataset(item.id)}
                          aria-label={`Delete dataset ${item.title}`}
                          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-red-50 hover:text-red-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

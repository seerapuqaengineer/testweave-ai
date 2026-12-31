import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  ChevronRight,
  FileImage,
  FileText,
  Loader2,
  Map as MapIcon,
  RotateCcw,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { parseRequirementDocument, type ParsedDocumentResponse } from '../services/qaAgentApi';
import {
  BASIC_TEST_TYPES,
  type BasicTestType,
  type GenerateSuiteRequest,
  type GenerationDepth,
  type OutputStyle,
  type QAProject,
  type TestCategory,
} from '../types/qa';

interface GeneratorViewProps {
  project: QAProject;
  initialRequirement?: string;
  initialAcceptanceCriteria?: string;
  initialApiContext?: string;
  initialModuleName?: string;
  initialJiraId?: string;
  initialPrReference?: string;
  isGenerating: boolean;
  errorMessage: string | null;
  onGenerate: (request: GenerateSuiteRequest) => Promise<void>;
  onOpenSmartBrowser: () => void;
  onOpenAppDiscovery?: (openSetup?: boolean, tab?: 'map') => void;
  onCancel?: () => void;
}

const DEPTH_OPTIONS: { value: GenerationDepth; label: string; perCategory: [number, number] }[] = [
  { value: 'standard', label: 'Quick', perCategory: [1, 2] },
  { value: 'comprehensive', label: 'Standard', perCategory: [2, 3] },
  { value: 'deep', label: 'Thorough', perCategory: [3, 4] },
];

const STYLE_OPTIONS: { value: OutputStyle; label: string }[] = [
  { value: 'hybrid', label: 'Steps with API details' },
  { value: 'manual', label: 'Steps only' },
  { value: 'checklist', label: 'Short checklist' },
];

/** Error, edge and security cases always come along: the tester only chooses what kind of testing they want. */
const CATEGORIES_FOR: Record<BasicTestType, TestCategory[]> = {
  functional: ['positive', 'negative', 'boundary', 'security'],
  ui: ['positive', 'negative', 'boundary'],
  api: ['api', 'negative', 'boundary', 'security'],
};

const INPUT =
  'mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 disabled:bg-slate-50';
const LABEL = 'block text-sm font-semibold text-slate-900';

export function GeneratorView({
  project,
  initialRequirement = '',
  initialAcceptanceCriteria = '',
  initialApiContext = '',
  initialModuleName = '',
  initialJiraId = '',
  initialPrReference = '',
  isGenerating,
  errorMessage,
  onGenerate,
  onOpenSmartBrowser,
  onOpenAppDiscovery,
  onCancel,
}: GeneratorViewProps) {
  const [moduleName, setModuleName] = useState(initialModuleName);
  const [jiraId, setJiraId] = useState(initialJiraId);
  const [prReference, setPrReference] = useState(initialPrReference);
  const [includeSyncedTestData, setIncludeSyncedTestData] = useState(true);
  const [requirement, setRequirement] = useState(initialRequirement);
  const [acceptanceCriteria, setAcceptanceCriteria] = useState(initialAcceptanceCriteria);
  const [apiContext, setApiContext] = useState(initialApiContext);
  const [testTypes, setTestTypes] = useState<BasicTestType[]>(['functional', 'ui', 'api']);
  const [depth, setDepth] = useState<GenerationDepth>('comprehensive');
  const [outputStyle, setOutputStyle] = useState<OutputStyle>('hybrid');
  const [validationError, setValidationError] = useState<string | null>(null);

  const discoveredPages = useMemo(
    () =>
      (project.appDiscovery?.pages ?? []).filter(
        (p) => p.branchStatus !== 'Excluded' && p.branchStatus !== 'Skipped',
      ),
    [project.appDiscovery?.pages],
  );
  const [includeAppMapContext, setIncludeAppMapContext] = useState(
    () => discoveredPages.length > 0,
  );
  const [selectedRouteIds, setSelectedRouteIds] = useState<string[]>(() =>
    discoveredPages.slice(0, 10).map((p) => p.id),
  );

  const existingModules = Array.from(
    new Set([
      ...(project.moduleFolders ?? []),
      ...project.suites.map((s) => s.moduleName).filter((m): m is string => Boolean(m?.trim())),
    ]),
  ).sort((a, b) => a.localeCompare(b));
  // Document upload & parsing state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [isParsingDoc, setIsParsingDoc] = useState(false);
  const [parsingFileName, setParsingFileName] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadMergeMode, setUploadMergeMode] = useState<'replace' | 'append'>('replace');
  const [loadedDocument, setLoadedDocument] = useState<{
    parsed: ParsedDocumentResponse;
    sizeBytes: number;
    imagePreviewUrl?: string;
  } | null>(null);

  useEffect(() => {
    return () => {
      if (loadedDocument?.imagePreviewUrl) {
        URL.revokeObjectURL(loadedDocument.imagePreviewUrl);
      }
    };
  }, [loadedDocument]);

  const toggleType = (type: BasicTestType) => {
    setTestTypes((prev) => (prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type]));
    setValidationError(null);
  };

  const categories = [...new Set(testTypes.flatMap((t) => CATEGORIES_FOR[t]))];
  const [low, high] = DEPTH_OPTIONS.find((d) => d.value === depth)!.perCategory;

  const handleClearLoadedDocument = () => {
    if (loadedDocument?.imagePreviewUrl) {
      URL.revokeObjectURL(loadedDocument.imagePreviewUrl);
    }
    setLoadedDocument(null);
    setUploadError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const processUploadedFile = async (file: File) => {
    const allowedExt = /\.(pdf|docx?|png|jpe?g|webp|gif|txt|md|csv|json)$/i;
    if (!allowedExt.test(file.name)) {
      setUploadError(
        'Unsupported file type. Upload PDF, Word (.doc/.docx), Image (PNG, JPG, WebP, GIF), or Text/Markdown files.',
      );
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setUploadError('File exceeds the 10 MB limit. Please upload a smaller document or image.');
      return;
    }

    setIsParsingDoc(true);
    setParsingFileName(file.name);
    setUploadError(null);
    setValidationError(null);

    const previewUrl = file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined;

    try {
      const parsed = await parseRequirementDocument(file);
      if (loadedDocument?.imagePreviewUrl) {
        URL.revokeObjectURL(loadedDocument.imagePreviewUrl);
      }
      setLoadedDocument({
        parsed,
        sizeBytes: file.size,
        imagePreviewUrl: previewUrl,
      });

      const shouldAppend = uploadMergeMode === 'append' && requirement.trim().length > 0;
      if (shouldAppend) {
        if (parsed.featureDescription) {
          setRequirement((prev) =>
            prev.trim()
              ? `${prev.trim()}\n\n[${parsed.fileName}]\n${parsed.featureDescription}`
              : parsed.featureDescription,
          );
        }
        if (parsed.acceptanceCriteria) {
          setAcceptanceCriteria((prev) =>
            prev.trim()
              ? `${prev.trim()}\n${parsed.acceptanceCriteria}`
              : parsed.acceptanceCriteria,
          );
        }
        if (parsed.apiContext) {
          setApiContext((prev) =>
            prev.trim() ? `${prev.trim()}\n\n${parsed.apiContext}` : parsed.apiContext,
          );
        }
      } else {
        setRequirement(parsed.featureDescription);
        setAcceptanceCriteria(parsed.acceptanceCriteria);
        setApiContext(parsed.apiContext);
      }
    } catch (err) {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setUploadError(
        err instanceof Error ? err.message : 'Unable to parse the uploaded document.',
      );
    } finally {
      setIsParsingDoc(false);
      setParsingFileName(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void processUploadedFile(file);
    }
  };

  const handleDrop = (e: DragEvent<HTMLFormElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    if (isGenerating || isParsingDoc) return;
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void processUploadedFile(file);
    }
  };

  const handleReset = () => {
    setModuleName('');
    setJiraId('');
    setPrReference('');
    setIncludeSyncedTestData(true);
    setRequirement('');
    setAcceptanceCriteria('');
    setApiContext('');
    setTestTypes(['functional', 'ui', 'api']);
    setDepth('comprehensive');
    setOutputStyle('hybrid');
    setValidationError(null);
    handleClearLoadedDocument();
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (requirement.trim().length < 10) {
      setValidationError('Describe the feature first (at least 10 characters).');
      return;
    }
    if (testTypes.length === 0) {
      setValidationError('Choose at least one kind of testing.');
      return;
    }
    setValidationError(null);

    const selectedPages = includeAppMapContext
      ? discoveredPages.filter((p) => selectedRouteIds.includes(p.id))
      : [];
    const appMapBlock =
      selectedPages.length > 0
        ? [
            '[App Discovery Routes & Resilient Playwright Locators]',
            ...selectedPages.map((page) => {
              const locs = page.locators
                .slice(0, 8)
                .map((l) => `${l.label} => ${l.selector} (${l.tier})`)
                .join('; ');
              const funcs =
                page.functions.length > 0
                  ? ` · Functions: ${page.functions.map((f) => f.name).join(', ')}`
                  : '';
              return `- Route ${page.routePattern} (${page.title}${funcs})${locs ? `\n  Locators: ${locs}` : ''}`;
            }),
          ].join('\n')
        : '';

    const combinedApiContext = [testTypes.includes('api') ? apiContext.trim() : '', appMapBlock].filter(Boolean).join('\n\n');

    await onGenerate({
      requirement: requirement.trim(),
      acceptanceCriteria: acceptanceCriteria.trim(),
      apiContext: combinedApiContext,
      moduleName: moduleName.trim() || undefined,
      jiraId: jiraId.trim() || undefined,
      prReference: prReference.trim() || undefined,
      includeSyncedTestData,
      categories,
      testTypes,
      depth,
      outputStyle,
      projectName: project.name,
    });
  };

  const activeError = validationError || errorMessage;

  return (
    <div className="mx-auto w-full max-w-3xl px-6 py-8">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">Generate Test Cases</h1>
          <p className="mt-1 text-sm leading-relaxed text-slate-600">
            Describe a feature or upload its document. The AI writes the test scenarios and test cases.
          </p>
        </div>
        <button
          type="button"
          onClick={handleReset}
          disabled={isGenerating}
          className="mt-1.5 inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs font-medium text-slate-500 hover:text-slate-900 disabled:opacity-50"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>Clear form</span>
        </button>
      </div>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs">
        <p className="text-slate-700">
          <span className="font-semibold text-slate-900">Is the feature already running?</span> Test it in the Smart
          Browser: it writes the cases from what really happened.
        </p>
        <button
          type="button"
          onClick={onOpenSmartBrowser}
          className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap font-semibold text-blue-700 hover:underline"
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span>Open Smart Browser</span>
        </button>
      </div>

      <form
        onSubmit={handleSubmit}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          if (!isGenerating && !isParsingDoc) setIsDraggingFile(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setIsDraggingFile(false);
        }}
        onDrop={handleDrop}
        className={`mt-6 space-y-6 rounded-xl ${isDraggingFile ? 'outline-2 outline-dashed outline-offset-8 outline-blue-600' : ''}`}
      >
        {activeError && (
          <p role="alert" className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            <span>{activeError}</span>
          </p>
        )}

        <div>
          <div className="flex flex-wrap items-end justify-between gap-2">
            <label htmlFor="feature-requirement" className={LABEL}>
              What should be tested?
            </label>
            <div className="flex items-center gap-3 text-xs">
              {requirement.trim().length > 0 && (
                <label className="flex items-center gap-1.5 text-slate-600">
                  <input
                    type="checkbox"
                    checked={uploadMergeMode === 'append'}
                    onChange={(e) => setUploadMergeMode(e.target.checked ? 'append' : 'replace')}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                  />
                  <span>Keep my text when I upload</span>
                </label>
              )}
              <input
                ref={fileInputRef}
                type="file"
                aria-label="Upload a document"
                accept=".pdf,.doc,.docx,.png,.jpg,.jpeg,.webp,.gif,.txt,.md,.csv,.json"
                onChange={handleFileInputChange}
                className="sr-only"
                tabIndex={-1}
                disabled={isGenerating || isParsingDoc}
              />
              <button
                type="button"
                disabled={isGenerating || isParsingDoc}
                onClick={() => fileInputRef.current?.click()}
                title="PDF, Word, image or text, up to 10 MB. You can also drop a file on this form."
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                {isParsingDoc ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                <span>{isParsingDoc ? `Reading ${parsingFileName}…` : 'Upload document'}</span>
              </button>
            </div>
          </div>
          <textarea
            id="feature-requirement"
            rows={6}
            value={requirement}
            onChange={(e) => {
              setRequirement(e.target.value);
              if (validationError) setValidationError(null);
            }}
            disabled={isGenerating}
            placeholder="Describe the feature or paste the user story: who uses it, what they do, and what should happen."
            className={INPUT}
          />
        {uploadError && (
          <div
            role="alert"
            className="mt-3 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            <span>{uploadError}</span>
          </div>
        )}

        {loadedDocument && (
          <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/40 px-4 py-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                {loadedDocument.imagePreviewUrl ? (
                  <img
                    src={loadedDocument.imagePreviewUrl}
                    alt={loadedDocument.parsed.fileName}
                    className="h-12 w-12 shrink-0 rounded-md border border-slate-200 object-cover bg-white"
                  />
                ) : (
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-emerald-200 bg-white text-emerald-700">
                    {loadedDocument.parsed.documentType.includes('Image') ? (
                      <FileImage className="h-4 w-4" />
                    ) : (
                      <FileText className="h-4 w-4" />
                    )}
                  </div>
                )}

                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                    <span className="font-semibold text-slate-900 truncate">
                      {loadedDocument.parsed.fileName}
                    </span>
                    <span className="text-slate-300">·</span>
                    <span className="font-mono text-[11px] text-emerald-800 font-medium">
                      {loadedDocument.parsed.documentType}
                    </span>
                    <span className="text-slate-300">·</span>
                    <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                      {loadedDocument.sizeBytes >= 1024 * 1024
                        ? `${(loadedDocument.sizeBytes / (1024 * 1024)).toFixed(1)} MB`
                        : `${Math.max(1, Math.round(loadedDocument.sizeBytes / 1024))} KB`}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-emerald-900">
                    Parsed &quot;{loadedDocument.parsed.documentTitle}&quot; and loaded into the Feature Description below. Review or edit before generating test cases.
                  </p>
                  {loadedDocument.parsed.extractedHighlights.length > 0 && (
                    <ul className="mt-1.5 space-y-0.5 text-[11px] text-slate-700">
                      {loadedDocument.parsed.extractedHighlights.map((item, idx) => (
                        <li key={idx} className="flex items-start gap-1.5">
                          <span className="font-mono text-emerald-700">·</span>
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={handleClearLoadedDocument}
                aria-label="Dismiss uploaded document summary"
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-white hover:text-slate-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
        </div>

        <div>
          <label htmlFor="acceptance-criteria" className={LABEL}>
            Rules and acceptance criteria <span className="font-normal text-slate-400">(optional)</span>
          </label>
          <textarea
            id="acceptance-criteria"
            rows={3}
            value={acceptanceCriteria}
            onChange={(e) => setAcceptanceCriteria(e.target.value)}
            disabled={isGenerating}
            placeholder="One rule per line"
            className={INPUT}
          />
        </div>

        <fieldset>
          <legend className={LABEL}>Kind of testing</legend>
          <div className="mt-2 grid gap-2.5 sm:grid-cols-3">
            {BASIC_TEST_TYPES.map((type) => {
              const selected = testTypes.includes(type.id);
              return (
                <button
                  key={type.id}
                  type="button"
                  disabled={isGenerating}
                  onClick={() => toggleType(type.id)}
                  aria-pressed={selected}
                  className={`flex flex-col items-start rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                    selected ? 'border-blue-600 bg-blue-50/40' : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <span className="flex w-full items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900">{type.label}</span>
                    <span
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                        selected ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-300 bg-white'
                      }`}
                    >
                      {selected && <Check className="h-3 w-3" />}
                    </span>
                  </span>
                  <span className="mt-1 text-xs leading-snug text-slate-500">{type.description}</span>
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-xs text-slate-500">Error cases and limits are always included.</p>
        </fieldset>

        {testTypes.includes('api') && (
          <div>
            <label htmlFor="api-context" className={LABEL}>
              API details <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <textarea
              id="api-context"
              rows={3}
              value={apiContext}
              onChange={(e) => setApiContext(e.target.value)}
              disabled={isGenerating}
              placeholder="POST /api/v1/invites { email, role }"
              className={`${INPUT} font-mono text-xs`}
            />
          </div>
        )}

        {discoveredPages.length > 0 && (
          <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeAppMapContext}
                    onChange={(e) => setIncludeAppMapContext(e.target.checked)}
                    disabled={isGenerating}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-700"
                  />
                  <div>
                    <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                      <MapIcon className="h-3.5 w-3.5 text-teal-700" />
                      <span>Use pages and locators from App Map</span>
                    </span>
                    <span className="mt-0.5 block text-xs text-slate-500">
                      So the cases match your real application.
                    </span>
                  </div>
                </label>

                <div className="flex items-center gap-3 text-xs shrink-0">
                  {includeAppMapContext && (
                    <>
                      <button
                        type="button"
                        onClick={() => setSelectedRouteIds(discoveredPages.map((p) => p.id))}
                        className="font-medium text-blue-700 hover:underline whitespace-nowrap"
                      >
                        Select all ({discoveredPages.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedRouteIds([])}
                        className="font-medium text-slate-500 hover:text-slate-900 whitespace-nowrap"
                      >
                        Clear
                      </button>
                    </>
                  )}
                  {onOpenAppDiscovery && (
                    <button
                      type="button"
                      onClick={() => onOpenAppDiscovery(false)}
                      className="font-medium text-teal-700 hover:underline whitespace-nowrap"
                    >
                      Open App Map
                    </button>
                  )}
                </div>
              </div>

              {includeAppMapContext && (
                <div className="mt-3 max-h-44 overflow-y-auto divide-y divide-slate-100 rounded-md border border-slate-200 bg-slate-50/50">
                  {discoveredPages.map((page) => {
                    const checked = selectedRouteIds.includes(page.id);
                    return (
                      <label
                        key={page.id}
                        className="flex items-center justify-between gap-3 px-3 py-2 text-xs hover:bg-white cursor-pointer"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={isGenerating}
                            onChange={() =>
                              setSelectedRouteIds((prev) =>
                                prev.includes(page.id)
                                  ? prev.filter((id) => id !== page.id)
                                  : [...prev, page.id],
                              )
                            }
                            className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700 shrink-0"
                          />
                          <span className="font-mono font-medium text-slate-900 truncate">
                            {page.routePattern}
                          </span>
                          <span className="text-slate-500 truncate">{page.title}</span>
                        </div>
                        <span className="font-mono text-[11px] text-slate-500 whitespace-nowrap shrink-0 tabular-nums">
                          {page.locators.length}{' '}
                          {page.locators.length === 1 ? 'locator' : 'locators'}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
          </div>
        )}

        <details className="group rounded-lg border border-slate-200 bg-white" open={Boolean(initialJiraId || initialPrReference)}>
          <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-semibold text-slate-900 [&::-webkit-details-marker]:hidden">
            <ChevronRight className="h-4 w-4 text-slate-400 transition-transform group-open:rotate-90" />
            <span>More options</span>
            <span className="text-xs font-normal text-slate-500">folder, ticket, amount, test data</span>
          </summary>
          <div className="space-y-5 border-t border-slate-200 p-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <label className="text-xs font-semibold text-slate-700">
                <span>Folder</span>
                <input list="project-module-folders" value={moduleName} onChange={(e) => setModuleName(e.target.value)} disabled={isGenerating} placeholder="Chosen by the AI" className={`${INPUT} py-2 text-xs font-normal`} />
                <datalist id="project-module-folders">
                  {existingModules.map((mod) => (
                    <option key={mod} value={mod} />
                  ))}
                </datalist>
              </label>
              <label className="text-xs font-semibold text-slate-700">
                <span>Jira ticket</span>
                <input value={jiraId} onChange={(e) => setJiraId(e.target.value)} disabled={isGenerating} placeholder="ABC-123" className={`${INPUT} py-2 text-xs font-normal`} />
              </label>
              <label className="text-xs font-semibold text-slate-700">
                <span>Pull request or link</span>
                <input value={prReference} onChange={(e) => setPrReference(e.target.value)} disabled={isGenerating} className={`${INPUT} py-2 text-xs font-normal`} />
              </label>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="text-xs font-semibold text-slate-700">
                <span>How many cases</span>
                <select value={depth} onChange={(e) => setDepth(e.target.value as GenerationDepth)} disabled={isGenerating} className={`${INPUT} py-2 text-xs font-normal`}>
                  {DEPTH_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </label>
              <label className="text-xs font-semibold text-slate-700">
                <span>How to write the steps</span>
                <select value={outputStyle} onChange={(e) => setOutputStyle(e.target.value as OutputStyle)} disabled={isGenerating} className={`${INPUT} py-2 text-xs font-normal`}>
                  {STYLE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className="flex items-start gap-2.5 text-xs text-slate-700">
              <input type="checkbox" checked={includeSyncedTestData} onChange={(e) => setIncludeSyncedTestData(e.target.checked)} disabled={isGenerating} className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-blue-700" />
              <span>Also create test data and update the Automation Studio files</span>
            </label>
          </div>
        </details>

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-4">
          <p className="text-xs text-slate-500 tabular-nums" aria-live="polite">
            {isGenerating
              ? 'Writing test scenarios and test cases…'
              : categories.length > 0
                ? `About ${categories.length * low} to ${categories.length * high} test cases`
                : ''}
          </p>
          <div className="flex items-center gap-3">
            {onCancel && !isGenerating && (
              <button
                type="button"
                onClick={onCancel}
                className="whitespace-nowrap rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Back to Test Cases
              </button>
            )}
            <button
              type="submit"
              disabled={isGenerating || isParsingDoc}
              className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
            >
              {isGenerating ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              <span>{isGenerating ? 'Generating…' : 'Generate Test Cases'}</span>
              {!isGenerating && <ArrowRight className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

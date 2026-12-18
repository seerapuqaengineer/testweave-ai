import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  Compass,
  FileImage,
  FileText,
  Loader2,
  Map as MapIcon,
  RotateCcw,
  Upload,
  X,
} from 'lucide-react';
import { REQUIREMENT_PRESETS, type RequirementPreset } from '../data/presets';
import {
  parseRequirementDocument,
  type ParsedDocumentResponse,
} from '../services/qaAgentApi';
import {
  ALL_CATEGORIES,
  CATEGORY_META,
  type GenerateSuiteRequest,
  type GenerationDepth,
  type OutputStyle,
  type ProjectAppDiscoveryState,
  type ProjectRequirement,
  type QAProject,
  type RememberedDiscoveryRule,
  type TestCategory,
} from '../types/qa';
import {
  ExplorationView,
  type ExplorationSeed,
  type SaveExplorationPackagePayload,
} from './ExplorationView';

export type GeneratorModeTab = 'specs' | 'explore';

interface GeneratorViewProps {
  project: QAProject;
  activeTab: GeneratorModeTab;
  onChangeTab: (tab: GeneratorModeTab) => void;
  initialRequirement?: string;
  initialAcceptanceCriteria?: string;
  initialApiContext?: string;
  initialModuleName?: string;
  initialJiraId?: string;
  initialPrReference?: string;
  isGenerating: boolean;
  errorMessage: string | null;
  onGenerate: (request: GenerateSuiteRequest) => Promise<void>;
  explorationSeedKey: number;
  initialExplorationSeed?: ExplorationSeed | null;
  onSaveExplorationPackage: (payload: SaveExplorationPackagePayload) => void;
  onUpdateAppDiscovery?: (nextState: ProjectAppDiscoveryState) => void;
  onSaveRememberedRuleToTestData?: (rule: RememberedDiscoveryRule) => void;
  onPromoteRequirements?: (
    reqs: ProjectRequirement[],
    options?: { alsoGenerateTestCases?: boolean; sourceLabel?: string },
  ) => void;
  onOpenAppDiscovery?: (openSetup?: boolean) => void;
  onOpenProjectEnvironments?: () => void;
  onJumpToView: (view: 'cases' | 'testdata' | 'automation') => void;
  onCancel?: () => void;
}

const DEPTH_OPTIONS: { value: GenerationDepth; label: string; hint: string }[] = [
  { value: 'standard', label: 'Standard', hint: '1–2 focused scenarios per category' },
  { value: 'comprehensive', label: 'Comprehensive', hint: '2–3 detailed scenarios per category' },
  { value: 'deep', label: 'Deep Audit', hint: '3–4 rigorous scenarios per category' },
];

const STYLE_OPTIONS: { value: OutputStyle; label: string }[] = [
  { value: 'hybrid', label: 'Manual + API Details' },
  { value: 'manual', label: 'Standard Manual Steps' },
  { value: 'checklist', label: 'Exploratory Checklist' },
];

export function GeneratorView({
  project,
  activeTab,
  onChangeTab,
  initialRequirement = '',
  initialAcceptanceCriteria = '',
  initialApiContext = '',
  initialModuleName = '',
  initialJiraId = '',
  initialPrReference = '',
  isGenerating,
  errorMessage,
  onGenerate,
  explorationSeedKey,
  initialExplorationSeed,
  onSaveExplorationPackage,
  onUpdateAppDiscovery,
  onSaveRememberedRuleToTestData,
  onPromoteRequirements,
  onOpenAppDiscovery,
  onOpenProjectEnvironments,
  onJumpToView,
  onCancel,
}: GeneratorViewProps) {
  const projectName = project.name;
  const projectKey = project.key;
  const [moduleName, setModuleName] = useState(initialModuleName);
  const [jiraId, setJiraId] = useState(initialJiraId);
  const [prReference, setPrReference] = useState(initialPrReference);
  const [includeSyncedTestData, setIncludeSyncedTestData] = useState(true);
  const [requirement, setRequirement] = useState(initialRequirement);
  const [acceptanceCriteria, setAcceptanceCriteria] = useState(initialAcceptanceCriteria);
  const [apiContext, setApiContext] = useState(initialApiContext);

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
  const [categories, setCategories] = useState<TestCategory[]>([...ALL_CATEGORIES]);
  const [depth, setDepth] = useState<GenerationDepth>('comprehensive');
  const [outputStyle, setOutputStyle] = useState<OutputStyle>('hybrid');
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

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

  const toggleCategory = (cat: TestCategory) => {
    setCategories((prev) =>
      prev.includes(cat) ? prev.filter((item) => item !== cat) : [...prev, cat],
    );
    setValidationError(null);
  };

  const applyPreset = (preset: RequirementPreset) => {
    setActivePresetId(preset.id);
    setModuleName(preset.moduleName || '');
    setJiraId(preset.jiraId || '');
    setPrReference(preset.prReference || '');
    setRequirement(preset.requirement);
    setAcceptanceCriteria(preset.acceptanceCriteria);
    setApiContext(preset.apiContext);
    setValidationError(null);
    setUploadError(null);
  };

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
      setActivePresetId(null);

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

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    if (isGenerating || isParsingDoc) return;
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void processUploadedFile(file);
    }
  };

  const handleReset = () => {
    setActivePresetId(null);
    setModuleName('');
    setJiraId('');
    setPrReference('');
    setIncludeSyncedTestData(true);
    setRequirement('');
    setAcceptanceCriteria('');
    setApiContext('');
    setCategories([...ALL_CATEGORIES]);
    setDepth('comprehensive');
    setOutputStyle('hybrid');
    setValidationError(null);
    handleClearLoadedDocument();
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (requirement.trim().length < 10) {
      setValidationError('Enter a feature description or user story (at least 10 characters).');
      return;
    }
    if (categories.length === 0) {
      setValidationError('Select at least one testing category to include in the suite.');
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

    const combinedApiContext = [apiContext.trim(), appMapBlock].filter(Boolean).join('\n\n');

    await onGenerate({
      requirement: requirement.trim(),
      acceptanceCriteria: acceptanceCriteria.trim(),
      apiContext: combinedApiContext,
      moduleName: moduleName.trim() || undefined,
      jiraId: jiraId.trim() || undefined,
      prReference: prReference.trim() || undefined,
      includeSyncedTestData,
      categories,
      depth,
      outputStyle,
      projectName,
    });
  };

  const activeError = validationError || errorMessage;

  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-8 lg:px-10">
      <div className="flex flex-col gap-1.5 pb-5">
        <div className="text-xs text-slate-500">
          <span className="font-mono font-medium text-slate-700">{projectKey}</span>
          <span aria-hidden="true"> · </span>
          <span>{projectName}</span>
        </div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
          AI QA Test Case Generator
        </h1>
        <p className="max-w-3xl text-sm leading-relaxed text-slate-600">
          {activeTab === 'specs'
            ? 'Generate test cases from a JIRA ticket, Pull Request, uploaded spec, or feature story — with synchronized Test Data and Automation Studio coverage.'
            : 'Play and explore your live website or interactive demo once to capture real clicks and locators, then review and save synced Test Cases, Test Data, and Automation Specs.'}
        </p>
      </div>

      {/* Two-Tab Generation Mode Switcher */}
      <div
        role="tablist"
        aria-label="Test case generation method"
        className="flex items-center gap-6 border-b border-slate-200 overflow-x-auto"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'specs'}
          onClick={() => onChangeTab('specs')}
          className={`inline-flex items-center gap-2 border-b-2 pb-3 text-sm transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none ${
            activeTab === 'specs'
              ? 'border-blue-700 font-semibold text-blue-700'
              : 'border-transparent font-medium text-slate-600 hover:border-slate-300 hover:text-slate-900'
          }`}
        >
          <FileText className="h-4 w-4 shrink-0" />
          <span>Generate from Specs &amp; Docs</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'explore'}
          onClick={() => onChangeTab('explore')}
          className={`inline-flex items-center gap-2 border-b-2 pb-3 text-sm transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none ${
            activeTab === 'explore'
              ? 'border-blue-700 font-semibold text-blue-700'
              : 'border-transparent font-medium text-slate-600 hover:border-slate-300 hover:text-slate-900'
          }`}
        >
          <Compass className="h-4 w-4 shrink-0" />
          <span>Play, Explore &amp; Generate</span>
        </button>
      </div>

      {activeTab === 'explore' ? (
        <ExplorationView
          key={`${project.id}-${explorationSeedKey}`}
          project={project}
          initialSeed={initialExplorationSeed}
          onSaveSynchronizedPackage={onSaveExplorationPackage}
          onUpdateAppDiscovery={onUpdateAppDiscovery}
          onSaveRememberedRuleToTestData={onSaveRememberedRuleToTestData}
          onPromoteRequirements={onPromoteRequirements}
          onOpenProjectEnvironments={onOpenProjectEnvironments}
          onJumpToView={onJumpToView}
          onCancel={onCancel}
        />
      ) : (
        <>
          {/* Quick-fill Requirement Presets */}
          <section className="py-6 border-b border-slate-200" aria-label="Sample feature requirements">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-slate-900">
            Load a sample specification
          </h2>
          <button
            type="button"
            onClick={handleReset}
            disabled={isGenerating}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Clear form</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {REQUIREMENT_PRESETS.map((preset) => {
            const isActive = activePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                disabled={isGenerating}
                onClick={() => applyPreset(preset)}
                className={`flex flex-col items-start rounded-lg border p-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                  isActive
                    ? 'border-blue-600 bg-blue-50/40'
                    : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60'
                }`}
              >
                <span className="text-xs text-slate-500">{preset.domain}</span>
                <span className="mt-1 text-sm font-semibold leading-snug text-slate-900">
                  {preset.name}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Upload Requirement Document (PDF, DOC/DOCX, Images, Text) */}
      <section className="py-6 border-b border-slate-200" aria-label="Upload requirement document">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Upload Requirement Document or UI Screenshot
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Upload a PDF, Word (.doc / .docx), Image (PNG, JPG, WebP, GIF), or Text spec. Parsed content automatically populates the Feature section below.
            </p>
          </div>

          {requirement.trim().length > 0 && (
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setUploadMergeMode('replace')}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                  uploadMergeMode === 'replace'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Replace fields
              </button>
              <button
                type="button"
                onClick={() => setUploadMergeMode('append')}
                className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                  uploadMergeMode === 'append'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Append to fields
              </button>
            </div>
          )}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,.doc,.docx,.png,.jpg,.jpeg,.webp,.gif,.txt,.md,.csv,.json"
          onChange={handleFileInputChange}
          className="sr-only"
          disabled={isGenerating || isParsingDoc}
        />

        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!isGenerating && !isParsingDoc) setIsDraggingFile(true);
          }}
          onDragLeave={() => setIsDraggingFile(false)}
          onDrop={handleDrop}
          className={`flex flex-col items-center justify-between gap-4 rounded-xl border border-dashed px-5 py-4 transition-colors sm:flex-row ${
            isDraggingFile
              ? 'border-blue-600 bg-blue-50/50'
              : 'border-slate-300 bg-white hover:border-slate-400'
          }`}
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-blue-700">
              {isParsingDoc ? (
                <Loader2 className="h-5 w-5 animate-spin" />
              ) : (
                <Upload className="h-5 w-5" />
              )}
            </div>
            <div className="min-w-0">
              {isParsingDoc ? (
                <>
                  <p className="text-sm font-semibold text-slate-900 truncate">
                    Parsing {parsingFileName}...
                  </p>
                  <p className="text-xs text-slate-500">
                    Extracting feature workflows, acceptance criteria, and API context into the form below.
                  </p>
                </>
              ) : (
                <>
                  <p className="text-sm font-semibold text-slate-900">
                    Drop a file here, or choose a document to parse
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                    PDF · DOC / DOCX · PNG / JPG / WebP / GIF · TXT / MD · Max 10 MB
                  </p>
                </>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={isGenerating || isParsingDoc}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>{loadedDocument ? 'Upload Another File' : 'Select Document'}</span>
          </button>
        </div>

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
      </section>

      <form onSubmit={handleSubmit} className="pt-6 space-y-6">
        {activeError && (
          <div
            role="alert"
            className="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            <div>
              <p className="font-medium">Unable to generate test suite</p>
              <p className="mt-0.5 text-red-700">{activeError}</p>
            </div>
          </div>
        )}

        {/* Module Folder, JIRA Ticket & Pull Request Traceability */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label
              htmlFor="module-folder-name"
              className="block text-sm font-semibold text-slate-900"
            >
              Module Folder{' '}
              <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <input
              id="module-folder-name"
              type="text"
              list="project-module-folders"
              value={moduleName}
              onChange={(e) => setModuleName(e.target.value)}
              disabled={isGenerating}
              placeholder="e.g. Authentication & Access"
              className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 disabled:bg-slate-50"
            />
            <datalist id="project-module-folders">
              {existingModules.map((mod) => (
                <option key={mod} value={mod} />
              ))}
            </datalist>
          </div>
          <div>
            <label
              htmlFor="jira-ticket-id"
              className="block text-sm font-semibold text-slate-900"
            >
              JIRA Ticket ID{' '}
              <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <input
              id="jira-ticket-id"
              type="text"
              value={jiraId}
              onChange={(e) => setJiraId(e.target.value)}
              disabled={isGenerating}
              placeholder="e.g. EVT-418"
              className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 disabled:bg-slate-50"
            />
          </div>
          <div>
            <label
              htmlFor="pr-reference"
              className="block text-sm font-semibold text-slate-900"
            >
              Pull Request / Spec Link{' '}
              <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <input
              id="pr-reference"
              type="text"
              value={prReference}
              onChange={(e) => setPrReference(e.target.value)}
              disabled={isGenerating}
              placeholder="e.g. PR #214 — feat(reactions)"
              className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 disabled:bg-slate-50"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="feature-requirement"
            className="block text-sm font-semibold text-slate-900"
          >
            Feature Description or User Story
          </label>
          <p className="mt-0.5 text-xs text-slate-500">
            Include actors, core workflow, business limits, and expected error handling.
          </p>
          <textarea
            id="feature-requirement"
            rows={5}
            value={requirement}
            onChange={(e) => {
              setRequirement(e.target.value);
              setActivePresetId(null);
              if (validationError) setValidationError(null);
            }}
            disabled={isGenerating}
            placeholder="Example: As a workspace admin, I can invite team members by email with a selected role (Admin, Member, Viewer). Invitations expire after 72 hours and cannot be redeemed twice..."
            className="mt-2 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 disabled:bg-slate-50"
          />
        </div>

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div>
            <label
              htmlFor="acceptance-criteria"
              className="block text-sm font-semibold text-slate-900"
            >
              Acceptance Criteria & Business Rules{' '}
              <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <textarea
              id="acceptance-criteria"
              rows={4}
              value={acceptanceCriteria}
              onChange={(e) => setAcceptanceCriteria(e.target.value)}
              disabled={isGenerating}
              placeholder="- Duplicate pending invites refresh expiry rather than creating duplicate records&#10;- Non-admin users receive 403 Forbidden"
              className="mt-2 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 disabled:bg-slate-50"
            />
          </div>

          <div>
            <label
              htmlFor="api-context"
              className="block text-sm font-semibold text-slate-900"
            >
              API Endpoints & Technical Context{' '}
              <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <textarea
              id="api-context"
              rows={4}
              value={apiContext}
              onChange={(e) => setApiContext(e.target.value)}
              disabled={isGenerating}
              placeholder="POST /api/v1/workspaces/:id/invites { email, role }&#10;Auth: Bearer JWT · Rate limit: 30 req/min"
              className="mt-2 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-mono text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 disabled:bg-slate-50"
            />
          </div>
        </div>

        {/* App Discovery Routes & Resilient Locators Context */}
        <div className="pt-2 border-t border-slate-200">
          {discoveredPages.length > 0 ? (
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
                      <span>Use App Discovery routes &amp; resilient Playwright locators</span>
                    </span>
                    <span className="mt-0.5 block text-xs text-slate-500">
                      Inject selected routes and verified locators from App Discovery so generated
                      test cases align directly with your live application.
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
                      Open App Discovery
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
          ) : (
            onOpenAppDiscovery && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-slate-300 bg-slate-50/60 px-4 py-3 text-xs">
                <div className="flex items-center gap-2 text-slate-600">
                  <MapIcon className="h-4 w-4 text-slate-400 shrink-0" />
                  <span>
                    No App Discovery routes captured yet. Run Autonomous App Discovery to inject
                    verified routes and Playwright locators into test case generation.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenAppDiscovery(true)}
                  className="font-semibold text-blue-700 hover:underline whitespace-nowrap shrink-0"
                >
                  Run App Discovery →
                </button>
              </div>
            )
          )}
        </div>

        {/* Testing Scope Categories */}
        <div className="pt-2 border-t border-slate-200">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Testing Scenario Categories</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Choose which QA testing dimensions to generate for this feature.
              </p>
            </div>
            <button
              type="button"
              disabled={isGenerating}
              onClick={() =>
                setCategories(
                  categories.length === ALL_CATEGORIES.length ? ['positive'] : [...ALL_CATEGORIES],
                )
              }
              className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap shrink-0"
            >
              {categories.length === ALL_CATEGORIES.length ? 'Select minimal' : 'Select all 5'}
            </button>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
            {ALL_CATEGORIES.map((cat) => {
              const selected = categories.includes(cat);
              const meta = CATEGORY_META[cat];
              return (
                <button
                  key={cat}
                  type="button"
                  disabled={isGenerating}
                  onClick={() => toggleCategory(cat)}
                  aria-pressed={selected}
                  className={`flex flex-col items-start rounded-lg border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                    selected
                      ? 'border-blue-600 bg-blue-50/40'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900 whitespace-nowrap">
                      {meta.label}
                    </span>
                    <span
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                        selected
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-300 bg-white'
                      }`}
                    >
                      {selected && <Check className="h-3 w-3" />}
                    </span>
                  </div>
                  <span className="mt-1.5 text-xs leading-snug text-slate-500">
                    {meta.description}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Depth and Format Controls */}
        <div className="grid grid-cols-1 gap-6 pt-2 border-t border-slate-200 md:grid-cols-2">
          <div>
            <span className="block text-sm font-semibold text-slate-900">Coverage Depth</span>
            <div className="mt-2 inline-flex rounded-lg bg-slate-100 p-1">
              {DEPTH_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  disabled={isGenerating}
                  onClick={() => setDepth(option.value)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    depth === option.value
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-xs text-slate-500">
              {DEPTH_OPTIONS.find((d) => d.value === depth)?.hint}
            </p>
          </div>

          <div>
            <span className="block text-sm font-semibold text-slate-900">Manual Step Format</span>
            <div className="mt-2 inline-flex rounded-lg bg-slate-100 p-1">
              {STYLE_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  disabled={isGenerating}
                  onClick={() => setOutputStyle(option.value)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    outputStyle === option.value
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-xs text-slate-500">
              Every generated test case includes explicit, verifiable expected results and requirement links.
            </p>
          </div>
        </div>

        {/* Synced Test Data & Automation Option */}
        <div className="pt-2 border-t border-slate-200">
          <label className="flex items-start gap-3 rounded-lg border border-slate-200 bg-white p-3.5 cursor-pointer hover:border-slate-300">
            <input
              type="checkbox"
              checked={includeSyncedTestData}
              onChange={(e) => setIncludeSyncedTestData(e.target.checked)}
              disabled={isGenerating}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-700"
            />
            <div>
              <span className="block text-sm font-semibold text-slate-900">
                Keep Test Data &amp; Test Automation Studio in sync
              </span>
              <span className="block mt-0.5 text-xs text-slate-500">
                Automatically generates a synchronized mixed Test Dataset (valid, invalid, boundary,
                security records) in Test Data and refreshes the project&apos;s Automation Studio
                specs to match this suite.
              </span>
            </div>
          </label>
        </div>

        {/* Submit Row */}
        <div className="flex flex-wrap items-center justify-between gap-4 pt-4 border-t border-slate-200">
          <div className="text-xs text-slate-500 tabular-nums">
            {isGenerating ? (
              <span className="text-slate-700 font-medium">
                Extracting traceable requirements, analyzing risks, and generating test cases...
              </span>
            ) : (
              <span>
                {categories.length} {categories.length === 1 ? 'category' : 'categories'} selected ·
                Saved under {projectName}
              </span>
            )}
          </div>

          <div className="flex items-center gap-3">
            {onCancel && !isGenerating && (
              <button
                type="button"
                onClick={onCancel}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                Back to Test Cases
              </button>
            )}
            <button
              type="submit"
              disabled={isGenerating}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 whitespace-nowrap shrink-0"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Generating Suite...</span>
                </>
              ) : (
                <>
                  <span>Generate Test Cases</span>
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </div>
        </div>
      </form>
        </>
      )}
    </div>
  );
}

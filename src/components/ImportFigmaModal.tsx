import { useRef, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  Check,
  Figma,
  ImagePlus,
  Loader2,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  importRequirementsFromFigma,
  type ImportedFigmaRequirementDraft,
} from '../services/qaAgentApi';
import type { ProjectRequirement, QAProject, TestPriority } from '../types/qa';

interface ImportFigmaModalProps {
  project: QAProject;
  moduleOptions: string[];
  nextReqSequenceStart: number;
  onSaveFigmaRequirements: (
    requirements: ProjectRequirement[],
    options: { alsoGenerateTestCases: boolean; destinationModule: string },
  ) => void;
  onClose: () => void;
}

interface EditableFigmaDraft extends ImportedFigmaRequirementDraft {
  selected: boolean;
}

export function ImportFigmaModal({
  project,
  moduleOptions,
  nextReqSequenceStart,
  onSaveFigmaRequirements,
  onClose,
}: ImportFigmaModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [figmaUrl, setFigmaUrl] = useState('');
  const [moduleName, setModuleName] = useState(moduleOptions[0] || '');
  const [flowNotes, setFlowNotes] = useState('');
  const [screenshots, setScreenshots] = useState<File[]>([]);
  const [alsoGenerateCases, setAlsoGenerateCases] = useState(true);

  const [isParsing, setIsParsing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [importSummary, setImportSummary] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<EditableFigmaDraft[]>([]);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(e.target.files ?? []);
    if (selected.length === 0) return;
    setScreenshots((prev) => [...prev, ...selected].slice(0, 6));
    if (error) setError(null);
    e.target.value = '';
  };

  const handleRemoveScreenshot = (idx: number) => {
    setScreenshots((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleParseFigma = async () => {
    const cleanUrl = figmaUrl.trim();
    if (!cleanUrl && screenshots.length === 0 && !flowNotes.trim()) {
      setError('Paste a Figma frame/flow URL or upload at least one flow screenshot.');
      return;
    }
    if (cleanUrl && !/^https?:\/\//i.test(cleanUrl)) {
      setError('Enter a valid Figma URL starting with https:// (e.g. https://www.figma.com/design/...).');
      return;
    }

    setError(null);
    setIsParsing(true);
    try {
      const response = await importRequirementsFromFigma({
        projectName: project.name,
        figmaUrl: cleanUrl || undefined,
        moduleName: moduleName.trim() || undefined,
        flowNotes: flowNotes.trim() || undefined,
        screenshots,
      });
      setImportSummary(response.importSummary);
      setDrafts(response.requirements.map((req) => ({ ...req, selected: true })));
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to parse Figma workflow. Verify the URL or upload flow screenshots.',
      );
    } finally {
      setIsParsing(false);
    }
  };

  const handleUpdateDraft = (index: number, patch: Partial<EditableFigmaDraft>) => {
    setDrafts((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  };

  const handleConfirmSave = () => {
    const selectedDrafts = drafts.filter((d) => d.selected && d.title.trim().length > 0);
    if (selectedDrafts.length === 0) return;
    const now = new Date().toISOString();
    const cleanUrl = figmaUrl.trim() || undefined;
    const resolvedDestModule =
      moduleName.trim() || selectedDrafts[0]?.moduleName.trim() || 'General';

    const created: ProjectRequirement[] = selectedDrafts.map((draft, idx) => {
      const reqId = `REQ-${String(nextReqSequenceStart + idx).padStart(3, '0')}`;
      return {
        id: reqId,
        title: draft.title.trim(),
        description: draft.description.trim(),
        acceptanceCriteria: draft.acceptanceCriteria.trim() || undefined,
        priority: draft.priority,
        moduleName: draft.moduleName.trim() || resolvedDestModule,
        sourceType: 'figma',
        sourceRef: draft.screenName ? `Figma · ${draft.screenName}` : 'Figma Design Flow',
        sourceUrl: draft.figmaFrameUrl || cleanUrl,
        reviewStatus: 'Draft · Figma',
        createdAt: now,
        updatedAt: now,
      };
    });

    onSaveFigmaRequirements(created, {
      alsoGenerateTestCases: alsoGenerateCases,
      destinationModule: resolvedDestModule,
    });
    onClose();
  };

  const selectedCount = drafts.filter((d) => d.selected).length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-figma-modal-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
          <div>
            <div className="flex items-center gap-2">
              <Figma className="h-4 w-4 text-blue-700 shrink-0" />
              <h2
                id="import-figma-modal-title"
                className="font-display text-base font-bold text-slate-900"
              >
                Import User Workflows from Figma
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Convert Figma frames and prototype flows into traceable Draft · Figma requirements
              with screen states (default, error, empty, success) ready for QA review.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Figma URL + Destination Module */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
            <div className="sm:col-span-8">
              <label htmlFor="figma-frame-url" className="block text-xs font-semibold text-slate-700">
                Figma File, Frame, or Section URL
              </label>
              <input
                id="figma-frame-url"
                type="url"
                value={figmaUrl}
                onChange={(e) => {
                  setFigmaUrl(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="https://www.figma.com/design/abc123/Checkout-Flow?node-id=42-108"
                className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>

            <div className="sm:col-span-4">
              <label htmlFor="figma-module" className="block text-xs font-semibold text-slate-700">
                Module / Folder <span className="font-normal text-slate-400">(optional)</span>
              </label>
              <input
                id="figma-module"
                type="text"
                list="figma-module-options"
                value={moduleName}
                onChange={(e) => setModuleName(e.target.value)}
                placeholder="e.g. Checkout & Billing"
                className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
              <datalist id="figma-module-options">
                {moduleOptions.map((mod) => (
                  <option key={mod} value={mod} />
                ))}
              </datalist>
            </div>
          </div>

          {/* Optional Flow Screenshot Fallback Upload */}
          <div>
            <div className="flex items-center justify-between">
              <label className="block text-xs font-semibold text-slate-700">
                Flow Screenshots{' '}
                <span className="font-normal text-slate-400">
                  (optional fallback · up to 6 PNG/JPG/WebP frames)
                </span>
              </label>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
              >
                <ImagePlus className="h-3.5 w-3.5" />
                <span>Upload Frames</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                multiple
                onChange={handleFileChange}
                className="hidden"
              />
            </div>

            {screenshots.length === 0 ? (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="mt-1.5 flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50/70 px-4 py-4 text-xs text-slate-600 hover:border-blue-400 hover:bg-blue-50/30 transition-colors"
              >
                <ImagePlus className="h-4 w-4 text-slate-400" />
                <span>
                  Attach exported Figma frame screenshots (default, error, empty, success states)
                </span>
              </button>
            ) : (
              <div className="mt-1.5 flex flex-wrap gap-2 rounded-lg border border-slate-200 bg-slate-50/60 p-2.5">
                {screenshots.map((file, idx) => (
                  <div
                    key={`${file.name}-${idx}`}
                    className="inline-flex items-center gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
                  >
                    <span className="max-w-[180px] truncate font-mono text-[11px]">
                      {file.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemoveScreenshot(idx)}
                      aria-label={`Remove ${file.name}`}
                      className="text-slate-400 hover:text-red-700"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Optional Flow Notes */}
          <div>
            <label htmlFor="figma-notes" className="block text-xs font-semibold text-slate-700">
              Prototype Transitions / Backend Rules{' '}
              <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <textarea
              id="figma-notes"
              rows={2}
              value={flowNotes}
              onChange={(e) => setFlowNotes(e.target.value)}
              placeholder="Optional notes on non-visual rules (API endpoints, permissions, rate limits, or transitions between frames)..."
              className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </div>

          {/* Checked-by-default Shortcut Checkbox */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/70 px-4 py-3">
            <label className="flex items-start gap-2.5 text-xs text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={alsoGenerateCases}
                onChange={(e) => setAlsoGenerateCases(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-700"
              />
              <span>
                <span className="font-semibold">
                  Also generate test cases after saving requirements
                </span>
                <span className="block mt-0.5 text-[11px] text-slate-500">
                  Creates canonical requirement IDs first so every generated test case stays linked
                  in Generated Test Cases and Traceability.
                </span>
              </span>
            </label>

            <button
              type="button"
              onClick={handleParseFigma}
              disabled={isParsing}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {isParsing ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Parsing Figma Flows...</span>
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Parse Figma Flows</span>
                </>
              )}
            </button>
          </div>

          {/* Extracted Draft · Figma Requirements */}
          {drafts.length > 0 && (
            <div className="space-y-3 border-t border-slate-200 pt-4">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900">
                  Review Extracted Figma Requirements ({selectedCount}/{drafts.length})
                </h3>
                <p className="text-[11px] text-slate-500">
                  {importSummary ||
                    'Edit screen state acceptance criteria and layer in backend rules before saving.'}
                </p>
              </div>

              <div className="space-y-3">
                {drafts.map((draft, idx) => (
                  <div
                    key={idx}
                    className={`rounded-lg border p-4 space-y-2.5 transition-colors ${
                      draft.selected
                        ? 'border-blue-200 bg-blue-50/20'
                        : 'border-slate-200 bg-slate-50/60 opacity-65'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={draft.selected}
                          onChange={(e) => handleUpdateDraft(idx, { selected: e.target.checked })}
                          className="h-4 w-4 rounded border-slate-300 text-blue-700"
                        />
                        <span className="font-mono text-[11px] font-semibold text-blue-700">
                          REQ-{String(nextReqSequenceStart + idx).padStart(3, '0')}
                        </span>
                        <span className="text-[11px] font-medium text-purple-700">
                          Draft · Figma
                        </span>
                      </label>

                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={draft.screenName}
                          onChange={(e) => handleUpdateDraft(idx, { screenName: e.target.value })}
                          aria-label="Screen or frame name"
                          placeholder="Screen name"
                          className="w-36 rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] text-slate-700"
                        />
                        <select
                          value={draft.priority}
                          onChange={(e) =>
                            handleUpdateDraft(idx, { priority: e.target.value as TestPriority })
                          }
                          aria-label="Priority"
                          className="rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-[11px] text-slate-700"
                        >
                          <option value="P0">P0</option>
                          <option value="P1">P1</option>
                          <option value="P2">P2</option>
                          <option value="P3">P3</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <input
                        type="text"
                        value={draft.title}
                        onChange={(e) => handleUpdateDraft(idx, { title: e.target.value })}
                        placeholder="Flow requirement title"
                        className="sm:col-span-2 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900"
                      />
                      <input
                        type="text"
                        value={draft.moduleName}
                        onChange={(e) => handleUpdateDraft(idx, { moduleName: e.target.value })}
                        placeholder="Module folder"
                        className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
                      />
                    </div>

                    <textarea
                      rows={2}
                      value={draft.description}
                      onChange={(e) => handleUpdateDraft(idx, { description: e.target.value })}
                      placeholder="Flow description"
                      className="block w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700"
                    />

                    <div>
                      <label className="block text-[11px] font-medium text-slate-500">
                        Screen States &amp; Acceptance Criteria (Default, Error, Empty, Success)
                      </label>
                      <textarea
                        rows={3}
                        value={draft.acceptanceCriteria}
                        onChange={(e) =>
                          handleUpdateDraft(idx, { acceptanceCriteria: e.target.value })
                        }
                        className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-700"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-slate-200 px-6 py-3.5">
          <span className="text-[11px] text-slate-500">
            Saved items are tagged <strong className="text-slate-700">Source: Figma</strong> with{' '}
            <strong className="text-slate-700">Draft · Figma</strong> review status.
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={selectedCount === 0}
              onClick={handleConfirmSave}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-45 whitespace-nowrap"
            >
              {alsoGenerateCases ? (
                <>
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>
                    Save {selectedCount > 0 ? `${selectedCount} ` : ''}&amp; Generate Test Cases
                  </span>
                </>
              ) : (
                <>
                  <Check className="h-3.5 w-3.5" />
                  <span>Save {selectedCount > 0 ? `${selectedCount} ` : ''}Draft Requirements</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

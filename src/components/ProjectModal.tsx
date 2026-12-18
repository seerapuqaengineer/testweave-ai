import { useMemo, useState, type FormEvent } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Globe,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { ProjectEnvironmentUrls, QAProject } from '../types/qa';
import { getProjectConfiguredEnvironments } from '../utils/automationWorkspace';

export type ProjectEnvironmentSeed = ProjectEnvironmentUrls;

export interface ProjectSavePayload {
  name: string;
  key: string;
  releaseVersion: string;
  description: string;
  environmentUrls: ProjectEnvironmentSeed;
}

interface ProjectModalProps {
  existingProjects: QAProject[];
  existingProject?: QAProject | null;
  initialExpandEnvironments?: boolean;
  onSave: (data: ProjectSavePayload) => void;
  onResetDemo?: () => void;
  onClose: () => void;
}

const STOP_WORDS = new Set(['AND', 'THE', 'OF', 'FOR', 'IN', 'TO', 'A', 'AN']);

function deriveBaseKey(name: string): string {
  const rawWords = name
    .trim()
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  if (rawWords.length === 0) return '';

  const significant = rawWords.filter((w) => !STOP_WORDS.has(w.toUpperCase()));
  const words = significant.length > 0 ? significant : rawWords;

  if (words.length === 1) {
    return words[0].toUpperCase().slice(0, 4);
  }

  const firstWord = words[0];
  if (/^[A-Z0-9]{2,4}$/.test(firstWord) && firstWord === firstWord.toUpperCase()) {
    const restInitials = words
      .slice(1)
      .map((w) => w[0].toUpperCase())
      .join('');
    return `${firstWord}${restInitials}`.slice(0, 6);
  }

  const initials = words
    .map((w) => w[0].toUpperCase())
    .join('')
    .slice(0, 5);

  if (initials.length >= 2) {
    return initials;
  }

  return words.join('').toUpperCase().slice(0, 4);
}

function generateUniqueKey(name: string, takenKeys: Set<string>): string {
  const base = deriveBaseKey(name) || 'QA';
  if (!takenKeys.has(base)) {
    return base;
  }

  const compact = name.toUpperCase().replace(/[^A-Z0-9]/g, '');

  for (let len = base.length + 1; len <= Math.min(6, compact.length); len++) {
    const candidate = compact.slice(0, len);
    if (candidate.length >= 2 && !takenKeys.has(candidate)) {
      return candidate;
    }
  }

  let counter = 2;
  while (counter < 1000) {
    const suffix = String(counter);
    const trimmedBase = base.slice(0, Math.max(1, 6 - suffix.length));
    const candidate = `${trimmedBase}${suffix}`;
    if (!takenKeys.has(candidate)) {
      return candidate;
    }
    counter += 1;
  }

  return `${base.slice(0, 3)}${Date.now().toString().slice(-3)}`;
}

function normalizeOptionalUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withProtocol);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}

export function ProjectModal({
  existingProjects,
  existingProject,
  initialExpandEnvironments = false,
  onSave,
  onResetDemo,
  onClose,
}: ProjectModalProps) {
  const otherProjects = useMemo(
    () => existingProjects.filter((p) => p.id !== existingProject?.id),
    [existingProjects, existingProject],
  );

  const takenKeyMap = useMemo(() => {
    const map = new Map<string, string>();
    otherProjects.forEach((p) => {
      map.set(p.key.trim().toUpperCase(), p.name);
    });
    return map;
  }, [otherProjects]);

  const takenKeySet = useMemo(() => new Set(takenKeyMap.keys()), [takenKeyMap]);

  const configuredEnvs = existingProject
    ? getProjectConfiguredEnvironments(existingProject)
    : [];
  const existingDev = configuredEnvs.find((e) => e.name === 'Dev');
  const existingQa = configuredEnvs.find((e) => e.name === 'QA');
  const existingLive = configuredEnvs.find((e) => e.name === 'Live' || e.name === 'Production');

  const [name, setName] = useState(existingProject?.name ?? '');
  const [key, setKey] = useState(existingProject?.key ?? '');
  const [keyManuallyEdited, setKeyManuallyEdited] = useState(Boolean(existingProject));
  const [releaseVersion, setReleaseVersion] = useState(
    existingProject?.releaseVersion ?? 'v1.0.0',
  );
  const [description, setDescription] = useState(existingProject?.description ?? '');

  // Collapsible optional Environment URLs (collapsed by default unless explicitly expanded by caller)
  const [showEnvUrls, setShowEnvUrls] = useState(initialExpandEnvironments);
  const [devUrl, setDevUrl] = useState(
    existingProject?.environmentUrls?.devUrl ?? existingDev?.baseUrl ?? '',
  );
  const [qaUrl, setQaUrl] = useState(
    existingProject?.environmentUrls?.qaUrl ?? existingQa?.baseUrl ?? '',
  );
  const [liveUrl, setLiveUrl] = useState(
    existingProject?.environmentUrls?.liveUrl ?? existingLive?.baseUrl ?? '',
  );
  const [liveSafeMode, setLiveSafeMode] = useState(
    existingProject?.environmentUrls?.liveSafeMode ?? existingLive?.safeMode ?? true,
  );
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmingReset, setConfirmingReset] = useState(false);

  const normalizedKey = key.trim().toUpperCase();
  const conflictingProjectName = normalizedKey ? takenKeyMap.get(normalizedKey) : undefined;
  const isDuplicateKey = Boolean(conflictingProjectName);
  const isInvalidKeyLength = normalizedKey.length > 0 && normalizedKey.length < 2;

  const filledUrlCount = [devUrl, qaUrl, liveUrl].filter((u) => u.trim().length > 0).length;

  const handleNameChange = (value: string) => {
    setName(value);
    if (!keyManuallyEdited) {
      setKey(value.trim() ? generateUniqueKey(value, takenKeySet) : '');
    }
    if (submitError) setSubmitError(null);
  };

  const handleKeyChange = (value: string) => {
    const cleaned = value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    setKeyManuallyEdited(true);
    setKey(cleaned);
    if (submitError) setSubmitError(null);
  };

  const handleRegenerateKey = () => {
    const generated = generateUniqueKey(name || 'Project', takenKeySet);
    setKey(generated);
    setKeyManuallyEdited(false);
    if (submitError) setSubmitError(null);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      setSubmitError('Enter a project name (at least 2 characters).');
      return;
    }

    const finalKey = normalizedKey || generateUniqueKey(name, takenKeySet);

    if (finalKey.length < 2 || finalKey.length > 6 || !/^[A-Z0-9]+$/.test(finalKey)) {
      setSubmitError('Project key must be 2 to 6 uppercase letters or numbers.');
      return;
    }

    const conflict = takenKeyMap.get(finalKey);
    if (conflict) {
      setSubmitError(
        `Project key "${finalKey}" is already used by "${conflict}". Please choose a unique key.`,
      );
      return;
    }

    const normalizedDev = normalizeOptionalUrl(devUrl);
    if (normalizedDev === null) {
      setShowEnvUrls(true);
      setSubmitError('Enter a valid Dev URL (e.g. https://dev.example.com) or leave it blank.');
      return;
    }
    const normalizedQa = normalizeOptionalUrl(qaUrl);
    if (normalizedQa === null) {
      setShowEnvUrls(true);
      setSubmitError('Enter a valid QA URL (e.g. https://qa.example.com) or leave it blank.');
      return;
    }
    const normalizedLive = normalizeOptionalUrl(liveUrl);
    if (normalizedLive === null) {
      setShowEnvUrls(true);
      setSubmitError('Enter a valid Live URL (e.g. https://example.com) or leave it blank.');
      return;
    }

    onSave({
      name: name.trim(),
      key: finalKey,
      releaseVersion: releaseVersion.trim() || 'v1.0.0',
      description: description.trim(),
      environmentUrls: {
        devUrl: normalizedDev || undefined,
        qaUrl: normalizedQa || undefined,
        liveUrl: normalizedLive || undefined,
        liveSafeMode,
      },
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="project-modal-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-lg flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <h2 id="project-modal-title" className="font-display text-base font-bold text-slate-900">
            {existingProject ? 'Edit QA Project' : 'Create New QA Project'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto px-6 py-5 space-y-4">
          {existingProject?.isDemo && (
            <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-xs text-slate-700">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2">
                  <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-700" />
                  <div>
                    <p className="font-semibold text-slate-900">
                      Protected Demo Reference Project
                    </p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600">
                      This SauceDemo e-commerce workspace is always kept available so you can explore
                      every module end-to-end. It cannot be deleted, and you can restore its clean
                      sample data at any time.
                    </p>
                  </div>
                </div>
              </div>
              {onResetDemo && (
                <div className="mt-2.5 flex items-center justify-end gap-2 border-t border-blue-200/70 pt-2">
                  {confirmingReset ? (
                    <>
                      <span className="text-[11px] font-medium text-slate-700">
                        Restore original SauceDemo sample data?
                      </span>
                      <button
                        type="button"
                        onClick={() => setConfirmingReset(false)}
                        className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onResetDemo();
                          setConfirmingReset(false);
                          onClose();
                        }}
                        className="rounded-md bg-blue-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-800 whitespace-nowrap"
                      >
                        Confirm Reset
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmingReset(true)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-white px-2.5 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-50 whitespace-nowrap"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Reset Demo Data</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {submitError && (
            <p
              role="alert"
              className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
            >
              {submitError}
            </p>
          )}

          <div>
            <label htmlFor="proj-name" className="block text-xs font-semibold text-slate-700">
              Project Name
            </label>
            <input
              id="proj-name"
              type="text"
              value={name}
              onChange={(e) => handleNameChange(e.target.value)}
              placeholder="Payments & Checkout Platform"
              className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="flex items-center justify-between">
                <label htmlFor="proj-key" className="block text-xs font-semibold text-slate-700">
                  Project Key
                </label>
                <button
                  type="button"
                  onClick={handleRegenerateKey}
                  disabled={!name.trim()}
                  title="Generate a unique key from the project name"
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:text-blue-800 disabled:opacity-40 whitespace-nowrap"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Auto</span>
                </button>
              </div>
              <input
                id="proj-key"
                type="text"
                value={key}
                onChange={(e) => handleKeyChange(e.target.value)}
                placeholder="PAY"
                aria-invalid={isDuplicateKey || isInvalidKeyLength}
                className={`mt-1 block w-full rounded-md border px-3 py-2 font-mono text-sm uppercase text-slate-900 focus:outline-none focus:ring-2 ${
                  isDuplicateKey || isInvalidKeyLength
                    ? 'border-red-500 focus:border-red-600 focus:ring-red-600/20'
                    : 'border-slate-300 focus:border-blue-600 focus:ring-blue-600/20'
                }`}
              />
              {isDuplicateKey ? (
                <p className="mt-1 text-[11px] text-red-700">
                  Key <span className="font-mono font-semibold">{normalizedKey}</span> is already
                  used by {conflictingProjectName}.
                </p>
              ) : isInvalidKeyLength ? (
                <p className="mt-1 text-[11px] text-red-700">
                  Enter 2–6 letters or numbers.
                </p>
              ) : normalizedKey ? (
                <p className="mt-1 text-[11px] text-emerald-700">
                  Unique key · Editable (2–6 chars)
                </p>
              ) : (
                <p className="mt-1 text-[11px] text-slate-500">
                  Auto-generated from name · Editable
                </p>
              )}
            </div>

            <div>
              <label htmlFor="proj-release" className="block text-xs font-semibold text-slate-700">
                Target Release
              </label>
              <input
                id="proj-release"
                type="text"
                value={releaseVersion}
                onChange={(e) => setReleaseVersion(e.target.value)}
                placeholder="v1.0.0"
                className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>
          </div>

          <div>
            <label htmlFor="proj-desc" className="block text-xs font-semibold text-slate-700">
              Description{' '}
              <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <textarea
              id="proj-desc"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Scope of QA coverage, product modules, or testing objectives for this project..."
              className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>

          {/* Collapsible Optional Environment URLs */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/60">
            <button
              type="button"
              onClick={() => setShowEnvUrls((prev) => !prev)}
              aria-expanded={showEnvUrls}
              className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 hover:text-slate-900"
            >
              <span className="flex items-center gap-2">
                {showEnvUrls ? (
                  <ChevronDown className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                )}
                <Globe className="h-3.5 w-3.5 text-blue-700 shrink-0" />
                <span>+ Add Environment URLs (optional)</span>
              </span>
              {filledUrlCount > 0 && (
                <span className="font-mono text-[11px] text-blue-700 tabular-nums">
                  {filledUrlCount} configured
                </span>
              )}
            </button>

            {showEnvUrls && (
              <div className="border-t border-slate-200 bg-white px-3.5 py-3.5 space-y-3 rounded-b-lg">
                <p className="text-[11px] leading-relaxed text-slate-500">
                  Saved directly into this project&apos;s Environments configuration for Playwright MCP
                  execution and live discovery. Leave any field blank to configure later.
                </p>

                <div>
                  <label htmlFor="env-dev-url" className="block text-xs font-semibold text-slate-700">
                    Dev
                  </label>
                  <input
                    id="env-dev-url"
                    type="text"
                    value={devUrl}
                    onChange={(e) => {
                      setDevUrl(e.target.value);
                      if (submitError) setSubmitError(null);
                    }}
                    placeholder="https://dev.example.com"
                    className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="env-qa-url"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      QA
                    </label>
                    <span className="text-[11px] text-blue-700 font-medium">
                      Default execution target when filled
                    </span>
                  </div>
                  <input
                    id="env-qa-url"
                    type="text"
                    value={qaUrl}
                    onChange={(e) => {
                      setQaUrl(e.target.value);
                      if (submitError) setSubmitError(null);
                    }}
                    placeholder="https://qa.example.com"
                    className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>

                <div>
                  <label
                    htmlFor="env-live-url"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Live
                  </label>
                  <input
                    id="env-live-url"
                    type="text"
                    value={liveUrl}
                    onChange={(e) => {
                      setLiveUrl(e.target.value);
                      if (submitError) setSubmitError(null);
                    }}
                    placeholder="https://example.com"
                    className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                  <label className="mt-2 flex items-start gap-2 text-[11px] text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={liveSafeMode}
                      onChange={(e) => setLiveSafeMode(e.target.checked)}
                      className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                    />
                    <span className="flex items-center gap-1.5">
                      <ShieldCheck className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
                      <span>
                        <strong className="font-semibold text-slate-800">
                          Safe mode (read-only / smoke tests only)
                        </strong>{' '}
                        — prevents destructive agent actions on production
                      </span>
                    </span>
                  </label>
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isDuplicateKey || isInvalidKeyLength}
              className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
            >
              {existingProject ? 'Save Project' : 'Create Project'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

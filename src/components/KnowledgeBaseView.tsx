import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Code2,
  Eye,
  KeyRound,
  Pencil,
  Plus,
  Search,
  Trash2,
  Webhook,
  X,
} from 'lucide-react';
import type {
  DiscoveryLocatorTier,
  KnowledgeEntry,
  KnowledgeEntryCategory,
  ProjectKnowledgeBase,
  QAProject,
} from '../types/qa';
import { buildKnowledgeBaseFromProject } from '../utils/migrateProject';

interface KnowledgeBaseViewProps {
  project: QAProject;
  onUpdateKnowledgeBase: (next: ProjectKnowledgeBase) => void;
}

type KBTab = 'all' | 'domain' | 'api' | 'quality' | 'standards';

const CATEGORY_META: Record<
  KnowledgeEntryCategory,
  { label: string; tab: Exclude<KBTab, 'all' | 'standards'>; tone: string }
> = {
  auth: { label: 'Auth & MFA', tab: 'domain', tone: 'bg-amber-50 text-amber-800 border-amber-200' },
  'role-permission': {
    label: 'Roles & Permissions',
    tab: 'domain',
    tone: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  'test-input': {
    label: 'Test Inputs',
    tab: 'domain',
    tone: 'bg-blue-50 text-blue-800 border-blue-200',
  },
  'destructive-guard': {
    label: 'Destructive Guard',
    tab: 'domain',
    tone: 'bg-red-50 text-red-800 border-red-200',
  },
  'business-rule': {
    label: 'Business Rule',
    tab: 'domain',
    tone: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  },
  glossary: {
    label: 'Domain Glossary',
    tab: 'domain',
    tone: 'bg-slate-100 text-slate-700 border-slate-200',
  },
  'api-contract': {
    label: 'API Contract',
    tab: 'api',
    tone: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  'ui-convention': {
    label: 'UI Convention',
    tab: 'quality',
    tone: 'bg-sky-50 text-sky-800 border-sky-200',
  },
  'accessibility-standard': {
    label: 'Accessibility (a11y)',
    tab: 'quality',
    tone: 'bg-purple-50 text-purple-800 border-purple-200',
  },
  'visual-baseline': {
    label: 'Visual Baseline',
    tab: 'quality',
    tone: 'bg-pink-50 text-pink-800 border-pink-200',
  },
  'automation-standard': {
    label: 'Automation Standard',
    tab: 'quality',
    tone: 'bg-slate-100 text-slate-800 border-slate-200',
  },
};

const ALL_ENTRY_CATEGORIES = Object.keys(CATEGORY_META) as KnowledgeEntryCategory[];

const LOCATOR_TIER_LABELS: Record<DiscoveryLocatorTier, string> = {
  'data-testid': 'data-testid (Recommended)',
  role: 'ARIA Role + Name (getByRole)',
  label: 'Form Label (getByLabel)',
  placeholder: 'Placeholder (getByPlaceholder)',
  'semantic-css': 'Semantic CSS fallback',
};

const SOURCE_LABELS: Record<KnowledgeEntry['source'], string> = {
  manual: 'Manual',
  'discovery-answer': 'Discovery',
  'repo-scan': 'Repo Scan',
  openapi: 'OpenAPI',
  figma: 'Figma',
};

export function KnowledgeBaseView({ project, onUpdateKnowledgeBase }: KnowledgeBaseViewProps) {
  const kb = useMemo(
    () => project.knowledgeBase ?? buildKnowledgeBaseFromProject(project),
    [project],
  );

  const [activeTab, setActiveTab] = useState<KBTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);

  const [draftCategory, setDraftCategory] = useState<KnowledgeEntryCategory>('business-rule');
  const [draftTitle, setDraftTitle] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [draftRoute, setDraftRoute] = useState('');
  const [draftModule, setDraftModule] = useState('');

  const [editingSummary, setEditingSummary] = useState(false);
  const [summaryDraft, setSummaryDraft] = useState(kb.summary);

  const enabledCount = kb.entries.filter((e) => e.enabled).length;

  const tabCounts = useMemo(
    () => ({
      all: kb.entries.length,
      domain: kb.entries.filter((e) => CATEGORY_META[e.category]?.tab === 'domain').length,
      api: kb.entries.filter((e) => CATEGORY_META[e.category]?.tab === 'api').length,
      quality: kb.entries.filter((e) => CATEGORY_META[e.category]?.tab === 'quality').length,
    }),
    [kb.entries],
  );

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return kb.entries.filter((entry) => {
      if (activeTab !== 'all' && activeTab !== 'standards') {
        if (CATEGORY_META[entry.category]?.tab !== activeTab) return false;
      }
      if (!q) return true;
      return (
        entry.title.toLowerCase().includes(q) ||
        entry.content.toLowerCase().includes(q) ||
        (entry.routePattern ?? '').toLowerCase().includes(q) ||
        (entry.moduleName ?? '').toLowerCase().includes(q) ||
        CATEGORY_META[entry.category].label.toLowerCase().includes(q)
      );
    });
  }, [kb.entries, activeTab, searchQuery]);

  const updateKb = (patch: Partial<ProjectKnowledgeBase>) => {
    onUpdateKnowledgeBase({
      ...kb,
      ...patch,
      updatedAt: new Date().toISOString(),
    });
  };

  const openCreateModal = () => {
    setEditingEntryId(null);
    setDraftCategory(
      activeTab === 'api'
        ? 'api-contract'
        : activeTab === 'quality'
          ? 'accessibility-standard'
          : 'business-rule',
    );
    setDraftTitle('');
    setDraftContent('');
    setDraftRoute('');
    setDraftModule('');
    setEditorOpen(true);
  };

  const openEditModal = (entry: KnowledgeEntry) => {
    setEditingEntryId(entry.id);
    setDraftCategory(entry.category);
    setDraftTitle(entry.title);
    setDraftContent(entry.content);
    setDraftRoute(entry.routePattern ?? '');
    setDraftModule(entry.moduleName ?? '');
    setEditorOpen(true);
  };

  const handleSaveEntry = () => {
    const title = draftTitle.trim();
    const content = draftContent.trim();
    if (!title || !content) return;
    const now = new Date().toISOString();

    if (editingEntryId) {
      updateKb({
        entries: kb.entries.map((entry) =>
          entry.id === editingEntryId
            ? {
                ...entry,
                category: draftCategory,
                title,
                content,
                routePattern: draftRoute.trim() || undefined,
                moduleName: draftModule.trim() || undefined,
                updatedAt: now,
              }
            : entry,
        ),
      });
    } else {
      const next: KnowledgeEntry = {
        id: `kb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        category: draftCategory,
        title,
        content,
        routePattern: draftRoute.trim() || undefined,
        moduleName: draftModule.trim() || undefined,
        source: 'manual',
        enabled: true,
        updatedAt: now,
      };
      updateKb({ entries: [next, ...kb.entries] });
    }
    setEditorOpen(false);
  };

  const handleToggleEntry = (id: string) => {
    const now = new Date().toISOString();
    updateKb({
      entries: kb.entries.map((e) =>
        e.id === id ? { ...e, enabled: !e.enabled, updatedAt: now } : e,
      ),
    });
  };

  const handleDeleteEntry = (id: string) => {
    updateKb({ entries: kb.entries.filter((e) => e.id !== id) });
  };

  const moveLocatorTier = (idx: number, direction: -1 | 1) => {
    const nextIdx = idx + direction;
    if (nextIdx < 0 || nextIdx >= kb.locatorPriority.length) return;
    const next = [...kb.locatorPriority];
    const [moved] = next.splice(idx, 1);
    next.splice(nextIdx, 0, moved);
    updateKb({ locatorPriority: next });
  };

  const tabs: Array<{ id: KBTab; label: string; icon: typeof BookOpen; count?: number }> = [
    { id: 'all', label: 'All Knowledge', icon: BookOpen, count: tabCounts.all },
    { id: 'domain', label: 'Domain & Auth', icon: KeyRound, count: tabCounts.domain },
    { id: 'api', label: 'API & Contracts', icon: Webhook, count: tabCounts.api },
    { id: 'quality', label: 'Visual & A11y', icon: Eye, count: tabCounts.quality },
    { id: 'standards', label: 'Automation Standards', icon: Code2 },
  ];

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-slate-50/40">
      {/* Header */}
      <div className="border-b border-slate-200 bg-white px-6 py-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 max-w-2xl">
            <div className="flex items-center gap-2">
              <BookOpen className="h-5 w-5 text-blue-700" />
              <h1 className="font-display text-xl font-bold tracking-tight text-slate-900">
                Project Knowledge Base
              </h1>
              <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-mono text-[11px] font-medium text-slate-600 tabular-nums">
                {enabledCount}/{kb.entries.length} active
              </span>
            </div>
            <p className="mt-1 text-sm text-slate-600">
              Teach TestWeave AI your application rules, auth strategy, API contracts, accessibility
              gates, and Playwright coding standards. Active entries guide Discovery, Test
              Generation, Self-Healing, and Multi-Language Codegen.
            </p>
          </div>

          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Knowledge Rule</span>
          </button>
        </div>

        {/* App Domain Overview */}
        <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50/70 px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Application Overview (shared with AI prompts)
            </span>
            {!editingSummary && (
              <button
                type="button"
                onClick={() => {
                  setSummaryDraft(kb.summary);
                  setEditingSummary(true);
                }}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
              >
                <Pencil className="h-3 w-3" />
                <span>Edit</span>
              </button>
            )}
          </div>
          {editingSummary ? (
            <div className="mt-2 space-y-2">
              <textarea
                rows={2}
                value={summaryDraft}
                onChange={(e) => setSummaryDraft(e.target.value)}
                placeholder="Summarize the product domain, key user roles, and critical workflows..."
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingSummary(false)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    updateKb({ summary: summaryDraft.trim() });
                    setEditingSummary(false);
                  }}
                  className="rounded-md bg-blue-700 px-3 py-1 text-xs font-medium text-white hover:bg-blue-800"
                >
                  Save Overview
                </button>
              </div>
            </div>
          ) : (
            <p className="mt-1 text-xs leading-relaxed text-slate-700">
              {kb.summary ||
                'No domain summary added yet. Add a short overview so AI knows your product context.'}
            </p>
          )}
        </div>

        {/* Sub-tabs */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-0.5">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon className={`h-3.5 w-3.5 ${active ? 'text-blue-700' : 'text-slate-400'}`} />
                  <span>{tab.label}</span>
                  {typeof tab.count === 'number' && (
                    <span className="font-mono text-[11px] tabular-nums text-slate-400">
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {activeTab !== 'standards' && (
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search rules, routes, APIs..."
                className="w-56 rounded-md border border-slate-300 bg-white py-1.5 pl-8 pr-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
              />
            </div>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-6 py-5">
        {activeTab === 'standards' ? (
          <div className="grid max-w-4xl grid-cols-1 gap-5 md:grid-cols-2">
            {/* Locator Priority */}
            <section className="rounded-lg border border-slate-200 bg-white p-5">
              <h2 className="text-sm font-semibold text-slate-900">Locator Priority Order</h2>
              <p className="mt-1 text-xs text-slate-500">
                Used during discovery, self-healing, and multi-language Playwright code generation.
              </p>
              <ol className="mt-4 space-y-2">
                {kb.locatorPriority.map((tier, idx) => (
                  <li
                    key={tier}
                    className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono font-semibold text-slate-500">{idx + 1}.</span>
                      <span className="font-medium text-slate-800 truncate">
                        {LOCATOR_TIER_LABELS[tier]}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveLocatorTier(idx, -1)}
                        aria-label={`Move ${tier} up`}
                        className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-500 hover:bg-slate-200 disabled:opacity-30"
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === kb.locatorPriority.length - 1}
                        onClick={() => moveLocatorTier(idx, 1)}
                        aria-label={`Move ${tier} down`}
                        className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-500 hover:bg-slate-200 disabled:opacity-30"
                      >
                        <ArrowDown className="h-3 w-3" />
                      </button>
                    </div>
                  </li>
                ))}
              </ol>
            </section>

            {/* Quality Gates & Coding Conventions */}
            <section className="space-y-5">
              <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
                <h2 className="text-sm font-semibold text-slate-900">
                  Visual &amp; Accessibility Defaults
                </h2>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Default WCAG Standard (axe-core)
                  </label>
                  <select
                    value={kb.defaultA11yStandard}
                    onChange={(e) =>
                      updateKb({
                        defaultA11yStandard: e.target
                          .value as ProjectKnowledgeBase['defaultA11yStandard'],
                      })
                    }
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  >
                    <option value="wcag2a">WCAG 2.0 Level A</option>
                    <option value="wcag2aa">WCAG 2.0 Level AA (Default)</option>
                    <option value="wcag21aa">WCAG 2.1 Level AA</option>
                    <option value="wcag22aa">WCAG 2.2 Level AA</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Default Visual Diff Tolerance (maxDiffPixelRatio)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={1}
                    step={0.005}
                    value={kb.defaultVisualDiffRatio}
                    onChange={(e) => {
                      const val = Number.parseFloat(e.target.value);
                      if (!Number.isNaN(val) && val >= 0 && val <= 1) {
                        updateKb({ defaultVisualDiffRatio: val });
                      }
                    }}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
                <h2 className="text-sm font-semibold text-slate-900">
                  Playwright Codegen Conventions
                </h2>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Naming Style</label>
                    <select
                      value={kb.codingStandards.namingStyle}
                      onChange={(e) =>
                        updateKb({
                          codingStandards: {
                            ...kb.codingStandards,
                            namingStyle: e.target
                              .value as ProjectKnowledgeBase['codingStandards']['namingStyle'],
                          },
                        })
                      }
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    >
                      <option value="camelCase">camelCase</option>
                      <option value="snake_case">snake_case</option>
                      <option value="PascalCase">PascalCase</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700">Assertions</label>
                    <select
                      value={kb.codingStandards.assertionStyle}
                      onChange={(e) =>
                        updateKb({
                          codingStandards: {
                            ...kb.codingStandards,
                            assertionStyle: e.target
                              .value as ProjectKnowledgeBase['codingStandards']['assertionStyle'],
                          },
                        })
                      }
                      className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    >
                      <option value="expect-web-first">Web-first expect()</option>
                      <option value="soft-assertions">Soft assertions</option>
                    </select>
                  </div>
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={kb.codingStandards.bddStyle}
                    onChange={(e) =>
                      updateKb({
                        codingStandards: {
                          ...kb.codingStandards,
                          bddStyle: e.target.checked,
                        },
                      })
                    }
                    className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                  />
                  <span>Emit Given / When / Then step comments in generated specs</span>
                </label>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Additional AI Instructions
                  </label>
                  <textarea
                    rows={2}
                    value={kb.codingStandards.customPromptNotes ?? ''}
                    onChange={(e) =>
                      updateKb({
                        codingStandards: {
                          ...kb.codingStandards,
                          customPromptNotes: e.target.value,
                        },
                      })
                    }
                    placeholder="e.g. Always reuse auth.storageState.json; avoid hardcoded waits."
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>
            </section>
          </div>
        ) : filteredEntries.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
            <BookOpen className="h-8 w-8 text-slate-300" />
            <h2 className="mt-3 text-sm font-semibold text-slate-900">
              {kb.entries.length === 0
                ? 'No knowledge rules yet'
                : 'No entries match your filter'}
            </h2>
            <p className="mt-1 max-w-md text-xs text-slate-500">
              Capture login rules, business invariants, API auth headers, destructive guards, or
              accessibility standards so every AI workflow respects them automatically.
            </p>
            <button
              type="button"
              onClick={openCreateModal}
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add First Rule</span>
            </button>
          </div>
        ) : (
          <div className="grid max-w-5xl grid-cols-1 gap-3 md:grid-cols-2">
            {filteredEntries.map((entry) => {
              const meta = CATEGORY_META[entry.category];
              return (
                <article
                  key={entry.id}
                  className={`flex flex-col justify-between rounded-lg border bg-white p-4 transition-colors ${
                    entry.enabled ? 'border-slate-200' : 'border-slate-200 opacity-60'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded border px-2 py-0.5 text-[11px] font-medium ${meta.tone}`}
                        >
                          {meta.label}
                        </span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                          {SOURCE_LABELS[entry.source]}
                        </span>
                      </div>
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-500 shrink-0">
                        <input
                          type="checkbox"
                          checked={entry.enabled}
                          onChange={() => handleToggleEntry(entry.id)}
                          aria-label={`Toggle ${entry.title}`}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-blue-700"
                        />
                        <span>{entry.enabled ? 'Active' : 'Muted'}</span>
                      </label>
                    </div>
                    <h3 className="mt-2.5 text-sm font-semibold text-slate-900">{entry.title}</h3>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">{entry.content}</p>
                  </div>

                  <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-[11px] text-slate-500">
                    <div className="flex flex-wrap items-center gap-2 font-mono">
                      {entry.routePattern && <span>Route: {entry.routePattern}</span>}
                      {entry.moduleName && (
                        <span className="font-sans text-slate-600">Module: {entry.moduleName}</span>
                      )}
                      {!entry.routePattern && !entry.moduleName && (
                        <span className="font-sans text-slate-400">Project-wide</span>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditModal(entry)}
                        aria-label={`Edit ${entry.title}`}
                        className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteEntry(entry.id)}
                        aria-label={`Delete ${entry.title}`}
                        className="inline-flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-red-50 hover:text-red-700"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Add / Edit Modal */}
      {editorOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <h2 className="text-sm font-semibold text-slate-900">
                {editingEntryId ? 'Edit Knowledge Rule' : 'Add Knowledge Rule'}
              </h2>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                aria-label="Close modal"
                className="inline-flex h-7 w-7 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3.5 px-5 py-4">
              <div>
                <label className="block text-xs font-medium text-slate-700">Category</label>
                <select
                  value={draftCategory}
                  onChange={(e) => setDraftCategory(e.target.value as KnowledgeEntryCategory)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                >
                  {ALL_ENTRY_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {CATEGORY_META[cat].label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Rule Title</label>
                <input
                  type="text"
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  placeholder="e.g. Promo codes cannot stack with gift cards"
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Rule Details / Guidance for AI
                </label>
                <textarea
                  rows={3}
                  value={draftContent}
                  onChange={(e) => setDraftContent(e.target.value)}
                  placeholder="Describe the exact behavior, expected status codes, credentials pattern, or guardrail..."
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Route Pattern (optional)
                  </label>
                  <input
                    type="text"
                    value={draftRoute}
                    onChange={(e) => setDraftRoute(e.target.value)}
                    placeholder="e.g. /checkout"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Module (optional)
                  </label>
                  <input
                    type="text"
                    value={draftModule}
                    onChange={(e) => setDraftModule(e.target.value)}
                    placeholder="e.g. Checkout"
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3">
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!draftTitle.trim() || !draftContent.trim()}
                onClick={handleSaveEntry}
                className="rounded-md bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50"
              >
                {editingEntryId ? 'Save Changes' : 'Add Rule'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  Circle,
  Code2,
  Compass,
  Copy,
  Database,
  Download,
  ExternalLink,
  FileCode2,
  Globe,
  Layers,
  Loader2,
  Play,
  Plus,
  Radio,
  RotateCcw,
  Save,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  closeLiveRecorderSession,
  createLiveRecorderSession,
  fetchLiveRecorderSession,
  synthesizeExplorationSuite,
  type SynthesizeExplorationResponse,
} from '../services/qaAgentApi';
import type {
  AutomationFrameworkFile,
  DiscoveredAppFlow,
  FeatureSuite,
  GeneratedTestDataset,
  ProjectAppDiscoveryState,
  ProjectAutomationWorkspace,
  ProjectRequirement,
  QAProject,
  RecordedActionType,
  RecordedFlow,
  RecordedStep,
  RememberedDiscoveryRule,
  TestDataFormat,
} from '../types/qa';
import { AUTOMATION_FRAMEWORK_META, CATEGORY_META } from '../types/qa';
import { convertFlowToRecordedSteps } from '../utils/appDiscovery';
import { createInitialAutomationWorkspace } from '../utils/automationWorkspace';
import { triggerFileDownload } from '../utils/exportSuite';
import {
  buildLiveCaptureLoaderSnippet,
  generateChromeExtensionInstallerScript,
  parseImportedRecording,
} from '../utils/noCodeRecorder';
import { AutonomousDiscoverPanel } from './AutonomousDiscoverPanel';

export interface ExplorationSeed {
  featureName?: string;
  jiraId?: string;
  prReference?: string;
  goal?: string;
}

export interface SaveExplorationPackagePayload {
  suite: FeatureSuite;
  dataset: GeneratedTestDataset;
  recordedFlow: RecordedFlow;
  frameworkFiles: AutomationFrameworkFile[];
  runAutomationImmediately: boolean;
}

interface ExplorationViewProps {
  project: QAProject;
  initialSeed?: ExplorationSeed | null;
  onSaveSynchronizedPackage: (payload: SaveExplorationPackagePayload) => void;
  onUpdateAppDiscovery?: (nextState: ProjectAppDiscoveryState) => void;
  onSaveRememberedRuleToTestData?: (rule: RememberedDiscoveryRule) => void;
  onPromoteRequirements?: (
    reqs: ProjectRequirement[],
    options?: { alsoGenerateTestCases?: boolean; sourceLabel?: string },
  ) => void;
  onOpenProjectEnvironments?: () => void;
  onJumpToView: (view: 'cases' | 'testdata' | 'automation') => void;
  onCancel?: () => void;
}

type CaptureTab = 'autonomous-discover' | 'live-website' | 'emoji-playground' | 'import';
type ReviewTab = 'cases' | 'data' | 'automation';

interface ExplorationPreset {
  id: string;
  domain: string;
  name: string;
  mode: CaptureTab;
  jiraId: string;
  prReference: string;
  targetUrl?: string;
  goal: string;
  sampleSteps?: Array<Omit<RecordedStep, 'id' | 'timestamp'>>;
}

const AVAILABLE_EMOJIS = ['👍', '❤️', '🔥', '👏', '🎉', '🚀', '😮', '💡', '😂', '🙌', '⭐', '💯'];
const DEFAULT_EMOJIS = ['👍', '❤️', '🔥', '👏', '🎉'];

const isSafeHttpUrl = (url: string) => /^https?:\/\//i.test(url.trim());

export function ExplorationView({
  project,
  initialSeed,
  onSaveSynchronizedPackage,
  onUpdateAppDiscovery,
  onSaveRememberedRuleToTestData,
  onPromoteRequirements,
  onOpenProjectEnvironments,
  onJumpToView,
  onCancel,
}: ExplorationViewProps) {
  const workspace: ProjectAutomationWorkspace = useMemo(
    () => project.automationWorkspace ?? createInitialAutomationWorkspace(project, false),
    [project],
  );

  const activeEnv =
    workspace.environments.find((e) => e.id === workspace.activeEnvironmentId) ??
    workspace.environments[0];

  const defaultEnvUrl = activeEnv?.baseUrl || 'https://eventhub.rahulshettyacademy.com/login';

  const explorationPresets: ExplorationPreset[] = useMemo(
    () => [
      {
        id: 'emoji-demo',
        domain: 'Interactive Demo · JIRA + PR',
        name: 'Let Organizers Change Emoji Reactions',
        mode: 'emoji-playground',
        jiraId: 'EVT-418',
        prReference: 'PR #214 — feat(reactions): organizer custom emoji bar',
        targetUrl: defaultEnvUrl,
        goal: 'Allow event organizers to customize 3–8 unique emoji reactions, toggle reactions on/off, reset defaults, and block non-organizers with 403.',
        sampleSteps: [
          {
            action: 'navigate',
            targetLabel: 'Open Event Reaction Settings',
            selector: 'url:/events/evt-104/settings/reactions',
            fallbackSelectors: [],
            value: `${defaultEnvUrl.replace(/\/$/, '')}/events/evt-104/settings/reactions`,
            expectedOutcome: 'Loads Organizer Emoji Reactions configuration panel.',
          },
          {
            action: 'click',
            targetLabel: 'Add Emoji Reaction 🚀',
            selector: '[data-testid="emoji-palette-item-rocket"]',
            fallbackSelectors: ['[data-testid="emoji-palette"] button[aria-label="🚀"]'],
            value: JSON.stringify(['👍', '❤️', '🔥', '👏', '🎉', '🚀']),
            expectedOutcome: 'Appends 🚀 to the active emoji bar (6/8 active).',
          },
          {
            action: 'click',
            targetLabel: 'Add Duplicate Emoji 👍 (Validation Check)',
            selector: '[data-testid="emoji-palette-item-thumbsup"]',
            fallbackSelectors: ['[data-testid="active-emoji-bar"]'],
            value: '👍',
            expectedOutcome: 'Rejects duplicate emoji with inline validation message.',
          },
          {
            action: 'click',
            targetLabel: 'Save Reaction Config',
            selector: '[data-testid="save-reactions-btn"]',
            fallbackSelectors: ['button[type="submit"]', 'button:has-text("Save Reaction Config")'],
            value: JSON.stringify({ enabled: true, emojis: ['👍', '❤️', '🔥', '👏', '🎉', '🚀'] }),
            expectedOutcome:
              'PUT /api/v1/events/evt-104/reactions/config returns 200 OK and syncs live.',
          },
          {
            action: 'select',
            targetLabel: 'Switch Role to Attendee (RBAC Check)',
            selector: '[data-testid="role-switcher"]',
            fallbackSelectors: ['select[name="role"]'],
            value: 'Attendee',
            expectedOutcome: 'Attendee attempting to edit reactions receives 403 Forbidden.',
          },
        ],
      },
      {
        id: 'eventhub-live',
        domain: 'Live Demo Site',
        name: 'EventHub Login & Event Booking Flow',
        mode: 'live-website',
        jiraId: 'HUB-102',
        prReference: 'PR #118 — feat(eventhub): login & attendee session',
        targetUrl: 'https://eventhub.rahulshettyacademy.com/login',
        goal: 'Explore EventHub login, invalid credential handling, dashboard navigation, and event booking workflows on the live demo environment.',
      },
      {
        id: 'ecommerce-live',
        domain: 'E-Commerce Practice',
        name: 'Shop Catalog, Cart & Checkout Exploration',
        mode: 'live-website',
        jiraId: 'SHOP-205',
        prReference: 'PR #142 — feat(checkout): cart totals & promo flow',
        targetUrl: 'https://rahulshettyacademy.com/client',
        goal: 'Explore product search, adding items to cart, applying coupon rules, and completing checkout validation on the live practice store.',
      },
      {
        id: 'import-chrome',
        domain: 'Chrome / Playwright',
        name: 'Import Existing Browser Recording',
        mode: 'import',
        jiraId: '',
        prReference: '',
        targetUrl: defaultEnvUrl,
        goal: 'Import a Chrome DevTools Recorder JSON or Playwright Codegen trace and synthesize synchronized Manual Test Cases, Test Data, and Automation Specs.',
      },
    ],
    [defaultEnvUrl],
  );

  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [captureTab, setCaptureTab] = useState<CaptureTab>('live-website');
  const [flowName, setFlowName] = useState(initialSeed?.featureName || '');
  const [jiraId, setJiraId] = useState(initialSeed?.jiraId || '');
  const [prReference, setPrReference] = useState(initialSeed?.prReference || '');
  const [featureGoal, setFeatureGoal] = useState(initialSeed?.goal || '');
  const [targetUrl, setTargetUrl] = useState(defaultEnvUrl);
  const [dataFormat, setDataFormat] = useState<TestDataFormat>('json');
  const [explorationNotes, setExplorationNotes] = useState('');
  const [quickNoteInput, setQuickNoteInput] = useState('');

  useEffect(() => {
    if (activeEnv?.baseUrl) {
      setTargetUrl(activeEnv.baseUrl);
    }
  }, [activeEnv?.id, activeEnv?.baseUrl]);

  // Captured exploration steps
  const [steps, setSteps] = useState<RecordedStep[]>([]);

  // Manual quick step logger state (works on any site even when cross-origin capture is blocked)
  const [manualAction, setManualAction] = useState<RecordedActionType>('click');
  const [manualTarget, setManualTarget] = useState('');
  const [manualValue, setManualValue] = useState('');

  // Live website recorder session state
  const [liveSessionId, setLiveSessionId] = useState<string | null>(null);
  const [liveStepsReceived, setLiveStepsReceived] = useState(0);
  const [isStartingLive, setIsStartingLive] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const seenStepIdsRef = useRef<Set<string>>(new Set());

  // Import state
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const importFileRef = useRef<HTMLInputElement | null>(null);

  // Interactive "Let Organizers Change Emoji Reactions" Demo Playground state
  const [isPlaygroundRecording, setIsPlaygroundRecording] = useState(true);
  const [playgroundRole, setPlaygroundRole] = useState<'Organizer' | 'Co-Host' | 'Attendee'>(
    'Organizer',
  );
  const [reactionsEnabled, setReactionsEnabled] = useState(true);
  const [activeEmojis, setActiveEmojis] = useState<string[]>(DEFAULT_EMOJIS);
  const [customEmojiInput, setCustomEmojiInput] = useState('');
  const [playgroundFeedback, setPlaygroundFeedback] = useState<{
    tone: 'ok' | 'warn' | 'error';
    message: string;
  } | null>(null);

  // Synthesis & Review state
  const [isSynthesizing, setIsSynthesizing] = useState(false);
  const [synthesisError, setSynthesisError] = useState<string | null>(null);
  const [reviewPackage, setReviewPackage] = useState<SynthesizeExplorationResponse | null>(null);
  const [reviewTab, setReviewTab] = useState<ReviewTab>('cases');
  const [selectedCaseIds, setSelectedCaseIds] = useState<string[]>([]);
  const [editedDataOutput, setEditedDataOutput] = useState('');
  const [selectedCodeView, setSelectedCodeView] = useState<'page-object' | 'spec'>('spec');
  const [savedBanner, setSavedBanner] = useState<{
    suiteTitle: string;
    caseCount: number;
    dataRecords: number;
    ranAutomation: boolean;
  } | null>(null);

  const studioOrigin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'http://localhost:3000';

  const loaderSnippet = liveSessionId
    ? buildLiveCaptureLoaderSnippet(studioOrigin, liveSessionId)
    : '';

  const appendStep = (step: Omit<RecordedStep, 'id' | 'timestamp'>) => {
    const now = new Date().toISOString();
    setSteps((prev) => [
      ...prev,
      {
        ...step,
        id: `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: now,
      },
    ]);
  };

  // Poll live recording session
  useEffect(() => {
    if (!liveSessionId) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const session = await fetchLiveRecorderSession(liveSessionId);
        if (cancelled) return;
        const fresh = session.steps.filter((s) => !seenStepIdsRef.current.has(s.id));
        if (fresh.length > 0) {
          fresh.forEach((s) => seenStepIdsRef.current.add(s.id));
          setLiveStepsReceived((prev) => prev + fresh.length);
          setSteps((prev) => [...prev, ...fresh]);
        }
      } catch {
        // Ignore transient poll errors
      }
    };
    const timer = window.setInterval(() => {
      void poll();
    }, 1500);
    void poll();
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [liveSessionId]);

  const applyPreset = (preset: ExplorationPreset) => {
    setActivePresetId(preset.id);
    setCaptureTab(preset.mode);
    setFlowName(preset.name);
    setJiraId(preset.jiraId);
    setPrReference(preset.prReference);
    setFeatureGoal(preset.goal);
    if (preset.targetUrl) {
      setTargetUrl(preset.targetUrl);
    }
    setReviewPackage(null);
    setSavedBanner(null);
    setSynthesisError(null);
    if (preset.sampleSteps && preset.sampleSteps.length > 0) {
      const now = new Date().toISOString();
      setSteps(
        preset.sampleSteps.map((st, idx) => ({
          ...st,
          id: `exp-preset-${Date.now()}-${idx}`,
          timestamp: now,
        })),
      );
    }
  };

  const handleClearSession = () => {
    setActivePresetId(null);
    setFlowName('');
    setJiraId('');
    setPrReference('');
    setFeatureGoal('');
    setExplorationNotes('');
    setSteps([]);
    setReviewPackage(null);
    setSavedBanner(null);
    setSynthesisError(null);
    setLiveError(null);
    setImportError(null);
  };

  const handleStartLiveExploration = async () => {
    setIsStartingLive(true);
    setLiveError(null);
    setSavedBanner(null);
    try {
      const startUrl = targetUrl.trim() || defaultEnvUrl;
      const session = await createLiveRecorderSession({
        flowName: flowName.trim() || 'Live Website Exploration',
        startUrl,
      });
      seenStepIdsRef.current = new Set();
      setLiveStepsReceived(0);
      setLiveSessionId(session.sessionId);
      setReviewPackage(null);
    } catch (err) {
      setLiveError(err instanceof Error ? err.message : 'Unable to start live capture session.');
    } finally {
      setIsStartingLive(false);
    }
  };

  const handleStopLiveExploration = async () => {
    if (liveSessionId) {
      try {
        await closeLiveRecorderSession(liveSessionId);
      } catch {
        // Ignore close errors
      }
    }
    setLiveSessionId(null);
    setLiveStepsReceived(0);
  };

  const handleAddManualStep = () => {
    const label = manualTarget.trim();
    if (!label) return;
    const val = manualValue.trim();
    const slug = label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40);
    const derivedSelector =
      manualAction === 'navigate' || manualAction === 'assert-url'
        ? `url:${val || label}`
        : `[aria-label="${label}"], [data-testid="${slug || 'target'}"]`;
    appendStep({
      action: manualAction,
      targetLabel: label,
      selector: derivedSelector,
      fallbackSelectors: [],
      value: val || undefined,
      expectedOutcome:
        manualAction === 'assert-text' || manualAction === 'assert-url'
          ? `Verifies ${label}${val ? `: ${val}` : ''}.`
          : `Completes ${manualAction} on ${label} cleanly.`,
    });
    setManualTarget('');
    setManualValue('');
  };

  const handleImportRecording = (raw: string) => {
    setImportError(null);
    try {
      const parsed = parseImportedRecording(raw, targetUrl.trim() || defaultEnvUrl);
      if (parsed.flowName && !flowName.trim()) {
        setFlowName(parsed.flowName);
      }
      setSteps((prev) => [...prev, ...parsed.steps]);
      setImportText('');
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Unable to parse recording file.');
    }
  };

  // Interactive Demo Playground Handlers
  const recordPlaygroundAction = (step: Omit<RecordedStep, 'id' | 'timestamp'>) => {
    if (!isPlaygroundRecording) return;
    appendStep(step);
  };

  const handleRoleSwitch = (nextRole: 'Organizer' | 'Co-Host' | 'Attendee') => {
    setPlaygroundRole(nextRole);
    setPlaygroundFeedback({
      tone: 'ok',
      message: `Switched active session role to ${nextRole}.`,
    });
    recordPlaygroundAction({
      action: 'select',
      targetLabel: 'Active User Role Switcher',
      selector: '[data-testid="role-switcher"]',
      fallbackSelectors: ['select[name="role"]', '[aria-label="Active User Role"]'],
      value: nextRole,
      expectedOutcome:
        nextRole === 'Attendee'
          ? 'Switches to Attendee view where emoji editing is restricted (403 Forbidden).'
          : `Switches to ${nextRole} permissions with emoji reaction configuration access.`,
    });
  };

  const handleToggleReactions = () => {
    if (playgroundRole === 'Attendee') {
      setPlaygroundFeedback({
        tone: 'error',
        message: '403 Forbidden — Only Organizers or Co-Hosts can toggle event reactions.',
      });
      recordPlaygroundAction({
        action: 'click',
        targetLabel: 'Enable Live Reactions Toggle (as Attendee)',
        selector: '[data-testid="reactions-enabled-toggle"]',
        fallbackSelectors: ['input[name="reactionsEnabled"]'],
        value: 'attempted-toggle',
        expectedOutcome: 'Blocks toggle and displays 403 Forbidden permission error.',
      });
      return;
    }
    const next = !reactionsEnabled;
    setReactionsEnabled(next);
    setPlaygroundFeedback({
      tone: 'ok',
      message: next
        ? 'Live attendee emoji reactions enabled.'
        : 'Live attendee emoji reactions disabled (attendees cannot post reactions).',
    });
    recordPlaygroundAction({
      action: 'check',
      targetLabel: 'Enable Live Reactions Toggle',
      selector: '[data-testid="reactions-enabled-toggle"]',
      fallbackSelectors: ['input[name="reactionsEnabled"]', '[aria-label="Enable Live Reactions"]'],
      value: String(next),
      expectedOutcome: next
        ? 'Enables reaction bar for attendees immediately.'
        : 'Hides reaction picker for attendees and rejects new reaction POSTs with 409.',
    });
  };

  const handleAddEmoji = (emoji: string) => {
    const trimmed = emoji.trim();
    if (!trimmed) return;
    if (playgroundRole === 'Attendee') {
      setPlaygroundFeedback({
        tone: 'error',
        message: '403 Forbidden — Attendees cannot modify the event emoji set.',
      });
      recordPlaygroundAction({
        action: 'click',
        targetLabel: `Add Emoji ${trimmed} (Attendee Permission Check)`,
        selector: `[data-testid="emoji-palette-item-${encodeURIComponent(trimmed)}"]`,
        fallbackSelectors: ['[data-testid="emoji-palette"] button'],
        value: trimmed,
        expectedOutcome: 'Rejects modification with 403 Forbidden.',
      });
      return;
    }
    if (activeEmojis.includes(trimmed)) {
      setPlaygroundFeedback({
        tone: 'warn',
        message: `Duplicate emoji "${trimmed}" is already active in the reaction bar.`,
      });
      recordPlaygroundAction({
        action: 'click',
        targetLabel: `Add Duplicate Emoji ${trimmed}`,
        selector: '[data-testid="emoji-palette-item"]',
        fallbackSelectors: ['[data-testid="custom-emoji-input"]'],
        value: trimmed,
        expectedOutcome: 'Prevents duplicate emoji and surfaces inline validation warning.',
      });
      return;
    }
    if (activeEmojis.length >= 8) {
      setPlaygroundFeedback({
        tone: 'warn',
        message: 'Maximum limit reached: an event supports at most 8 active emoji reactions.',
      });
      recordPlaygroundAction({
        action: 'click',
        targetLabel: `Add 9th Emoji ${trimmed} (Max Boundary)`,
        selector: '[data-testid="emoji-palette-item"]',
        fallbackSelectors: ['[data-testid="add-custom-emoji-btn"]'],
        value: trimmed,
        expectedOutcome: 'Enforces maximum 8 active emojis boundary rule.',
      });
      return;
    }
    const nextList = [...activeEmojis, trimmed];
    setActiveEmojis(nextList);
    setCustomEmojiInput('');
    setPlaygroundFeedback({
      tone: 'ok',
      message: `Added ${trimmed} to active reactions (${nextList.length}/8).`,
    });
    recordPlaygroundAction({
      action: 'click',
      targetLabel: `Add Emoji Reaction ${trimmed}`,
      selector: '[data-testid="emoji-palette-item"]',
      fallbackSelectors: ['[data-testid="active-emoji-bar"]'],
      value: JSON.stringify(nextList),
      expectedOutcome: `Appends ${trimmed} to the organizer reaction bar (${nextList.length}/8 active).`,
    });
  };

  const handleRemoveEmoji = (emoji: string) => {
    if (playgroundRole === 'Attendee') {
      setPlaygroundFeedback({
        tone: 'error',
        message: '403 Forbidden — Attendees cannot remove event emoji reactions.',
      });
      return;
    }
    if (activeEmojis.length <= 3) {
      setPlaygroundFeedback({
        tone: 'warn',
        message: 'Minimum 3 active emojis required while reactions are enabled.',
      });
      recordPlaygroundAction({
        action: 'click',
        targetLabel: `Remove Emoji ${emoji} (Min Boundary Check)`,
        selector: '[data-testid="remove-emoji-btn"]',
        fallbackSelectors: ['[data-testid="active-emoji-bar"] button'],
        value: emoji,
        expectedOutcome: 'Blocks removal below 3 emojis and displays minimum count error.',
      });
      return;
    }
    const nextList = activeEmojis.filter((e) => e !== emoji);
    setActiveEmojis(nextList);
    setPlaygroundFeedback({
      tone: 'ok',
      message: `Removed ${emoji} (${nextList.length}/8 active). Historical counts preserved.`,
    });
    recordPlaygroundAction({
      action: 'click',
      targetLabel: `Remove Emoji Reaction ${emoji}`,
      selector: '[data-testid="remove-emoji-btn"]',
      fallbackSelectors: ['[data-testid="active-emoji-bar"] button'],
      value: JSON.stringify(nextList),
      expectedOutcome: `Removes ${emoji} from live picker without dropping historical reaction counts.`,
    });
  };

  const handleSaveEmojiConfig = () => {
    if (playgroundRole === 'Attendee') {
      setPlaygroundFeedback({
        tone: 'error',
        message: 'PUT /api/v1/events/evt-104/reactions/config returned 403 Forbidden.',
      });
      recordPlaygroundAction({
        action: 'api-wait',
        targetLabel: 'Save Reaction Config as Attendee (403)',
        selector: '[data-testid="save-reactions-btn"]',
        fallbackSelectors: ['button:has-text("Save Reaction Config")'],
        value: JSON.stringify({
          role: playgroundRole,
          enabled: reactionsEnabled,
          emojis: activeEmojis,
        }),
        expectedOutcome: 'API responds 403 Forbidden and leaves existing event reaction config unchanged.',
      });
      return;
    }
    setPlaygroundFeedback({
      tone: 'ok',
      message: `PUT /api/v1/events/evt-104/reactions/config → 200 OK (${activeEmojis.length} emojis broadcast live).`,
    });
    recordPlaygroundAction({
      action: 'click',
      targetLabel: 'Save Reaction Config',
      selector: '[data-testid="save-reactions-btn"]',
      fallbackSelectors: ['button[type="submit"]', 'button:has-text("Save Reaction Config")'],
      value: JSON.stringify({ enabled: reactionsEnabled, emojis: activeEmojis }),
      expectedOutcome: 'Persists updated emoji set (HTTP 200) and broadcasts live to attendees.',
    });
  };

  const handleResetEmojiDefaults = () => {
    if (playgroundRole === 'Attendee') {
      setPlaygroundFeedback({
        tone: 'error',
        message: '403 Forbidden — Only Organizers can reset default emojis.',
      });
      return;
    }
    setActiveEmojis(DEFAULT_EMOJIS);
    setReactionsEnabled(true);
    setPlaygroundFeedback({
      tone: 'ok',
      message: 'POST /api/v1/events/evt-104/reactions/reset → Restored 5 default emojis.',
    });
    recordPlaygroundAction({
      action: 'click',
      targetLabel: 'Reset Default Emojis',
      selector: '[data-testid="reset-reactions-btn"]',
      fallbackSelectors: ['button:has-text("Reset Defaults")'],
      value: JSON.stringify(DEFAULT_EMOJIS),
      expectedOutcome: 'Restores default 5-emoji configuration cleanly.',
    });
  };

  const canGenerateSuite =
    steps.length > 0 ||
    isSafeHttpUrl(targetUrl) ||
    featureGoal.trim().length >= 3 ||
    explorationNotes.trim().length >= 3;

  const handleSynthesizeExploration = async () => {
    if (!canGenerateSuite) {
      setSynthesisError(
        'Enter a Target Website URL, describe an Exploration Goal/Notes, or capture/add at least one step first.',
      );
      return;
    }
    setIsSynthesizing(true);
    setSynthesisError(null);
    setSavedBanner(null);
    try {
      const result = await synthesizeExplorationSuite({
        flowName: flowName.trim() || 'Exploration Session',
        startUrl: targetUrl.trim() || defaultEnvUrl,
        featureGoal: featureGoal.trim(),
        jiraId: jiraId.trim(),
        prReference: prReference.trim(),
        explorationNotes: explorationNotes.trim(),
        framework: workspace.framework,
        projectName: project.name,
        dataFormat,
        steps: steps.map((s) => ({
          action: s.action,
          targetLabel: s.targetLabel,
          selector: s.selector,
          fallbackSelectors: s.fallbackSelectors,
          value: s.value,
          expectedOutcome: s.expectedOutcome,
        })),
      });
      setReviewPackage(result);
      setSelectedCaseIds(result.testCases.map((tc) => tc.id));
      setEditedDataOutput(result.syncedTestData.formattedOutput);
      setReviewTab('cases');
    } catch (err) {
      setSynthesisError(
        err instanceof Error ? err.message : 'Unable to synthesize test cases from exploration.',
      );
    } finally {
      setIsSynthesizing(false);
    }
  };

  const handleCommitPackage = (runAutomationImmediately: boolean) => {
    if (!reviewPackage) return;
    const keptCases = reviewPackage.testCases.filter((tc) => selectedCaseIds.includes(tc.id));
    if (keptCases.length === 0) {
      setSynthesisError('Select at least one test case to save.');
      return;
    }

    const now = new Date().toISOString();
    const suiteId = `suite-${Date.now()}`;
    const datasetId = `data-${Date.now()}`;
    const flowId = `flow-${Date.now()}`;

    const newSuite: FeatureSuite = {
      id: suiteId,
      suiteTitle: reviewPackage.suiteTitle,
      featureSummary: reviewPackage.featureSummary,
      requirement:
        featureGoal.trim() ||
        `Synthesized from live exploration of ${flowName.trim() || targetUrl}.`,
      acceptanceCriteria: explorationNotes.trim() || undefined,
      depth: 'comprehensive',
      outputStyle: 'hybrid',
      createdAt: now,
      updatedAt: now,
      requirements: reviewPackage.requirements,
      assumptions: reviewPackage.assumptions,
      riskAreas: reviewPackage.riskAreas,
      testCases: keptCases,
      jiraId: jiraId.trim() || undefined,
      prReference: prReference.trim() || undefined,
      sourceType: 'exploration',
      linkedDatasetId: datasetId,
      linkedFlowId: flowId,
    };

    const newDataset: GeneratedTestDataset = {
      id: datasetId,
      title: reviewPackage.syncedTestData.title,
      summary: reviewPackage.syncedTestData.summary,
      structure: reviewPackage.syncedTestData.structure,
      format: reviewPackage.syncedTestData.format,
      constraint: reviewPackage.syncedTestData.constraint,
      recordCount: reviewPackage.syncedTestData.recordCount,
      formattedOutput: editedDataOutput || reviewPackage.syncedTestData.formattedOutput,
      qaNotes: reviewPackage.syncedTestData.qaNotes,
      createdAt: now,
      linkedSuiteId: suiteId,
      linkedSuiteTitle: newSuite.suiteTitle,
      jiraId: jiraId.trim() || undefined,
      sourceType: 'exploration',
    };

    const recordedFlow: RecordedFlow = {
      id: flowId,
      name: flowName.trim() || reviewPackage.suiteTitle,
      environmentName: activeEnv?.name ?? 'Demo',
      startUrl: targetUrl.trim() || defaultEnvUrl,
      linkedSuiteId: suiteId,
      jiraId: jiraId.trim() || undefined,
      prReference: prReference.trim() || undefined,
      explorationGoal: featureGoal.trim() || undefined,
      steps,
      createdAt: now,
      updatedAt: now,
    };

    const lang =
      workspace.framework === 'selenium-python'
        ? 'python'
        : workspace.framework === 'selenium-java'
          ? 'java'
          : 'typescript';

    const frameworkFiles: AutomationFrameworkFile[] = [];
    if (reviewPackage.pageObjectCode.trim()) {
      frameworkFiles.push({
        path: reviewPackage.pageObjectFilePath,
        moduleName: newSuite.suiteTitle,
        kind: 'page-object',
        language: lang,
        content: reviewPackage.pageObjectCode,
        linkedTestCaseIds: keptCases.map((tc) => tc.id),
        updatedAt: now,
      });
    }
    if (reviewPackage.specCode.trim()) {
      frameworkFiles.push({
        path: reviewPackage.specFilePath,
        moduleName: newSuite.suiteTitle,
        kind: 'spec',
        language: lang,
        content: reviewPackage.specCode,
        linkedTestCaseIds: keptCases.map((tc) => tc.id),
        updatedAt: now,
      });
    }

    onSaveSynchronizedPackage({
      suite: newSuite,
      dataset: newDataset,
      recordedFlow,
      frameworkFiles,
      runAutomationImmediately,
    });

    setSavedBanner({
      suiteTitle: newSuite.suiteTitle,
      caseCount: keptCases.length,
      dataRecords: newDataset.recordCount,
      ranAutomation: runAutomationImmediately,
    });
  };

  return (
    <div>
      {/* Saved Confirmation Banner */}
      {savedBanner && (
        <div className="mt-6 flex flex-col gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5 text-xs text-emerald-950">
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
            <div>
              <p className="font-semibold">
                Saved &quot;{savedBanner.suiteTitle}&quot; across Generated Test Cases, Test Data,
                and Test Automation Studio.
              </p>
              <p className="mt-0.5 text-emerald-800 tabular-nums">
                {savedBanner.caseCount} manual test cases · {savedBanner.dataRecords} synced test
                data records · Page Object &amp; Spec files synced
                {savedBanner.ranAutomation ? ' · Automated run executed.' : '.'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onJumpToView('cases')}
              className="rounded-md border border-emerald-300 bg-white px-2.5 py-1.5 text-xs font-medium text-emerald-900 hover:bg-emerald-50 whitespace-nowrap"
            >
              Open Test Cases
            </button>
            <button
              type="button"
              onClick={() => onJumpToView('testdata')}
              className="rounded-md border border-emerald-300 bg-white px-2.5 py-1.5 text-xs font-medium text-emerald-900 hover:bg-emerald-50 whitespace-nowrap"
            >
              Open Test Data
            </button>
            <button
              type="button"
              onClick={() => onJumpToView('automation')}
              className="rounded-md bg-emerald-700 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 whitespace-nowrap"
            >
              Open Automation Studio
            </button>
          </div>
        </div>
      )}

      {/* Section 1: Sample Exploration Presets (mirrors "Load a sample specification") */}
      <section className="py-6 border-b border-slate-200" aria-label="Sample exploration scenarios">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-slate-900">
            Start from a sample exploration flow
          </h2>
          <button
            type="button"
            onClick={handleClearSession}
            disabled={isSynthesizing}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Clear session</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {explorationPresets.map((preset) => {
            const isActive = activePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                disabled={isSynthesizing}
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

      {/* Section 2: Launch Website & Capture Exploration (mirrors Document Upload band) */}
      <section
        className="py-6 border-b border-slate-200 space-y-4"
        aria-label="Capture exploration session"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Play &amp; Explore Application to Capture Steps and Locators
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              One-time run on <strong className="text-slate-700">{activeEnv?.name ?? 'Demo'}</strong>{' '}
              ({AUTOMATION_FRAMEWORK_META[workspace.framework].label}) — capture clicks, inputs, and
              selectors, then review and save synced Test Cases, Test Data, and Automation Specs.
            </p>
          </div>

          <div className="inline-flex flex-wrap rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs">
            {(
              [
                { id: 'autonomous-discover', label: 'Autonomous AI Discover', icon: Compass },
                { id: 'live-website', label: 'Live Website', icon: Radio },
                { id: 'emoji-playground', label: 'Emoji Demo Playground', icon: Globe },
                { id: 'import', label: 'Import Recording', icon: Upload },
              ] as const
            ).map((mode) => {
              const Icon = mode.icon;
              const active = captureTab === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => setCaptureTab(mode.id)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{mode.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Mode 0: Autonomous AI App Discover */}
        {captureTab === 'autonomous-discover' && (
          <AutonomousDiscoverPanel
            project={project}
            nextReqSequenceStart={
              (project.customRequirements?.length ?? 0) +
              project.suites.reduce((sum, s) => sum + s.requirements.length, 0) +
              1
            }
            onUpdateAppDiscovery={(nextState) => onUpdateAppDiscovery?.(nextState)}
            onSaveRememberedRuleToTestData={(rule) => onSaveRememberedRuleToTestData?.(rule)}
            onPromoteRequirements={onPromoteRequirements}
            onOpenProjectEnvironments={onOpenProjectEnvironments}
            onLoadFlowIntoExploration={(flow: DiscoveredAppFlow, baseUrl: string) => {
              const convertedSteps = convertFlowToRecordedSteps(flow, baseUrl || targetUrl);
              setFlowName(flow.title);
              if (baseUrl) {
                setTargetUrl(baseUrl);
              }
              setFeatureGoal(flow.description);
              setExplorationNotes(flow.acceptanceCriteria);
              setSteps(convertedSteps);
              setReviewPackage(null);
              setSynthesisError(null);
            }}
          />
        )}

        {/* Mode A: Live Website Exploration */}
        {captureTab === 'live-website' && (
          <div className="space-y-3">
            <div className="flex flex-col gap-3 rounded-xl border border-dashed border-slate-300 bg-white px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="explore-target-url"
                    className="text-xs font-semibold text-slate-900"
                  >
                    Target Website URL ({activeEnv?.name ?? 'Demo'})
                  </label>
                  {isSafeHttpUrl(targetUrl) && (
                    <a
                      href={targetUrl.trim()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>Open Site</span>
                    </a>
                  )}
                </div>
                <input
                  id="explore-target-url"
                  type="url"
                  value={targetUrl}
                  onChange={(e) => setTargetUrl(e.target.value)}
                  placeholder="https://eventhub.rahulshettyacademy.com/login"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-2 shrink-0 sm:pt-5">
                {!liveSessionId ? (
                  <button
                    type="button"
                    disabled={isStartingLive}
                    onClick={handleStartLiveExploration}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50 whitespace-nowrap"
                  >
                    {isStartingLive ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Starting...</span>
                      </>
                    ) : (
                      <>
                        <Circle className="h-2.5 w-2.5 fill-current" />
                        <span>Launch &amp; Capture</span>
                      </>
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleStopLiveExploration}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Square className="h-3 w-3 fill-current" />
                    <span>Stop Capture</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() =>
                    triggerFileDownload(
                      'install-chrome-recorder-extension.mjs',
                      generateChromeExtensionInstallerScript(studioOrigin),
                      'application/javascript;charset=utf-8',
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Extension</span>
                </button>
              </div>
            </div>

            {liveError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{liveError}</span>
              </div>
            )}

            {liveSessionId && (
              <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-block h-2 w-2 rounded-full ${
                        liveStepsReceived > 0 ? 'bg-emerald-600' : 'bg-amber-500 animate-pulse'
                      }`}
                      aria-hidden="true"
                    />
                    <span className="font-semibold text-slate-900">
                      {liveStepsReceived > 0
                        ? `Connected · ${liveStepsReceived} live ${liveStepsReceived === 1 ? 'step' : 'steps'} received from target tab`
                        : 'Waiting for target tab to attach (0 live steps received yet)'}
                    </span>
                  </div>
                  {isSafeHttpUrl(targetUrl) && (
                    <a
                      href={targetUrl.trim()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-md bg-blue-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-800 whitespace-nowrap"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>Open Target Website</span>
                    </a>
                  )}
                </div>

                {liveStepsReceived === 0 && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-[11px] leading-relaxed text-amber-950">
                    <strong>Note:</strong> Browsers block one tab from automatically recording
                    another domain. To stream clicks, attach the <strong>Chrome Extension</strong>{' '}
                    with the Session ID below or paste the <strong>Console Snippet</strong> in your
                    target tab&apos;s DevTools (<kbd className="font-mono">F12</kbd> → Console). If
                    the target site blocks cross-origin scripts (CSP), you can{' '}
                    <button
                      type="button"
                      onClick={() => setCaptureTab('import')}
                      className="font-semibold text-blue-800 underline hover:text-blue-900"
                    >
                      import a Chrome DevTools Recorder JSON
                    </button>
                    , log steps manually below, or click{' '}
                    <strong>Explore &amp; Generate Test Cases</strong> directly from your URL &amp;
                    Goal.
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                  <div>
                    <div className="flex items-center justify-between text-[11px] text-slate-600">
                      <span>Session ID (Chrome Recorder Extension)</span>
                      <button
                        type="button"
                        onClick={async () => {
                          await navigator.clipboard.writeText(liveSessionId);
                          setCopiedId(true);
                          setTimeout(() => setCopiedId(false), 1800);
                        }}
                        className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline"
                      >
                        {copiedId ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-700" />
                            <span className="text-emerald-700">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            <span>Copy ID</span>
                          </>
                        )}
                      </button>
                    </div>
                    <div className="mt-1 rounded border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-800 truncate">
                      {liveSessionId}
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-[11px] text-slate-600">
                      <span>Zero-Install Console Snippet (DevTools)</span>
                      <button
                        type="button"
                        onClick={async () => {
                          await navigator.clipboard.writeText(loaderSnippet);
                          setCopiedSnippet(true);
                          setTimeout(() => setCopiedSnippet(false), 1800);
                        }}
                        className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline"
                      >
                        {copiedSnippet ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-700" />
                            <span className="text-emerald-700">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            <span>Copy Snippet</span>
                          </>
                        )}
                      </button>
                    </div>
                    <pre className="mt-1 overflow-x-auto rounded bg-slate-950 p-2 font-mono text-[10px] text-slate-200">
                      <code>{loaderSnippet}</code>
                    </pre>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Mode B: Interactive Emoji Demo Playground */}
        {captureTab === 'emoji-playground' && (
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-5 py-3">
              <div>
                <h3 className="text-xs font-semibold text-slate-900">
                  Interactive Demo Feature: Let Organizers Change Emoji Reactions
                </h3>
                <p className="text-[11px] text-slate-500">
                  Interact with roles, toggles, duplicates, and min/max limits — every action
                  records real selectors into the Captured Steps timeline below.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-[11px]">
                  {(['Organizer', 'Co-Host', 'Attendee'] as const).map((role) => (
                    <button
                      key={role}
                      type="button"
                      onClick={() => handleRoleSwitch(role)}
                      className={`rounded px-2 py-0.5 font-medium transition-colors whitespace-nowrap ${
                        playgroundRole === role
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {role}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setIsPlaygroundRecording((prev) => !prev)}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                    isPlaygroundRecording
                      ? 'bg-red-600 text-white hover:bg-red-700'
                      : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Circle className="h-2.5 w-2.5 fill-current" />
                  <span>{isPlaygroundRecording ? 'Recording' : 'Paused'}</span>
                </button>
              </div>
            </div>

            <div className="p-5 grid grid-cols-1 gap-5 lg:grid-cols-2">
              <div className="space-y-3">
                <div className="flex items-center justify-between rounded-lg border border-slate-200 px-3.5 py-2.5">
                  <div>
                    <div className="text-xs font-semibold text-slate-900">
                      Live Attendee Reactions
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Enable or hide reaction bar globally
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleToggleReactions}
                    className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      reactionsEnabled
                        ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                        : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
                    }`}
                  >
                    {reactionsEnabled ? 'Enabled' : 'Disabled'}
                  </button>
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-900">Active Reaction Bar</span>
                    <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                      {activeEmojis.length} / 8 active (min 3)
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50/50 p-2.5">
                    {activeEmojis.map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => handleRemoveEmoji(em)}
                        title={`Click to remove ${em}`}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-sm hover:border-red-300 hover:bg-red-50/50"
                      >
                        <span>{em}</span>
                        <span className="text-[10px] text-slate-400">×</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <div className="text-xs font-medium text-slate-700 mb-1.5">
                    Add Emoji (test valid, duplicate, or 8+ max limit)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {AVAILABLE_EMOJIS.map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => handleAddEmoji(em)}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-white text-sm hover:border-blue-400 hover:bg-blue-50/40"
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                  <div className="mt-2 flex gap-2">
                    <input
                      type="text"
                      value={customEmojiInput}
                      onChange={(e) => setCustomEmojiInput(e.target.value)}
                      placeholder="Custom emoji or invalid string..."
                      className="flex-1 rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => handleAddEmoji(customEmojiInput)}
                      className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      Add
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleResetEmojiDefaults}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Reset Defaults</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveEmojiConfig}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Save className="h-3.5 w-3.5" />
                    <span>Save Reaction Config</span>
                  </button>
                </div>
              </div>
            </div>

            {playgroundFeedback && (
              <div
                className={`border-t px-5 py-2.5 text-xs ${
                  playgroundFeedback.tone === 'error'
                    ? 'border-red-200 bg-red-50 text-red-800'
                    : playgroundFeedback.tone === 'warn'
                      ? 'border-amber-200 bg-amber-50 text-amber-900'
                      : 'border-emerald-200 bg-emerald-50 text-emerald-900'
                }`}
              >
                {playgroundFeedback.message}
              </div>
            )}
          </div>
        )}

        {/* Mode C: Import Recording */}
        {captureTab === 'import' && (
          <div className="space-y-3">
            <input
              ref={importFileRef}
              type="file"
              accept=".json,.ts,.js,.txt"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) {
                  const txt = await f.text();
                  handleImportRecording(txt);
                }
                e.target.value = '';
              }}
            />
            <div className="rounded-lg border border-blue-200 bg-blue-50/50 px-4 py-2.5 text-xs text-slate-700">
              <strong className="text-slate-900">Works on any site (no CSP blocks):</strong> Open
              your target app → press <kbd className="font-mono font-semibold">F12</kbd> → open{' '}
              <strong>Recorder</strong> tab → record your clicks &amp; typing →{' '}
              <strong>Export as JSON</strong> → drop or paste below.
            </div>

            <div className="flex flex-col items-center justify-between gap-4 rounded-xl border border-dashed border-slate-300 bg-white px-5 py-4 sm:flex-row">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-blue-700">
                  <Upload className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900">
                    Upload Chrome DevTools Recorder JSON or Playwright Codegen
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                    .JSON · .TS · .JS · .TXT · Parsed steps load straight into the timeline below
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => importFileRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Upload className="h-3.5 w-3.5" />
                <span>Select Recording</span>
              </button>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <textarea
                rows={3}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder='Or paste Chrome Recorder JSON / Playwright steps here...'
                className="flex-1 rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
              <button
                type="button"
                disabled={!importText.trim()}
                onClick={() => handleImportRecording(importText)}
                className="self-end rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                Parse Steps
              </button>
            </div>
            {importError && <p className="text-xs text-red-700">{importError}</p>}
          </div>
        )}
      </section>

      {/* Section 3: JIRA / PR Traceability & Feature Context (exact same clean rhythm as Tab 1) */}
      <div className="pt-6 space-y-6">
        {synthesisError && (
          <div
            role="alert"
            className="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
            <div>
              <p className="font-medium">Unable to synthesize exploration suite</p>
              <p className="mt-0.5 text-red-700">{synthesisError}</p>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label htmlFor="exp-session-name" className="block text-sm font-semibold text-slate-900">
              Exploration Flow Name
            </label>
            <input
              id="exp-session-name"
              type="text"
              value={flowName}
              onChange={(e) => setFlowName(e.target.value)}
              disabled={isSynthesizing}
              placeholder="e.g. Let Organizers Change Emoji Reactions"
              className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>
          <div>
            <label htmlFor="exp-jira-id" className="block text-sm font-semibold text-slate-900">
              JIRA Ticket ID <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <input
              id="exp-jira-id"
              type="text"
              value={jiraId}
              onChange={(e) => setJiraId(e.target.value)}
              disabled={isSynthesizing}
              placeholder="e.g. EVT-418"
              className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>
          <div>
            <label htmlFor="exp-pr-ref" className="block text-sm font-semibold text-slate-900">
              Pull Request / Spec Link{' '}
              <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <input
              id="exp-pr-ref"
              type="text"
              value={prReference}
              onChange={(e) => setPrReference(e.target.value)}
              disabled={isSynthesizing}
              placeholder="e.g. PR #214 — organizer custom emoji picker"
              className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-mono text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>
        </div>

        <div>
          <label htmlFor="exp-feature-goal" className="block text-sm font-semibold text-slate-900">
            Exploration Goal &amp; Business Rules{' '}
            <span className="font-normal text-slate-400">(optional)</span>
          </label>
          <p className="mt-0.5 text-xs text-slate-500">
            Add context on roles, limits, or edge cases so AI expands your recorded journey into
            complete Positive, Negative, Boundary, API, and Security scenarios.
          </p>
          <textarea
            id="exp-feature-goal"
            rows={3}
            value={featureGoal}
            onChange={(e) => setFeatureGoal(e.target.value)}
            disabled={isSynthesizing}
            placeholder="Example: Verify organizers can edit 3–8 unique emoji reactions, toggle reactions off globally, and attendees are blocked with 403..."
            className="mt-2 block w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
          />
        </div>

        {/* Section 4: Captured Exploration Timeline & Tester Notes */}
        <div className="pt-2 border-t border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Captured Exploration Steps &amp; Locators
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                {steps.length} captured {steps.length === 1 ? 'interaction' : 'interactions'} ready
                to synthesize into Manual Test Cases, Synced Test Data, and Automation Specs.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-2 text-xs">
                <span className="text-slate-500">Test Data Format:</span>
                <div className="inline-flex rounded-md border border-slate-200 bg-slate-100 p-0.5 text-[11px]">
                  {(['json', 'csv'] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => setDataFormat(fmt)}
                      className={`rounded px-2 py-0.5 font-mono uppercase ${
                        dataFormat === fmt
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {fmt}
                    </button>
                  ))}
                </div>
              </div>
              {steps.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSteps([]);
                    setReviewPackage(null);
                  }}
                  className="text-xs font-medium text-slate-500 hover:text-red-700 whitespace-nowrap"
                >
                  Clear steps
                </button>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            {steps.length === 0 ? (
              <div className="px-6 py-6 text-center">
                <p className="text-sm font-semibold text-slate-800">
                  No browser steps captured yet (optional)
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Log key steps manually below, import a Chrome DevTools Recorder JSON, or generate
                  directly from your Target Website URL and Exploration Goal.
                </p>
              </div>
            ) : (
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                {steps.map((step, idx) => (
                  <div
                    key={step.id}
                    className="flex items-start justify-between gap-3 px-4 py-2.5 hover:bg-slate-50/70"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <span className="mt-0.5 font-mono text-[11px] font-semibold text-slate-400 tabular-nums">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          <span className="font-mono font-semibold text-blue-800 uppercase text-[10px]">
                            {step.action}
                          </span>
                          <span className="text-slate-300">·</span>
                          <span className="font-semibold text-slate-900">{step.targetLabel}</span>
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-500 truncate">
                          {step.selector}
                          {step.value ? `  →  ${step.value}` : ''}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSteps((prev) => prev.filter((s) => s.id !== step.id))}
                      aria-label={`Remove step ${idx + 1}`}
                      className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-400 hover:bg-red-50 hover:text-red-700"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Quick Manual Step Logger */}
            <div className="border-t border-slate-200 bg-white px-4 py-3">
              <div className="mb-1.5 text-[11px] font-semibold text-slate-600">
                Quick Step Logger{' '}
                <span className="font-normal text-slate-400">
                  (log actions you perform in your target tab)
                </span>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <select
                  aria-label="Step action type"
                  value={manualAction}
                  onChange={(e) => setManualAction(e.target.value as RecordedActionType)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-800 sm:w-32 shrink-0"
                >
                  <option value="navigate">navigate</option>
                  <option value="click">click</option>
                  <option value="fill">fill</option>
                  <option value="select">select</option>
                  <option value="check">check</option>
                  <option value="assert-text">assert-text</option>
                  <option value="assert-url">assert-url</option>
                </select>
                <input
                  type="text"
                  value={manualTarget}
                  onChange={(e) => setManualTarget(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddManualStep();
                    }
                  }}
                  placeholder="Element or screen (e.g. Email input, Sign In button, /dashboard)"
                  className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
                <input
                  type="text"
                  value={manualValue}
                  onChange={(e) => setManualValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddManualStep();
                    }
                  }}
                  placeholder="Value / expected (optional)"
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none sm:w-48"
                />
                <button
                  type="button"
                  disabled={!manualTarget.trim()}
                  onClick={handleAddManualStep}
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-300 bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Step</span>
                </button>
              </div>
            </div>

            <div className="border-t border-slate-200 bg-slate-50/60 px-4 py-3 space-y-2">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={quickNoteInput}
                  onChange={(e) => setQuickNoteInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (!quickNoteInput.trim()) return;
                      const note = quickNoteInput.trim();
                      setExplorationNotes((prev) => (prev ? `${prev}\n- ${note}` : `- ${note}`));
                      setQuickNoteInput('');
                    }
                  }}
                  placeholder="Optional: Add an exploratory observation or edge case spotted while playing with the app..."
                  className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!quickNoteInput.trim()) return;
                    const note = quickNoteInput.trim();
                    setExplorationNotes((prev) => (prev ? `${prev}\n- ${note}` : `- ${note}`));
                    setQuickNoteInput('');
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Note</span>
                </button>
              </div>
              {explorationNotes && (
                <div className="rounded-md border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-700 whitespace-pre-line">
                  {explorationNotes}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Review & Save Synchronized Package (Inline human-in-the-loop gate) */}
        {reviewPackage && (
          <section className="rounded-xl border border-blue-200 bg-white overflow-hidden">
            <div className="flex flex-col gap-3 border-b border-slate-200 bg-slate-50 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span className="font-semibold text-blue-800">Review &amp; Save Package</span>
                  {jiraId.trim() && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-slate-700">{jiraId.trim()}</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {selectedCaseIds.length}/{reviewPackage.testCases.length} cases
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {reviewPackage.syncedTestData.recordCount} data records
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {reviewPackage.capturedLocatorSummary.length} locators
                  </span>
                </div>
                <h3 className="mt-0.5 font-display text-lg font-bold text-slate-900">
                  {reviewPackage.suiteTitle}
                </h3>
                <p className="mt-0.5 text-xs text-slate-600">{reviewPackage.featureSummary}</p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setReviewPackage(null)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  Discard
                </button>
                <button
                  type="button"
                  onClick={() => handleCommitPackage(false)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-blue-700 bg-white px-3.5 py-2 text-xs font-medium text-blue-700 hover:bg-blue-50 whitespace-nowrap"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>Save Synced Suite &amp; Data</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleCommitPackage(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>Save &amp; Run Automation Now</span>
                </button>
              </div>
            </div>

            <div className="flex items-center gap-6 border-b border-slate-200 px-5 text-xs">
              {(
                [
                  {
                    id: 'cases',
                    label: `Manual Test Cases (${selectedCaseIds.length}/${reviewPackage.testCases.length})`,
                    icon: Layers,
                  },
                  {
                    id: 'data',
                    label: `Synced Test Data (${reviewPackage.syncedTestData.recordCount} ${reviewPackage.syncedTestData.format.toUpperCase()})`,
                    icon: Database,
                  },
                  {
                    id: 'automation',
                    label: `Automation Specs & Locators (${reviewPackage.capturedLocatorSummary.length})`,
                    icon: Code2,
                  },
                ] as const
              ).map((t) => {
                const Icon = t.icon;
                const active = reviewTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setReviewTab(t.id)}
                    className={`inline-flex items-center gap-1.5 border-b-2 py-3 font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'border-blue-700 text-blue-700'
                        : 'border-transparent text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="p-5">
              {reviewTab === 'cases' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>Uncheck any scenario you do not want to save.</span>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedCaseIds(
                          selectedCaseIds.length === reviewPackage.testCases.length
                            ? []
                            : reviewPackage.testCases.map((tc) => tc.id),
                        )
                      }
                      className="font-medium text-blue-700 hover:underline whitespace-nowrap"
                    >
                      {selectedCaseIds.length === reviewPackage.testCases.length
                        ? 'Deselect all'
                        : 'Select all'}
                    </button>
                  </div>

                  <div className="divide-y divide-slate-200 rounded-lg border border-slate-200">
                    {reviewPackage.testCases.map((tc) => {
                      const checked = selectedCaseIds.includes(tc.id);
                      return (
                        <div
                          key={tc.id}
                          className={`p-4 transition-colors ${checked ? 'bg-white' : 'bg-slate-50/70 opacity-60'}`}
                        >
                          <div className="flex items-start gap-3">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                setSelectedCaseIds((prev) =>
                                  e.target.checked
                                    ? [...prev, tc.id]
                                    : prev.filter((id) => id !== tc.id),
                                );
                              }}
                              className="mt-1 h-4 w-4 rounded border-slate-300 text-blue-700"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2 text-xs">
                                <span className="font-mono font-semibold text-slate-700">
                                  {tc.id}
                                </span>
                                <span className="text-slate-300">·</span>
                                <span className="font-medium text-slate-700">
                                  {CATEGORY_META[tc.category].shortLabel}
                                </span>
                                <span className="text-slate-300">·</span>
                                <span className="font-mono text-slate-600">{tc.priority}</span>
                                <span className="text-slate-300">·</span>
                                <span className="font-mono text-slate-500">
                                  {tc.requirementIds.join(', ')}
                                </span>
                              </div>
                              <h4 className="mt-1 text-sm font-semibold text-slate-900">
                                {tc.title}
                              </h4>
                              {tc.testData && (
                                <p className="mt-1 font-mono text-[11px] text-slate-600">
                                  Data: {tc.testData}
                                </p>
                              )}
                              <div className="mt-2 grid grid-cols-1 gap-3 lg:grid-cols-2 text-xs">
                                <div>
                                  <div className="text-[11px] font-semibold text-slate-500">
                                    Steps
                                  </div>
                                  <ol className="mt-1 list-decimal pl-4 space-y-0.5 text-slate-700">
                                    {tc.steps.map((s, i) => (
                                      <li key={i}>{s}</li>
                                    ))}
                                  </ol>
                                </div>
                                <div>
                                  <div className="text-[11px] font-semibold text-slate-500">
                                    Expected Results
                                  </div>
                                  <ul className="mt-1 list-disc pl-4 space-y-0.5 text-slate-700">
                                    {tc.expectedResults.map((er, i) => (
                                      <li key={i}>{er}</li>
                                    ))}
                                  </ul>
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {reviewTab === 'data' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900">
                        {reviewPackage.syncedTestData.title}
                      </h4>
                      <p className="text-xs text-slate-500">
                        {reviewPackage.syncedTestData.summary}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        triggerFileDownload(
                          `${(flowName || 'exploration-data').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.${reviewPackage.syncedTestData.format}`,
                          editedDataOutput,
                          'application/json;charset=utf-8',
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Download {reviewPackage.syncedTestData.format.toUpperCase()}</span>
                    </button>
                  </div>

                  <textarea
                    rows={10}
                    value={editedDataOutput}
                    onChange={(e) => setEditedDataOutput(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100 focus:border-blue-600 focus:outline-none"
                  />

                  {reviewPackage.syncedTestData.qaNotes.length > 0 && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
                      <div className="text-xs font-semibold text-slate-800">
                        Dataset Coverage Notes
                      </div>
                      <ul className="mt-1.5 space-y-1 text-xs text-slate-600">
                        {reviewPackage.syncedTestData.qaNotes.map((note, idx) => (
                          <li key={idx}>· {note}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {reviewTab === 'automation' && (
                <div className="space-y-5">
                  {reviewPackage.capturedLocatorSummary.length > 0 && (
                    <div className="overflow-x-auto rounded-lg border border-slate-200">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-500">
                          <tr>
                            <th className="px-3 py-2 font-medium">UI Control</th>
                            <th className="px-3 py-2 font-medium">Primary Locator</th>
                            <th className="px-3 py-2 font-medium">Fallback Selectors</th>
                            <th className="px-3 py-2 font-medium">Linked Cases</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {reviewPackage.capturedLocatorSummary.map((loc, idx) => (
                            <tr key={idx}>
                              <td className="px-3 py-2 font-medium text-slate-900">{loc.label}</td>
                              <td className="px-3 py-2 font-mono text-[11px] text-blue-800">
                                {loc.selector}
                              </td>
                              <td className="px-3 py-2 font-mono text-[11px] text-slate-500">
                                {loc.fallbackSelectors.join(', ') || '—'}
                              </td>
                              <td className="px-3 py-2 font-mono text-[11px] text-slate-700">
                                {loc.usedInCaseIds.join(', ') || '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs">
                        <button
                          type="button"
                          onClick={() => setSelectedCodeView('spec')}
                          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium ${
                            selectedCodeView === 'spec'
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <FileCode2 className="h-3.5 w-3.5" />
                          <span className="font-mono">{reviewPackage.specFilePath}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedCodeView('page-object')}
                          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium ${
                            selectedCodeView === 'page-object'
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <Code2 className="h-3.5 w-3.5" />
                          <span className="font-mono">{reviewPackage.pageObjectFilePath}</span>
                        </button>
                      </div>
                      <span className="font-mono text-[11px] text-slate-500">
                        {AUTOMATION_FRAMEWORK_META[workspace.framework].label}
                      </span>
                    </div>

                    <pre className="max-h-80 overflow-auto rounded-lg bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100">
                      <code>
                        {selectedCodeView === 'spec'
                          ? reviewPackage.specCode
                          : reviewPackage.pageObjectCode}
                      </code>
                    </pre>
                  </div>
                </div>
              )}
            </div>
          </section>
        )}

        {/* Submit Row (mirrors Tab 1 bottom submit bar) */}
        <div className="flex flex-wrap items-center justify-between gap-4 pt-4 border-t border-slate-200">
          <div className="text-xs text-slate-500 tabular-nums">
            {isSynthesizing ? (
              <span className="text-slate-700 font-medium">
                {steps.length > 0
                  ? `Synthesizing Manual Test Cases, Synced Test Data, and Automation Specs from ${steps.length} captured ${steps.length === 1 ? 'step' : 'steps'}...`
                  : 'Inspecting target URL and synthesizing Manual Test Cases, Synced Test Data, and Automation Specs...'}
              </span>
            ) : steps.length > 0 ? (
              <span>
                {steps.length} {steps.length === 1 ? 'step' : 'steps'} captured · Syncs Generated
                Test Cases, Test Data &amp; Automation Studio under {project.name}
              </span>
            ) : canGenerateSuite ? (
              <span>
                Ready to generate from Target URL &amp; Exploration Goal (0 steps needed) · Syncs
                Generated Test Cases, Test Data &amp; Automation Studio
              </span>
            ) : (
              <span>
                Enter a Target Website URL, Exploration Goal, or capture steps to generate
              </span>
            )}
          </div>

          <div className="flex items-center gap-3">
            {onCancel && !isSynthesizing && (
              <button
                type="button"
                onClick={onCancel}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                Back to Test Cases
              </button>
            )}
            <button
              type="button"
              disabled={isSynthesizing || !canGenerateSuite}
              onClick={handleSynthesizeExploration}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 whitespace-nowrap shrink-0"
            >
              {isSynthesizing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Generating Synced Package...</span>
                </>
              ) : (
                <>
                  <span>Explore &amp; Generate Test Cases</span>
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

import type { AutomationRunRecord, ProjectAutomationWorkspace, ProjectEnvironmentConfig, QAProject } from '../types/qa';
import { AUTOMATION_FRAMEWORK_META } from '../types/qa';

export function sanitizeRelativeFilePath(rawPath: string): string | null {
  const normalized = rawPath.replace(/\\/g, '/').trim().replace(/^\/+/, '');
  if (!normalized || normalized.includes('\0') || /^[a-zA-Z]:/.test(normalized)) {
    return null;
  }
  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0 || segments.some((seg) => seg === '.' || seg === '..')) {
    return null;
  }
  return segments.join('/');
}

export function buildSafeVsCodeUri(localProjectPath: string, relativeFilePath?: string): string | null {
  const cleanedBase = localProjectPath
    .trim()
    .replace(/[\r\n\0]/g, '')
    .replace(/\\/g, '/')
    .replace(/\/+$/, '');

  if (!cleanedBase || /^(javascript|data|vbscript):/i.test(cleanedBase)) {
    return null;
  }

  let fullPath = cleanedBase;
  if (relativeFilePath) {
    const safeRel = sanitizeRelativeFilePath(relativeFilePath);
    if (safeRel) {
      fullPath = `${cleanedBase}/${safeRel}`;
    }
  }

  // Ensure leading slash for vscode://file/ URI on both macOS/Linux (/Users/...) and Windows (/C:/...)
  const uriPath = fullPath.startsWith('/') ? fullPath : `/${fullPath}`;
  return `vscode://file${encodeURI(uriPath)}`;
}

export interface PracticeSitePreset {
  id: string;
  label: string;
  baseUrl: string;
  apiBaseUrl: string;
  notes: string;
}

export const PRACTICE_SITE_PRESETS: PracticeSitePreset[] = [
  {
    id: 'rsa-eventhub',
    label: 'Rahul Shetty — EventHub Login',
    baseUrl: 'https://eventhub.rahulshettyacademy.com/login',
    apiBaseUrl: 'https://eventhub.rahulshettyacademy.com/api',
    notes: 'EventHub authentication, booking, and event management practice app',
  },
  {
    id: 'rsa-client',
    label: 'Rahul Shetty — E-Commerce Shop',
    baseUrl: 'https://rahulshettyacademy.com/client',
    apiBaseUrl: 'https://rahulshettyacademy.com/api/ecom',
    notes: 'End-to-end e-commerce login, cart, checkout, and order tracking practice site',
  },
  {
    id: 'rsa-login-practice',
    label: 'Rahul Shetty — Login & Shop Practice',
    baseUrl: 'https://rahulshettyacademy.com/loginpagePractise/',
    apiBaseUrl: 'https://rahulshettyacademy.com/api',
    notes: 'Role-based login form with alerts, dropdowns, and checkout flow',
  },
  {
    id: 'rsa-automation-practice',
    label: 'Rahul Shetty — UI Controls Practice',
    baseUrl: 'https://rahulshettyacademy.com/AutomationPractice/',
    apiBaseUrl: 'https://rahulshettyacademy.com/api',
    notes: 'Radio buttons, autosuggest, checkboxes, tabs, alerts, web tables, and iframes',
  },
  {
    id: 'rsa-angular-practice',
    label: 'Rahul Shetty — Angular ProtoCommerce',
    baseUrl: 'https://rahulshettyacademy.com/angularpractice/',
    apiBaseUrl: 'https://rahulshettyacademy.com/api',
    notes: 'Angular registration form validation and ProtoCommerce store',
  },
  {
    id: 'rsa-greenkart',
    label: 'Rahul Shetty — GreenKart Grocery',
    baseUrl: 'https://rahulshettyacademy.com/seleniumPractise/#/',
    apiBaseUrl: 'https://rahulshettyacademy.com/api',
    notes: 'Search, cart quantity updates, promo codes, and checkout workflow',
  },
];

export function createDefaultDemoEnvironment(): ProjectEnvironmentConfig {
  const defaultPreset = PRACTICE_SITE_PRESETS[0];
  return {
    id: 'env-demo',
    name: 'Demo',
    baseUrl: defaultPreset.baseUrl,
    apiBaseUrl: defaultPreset.apiBaseUrl,
    browser: 'Chromium',
    viewport: '1440x900',
    headless: false,
    notes: `${defaultPreset.label} — configurable per project`,
  };
}

export function createInitialAutomationWorkspace(project: QAProject): ProjectAutomationWorkspace {
  return {
    framework: 'playwright-ts',
    architecture: 'pom',
    localProjectPath: `~/testweave-projects/${project.key.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'app'}-automation`,
    autoSelfHeal: true,
    activeEnvironmentId: '',
    environments: [],
    files: [],
    recordedFlows: [],
    runs: [],
    healEvents: [],
    updatedAt: new Date().toISOString(),
  };
}

export function exportAutomationRunToCsv(
  project: QAProject,
  run: AutomationRunRecord,
): string {
  const escape = (val: string) => {
    const s = val.replace(/\r\n/g, '\n');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const headers = [
    'Project',
    'Run ID',
    'Run Name',
    'Framework',
    'Environment',
    'Base URL',
    'Browser',
    'Viewport',
    'Build',
    'Self-Healing',
    'Test Case ID',
    'Scenario',
    'Module',
    'Spec File',
    'Status',
    'Duration (ms)',
    'Error / Heal Details',
  ];

  const rows = run.results.map((r) =>
    [
      `${project.key} - ${project.name}`,
      run.id,
      run.name,
      AUTOMATION_FRAMEWORK_META[run.framework]?.label ?? run.framework,
      run.environmentName,
      run.baseUrl,
      run.browser,
      run.viewport,
      run.buildVersion,
      run.selfHealingEnabled ? 'Enabled' : 'Disabled',
      r.testCaseId,
      r.title,
      r.moduleName,
      r.filePath,
      r.status,
      String(r.durationMs),
      r.errorMessage || (r.status === 'Healed' ? 'Auto-healed locator during execution' : ''),
    ].map(escape),
  );

  return [headers.map(escape).join(','), ...rows.map((r) => r.join(','))].join('\n');
}

export function applyProjectEnvironmentSeed(
  workspace: ProjectAutomationWorkspace,
  seed?: {
    devUrl?: string;
    qaUrl?: string;
    liveUrl?: string;
    liveSafeMode?: boolean;
    customEnvironments?: Array<{ id: string; name: string; url: string }>;
  },
  projectKey?: string,
): ProjectAutomationWorkspace {
  if (!seed) return workspace;
  const now = new Date().toISOString();
  let nextEnvs: ProjectEnvironmentConfig[] = [...workspace.environments];

  const upsertEnv = (
    name: ProjectEnvironmentConfig['name'],
    baseUrl: string,
    opts: { id: string; safeMode?: boolean; notes: string; headless?: boolean },
  ): string => {
    const cleanUrl = baseUrl.trim().replace(/\/$/, '');
    const apiBaseUrl = `${cleanUrl}/api`;
    const idx = nextEnvs.findIndex(
      (e) =>
        e.id === opts.id ||
        e.name.toLowerCase() === name.toLowerCase() ||
        (name === 'Live' && e.name === 'Production'),
    );
    if (idx >= 0) {
      nextEnvs[idx] = {
        ...nextEnvs[idx],
        name,
        baseUrl: cleanUrl,
        apiBaseUrl,
        configuredAtProjectLevel: true,
        ...(typeof opts.safeMode === 'boolean' ? { safeMode: opts.safeMode } : {}),
        notes: opts.notes,
      };
      return nextEnvs[idx].id;
    }
    const created: ProjectEnvironmentConfig = {
      id: opts.id,
      name,
      baseUrl: cleanUrl,
      apiBaseUrl,
      browser: 'Chromium',
      viewport: '1440x900',
      headless: opts.headless ?? true,
      configuredAtProjectLevel: true,
      ...(typeof opts.safeMode === 'boolean' ? { safeMode: opts.safeMode } : {}),
      notes: opts.notes,
    };
    // Insert right after Demo (or at start if no Demo)
    const demoIdx = nextEnvs.findIndex((e) => e.name === 'Demo');
    if (demoIdx >= 0) {
      nextEnvs.splice(demoIdx + 1, 0, created);
    } else {
      nextEnvs.unshift(created);
    }
    return created.id;
  };

  let devId: string | null = null;
  let qaId: string | null = null;
  let liveId: string | null = null;
  let firstCustomId: string | null = null;

  if (seed.liveUrl?.trim()) {
    liveId = upsertEnv('Live', seed.liveUrl, {
      id: 'env-live',
      safeMode: seed.liveSafeMode ?? true,
      notes:
        (seed.liveSafeMode ?? true)
          ? 'Production — Safe mode (read-only / smoke tests only)'
          : 'Production live target',
      headless: true,
    });
  } else {
    nextEnvs = nextEnvs.filter((e) => e.id !== 'env-live' && e.name !== 'Live');
  }

  if (seed.devUrl?.trim()) {
    devId = upsertEnv('Dev', seed.devUrl, {
      id: 'env-dev',
      notes: 'Development target configured during project setup',
      headless: false,
    });
  } else {
    nextEnvs = nextEnvs.filter((e) => e.id !== 'env-dev' && e.name !== 'Dev');
  }

  // Upsert custom environments (and remove previously project-configured custom ones deleted by user)
  const incomingCustom = (seed.customEnvironments ?? []).filter(
    (c) => c.name.trim() && c.url.trim(),
  );
  const incomingCustomIds = new Set(incomingCustom.map((c) => c.id));
  const incomingCustomNames = new Set(incomingCustom.map((c) => c.name.trim().toLowerCase()));

  if (seed.customEnvironments !== undefined) {
    nextEnvs = nextEnvs.filter((e) => {
      if (!e.configuredAtProjectLevel) return true;
      if (e.id === 'env-dev' || e.name === 'Dev') return true;
      if (e.id === 'env-live' || e.name === 'Live' || e.name === 'Production') return true;
      return incomingCustomIds.has(e.id) || incomingCustomNames.has(e.name.trim().toLowerCase());
    });
  }

  for (const custom of incomingCustom) {
    const cleanName = custom.name.trim();
    const isQa = cleanName.toLowerCase() === 'qa';
    const createdId = upsertEnv(cleanName, custom.url, {
      id: isQa ? 'env-qa' : custom.id,
      notes: `Custom environment (${cleanName}) configured at project level`,
      headless: true,
    });
    if (!firstCustomId) firstCustomId = createdId;
    if (isQa) qaId = createdId;
  }

  if (seed.qaUrl?.trim()) {
    qaId = upsertEnv('QA', seed.qaUrl, {
      id: 'env-qa',
      notes: 'Primary QA execution environment',
      headless: true,
    });
  } else if (!incomingCustomNames.has('qa')) {
    nextEnvs = nextEnvs.filter((e) => e.id !== 'env-qa' && e.name !== 'QA');
  }

  // Strip any unconfigured auto-seeded placeholders (Demo, *.example.com, Local)
  // so Automation Studio matches Project Environments strictly.
  nextEnvs = nextEnvs.filter((e) => {
    const lower = e.name.trim().toLowerCase();
    if (lower === 'dev' && seed.devUrl?.trim()) return true;
    if ((lower === 'live' || lower === 'production') && seed.liveUrl?.trim()) return true;
    if (lower === 'qa' && (seed.qaUrl?.trim() || incomingCustomNames.has('qa'))) return true;
    if (incomingCustomIds.has(e.id) || incomingCustomNames.has(lower)) return true;
    return false;
  });

  // Prefer Dev -> first custom/QA -> Live -> existing active
  const currentStillExists = nextEnvs.some((e) => e.id === workspace.activeEnvironmentId);
  const nextActiveId =
    qaId ??
    firstCustomId ??
    devId ??
    liveId ??
    (currentStillExists ? workspace.activeEnvironmentId : nextEnvs[0]?.id ?? '');

  return {
    ...workspace,
    activeEnvironmentId: nextActiveId,
    environments: nextEnvs,
    updatedAt: now,
  };
}

/**
 * Derives the canonical project.environmentUrls object from
 * automationWorkspace.environments so edits made in Automation Studio stay
 * 100% synced back to Edit QA Project, Explore System, Sidebar, and runners.
 */
export function deriveEnvironmentUrlsFromWorkspace(
  environments: ProjectEnvironmentConfig[],
  previous?: QAProject['environmentUrls'],
): NonNullable<QAProject['environmentUrls']> {
  let devUrl: string | undefined;
  let qaUrl: string | undefined;
  let liveUrl: string | undefined;
  let liveSafeMode = previous?.liveSafeMode ?? true;
  const customEnvironments: Array<{ id: string; name: string; url: string }> = [];

  for (const env of environments) {
    const name = env.name.trim();
    const url = env.baseUrl.trim().replace(/\/$/, '');
    if (!name || !url) continue;
    const lower = name.toLowerCase();
    if (lower === 'dev') {
      devUrl = url;
    } else if (lower === 'live' || lower === 'production') {
      liveUrl = url;
      if (typeof env.safeMode === 'boolean') liveSafeMode = env.safeMode;
    } else {
      if (lower === 'qa') qaUrl = url;
      customEnvironments.push({ id: env.id, name, url });
    }
  }

  return {
    ...(devUrl ? { devUrl } : {}),
    ...(qaUrl ? { qaUrl } : {}),
    ...(liveUrl ? { liveUrl } : {}),
    liveSafeMode,
    customEnvironments,
  };
}

/**
 * Returns only environments explicitly configured at the project level (Dev, QA, Live),
 * excluding auto-seeded Demo practice sites or placeholder *.example.com defaults.
 */
export function getProjectConfiguredEnvironments(project: QAProject): ProjectEnvironmentConfig[] {
  const wsEnvs = project.automationWorkspace?.environments ?? [];
  const urls = project.environmentUrls;

  // Authoritative project-level environmentUrls record when present
  if (urls !== undefined) {
    const ordered: ProjectEnvironmentConfig[] = [];

    const addFromSeed = (
      name: 'QA' | 'Dev' | 'Live',
      id: string,
      rawUrl?: string,
      safeMode?: boolean,
    ) => {
      const cleanUrl = rawUrl?.trim().replace(/\/$/, '');
      if (!cleanUrl) return;
      const existing = wsEnvs.find((e) => e.id === id || e.name === name);
      ordered.push({
        id: existing?.id ?? id,
        name,
        baseUrl: cleanUrl,
        apiBaseUrl: existing?.apiBaseUrl || `${cleanUrl}/api`,
        browser: existing?.browser ?? 'Chromium',
        viewport: existing?.viewport ?? '1440x900',
        headless: existing?.headless ?? name !== 'Dev',
        safeMode: name === 'Live' ? (safeMode ?? existing?.safeMode ?? true) : existing?.safeMode,
        configuredAtProjectLevel: true,
        notes: existing?.notes,
      });
    };

    // Order: Dev -> Live -> Custom environments (plus legacy QA when set)
    addFromSeed('Dev', 'env-dev', urls.devUrl);
    addFromSeed('Live', 'env-live', urls.liveUrl, urls.liveSafeMode);
    if (urls.qaUrl) {
      addFromSeed('QA', 'env-qa', urls.qaUrl);
    }

    for (const custom of urls.customEnvironments ?? []) {
      const cleanName = custom.name.trim();
      const cleanUrl = custom.url.trim().replace(/\/$/, '');
      if (!cleanName || !cleanUrl) continue;
      if (
        ordered.some(
          (o) =>
            o.id === custom.id || o.name.toLowerCase() === cleanName.toLowerCase(),
        )
      ) {
        continue;
      }
      const existing = wsEnvs.find(
        (e) => e.id === custom.id || e.name.toLowerCase() === cleanName.toLowerCase(),
      );
      ordered.push({
        id: existing?.id ?? custom.id,
        name: cleanName,
        baseUrl: cleanUrl,
        apiBaseUrl: existing?.apiBaseUrl || `${cleanUrl}/api`,
        browser: existing?.browser ?? 'Chromium',
        viewport: existing?.viewport ?? '1440x900',
        headless: existing?.headless ?? true,
        configuredAtProjectLevel: true,
        notes: existing?.notes,
      });
    }

    // Include any additional explicitly project-configured environments
    for (const env of wsEnvs) {
      if (
        env.configuredAtProjectLevel &&
        env.baseUrl.trim() &&
        !ordered.some((o) => o.id === env.id || o.name === env.name)
      ) {
        ordered.push(env);
      }
    }

    return ordered;
  }

  // Backward-compatibility for projects created before project.environmentUrls existed
  const legacy: ProjectEnvironmentConfig[] = [];
  for (const env of wsEnvs) {
    const cleanUrl = env.baseUrl.trim();
    if (!cleanUrl) continue;
    const isLegacyConfigured =
      env.configuredAtProjectLevel === true ||
      env.name === 'Dev' ||
      env.name === 'Live' ||
      (env.name === 'QA' && !cleanUrl.includes('.example.com'));
    if (isLegacyConfigured) {
      legacy.push(env);
    }
  }

  const rank: Record<string, number> = { QA: 0, Dev: 1, Live: 2 };
  return legacy.sort((a, b) => (rank[a.name] ?? 9) - (rank[b.name] ?? 9));
}

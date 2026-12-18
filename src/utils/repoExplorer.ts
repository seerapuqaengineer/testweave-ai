export interface RepoFileDigest {
  path: string;
  category: 'route' | 'ui-form' | 'validation' | 'api' | 'config' | 'other';
  content: string;
  extractedTestIds: string[];
  extractedRoutes: string[];
}

export interface LocalRepoScanResult {
  repoLabel: string;
  totalFilesVisited: number;
  selectedFiles: RepoFileDigest[];
  skippedSensitiveCount: number;
}

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.vercel',
  '.cache',
  'dist',
  'build',
  'out',
  'coverage',
  'vendor',
  '__pycache__',
  '.venv',
  'venv',
  'target',
  '.idea',
  '.vscode',
]);

const SENSITIVE_FILENAME_RE =
  /(^\.env(\.|$)|\.pem$|\.key$|\.p12$|\.pfx$|\.jks$|\.keystore$|id_rsa|id_ed25519|secrets?\.(json|ya?ml|ts|js|env)$|credentials?\.(json|ya?ml)$|service[-_]?account.*\.json$)/i;

const ALLOWED_EXT_RE = /\.(tsx?|jsx?|vue|svelte|html|py|rb|go|java|kt|cs|php|ya?ml|json|graphql|gql|prisma)$/i;

const LOCKFILE_RE = /(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|composer\.lock|Cargo\.lock|poetry\.lock)$/i;

const MAX_FILE_BYTES = 120_000;
const MAX_SNIPPET_CHARS = 1_800;
const MAX_SELECTED_FILES = 26;
const MAX_TOTAL_CHARS = 28_000;

export function redactPotentialSecrets(raw: string): string {
  return raw
    .replace(/(api[_-]?key|secret|token|password|passwd|private[_-]?key)\s*[:=]\s*['"`][^'"`\n]{6,}['"`]/gi, '$1: "[REDACTED]"')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_GOOGLE_KEY]')
    .replace(/gh[pousr]_[0-9A-Za-z_]{20,}/g, '[REDACTED_GITHUB_TOKEN]')
    .replace(/sk-[0-9A-Za-z_-]{20,}/g, '[REDACTED_SECRET_KEY]')
    .replace(/-----BEGIN [A-Z ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z ]+PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]');
}

export function classifyAndScoreRepoFile(
  filePath: string,
): { score: number; category: RepoFileDigest['category'] } {
  const lower = filePath.toLowerCase();
  if (LOCKFILE_RE.test(lower) || SENSITIVE_FILENAME_RE.test(lower.split('/').pop() || '')) {
    return { score: -1, category: 'other' };
  }
  if (!ALLOWED_EXT_RE.test(lower)) {
    return { score: -1, category: 'other' };
  }
  // Ignore unit test files / storybook / mocks unless nothing else matches
  if (/\.(spec|test|stories)\.[jt]sx?$/.test(lower) || lower.includes('__mocks__')) {
    return { score: 1, category: 'other' };
  }

  let score = 2;
  let category: RepoFileDigest['category'] = 'other';

  if (/(route|router|app\.tsx|app\.jsx|layout\.tsx|page\.tsx|pages\/|app\/.*\/page\.)/i.test(lower)) {
    score += 12;
    category = 'route';
  }
  if (/(schema|validat|zod|yup|joi|rules|form|register|checkout|login|auth|signup|modal|dialog)/i.test(lower)) {
    score += 11;
    category = /(schema|validat|zod|yup|joi|rules)/i.test(lower) ? 'validation' : 'ui-form';
  }
  if (/(api\/|controller|endpoint|handler|server\.ts|server\.js|openapi|swagger|graphql|\.prisma)/i.test(lower)) {
    score += 10;
    category = 'api';
  }
  if (/(components\/|views\/|screens\/|features\/|modules\/)/i.test(lower)) {
    score += 5;
    if (category === 'other') category = 'ui-form';
  }
  if (lower === 'package.json') {
    score += 8;
    category = 'config';
  }

  return { score, category };
}

export function extractDeterministicSignals(content: string): {
  extractedTestIds: string[];
  extractedRoutes: string[];
} {
  const testIds = new Set<string>();
  const routes = new Set<string>();

  const testIdRegex = /data-(?:testid|cy|test)=["'`]([^"'`\s]{2,80})["'`]/g;
  let m: RegExpExecArray | null;
  while ((m = testIdRegex.exec(content)) !== null && testIds.size < 25) {
    testIds.add(m[1]);
  }

  const routeRegex = /(?:path|to|href)\s*[:=]\s*["'`](\/[a-zA-Z0-9_/:.-]{1,80})["'`]/g;
  while ((m = routeRegex.exec(content)) !== null && routes.size < 25) {
    const r = m[1];
    if (!/\.(png|jpg|jpeg|svg|css|js|ico|woff2?)$/i.test(r)) {
      routes.add(r);
    }
  }

  const apiRouteRegex = /\.(get|post|put|patch|delete)\(\s*["'`](\/api\/[^"'`]{1,90})["'`]/gi;
  while ((m = apiRouteRegex.exec(content)) !== null && routes.size < 30) {
    routes.add(`${m[1].toUpperCase()} ${m[2]}`);
  }

  return {
    extractedTestIds: Array.from(testIds),
    extractedRoutes: Array.from(routes),
  };
}

interface FsFileHandleLike {
  kind: 'file';
  name: string;
  getFile: () => Promise<File>;
}

interface FsDirHandleLike {
  kind: 'directory';
  name: string;
  values: () => AsyncIterable<FsFileHandleLike | FsDirHandleLike>;
}

export function isLocalDirectoryPickerSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function'
  );
}

export async function pickAndScanLocalGitRepo(): Promise<LocalRepoScanResult> {
  const picker = (
    window as unknown as {
      showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FsDirHandleLike>;
    }
  ).showDirectoryPicker;

  if (!picker) {
    throw new Error(
      'Your browser does not support direct local folder scanning. Use Chrome or Edge, or use the GitHub URL / Local Indexer Script tab.',
    );
  }

  const rootHandle = await picker({ mode: 'read' });
  const candidates: Array<{
    path: string;
    score: number;
    category: RepoFileDigest['category'];
    handle: FsFileHandleLike;
  }> = [];

  let totalFilesVisited = 0;
  let skippedSensitiveCount = 0;

  async function walk(dir: FsDirHandleLike, prefix: string, depth: number) {
    if (depth > 6 || totalFilesVisited > 1500) return;
    for await (const entry of dir.values()) {
      if (totalFilesVisited > 1500) break;
      if (entry.kind === 'directory') {
        if (IGNORED_DIRS.has(entry.name) || entry.name.startsWith('.')) {
          continue;
        }
        await walk(entry, prefix ? `${prefix}/${entry.name}` : entry.name, depth + 1);
      } else {
        totalFilesVisited += 1;
        const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (SENSITIVE_FILENAME_RE.test(entry.name)) {
          skippedSensitiveCount += 1;
          continue;
        }
        const { score, category } = classifyAndScoreRepoFile(relPath);
        if (score > 0) {
          candidates.push({ path: relPath, score, category, handle: entry });
        }
      }
    }
  }

  await walk(rootHandle, '', 0);

  candidates.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
  const selectedFiles: RepoFileDigest[] = [];
  let totalChars = 0;

  for (const item of candidates) {
    if (selectedFiles.length >= MAX_SELECTED_FILES || totalChars >= MAX_TOTAL_CHARS) {
      break;
    }
    try {
      const file = await item.handle.getFile();
      if (file.size > MAX_FILE_BYTES) continue;
      const rawText = await file.text();
      const redacted = redactPotentialSecrets(rawText);
      const signals = extractDeterministicSignals(redacted);
      const remaining = MAX_TOTAL_CHARS - totalChars;
      const clipped = redacted.slice(0, Math.min(MAX_SNIPPET_CHARS, remaining));
      if (!clipped.trim()) continue;
      totalChars += clipped.length;
      selectedFiles.push({
        path: item.path,
        category: item.category,
        content: clipped,
        extractedTestIds: signals.extractedTestIds,
        extractedRoutes: signals.extractedRoutes,
      });
    } catch {
      // Skip unreadable files cleanly
    }
  }

  return {
    repoLabel: rootHandle.name || 'Local Git Repository',
    totalFilesVisited,
    selectedFiles,
    skippedSensitiveCount,
  };
}

export function buildLocalRepoIndexerScript(projectKey: string): string {
  const safeKey = projectKey.toLowerCase().replace(/[^a-z0-9]/g, '') || 'qa';
  return `#!/usr/bin/env node
// Run inside your local Git repository root:
//   node ${safeKey}-scan-repo-for-qa.mjs
// Produces a secret-redacted qa-repo-index.json ready to upload into Explore System -> Connect Git Repo.
import fs from 'fs';
import path from 'path';

const IGNORED_DIRS = new Set(['node_modules','.git','.next','.nuxt','dist','build','out','coverage','vendor','__pycache__','.venv','venv','target']);
const SENSITIVE_RE = /(^\\.env(\\.|$)|\\.pem$|\\.key$|\\.p12$|\\.pfx$|id_rsa|secrets?\\.(json|ya?ml|ts|js|env)$|credentials?\\.(json|ya?ml)$)/i;
const ALLOWED_EXT_RE = /\\.(tsx?|jsx?|vue|svelte|html|py|rb|go|java|kt|cs|php|ya?ml|json|graphql|gql|prisma)$/i;
const LOCKFILE_RE = /(package-lock\\.json|yarn\\.lock|pnpm-lock\\.yaml|bun\\.lockb?)$/i;

function redact(text) {
  return text
    .replace(/(api[_-]?key|secret|token|password|private[_-]?key)\\s*[:=]\\s*['"\`][^'"\`\\n]{6,}['"\`]/gi, '$1: "[REDACTED]"')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_GOOGLE_KEY]')
    .replace(/gh[pousr]_[0-9A-Za-z_]{20,}/g, '[REDACTED_GITHUB_TOKEN]')
    .replace(/sk-[0-9A-Za-z_-]{20,}/g, '[REDACTED_SECRET_KEY]');
}

function scoreFile(rel) {
  const lower = rel.toLowerCase();
  if (LOCKFILE_RE.test(lower) || !ALLOWED_EXT_RE.test(lower)) return { score: -1, category: 'other' };
  let score = 2;
  let category = 'other';
  if (/(route|router|app\\.tsx|page\\.tsx|pages\\/|app\\/.*\\/page\\.)/i.test(lower)) { score += 12; category = 'route'; }
  if (/(schema|validat|zod|yup|joi|form|register|checkout|login|auth|modal)/i.test(lower)) { score += 11; category = /(schema|validat|zod|yup|joi)/i.test(lower) ? 'validation' : 'ui-form'; }
  if (/(api\\/|controller|endpoint|handler|server\\.ts|openapi|swagger|graphql)/i.test(lower)) { score += 10; category = 'api'; }
  if (/(components\\/|views\\/|screens\\/|features\\/)/i.test(lower)) { score += 5; if (category === 'other') category = 'ui-form'; }
  return { score, category };
}

const root = process.cwd();
const candidates = [];
let visited = 0;

function walk(dir, relPrefix, depth) {
  if (depth > 6 || visited > 1500) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
      walk(path.join(dir, entry.name), relPrefix ? relPrefix + '/' + entry.name : entry.name, depth + 1);
    } else {
      visited += 1;
      if (SENSITIVE_RE.test(entry.name)) continue;
      const rel = relPrefix ? relPrefix + '/' + entry.name : entry.name;
      const meta = scoreFile(rel);
      if (meta.score > 0) candidates.push({ rel, full: path.join(dir, entry.name), ...meta });
    }
  }
}

walk(root, '', 0);
candidates.sort((a, b) => b.score - a.score || a.rel.localeCompare(b.rel));

const files = [];
let totalChars = 0;
for (const c of candidates) {
  if (files.length >= 26 || totalChars >= 28000) break;
  const stat = fs.statSync(c.full);
  if (stat.size > 120000) continue;
  const content = redact(fs.readFileSync(c.full, 'utf8')).slice(0, 1800);
  totalChars += content.length;
  files.push({ path: c.rel, category: c.category, content, extractedTestIds: [], extractedRoutes: [] });
}

const outPath = path.join(root, 'qa-repo-index.json');
fs.writeFileSync(outPath, JSON.stringify({
  repoLabel: path.basename(root),
  scannedAt: new Date().toISOString(),
  totalFilesVisited: visited,
  files,
}, null, 2), 'utf8');

console.log('\\nCreated secret-redacted QA repo index:', outPath, '(' + files.length + ' high-signal files)');
console.log('Upload qa-repo-index.json inside Explore System -> Connect Git Repo.\\n');
`;
}

export function parseUploadedRepoIndex(rawJson: string): LocalRepoScanResult {
  const parsed = JSON.parse(rawJson) as {
    repoLabel?: string;
    totalFilesVisited?: number;
    files?: Array<Partial<RepoFileDigest>>;
  };
  if (!parsed || !Array.isArray(parsed.files) || parsed.files.length === 0) {
    throw new Error('Invalid qa-repo-index.json file. Expected a non-empty "files" array.');
  }
  const selectedFiles: RepoFileDigest[] = parsed.files
    .slice(0, MAX_SELECTED_FILES)
    .filter((f) => typeof f.path === 'string' && typeof f.content === 'string')
    .map((f) => {
      const redacted = redactPotentialSecrets(String(f.content || '').slice(0, MAX_SNIPPET_CHARS));
      const signals = extractDeterministicSignals(redacted);
      return {
        path: String(f.path),
        category:
          f.category === 'route' ||
          f.category === 'ui-form' ||
          f.category === 'validation' ||
          f.category === 'api' ||
          f.category === 'config'
            ? f.category
            : 'other',
        content: redacted,
        extractedTestIds:
          Array.isArray(f.extractedTestIds) && f.extractedTestIds.length > 0
            ? f.extractedTestIds.map(String)
            : signals.extractedTestIds,
        extractedRoutes:
          Array.isArray(f.extractedRoutes) && f.extractedRoutes.length > 0
            ? f.extractedRoutes.map(String)
            : signals.extractedRoutes,
      };
    });

  return {
    repoLabel: String(parsed.repoLabel || 'Uploaded Repository Index').slice(0, 100),
    totalFilesVisited: Number(parsed.totalFilesVisited) || selectedFiles.length,
    selectedFiles,
    skippedSensitiveCount: 0,
  };
}

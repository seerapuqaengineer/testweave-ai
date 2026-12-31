import dotenv from 'dotenv';
dotenv.config({ path: ['.env.local', '.env'] });
import { spawn } from 'child_process';
import crypto from 'crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import http from 'http';
import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { registerAgenticQaRoutes } from './server/agenticQaEngine.ts';
import { registerQaBrowserRoutes } from './server/qaBrowserSession.ts';
import { registerLocalWorkspaceRoutes } from './server/localWorkspaceStore.ts';
import { environmentForTests, onlyFromThisComputer, requireLogin, requireLoginOrThisComputer } from './server/requestAccess.ts';
import { buildGitHubActionsWorkflow, buildZipArchive } from './server/playwrightBridge.ts';
import {
  parseJUnitXmlReport,
  parsePlaywrightJsonReport,
  parseTrxXmlReport,
  readLocalFrameworkReport,
} from './server/reportParsers.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const MODEL_NAME = 'gemini-4-hydrogen';
const FALLBACK_MODEL_NAME = 'gemini-3.5-flash-lite';
const MODEL_COOLDOWN_MS = 90_000;
const modelCooldownUntil = new Map<string, number>();

function getGeminiClient(): GoogleGenAI {
  const rawKey = process.env.GEMINI_API_KEY ?? '';
  const apiKey = rawKey
    .trim()
    .replace(/^["']+|["']+$/g, '')
    .replace(/^Bearer\s+/i, '')
    .trim();

  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please add a valid Gemini API key in Settings > Secrets.',
    );
  }
  return new GoogleGenAI({
    apiKey,
    vertexai: false,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractErrorStatus(err: unknown): number | undefined {
  const e = err as {
    status?: number;
    code?: number;
    error?: { code?: number; status?: number };
    cause?: { status?: number; code?: number };
    message?: string;
  };
  if (typeof e?.status === 'number') return e.status;
  if (typeof e?.code === 'number') return e.code;
  if (typeof e?.error?.code === 'number') return e.error.code;
  if (typeof e?.cause?.status === 'number') return e.cause.status;
  if (typeof e?.message === 'string') {
    try {
      const parsed = JSON.parse(e.message);
      if (typeof parsed?.error?.code === 'number') return parsed.error.code;
    } catch {
      // Non-JSON error message
    }
  }
  return undefined;
}

function isTransientGeminiError(err: unknown): boolean {
  const status = extractErrorStatus(err);
  const message = String((err as { message?: string })?.message || '');
  const causeMsg = String((err as { cause?: { message?: string } })?.cause?.message || '');
  const combined = `${message} ${causeMsg}`;
  return (
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    /\b(429|500|502|503|504)\b|UNAVAILABLE|RESOURCE_EXHAUSTED|DEADLINE_EXCEEDED|high demand|overloaded|temporarily unavailable|ECONNRESET|ETIMEDOUT|fetch failed/i.test(
      combined,
    )
  );
}

function isHighDemandOrRateError(err: unknown): boolean {
  const status = extractErrorStatus(err);
  const message = String((err as { message?: string })?.message || '');
  return (
    status === 503 ||
    status === 429 ||
    /UNAVAILABLE|RESOURCE_EXHAUSTED|high demand|overloaded/i.test(message)
  );
}

function sleepWithJitter(baseMs: number): Promise<void> {
  const jitter = Math.round(baseMs * (0.8 + Math.random() * 0.4));
  return new Promise((resolve) => setTimeout(resolve, jitter));
}

function buildModelRequestParams(
  model: string,
  params: Omit<Parameters<GoogleGenAI['models']['generateContent']>[0], 'model'>,
): Parameters<GoogleGenAI['models']['generateContent']>[0] {
  const rawConfig = (params.config ?? {}) as Record<string, unknown>;
  const isGemini4 = model.startsWith('gemini-4-');

  if (isGemini4) {
    // Strip deprecated sampling params unsupported on Gemini 4 models and default to LOW thinking
    // to keep latency low and reduce 503 high-demand timeouts on structured QA tasks.
    const {
      temperature: _t,
      topP: _tp,
      topK: _tk,
      candidateCount: _cc,
      ...cleanConfig
    } = rawConfig;

    return {
      ...params,
      model,
      config: {
        ...cleanConfig,
        thinkingConfig: (cleanConfig.thinkingConfig as Record<string, unknown> | undefined) ?? {
          thinkingLevel: ThinkingLevel.LOW,
        },
      },
    };
  }

  // For gemini-3.5-flash-lite, omit Gemini 4 thinkingConfig overrides so it uses its fast native default
  const { thinkingConfig: _tc, ...liteConfig } = rawConfig;
  return {
    ...params,
    model,
    config: liteConfig,
  };
}

function getOrderedCandidateModels(): [string, string] {
  const now = Date.now();
  const primaryCooldown = modelCooldownUntil.get(MODEL_NAME) ?? 0;
  const fallbackCooldown = modelCooldownUntil.get(FALLBACK_MODEL_NAME) ?? 0;

  // If primary is currently experiencing high demand (cooling down) and fallback is healthy,
  // route directly to the healthy model first instead of hammering the overloaded one.
  if (primaryCooldown > now && fallbackCooldown <= now) {
    return [FALLBACK_MODEL_NAME, MODEL_NAME];
  }
  return [MODEL_NAME, FALLBACK_MODEL_NAME];
}

async function generateWithFallback(
  ai: GoogleGenAI,
  params: Omit<Parameters<GoogleGenAI['models']['generateContent']>[0], 'model'>,
) {
  const [firstModel, secondModel] = getOrderedCandidateModels();
  // Alternate between both models across 3 escalating backoff rounds (~10s total budget)
  // so transient 503 high-demand spikes fail over immediately and recover cleanly.
  const attemptPlan: Array<{ model: string; waitBeforeMs: number }> = [
    { model: firstModel, waitBeforeMs: 0 },
    { model: secondModel, waitBeforeMs: 500 },
    { model: firstModel, waitBeforeMs: 1600 },
    { model: secondModel, waitBeforeMs: 900 },
    { model: secondModel, waitBeforeMs: 2800 },
    { model: firstModel, waitBeforeMs: 1400 },
  ];

  let lastError: unknown;
  for (const step of attemptPlan) {
    if (step.waitBeforeMs > 0) {
      await sleepWithJitter(step.waitBeforeMs);
    }
    try {
      const result = await ai.models.generateContent(
        buildModelRequestParams(step.model, params),
      );
      // Clear cooldown once the model responds cleanly
      modelCooldownUntil.delete(step.model);
      return result;
    } catch (err: unknown) {
      lastError = err;
      if (!isTransientGeminiError(err)) {
        throw err;
      }
      if (isHighDemandOrRateError(err)) {
        modelCooldownUntil.set(step.model, Date.now() + MODEL_COOLDOWN_MS);
      }
    }
  }

  throw lastError;
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const errorObj = err as { status?: number; message?: string };
  const rawMessage = errorObj?.message || 'Unexpected error while contacting the QA AI Agent.';
  const status = extractErrorStatus(err) || 500;

  let parsedReason = '';
  let parsedService = '';
  let parsedDetailMessage = '';
  try {
    const parsed = JSON.parse(rawMessage);
    parsedDetailMessage = parsed?.error?.message || '';
    const info = Array.isArray(parsed?.error?.details)
      ? parsed.error.details.find((d: { reason?: string }) => d?.reason)
      : undefined;
    parsedReason = info?.reason || '';
    parsedService = info?.metadata?.service || '';
  } catch {
    // Non-JSON error message
  }

  if (
    status === 401 ||
    (status === 400 && /API_KEY_INVALID|API key not valid/i.test(rawMessage)) ||
    /ACCESS_TOKEN_TYPE_UNSUPPORTED|UNAUTHENTICATED|API key not valid/i.test(rawMessage)
  ) {
    const detailSuffix = [parsedReason, parsedService].filter(Boolean).join(' · ');
    return {
      status: 401,
      message: `Your Gemini API key was rejected (${status}${detailSuffix ? ` · ${detailSuffix}` : ''}). Please verify GEMINI_API_KEY in the Settings > Secrets panel is an active Google AI Studio Gemini API key (starting with "AIza").`,
    };
  }
  if (status === 403 || /PERMISSION_DENIED/i.test(rawMessage)) {
    return {
      status: 403,
      message:
        'Permission denied by Gemini API. Please verify your API key and enabled APIs in the Settings > Secrets panel.',
    };
  }
  if (status === 429 || /RESOURCE_EXHAUSTED/i.test(rawMessage)) {
    return {
      status: 429,
      message:
        'Gemini rate limit or quota reached after automatic retries. Please wait a few seconds and try again, or select a billing-enabled API key in Settings > Secrets for higher quota.',
    };
  }
  if (
    status === 503 ||
    /UNAVAILABLE|high demand|overloaded|temporarily unavailable/i.test(rawMessage)
  ) {
    return {
      status: 503,
      message:
        'Gemini is temporarily experiencing a high-demand spike across available models. Automatic retries and model failover were attempted—please wait a few seconds and retry.',
    };
  }
  return {
    status: status >= 400 && status < 600 ? status : 500,
    message: parsedDetailMessage || rawMessage,
  };
}

const VALID_CATEGORIES = new Set(['positive', 'negative', 'boundary', 'api', 'security']);
const VALID_PRIORITIES = new Set(['P0', 'P1', 'P2', 'P3']);
const VALID_SEVERITIES = new Set(['Critical', 'High', 'Medium', 'Low']);

function sanitizeConciseSuiteTitle(
  rawTitle: string | undefined,
  projectName = '',
  fallback = 'Core Feature Flow',
): string {
  let title = (rawTitle ?? '').replace(/\s+/g, ' ').trim();
  if (!title) return fallback;

  // Strip leading project name if repeated
  const cleanProject = projectName.trim();
  if (cleanProject.length >= 2) {
    const escaped = cleanProject.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    title = title.replace(new RegExp(`^${escaped}\\s*[:\\-–—|]?\\s*`, 'i'), '').trim();
  }

  // Strip boilerplate suffixes & environment prefixes
  title = title
    .replace(/\b(qa\s+test\s+suite|test\s+suite|qa\s+suite|exploration\s+suite|suite)\s*$/i, '')
    .replace(/^(dev|staging|qa|uat|prod|production|live)\s+(env|environment)?\s*[:\-–—]?\s*/i, '')
    .replace(/[-–—:|]+\s*$/, '')
    .trim();

  // Keep concise (max ~5 words / 48 chars) without cutting mid-word
  const words = title.split(/\s+/).filter(Boolean);
  if (words.length > 6) {
    title = words.slice(0, 5).join(' ').replace(/[-–—:&,]+$/, '').trim();
  }

  return title || fallback;
}

const REQUIREMENT_ITEM_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    id: {
      type: Type.STRING,
      description: 'Requirement identifier like REQ-001, REQ-002.',
    },
    title: {
      type: Type.STRING,
      description: 'Concise requirement or business rule name.',
    },
    description: {
      type: Type.STRING,
      description: 'Clear testable requirement statement extracted from the feature brief.',
    },
    priority: {
      type: Type.STRING,
      description: 'Requirement priority: P0, P1, P2, or P3.',
    },
  },
  required: ['id', 'title', 'description', 'priority'],
};

const TEST_CASE_ITEM_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    id: {
      type: Type.STRING,
      description: 'Sequential identifier like TC-001, TC-002.',
    },
    title: {
      type: Type.STRING,
      description: 'Specific, action-oriented manual QA test case title.',
    },
    category: {
      type: Type.STRING,
      description: 'Exactly one of: positive, negative, boundary, api, security.',
    },
    priority: {
      type: Type.STRING,
      description: 'Execution priority: P0, P1, P2, or P3.',
    },
    severity: {
      type: Type.STRING,
      description: 'Defect severity if failed: Critical, High, Medium, or Low.',
    },
    requirementIds: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Requirement IDs (e.g., ["REQ-001"]) that this test case verifies for traceability.',
    },
    preconditions: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Concrete system state or setup preconditions before running steps.',
    },
    testData: {
      type: Type.STRING,
      description: 'Concrete sample inputs, credentials, edge values, or JSON payloads.',
    },
    steps: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Ordered, reproducible manual execution steps.',
    },
    expectedResults: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Explicit, verifiable expected results covering UI feedback, HTTP status, data integrity, and side effects.',
    },
    apiDetails: {
      type: Type.OBJECT,
      description: 'Include HTTP request contract details when relevant (mandatory for api and security categories).',
      properties: {
        method: { type: Type.STRING },
        endpoint: { type: Type.STRING },
        headers: { type: Type.STRING },
        payload: { type: Type.STRING },
        expectedStatus: { type: Type.STRING },
      },
    },
  },
  required: [
    'id',
    'title',
    'category',
    'priority',
    'severity',
    'requirementIds',
    'preconditions',
    'testData',
    'steps',
    'expectedResults',
  ],
};

function sanitizeRequirement(raw: Record<string, unknown>, fallbackIndex: number) {
  const priority =
    typeof raw.priority === 'string' && VALID_PRIORITIES.has(raw.priority.toUpperCase())
      ? raw.priority.toUpperCase()
      : 'P1';

  return {
    id:
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim()
        : `REQ-${String(fallbackIndex).padStart(3, '0')}`,
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : `Requirement ${fallbackIndex}`,
    description: typeof raw.description === 'string' ? raw.description.trim() : '',
    priority,
  };
}

function sanitizeTestCase(
  raw: Record<string, unknown>,
  fallbackIndex: number,
  validReqIds: string[] = [],
) {
  const category =
    typeof raw.category === 'string' && VALID_CATEGORIES.has(raw.category.toLowerCase())
      ? raw.category.toLowerCase()
      : 'positive';
  const priority =
    typeof raw.priority === 'string' && VALID_PRIORITIES.has(raw.priority.toUpperCase())
      ? raw.priority.toUpperCase()
      : 'P1';
  const severity =
    typeof raw.severity === 'string' && VALID_SEVERITIES.has(raw.severity)
      ? raw.severity
      : 'Medium';

  const rawApi = raw.apiDetails as Record<string, unknown> | undefined;
  const hasApiDetails =
    rawApi &&
    typeof rawApi === 'object' &&
    Boolean(
      (typeof rawApi.endpoint === 'string' && rawApi.endpoint.trim()) ||
        (typeof rawApi.method === 'string' && rawApi.method.trim()),
    );

  const rawReqIds = Array.isArray(raw.requirementIds)
    ? raw.requirementIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    : [];

  const validSet = new Set(validReqIds);
  const filteredReqIds =
    validReqIds.length > 0
      ? rawReqIds.filter((id) => validSet.has(id))
      : rawReqIds;

  return {
    id:
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim()
        : `TC-${String(fallbackIndex).padStart(3, '0')}`,
    title: typeof raw.title === 'string' ? raw.title.trim() : `Test Scenario ${fallbackIndex}`,
    category,
    priority,
    severity,
    requirementIds:
      filteredReqIds.length > 0
        ? filteredReqIds
        : validReqIds.length > 0
          ? [validReqIds[0]]
          : [],
    preconditions: Array.isArray(raw.preconditions)
      ? raw.preconditions.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      : [],
    testData: typeof raw.testData === 'string' ? raw.testData.trim() : '',
    steps: Array.isArray(raw.steps)
      ? raw.steps.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      : [],
    expectedResults: Array.isArray(raw.expectedResults)
      ? raw.expectedResults.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      : [],
    apiDetails: hasApiDetails
      ? {
          method: typeof rawApi.method === 'string' ? rawApi.method.trim() : undefined,
          endpoint: typeof rawApi.endpoint === 'string' ? rawApi.endpoint.trim() : undefined,
          headers: typeof rawApi.headers === 'string' ? rawApi.headers.trim() : undefined,
          payload: typeof rawApi.payload === 'string' ? rawApi.payload.trim() : undefined,
          expectedStatus:
            typeof rawApi.expectedStatus === 'string' ? rawApi.expectedStatus.trim() : undefined,
        }
      : undefined,
  };
}

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

const documentUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
  },
});

const figmaScreenshotUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 6,
  },
});

type ValidatedDocumentKind =
  | { mode: 'multimodal'; mimeType: string; label: string }
  | { mode: 'docx'; label: string }
  | { mode: 'doc'; label: string }
  | { mode: 'text'; label: string };

function detectValidatedDocumentKind(
  buffer: Buffer,
  originalName: string,
): ValidatedDocumentKind | null {
  if (!buffer || buffer.length === 0) return null;
  const ext = path.extname(originalName).toLowerCase();

  // Block executables regardless of extension
  if (
    (buffer.length >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a) || // PE/MZ
    (buffer.length >= 4 &&
      buffer[0] === 0x7f &&
      buffer[1] === 0x45 &&
      buffer[2] === 0x4c &&
      buffer[3] === 0x46) // ELF
  ) {
    return null;
  }

  // PDF magic bytes: %PDF-
  if (
    ext === '.pdf' &&
    buffer.length >= 5 &&
    buffer.subarray(0, 5).toString('ascii') === '%PDF-'
  ) {
    return { mode: 'multimodal', mimeType: 'application/pdf', label: 'PDF Specification' };
  }

  // PNG magic bytes: 89 50 4E 47
  if (
    ext === '.png' &&
    buffer.length >= 4 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return { mode: 'multimodal', mimeType: 'image/png', label: 'PNG Image / Wireframe' };
  }

  // JPEG magic bytes: FF D8 FF
  if (
    (ext === '.jpg' || ext === '.jpeg') &&
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return { mode: 'multimodal', mimeType: 'image/jpeg', label: 'JPEG Image / Screenshot' };
  }

  // GIF magic bytes: GIF8
  if (
    ext === '.gif' &&
    buffer.length >= 4 &&
    buffer.subarray(0, 4).toString('ascii') === 'GIF8'
  ) {
    return { mode: 'multimodal', mimeType: 'image/gif', label: 'GIF Image' };
  }

  // WebP magic bytes: RIFF....WEBP
  if (
    ext === '.webp' &&
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mode: 'multimodal', mimeType: 'image/webp', label: 'WebP Image' };
  }

  // DOCX (ZIP archive header: PK 03 04)
  if (
    ext === '.docx' &&
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04
  ) {
    return { mode: 'docx', label: 'Word Document (.docx)' };
  }

  // Legacy .doc (OLE2 binary, RTF, or HTML/XML saved with .doc extension)
  if (ext === '.doc') {
    const isZip =
      buffer.length >= 4 &&
      buffer[0] === 0x50 &&
      buffer[1] === 0x4b &&
      buffer[2] === 0x03 &&
      buffer[3] === 0x04;
    if (isZip) {
      return { mode: 'docx', label: 'Word Document (.doc)' };
    }
    return { mode: 'doc', label: 'Word Document (.doc)' };
  }

  // Plain text / Markdown / CSV / JSON specifications
  if (ext === '.txt' || ext === '.md' || ext === '.csv' || ext === '.json') {
    return { mode: 'text', label: 'Text Specification' };
  }

  return null;
}

function extractReadableTextFromLegacyDoc(buffer: Buffer): string {
  const head = buffer.subarray(0, 16).toString('utf8');
  // Handle RTF-encoded .doc files cleanly
  if (head.trimStart().startsWith('{\\rtf')) {
    return buffer
      .toString('latin1')
      .replace(/\\par[d]?/g, '\n')
      .replace(/\\'[0-9a-fA-F]{2}/g, ' ')
      .replace(/\\[a-zA-Z]+-?\d*\s?/g, ' ')
      .replace(/[{}]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Extract readable ASCII/UTF-8 text segments from OLE2 binary .doc in memory
  const latin = buffer.toString('latin1');
  const asciiMatches = latin.match(/[A-Za-z0-9][A-Za-z0-9 ,.;:!?'"()[\]{}\-/@#$%^&*+=_\n\r\t]{8,}/g);
  const cleaned = (asciiMatches ?? [])
    .map((chunk) => chunk.replace(/\s+/g, ' ').trim())
    .filter(
      (chunk) =>
        chunk.length >= 10 &&
        !/^(Microsoft|Root Entry|WordDocument|1Table|0Table|SummaryInformation)/i.test(chunk),
    );
  return cleaned.join('\n').slice(0, 40000);
}

async function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));

  registerLocalWorkspaceRoutes(app);
  // These routes spend the Gemini quota or start work on this machine. New ones belong under the same paths.
  app.use(['/api/agent', '/api/automation', '/api/qa-browser'], requireLogin);
  app.use('/api/mcp', requireLoginOrThisComputer);
  app.use('/api/automation/execute-local', onlyFromThisComputer);

  registerAgenticQaRoutes(app, getGeminiClient);
  registerQaBrowserRoutes(app, getGeminiClient);

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok' });
  });

  app.post('/api/agent/parse-document', (req: Request, res: Response) => {
    documentUpload.single('file')(req, res, async (uploadErr: unknown) => {
      if (uploadErr) {
        const msg =
          (uploadErr as { code?: string })?.code === 'LIMIT_FILE_SIZE'
            ? 'File exceeds the 10 MB limit. Please upload a smaller document or image.'
            : 'Unable to read the uploaded file. Please try again.';
        res.status(400).json({ error: msg });
        return;
      }

      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Please select a document or image to upload.' });
        return;
      }

      try {
        const safeName = path.basename(file.originalname || 'document');
        const validated = detectValidatedDocumentKind(file.buffer, safeName);
        if (!validated) {
          res.status(400).json({
            error:
              'Unsupported or invalid file format. Upload a valid PDF, Word (.doc/.docx), Image (PNG, JPG, WebP, GIF), or Text/Markdown file.',
          });
          return;
        }

        const ai = getGeminiClient();
        const extractionPrompt = `Analyze this uploaded software requirement artifact ("${safeName}") and extract structured QA test-generation inputs.

Return:
1. documentTitle: Concise feature or module title (3-10 words).
2. featureDescription: Complete, clear Feature Description / User Story capturing actors, user flows, screens/fields, business logic, and constraints found in the document or image.
3. acceptanceCriteria: Bulleted list (one per line starting with "- ") of concrete acceptance criteria, validation rules, limits, and error states extracted from the artifact.
4. apiContext: Any REST/GraphQL endpoints, HTTP methods, request/response schemas, status codes, or auth requirements mentioned (empty string if none exist).
5. extractedHighlights: 2-4 brief bullets summarizing the key sections or UI elements parsed from the file.

If the file is a UI screenshot, wireframe, or diagram, carefully transcribe all visible form fields, buttons, validation hints, statuses, and user workflows into concrete testable requirements.`;

        let contents: unknown;
        if (validated.mode === 'multimodal') {
          contents = [
            {
              inlineData: {
                mimeType: validated.mimeType,
                data: file.buffer.toString('base64'),
              },
            },
            { text: extractionPrompt },
          ];
        } else {
          let extractedText = '';
          if (validated.mode === 'docx') {
            const { default: mammoth } = await import('mammoth');
            const mammothResult = await mammoth.extractRawText({ buffer: file.buffer });
            extractedText = (mammothResult.value || '').trim();
          } else if (validated.mode === 'doc') {
            extractedText = extractReadableTextFromLegacyDoc(file.buffer);
          } else {
            extractedText = file.buffer.toString('utf8').trim();
          }

          if (extractedText.length < 10) {
            res.status(400).json({
              error:
                'Could not extract enough readable requirement text from this document. Try saving it as .docx or .pdf and uploading again.',
            });
            return;
          }

          contents = `${extractionPrompt}\n\n--- UPLOADED DOCUMENT CONTENT ---\n${extractedText.slice(0, 45000)}`;
        }

        const response = await generateWithFallback(ai, {
          contents: contents as Parameters<GoogleGenAI['models']['generateContent']>[0]['contents'],
          config: {
            systemInstruction:
              'You are a Principal SQA Analyst. Parse uploaded PRDs, Word documents, PDFs, UI mockups, screenshots, and technical specs into clean, accurate, actionable requirements ready for comprehensive test case generation. Do not invent features absent from the uploaded document.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                documentTitle: { type: Type.STRING },
                featureDescription: { type: Type.STRING },
                acceptanceCriteria: { type: Type.STRING },
                apiContext: { type: Type.STRING },
                extractedHighlights: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
              },
              required: [
                'documentTitle',
                'featureDescription',
                'acceptanceCriteria',
                'apiContext',
                'extractedHighlights',
              ],
            },
          },
        });

        const rawText = (response.text ?? '').trim();
        if (!rawText) {
          throw new Error('The document parser returned an empty response. Please retry.');
        }

        const parsed = JSON.parse(rawText) as {
          documentTitle?: string;
          featureDescription?: string;
          acceptanceCriteria?: string;
          apiContext?: string;
          extractedHighlights?: unknown[];
        };

        res.json({
          fileName: safeName,
          documentType: validated.label,
          documentTitle: parsed.documentTitle?.trim() || safeName,
          featureDescription: parsed.featureDescription?.trim() || '',
          acceptanceCriteria: parsed.acceptanceCriteria?.trim() || '',
          apiContext: parsed.apiContext?.trim() || '',
          extractedHighlights: Array.isArray(parsed.extractedHighlights)
            ? parsed.extractedHighlights.filter(
                (h): h is string => typeof h === 'string' && h.trim().length > 0,
              )
            : [],
        });
      } catch (err) {
        const formatted = formatGeminiError(err);
        res.status(formatted.status).json({ error: formatted.message });
      }
    });
  });

  app.post('/api/agent/generate', async (req: Request, res: Response) => {
    try {
      const {
        requirement,
        acceptanceCriteria = '',
        apiContext = '',
        jiraId = '',
        prReference = '',
        includeSyncedTestData = true,
        categories = ['positive', 'negative', 'boundary', 'api', 'security'],
        depth = 'comprehensive',
        outputStyle = 'hybrid',
        projectName = '',
        knowledgeBaseContext = '',
      } = req.body ?? {};

      if (typeof requirement !== 'string' || requirement.trim().length < 10) {
        res.status(400).json({
          error: 'Please provide a software feature or requirement (at least 10 characters).',
        });
        return;
      }

      const safeJiraId = typeof jiraId === 'string' ? jiraId.trim().slice(0, 64) : '';
      const safePrRef = typeof prReference === 'string' ? prReference.trim().slice(0, 240) : '';
      const shouldIncludeData = Boolean(includeSyncedTestData);

      const selectedCategories: string[] = Array.isArray(categories)
        ? categories.filter((c) => typeof c === 'string' && VALID_CATEGORIES.has(c))
        : ['positive', 'negative', 'boundary', 'api', 'security'];

      if (selectedCategories.length === 0) {
        res.status(400).json({
          error: 'Select at least one test category to generate.',
        });
        return;
      }

      const casesPerCategory =
        depth === 'deep' ? '3 to 4' : depth === 'comprehensive' ? '2 to 3' : '1 to 2';

      const styleGuidance =
        outputStyle === 'checklist'
          ? 'Write test steps as concise, high-clarity verification checklist items focused on rapid manual QA execution.'
          : outputStyle === 'manual'
            ? 'Write test steps as crisp, imperative manual QA execution steps ready for test management tools.'
            : 'Write crisp manual QA steps paired with exact HTTP payloads, status codes, and technical assertions where relevant.';

      const systemInstruction = `You are a Principal Software Quality Assurance (SQA) Engineer specializing in manual test design, requirement traceability, synchronized test data engineering, API verification, and security testing.
Your mission is to analyze a software feature requirement (including optional JIRA ticket / PR context) and produce a structured, immediately executable QA Test Suite${shouldIncludeData ? ' paired with a synchronized QA Test Dataset' : ''}.

Core QA Standards:
1. First decompose the feature and acceptance criteria into 3-6 discrete, testable requirements (REQ-001, REQ-002, ...) for Requirements Traceability.
2. Map EVERY generated test case back to one or more exact requirementIds from your extracted requirements list.
3. Produce concrete, non-generic scenarios tailored directly to the provided feature, business rules, data boundaries, and APIs.
4. Include exact concrete test data (emails, boundary numbers, emoji strings, malformed inputs, JSON payloads) rather than vague placeholders like "invalid data".
5. Every test case MUST have explicit, verifiable expectedResults (UI copy/feedback, HTTP status codes, database/state integrity, notifications/audit logs).
6. For 'api' and 'security' categories, populate apiDetails (method, endpoint, headers, payload, expectedStatus) with realistic contracts based on the prompt.
7. Surface real requirement ambiguities and engineering risks in riskAreas with sharp clarifying questions a QA Lead would ask Product/Engineering before testing starts.
8. Strictly use ONLY these category values: ${selectedCategories.join(', ')}.
9. Suite Naming Rule: Keep suiteTitle strictly to 2–4 concise words in "<Module> – <Flow>" format (e.g. "Login & Entry", "Checkout – Promo Codes", "Auth – MFA Recovery"). NEVER include the project name, environment name (Dev, QA, Staging, Live), or boilerplate words like "QA Suite" or "Test Suite" in suiteTitle. Put the detailed verification scope, environment context, and what is out of scope into featureSummary instead (1–2 crisp sentences).
10. ${shouldIncludeData ? 'Also populate syncedTestData with 8 realistic, mixed (valid, invalid, boundary, security) JSON records in formattedOutput (valid pretty-printed JSON array, NO markdown code fences) directly usable by the generated test cases.' : 'Focus purely on manual QA test design, API validation, and security testing scenarios.'}
11. ${styleGuidance}`;

      const userPrompt = `Analyze this software feature and generate a structured QA test suite with requirements traceability${shouldIncludeData ? ' and synchronized test data' : ''}.
${projectName ? `Project: ${String(projectName).slice(0, 100)}\n` : ''}${safeJiraId ? `JIRA Ticket ID: ${safeJiraId}\n` : ''}${safePrRef ? `Pull Request / Engineering Reference: ${safePrRef}\n` : ''}
Feature / Requirement:
${requirement.trim().slice(0, 12000)}

${typeof acceptanceCriteria === 'string' && acceptanceCriteria.trim() ? `Acceptance Criteria / Business Rules:\n${acceptanceCriteria.trim().slice(0, 6000)}\n` : ''}
${typeof apiContext === 'string' && apiContext.trim() ? `API / Technical Context:\n${apiContext.trim().slice(0, 4000)}\n` : ''}
${typeof knowledgeBaseContext === 'string' && knowledgeBaseContext.trim() ? `Project Knowledge Base Rules (MUST respect):\n${knowledgeBaseContext.trim().slice(0, 3500)}\n` : ''}

Requested Test Categories: ${selectedCategories.join(', ')}
Target Coverage: Generate ${casesPerCategory} high-value, non-overlapping test cases per requested category.
Number requirements sequentially starting at REQ-001 and test cases sequentially starting at TC-001.
Ensure every requirement REQ-001..N is covered by at least one test case.
Also include 3-5 realistic assumptions and 3-5 critical riskAreas with clarifying questions.`;

      const ai = getGeminiClient();

      const schemaProperties: Record<string, unknown> = {
        suiteTitle: {
          type: Type.STRING,
          description:
            'Short 2-4 word title in "<Module> – <Flow>" format (e.g. "Login & Entry" or "Checkout – Promo Codes"). Do NOT include the project name, environment name, or words like "QA Suite" or "Test Suite".',
        },
        featureSummary: {
          type: Type.STRING,
          description:
            'Concise 1-2 sentence suite goal / objective explaining what this suite verifies and what is out of scope.',
        },
        requirements: {
          type: Type.ARRAY,
          items: REQUIREMENT_ITEM_SCHEMA,
          description: 'Discrete testable requirements extracted for traceability.',
        },
        assumptions: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Key testing assumptions made where the requirement was implicit.',
        },
        riskAreas: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              area: { type: Type.STRING },
              severity: { type: Type.STRING },
              rationale: { type: Type.STRING },
              clarifyingQuestion: { type: Type.STRING },
            },
            required: ['area', 'severity', 'rationale', 'clarifyingQuestion'],
          },
        },
        testCases: {
          type: Type.ARRAY,
          items: TEST_CASE_ITEM_SCHEMA,
        },
      };

      const requiredFields = [
        'suiteTitle',
        'featureSummary',
        'requirements',
        'assumptions',
        'riskAreas',
        'testCases',
      ];

      if (shouldIncludeData) {
        schemaProperties.syncedTestData = {
          type: Type.OBJECT,
          description:
            'Synchronized QA test dataset aligned with the generated test cases (8 mixed valid, invalid, boundary, and security JSON records).',
          properties: {
            title: { type: Type.STRING },
            summary: { type: Type.STRING },
            structure: {
              type: Type.STRING,
              description: 'Concise field schema summary for this dataset.',
            },
            formattedOutput: {
              type: Type.STRING,
              description:
                'Pretty-printed valid JSON array of 8 test records (each including targetTestCaseId, scenarioType, and concrete payload fields). No markdown code fences.',
            },
            qaNotes: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
          required: ['title', 'summary', 'structure', 'formattedOutput', 'qaNotes'],
        };
        requiredFields.push('syncedTestData');
      }

      const response = await generateWithFallback(ai, {
        contents: userPrompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: schemaProperties,
            required: requiredFields,
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        throw new Error('The AI agent returned an empty response. Please try again.');
      }

      const parsed = JSON.parse(rawText) as {
        suiteTitle?: string;
        featureSummary?: string;
        requirements?: Array<Record<string, unknown>>;
        assumptions?: unknown[];
        riskAreas?: Array<Record<string, unknown>>;
        testCases?: Array<Record<string, unknown>>;
        syncedTestData?: {
          title?: string;
          summary?: string;
          structure?: string;
          formattedOutput?: string;
          qaNotes?: unknown[];
        };
      };

      const sanitizedReqs = Array.isArray(parsed.requirements)
        ? parsed.requirements.map((r, idx) => sanitizeRequirement(r, idx + 1))
        : [];
      const reqIds = sanitizedReqs.map((r) => r.id);

      const sanitizedCases = Array.isArray(parsed.testCases)
        ? parsed.testCases.map((tc, idx) => sanitizeTestCase(tc, idx + 1, reqIds))
        : [];

      const sanitizedRisks = Array.isArray(parsed.riskAreas)
        ? parsed.riskAreas.map((r) => ({
            area: typeof r.area === 'string' ? r.area.trim() : 'Requirement Gap',
            severity:
              typeof r.severity === 'string' && VALID_SEVERITIES.has(r.severity)
                ? r.severity
                : 'Medium',
            rationale: typeof r.rationale === 'string' ? r.rationale.trim() : '',
            clarifyingQuestion:
              typeof r.clarifyingQuestion === 'string' ? r.clarifyingQuestion.trim() : '',
          }))
        : [];

      const rawSyncedData = parsed.syncedTestData;
      const cleanDataOutput =
        typeof rawSyncedData?.formattedOutput === 'string'
          ? rawSyncedData.formattedOutput
              .trim()
              .replace(/^```[a-zA-Z]*\n?/, '')
              .replace(/\n?```$/, '')
              .trim()
          : '';

      let inferredRecordCount = 8;
      if (cleanDataOutput) {
        try {
          const parsedArr = JSON.parse(cleanDataOutput);
          if (Array.isArray(parsedArr) && parsedArr.length > 0) {
            inferredRecordCount = parsedArr.length;
          }
        } catch {
          // Keep default count if non-array JSON
        }
      }

      const cleanSuiteTitle = sanitizeConciseSuiteTitle(
        parsed.suiteTitle,
        String(projectName || ''),
        'Feature Flow',
      );

      res.json({
        suiteTitle: cleanSuiteTitle,
        featureSummary: parsed.featureSummary?.trim() || '',
        requirements: sanitizedReqs,
        assumptions: Array.isArray(parsed.assumptions)
          ? parsed.assumptions.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
          : [],
        riskAreas: sanitizedRisks,
        testCases: sanitizedCases,
        syncedTestData:
          shouldIncludeData && cleanDataOutput
            ? {
                title:
                  rawSyncedData?.title?.trim() ||
                  `${cleanSuiteTitle} — Synced Test Data`,
                summary:
                  rawSyncedData?.summary?.trim() ||
                  'Mixed valid, invalid, boundary, and security records synchronized with the generated test suite.',
                structure: rawSyncedData?.structure?.trim() || requirement.trim().slice(0, 300),
                format: 'json',
                constraint: 'mixed',
                recordCount: inferredRecordCount,
                formattedOutput: cleanDataOutput,
                qaNotes: Array.isArray(rawSyncedData?.qaNotes)
                  ? rawSyncedData.qaNotes.filter(
                      (n): n is string => typeof n === 'string' && n.trim().length > 0,
                    )
                  : [],
              }
            : undefined,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Best-effort SSRF-safe page metadata & form-control inspector for URL-only exploration
  async function inspectPublicPageControls(rawUrl: string): Promise<string> {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
      const host = parsed.hostname.toLowerCase();
      if (
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '0.0.0.0' ||
        host === '::1' ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        /^10\./.test(host) ||
        /^192\.168\./.test(host) ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
        /^169\.254\./.test(host)
      ) {
        return '';
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4500);
      const res = await fetch(parsed.toString(), {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent': 'IntelligentTesting-QA-Inspector/1.0',
          Accept: 'text/html,application/xhtml+xml',
        },
      });
      clearTimeout(timeout);
      if (!res.ok) return '';
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('text/html')) return '';

      const html = (await res.text()).slice(0, 60000);
      const titleMatch = html.match(/<title[^>]*>([^<]{1,160})<\/title>/i);
      const pageTitle = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : '';

      const inputs: string[] = [];
      const inputRe = /<(input|select|textarea)\b([^>]{1,400})>/gi;
      let m: RegExpExecArray | null;
      while ((m = inputRe.exec(html)) && inputs.length < 20) {
        const tag = m[1].toLowerCase();
        const attrs = m[2];
        const type = attrs.match(/\btype=["']([^"']+)["']/i)?.[1] || '';
        if (type.toLowerCase() === 'hidden') continue;
        const name = attrs.match(/\bname=["']([^"']+)["']/i)?.[1] || '';
        const id = attrs.match(/\bid=["']([^"']+)["']/i)?.[1] || '';
        const placeholder = attrs.match(/\bplaceholder=["']([^"']+)["']/i)?.[1] || '';
        const aria = attrs.match(/\baria-label=["']([^"']+)["']/i)?.[1] || '';
        const testId = attrs.match(/\bdata-testid=["']([^"']+)["']/i)?.[1] || '';
        const summary = [
          tag,
          type ? `type="${type}"` : '',
          name ? `name="${name}"` : '',
          id ? `id="${id}"` : '',
          testId ? `data-testid="${testId}"` : '',
          placeholder ? `placeholder="${placeholder}"` : '',
          aria ? `aria-label="${aria}"` : '',
        ]
          .filter(Boolean)
          .join(' ');
        if (summary) inputs.push(summary);
      }

      const buttons: string[] = [];
      const buttonRe = /<button\b([^>]*)>([\s\S]{0,120}?)<\/button>/gi;
      while ((m = buttonRe.exec(html)) && buttons.length < 15) {
        const text = m[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
        const aria = m[1].match(/\baria-label=["']([^"']+)["']/i)?.[1] || '';
        const label = text || aria;
        if (label) buttons.push(label.slice(0, 80));
      }

      const headings: string[] = [];
      const headingRe = /<h[1-3]\b[^>]*>([\s\S]{0,140}?)<\/h[1-3]>/gi;
      while ((m = headingRe.exec(html)) && headings.length < 8) {
        const text = m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
        if (text) headings.push(text);
      }

      const lines = [
        `Resolved URL: ${res.url}`,
        pageTitle ? `Page Title: ${pageTitle}` : '',
        headings.length > 0 ? `Visible Headings: ${headings.join(' | ')}` : '',
        inputs.length > 0 ? `Detected Inputs/Controls:\n- ${inputs.join('\n- ')}` : '',
        buttons.length > 0 ? `Detected Buttons: ${buttons.join(', ')}` : '',
      ].filter(Boolean);

      return lines.join('\n');
    } catch {
      return '';
    }
  }

  app.post('/api/agent/synthesize-exploration', async (req: Request, res: Response) => {
    try {
      const {
        flowName = 'User Exploration Session',
        startUrl = '',
        featureGoal = '',
        jiraId = '',
        prReference = '',
        explorationNotes = '',
        framework = 'playwright-ts',
        projectName = '',
        dataFormat = 'json',
        steps = [],
      } = req.body ?? {};

      const safeFlowName = String(flowName).trim().slice(0, 140) || 'Exploration Session';
      const safeStartUrl = String(startUrl).trim().slice(0, 300);
      const safeGoal = String(featureGoal).trim().slice(0, 1500);
      const safeJiraId = String(jiraId).trim().slice(0, 64);
      const safePrRef = String(prReference).trim().slice(0, 240);
      const safeNotes = String(explorationNotes).trim().slice(0, 2000);
      const safeFramework = String(framework).trim().slice(0, 40) || 'playwright-ts';
      const safeProject = String(projectName).trim().slice(0, 100);
      const allowedFormats = new Set(['json', 'csv', 'yaml', 'sql', 'xml', 'form']);
      const safeFormat = allowedFormats.has(String(dataFormat)) ? String(dataFormat) : 'json';

      const rawSteps = Array.isArray(steps) ? steps : [];
      if (
        rawSteps.length === 0 &&
        safeStartUrl.length < 4 &&
        safeGoal.length < 3 &&
        safeNotes.length < 3
      ) {
        res.status(400).json({
          error:
            'Provide a Target Website URL, Exploration Goal/Notes, or at least one captured step before generating.',
        });
        return;
      }

      const cleanSteps = rawSteps.slice(0, 80).map((s: Record<string, unknown>, idx: number) => {
        const label = String(s.targetLabel || `Step ${idx + 1}`).slice(0, 120);
        const isPasswordField = /password|passcode|secret|token/i.test(label);
        const rawVal = typeof s.value === 'string' ? s.value.slice(0, 240) : '';
        return {
          index: idx + 1,
          action: String(s.action || 'click').slice(0, 30),
          targetLabel: label,
          selector: String(s.selector || '').slice(0, 200),
          fallbackSelectors: Array.isArray(s.fallbackSelectors)
            ? s.fallbackSelectors
                .filter((x): x is string => typeof x === 'string')
                .slice(0, 4)
                .map((x) => x.slice(0, 200))
            : [],
          value: isPasswordField && rawVal ? '********' : rawVal,
          expectedOutcome: String(s.expectedOutcome || '').slice(0, 240),
        };
      });

      const inspectedPageSummary =
        cleanSteps.length === 0 && safeStartUrl
          ? await inspectPublicPageControls(safeStartUrl)
          : '';

      const formatGuidance =
        safeFormat === 'csv'
          ? 'RFC 4180 CSV with header row on line 1 and properly quoted fields'
          : 'Valid pretty-printed JSON array of objects (strict RFC 8259 JSON, no markdown fences)';

      const ai = getGeminiClient();

      const explorationContextSection =
        cleanSteps.length > 0
          ? `Captured Exploration Steps & Locators:\n${JSON.stringify(cleanSteps, null, 2)}`
          : `No live browser recorder steps were attached (cross-origin capture was skipped or blocked by CSP). Synthesize the full realistic user journey directly from the Target URL, inspected page controls (if available), Flow Name, Exploration Goal, and Tester Observations below.${inspectedPageSummary ? `\n\nServer-Inspected Live Page Snapshot:\n${inspectedPageSummary}` : ''}`;

      const response = await generateWithFallback(ai, {
        contents: `A QA engineer is exploring an application flow and wants a complete, synchronized QA package generated from this session:
1. Traceable Manual QA Test Suite (Positive cases covering the explored flow PLUS Negative, Boundary & Edge, API, and Security scenarios derived from the target screen, controls, inputs, roles, and states).
2. Synchronized QA Test Data Package (8 mixed valid, invalid, boundary, and security records matching the inputs/fields of this flow, formatted as ${formatGuidance}).
3. Production-ready Automation Page Object AND Spec file in "${safeFramework}" using the captured selectors (or clean, resilient semantic Playwright locators like getByLabel / getByRole / [name=...] when no recorder steps were captured) so the suite can run automatically.
4. Captured Locator Summary mapping observed or recommended semantic UI selectors to generated test case IDs.

Project: ${safeProject || 'QA Project'}
Exploration Flow Name: ${safeFlowName}
Start URL: ${safeStartUrl || '(interactive exploration)'}
${safeJiraId ? `JIRA Ticket: ${safeJiraId}\n` : ''}${safePrRef ? `Pull Request: ${safePrRef}\n` : ''}${safeGoal ? `Feature Goal / Story:\n${safeGoal}\n` : ''}${safeNotes ? `Tester Exploration Observations:\n${safeNotes}\n` : ''}
${explorationContextSection}

Requirements:
- Keep suiteTitle strictly to 2–4 concise words in "<Module> – <Flow>" format (e.g. "Login & Entry"). Do NOT repeat the project name, environment name, or words like "QA Suite" or "Exploration Suite" in suiteTitle. Put the longer objective and scope in featureSummary (1–2 concise sentences).
- Extract 3-5 traceable requirements (REQ-001..N).
- Generate 7 to 10 high-value test cases (TC-001..N) across positive, negative, boundary, api, and security categories, each linked to requirementIds and containing concrete testData, steps, and expectedResults.
- Keep pageObjectFilePath and specFilePath strictly relative (e.g., "pages/login-entry.page.ts", "specs/login-entry.spec.ts") with no leading slash and no "..".
- In syncedTestData.formattedOutput, return raw ${safeFormat.toUpperCase()} without markdown code fences.`,
        config: {
          systemInstruction:
            'You are a Principal SQA Architect & SDET. Turn an exploration session (captured actions/DOM selectors OR target URL + inspected page controls + goal/notes) into a completely synchronized package of manual test cases, concrete test data, and resilient automation code ready for human review and one-click saving.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              suiteTitle: {
                type: Type.STRING,
                description:
                  'Short 2-4 word title in "<Module> – <Flow>" format without project name, environment name, or "QA Suite".',
              },
              featureSummary: {
                type: Type.STRING,
                description:
                  'Concise 1-2 sentence suite goal / objective explaining what this suite verifies.',
              },
              requirements: {
                type: Type.ARRAY,
                items: REQUIREMENT_ITEM_SCHEMA,
              },
              assumptions: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              riskAreas: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    area: { type: Type.STRING },
                    severity: { type: Type.STRING },
                    rationale: { type: Type.STRING },
                    clarifyingQuestion: { type: Type.STRING },
                  },
                  required: ['area', 'severity', 'rationale', 'clarifyingQuestion'],
                },
              },
              testCases: {
                type: Type.ARRAY,
                items: TEST_CASE_ITEM_SCHEMA,
              },
              syncedTestData: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  summary: { type: Type.STRING },
                  structure: { type: Type.STRING },
                  formattedOutput: { type: Type.STRING },
                  qaNotes: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                },
                required: ['title', 'summary', 'structure', 'formattedOutput', 'qaNotes'],
              },
              pageObjectFilePath: { type: Type.STRING },
              pageObjectCode: { type: Type.STRING },
              specFilePath: { type: Type.STRING },
              specCode: { type: Type.STRING },
              capturedLocatorSummary: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    label: { type: Type.STRING },
                    selector: { type: Type.STRING },
                    fallbackSelectors: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    usedInCaseIds: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                  },
                  required: ['label', 'selector', 'fallbackSelectors', 'usedInCaseIds'],
                },
              },
            },
            required: [
              'suiteTitle',
              'featureSummary',
              'requirements',
              'assumptions',
              'riskAreas',
              'testCases',
              'syncedTestData',
              'pageObjectFilePath',
              'pageObjectCode',
              'specFilePath',
              'specCode',
              'capturedLocatorSummary',
            ],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        throw new Error('The Exploration Synthesis agent returned an empty response. Please retry.');
      }

      const parsed = JSON.parse(rawText) as {
        suiteTitle?: string;
        featureSummary?: string;
        requirements?: Array<Record<string, unknown>>;
        assumptions?: unknown[];
        riskAreas?: Array<Record<string, unknown>>;
        testCases?: Array<Record<string, unknown>>;
        syncedTestData?: {
          title?: string;
          summary?: string;
          structure?: string;
          formattedOutput?: string;
          qaNotes?: unknown[];
        };
        pageObjectFilePath?: string;
        pageObjectCode?: string;
        specFilePath?: string;
        specCode?: string;
        capturedLocatorSummary?: Array<Record<string, unknown>>;
      };

      const sanitizedReqs = Array.isArray(parsed.requirements)
        ? parsed.requirements.map((r, idx) => sanitizeRequirement(r, idx + 1))
        : [];
      const reqIds = sanitizedReqs.map((r) => r.id);

      const sanitizedCases = Array.isArray(parsed.testCases)
        ? parsed.testCases.map((tc, idx) => sanitizeTestCase(tc, idx + 1, reqIds))
        : [];

      const sanitizedRisks = Array.isArray(parsed.riskAreas)
        ? parsed.riskAreas.map((r) => ({
            area: typeof r.area === 'string' ? r.area.trim() : 'Exploration Risk',
            severity:
              typeof r.severity === 'string' && VALID_SEVERITIES.has(r.severity)
                ? r.severity
                : 'Medium',
            rationale: typeof r.rationale === 'string' ? r.rationale.trim() : '',
            clarifyingQuestion:
              typeof r.clarifyingQuestion === 'string' ? r.clarifyingQuestion.trim() : '',
          }))
        : [];

      const sanitizeRelPath = (raw: string | undefined, fallback: string) => {
        const cleaned = String(raw || '')
          .replace(/\\/g, '/')
          .trim()
          .replace(/^\/+/, '');
        if (!cleaned || cleaned.includes('..') || cleaned.includes('\0')) return fallback;
        return cleaned;
      };

      const slug =
        safeFlowName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'exploration';
      const ext =
        safeFramework === 'selenium-python'
          ? 'py'
          : safeFramework === 'selenium-java'
            ? 'java'
            : 'ts';

      const cleanDataOutput = String(parsed.syncedTestData?.formattedOutput || '')
        .trim()
        .replace(/^```[a-zA-Z]*\n?/, '')
        .replace(/\n?```$/, '')
        .trim();

      let inferredRecordCount = 8;
      if (safeFormat === 'json' && cleanDataOutput) {
        try {
          const arr = JSON.parse(cleanDataOutput);
          if (Array.isArray(arr) && arr.length > 0) inferredRecordCount = arr.length;
        } catch {
          // Ignore parse fallback
        }
      } else if (safeFormat === 'csv' && cleanDataOutput) {
        const lines = cleanDataOutput.split(/\r?\n/).filter((l) => l.trim().length > 0);
        if (lines.length > 1) inferredRecordCount = lines.length - 1;
      }

      const cleanExplorationTitle = sanitizeConciseSuiteTitle(
        parsed.suiteTitle,
        safeProject,
        sanitizeConciseSuiteTitle(safeFlowName, safeProject, 'Explored Flow'),
      );

      res.json({
        suiteTitle: cleanExplorationTitle,
        featureSummary:
          parsed.featureSummary?.trim() ||
          `Verify core user interactions, validations, and edge cases captured during live exploration of ${cleanExplorationTitle}.`,
        requirements: sanitizedReqs,
        assumptions: Array.isArray(parsed.assumptions)
          ? parsed.assumptions.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
          : [],
        riskAreas: sanitizedRisks,
        testCases: sanitizedCases,
        syncedTestData: {
          title: parsed.syncedTestData?.title?.trim() || `${cleanExplorationTitle} — Synced Test Data`,
          summary:
            parsed.syncedTestData?.summary?.trim() ||
            'Valid, invalid, boundary, and security test data aligned with captured exploration inputs.',
          structure: parsed.syncedTestData?.structure?.trim() || safeFlowName,
          format: safeFormat,
          constraint: 'mixed',
          recordCount: inferredRecordCount,
          formattedOutput: cleanDataOutput || '[]',
          qaNotes: Array.isArray(parsed.syncedTestData?.qaNotes)
            ? parsed.syncedTestData.qaNotes.filter(
                (n): n is string => typeof n === 'string' && n.trim().length > 0,
              )
            : [],
        },
        pageObjectFilePath: sanitizeRelPath(parsed.pageObjectFilePath, `pages/${slug}.page.${ext}`),
        pageObjectCode: String(parsed.pageObjectCode || '').trim(),
        specFilePath: sanitizeRelPath(parsed.specFilePath, `specs/${slug}.spec.${ext}`),
        specCode: String(parsed.specCode || '').trim(),
        capturedLocatorSummary: Array.isArray(parsed.capturedLocatorSummary)
          ? parsed.capturedLocatorSummary.map((item) => ({
              label: String(item.label || 'UI Control'),
              selector: String(item.selector || ''),
              fallbackSelectors: Array.isArray(item.fallbackSelectors)
                ? item.fallbackSelectors.filter((x): x is string => typeof x === 'string')
                : [],
              usedInCaseIds: Array.isArray(item.usedInCaseIds)
                ? item.usedInCaseIds.filter((x): x is string => typeof x === 'string')
                : [],
            }))
          : [],
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/agent/expand', async (req: Request, res: Response) => {
    try {
      const {
        requirement,
        suiteTitle = '',
        category,
        existingTitles = [],
        requirements = [],
        apiContext = '',
        count = 3,
      } = req.body ?? {};

      if (typeof requirement !== 'string' || !requirement.trim()) {
        res.status(400).json({ error: 'Requirement context is required to expand test cases.' });
        return;
      }

      if (typeof category !== 'string' || !VALID_CATEGORIES.has(category)) {
        res.status(400).json({ error: 'Invalid test category specified.' });
        return;
      }

      const safeCount = Math.min(Math.max(Number(count) || 3, 1), 6);
      const titlesList = Array.isArray(existingTitles)
        ? existingTitles.filter((t): t is string => typeof t === 'string')
        : [];
      const reqList = Array.isArray(requirements)
        ? requirements.filter(
            (r): r is { id: string; title: string } =>
              Boolean(r && typeof r.id === 'string' && typeof r.title === 'string'),
          )
        : [];
      const validReqIds = reqList.map((r) => r.id);

      const ai = getGeminiClient();

      const response = await generateWithFallback(ai, {
        contents: `Generate ${safeCount} brand-new, non-duplicate "${category}" manual QA test cases for the following feature.

Suite: ${suiteTitle}
Feature Requirement:
${requirement.trim()}
${apiContext ? `\nAPI Context:\n${apiContext}` : ''}

Tracked Requirements (link each new test case via requirementIds):
${reqList.map((r) => `- ${r.id}: ${r.title}`).join('\n') || '(none)'}

Existing test cases already covered (DO NOT duplicate or rephrase these):
${titlesList.map((t, i) => `${i + 1}. ${t}`).join('\n') || '(none)'}

Return strictly ${safeCount} new test cases with category set to "${category}".`,
        config: {
          systemInstruction:
            'You are a Principal SQA Engineer expanding an existing manual QA test suite with deep, non-overlapping scenarios. Provide concrete test data, clear numbered steps, verifiable expectedResults, requirementIds for traceability, and apiDetails when applicable.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              testCases: {
                type: Type.ARRAY,
                items: TEST_CASE_ITEM_SCHEMA,
              },
            },
            required: ['testCases'],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      const parsed = JSON.parse(rawText) as { testCases?: Array<Record<string, unknown>> };
      const nextBase = titlesList.length + 1;
      const newCases = Array.isArray(parsed.testCases)
        ? parsed.testCases.map((tc, idx) =>
            sanitizeTestCase({ ...tc, category }, nextBase + idx, validReqIds),
          )
        : [];

      res.json({ testCases: newCases });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/agent/generate-data', async (req: Request, res: Response) => {
    try {
      const {
        structure = '',
        sample = '',
        format = 'json',
        constraint = 'valid',
        recordCount = 10,
        projectName = '',
      } = req.body ?? {};

      if (typeof structure !== 'string' || structure.trim().length < 5) {
        res.status(400).json({
          error: 'Please define your test data structure (at least 5 characters).',
        });
        return;
      }

      if (structure.length > 10000) {
        res.status(400).json({
          error: 'Test data structure must be 10,000 characters or fewer.',
        });
        return;
      }

      const safeSample = typeof sample === 'string' ? sample.trim().slice(0, 2000) : '';
      const safeCount = Math.min(Math.max(Math.round(Number(recordCount) || 10), 1), 50);

      const formatLabels: Record<string, string> = {
        json: 'Valid pretty-printed JSON array of objects (strict RFC 8259 JSON, no trailing commas)',
        csv: 'RFC 4180 CSV with header row on line 1 and properly quoted fields',
        sql: 'Standard SQL INSERT INTO statements (infer a clean table name from the schema)',
        xml: 'Well-formed XML document with a root wrapper element and repeating record elements',
        yaml: 'Clean, properly indented YAML sequence of mappings',
        form: 'URL-encoded or key=value lines separated by blank lines per record',
      };

      const constraintGuidance: Record<string, string> = {
        valid:
          'Generate realistic, diverse, schema-compliant VALID test records suitable for positive functional QA testing.',
        invalid:
          'Generate INVALID test records designed for negative QA testing (missing required fields, malformed emails/dates, wrong types, invalid enum values, format violations).',
        boundary:
          'Generate BOUNDARY & EDGE CASE test records (min/max lengths, zero, negative numbers, leap-year/epoch dates, whitespace-only strings, Unicode/accents, extreme precision).',
        security:
          'Generate safe QA SECURITY testing strings (SQL injection test strings, XSS script payloads, path traversal patterns, template injection tokens, overly long inputs) to test input sanitization and validation.',
        mixed:
          'Generate a balanced QA dataset mixing valid records (~40%), invalid records (~30%), and boundary/edge records (~30%) so a tester can run a comprehensive sweep.',
      };

      const formatSpec = formatLabels[format] || formatLabels.json;
      const constraintSpec = constraintGuidance[constraint] || constraintGuidance.valid;

      const ai = getGeminiClient();

      const response = await generateWithFallback(ai, {
        contents: `Generate exactly ${safeCount} test data records.
${projectName ? `Project: ${projectName}\n` : ''}
Test Data Structure:
${structure.trim()}

${safeSample ? `Sample Reference Record:\n${safeSample}\n` : ''}
Output Format Requirement: ${formatSpec}
Constraint Mode: ${constraintSpec}

Important:
- Return strictly ${safeCount} records inside formattedOutput.
- Do NOT wrap formattedOutput in markdown code fences.
- Make every record distinct and realistic for software QA testing.`,
        config: {
          systemInstruction:
            'You are a Principal SQA Engineer and Test Data Architect. Produce strictly formatted, realistic, non-repetitive test datasets tailored to the exact schema, sample, format, and QA constraint requested.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: {
                type: Type.STRING,
                description: 'Concise dataset title (3-7 words).',
              },
              summary: {
                type: Type.STRING,
                description: '1-2 sentence summary of what this dataset tests.',
              },
              formattedOutput: {
                type: Type.STRING,
                description: 'The complete generated test data in the requested format without markdown fences.',
              },
              qaNotes: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '2-4 short notes highlighting notable valid/invalid/boundary patterns included in the dataset.',
              },
            },
            required: ['title', 'summary', 'formattedOutput', 'qaNotes'],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        throw new Error('The AI Test Data Generator returned an empty response. Please try again.');
      }

      const parsed = JSON.parse(rawText) as {
        title?: string;
        summary?: string;
        formattedOutput?: string;
        qaNotes?: unknown[];
      };

      let formattedOutput = (parsed.formattedOutput ?? '').trim();
      formattedOutput = formattedOutput
        .replace(/^```[a-zA-Z]*\n?/, '')
        .replace(/\n?```$/, '')
        .trim();

      res.json({
        title: parsed.title?.trim() || 'Generated Test Dataset',
        summary: parsed.summary?.trim() || '',
        formattedOutput,
        qaNotes: Array.isArray(parsed.qaNotes)
          ? parsed.qaNotes.filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
          : [],
        format,
        constraint,
        recordCount: safeCount,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/automation/generate-framework', async (req: Request, res: Response) => {
    try {
      const {
        projectKey = 'QA',
        projectName = 'QA Project',
        framework = 'playwright-ts',
        architecture = 'pom',
        baseUrl = 'https://staging.example.com',
        apiBaseUrl = 'https://api-staging.example.com',
        modules = [],
      } = req.body ?? {};

      if (!Array.isArray(modules) || modules.length === 0) {
        res.status(400).json({
          error: 'At least one feature module with test cases is required to generate a framework.',
        });
        return;
      }

      const safeModules = modules.slice(0, 6).map((mod: Record<string, unknown>) => ({
        suiteTitle: String(mod.suiteTitle || 'Feature Module').slice(0, 120),
        testCases: Array.isArray(mod.testCases)
          ? mod.testCases.slice(0, 12).map((tc: Record<string, unknown>) => ({
              id: String(tc.id || 'TC-001'),
              title: String(tc.title || '').slice(0, 160),
              category: String(tc.category || 'positive'),
              priority: String(tc.priority || 'P1'),
              steps: Array.isArray(tc.steps) ? tc.steps.slice(0, 8).map(String) : [],
              expectedResults: Array.isArray(tc.expectedResults)
                ? tc.expectedResults.slice(0, 5).map(String)
                : [],
              testData: typeof tc.testData === 'string' ? tc.testData.slice(0, 300) : '',
            }))
          : [],
      }));

      const frameworkDescriptions: Record<string, string> = {
        'playwright-ts': 'Playwright Test with TypeScript, async/await, resilient getByTestId/getByRole locators',
        'playwright-python': 'Playwright with Python 3.12 and pytest-playwright fixtures, resilient get_by_test_id/get_by_role locators',
        'playwright-java': 'Playwright for Java 21 with JUnit 5, Page Objects, and resilient getByTestId/getByRole locators',
        'playwright-dotnet': 'Microsoft.Playwright for .NET 8 with NUnit, async/await Page Objects, and resilient GetByTestId/GetByRole locators',
        'cypress-ts': 'Cypress 14 with TypeScript, custom commands, cy.intercept API stubs, and fixtures',
        'selenium-java': 'Selenium 4 with Java 21, TestNG, WebDriverWait, and PageFactory/By locators',
        'selenium-python': 'Selenium 4 with Python 3.12, Pytest fixtures, WebDriverWait, and POM classes',
        'webdriverio-ts': 'WebdriverIO v9 with TypeScript, Mocha runner, and resilient Page Objects',
        'api-playwright': 'Playwright APIRequestContext with TypeScript, JSON schema assertions, and auth helpers',
      };

      const archDescriptions: Record<string, string> = {
        pom: 'Page Object Model (POM) separating page objects, spec files, environment config, and self-healing locator helpers',
        screenplay: 'Screenplay Pattern separating Actors, Tasks, Questions, and Targets per module',
        hybrid: 'Hybrid Data-Driven POM with shared fixtures, environment matrix, and reusable assertion helpers',
      };

      const ai = getGeminiClient();

      const response = await generateWithFallback(ai, {
        contents: `Design and generate a clean, production-grade, project-based Test Automation Framework.

Project: ${String(projectName).slice(0, 100)} (${String(projectKey).slice(0, 16)})
Framework: ${frameworkDescriptions[String(framework)] || frameworkDescriptions['playwright-ts']}
Architecture: ${archDescriptions[String(architecture)] || archDescriptions.pom}
Default Base URL: ${String(baseUrl).slice(0, 200)}
Default API Base URL: ${String(apiBaseUrl).slice(0, 200)}

Modules & Test Cases to cover:
${JSON.stringify(safeModules, null, 2)}

Generate 5 to 8 well-structured files:
1. Project manifest / config (e.g. package.json or pom.xml or pyproject.toml)
2. Environment configuration loader reading TEST_ENV / BASE_URL / API_BASE_URL
3. Self-healing resilient locator helper utility (tries primary selector then fallback selectors and logs drift)
4. One Page Object / Task module file per Feature Suite
5. One executable Spec / Test file per Feature Suite covering ALL listed test cases with concrete assertions and linked test case IDs.

Keep file paths strictly relative (e.g., "pages/auth.page.ts", "specs/auth.spec.ts") with no leading slash and no "..".`,
        config: {
          systemInstruction:
            'You are a Principal SDET & Test Automation Architect. Generate clean, idiomatic, runnable, modular automation framework code using resilient selectors and clear environment configuration.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: {
                type: Type.STRING,
                description: 'Concise 1-2 sentence architectural summary of the generated framework.',
              },
              files: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    path: { type: Type.STRING },
                    moduleName: { type: Type.STRING },
                    kind: {
                      type: Type.STRING,
                      description: 'One of: config, page-object, spec, fixture, helper, readme',
                    },
                    language: {
                      type: Type.STRING,
                      description: 'One of: typescript, javascript, java, python, json, markdown',
                    },
                    content: { type: Type.STRING },
                    linkedTestCaseIds: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                  },
                  required: ['path', 'moduleName', 'kind', 'language', 'content', 'linkedTestCaseIds'],
                },
              },
            },
            required: ['summary', 'files'],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        throw new Error('The AI Framework Generator returned an empty response. Please retry.');
      }

      const parsed = JSON.parse(rawText) as {
        summary?: string;
        files?: Array<Record<string, unknown>>;
      };

      const validKinds = new Set(['config', 'page-object', 'spec', 'fixture', 'helper', 'readme']);
      const validLangs = new Set(['typescript', 'javascript', 'java', 'python', 'json', 'markdown']);

      const cleanFiles = (Array.isArray(parsed.files) ? parsed.files : [])
        .map((f) => {
          const cleanPath = String(f.path || '')
            .replace(/\\/g, '/')
            .trim()
            .replace(/^\/+/, '');
          if (!cleanPath || cleanPath.includes('..') || cleanPath.includes('\0')) return null;
          return {
            path: cleanPath,
            moduleName: String(f.moduleName || 'Core Framework'),
            kind: validKinds.has(String(f.kind)) ? String(f.kind) : 'spec',
            language: validLangs.has(String(f.language)) ? String(f.language) : 'typescript',
            content: String(f.content || ''),
            linkedTestCaseIds: Array.isArray(f.linkedTestCaseIds)
              ? f.linkedTestCaseIds.filter((id): id is string => typeof id === 'string')
              : [],
          };
        })
        .filter((f): f is NonNullable<typeof f> => Boolean(f && f.content.trim()));

      res.json({
        summary: parsed.summary?.trim() || 'Generated modular project automation framework.',
        files: cleanFiles,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/automation/self-heal', async (req: Request, res: Response) => {
    try {
      const {
        framework = 'playwright-ts',
        brokenSelector = '',
        stepDescription = '',
        domSnippet = '',
        filePath = '',
        currentCodeLine = '',
        knowledgeBaseContext = '',
      } = req.body ?? {};

      if (typeof brokenSelector !== 'string' || !brokenSelector.trim()) {
        res.status(400).json({ error: 'Provide the broken locator/selector to diagnose.' });
        return;
      }
      if (typeof domSnippet !== 'string' || domSnippet.trim().length < 5) {
        res.status(400).json({ error: 'Provide the current DOM/HTML snippet around the target element.' });
        return;
      }

      const ai = getGeminiClient();

      const response = await generateWithFallback(ai, {
        contents: `Diagnose this broken UI test locator and generate a self-healed resilient locator.

Framework: ${String(framework).slice(0, 40)}
File: ${String(filePath).slice(0, 160)}
Step Description: ${String(stepDescription).slice(0, 300)}
Broken Selector: ${brokenSelector.trim().slice(0, 300)}
${currentCodeLine ? `Current Code Line: ${String(currentCodeLine).slice(0, 300)}\n` : ''}${typeof knowledgeBaseContext === 'string' && knowledgeBaseContext.trim() ? `Project Knowledge Base (locator/convention rules):\n${knowledgeBaseContext.trim().slice(0, 2500)}\n` : ''}
Updated DOM Snippet:
${domSnippet.trim().slice(0, 4000)}

Prefer stable attributes in priority order: data-testid / data-cy -> accessible role + name -> aria-label -> unique name/placeholder -> semantic CSS. Avoid brittle auto-generated class names or deep nth-child paths.`,
        config: {
          systemInstruction:
            'You are an AI Self-Healing Test Automation Engine. Analyze DOM drift, explain why the previous locator broke, return the most resilient healed selector, two fallback selectors, confidence (0-100), and the updated code line for the requested framework.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              healedSelector: { type: Type.STRING },
              fallbackSelectors: { type: Type.ARRAY, items: { type: Type.STRING } },
              confidence: { type: Type.INTEGER },
              rootCause: { type: Type.STRING },
              explanation: { type: Type.STRING },
              suggestedCodeSnippet: { type: Type.STRING },
            },
            required: [
              'healedSelector',
              'fallbackSelectors',
              'confidence',
              'rootCause',
              'explanation',
              'suggestedCodeSnippet',
            ],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        throw new Error('Self-healing engine returned an empty response. Please retry.');
      }

      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      res.json({
        healedSelector: String(parsed.healedSelector || brokenSelector),
        fallbackSelectors: Array.isArray(parsed.fallbackSelectors)
          ? parsed.fallbackSelectors.filter((s): s is string => typeof s === 'string')
          : [],
        confidence: Math.min(100, Math.max(1, Math.round(Number(parsed.confidence) || 90))),
        rootCause: String(parsed.rootCause || 'Element attributes or DOM hierarchy changed.'),
        explanation: String(parsed.explanation || ''),
        suggestedCodeSnippet: String(parsed.suggestedCodeSnippet || ''),
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/automation/convert-flow', async (req: Request, res: Response) => {
    try {
      const {
        flowName = 'Recorded User Flow',
        framework = 'playwright-ts',
        startUrl = 'https://staging.example.com',
        existingTestCaseTitle = '',
        steps = [],
      } = req.body ?? {};

      if (!Array.isArray(steps) || steps.length === 0) {
        res.status(400).json({ error: 'Record at least one interaction step first.' });
        return;
      }

      const safeSteps = steps.slice(0, 40).map((s: Record<string, unknown>) => ({
        action: String(s.action || 'click'),
        targetLabel: String(s.targetLabel || '').slice(0, 120),
        selector: String(s.selector || '').slice(0, 200),
        value: typeof s.value === 'string' ? s.value.slice(0, 200) : '',
        expectedOutcome: String(s.expectedOutcome || '').slice(0, 240),
      }));

      const ai = getGeminiClient();

      const response = await generateWithFallback(ai, {
        contents: `Convert this recorded browser flow into BOTH clean manual QA test case steps (to update an existing manual test case) AND an executable automation spec for ${String(framework)}.

Flow Name: ${String(flowName).slice(0, 120)}
Start URL: ${String(startUrl).slice(0, 240)}
${existingTestCaseTitle ? `Target Existing Manual Test Case: ${String(existingTestCaseTitle).slice(0, 180)}\n` : ''}
Recorded Steps:
${JSON.stringify(safeSteps, null, 2)}`,
        config: {
          systemInstruction:
            'You are a Principal QA & Automation Engineer. Transform captured UI interaction steps into crisp, human-readable Manual QA steps, expected results, test data summary, and a clean executable test spec.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              manualSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
              expectedResults: { type: Type.ARRAY, items: { type: Type.STRING } },
              testData: { type: Type.STRING },
              specFilePath: { type: Type.STRING },
              specCode: { type: Type.STRING },
            },
            required: ['manualSteps', 'expectedResults', 'testData', 'specFilePath', 'specCode'],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        throw new Error('Flow converter returned an empty response. Please retry.');
      }

      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      const cleanPath =
        String(parsed.specFilePath || 'specs/recorded-flow.spec.ts')
          .replace(/\\/g, '/')
          .replace(/^\/+/, '')
          .replace(/\.\./g, '') || 'specs/recorded-flow.spec.ts';

      res.json({
        manualSteps: Array.isArray(parsed.manualSteps)
          ? parsed.manualSteps.filter((s): s is string => typeof s === 'string')
          : [],
        expectedResults: Array.isArray(parsed.expectedResults)
          ? parsed.expectedResults.filter((s): s is string => typeof s === 'string')
          : [],
        testData: String(parsed.testData || ''),
        specFilePath: cleanPath,
        specCode: String(parsed.specCode || ''),
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // --- Live No-Code Website Recorder Session Bridge ---
  interface ScannedControlSnapshot {
    label: string;
    selector: string;
    playwrightLocator: string;
    tier: 'data-testid' | 'role' | 'label' | 'placeholder' | 'semantic-css';
    region: 'nav' | 'form' | 'table' | 'modal' | 'auth' | 'search-filter' | 'crud' | 'content';
    elementType: string;
    inputType?: string;
    required?: boolean;
    options?: string[];
  }

  interface LiveRecorderStepRecord {
    id: string;
    action:
      | 'navigate'
      | 'click'
      | 'fill'
      | 'select'
      | 'check'
      | 'assert-text'
      | 'assert-url'
      | 'api-wait';
    targetLabel: string;
    selector: string;
    fallbackSelectors: string[];
    value?: string;
    expectedOutcome: string;
    timestamp: string;
    // Optional rich Explore System capture metadata
    eventKind?: 'action' | 'route' | 'screen-scan' | 'validation-error' | 'flow-marker';
    pageUrl?: string;
    routePath?: string;
    pageTitle?: string;
    playwrightLocator?: string;
    locatorTier?: 'data-testid' | 'role' | 'label' | 'placeholder' | 'semantic-css';
    region?: 'nav' | 'form' | 'table' | 'modal' | 'auth' | 'search-filter' | 'crud' | 'content';
    elementType?: string;
    inputType?: string;
    required?: boolean;
    options?: string[];
    flowLabel?: string;
    scannedControls?: ScannedControlSnapshot[];
  }

  interface LiveRecorderSessionRecord {
    sessionId: string;
    flowName: string;
    startUrl: string;
    active: boolean;
    createdAt: string;
    updatedAt: string;
    expiresAt: number;
    steps: LiveRecorderStepRecord[];
  }

  const VALID_RECORDER_ACTIONS = new Set<LiveRecorderStepRecord['action']>([
    'navigate',
    'click',
    'fill',
    'select',
    'check',
    'assert-text',
    'assert-url',
    'api-wait',
  ]);
  const VALID_EVENT_KINDS = new Set<NonNullable<LiveRecorderStepRecord['eventKind']>>([
    'action',
    'route',
    'screen-scan',
    'validation-error',
    'flow-marker',
  ]);
  const VALID_STEP_TIERS = new Set<NonNullable<LiveRecorderStepRecord['locatorTier']>>([
    'data-testid',
    'role',
    'label',
    'placeholder',
    'semantic-css',
  ]);
  const VALID_STEP_REGIONS = new Set<NonNullable<LiveRecorderStepRecord['region']>>([
    'nav',
    'form',
    'table',
    'modal',
    'auth',
    'search-filter',
    'crud',
    'content',
  ]);
  const SESSION_ID_RE = /^[a-f0-9]{24,64}$/;
  const SESSION_TTL_MS = 2 * 60 * 60 * 1000;
  const MAX_ACTIVE_SESSIONS = 100;
  const MAX_STEPS_PER_SESSION = 400;
  const recorderSessions = new Map<string, LiveRecorderSessionRecord>();

  function pruneExpiredRecorderSessions() {
    const now = Date.now();
    for (const [id, session] of recorderSessions.entries()) {
      if (session.expiresAt <= now) {
        recorderSessions.delete(id);
      }
    }
    if (recorderSessions.size > MAX_ACTIVE_SESSIONS) {
      const oldest = Array.from(recorderSessions.values())
        .sort((a, b) => a.expiresAt - b.expiresAt)
        .slice(0, recorderSessions.size - MAX_ACTIVE_SESSIONS);
      for (const s of oldest) {
        recorderSessions.delete(s.sessionId);
      }
    }
  }

  function sanitizeHttpUrl(raw: unknown, fallback: string): string {
    if (typeof raw !== 'string') return fallback;
    const trimmed = raw.trim().slice(0, 300);
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.toString();
      }
    } catch {
      // fallback
    }
    return fallback;
  }

  app.post('/api/recorder/sessions', (req: Request, res: Response) => {
    pruneExpiredRecorderSessions();
    const flowName =
      typeof req.body?.flowName === 'string' && req.body.flowName.trim()
        ? req.body.flowName.trim().slice(0, 120)
        : 'Live Website Flow';
    const startUrl = sanitizeHttpUrl(req.body?.startUrl, 'https://staging.example.com');
    const sessionId = crypto.randomBytes(16).toString('hex');
    const now = new Date().toISOString();

    const record: LiveRecorderSessionRecord = {
      sessionId,
      flowName,
      startUrl,
      active: true,
      createdAt: now,
      updatedAt: now,
      expiresAt: Date.now() + SESSION_TTL_MS,
      steps: [],
    };
    recorderSessions.set(sessionId, record);

    res.status(201).json({
      sessionId: record.sessionId,
      flowName: record.flowName,
      startUrl: record.startUrl,
      active: record.active,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      steps: record.steps,
    });
  });

  app.get('/api/recorder/sessions/:sessionId', (req: Request, res: Response) => {
    pruneExpiredRecorderSessions();
    const sessionId = String(req.params.sessionId || '');
    if (!SESSION_ID_RE.test(sessionId)) {
      res.status(400).json({ error: 'Invalid recorder session ID.' });
      return;
    }
    const record = recorderSessions.get(sessionId);
    if (!record) {
      res.status(404).json({ error: 'Recorder session not found or expired.' });
      return;
    }
    res.json({
      sessionId: record.sessionId,
      flowName: record.flowName,
      startUrl: record.startUrl,
      active: record.active,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      steps: record.steps,
    });
  });

  app.delete('/api/recorder/sessions/:sessionId', (req: Request, res: Response) => {
    const sessionId = String(req.params.sessionId || '');
    if (SESSION_ID_RE.test(sessionId)) {
      const record = recorderSessions.get(sessionId);
      if (record) {
        record.active = false;
        record.updatedAt = new Date().toISOString();
      }
    }
    res.json({ ok: true });
  });

  // Scoped non-credentialed CORS for live step ingestion from external websites
  app.options('/api/recorder/sessions/:sessionId/steps', (req: Request, res: Response) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '*';
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Vary', 'Origin');
    res.status(204).end();
  });

  app.post('/api/recorder/sessions/:sessionId/steps', (req: Request, res: Response) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '*';
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');

    pruneExpiredRecorderSessions();
    const sessionId = String(req.params.sessionId || '');
    if (!SESSION_ID_RE.test(sessionId)) {
      res.status(400).json({ error: 'Invalid recorder session ID.' });
      return;
    }

    const record = recorderSessions.get(sessionId);
    if (!record || !record.active) {
      res.status(404).json({ error: 'Recording session is inactive or expired.' });
      return;
    }
    if (record.steps.length >= MAX_STEPS_PER_SESSION) {
      res.status(429).json({ error: 'Maximum step limit reached for this recording session.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawAction = String(body.action || 'click') as LiveRecorderStepRecord['action'];
    const action = VALID_RECORDER_ACTIONS.has(rawAction) ? rawAction : 'click';
    const targetLabel = String(body.targetLabel || 'UI Element').trim().slice(0, 140) || 'UI Element';
    const selector = String(body.selector || 'body').trim().slice(0, 240) || 'body';
    const fallbackSelectors = Array.isArray(body.fallbackSelectors)
      ? body.fallbackSelectors
          .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
          .map((x) => x.trim().slice(0, 220))
          .slice(0, 4)
      : [];

    const isSensitive =
      body.isPassword === true || /password|passcode|secret|cvv|ssn/i.test(`${targetLabel} ${selector}`);
    const rawVal = typeof body.value === 'string' ? body.value.slice(0, 220) : undefined;
    const value = rawVal !== undefined ? (isSensitive ? '********' : rawVal) : undefined;
    const expectedOutcome =
      typeof body.expectedOutcome === 'string' && body.expectedOutcome.trim()
        ? body.expectedOutcome.trim().slice(0, 240)
        : `Verifies "${targetLabel}" responds cleanly.`;

    const rawEventKind = String(body.eventKind || '');
    const eventKind = VALID_EVENT_KINDS.has(
      rawEventKind as NonNullable<LiveRecorderStepRecord['eventKind']>,
    )
      ? (rawEventKind as NonNullable<LiveRecorderStepRecord['eventKind']>)
      : undefined;
    const rawTier = String(body.locatorTier || '');
    const locatorTier = VALID_STEP_TIERS.has(
      rawTier as NonNullable<LiveRecorderStepRecord['locatorTier']>,
    )
      ? (rawTier as NonNullable<LiveRecorderStepRecord['locatorTier']>)
      : undefined;
    const rawRegion = String(body.region || '');
    const region = VALID_STEP_REGIONS.has(
      rawRegion as NonNullable<LiveRecorderStepRecord['region']>,
    )
      ? (rawRegion as NonNullable<LiveRecorderStepRecord['region']>)
      : undefined;
    const pageUrl =
      typeof body.pageUrl === 'string' && body.pageUrl.trim()
        ? body.pageUrl.trim().slice(0, 320)
        : undefined;
    const routePath =
      typeof body.routePath === 'string' && body.routePath.trim()
        ? body.routePath.trim().slice(0, 180)
        : undefined;
    const pageTitle =
      typeof body.pageTitle === 'string' && body.pageTitle.trim()
        ? body.pageTitle.trim().slice(0, 140)
        : undefined;
    const playwrightLocator =
      typeof body.playwrightLocator === 'string' && body.playwrightLocator.trim()
        ? body.playwrightLocator.trim().slice(0, 260)
        : undefined;
    const elementType =
      typeof body.elementType === 'string' && body.elementType.trim()
        ? body.elementType.trim().slice(0, 40)
        : undefined;
    const inputType =
      typeof body.inputType === 'string' && body.inputType.trim()
        ? body.inputType.trim().slice(0, 40)
        : undefined;
    const required = typeof body.required === 'boolean' ? body.required : undefined;
    const options = Array.isArray(body.options)
      ? body.options
          .filter((o): o is string => typeof o === 'string' && o.trim().length > 0)
          .map((o) => o.trim().slice(0, 80))
          .slice(0, 15)
      : undefined;
    const flowLabel =
      typeof body.flowLabel === 'string' && body.flowLabel.trim()
        ? body.flowLabel.trim().slice(0, 100)
        : undefined;
    const scannedControls: ScannedControlSnapshot[] | undefined = Array.isArray(
      body.scannedControls,
    )
      ? body.scannedControls
          .slice(0, 40)
          .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
          .map((c) => {
            const cTier = String(c.tier || '');
            const cRegion = String(c.region || '');
            return {
              label: String(c.label || 'Control').trim().slice(0, 100),
              selector: String(c.selector || '').trim().slice(0, 220),
              playwrightLocator: String(c.playwrightLocator || c.selector || '')
                .trim()
                .slice(0, 240),
              tier: VALID_STEP_TIERS.has(
                cTier as NonNullable<LiveRecorderStepRecord['locatorTier']>,
              )
                ? (cTier as ScannedControlSnapshot['tier'])
                : 'semantic-css',
              region: VALID_STEP_REGIONS.has(
                cRegion as NonNullable<LiveRecorderStepRecord['region']>,
              )
                ? (cRegion as ScannedControlSnapshot['region'])
                : 'content',
              elementType: String(c.elementType || 'element').trim().slice(0, 40),
              inputType:
                typeof c.inputType === 'string' && c.inputType.trim()
                  ? c.inputType.trim().slice(0, 40)
                  : undefined,
              required: typeof c.required === 'boolean' ? c.required : undefined,
              options: Array.isArray(c.options)
                ? c.options
                    .filter((o): o is string => typeof o === 'string' && o.trim().length > 0)
                    .map((o) => o.trim().slice(0, 80))
                    .slice(0, 12)
                : undefined,
            };
          })
          .filter((c) => c.selector.length > 0)
      : undefined;

    const now = new Date().toISOString();
    const step: LiveRecorderStepRecord = {
      id: `rs-live-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      action,
      targetLabel,
      selector,
      fallbackSelectors,
      value,
      expectedOutcome,
      timestamp: now,
      ...(eventKind ? { eventKind } : {}),
      ...(pageUrl ? { pageUrl } : {}),
      ...(routePath ? { routePath } : {}),
      ...(pageTitle ? { pageTitle } : {}),
      ...(playwrightLocator ? { playwrightLocator } : {}),
      ...(locatorTier ? { locatorTier } : {}),
      ...(region ? { region } : {}),
      ...(elementType ? { elementType } : {}),
      ...(inputType ? { inputType } : {}),
      ...(required !== undefined ? { required } : {}),
      ...(options && options.length > 0 ? { options } : {}),
      ...(flowLabel ? { flowLabel } : {}),
      ...(scannedControls && scannedControls.length > 0 ? { scannedControls } : {}),
    };

    record.steps.push(step);
    record.updatedAt = now;
    record.expiresAt = Date.now() + SESSION_TTL_MS;

    res.status(201).json({ step, totalSteps: record.steps.length });
  });

  // Zero-dependency, DOM-safe (no innerHTML) floating Capture Agent script
  // Supports both Play & Record (default) and Explore System (?mode=explore)
  app.get('/api/recorder/agent.js', (req: Request, res: Response) => {
    const sessionId = String(req.query.session || '');
    const isExploreMode = String(req.query.mode || '').toLowerCase() === 'explore';
    if (!SESSION_ID_RE.test(sessionId)) {
      res.status(400).type('application/javascript').send('// Invalid recording session ID.');
      return;
    }

    const protoHeader = req.headers['x-forwarded-proto'];
    const proto =
      typeof protoHeader === 'string' && protoHeader.split(',')[0].trim() === 'https'
        ? 'https'
        : req.protocol || 'http';
    const hostHeader = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000';
    const rawHost = String(Array.isArray(hostHeader) ? hostHeader[0] : hostHeader)
      .split(',')[0]
      .trim();
    const host = /^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(rawHost) ? rawHost : 'localhost:3000';
    const endpoint = `${proto}://${host}/api/recorder/sessions/${sessionId}/steps`;

    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(`(function () {
  if (window.__IT_RECORDER_ACTIVE__) {
    return;
  }
  window.__IT_RECORDER_ACTIVE__ = true;

  var ENDPOINT = ${JSON.stringify(endpoint)};
  var EXPLORE_MODE = ${JSON.stringify(isExploreMode)};
  var paused = false;
  var assertMode = false;
  var flowInputOpen = false;
  var currentFlowLabel = '';
  var stepCount = 0;
  var capturedRoutes = {};
  var capturedLocators = {};

  function cssEscape(val) {
    if (window.CSS && typeof window.CSS.escape === 'function') {
      return window.CSS.escape(val);
    }
    return String(val).replace(/([^a-zA-Z0-9_-])/g, '\\\\$1');
  }

  function escQuotes(val) {
    return String(val || '').replace(/\\\\/g, '\\\\\\\\').replace(/'/g, "\\\\'");
  }

  function getRoutePath() {
    var p = window.location.pathname || '/';
    if (window.location.hash && window.location.hash.indexOf('#/') === 0) {
      return window.location.hash.slice(1);
    }
    return p;
  }

  function getElementLabel(el) {
    if (!el) return 'UI Element';
    var aria = el.getAttribute && el.getAttribute('aria-label');
    if (aria && aria.trim()) return aria.trim().slice(0, 80);
    if (el.id) {
      var lbl = document.querySelector('label[for="' + cssEscape(el.id) + '"]');
      if (lbl && lbl.textContent && lbl.textContent.trim()) return lbl.textContent.trim().slice(0, 80);
    }
    var parentLbl = el.closest && el.closest('label');
    if (parentLbl && parentLbl.textContent) {
      var cleanedLbl = parentLbl.textContent.replace(/\\s+/g, ' ').trim();
      if (cleanedLbl) return cleanedLbl.slice(0, 80);
    }
    var placeholder = el.getAttribute && el.getAttribute('placeholder');
    if (placeholder && placeholder.trim()) return placeholder.trim().slice(0, 80);
    var txt = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
    if (txt) return txt.slice(0, 80);
    var name = el.getAttribute && el.getAttribute('name');
    if (name) return name;
    return el.tagName ? el.tagName.toLowerCase() : 'UI Element';
  }

  function inferRole(el) {
    var explicit = el.getAttribute && el.getAttribute('role');
    if (explicit) return explicit.toLowerCase();
    var tag = (el.tagName || '').toLowerCase();
    if (tag === 'button') return 'button';
    if (tag === 'a' && el.getAttribute('href')) return 'link';
    if (tag === 'select') return 'combobox';
    if (tag === 'textarea') return 'textbox';
    if (tag === 'input') {
      var t = (el.type || 'text').toLowerCase();
      if (t === 'submit' || t === 'button' || t === 'reset') return 'button';
      if (t === 'checkbox') return 'checkbox';
      if (t === 'radio') return 'radio';
      if (t === 'search') return 'searchbox';
      return 'textbox';
    }
    return '';
  }

  function inferRegion(el) {
    if (!el || !el.closest) return 'content';
    if (el.closest('[role="dialog"],[aria-modal="true"],dialog,.modal')) return 'modal';
    if (el.closest('nav,[role="navigation"],header')) return 'nav';
    if (el.closest('table,[role="table"],[role="grid"]')) return 'table';
    var form = el.closest('form');
    if (form) {
      var ft = (form.innerText || '').toLowerCase();
      if (/sign in|log in|password|otp|verify/.test(ft)) return 'auth';
      return 'form';
    }
    if (el.type === 'search' || /search|filter/i.test(getElementLabel(el))) return 'search-filter';
    return 'content';
  }

  function buildSelectors(el) {
    var list = [];
    if (!el || el.nodeType !== 1) {
      return { primary: 'body', fallbacks: [], playwright: "page.locator('body')", tier: 'semantic-css' };
    }
    var label = getElementLabel(el);
    var role = inferRole(el);
    var testId = el.getAttribute('data-testid') || el.getAttribute('data-cy') || el.getAttribute('data-test');
    var pwLocator = '';
    var tier = 'semantic-css';

    if (testId) {
      var tidCss = '[data-testid="' + testId.replace(/"/g, '\\\\"') + '"]';
      list.push(tidCss);
      pwLocator = "page.getByTestId('" + escQuotes(testId) + "')";
      tier = 'data-testid';
    }
    var aria = el.getAttribute('aria-label');
    if (aria) {
      list.push('[aria-label="' + aria.replace(/"/g, '\\\\"') + '"]');
      if (!pwLocator && role) {
        pwLocator = "page.getByRole('" + escQuotes(role) + "', { name: '" + escQuotes(aria.trim().slice(0, 60)) + "' })";
        tier = 'role';
      } else if (!pwLocator) {
        pwLocator = "page.getByLabel('" + escQuotes(aria.trim().slice(0, 60)) + "')";
        tier = 'label';
      }
    }
    if (!pwLocator && role && label && label !== el.tagName.toLowerCase() && (role === 'button' || role === 'link' || role === 'tab' || role === 'checkbox' || role === 'radio')) {
      pwLocator = "page.getByRole('" + escQuotes(role) + "', { name: '" + escQuotes(label.slice(0, 60)) + "' })";
      tier = 'role';
    }
    if (el.id) {
      var associatedLbl = document.querySelector('label[for="' + cssEscape(el.id) + '"]');
      if (!pwLocator && associatedLbl && associatedLbl.textContent && associatedLbl.textContent.trim()) {
        pwLocator = "page.getByLabel('" + escQuotes(associatedLbl.textContent.replace(/\\s+/g, ' ').trim().slice(0, 60)) + "')";
        tier = 'label';
      }
      if (!/\\d{4,}/.test(el.id)) list.push('#' + cssEscape(el.id));
    }
    var name = el.getAttribute('name');
    if (name) list.push(el.tagName.toLowerCase() + '[name="' + name.replace(/"/g, '\\\\"') + '"]');
    var placeholder = el.getAttribute('placeholder');
    if (placeholder) {
      list.push(el.tagName.toLowerCase() + '[placeholder="' + placeholder.replace(/"/g, '\\\\"') + '"]');
      if (!pwLocator) {
        pwLocator = "page.getByPlaceholder('" + escQuotes(placeholder.trim().slice(0, 60)) + "')";
        tier = 'placeholder';
      }
    }

    var parts = [];
    var cur = el;
    for (var depth = 0; cur && cur.nodeType === 1 && depth < 4; depth++) {
      var seg = cur.tagName.toLowerCase();
      if (cur.id && !/\\d{4,}/.test(cur.id)) {
        parts.unshift('#' + cssEscape(cur.id));
        break;
      }
      var parent = cur.parentElement;
      if (parent) {
        var siblings = Array.prototype.filter.call(parent.children, function (c) {
          return c.tagName === cur.tagName;
        });
        if (siblings.length > 1) {
          seg += ':nth-of-type(' + (siblings.indexOf(cur) + 1) + ')';
        }
      }
      parts.unshift(seg);
      cur = parent;
    }
    if (parts.length) list.push(parts.join(' > '));

    var unique = [];
    for (var i = 0; i < list.length; i++) {
      if (unique.indexOf(list[i]) === -1) unique.push(list[i]);
    }
    var primary = unique[0] || el.tagName.toLowerCase();
    if (!pwLocator) {
      pwLocator = "page.locator('" + escQuotes(primary) + "')";
      tier = 'semantic-css';
    }
    return { primary: primary, fallbacks: unique.slice(1, 4), playwright: pwLocator, tier: tier };
  }

  function isVisible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    var style = window.getComputedStyle ? window.getComputedStyle(el) : null;
    if (style && (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0')) return false;
    var rect = el.getBoundingClientRect();
    return rect.width > 1 && rect.height > 1;
  }

  // Build floating HUD cleanly without innerHTML
  var hud = document.createElement('div');
  hud.id = '__it-nocode-recorder-hud__';
  hud.setAttribute('data-it-recorder', 'true');
  hud.style.cssText = 'position:fixed;top:14px;right:14px;z-index:2147483647;display:flex;flex-wrap:wrap;align-items:center;gap:8px;max-width:94vw;padding:8px 12px;border-radius:10px;background:#0f172a;color:#f8fafc;font:600 12px/1.2 system-ui,-apple-system,sans-serif;box-shadow:0 10px 28px rgba(15,23,42,0.35);border:1px solid #334155;';

  var dot = document.createElement('span');
  dot.style.cssText = 'width:8px;height:8px;border-radius:9999px;background:#22c55e;display:inline-block;';
  var statusText = document.createElement('span');
  statusText.textContent = EXPLORE_MODE ? 'EXPLORE · 0 routes · 0 locators' : 'REC · 0 steps';

  function makeBtn(label, bg) {
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.style.cssText = 'border:0;border-radius:6px;padding:5px 9px;font:600 11px/1 system-ui,sans-serif;color:#fff;cursor:pointer;background:' + bg + ';white-space:nowrap;';
    return b;
  }

  var scanBtn = EXPLORE_MODE ? makeBtn('Scan Screen', '#0f766e') : null;
  var assertBtn = makeBtn(EXPLORE_MODE ? 'Capture Error / Assert' : 'Assert Text', '#1d4ed8');
  var flowBtn = EXPLORE_MODE ? makeBtn('Mark Flow', '#475569') : null;
  var pauseBtn = makeBtn('Pause', '#334155');
  var stopBtn = makeBtn('Stop', '#dc2626');

  var flowInputWrap = document.createElement('div');
  flowInputWrap.style.cssText = 'display:none;align-items:center;gap:6px;margin-left:4px;';
  var flowInput = document.createElement('input');
  flowInput.type = 'text';
  flowInput.placeholder = 'Flow name (e.g. Event Registration)';
  flowInput.style.cssText = 'border:1px solid #475569;border-radius:6px;padding:4px 8px;font:500 11px/1.2 system-ui,sans-serif;background:#1e293b;color:#f8fafc;width:190px;outline:none;';
  var flowSaveBtn = makeBtn('Set', '#2563eb');
  flowInputWrap.appendChild(flowInput);
  flowInputWrap.appendChild(flowSaveBtn);

  hud.appendChild(dot);
  hud.appendChild(statusText);
  if (scanBtn) hud.appendChild(scanBtn);
  hud.appendChild(assertBtn);
  if (flowBtn) hud.appendChild(flowBtn);
  hud.appendChild(flowInputWrap);
  hud.appendChild(pauseBtn);
  hud.appendChild(stopBtn);
  document.documentElement.appendChild(hud);

  function countKeys(obj) {
    var c = 0;
    for (var k in obj) {
      if (Object.prototype.hasOwnProperty.call(obj, k)) c += 1;
    }
    return c;
  }

  function updateHud() {
    var rCount = countKeys(capturedRoutes);
    var lCount = countKeys(capturedLocators);
    var flowSuffix = currentFlowLabel ? ' · [' + currentFlowLabel + ']' : '';
    if (assertMode) {
      statusText.textContent = EXPLORE_MODE
        ? 'CLICK ERROR OR TEXT TO CAPTURE · ' + rCount + ' routes'
        : 'PICK ELEMENT TO ASSERT · ' + stepCount + ' steps';
      dot.style.background = '#3b82f6';
    } else if (paused) {
      statusText.textContent = EXPLORE_MODE
        ? 'PAUSED · ' + rCount + ' routes · ' + lCount + ' locators'
        : 'PAUSED · ' + stepCount + ' steps';
      dot.style.background = '#f59e0b';
    } else {
      statusText.textContent = EXPLORE_MODE
        ? 'EXPLORE · ' + rCount + ' routes · ' + lCount + ' locators' + flowSuffix
        : 'REC · ' + stepCount + ' steps';
      dot.style.background = EXPLORE_MODE ? '#22c55e' : '#ef4444';
    }
  }

  function sendStep(payload) {
    stepCount += 1;
    var route = payload.routePath || getRoutePath();
    capturedRoutes[route] = true;
    if (payload.playwrightLocator || (payload.selector && payload.selector.indexOf('url:') !== 0)) {
      capturedLocators[payload.playwrightLocator || payload.selector] = true;
    }
    if (Array.isArray(payload.scannedControls)) {
      for (var i = 0; i < payload.scannedControls.length; i++) {
        capturedLocators[payload.scannedControls[i].playwrightLocator || payload.scannedControls[i].selector] = true;
      }
    }
    var enriched = Object.assign({
      pageUrl: window.location.href,
      routePath: route,
      pageTitle: (document.title || '').trim().slice(0, 140),
      flowLabel: currentFlowLabel || undefined,
    }, payload);
    updateHud();
    try {
      fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(enriched),
        keepalive: true,
      }).catch(function () {});
    } catch (e) {}
  }

  function isInsideHud(target) {
    return target && target.closest && Boolean(target.closest('#__it-nocode-recorder-hud__'));
  }

  function scanVisibleScreen() {
    var nodes = document.querySelectorAll('a[href],button,input:not([type="hidden"]),select,textarea,[role="button"],[role="tab"],[role="menuitem"],[data-testid]');
    var controls = [];
    var seen = {};
    for (var i = 0; i < nodes.length && controls.length < 36; i++) {
      var el = nodes[i];
      if (isInsideHud(el) || !isVisible(el)) continue;
      var sel = buildSelectors(el);
      if (seen[sel.playwright]) continue;
      seen[sel.playwright] = true;
      var tag = (el.tagName || '').toLowerCase();
      var opts = undefined;
      if (tag === 'select' && el.options) {
        opts = [];
        for (var j = 0; j < el.options.length && opts.length < 10; j++) {
          var t = (el.options[j].text || '').trim();
          if (t) opts.push(t.slice(0, 60));
        }
      }
      controls.push({
        label: getElementLabel(el),
        selector: sel.primary,
        playwrightLocator: sel.playwright,
        tier: sel.tier,
        region: inferRegion(el),
        elementType: inferRole(el) || tag,
        inputType: tag === 'input' ? (el.type || 'text') : undefined,
        required: Boolean(el.required || el.getAttribute('aria-required') === 'true'),
        options: opts && opts.length ? opts : undefined,
      });
    }
    var route = getRoutePath();
    sendStep({
      action: 'assert-url',
      eventKind: 'screen-scan',
      targetLabel: 'Screen Scan: ' + (document.title || route),
      selector: 'url:' + route,
      playwrightLocator: "page.locator('body')",
      locatorTier: 'semantic-css',
      region: 'content',
      fallbackSelectors: [],
      value: controls.length + ' visible interactive controls captured on ' + route,
      expectedOutcome: 'Captured ' + controls.length + ' verified interactive controls on ' + route + '.',
      scannedControls: controls,
    });
  }

  function onClick(e) {
    if (paused || isInsideHud(e.target)) return;
    var el = e.target;
    if (assertMode) {
      e.preventDefault();
      e.stopPropagation();
      assertMode = false;
      var assertSel = buildSelectors(el);
      var visibleText = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 180);
      sendStep({
        action: 'assert-text',
        eventKind: EXPLORE_MODE ? 'validation-error' : 'action',
        targetLabel: getElementLabel(el),
        selector: assertSel.primary,
        playwrightLocator: assertSel.playwright,
        locatorTier: assertSel.tier,
        region: inferRegion(el),
        elementType: inferRole(el) || (el.tagName || 'element').toLowerCase(),
        fallbackSelectors: assertSel.fallbacks,
        value: visibleText,
        expectedOutcome: 'Confirms "' + visibleText + '" is visible on the page.',
      });
      updateHud();
      return;
    }

    var interactive = el.closest ? (el.closest('button,a,[role="button"],[role="tab"],[role="menuitem"],input[type="submit"],input[type="button"]') || el) : el;
    if (interactive.tagName === 'INPUT' && ['text', 'email', 'password', 'search', 'number', 'tel', 'url', 'checkbox', 'radio'].indexOf(interactive.type) !== -1) {
      return;
    }
    if (interactive.tagName === 'SELECT' || interactive.tagName === 'TEXTAREA') {
      return;
    }
    var sel = buildSelectors(interactive);
    var label = getElementLabel(interactive);
    sendStep({
      action: 'click',
      eventKind: 'action',
      targetLabel: label,
      selector: sel.primary,
      playwrightLocator: sel.playwright,
      locatorTier: sel.tier,
      region: inferRegion(interactive),
      elementType: inferRole(interactive) || (interactive.tagName || 'button').toLowerCase(),
      fallbackSelectors: sel.fallbacks,
      expectedOutcome: 'Clicks "' + label + '" and updates UI state.',
    });
  }

  function onChange(e) {
    if (paused || isInsideHud(e.target)) return;
    var el = e.target;
    if (!el || !el.tagName) return;
    var tag = el.tagName.toUpperCase();
    var sel = buildSelectors(el);
    var label = getElementLabel(el);
    var isReq = Boolean(el.required || el.getAttribute('aria-required') === 'true');

    if (tag === 'SELECT') {
      var optText = el.options && el.selectedIndex >= 0 ? el.options[el.selectedIndex].text : el.value;
      var allOpts = [];
      if (el.options) {
        for (var i = 0; i < el.options.length && allOpts.length < 12; i++) {
          var ot = (el.options[i].text || '').trim();
          if (ot) allOpts.push(ot.slice(0, 60));
        }
      }
      sendStep({
        action: 'select',
        eventKind: 'action',
        targetLabel: label,
        selector: sel.primary,
        playwrightLocator: sel.playwright,
        locatorTier: sel.tier,
        region: inferRegion(el),
        elementType: 'combobox',
        required: isReq,
        options: allOpts,
        fallbackSelectors: sel.fallbacks,
        value: String(optText || el.value || '').slice(0, 120),
        expectedOutcome: 'Selects "' + String(optText || el.value) + '" in "' + label + '".',
      });
      return;
    }

    if (tag === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio')) {
      sendStep({
        action: 'check',
        eventKind: 'action',
        targetLabel: label,
        selector: sel.primary,
        playwrightLocator: sel.playwright,
        locatorTier: sel.tier,
        region: inferRegion(el),
        elementType: el.type,
        inputType: el.type,
        required: isReq,
        fallbackSelectors: sel.fallbacks,
        value: String(Boolean(el.checked)),
        expectedOutcome: (el.checked ? 'Checks' : 'Unchecks') + ' "' + label + '".',
      });
      return;
    }

    if (tag === 'INPUT' || tag === 'TEXTAREA') {
      var isPwd = el.type === 'password';
      sendStep({
        action: 'fill',
        eventKind: 'action',
        targetLabel: label,
        selector: sel.primary,
        playwrightLocator: sel.playwright,
        locatorTier: sel.tier,
        region: inferRegion(el),
        elementType: tag === 'TEXTAREA' ? 'textarea' : 'textbox',
        inputType: tag === 'INPUT' ? (el.type || 'text') : 'textarea',
        required: isReq,
        fallbackSelectors: sel.fallbacks,
        value: isPwd ? '********' : String(el.value || '').slice(0, 180),
        isPassword: isPwd,
        expectedOutcome: 'Populates "' + label + '" field.',
      });
    }
  }

  var lastHref = window.location.href;
  function checkUrlChange() {
    if (paused) return;
    if (window.location.href !== lastHref) {
      lastHref = window.location.href;
      var r = getRoutePath();
      sendStep({
        action: 'navigate',
        eventKind: 'route',
        targetLabel: 'Navigate to ' + r,
        selector: 'url:' + r,
        fallbackSelectors: [],
        value: window.location.href,
        expectedOutcome: 'Page navigates cleanly to ' + r + '.',
      });
    }
  }
  var origPushState = history.pushState;
  var origReplaceState = history.replaceState;
  history.pushState = function () {
    var ret = origPushState.apply(this, arguments);
    window.setTimeout(checkUrlChange, 150);
    return ret;
  };
  history.replaceState = function () {
    var ret = origReplaceState.apply(this, arguments);
    window.setTimeout(checkUrlChange, 150);
    return ret;
  };
  window.addEventListener('popstate', checkUrlChange);
  window.addEventListener('hashchange', checkUrlChange);
  var urlTimer = window.setInterval(checkUrlChange, 700);

  document.addEventListener('click', onClick, true);
  document.addEventListener('change', onChange, true);

  if (scanBtn) {
    scanBtn.addEventListener('click', function () {
      scanVisibleScreen();
    });
  }

  assertBtn.addEventListener('click', function () {
    assertMode = !assertMode;
    updateHud();
  });

  if (flowBtn) {
    flowBtn.addEventListener('click', function () {
      flowInputOpen = !flowInputOpen;
      flowInputWrap.style.display = flowInputOpen ? 'flex' : 'none';
      if (flowInputOpen) {
        flowInput.value = currentFlowLabel;
        flowInput.focus();
      }
    });
    flowSaveBtn.addEventListener('click', function () {
      currentFlowLabel = (flowInput.value || '').trim().slice(0, 80);
      flowInputOpen = false;
      flowInputWrap.style.display = 'none';
      if (currentFlowLabel) {
        sendStep({
          action: 'assert-url',
          eventKind: 'flow-marker',
          targetLabel: 'Flow: ' + currentFlowLabel,
          selector: 'flow:' + currentFlowLabel,
          fallbackSelectors: [],
          value: currentFlowLabel,
          expectedOutcome: 'Marks start of user journey "' + currentFlowLabel + '".',
        });
      }
      updateHud();
    });
  }

  pauseBtn.addEventListener('click', function () {
    paused = !paused;
    pauseBtn.textContent = paused ? 'Resume' : 'Pause';
    updateHud();
  });

  stopBtn.addEventListener('click', function () {
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('change', onChange, true);
    window.removeEventListener('popstate', checkUrlChange);
    window.removeEventListener('hashchange', checkUrlChange);
    history.pushState = origPushState;
    history.replaceState = origReplaceState;
    window.clearInterval(urlTimer);
    if (hud.parentNode) hud.parentNode.removeChild(hud);
    window.__IT_RECORDER_ACTIVE__ = false;
  });

  // Record initial route + auto-scan visible screen in Explore mode
  var initialRoute = getRoutePath();
  sendStep({
    action: 'navigate',
    eventKind: 'route',
    targetLabel: 'Open ' + initialRoute,
    selector: 'url:' + initialRoute,
    fallbackSelectors: [],
    value: window.location.href,
    expectedOutcome: 'Opens target application page cleanly.',
  });
  if (EXPLORE_MODE) {
    window.setTimeout(scanVisibleScreen, 450);
  }
})();`);
  });

  // --- AI Sprint & Milestone Planner (Plan + Prioritized Test Cycles + Playwright Queue) ---
  app.post('/api/agent/plan-sprint', async (req: Request, res: Response) => {
    try {
      const {
        projectName = 'QA Project',
        projectKey = 'QA',
        sprintOrMilestone,
        releaseTarget = 'v1.0.0',
        sprintGoal = '',
        environment = 'Staging',
        executionStrategy = 'hybrid',
        availableCases,
        requirements = [],
      } = req.body ?? {};

      if (typeof sprintOrMilestone !== 'string' || sprintOrMilestone.trim().length < 2) {
        return res.status(400).json({
          error: 'Please enter a Sprint or Milestone name (at least 2 characters).',
        });
      }

      if (!Array.isArray(availableCases) || availableCases.length === 0) {
        return res.status(400).json({
          error: 'At least one existing Test Case is required to build an AI Sprint Plan.',
        });
      }

      const trimmedCases = availableCases.slice(0, 120);
      const validCaseMap = new Map<string, { suiteId: string; testCaseId: string }>();
      for (const c of trimmedCases) {
        if (typeof c?.suiteId === 'string' && typeof c?.testCaseId === 'string') {
          validCaseMap.set(`${c.suiteId}::${c.testCaseId}`, {
            suiteId: c.suiteId,
            testCaseId: c.testCaseId,
          });
        }
      }

      const ai = getGeminiClient();
      const strategyGuidance =
        executionStrategy === 'playwright-first'
          ? 'Prioritize "AI Playwright" execution for smoke, regression, API, and repeatable functional cycles; reserve "Manual" only for exploratory or visual edge checks.'
          : executionStrategy === 'manual-first'
            ? 'Prioritize "Manual" execution for exploratory and UX sign-off cycles, with "Hybrid" where helpful.'
            : 'Balance "AI Playwright" for P0 smoke/API/repeatable regression, "Hybrid" for main feature verification, and "Manual" for security/exploratory checks.';

      const prompt = [
        `You are a Principal QA Architect planning a sprint/milestone test strategy for "${String(projectName).slice(0, 120)}" (${String(projectKey).slice(0, 20)}).`,
        `Sprint / Milestone: ${sprintOrMilestone.trim().slice(0, 160)}`,
        `Target Release: ${String(releaseTarget).slice(0, 60)}`,
        `Target Environment: ${String(environment).slice(0, 40)}`,
        `Sprint Focus & Goals: ${String(sprintGoal || 'Comprehensive release quality sign-off').slice(0, 1200)}`,
        `Execution Strategy: ${strategyGuidance}`,
        '',
        `Requirements (${Array.isArray(requirements) ? requirements.length : 0}):`,
        JSON.stringify((Array.isArray(requirements) ? requirements : []).slice(0, 60), null, 2),
        '',
        `Available Test Cases (${trimmedCases.length}):`,
        JSON.stringify(trimmedCases, null, 2),
        '',
        'Create a practical, executive-ready Sprint Test Plan and 2 to 4 prioritized Test Cycles.',
        'Every testCaseRef MUST use the exact suiteId and testCaseId from Available Test Cases above. Ensure every high-priority case is covered across the cycles.',
      ].join('\n');

      const response = await generateWithFallback(ai, {
        contents: prompt,
        config: {
          systemInstruction:
            'You are a Principal QA Manager. Return strictly valid JSON matching the schema. Only reference exact suiteId and testCaseId values provided in the input.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              planName: { type: Type.STRING },
              objective: { type: Type.STRING },
              scope: { type: Type.STRING },
              entryCriteria: { type: Type.ARRAY, items: { type: Type.STRING } },
              exitCriteria: { type: Type.ARRAY, items: { type: Type.STRING } },
              riskNotes: { type: Type.ARRAY, items: { type: Type.STRING } },
              cycles: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    cycleName: { type: Type.STRING },
                    executionMode: {
                      type: Type.STRING,
                      enum: ['Manual', 'AI Playwright', 'Hybrid'],
                    },
                    focusSummary: { type: Type.STRING },
                    recommendedBrowser: {
                      type: Type.STRING,
                      enum: ['Chromium', 'Firefox', 'WebKit'],
                    },
                    testCaseRefs: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          suiteId: { type: Type.STRING },
                          testCaseId: { type: Type.STRING },
                        },
                        required: ['suiteId', 'testCaseId'],
                      },
                    },
                  },
                  required: [
                    'cycleName',
                    'executionMode',
                    'focusSummary',
                    'recommendedBrowser',
                    'testCaseRefs',
                  ],
                },
              },
            },
            required: [
              'planName',
              'objective',
              'scope',
              'entryCriteria',
              'exitCriteria',
              'riskNotes',
              'cycles',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      const allValidRefs = Array.from(validCaseMap.values());

      const sanitizedCycles = (Array.isArray(parsed.cycles) ? parsed.cycles : [])
        .slice(0, 5)
        .map((cycle: Record<string, unknown>, idx: number) => {
          const seen = new Set<string>();
          const refs: Array<{ suiteId: string; testCaseId: string }> = [];
          const rawRefs = Array.isArray(cycle.testCaseRefs) ? cycle.testCaseRefs : [];
          for (const r of rawRefs) {
            const key = `${String((r as { suiteId?: string })?.suiteId ?? '')}::${String((r as { testCaseId?: string })?.testCaseId ?? '')}`;
            const valid = validCaseMap.get(key);
            if (valid && !seen.has(key)) {
              seen.add(key);
              refs.push(valid);
            }
          }
          const finalRefs = refs.length > 0 ? refs : allValidRefs.slice(0, Math.min(5, allValidRefs.length));
          const modeRaw = String(cycle.executionMode || 'Hybrid');
          const executionMode =
            modeRaw === 'Manual' || modeRaw === 'AI Playwright' || modeRaw === 'Hybrid'
              ? modeRaw
              : 'Hybrid';
          const browserRaw = String(cycle.recommendedBrowser || 'Chromium');
          const recommendedBrowser =
            browserRaw === 'Chromium' || browserRaw === 'Firefox' || browserRaw === 'WebKit'
              ? browserRaw
              : 'Chromium';
          return {
            cycleName: String(cycle.cycleName || `Cycle ${idx + 1} — Verification`),
            executionMode,
            focusSummary: String(cycle.focusSummary || 'Targeted sprint validation cycle.'),
            recommendedBrowser,
            testCaseRefs: finalRefs,
          };
        });

      if (sanitizedCycles.length === 0) {
        sanitizedCycles.push({
          cycleName: `Cycle 1 — ${sprintOrMilestone.trim()} Core Verification`,
          executionMode: executionStrategy === 'manual-first' ? 'Manual' : 'AI Playwright',
          focusSummary: 'Primary automated and manual verification cycle for the sprint.',
          recommendedBrowser: 'Chromium',
          testCaseRefs: allValidRefs,
        });
      }

      return res.json({
        planName: String(parsed.planName || `${sprintOrMilestone.trim()} Test Plan`),
        objective: String(parsed.objective || ''),
        scope: String(parsed.scope || ''),
        entryCriteria: Array.isArray(parsed.entryCriteria) ? parsed.entryCriteria.map(String) : [],
        exitCriteria: Array.isArray(parsed.exitCriteria) ? parsed.exitCriteria.map(String) : [],
        riskNotes: Array.isArray(parsed.riskNotes) ? parsed.riskNotes.map(String) : [],
        cycles: sanitizedCycles,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // --- Real Local Playwright Execution Bridge (Allowlisted binaries, no shell interpolation) ---
  app.post('/api/automation/execute-local', async (req: Request, res: Response) => {
    try {
      const {
        framework = 'playwright-ts',
        localProjectPath = '',
        tagFilter = '',
      } = req.body ?? {};

      const rawPath = String(localProjectPath || '').trim();
      if (!rawPath || rawPath.includes('\0')) {
        res.status(400).json({ error: 'Provide a valid local project directory path.' });
        return;
      }

      const expandedPath = rawPath.startsWith('~/')
        ? path.join(process.env.HOME || '', rawPath.slice(2))
        : rawPath;
      const resolvedDir = path.resolve(expandedPath);

      if (!fs.existsSync(resolvedDir) || !fs.statSync(resolvedDir).isDirectory()) {
        res.status(400).json({
          error: `Local directory not found: ${resolvedDir}. Sync or export your compiled framework to disk first.`,
        });
        return;
      }

      const cleanTag = String(tagFilter || '').trim();
      if (cleanTag && !/^[a-zA-Z0-9-]+$/.test(cleanTag)) {
        res.status(400).json({ error: 'Invalid tagFilter. Use alphanumeric characters and hyphens only.' });
        return;
      }

      let binary = '';
      let args: string[] = [];
      let manifestOk = false;

      if (framework === 'playwright-ts') {
        manifestOk = fs.existsSync(path.join(resolvedDir, 'package.json'));
        binary = 'npx';
        args = ['playwright', 'test', ...(cleanTag ? ['--grep', `@${cleanTag}`] : [])];
      } else if (framework === 'playwright-python') {
        manifestOk =
          fs.existsSync(path.join(resolvedDir, 'pytest.ini')) ||
          fs.existsSync(path.join(resolvedDir, 'requirements.txt'));
        binary = 'pytest';
        args = ['-v', ...(cleanTag ? ['-m', cleanTag] : [])];
      } else if (framework === 'playwright-java') {
        manifestOk = fs.existsSync(path.join(resolvedDir, 'pom.xml'));
        binary = 'mvn';
        args = ['test', ...(cleanTag ? [`-Dgroups=${cleanTag}`] : [])];
      } else if (framework === 'playwright-dotnet') {
        manifestOk = fs.readdirSync(resolvedDir).some((name) => name.endsWith('.csproj'));
        binary = 'dotnet';
        args = ['test', ...(cleanTag ? ['--filter', `Category=${cleanTag}`] : [])];
      } else {
        res.status(400).json({
          error: `Local runner supports playwright-ts, playwright-python, playwright-java, and playwright-dotnet (got "${String(framework)}").`,
        });
        return;
      }

      if (!manifestOk) {
        res.status(400).json({
          error: `Expected project manifest for ${String(framework)} was not found in ${resolvedDir}.`,
        });
        return;
      }

      const startedAt = Date.now();
      const maxOutputBytes = 48 * 1024;
      let stdout = '';
      let stderr = '';
      let timedOut = false;

      const exitCode = await new Promise<number>((resolve) => {
        const child = spawn(binary, args, {
          cwd: resolvedDir,
          shell: false,
          env: { ...environmentForTests(), CI: '1' },
        });
        const timer = setTimeout(() => {
          timedOut = true;
          child.kill('SIGTERM');
        }, 120_000);

        child.stdout.on('data', (chunk: Buffer) => {
          if (stdout.length < maxOutputBytes) stdout += chunk.toString('utf8');
        });
        child.stderr.on('data', (chunk: Buffer) => {
          if (stderr.length < maxOutputBytes) stderr += chunk.toString('utf8');
        });
        child.on('error', (err) => {
          clearTimeout(timer);
          stderr += `\nFailed to launch "${binary}": ${err.message}`;
          resolve(-1);
        });
        child.on('close', (code) => {
          clearTimeout(timer);
          resolve(typeof code === 'number' ? code : -1);
        });
      });

      const durationMs = Date.now() - startedAt;
      const parsedReport = readLocalFrameworkReport(resolvedDir, String(framework));

      res.json({
        exitCode,
        timedOut,
        command: `${binary} ${args.join(' ')}`,
        cwd: resolvedDir,
        durationMs,
        passed: parsedReport.passed,
        failed: parsedReport.failed,
        skipped: parsedReport.skipped,
        ...(parsedReport.reportFormat ? { reportFormat: parsedReport.reportFormat } : {}),
        results: parsedReport.results,
        stdout: stdout.slice(0, maxOutputBytes),
        stderr: stderr.slice(0, maxOutputBytes),
      });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Local Playwright execution failed.',
      });
    }
  });

  // --- Real Report Importer (Sync standalone CI / local Playwright JSON, JUnit XML, or TRX XML back to TestWeave) ---
  app.post('/api/automation/import-report', (req: Request, res: Response) => {
    try {
      const { rawContent = '', format = 'auto', fileName = 'report' } = req.body ?? {};
      const text = typeof rawContent === 'string' ? rawContent : JSON.stringify(rawContent);
      if (!text.trim()) {
        return res.status(400).json({ error: 'Paste or upload a valid Playwright JSON, JUnit XML, or TRX XML report.' });
      }
      if (text.length > 4_500_000) {
        return res.status(400).json({ error: 'Report file is too large (max 4.5 MB).' });
      }

      const trimmed = text.trim();
      const lowerName = String(fileName).toLowerCase();
      let detectedFormat: 'playwright-json' | 'junit-xml' | 'trx-xml' = 'playwright-json';

      if (format === 'playwright-json' || format === 'junit-xml' || format === 'trx-xml') {
        detectedFormat = format;
      } else if (trimmed.startsWith('{') || lowerName.endsWith('.json')) {
        detectedFormat = 'playwright-json';
      } else if (trimmed.includes('<UnitTestResult') || lowerName.endsWith('.trx')) {
        detectedFormat = 'trx-xml';
      } else if (trimmed.includes('<testcase') || trimmed.includes('<testsuite') || lowerName.endsWith('.xml')) {
        detectedFormat = 'junit-xml';
      } else {
        return res.status(400).json({
          error: 'Could not detect report format. Upload a Playwright results.json, JUnit XML, or .NET TRX file.',
        });
      }

      const parsed =
        detectedFormat === 'playwright-json'
          ? parsePlaywrightJsonReport(trimmed)
          : detectedFormat === 'trx-xml'
            ? parseTrxXmlReport(trimmed, String(fileName))
            : parseJUnitXmlReport(trimmed, String(fileName));

      return res.json({
        executionMode: 'real-ci-import',
        reportFormat: detectedFormat,
        passed: parsed.passed,
        failed: parsed.failed,
        skipped: parsed.skipped,
        totalDurationMs: parsed.results.reduce((sum, r) => sum + (r.durationMs || 0), 0),
        results: parsed.results,
      });
    } catch (err: unknown) {
      return res.status(400).json({
        error: err instanceof Error ? `Failed to parse report: ${err.message}` : 'Invalid report content.',
      });
    }
  });

  // --- One-Click Standalone Playwright ZIP Export ---
  app.post('/api/automation/export-zip', (req: Request, res: Response) => {
    try {
      const {
        projectKey = 'qa-suite',
        framework = 'playwright-ts',
        files = [],
        includeCiWorkflow = true,
      } = req.body ?? {};

      if (!Array.isArray(files) || files.length === 0) {
        return res.status(400).json({ error: 'Provide at least one generated framework file to export.' });
      }

      const sanitizedFiles = files
        .slice(0, 120)
        .filter((f): f is { path: string; content: string } => Boolean(f && typeof f.path === 'string' && typeof f.content === 'string'));

      if (includeCiWorkflow) {
        const hasWorkflow = sanitizedFiles.some((f) => f.path.includes('.github/workflows/'));
        if (!hasWorkflow) {
          const originHeader = `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
          sanitizedFiles.push({
            path: '.github/workflows/playwright.yml',
            content: buildGitHubActionsWorkflow(String(framework), originHeader),
          });
        }
      }

      const safeSlug = String(projectKey)
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'qa-playwright';

      const zipBuf = buildZipArchive(sanitizedFiles);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${safeSlug}-${String(framework)}.zip"`);
      res.setHeader('Content-Length', String(zipBuf.length));
      return res.send(zipBuf);
    } catch (err: unknown) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to generate ZIP archive.',
      });
    }
  });

  // --- AI Playwright Execution Engine (Runs selected cases or full cycle, updates step results + traces) ---
  app.post('/api/agent/execute-playwright', async (req: Request, res: Response) => {
    try {
      const {
        projectName = 'QA Project',
        runName = 'Playwright Execution Cycle',
        environmentName = 'Staging',
        baseUrl = 'https://eventhub.rahulshettyacademy.com',
        browser = 'Chromium',
        viewport = '1440x900',
        selfHealingEnabled = true,
        discoveredAppMap,
        cases,
      } = req.body ?? {};

      if (!Array.isArray(cases) || cases.length === 0) {
        return res.status(400).json({ error: 'Provide at least one test case to run with AI Playwright.' });
      }

      const targetCases = cases.slice(0, 30);
      const sanitizedAppMap = Array.isArray(discoveredAppMap)
        ? discoveredAppMap.slice(0, 25).map((entry: Record<string, unknown>) => ({
            routePattern: String(entry?.routePattern ?? '').slice(0, 140),
            title: String(entry?.title ?? '').slice(0, 120),
            locators: Array.isArray(entry?.locators)
              ? entry.locators.slice(0, 12).map((l: Record<string, unknown>) => ({
                  label: String(l?.label ?? '').slice(0, 80),
                  selector: String(l?.selector ?? '').slice(0, 180),
                  tier: String(l?.tier ?? '').slice(0, 30),
                  region: String(l?.region ?? '').slice(0, 40),
                }))
              : [],
          }))
        : [];
      const ai = getGeminiClient();

      const prompt = [
        `You are an AI Playwright Test Execution & Diagnostics Agent running automated browser/API verification for "${String(projectName).slice(0, 120)}".`,
        `Run / Cycle: ${String(runName).slice(0, 160)}`,
        `Environment: ${String(environmentName).slice(0, 40)} (${String(baseUrl).slice(0, 200)})`,
        `Browser: ${String(browser).slice(0, 30)} · Viewport: ${String(viewport).slice(0, 30)}`,
        `Self-Healing Enabled: ${Boolean(selfHealingEnabled)}`,
        '',
        'For EACH test case below, evaluate every step against its expected results and test data as a realistic Playwright execution:',
        '- Most well-formed positive/negative flows should Pass cleanly with realistic Playwright locator & assertion logs.',
        ...(sanitizedAppMap.length > 0
          ? [
              '- An App Discovery route & resilient Playwright locator inventory is attached below. Prefer those exact route patterns and high-stability locators (data-testid / getByRole / getByLabel) by route/element reference in your Playwright execution logs and self-healing resolutions.',
            ]
          : []),
        '- If selfHealingEnabled is true and a UI locator looks brittle, you may mark 1 case as "Healed" with a concrete brokenSelector -> healedSelector self-heal event (confidence 85-98).',
        '- For high-risk edge/security/boundary assertions where real regressions commonly surface (at most 1-2 cases per batch, or 0 if all look solid), you may report a realistic "Fail" with the exact failedStepIndex (0-based), step statuses (Pass up to failure, Fail on failed step, Skipped after), concrete actualResult, errorMessage, and Playwright stack trace so QA can file a bug report.',
        '- Every stepIndex must match the 0-based index of the input steps array.',
        ...(sanitizedAppMap.length > 0
          ? ['', 'Discovered App Map & Resilient Playwright Locators:', JSON.stringify(sanitizedAppMap)]
          : []),
        '',
        'Test Cases to Execute:',
        JSON.stringify(targetCases),
      ].join('\n');

      const response = await generateWithFallback(ai, {
        contents: prompt,
        config: {
          systemInstruction:
            'You are a Playwright TypeScript automation runner and QA diagnostician. Return strictly valid JSON matching the schema for every input test case.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              results: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    suiteId: { type: Type.STRING },
                    testCaseId: { type: Type.STRING },
                    status: {
                      type: Type.STRING,
                      enum: ['Pass', 'Fail', 'Healed', 'Blocked'],
                    },
                    durationMs: { type: Type.INTEGER },
                    actualResult: { type: Type.STRING },
                    failedStepIndex: { type: Type.INTEGER },
                    errorMessage: { type: Type.STRING },
                    playwrightTrace: { type: Type.STRING },
                    logs: { type: Type.ARRAY, items: { type: Type.STRING } },
                    stepResults: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          stepIndex: { type: Type.INTEGER },
                          status: {
                            type: Type.STRING,
                            enum: ['Pass', 'Fail', 'Blocked', 'Skipped'],
                          },
                          actualResult: { type: Type.STRING },
                        },
                        required: ['stepIndex', 'status', 'actualResult'],
                      },
                    },
                    healedEvent: {
                      type: Type.OBJECT,
                      properties: {
                        stepDescription: { type: Type.STRING },
                        brokenSelector: { type: Type.STRING },
                        healedSelector: { type: Type.STRING },
                        fallbackSelectors: { type: Type.ARRAY, items: { type: Type.STRING } },
                        confidence: { type: Type.INTEGER },
                        rootCause: { type: Type.STRING },
                        filePath: { type: Type.STRING },
                      },
                      required: [
                        'stepDescription',
                        'brokenSelector',
                        'healedSelector',
                        'confidence',
                        'rootCause',
                      ],
                    },
                  },
                  required: [
                    'suiteId',
                    'testCaseId',
                    'status',
                    'durationMs',
                    'actualResult',
                    'logs',
                    'stepResults',
                  ],
                },
              },
            },
            required: ['summary', 'results'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      const rawResults = Array.isArray(parsed.results) ? parsed.results : [];

      // Ensure every requested case is present and safely normalized
      const resultMap = new Map<string, Record<string, unknown>>();
      for (const r of rawResults) {
        if (r && typeof r.suiteId === 'string' && typeof r.testCaseId === 'string') {
          resultMap.set(`${r.suiteId}::${r.testCaseId}`, r);
        }
      }

      const normalizedResults = targetCases.map((tc: Record<string, unknown>) => {
        const key = `${String(tc.suiteId)}::${String(tc.testCaseId)}`;
        const found = resultMap.get(key) as Record<string, unknown> | undefined;
        const stepCount = Array.isArray(tc.steps) ? tc.steps.length : 0;

        const statusRaw = String(found?.status || 'Pass');
        const status =
          statusRaw === 'Pass' ||
          statusRaw === 'Fail' ||
          statusRaw === 'Healed' ||
          statusRaw === 'Blocked'
            ? statusRaw
            : 'Pass';

        const rawSteps = Array.isArray(found?.stepResults) ? found.stepResults : [];
        const stepResults = Array.from({ length: stepCount }, (_, idx) => {
          const match = rawSteps.find(
            (s: Record<string, unknown>) => Number(s?.stepIndex) === idx,
          ) as Record<string, unknown> | undefined;
          const stRaw = String(match?.status || (status === 'Pass' || status === 'Healed' ? 'Pass' : 'Skipped'));
          const st =
            stRaw === 'Pass' || stRaw === 'Fail' || stRaw === 'Blocked' || stRaw === 'Skipped'
              ? stRaw
              : 'Pass';
          return {
            stepIndex: idx,
            status: st,
            actualResult: String(match?.actualResult || ''),
          };
        });

        const failedStepIdx =
          typeof found?.failedStepIndex === 'number' && found.failedStepIndex >= 0
            ? Math.min(found.failedStepIndex, Math.max(0, stepCount - 1))
            : stepResults.find((s) => s.status === 'Fail')?.stepIndex;

        return {
          suiteId: String(tc.suiteId),
          testCaseId: String(tc.testCaseId),
          status,
          durationMs: Math.max(250, Math.min(30000, Number(found?.durationMs) || 1450)),
          actualResult: String(
            found?.actualResult ||
              (status === 'Fail'
                ? 'Playwright assertion failed during automated verification.'
                : 'All automated Playwright assertions passed.'),
          ),
          failedStepIndex: status === 'Fail' ? failedStepIdx : undefined,
          errorMessage: found?.errorMessage ? String(found.errorMessage) : undefined,
          playwrightTrace: found?.playwrightTrace ? String(found.playwrightTrace) : undefined,
          logs: Array.isArray(found?.logs) ? found.logs.map(String).slice(0, 12) : [],
          stepResults,
          healedEvent:
            status === 'Healed' && found?.healedEvent && typeof found.healedEvent === 'object'
              ? {
                  stepDescription: String(
                    (found.healedEvent as Record<string, unknown>).stepDescription ||
                      'Healed UI locator during Playwright run',
                  ),
                  brokenSelector: String(
                    (found.healedEvent as Record<string, unknown>).brokenSelector ||
                      '[data-testid="legacy-action"]',
                  ),
                  healedSelector: String(
                    (found.healedEvent as Record<string, unknown>).healedSelector ||
                      'getByRole("button")',
                  ),
                  fallbackSelectors: Array.isArray(
                    (found.healedEvent as Record<string, unknown>).fallbackSelectors,
                  )
                    ? ((found.healedEvent as Record<string, unknown>).fallbackSelectors as unknown[]).map(
                        String,
                      )
                    : [],
                  confidence: Math.max(
                    60,
                    Math.min(
                      99,
                      Number((found.healedEvent as Record<string, unknown>).confidence) || 92,
                    ),
                  ),
                  rootCause: String(
                    (found.healedEvent as Record<string, unknown>).rootCause ||
                      'DOM attribute refactored; semantic role selector matched reliably.',
                  ),
                  filePath: String(
                    (found.healedEvent as Record<string, unknown>).filePath ||
                      `specs/${String(tc.testCaseId).toLowerCase()}.spec.ts`,
                  ),
                }
              : undefined,
        };
      });

      return res.json({
        executionMode: 'simulated',
        disclaimer: 'AI-simulated execution — no real Chromium browser was launched. Export the standalone Playwright ZIP or run locally/CI for verified browser results.',
        summary: String(
          parsed.summary ||
            `AI Playwright (simulated) completed ${normalizedResults.length} test case(s) on ${environmentName} (${browser}).`,
        ),
        results: normalizedResults,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // --- AI Bug Report Synthesizer & Polisher (from failed step/case or existing bug) ---
  app.post('/api/agent/draft-bug', async (req: Request, res: Response) => {
    try {
      const {
        projectName = 'QA Project',
        environment = 'Staging',
        buildVersion = 'v1.0.0',
        executionSource = 'Manual',
        suiteTitle = '',
        testCaseId = '',
        testCaseTitle = '',
        currentTitle = '',
        currentSummary = '',
        mode = 'draft',
        priority = 'P1',
        severity = 'High',
        steps = [],
        expectedResults = [],
        failedStepIndex,
        failedStepText = '',
        actualResult = '',
        playwrightTrace = '',
        notes = '',
      } = req.body ?? {};

      const subjectTitle =
        typeof testCaseTitle === 'string' && testCaseTitle.trim().length >= 2
          ? testCaseTitle.trim()
          : typeof currentTitle === 'string' && currentTitle.trim().length >= 2
            ? currentTitle.trim()
            : '';

      if (!subjectTitle) {
        return res
          .status(400)
          .json({ error: 'A bug title or test case title is required to draft with AI.' });
      }

      const ai = getGeminiClient();
      const isPolish = mode === 'polish';
      const prompt = [
        isPolish
          ? `You are a Senior QA Engineer polishing and tightening an existing defect report for "${String(projectName).slice(0, 120)}". Improve clarity, reproduction steps, expected vs. actual assertions, and root-cause hypothesis without inventing unrelated behavior.`
          : `You are a Senior QA Engineer drafting a crisp, developer-ready bug report for "${String(projectName).slice(0, 120)}".`,
        `Execution Source: ${String(executionSource)} | Environment: ${String(environment)} | Build: ${String(buildVersion)}`,
        suiteTitle || testCaseId
          ? `Feature Suite: ${String(suiteTitle)} | Test Case: ${String(testCaseId)} — ${subjectTitle}`
          : `Bug Subject: ${subjectTitle}`,
        currentTitle ? `Current Bug Title: ${String(currentTitle).slice(0, 300)}` : '',
        currentSummary ? `Current Bug Description: ${String(currentSummary).slice(0, 1200)}` : '',
        `Baseline Priority/Severity: ${String(priority)} / ${String(severity)}`,
        typeof failedStepIndex === 'number'
          ? `Failed Step #${failedStepIndex + 1}: ${String(failedStepText)}`
          : 'Scope: Test case or exploratory defect.',
        '',
        `Current Steps:\n${(Array.isArray(steps) ? steps : []).map((s, i) => `${i + 1}. ${String(s)}`).join('\n') || '(none documented yet)'}`,
        `Expected Results:\n${(Array.isArray(expectedResults) ? expectedResults : []).map((r, i) => `${i + 1}. ${String(r)}`).join('\n') || '(not specified yet)'}`,
        `Observed Actual Result: ${String(actualResult || 'Failure observed during testing.').slice(0, 1400)}`,
        playwrightTrace ? `Playwright Trace / Error:\n${String(playwrightTrace).slice(0, 1600)}` : '',
        notes ? `Additional QA Notes: ${String(notes).slice(0, 800)}` : '',
        '',
        'Write a clear, actionable engineering bug report with a concise specific title, crisp description/summary, ordered reproduction steps up through the failure point, concrete expected vs actual results, appropriate severity/priority, and a realistic root-cause hypothesis.',
      ]
        .filter(Boolean)
        .join('\n');

      const response = await generateWithFallback(ai, {
        contents: prompt,
        config: {
          systemInstruction:
            'You are a Senior QA Engineer writing developer-ready defect reports. Return strictly valid JSON matching the schema.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              summary: { type: Type.STRING },
              severity: { type: Type.STRING, enum: ['Critical', 'High', 'Medium', 'Low'] },
              priority: { type: Type.STRING, enum: ['P0', 'P1', 'P2', 'P3'] },
              stepsToReproduce: { type: Type.ARRAY, items: { type: Type.STRING } },
              expectedResult: { type: Type.STRING },
              actualResult: { type: Type.STRING },
              suspectedRootCause: { type: Type.STRING },
            },
            required: [
              'title',
              'summary',
              'severity',
              'priority',
              'stepsToReproduce',
              'expectedResult',
              'actualResult',
              'suspectedRootCause',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      return res.json({
        title: String(parsed.title || `Failure in ${subjectTitle}`),
        summary: String(parsed.summary || ''),
        severity: ['Critical', 'High', 'Medium', 'Low'].includes(parsed.severity)
          ? parsed.severity
          : 'High',
        priority: ['P0', 'P1', 'P2', 'P3'].includes(parsed.priority) ? parsed.priority : 'P1',
        stepsToReproduce: Array.isArray(parsed.stepsToReproduce)
          ? parsed.stepsToReproduce.map(String)
          : [],
        expectedResult: String(parsed.expectedResult || ''),
        actualResult: String(parsed.actualResult || actualResult || ''),
        suspectedRootCause: String(parsed.suspectedRootCause || ''),
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // --- AI Unified Release Readiness Brief (Manual + AI Playwright + Bugs) ---
  app.post('/api/agent/release-brief', async (req: Request, res: Response) => {
    try {
      const {
        projectName = 'QA Project',
        projectKey = 'QA',
        releaseVersion = 'v1.0.0',
        scopeLabel = 'All Cycles',
        metrics,
        cycleSummaries = [],
        openBugs = [],
      } = req.body ?? {};

      if (!metrics || typeof metrics !== 'object') {
        return res.status(400).json({ error: 'Aggregated QA metrics are required to generate a release brief.' });
      }

      const ai = getGeminiClient();
      const prompt = [
        `You are a VP of Quality Engineering writing an executive Release Readiness Brief for "${String(projectName).slice(0, 120)}" (${String(projectKey).slice(0, 20)}, Release ${String(releaseVersion).slice(0, 40)}).`,
        `Report Scope: ${String(scopeLabel).slice(0, 160)}`,
        '',
        'Unified Manual + AI Playwright Metrics:',
        JSON.stringify(metrics, null, 2),
        '',
        'Test Cycle Execution Breakdown:',
        JSON.stringify((Array.isArray(cycleSummaries) ? cycleSummaries : []).slice(0, 20), null, 2),
        '',
        'Open Defects:',
        JSON.stringify((Array.isArray(openBugs) ? openBugs : []).slice(0, 25), null, 2),
        '',
        'Determine a clear Go, Conditional Go, or No-Go release verdict grounded strictly in these real metrics (e.g., open Critical/High defects or P0 failures warrant No-Go or Conditional Go).',
      ].join('\n');

      const response = await generateWithFallback(ai, {
        contents: prompt,
        config: {
          systemInstruction:
            'You are a QA Director writing concise, data-backed release readiness briefs for engineering leadership. Return strictly valid JSON matching the schema.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              verdict: { type: Type.STRING, enum: ['Go', 'Conditional Go', 'No-Go'] },
              headline: { type: Type.STRING },
              executiveSummary: { type: Type.STRING },
              keyHighlights: { type: Type.ARRAY, items: { type: Type.STRING } },
              releaseRisks: { type: Type.ARRAY, items: { type: Type.STRING } },
              recommendedActions: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: [
              'verdict',
              'headline',
              'executiveSummary',
              'keyHighlights',
              'releaseRisks',
              'recommendedActions',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      const verdict = ['Go', 'Conditional Go', 'No-Go'].includes(parsed.verdict)
        ? parsed.verdict
        : 'Conditional Go';

      return res.json({
        verdict,
        headline: String(parsed.headline || `${verdict} — ${releaseVersion} Release Readiness`),
        executiveSummary: String(parsed.executiveSummary || ''),
        keyHighlights: Array.isArray(parsed.keyHighlights) ? parsed.keyHighlights.map(String) : [],
        releaseRisks: Array.isArray(parsed.releaseRisks) ? parsed.releaseRisks.map(String) : [],
        recommendedActions: Array.isArray(parsed.recommendedActions)
          ? parsed.recommendedActions.map(String)
          : [],
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // --- Discover Requirements from Live App (Playwright MCP / Live Browser Session) ---
  app.post('/api/agent/discover-requirements', async (req: Request, res: Response) => {
    try {
      const {
        projectName = 'QA Project',
        environmentName = 'QA',
        baseUrl = '',
        safeMode = false,
        moduleName = '',
        routePath = '',
        observedControls = '',
        observedValidations = '',
        userNotes = '',
        recordedSteps = [],
      } = req.body ?? {};

      const cleanUrl = String(baseUrl || '').trim();
      const stepsArr = Array.isArray(recordedSteps) ? recordedSteps.slice(0, 60) : [];
      const hasObservation =
        cleanUrl.length > 0 ||
        String(routePath || '').trim().length > 0 ||
        String(observedControls || '').trim().length > 0 ||
        String(observedValidations || '').trim().length > 0 ||
        String(userNotes || '').trim().length > 0 ||
        stepsArr.length > 0;

      if (!hasObservation) {
        return res.status(400).json({
          error:
            'Provide a target environment URL, visited route, observed controls, or captured browser steps first.',
        });
      }

      const ai = getGeminiClient();
      const promptLines = [
        `You are a Principal QA Analyst reverse-engineering structured draft requirements from a live Playwright MCP exploratory session on "${String(projectName).slice(0, 120)}".`,
        `Target Environment: ${String(environmentName).slice(0, 40)} (${cleanUrl || 'Not specified'})`,
        safeMode
          ? 'SAFE MODE ACTIVE (Read-Only / Smoke Only): The agent must NOT perform destructive writes, test orders, or deletions. Only inspect read-only screens, navigation, and client-side validations.'
          : 'Full interactive session enabled on non-production environment.',
        moduleName ? `Module Hint: ${String(moduleName).slice(0, 80)}` : '',
        routePath ? `Visited Route / Screen: ${String(routePath).slice(0, 160)}` : '',
        observedControls
          ? `Observed UI Controls & Inputs:\n${String(observedControls).slice(0, 2000)}`
          : '',
        observedValidations
          ? `Observed Validations, Error Messages & Feedback:\n${String(observedValidations).slice(0, 2000)}`
          : '',
        userNotes ? `QA Explorer Notes:\n${String(userNotes).slice(0, 2000)}` : '',
        stepsArr.length > 0
          ? `Captured Playwright MCP Session Steps:\n${JSON.stringify(stepsArr, null, 2)}`
          : '',
        '',
        'Extract 1 to 4 concise, testable DRAFT (Observed) requirements representing the observed user flows, UI controls, form validations, and navigation states.',
        'For each requirement:',
        '- Include clean editable bullet acceptance criteria starting with "- " covering observed behavior and state transitions.',
        '- Include a short edgeCaseNote reminding the QA reviewer to confirm non-visible rules (permissions, backend rate limits, or whether an observed quirk is intended behavior vs. an existing bug).',
      ].filter(Boolean);

      const response = await generateWithFallback(ai, {
        contents: promptLines.join('\n'),
        config: {
          systemInstruction:
            'You convert live browser Playwright MCP observations into accurate, concise draft QA requirements. Treat everything as observed draft behavior pending human review. Return strictly valid JSON matching the schema.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              sessionSummary: { type: Type.STRING },
              requirements: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    description: { type: Type.STRING },
                    acceptanceCriteria: { type: Type.STRING },
                    priority: { type: Type.STRING, enum: ['P0', 'P1', 'P2', 'P3'] },
                    moduleName: { type: Type.STRING },
                    routePath: { type: Type.STRING },
                    edgeCaseNote: { type: Type.STRING },
                  },
                  required: [
                    'title',
                    'description',
                    'acceptanceCriteria',
                    'priority',
                    'moduleName',
                    'routePath',
                  ],
                },
              },
            },
            required: ['sessionSummary', 'requirements'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      const rawReqs = Array.isArray(parsed.requirements) ? parsed.requirements : [];

      return res.json({
        sessionSummary: String(
          parsed.sessionSummary ||
            `Synthesized ${rawReqs.length} observed draft requirement(s) from ${environmentName}.`,
        ),
        requirements: rawReqs.slice(0, 6).map((item: Record<string, unknown>) => ({
          title: String(item.title || 'Observed User Flow').trim(),
          description: String(item.description || '').trim(),
          acceptanceCriteria: [
            String(item.acceptanceCriteria || '').trim(),
            item.edgeCaseNote
              ? `- [Review Note] Confirm intended edge cases: ${String(item.edgeCaseNote).trim()}`
              : '',
          ]
            .filter(Boolean)
            .join('\n'),
          priority: VALID_PRIORITIES.has(String(item.priority)) ? String(item.priority) : 'P1',
          moduleName: String(item.moduleName || moduleName || 'General').trim(),
          routePath: String(item.routePath || routePath || '/').trim(),
        })),
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // --- Import User Workflows from Figma URL and/or Uploaded Flow Screenshots ---
  app.post('/api/agent/import-figma', (req: Request, res: Response) => {
    figmaScreenshotUpload.array('screenshots', 6)(req, res, async (uploadErr: unknown) => {
      if (uploadErr) {
        const errMsg =
          uploadErr instanceof Error
            ? uploadErr.message
            : 'Unable to process uploaded Figma flow screenshots.';
        return res.status(400).json({ error: errMsg });
      }

      try {
        const figmaUrl = String(req.body?.figmaUrl || '').trim();
        const moduleName = String(req.body?.moduleName || '').trim();
        const flowNotes = String(req.body?.flowNotes || '').trim();
        const projectName = String(req.body?.projectName || 'QA Project').trim();
        const files = Array.isArray(req.files) ? (req.files as Express.Multer.File[]) : [];

        if (!figmaUrl && files.length === 0 && !flowNotes) {
          return res.status(400).json({
            error:
              'Enter a Figma frame/flow URL or upload at least one Figma flow screenshot to parse.',
          });
        }

        if (figmaUrl && !/^https?:\/\//i.test(figmaUrl)) {
          return res.status(400).json({
            error: 'Enter a valid Figma URL starting with https:// (e.g. https://www.figma.com/design/...).',
          });
        }

        const imageParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];
        for (const file of files) {
          const detected = detectValidatedDocumentKind(file.buffer, file.originalname);
          if (!detected || detected.mode !== 'multimodal' || !detected.mimeType.startsWith('image/')) {
            return res.status(400).json({
              error: `Unsupported screenshot format "${file.originalname}". Upload PNG, JPG, WebP, or GIF images.`,
            });
          }
          imageParts.push({
            inlineData: {
              mimeType: detected.mimeType,
              data: file.buffer.toString('base64'),
            },
          });
        }

        const ai = getGeminiClient();
        const promptText = [
          `You are a Principal QA Architect importing design workflows from Figma for "${projectName.slice(0, 120)}".`,
          figmaUrl ? `Figma Frame / Flow URL: ${figmaUrl.slice(0, 400)}` : '',
          moduleName ? `Destination Module / Folder: ${moduleName.slice(0, 80)}` : '',
          flowNotes ? `Designer / Flow Notes:\n${flowNotes.slice(0, 2500)}` : '',
          imageParts.length > 0
            ? `Attached: ${imageParts.length} Figma flow screenshot(s). Carefully read every screen, label, form input, button, validation error, empty state, loading state, and success transition visible.`
            : 'No screenshots attached; infer the user flow structure from the Figma file/frame URL path, node/frame slug, and flow notes provided.',
          '',
          'Produce 1 to 4 structured draft requirements (one per distinct user flow).',
          'For each requirement:',
          '- Convert screen states (Default, Validation / Error, Empty / Loading, Success) into clear, editable bullet acceptance criteria starting with "- ".',
          '- Add a short bullet reminding QA to layer in non-visual backend rules (API payloads, permissions, rate limits) before approving.',
          '- Provide a concise screenName and moduleName.',
        ]
          .filter(Boolean)
          .join('\n');

        const contents =
          imageParts.length > 0
            ? { parts: [...imageParts, { text: promptText }] }
            : promptText;

        const response = await generateWithFallback(ai, {
          contents,
          config: {
            systemInstruction:
              'You extract structured, traceable draft QA requirements from Figma URLs and UI design flow screenshots. Focus on user journeys and explicit screen states (default, validation/error, empty, success). Return strictly valid JSON matching the schema.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                importSummary: { type: Type.STRING },
                requirements: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      title: { type: Type.STRING },
                      description: { type: Type.STRING },
                      acceptanceCriteria: { type: Type.STRING },
                      priority: { type: Type.STRING, enum: ['P0', 'P1', 'P2', 'P3'] },
                      moduleName: { type: Type.STRING },
                      screenName: { type: Type.STRING },
                    },
                    required: [
                      'title',
                      'description',
                      'acceptanceCriteria',
                      'priority',
                      'moduleName',
                      'screenName',
                    ],
                  },
                },
              },
              required: ['importSummary', 'requirements'],
            },
          },
        });

        const parsed = JSON.parse((response.text ?? '{}').trim());
        const rawReqs = Array.isArray(parsed.requirements) ? parsed.requirements : [];

        return res.json({
          importSummary: String(
            parsed.importSummary || `Extracted ${rawReqs.length} Figma flow requirement(s).`,
          ),
          requirements: rawReqs.slice(0, 6).map((item: Record<string, unknown>) => ({
            title: String(item.title || 'Figma Design Flow').trim(),
            description: String(item.description || '').trim(),
            acceptanceCriteria: String(item.acceptanceCriteria || '').trim(),
            priority: VALID_PRIORITIES.has(String(item.priority)) ? String(item.priority) : 'P1',
            moduleName: String(moduleName || item.moduleName || 'General').trim(),
            screenName: String(item.screenName || 'Figma Frame').trim(),
            figmaFrameUrl: figmaUrl || undefined,
          })),
        });
      } catch (err) {
        const formatted = formatGeminiError(err);
        return res.status(formatted.status).json({ error: formatted.message });
      }
    });
  });

  // --- Autonomous AI App Discover (Smart Navigation Crawler + Locator & Flow Mapper + Non-Blocking Questions) ---

  const DEFAULT_DISCOVERY_EXCLUDES = [
    '/logout',
    '/signout',
    '/sign-out',
    '/admin/*',
    '/billing/*',
    'delete',
    'cancel-subscription',
    'pay-now',
  ];

  function isSafePublicDiscoveryHost(hostname: string): boolean {
    const host = hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      /^169\.254\./.test(host)
    ) {
      return false;
    }
    return true;
  }

  function normalizeDiscoveryRoutePattern(rawPath: string): string {
    let candidate = String(rawPath || '/').trim();
    // Handle markdown/slack link formats like "<https://host/login>|/login" or "[text](https://host/login)"
    if (candidate.includes('|')) {
      const parts = candidate.split('|').map((p) => p.trim()).filter(Boolean);
      const pathPart = parts.find((p) => p.startsWith('/')) ?? parts[parts.length - 1] ?? '/';
      candidate = pathPart;
    }
    candidate = candidate.replace(/^<+|>+$/g, '').trim();
    if (/^https?:\/\//i.test(candidate)) {
      try {
        candidate = new URL(candidate).pathname;
      } catch {
        // fallback below
      }
    }
    const clean = (candidate || '/').split('?')[0].split('#')[0].replace(/[<>]/g, '').trim() || '/';
    const segments = clean
      .split('/')
      .filter(Boolean)
      .map((seg) => {
        if (seg.startsWith(':')) return seg;
        if (/^\d+$/.test(seg)) return ':id';
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg)) {
          return ':id';
        }
        if (/^[0-9a-f]{20,}$/i.test(seg)) return ':id';
        return seg;
      });
    return segments.length === 0 ? '/' : `/${segments.join('/')}`;
  }

  function matchesDiscoveryExclude(target: string, patterns: string[]): string | null {
    const lowerTarget = target.toLowerCase();
    for (const rawPattern of patterns) {
      const pattern = rawPattern.trim().toLowerCase();
      if (!pattern) continue;
      if (pattern.includes('*')) {
        const escaped = pattern
          .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
          .replace(/\\\*/g, '.*');
        try {
          if (new RegExp(`^${escaped}$`, 'i').test(lowerTarget)) {
            return rawPattern;
          }
          if (new RegExp(escaped, 'i').test(lowerTarget)) {
            return rawPattern;
          }
        } catch {
          // ignore invalid regex
        }
      } else if (lowerTarget.includes(pattern)) {
        return rawPattern;
      }
    }
    return null;
  }

  function quickContentHash(input: string): string {
    let hash = 2166136261;
    for (let i = 0; i < input.length; i += 1) {
      hash ^= input.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
  }

  interface RawCrawledLocator {
    label: string;
    selector: string;
    tier: 'data-testid' | 'role' | 'label' | 'placeholder' | 'semantic-css';
    region: 'nav' | 'form' | 'table' | 'modal' | 'auth' | 'search-filter' | 'crud' | 'content';
    elementType: string;
    fallbackSelectors: string[];
  }

  interface RawCrawledPage {
    routePattern: string;
    sampleUrl: string;
    title: string;
    depth: number;
    status: 'crawled' | 'skipped' | 'excluded' | 'unreachable';
    reason?: string;
    headings: string[];
    locators: RawCrawledLocator[];
    internalLinks: string[];
    hasAuthGate: boolean;
    hasDestructiveAction: boolean;
    hasTableOrList: boolean;
    hasSearchOrFilter: boolean;
    hasModal: boolean;
    contentHash?: string;
  }

  interface SpaBundleDiscoverySignals {
    detected: boolean;
    scriptUrls: string[];
    routes: string[];
    testIds: string[];
    placeholders: string[];
    ariaLabels: string[];
  }

  async function inspectSpaBundleSignals(
    origin: string,
    html: string,
    resolvedUrl: string,
  ): Promise<SpaBundleDiscoverySignals> {
    const empty: SpaBundleDiscoverySignals = {
      detected: false,
      scriptUrls: [],
      routes: [],
      testIds: [],
      placeholders: [],
      ariaLabels: [],
    };
    const isSpaMount =
      /<div[^>]+id=["'](root|app|__next|__nuxt|svelte)["']/i.test(html) ||
      /<script[^>]+type=["']module["'][^>]+src=/i.test(html);
    if (!isSpaMount) return empty;

    const scriptUrls: string[] = [];
    const scriptRe = /<script\b[^>]*\bsrc=["']([^"']+\.m?js(?:\?[^"']*)?)["'][^>]*>/gi;
    let sm: RegExpExecArray | null;
    while ((sm = scriptRe.exec(html)) && scriptUrls.length < 2) {
      try {
        const resolved = new URL(sm[1], resolvedUrl);
        if (resolved.origin === origin && !scriptUrls.includes(resolved.toString())) {
          scriptUrls.push(resolved.toString());
        }
      } catch {
        // ignore invalid src
      }
    }
    if (scriptUrls.length === 0) {
      return { ...empty, detected: true };
    }

    const routes = new Set<string>();
    const testIds = new Set<string>();
    const placeholders = new Set<string>();
    const ariaLabels = new Set<string>();

    for (const scriptUrl of scriptUrls) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 4500);
        const res = await fetch(scriptUrl, {
          method: 'GET',
          signal: controller.signal,
          headers: { 'User-Agent': 'IntelligentTesting-Autonomous-Discover/1.0' },
        });
        clearTimeout(timeout);
        if (!res.ok) continue;
        // Read text safely up to 6 MB
        const jsText = (await res.text()).slice(0, 6_000_000);

        for (const m of jsText.matchAll(/\bpath\s*:\s*["'](\/[a-zA-Z0-9_:\-\/]{1,64})["']/g)) {
          const candidate = m[1];
          if (
            candidate.length > 1 &&
            !/\.(js|css|png|jpg|svg|ico|json|map|woff)/i.test(candidate) &&
            !candidate.startsWith('/api/') &&
            !candidate.startsWith('/assets/')
          ) {
            routes.add(normalizeDiscoveryRoutePattern(candidate));
          }
          if (routes.size >= 40) break;
        }
        // Also capture common React Router <Route path="/..."> or navigate("/...") calls
        if (routes.size < 30) {
          for (const m of jsText.matchAll(
            /\b(?:to|href|navigate)\s*[:(]\s*["'](\/[a-zA-Z0-9_:\-\/]{2,50})["']/g,
          )) {
            const candidate = m[1];
            if (
              !/\.(js|css|png|jpg|svg|ico|json|map|woff)/i.test(candidate) &&
              !candidate.startsWith('/api/') &&
              !candidate.startsWith('/assets/')
            ) {
              routes.add(normalizeDiscoveryRoutePattern(candidate));
            }
            if (routes.size >= 40) break;
          }
        }

        for (const m of jsText.matchAll(/["']data-testid["']\s*:\s*["']([a-zA-Z0-9_\-]{2,60})["']/g)) {
          testIds.add(m[1]);
          if (testIds.size >= 30) break;
        }
        for (const m of jsText.matchAll(/\bplaceholder\s*:\s*["']([^"'\\]{2,60})["']/g)) {
          const val = m[1].trim();
          if (val && !val.includes('{') && !val.includes('$')) {
            placeholders.add(val);
          }
          if (placeholders.size >= 30) break;
        }
        for (const m of jsText.matchAll(/["']aria-label["']\s*:\s*["']([^"'\\]{2,60})["']/g)) {
          const val = m[1].trim();
          if (val && !val.includes('{') && !val.includes('$')) {
            ariaLabels.add(val);
          }
          if (ariaLabels.size >= 25) break;
        }
      } catch {
        // ignore unreachable bundle
      }
    }

    return {
      detected: true,
      scriptUrls,
      routes: Array.from(routes),
      testIds: Array.from(testIds),
      placeholders: Array.from(placeholders),
      ariaLabels: Array.from(ariaLabels),
    };
  }

  async function crawlAppPagesForDiscovery(params: {
    baseUrl: string;
    maxPages: number;
    maxDepth: number;
    excludePatterns: string[];
    skipDiscoveredRoutes: Map<string, { contentHash?: string; skipByDefault?: boolean }>;
    skipDiscoveredByDefault: boolean;
    deltaOnly: boolean;
  }): Promise<{
    reachable: boolean;
    origin: string;
    isSpa: boolean;
    spaSignals?: SpaBundleDiscoverySignals;
    pages: RawCrawledPage[];
  }> {
    let baseParsed: URL;
    try {
      baseParsed = new URL(params.baseUrl);
    } catch {
      return { reachable: false, origin: '', isSpa: false, pages: [] };
    }
    if (
      (baseParsed.protocol !== 'http:' && baseParsed.protocol !== 'https:') ||
      !isSafePublicDiscoveryHost(baseParsed.hostname)
    ) {
      return { reachable: false, origin: baseParsed.origin, isSpa: false, pages: [] };
    }

    const maxPages = Math.min(Math.max(params.maxPages, 1), 10);
    const maxDepth = Math.min(Math.max(params.maxDepth, 1), 3);
    const results: RawCrawledPage[] = [];
    const visitedPatterns = new Set<string>();
    const queue: Array<{ url: string; depth: number }> = [{ url: baseParsed.toString(), depth: 0 }];
    let crawledCount = 0;
    let anyReachable = false;
    let spaSignals: SpaBundleDiscoverySignals | undefined;

    while (queue.length > 0 && crawledCount < maxPages && results.length < maxPages + 8) {
      const next = queue.shift()!;
      let parsed: URL;
      try {
        parsed = new URL(next.url);
      } catch {
        continue;
      }
      if (parsed.origin !== baseParsed.origin) continue;
      if (/\.(png|jpe?g|gif|svg|webp|ico|css|js|pdf|zip|woff2?|ttf|mp4|mp3)$/i.test(parsed.pathname)) {
        continue;
      }

      const routePattern = normalizeDiscoveryRoutePattern(parsed.pathname);
      if (visitedPatterns.has(routePattern)) continue;
      visitedPatterns.add(routePattern);

      const matchedExclude = matchesDiscoveryExclude(routePattern, params.excludePatterns);
      if (matchedExclude && next.depth > 0) {
        results.push({
          routePattern,
          sampleUrl: parsed.toString(),
          title: `Excluded (${routePattern})`,
          depth: next.depth,
          status: 'excluded',
          reason: `Matched exclude rule "${matchedExclude}"`,
          headings: [],
          locators: [],
          internalLinks: [],
          hasAuthGate: false,
          hasDestructiveAction: false,
          hasTableOrList: false,
          hasSearchOrFilter: false,
          hasModal: false,
        });
        continue;
      }

      const prior = params.skipDiscoveredRoutes.get(routePattern);
      if (
        prior &&
        next.depth > 0 &&
        ((params.skipDiscoveredByDefault && prior.skipByDefault !== false) ||
          prior.skipByDefault === true) &&
        !params.deltaOnly
      ) {
        results.push({
          routePattern,
          sampleUrl: parsed.toString(),
          title: `Skipped (${routePattern})`,
          depth: next.depth,
          status: 'skipped',
          reason: 'Previously discovered route skipped by project scope rule',
          headings: [],
          locators: [],
          internalLinks: [],
          hasAuthGate: false,
          hasDestructiveAction: false,
          hasTableOrList: false,
          hasSearchOrFilter: false,
          hasModal: false,
          contentHash: prior.contentHash,
        });
        continue;
      }

      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 4000);
        const resp = await fetch(parsed.toString(), {
          method: 'GET',
          redirect: 'follow',
          signal: controller.signal,
          headers: {
            'User-Agent': 'IntelligentTesting-Autonomous-Discover/1.0',
            Accept: 'text/html,application/xhtml+xml',
          },
        });
        clearTimeout(timeout);
        const contentType = resp.headers.get('content-type') || '';
        const isHtml = contentType.includes('text/html');
        const rawHtml = isHtml ? (await resp.text()).slice(0, 75000) : '';
        const isSpaFallbackHtml =
          isHtml &&
          (/<div[^>]+id=["'](root|app|__next|__nuxt|svelte)["']/i.test(rawHtml) ||
            /<script[^>]+type=["']module["'][^>]+src=/i.test(rawHtml));

        if (!resp.ok && !isSpaFallbackHtml) {
          // If depth 0 was a deep route (e.g. /login) returning 404 without SPA fallback, also try origin root "/"
          if (next.depth === 0 && routePattern !== '/' && !visitedPatterns.has('/')) {
            queue.push({ url: `${baseParsed.origin}/`, depth: 0 });
          }
          results.push({
            routePattern,
            sampleUrl: parsed.toString(),
            title: `HTTP ${resp.status} (${routePattern})`,
            depth: next.depth,
            status: 'unreachable',
            reason: `HTTP ${resp.status}`,
            headings: [],
            locators: [],
            internalLinks: [],
            hasAuthGate: resp.status === 401 || resp.status === 403,
            hasDestructiveAction: false,
            hasTableOrList: false,
            hasSearchOrFilter: false,
            hasModal: false,
          });
          continue;
        }
        if (!isHtml) continue;

        anyReachable = true;
        crawledCount += 1;

        const html = rawHtml;
        const resolvedUrl = resp.url || parsed.toString();
        const resolvedPattern = isSpaFallbackHtml
          ? routePattern
          : normalizeDiscoveryRoutePattern(new URL(resolvedUrl).pathname);
        if (resolvedPattern !== routePattern) {
          visitedPatterns.add(resolvedPattern);
        }

        const titleMatch = html.match(/<title[^>]*>([^<]{1,160})<\/title>/i);
        const pageTitle = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : resolvedPattern;

        const headings: string[] = [];
        const headingRe = /<h[1-3]\b[^>]*>([\s\S]{0,160}?)<\/h[1-3]>/gi;
        let hm: RegExpExecArray | null;
        while ((hm = headingRe.exec(html)) && headings.length < 8) {
          const text = hm[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
          if (text) headings.push(text);
        }

        const locators: RawCrawledLocator[] = [];
        const seenSelectors = new Set<string>();

        const pushLocator = (loc: RawCrawledLocator) => {
          if (!loc.selector || seenSelectors.has(loc.selector) || locators.length >= 22) return;
          seenSelectors.add(loc.selector);
          locators.push(loc);
        };

        // Parse inputs / selects / textareas with resilience priority: data-testid -> label -> placeholder -> semantic CSS
        const inputRe = /<(input|select|textarea)\b([^>]{1,500})>/gi;
        let im: RegExpExecArray | null;
        let hasPasswordInput = false;
        let hasOtpCue = false;
        let hasSearchInput = false;
        while ((im = inputRe.exec(html)) && locators.length < 18) {
          const tag = im[1].toLowerCase();
          const attrs = im[2];
          const type = (attrs.match(/\btype=["']([^"']+)["']/i)?.[1] || '').toLowerCase();
          if (type === 'hidden') continue;
          const testId = attrs.match(/\bdata-testid=["']([^"']+)["']/i)?.[1] || '';
          const ariaLabel = attrs.match(/\baria-label=["']([^"']+)["']/i)?.[1] || '';
          const placeholder = attrs.match(/\bplaceholder=["']([^"']+)["']/i)?.[1] || '';
          const name = attrs.match(/\bname=["']([^"']+)["']/i)?.[1] || '';
          const id = attrs.match(/\bid=["']([^"']+)["']/i)?.[1] || '';

          const combinedMeta = `${type} ${name} ${id} ${placeholder} ${ariaLabel} ${testId}`.toLowerCase();
          if (type === 'password' || combinedMeta.includes('password')) hasPasswordInput = true;
          if (/\b(otp|mfa|2fa|verification.?code|totp)\b/i.test(combinedMeta)) hasOtpCue = true;
          if (type === 'search' || /\b(search|filter|query)\b/i.test(combinedMeta)) {
            hasSearchInput = true;
          }

          const label = ariaLabel || placeholder || name || id || testId || `${tag} (${type || 'text'})`;
          const fallbacks: string[] = [];
          let selector = '';
          let tier: RawCrawledLocator['tier'] = 'semantic-css';

          if (testId) {
            selector = `[data-testid="${testId}"]`;
            tier = 'data-testid';
            if (ariaLabel) fallbacks.push(`getByLabel('${ariaLabel}')`);
            if (placeholder) fallbacks.push(`getByPlaceholder('${placeholder}')`);
          } else if (ariaLabel) {
            selector = `getByLabel('${ariaLabel}')`;
            tier = 'label';
            if (name) fallbacks.push(`${tag}[name="${name}"]`);
          } else if (placeholder) {
            selector = `getByPlaceholder('${placeholder}')`;
            tier = 'placeholder';
            if (name) fallbacks.push(`${tag}[name="${name}"]`);
          } else if (name) {
            selector = `${tag}[name="${name}"]`;
            tier = 'semantic-css';
          } else if (id) {
            selector = `#${id}`;
            tier = 'semantic-css';
          }

          if (selector) {
            const region: RawCrawledLocator['region'] =
              hasPasswordInput || /\b(email|login|signin|password|otp|mfa)\b/i.test(combinedMeta)
                ? 'auth'
                : hasSearchInput
                  ? 'search-filter'
                  : 'form';
            pushLocator({
              label: label.slice(0, 80),
              selector,
              tier,
              region,
              elementType: type ? `${tag}[${type}]` : tag,
              fallbackSelectors: fallbacks,
            });
          }
        }

        // Parse buttons with resilience priority: data-testid -> getByRole -> semantic CSS
        const buttonRe = /<button\b([^>]*)>([\s\S]{0,160}?)<\/button>/gi;
        let bm: RegExpExecArray | null;
        let hasDestructive = false;
        while ((bm = buttonRe.exec(html)) && locators.length < 22) {
          const attrs = bm[1];
          const text = bm[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
          const testId = attrs.match(/\bdata-testid=["']([^"']+)["']/i)?.[1] || '';
          const ariaLabel = attrs.match(/\baria-label=["']([^"']+)["']/i)?.[1] || '';
          const label = (text || ariaLabel || testId).slice(0, 80);
          if (!label) continue;
          if (/\b(delete|remove|cancel subscription|pay now|charge|terminate|purge|refund)\b/i.test(label)) {
            hasDestructive = true;
          }
          const isAuthBtn = /\b(sign in|log in|login|continue|verify|sign up|register)\b/i.test(label);
          const fallbacks: string[] = [];
          let selector = '';
          let tier: RawCrawledLocator['tier'] = 'role';
          if (testId) {
            selector = `[data-testid="${testId}"]`;
            tier = 'data-testid';
            if (text) fallbacks.push(`getByRole('button', { name: '${text.slice(0, 60)}' })`);
          } else {
            selector = `getByRole('button', { name: '${label.replace(/'/g, "\\'")}' })`;
            tier = 'role';
          }
          pushLocator({
            label,
            selector,
            tier,
            region: isAuthBtn ? 'auth' : 'form',
            elementType: 'button',
            fallbackSelectors: fallbacks,
          });
        }

        // Parse internal links for navigation graph
        const linkRe = /<a\b([^>]*href=["']([^"'#]+)["'][^>]*)>([\s\S]{0,120}?)<\/a>/gi;
        let lm: RegExpExecArray | null;
        const internalLinks: string[] = [];
        const seenLinks = new Set<string>();
        while ((lm = linkRe.exec(html)) && internalLinks.length < 24) {
          const attrs = lm[1];
          const href = lm[2].trim();
          const linkText = lm[3].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
          if (!href || href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('javascript:')) {
            continue;
          }
          try {
            const resolvedHref = new URL(href, resolvedUrl);
            if (resolvedHref.origin !== baseParsed.origin) continue;
            const linkPattern = normalizeDiscoveryRoutePattern(resolvedHref.pathname);
            if (!seenLinks.has(linkPattern)) {
              seenLinks.add(linkPattern);
              internalLinks.push(linkPattern);
            }
            if (linkText && locators.length < 22) {
              const testId = attrs.match(/\bdata-testid=["']([^"']+)["']/i)?.[1] || '';
              pushLocator({
                label: linkText.slice(0, 70),
                selector: testId
                  ? `[data-testid="${testId}"]`
                  : `getByRole('link', { name: '${linkText.slice(0, 60).replace(/'/g, "\\'")}' })`,
                tier: testId ? 'data-testid' : 'role',
                region: 'nav',
                elementType: 'link',
                fallbackSelectors: [`a[href="${resolvedHref.pathname}"]`],
              });
            }
            if (next.depth + 1 <= maxDepth && !visitedPatterns.has(linkPattern)) {
              queue.push({ url: resolvedHref.toString(), depth: next.depth + 1 });
            }
          } catch {
            // ignore malformed href
          }
        }

        // If this is a client-side SPA shell (no static links/inputs in HTML), inspect its same-origin entry JS bundle!
        if (!spaSignals && isSpaFallbackHtml && locators.length < 3) {
          spaSignals = await inspectSpaBundleSignals(baseParsed.origin, html, `${baseParsed.origin}/`);
          if (spaSignals.detected && spaSignals.routes.length > 0) {
            for (const spaRoute of spaSignals.routes) {
              if (!seenLinks.has(spaRoute)) {
                seenLinks.add(spaRoute);
                internalLinks.push(spaRoute);
              }
            }
          }
        }

        const hasTableOrList = /<(table|tbody|thead)\b/i.test(html) || /role=["']grid["']/i.test(html);
        const hasModal = /role=["']dialog["']/i.test(html) || /aria-modal=["']true["']/i.test(html);
        const hasAuthGate =
          hasPasswordInput ||
          hasOtpCue ||
          /\/(login|signin|sign-in|auth|sso)\b/i.test(resolvedPattern);

        const contentHash = quickContentHash(
          `${pageTitle}|${headings.join(',')}|${locators.map((l) => l.selector).join(',')}|${internalLinks.join(',')}`,
        );

        if (params.deltaOnly && prior?.contentHash && prior.contentHash === contentHash && next.depth > 0) {
          results.push({
            routePattern: resolvedPattern,
            sampleUrl: resolvedUrl,
            title: pageTitle,
            depth: next.depth,
            status: 'skipped',
            reason: 'Delta mode: route DOM fingerprint unchanged since last discovery',
            headings,
            locators: [],
            internalLinks,
            hasAuthGate,
            hasDestructiveAction: hasDestructive,
            hasTableOrList,
            hasSearchOrFilter: hasSearchInput,
            hasModal,
            contentHash,
          });
          continue;
        }

        results.push({
          routePattern: resolvedPattern,
          sampleUrl: resolvedUrl,
          title: pageTitle,
          depth: next.depth,
          status: 'crawled',
          reason: isSpaFallbackHtml
            ? `SPA shell detected (${pageTitle}) — extracted ${spaSignals?.routes.length ?? 0} client routes from same-origin bundle`
            : undefined,
          headings,
          locators,
          internalLinks,
          hasAuthGate,
          hasDestructiveAction: hasDestructive,
          hasTableOrList,
          hasSearchOrFilter: hasSearchInput,
          hasModal,
          contentHash,
        });
      } catch {
        results.push({
          routePattern,
          sampleUrl: parsed.toString(),
          title: `Unreachable (${routePattern})`,
          depth: next.depth,
          status: 'unreachable',
          reason: 'Timed out or blocked from server fetch',
          headings: [],
          locators: [],
          internalLinks: [],
          hasAuthGate: false,
          hasDestructiveAction: false,
          hasTableOrList: false,
          hasSearchOrFilter: false,
          hasModal: false,
        });
      }
    }

    return {
      reachable: anyReachable,
      origin: baseParsed.origin,
      isSpa: Boolean(spaSignals?.detected),
      spaSignals,
      pages: results,
    };
  }

  const VALID_LOCATOR_TIERS = new Set([
    'data-testid',
    'role',
    'label',
    'placeholder',
    'semantic-css',
  ]);
  const VALID_REGIONS = new Set([
    'nav',
    'form',
    'table',
    'modal',
    'auth',
    'search-filter',
    'crud',
    'content',
  ]);
  const VALID_BRANCH_STATUSES = new Set(['Discovered', 'Needs Input', 'Skipped', 'Excluded']);
  const VALID_QUESTION_CATEGORIES = new Set([
    'auth',
    'test-input',
    'destructive',
    'business-rule',
  ]);

  app.post('/api/agent/autonomous-discover', async (req: Request, res: Response) => {
    try {
      const {
        projectName = 'QA Project',
        environmentName = 'QA',
        baseUrl = '',
        safeMode = false,
        roleHint = '',
        credentialsSummary = '',
        focusNotes = '',
        maxPages = 6,
        maxDepth = 2,
        skipDiscoveredByDefault = true,
        deltaOnly = false,
        excludePatterns = DEFAULT_DISCOVERY_EXCLUDES,
        previouslyDiscoveredPages = [],
        rememberedRules = [],
        knowledgeBaseContext = '',
      } = req.body ?? {};

      const cleanBaseUrl = String(baseUrl).trim();
      if (!/^https?:\/\//i.test(cleanBaseUrl)) {
        res.status(400).json({
          error: 'A valid project environment URL (http:// or https://) is required to start autonomous discovery.',
        });
        return;
      }

      const safeExcludes = Array.isArray(excludePatterns)
        ? excludePatterns.map((p) => String(p).trim()).filter(Boolean).slice(0, 30)
        : DEFAULT_DISCOVERY_EXCLUDES;

      const priorMap = new Map<string, { contentHash?: string; skipByDefault?: boolean }>();
      if (Array.isArray(previouslyDiscoveredPages)) {
        for (const p of previouslyDiscoveredPages) {
          if (p && typeof p === 'object' && typeof p.routePattern === 'string') {
            priorMap.set(p.routePattern, {
              contentHash: typeof p.contentHash === 'string' ? p.contentHash : undefined,
              skipByDefault: typeof p.skipByDefault === 'boolean' ? p.skipByDefault : true,
            });
          }
        }
      }

      const safeRemembered = Array.isArray(rememberedRules)
        ? rememberedRules
            .filter((r) => r && typeof r.label === 'string' && typeof r.value === 'string')
            .slice(0, 20)
        : [];

      const crawl = await crawlAppPagesForDiscovery({
        baseUrl: cleanBaseUrl,
        maxPages: Number(maxPages) || 6,
        maxDepth: Number(maxDepth) || 2,
        excludePatterns: safeExcludes,
        skipDiscoveredRoutes: priorMap,
        skipDiscoveredByDefault: Boolean(skipDiscoveredByDefault),
        deltaOnly: Boolean(deltaOnly),
      });

      const crawledDigest = crawl.pages
        .map((p, idx) => {
          const locSummary = p.locators
            .slice(0, 14)
            .map((l) => `  • [${l.tier}][${l.region}] ${l.label} => ${l.selector}`)
            .join('\n');
          return [
            `Page ${idx + 1}: ${p.routePattern} (status=${p.status}, depth=${p.depth}, title="${p.title}")`,
            p.reason ? `  Reason: ${p.reason}` : '',
            p.headings.length ? `  Headings: ${p.headings.join(' | ')}` : '',
            p.internalLinks.length ? `  Internal Links: ${p.internalLinks.slice(0, 12).join(', ')}` : '',
            `  Cues: authGate=${p.hasAuthGate}, destructive=${p.hasDestructiveAction}, table=${p.hasTableOrList}, search=${p.hasSearchOrFilter}, modal=${p.hasModal}`,
            locSummary ? `  DOM Locators:\n${locSummary}` : '',
          ]
            .filter(Boolean)
            .join('\n');
        })
        .join('\n\n');

      const rememberedText =
        safeRemembered.length > 0
          ? safeRemembered
              .map(
                (r: { category?: string; label: string; value: string; routePattern?: string }) =>
                  `- [${r.category || 'rule'}] ${r.label}${r.routePattern ? ` (${r.routePattern})` : ''}: ${r.value}`,
              )
              .join('\n')
          : 'None yet.';

      const spaSignalLines: string[] = [];
      if (crawl.spaSignals?.detected) {
        const excludedSpaRoutes = crawl.spaSignals.routes.filter((r) =>
          Boolean(matchesDiscoveryExclude(r, safeExcludes)),
        );
        const skippedSpaRoutes = crawl.spaSignals.routes.filter((r) => {
          const prior = priorMap.get(r);
          return (
            Boolean(prior) &&
            ((Boolean(skipDiscoveredByDefault) && prior?.skipByDefault !== false) ||
              prior?.skipByDefault === true)
          );
        });
        const eligibleSpaRoutes = crawl.spaSignals.routes.filter(
          (r) => !excludedSpaRoutes.includes(r) && !skippedSpaRoutes.includes(r),
        );
        spaSignalLines.push('SPA Client-Side Bundle Inspection (REAL routes & UI hooks extracted from same-origin JS bundle):');
        if (eligibleSpaRoutes.length > 0) {
          spaSignalLines.push(
            `- Discovered Client Routes (respect maxPages=${Number(maxPages) || 6}): ${eligibleSpaRoutes.slice(0, 24).join(', ')}`,
          );
        }
        if (excludedSpaRoutes.length > 0) {
          spaSignalLines.push(`- Excluded Client Routes (matched exclude rules): ${excludedSpaRoutes.slice(0, 12).join(', ')}`);
        }
        if (skippedSpaRoutes.length > 0) {
          spaSignalLines.push(`- Skipped Previously Discovered Routes: ${skippedSpaRoutes.slice(0, 12).join(', ')}`);
        }
        if (crawl.spaSignals.testIds.length > 0) {
          spaSignalLines.push(`- Real data-testid attributes in bundle: ${crawl.spaSignals.testIds.slice(0, 24).join(', ')}`);
        }
        if (crawl.spaSignals.placeholders.length > 0) {
          spaSignalLines.push(`- Real input placeholders in bundle: ${crawl.spaSignals.placeholders.slice(0, 24).join(' | ')}`);
        }
        if (crawl.spaSignals.ariaLabels.length > 0) {
          spaSignalLines.push(`- Real aria-label controls in bundle: ${crawl.spaSignals.ariaLabels.slice(0, 20).join(' | ')}`);
        }
      }

      const ai = getGeminiClient();
      const prompt = `You are an Autonomous Playwright MCP App Discovery Agent mapping a live web application into a structured App Graph, Resilient Locator Inventory, Screen-to-Screen User Flows, and a Non-Blocking Human-in-the-Loop Question Queue.

Project: ${String(projectName).trim()}
Target Environment: ${String(environmentName).trim()} (${cleanBaseUrl})
Safe Mode (Read-Only / No Destructive Actions): ${safeMode ? 'YES — STRICTLY READ-ONLY, block destructive mutations unless explicitly approved' : 'NO'}
Role / Test Account Context: ${String(roleHint).trim() || 'Not provided'}
Test Data Credentials Context: ${String(credentialsSummary).trim() || 'None provided'}
Additional Focus Notes: ${String(focusNotes).trim() || 'General full-app discovery'}
Scope Config: maxPages=${Number(maxPages) || 6}, maxDepth=${Number(maxDepth) || 2}, skipDiscoveredByDefault=${Boolean(skipDiscoveredByDefault)}, deltaOnly=${Boolean(deltaOnly)}
Exclude Patterns: ${safeExcludes.join(', ')}

Remembered Project Rules / Saved Answers:
${rememberedText}
${typeof knowledgeBaseContext === 'string' && knowledgeBaseContext.trim() ? `\nProject Knowledge Base Rules (MUST respect):\n${knowledgeBaseContext.trim().slice(0, 3500)}\n` : ''}
Live Crawl Observations (${crawl.reachable ? (crawl.isSpa ? 'Target reachable (Client-side SPA)' : 'Target reachable') : 'Restricted network — infer entry routes carefully from URL & context and ask clarifying questions where blocked'}):
${crawledDigest || `Entry URL ${cleanBaseUrl} could not be statically scraped (likely client-side SPA or behind auth/VPN).`}
${spaSignalLines.length > 0 ? `\n${spaSignalLines.join('\n')}` : ''}

INSTRUCTIONS:
1. Build a clean App Map of normalized route patterns (collapse dynamic IDs like /orders/101 -> /orders/:id). CRITICAL: Every routePattern MUST be a plain path starting with "/" (e.g. "/login", "/dashboard", "/surveys/:surveyId") — NEVER include protocol/host, angle brackets, or markdown links in routePattern!
   - Include up to ${Math.min(Number(maxPages) || 6, 10)} discovered routes plus any parked "Needs Input" routes (e.g., behind login/MFA or gated actions), and preserve any Excluded or Skipped routes noted above.
2. For each discovered page, rank locators strictly by Playwright stability priority:
   - data-testid (e.g. [data-testid="submit-btn"])
   - role (e.g. getByRole('button', { name: 'Sign in' }))
   - label (e.g. getByLabel('Email address'))
   - placeholder (e.g. getByPlaceholder('Search...'))
   - semantic-css (only if no better accessible hook exists; NEVER invent brittle hashed CSS classes)
   Prefer the REAL selectors, data-testid values, placeholders, and aria-labels extracted above whenever available!
3. Group interactive controls by functional region (nav, form, table, modal, auth, search-filter, crud, content) and list observed UI states (e.g., default, empty, validation error, loading, success).
4. Map 2 to 5 concrete reusable Screen-to-Screen User Flows (Page A -> action(locator) -> Page B) with concise 2–4 word titles, clear descriptions, and Given/When/Then acceptance criteria ready to promote to Requirements or Generate Test Cases.
5. Generate 1 to 4 targeted, NON-BLOCKING Agent Questions for genuine ambiguity or blockers only:
   - category "auth": login wall, MFA/OTP, or role credentials needed to explore gated routes
   - category "test-input": required business input (promo code, test card, tenant ID)
   - category "destructive": destructive action encountered (especially under Safe Mode) needing permission or skip confirmation
   - category "business-rule": unclear expected validation or permission rule
   Do NOT ask questions already answered in Remembered Project Rules or Test Data Credentials Context. Each question MUST include 2–3 concise quickOptions.
6. Return strictly valid JSON matching the schema.`;

      const response = await generateWithFallback(ai, {
        contents: prompt,
        config: {
          systemInstruction:
            'You are a Playwright MCP autonomous web application discovery agent. Produce accurate normalized routes, resilient Playwright locators, functional groups, reusable flows, and concise non-blocking human-in-the-loop questions. Return strictly valid JSON.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              crawlSummary: { type: Type.STRING },
              pages: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    routePattern: { type: Type.STRING },
                    sampleUrl: { type: Type.STRING },
                    title: { type: Type.STRING },
                    moduleName: { type: Type.STRING },
                    depth: { type: Type.NUMBER },
                    branchStatus: {
                      type: Type.STRING,
                      enum: ['Discovered', 'Needs Input', 'Skipped', 'Excluded'],
                    },
                    observedStates: { type: Type.ARRAY, items: { type: Type.STRING } },
                    notes: { type: Type.STRING },
                    locators: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          label: { type: Type.STRING },
                          selector: { type: Type.STRING },
                          tier: {
                            type: Type.STRING,
                            enum: ['data-testid', 'role', 'label', 'placeholder', 'semantic-css'],
                          },
                          region: {
                            type: Type.STRING,
                            enum: [
                              'nav',
                              'form',
                              'table',
                              'modal',
                              'auth',
                              'search-filter',
                              'crud',
                              'content',
                            ],
                          },
                          elementType: { type: Type.STRING },
                        },
                        required: ['label', 'selector', 'tier', 'region', 'elementType'],
                      },
                    },
                    functions: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          region: {
                            type: Type.STRING,
                            enum: [
                              'nav',
                              'form',
                              'table',
                              'modal',
                              'auth',
                              'search-filter',
                              'crud',
                              'content',
                            ],
                          },
                          name: { type: Type.STRING },
                          summary: { type: Type.STRING },
                          controls: { type: Type.ARRAY, items: { type: Type.STRING } },
                        },
                        required: ['region', 'name', 'summary', 'controls'],
                      },
                    },
                  },
                  required: [
                    'routePattern',
                    'sampleUrl',
                    'title',
                    'moduleName',
                    'depth',
                    'branchStatus',
                    'observedStates',
                    'locators',
                    'functions',
                  ],
                },
              },
              flows: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    moduleName: { type: Type.STRING },
                    startRoute: { type: Type.STRING },
                    description: { type: Type.STRING },
                    acceptanceCriteria: { type: Type.STRING },
                    priority: { type: Type.STRING, enum: ['P0', 'P1', 'P2', 'P3'] },
                    observedStates: { type: Type.ARRAY, items: { type: Type.STRING } },
                    steps: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          fromRoute: { type: Type.STRING },
                          action: { type: Type.STRING },
                          targetLabel: { type: Type.STRING },
                          locator: { type: Type.STRING },
                          toRoute: { type: Type.STRING },
                          expectedOutcome: { type: Type.STRING },
                        },
                        required: [
                          'fromRoute',
                          'action',
                          'targetLabel',
                          'locator',
                          'toRoute',
                          'expectedOutcome',
                        ],
                      },
                    },
                  },
                  required: [
                    'title',
                    'moduleName',
                    'startRoute',
                    'description',
                    'acceptanceCriteria',
                    'priority',
                    'observedStates',
                    'steps',
                  ],
                },
              },
              questions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    category: {
                      type: Type.STRING,
                      enum: ['auth', 'test-input', 'destructive', 'business-rule'],
                    },
                    routePattern: { type: Type.STRING },
                    branchLabel: { type: Type.STRING },
                    question: { type: Type.STRING },
                    rationale: { type: Type.STRING },
                    quickOptions: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: [
                    'category',
                    'routePattern',
                    'branchLabel',
                    'question',
                    'rationale',
                    'quickOptions',
                  ],
                },
              },
            },
            required: ['crawlSummary', 'pages', 'flows', 'questions'],
          },
        },
      });

      const now = new Date().toISOString();
      const parsed = JSON.parse((response.text ?? '{}').trim());
      const hashByRoute = new Map<string, string>();
      for (const cp of crawl.pages) {
        if (cp.contentHash) {
          hashByRoute.set(cp.routePattern, cp.contentHash);
        }
      }

      const rawPages = Array.isArray(parsed.pages) ? parsed.pages : [];
      const pages = rawPages.slice(0, 14).map((p: Record<string, unknown>, idx: number) => {
        const routePattern = normalizeDiscoveryRoutePattern(String(p.routePattern || '/'));
        const branchStatus = VALID_BRANCH_STATUSES.has(String(p.branchStatus))
          ? String(p.branchStatus)
          : 'Discovered';
        const rawLocs = Array.isArray(p.locators) ? p.locators : [];
        const rawFuncs = Array.isArray(p.functions) ? p.functions : [];
        return {
          id: `page-${Date.now()}-${idx}`,
          routePattern,
          sampleUrl: String(p.sampleUrl || cleanBaseUrl).trim(),
          title: String(p.title || routePattern).trim(),
          moduleName: String(p.moduleName || 'General').trim(),
          depth: typeof p.depth === 'number' ? Math.max(0, Math.min(3, Math.round(p.depth))) : 0,
          branchStatus,
          skipByDefault: branchStatus === 'Discovered' ? Boolean(skipDiscoveredByDefault) : false,
          observedStates: Array.isArray(p.observedStates)
            ? p.observedStates.map((s) => String(s).trim()).filter(Boolean).slice(0, 8)
            : ['default'],
          notes: typeof p.notes === 'string' && p.notes.trim() ? p.notes.trim() : undefined,
          contentHash: hashByRoute.get(routePattern),
          lastDiscoveredAt: now,
          locators: rawLocs.slice(0, 20).map((l: Record<string, unknown>, lIdx: number) => ({
            id: `loc-${Date.now()}-${idx}-${lIdx}`,
            label: String(l.label || 'Control').trim(),
            selector: String(l.selector || '').trim(),
            tier: VALID_LOCATOR_TIERS.has(String(l.tier)) ? String(l.tier) : 'semantic-css',
            region: VALID_REGIONS.has(String(l.region)) ? String(l.region) : 'content',
            elementType: String(l.elementType || 'element').trim(),
          })),
          functions: rawFuncs.slice(0, 8).map((f: Record<string, unknown>) => ({
            region: VALID_REGIONS.has(String(f.region)) ? String(f.region) : 'content',
            name: String(f.name || 'UI Section').trim(),
            summary: String(f.summary || '').trim(),
            controls: Array.isArray(f.controls)
              ? f.controls.map((c) => String(c).trim()).filter(Boolean).slice(0, 10)
              : [],
          })),
        };
      });

      const rawFlows = Array.isArray(parsed.flows) ? parsed.flows : [];
      const flows = rawFlows.slice(0, 8).map((f: Record<string, unknown>, idx: number) => {
        const rawSteps = Array.isArray(f.steps) ? f.steps : [];
        return {
          id: `dflow-${Date.now()}-${idx}`,
          title: String(f.title || `Discovered Flow ${idx + 1}`).trim(),
          moduleName: String(f.moduleName || 'General').trim(),
          startRoute: normalizeDiscoveryRoutePattern(String(f.startRoute || '/')),
          description: String(f.description || '').trim(),
          acceptanceCriteria: String(f.acceptanceCriteria || '').trim(),
          priority: VALID_PRIORITIES.has(String(f.priority)) ? String(f.priority) : 'P1',
          observedStates: Array.isArray(f.observedStates)
            ? f.observedStates.map((s) => String(s).trim()).filter(Boolean).slice(0, 6)
            : ['default', 'success'],
          steps: rawSteps.slice(0, 12).map((s: Record<string, unknown>) => ({
            fromRoute: normalizeDiscoveryRoutePattern(String(s.fromRoute || '/')),
            action: String(s.action || 'click').trim(),
            targetLabel: String(s.targetLabel || 'Control').trim(),
            locator: String(s.locator || '').trim(),
            toRoute: normalizeDiscoveryRoutePattern(String(s.toRoute || '/')),
            expectedOutcome: String(s.expectedOutcome || '').trim(),
          })),
          lastDiscoveredAt: now,
        };
      });

      const rawQuestions = Array.isArray(parsed.questions) ? parsed.questions : [];
      const questions = rawQuestions.slice(0, 5).map((q: Record<string, unknown>, idx: number) => ({
        id: `dq-${Date.now()}-${idx}`,
        category: VALID_QUESTION_CATEGORIES.has(String(q.category))
          ? String(q.category)
          : 'business-rule',
        routePattern: normalizeDiscoveryRoutePattern(String(q.routePattern || '/')),
        branchLabel: String(q.branchLabel || 'Parked Branch').trim(),
        question: String(q.question || '').trim(),
        rationale: String(q.rationale || '').trim(),
        quickOptions: Array.isArray(q.quickOptions)
          ? q.quickOptions.map((o) => String(o).trim()).filter(Boolean).slice(0, 3)
          : ['Continue in read-only mode', 'Skip this branch'],
        status: 'pending' as const,
        createdAt: now,
      }));

      res.json({
        crawlSummary: String(
          parsed.crawlSummary ||
            `Mapped ${pages.length} route(s) and ${flows.length} flow(s) on ${environmentName}.`,
        ),
        crawlStats: {
          reachable: crawl.reachable,
          livePagesCrawled: crawl.pages.filter((p) => p.status === 'crawled').length,
          skippedCount: crawl.pages.filter((p) => p.status === 'skipped').length,
          excludedCount: crawl.pages.filter((p) => p.status === 'excluded').length,
        },
        pages,
        flows,
        questions,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/agent/autonomous-discover/resume', async (req: Request, res: Response) => {
    try {
      const {
        projectName = 'QA Project',
        environmentName = 'QA',
        baseUrl = '',
        safeMode = false,
        question,
        answer = '',
        existingRoutes = [],
        rememberedRules = [],
      } = req.body ?? {};

      const cleanAnswer = String(answer).trim();
      if (!question || !cleanAnswer) {
        res.status(400).json({ error: 'Both the parked question and an answer are required to resume.' });
        return;
      }

      const ai = getGeminiClient();
      const routePattern = normalizeDiscoveryRoutePattern(String(question.routePattern || '/'));
      const knownRoutesText = Array.isArray(existingRoutes)
        ? existingRoutes.map((r) => String(r)).slice(0, 20).join(', ')
        : '/';
      const rulesText = Array.isArray(rememberedRules)
        ? rememberedRules
            .map((r: { label?: string; value?: string }) => `- ${r.label}: ${r.value}`)
            .slice(0, 15)
            .join('\n')
        : 'None';

      const prompt = `You are resuming a parked "Needs Input" branch in an Autonomous Playwright MCP App Discovery session.

Project: ${String(projectName).trim()}
Environment: ${String(environmentName).trim()} (${String(baseUrl).trim()})
Safe Mode: ${safeMode ? 'YES (read-only)' : 'NO'}
Already Mapped Routes: ${knownRoutesText}
Remembered Project Rules:
${rulesText}

Parked Branch Question:
- Category: ${String(question.category || 'business-rule')}
- Route: ${routePattern}
- Branch: ${String(question.branchLabel || 'Parked Branch')}
- Question Asked: ${String(question.question || '')}
- User Answer: ${cleanAnswer}

INSTRUCTIONS:
1. Based on the user's answer, resume ONLY this parked branch:
   - If the user chose to skip/block this branch, mark the page branchStatus as "Skipped" (or "Excluded") and return 0 new flows.
   - Otherwise, mark the unlocked route(s) as "Discovered", map their resilient Playwright locators (ranked: data-testid -> role -> label -> placeholder -> semantic-css), grouped functions, observed UI states, and 1–2 concrete screen-to-screen user flows unlocked by this answer.
2. Only add a follow-up question if strictly needed (usually 0 follow-up questions).
3. Return strictly valid JSON matching the schema.`;

      const response = await generateWithFallback(ai, {
        contents: prompt,
        config: {
          systemInstruction:
            'You resume a parked branch of an autonomous Playwright MCP discovery session using the human-in-the-loop answer. Return strictly valid JSON.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              resumeSummary: { type: Type.STRING },
              pages: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    routePattern: { type: Type.STRING },
                    sampleUrl: { type: Type.STRING },
                    title: { type: Type.STRING },
                    moduleName: { type: Type.STRING },
                    depth: { type: Type.NUMBER },
                    branchStatus: {
                      type: Type.STRING,
                      enum: ['Discovered', 'Needs Input', 'Skipped', 'Excluded'],
                    },
                    observedStates: { type: Type.ARRAY, items: { type: Type.STRING } },
                    notes: { type: Type.STRING },
                    locators: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          label: { type: Type.STRING },
                          selector: { type: Type.STRING },
                          tier: {
                            type: Type.STRING,
                            enum: ['data-testid', 'role', 'label', 'placeholder', 'semantic-css'],
                          },
                          region: {
                            type: Type.STRING,
                            enum: [
                              'nav',
                              'form',
                              'table',
                              'modal',
                              'auth',
                              'search-filter',
                              'crud',
                              'content',
                            ],
                          },
                          elementType: { type: Type.STRING },
                        },
                        required: ['label', 'selector', 'tier', 'region', 'elementType'],
                      },
                    },
                    functions: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          region: {
                            type: Type.STRING,
                            enum: [
                              'nav',
                              'form',
                              'table',
                              'modal',
                              'auth',
                              'search-filter',
                              'crud',
                              'content',
                            ],
                          },
                          name: { type: Type.STRING },
                          summary: { type: Type.STRING },
                          controls: { type: Type.ARRAY, items: { type: Type.STRING } },
                        },
                        required: ['region', 'name', 'summary', 'controls'],
                      },
                    },
                  },
                  required: [
                    'routePattern',
                    'sampleUrl',
                    'title',
                    'moduleName',
                    'depth',
                    'branchStatus',
                    'observedStates',
                    'locators',
                    'functions',
                  ],
                },
              },
              flows: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    moduleName: { type: Type.STRING },
                    startRoute: { type: Type.STRING },
                    description: { type: Type.STRING },
                    acceptanceCriteria: { type: Type.STRING },
                    priority: { type: Type.STRING, enum: ['P0', 'P1', 'P2', 'P3'] },
                    observedStates: { type: Type.ARRAY, items: { type: Type.STRING } },
                    steps: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          fromRoute: { type: Type.STRING },
                          action: { type: Type.STRING },
                          targetLabel: { type: Type.STRING },
                          locator: { type: Type.STRING },
                          toRoute: { type: Type.STRING },
                          expectedOutcome: { type: Type.STRING },
                        },
                        required: [
                          'fromRoute',
                          'action',
                          'targetLabel',
                          'locator',
                          'toRoute',
                          'expectedOutcome',
                        ],
                      },
                    },
                  },
                  required: [
                    'title',
                    'moduleName',
                    'startRoute',
                    'description',
                    'acceptanceCriteria',
                    'priority',
                    'observedStates',
                    'steps',
                  ],
                },
              },
            },
            required: ['resumeSummary', 'pages', 'flows'],
          },
        },
      });

      const now = new Date().toISOString();
      const parsed = JSON.parse((response.text ?? '{}').trim());
      const rawPages = Array.isArray(parsed.pages) ? parsed.pages : [];
      const pages = rawPages.slice(0, 6).map((p: Record<string, unknown>, idx: number) => ({
        id: `page-res-${Date.now()}-${idx}`,
        routePattern: normalizeDiscoveryRoutePattern(String(p.routePattern || routePattern)),
        sampleUrl: String(p.sampleUrl || baseUrl).trim(),
        title: String(p.title || routePattern).trim(),
        moduleName: String(p.moduleName || 'General').trim(),
        depth: typeof p.depth === 'number' ? Math.max(0, Math.min(3, Math.round(p.depth))) : 1,
        branchStatus: VALID_BRANCH_STATUSES.has(String(p.branchStatus))
          ? String(p.branchStatus)
          : 'Discovered',
        skipByDefault: true,
        observedStates: Array.isArray(p.observedStates)
          ? p.observedStates.map((s) => String(s).trim()).filter(Boolean).slice(0, 8)
          : ['default'],
        notes: typeof p.notes === 'string' && p.notes.trim() ? p.notes.trim() : undefined,
        lastDiscoveredAt: now,
        locators: (Array.isArray(p.locators) ? p.locators : [])
          .slice(0, 18)
          .map((l: Record<string, unknown>, lIdx: number) => ({
            id: `loc-res-${Date.now()}-${idx}-${lIdx}`,
            label: String(l.label || 'Control').trim(),
            selector: String(l.selector || '').trim(),
            tier: VALID_LOCATOR_TIERS.has(String(l.tier)) ? String(l.tier) : 'semantic-css',
            region: VALID_REGIONS.has(String(l.region)) ? String(l.region) : 'content',
            elementType: String(l.elementType || 'element').trim(),
          })),
        functions: (Array.isArray(p.functions) ? p.functions : [])
          .slice(0, 8)
          .map((f: Record<string, unknown>) => ({
            region: VALID_REGIONS.has(String(f.region)) ? String(f.region) : 'content',
            name: String(f.name || 'UI Section').trim(),
            summary: String(f.summary || '').trim(),
            controls: Array.isArray(f.controls)
              ? f.controls.map((c) => String(c).trim()).filter(Boolean).slice(0, 10)
              : [],
          })),
      }));

      const rawFlows = Array.isArray(parsed.flows) ? parsed.flows : [];
      const flows = rawFlows.slice(0, 4).map((f: Record<string, unknown>, idx: number) => ({
        id: `dflow-res-${Date.now()}-${idx}`,
        title: String(f.title || `Unlocked Flow ${idx + 1}`).trim(),
        moduleName: String(f.moduleName || 'General').trim(),
        startRoute: normalizeDiscoveryRoutePattern(String(f.startRoute || routePattern)),
        description: String(f.description || '').trim(),
        acceptanceCriteria: String(f.acceptanceCriteria || '').trim(),
        priority: VALID_PRIORITIES.has(String(f.priority)) ? String(f.priority) : 'P1',
        observedStates: Array.isArray(f.observedStates)
          ? f.observedStates.map((s) => String(s).trim()).filter(Boolean).slice(0, 6)
          : ['default', 'success'],
        steps: (Array.isArray(f.steps) ? f.steps : [])
          .slice(0, 10)
          .map((s: Record<string, unknown>) => ({
            fromRoute: normalizeDiscoveryRoutePattern(String(s.fromRoute || routePattern)),
            action: String(s.action || 'click').trim(),
            targetLabel: String(s.targetLabel || 'Control').trim(),
            locator: String(s.locator || '').trim(),
            toRoute: normalizeDiscoveryRoutePattern(String(s.toRoute || routePattern)),
            expectedOutcome: String(s.expectedOutcome || '').trim(),
          })),
        lastDiscoveredAt: now,
      }));

      res.json({
        resumeSummary: String(
          parsed.resumeSummary || `Resumed ${routePattern} with your answer.`,
        ),
        pages,
        flows,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // --- Guided Live Explore System: Phase 1 (Analyze live captured journey & ask smart QA questions) ---
  app.post('/api/agent/guided-explore/analyze', async (req: Request, res: Response) => {
    try {
      const {
        projectName = 'QA Project',
        environmentName = 'Dev',
        baseUrl = '',
        focusNotes = '',
        events = [],
        rememberedRules = [],
        repoIntelligence = null,
      } = req.body ?? {};

      if (!Array.isArray(events) || events.length === 0) {
        res.status(400).json({
          error:
            'Capture at least one route, screen scan, or user interaction before analyzing your Guided Explore session.',
        });
        return;
      }

      const safeEvents = events.slice(0, 120);
      const safeRemembered = Array.isArray(rememberedRules) ? rememberedRules.slice(0, 20) : [];
      const repoContextLines: string[] = [];
      if (repoIntelligence && typeof repoIntelligence === 'object') {
        const ri = repoIntelligence as {
          repoLabel?: string;
          summary?: string;
          validationRules?: Array<{ routeOrComponent?: string; field?: string; rule?: string }>;
          apiEndpoints?: Array<{ method?: string; path?: string; purpose?: string }>;
        };
        repoContextLines.push(
          `Connected Git Codebase (${String(ri.repoLabel || 'Repository').slice(0, 80)}): ${String(ri.summary || '').slice(0, 500)}`,
        );
        if (Array.isArray(ri.validationRules) && ri.validationRules.length > 0) {
          repoContextLines.push(
            'Known Code Validation Rules (do NOT ask obvious questions already proved here; instead verify product intent & flag gaps):',
            ...ri.validationRules
              .slice(0, 12)
              .map((v) => `- [${v.routeOrComponent || '/'}] ${v.field || 'field'}: ${v.rule || ''}`),
          );
        }
        if (Array.isArray(ri.apiEndpoints) && ri.apiEndpoints.length > 0) {
          repoContextLines.push(
            'Known Code API Endpoints:',
            ...ri.apiEndpoints
              .slice(0, 10)
              .map((a) => `- ${a.method || 'GET'} ${a.path || ''}: ${a.purpose || ''}`),
          );
        }
      }

      const ai = getGeminiClient();
      const prompt = [
        `You are a Principal QA Architect analyzing a LIVE user-driven browser exploration session for "${String(projectName).slice(0, 120)}" (${String(environmentName).slice(0, 40)} · ${String(baseUrl).slice(0, 220)}).`,
        focusNotes ? `QA Focus Notes: ${String(focusNotes).slice(0, 400)}` : '',
        ...(repoContextLines.length > 0 ? ['', ...repoContextLines] : []),
        '',
        'Remembered Project Knowledge (do NOT re-ask questions already answered here):',
        safeRemembered.length > 0
          ? safeRemembered
              .map(
                (r: { category?: string; label?: string; value?: string }) =>
                  `- [${r.category || 'rule'}] ${r.label}: ${r.value}`,
              )
              .join('\n')
          : 'None yet.',
        '',
        'Live Captured Browser Events (routes, user clicks/fills/selects, screen scans, validation snapshots, flow markers):',
        JSON.stringify(safeEvents).slice(0, 24000),
        '',
        'Your job:',
        '1. Build a normalized App Map ("pages") grouping the exact routes and live-observed Playwright locators from the captured events. Preserve exact Playwright locators and mark every live-captured locator as real & resilient.',
        '2. Reconstruct the observed user journeys ("flows") with step-by-step actions, locators, and observed UI states.',
        '3. Generate 3 to 5 HIGH-VALUE, SPECIFIC contextual questions ("questions") for the QA engineer that CANNOT be inferred from the DOM alone, specifically covering:',
        '   - Required vs optional fields & negative/duplicate validation rules (e.g., duplicate email, invalid format, promo codes)',
        '   - Expected success confirmation (banner text, redirect route, email/webhook)',
        '   - Role/permission or authentication boundaries',
        '   - Specific test data variations (valid/invalid/boundary values, user personas, ticket/item tiers)',
        '   Provide 2 to 4 realistic quick-pick "quickOptions" per question so the QA engineer can answer in one click or customize.',
        '4. Summarize detected form fields ("detectedFields") with fieldName, inputType, required, sampleValue, and routePath.',
      ]
        .filter(Boolean)
        .join('\n');

      const response = await generateWithFallback(ai, {
        contents: prompt,
        config: {
          systemInstruction:
            'You are a Principal QA Architect converting live user browser captures into verified Playwright App Maps, User Flows, and sharp contextual QA questions. Return strictly valid JSON.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              pages: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    routePattern: { type: Type.STRING },
                    sampleUrl: { type: Type.STRING },
                    title: { type: Type.STRING },
                    moduleName: { type: Type.STRING },
                    depth: { type: Type.INTEGER },
                    observedStates: { type: Type.ARRAY, items: { type: Type.STRING } },
                    notes: { type: Type.STRING },
                    locators: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          label: { type: Type.STRING },
                          selector: { type: Type.STRING },
                          tier: { type: Type.STRING },
                          region: { type: Type.STRING },
                          elementType: { type: Type.STRING },
                        },
                        required: ['label', 'selector', 'tier', 'region', 'elementType'],
                      },
                    },
                    functions: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          region: { type: Type.STRING },
                          name: { type: Type.STRING },
                          summary: { type: Type.STRING },
                          controls: { type: Type.ARRAY, items: { type: Type.STRING } },
                        },
                        required: ['region', 'name', 'summary', 'controls'],
                      },
                    },
                  },
                  required: [
                    'routePattern',
                    'sampleUrl',
                    'title',
                    'moduleName',
                    'depth',
                    'observedStates',
                    'locators',
                    'functions',
                  ],
                },
              },
              flows: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    moduleName: { type: Type.STRING },
                    startRoute: { type: Type.STRING },
                    description: { type: Type.STRING },
                    acceptanceCriteria: { type: Type.STRING },
                    priority: { type: Type.STRING },
                    observedStates: { type: Type.ARRAY, items: { type: Type.STRING } },
                    steps: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          fromRoute: { type: Type.STRING },
                          action: { type: Type.STRING },
                          targetLabel: { type: Type.STRING },
                          locator: { type: Type.STRING },
                          toRoute: { type: Type.STRING },
                          expectedOutcome: { type: Type.STRING },
                        },
                        required: [
                          'fromRoute',
                          'action',
                          'targetLabel',
                          'locator',
                          'toRoute',
                          'expectedOutcome',
                        ],
                      },
                    },
                  },
                  required: [
                    'title',
                    'moduleName',
                    'startRoute',
                    'description',
                    'acceptanceCriteria',
                    'priority',
                    'observedStates',
                    'steps',
                  ],
                },
              },
              questions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    category: { type: Type.STRING },
                    routePattern: { type: Type.STRING },
                    branchLabel: { type: Type.STRING },
                    question: { type: Type.STRING },
                    rationale: { type: Type.STRING },
                    quickOptions: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: [
                    'category',
                    'routePattern',
                    'branchLabel',
                    'question',
                    'rationale',
                    'quickOptions',
                  ],
                },
              },
              detectedFields: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    fieldName: { type: Type.STRING },
                    routePath: { type: Type.STRING },
                    inputType: { type: Type.STRING },
                    required: { type: Type.BOOLEAN },
                    sampleValue: { type: Type.STRING },
                  },
                  required: ['fieldName', 'routePath', 'inputType', 'required'],
                },
              },
            },
            required: ['summary', 'pages', 'flows', 'questions', 'detectedFields'],
          },
        },
      });

      const now = new Date().toISOString();
      const parsed = JSON.parse((response.text ?? '{}').trim());
      const rawPages = Array.isArray(parsed.pages) ? parsed.pages : [];
      const pages = rawPages.slice(0, 12).map((p: Record<string, unknown>, idx: number) => ({
        id: `page-live-${Date.now()}-${idx}`,
        routePattern: normalizeDiscoveryRoutePattern(String(p.routePattern || '/')),
        sampleUrl: String(p.sampleUrl || baseUrl || '/').trim(),
        title: String(p.title || p.routePattern || 'Captured Screen').trim(),
        moduleName: String(p.moduleName || 'Core Flow').trim(),
        depth: typeof p.depth === 'number' ? Math.max(0, Math.min(3, Math.round(p.depth))) : idx,
        branchStatus: 'Discovered',
        skipByDefault: true,
        observedStates: Array.isArray(p.observedStates)
          ? p.observedStates.map((s) => String(s).trim()).filter(Boolean).slice(0, 8)
          : ['default'],
        notes: typeof p.notes === 'string' && p.notes.trim() ? p.notes.trim() : 'Captured via Guided Live Explore',
        lastDiscoveredAt: now,
        locators: (Array.isArray(p.locators) ? p.locators : [])
          .slice(0, 28)
          .map((l: Record<string, unknown>, lIdx: number) => ({
            id: `loc-live-${Date.now()}-${idx}-${lIdx}`,
            label: String(l.label || 'Control').trim(),
            selector: String(l.selector || '').trim(),
            tier: VALID_LOCATOR_TIERS.has(String(l.tier)) ? String(l.tier) : 'semantic-css',
            region: VALID_REGIONS.has(String(l.region)) ? String(l.region) : 'content',
            elementType: String(l.elementType || 'element').trim(),
            // Live-captured DOM elements are auto-verified
            verificationStatus: 'Verified',
          })),
        functions: (Array.isArray(p.functions) ? p.functions : [])
          .slice(0, 10)
          .map((f: Record<string, unknown>) => ({
            region: VALID_REGIONS.has(String(f.region)) ? String(f.region) : 'content',
            name: String(f.name || 'UI Section').trim(),
            summary: String(f.summary || '').trim(),
            controls: Array.isArray(f.controls)
              ? f.controls.map((c) => String(c).trim()).filter(Boolean).slice(0, 12)
              : [],
          })),
      }));

      const rawFlows = Array.isArray(parsed.flows) ? parsed.flows : [];
      const flows = rawFlows.slice(0, 8).map((f: Record<string, unknown>, idx: number) => ({
        id: `dflow-live-${Date.now()}-${idx}`,
        title: String(f.title || `Captured Flow ${idx + 1}`).trim(),
        moduleName: String(f.moduleName || 'Core Flow').trim(),
        startRoute: normalizeDiscoveryRoutePattern(String(f.startRoute || '/')),
        description: String(f.description || '').trim(),
        acceptanceCriteria: String(f.acceptanceCriteria || '').trim(),
        priority: VALID_PRIORITIES.has(String(f.priority)) ? String(f.priority) : 'P0',
        observedStates: Array.isArray(f.observedStates)
          ? f.observedStates.map((s) => String(s).trim()).filter(Boolean).slice(0, 8)
          : ['default', 'success'],
        steps: (Array.isArray(f.steps) ? f.steps : [])
          .slice(0, 14)
          .map((s: Record<string, unknown>) => ({
            fromRoute: normalizeDiscoveryRoutePattern(String(s.fromRoute || '/')),
            action: String(s.action || 'click').trim(),
            targetLabel: String(s.targetLabel || 'Control').trim(),
            locator: String(s.locator || '').trim(),
            toRoute: normalizeDiscoveryRoutePattern(String(s.toRoute || '/')),
            expectedOutcome: String(s.expectedOutcome || '').trim(),
          })),
        lastDiscoveredAt: now,
      }));

      const rawQuestions = Array.isArray(parsed.questions) ? parsed.questions : [];
      const questions = rawQuestions.slice(0, 6).map((q: Record<string, unknown>, idx: number) => ({
        id: `dq-live-${Date.now()}-${idx}`,
        category: VALID_QUESTION_CATEGORIES.has(String(q.category))
          ? String(q.category)
          : 'business-rule',
        routePattern: normalizeDiscoveryRoutePattern(String(q.routePattern || '/')),
        branchLabel: String(q.branchLabel || 'Captured Flow').trim(),
        question: String(q.question || '').trim(),
        rationale: String(
          q.rationale || 'Clarifies business rules & test data expectations.',
        ).trim(),
        quickOptions: Array.isArray(q.quickOptions)
          ? q.quickOptions.map((o) => String(o).trim()).filter(Boolean).slice(0, 4)
          : [],
        status: 'pending',
        createdAt: now,
      }));

      const detectedFields = (Array.isArray(parsed.detectedFields) ? parsed.detectedFields : [])
        .slice(0, 20)
        .map((d: Record<string, unknown>) => ({
          fieldName: String(d.fieldName || 'Field').trim(),
          routePath: normalizeDiscoveryRoutePattern(String(d.routePath || '/')),
          inputType: String(d.inputType || 'text').trim(),
          required: Boolean(d.required),
          sampleValue: typeof d.sampleValue === 'string' ? d.sampleValue.trim().slice(0, 120) : '',
        }));

      res.json({
        summary: String(
          parsed.summary ||
            `Captured ${pages.length} route(s), ${flows.length} flow(s), and generated ${questions.length} contextual QA question(s).`,
        ),
        pages,
        flows,
        questions,
        detectedFields,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // --- Guided Live Explore System: Phase 2 (Synthesize confirmed Requirements, Enriched Flows & Test Data from QA answers) ---
  app.post('/api/agent/guided-explore/synthesize', async (req: Request, res: Response) => {
    try {
      const {
        projectName = 'QA Project',
        projectKey = 'QA',
        environmentName = 'Dev',
        baseUrl = '',
        pages = [],
        flows = [],
        detectedFields = [],
        qaAnswers = [],
      } = req.body ?? {};

      const ai = getGeminiClient();
      const prompt = [
        `You are a Principal QA Architect finalizing Requirements, Enriched User Flows, and Realistic Test Data for "${String(projectName).slice(0, 120)}" (${String(environmentName).slice(0, 40)} · ${String(baseUrl).slice(0, 220)}).`,
        '',
        'Captured Routes & Locators:',
        JSON.stringify(Array.isArray(pages) ? pages.slice(0, 10) : []).slice(0, 10000),
        '',
        'Captured Flows:',
        JSON.stringify(Array.isArray(flows) ? flows.slice(0, 8) : []).slice(0, 8000),
        '',
        'Detected Form Fields:',
        JSON.stringify(Array.isArray(detectedFields) ? detectedFields.slice(0, 20) : []),
        '',
        'QA Engineer Answers to Contextual Questions (AUTHORITATIVE domain rules — incorporate EVERY answer):',
        JSON.stringify(Array.isArray(qaAnswers) ? qaAnswers.slice(0, 12) : []),
        '',
        'Generate:',
        '1. "summary": crisp confirmation of what was built using the user capture + QA answers.',
        '2. "enrichedFlows": refine the captured flows so each flow has comprehensive, testable "acceptanceCriteria" reflecting both the captured steps AND all QA answers (positive, negative, validation, boundary).',
        '3. "requirements": 2 to 6 crisp, actionable QA requirements (title, description, acceptanceCriteria, priority P0-P3, moduleName, routePath) ready to drive AI Test Cases and Traceability.',
        '4. "testData": a structured JSON test dataset ("title", "summary", "structure", "qaNotes", "records" as an array of 5-8 concrete objects covering valid happy-path, negative/invalid, duplicate, and boundary scenarios tailored to the exact captured form fields and QA answers).',
      ].join('\n');

      const response = await generateWithFallback(ai, {
        contents: prompt,
        config: {
          systemInstruction:
            'You are a Principal QA Architect producing confirmed Requirements, enriched Flows, and realistic Valid/Invalid/Boundary Test Data JSON records grounded in real browser captures and QA engineer answers. Return strictly valid JSON.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              enrichedFlows: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    moduleName: { type: Type.STRING },
                    startRoute: { type: Type.STRING },
                    description: { type: Type.STRING },
                    acceptanceCriteria: { type: Type.STRING },
                    priority: { type: Type.STRING },
                    observedStates: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: [
                    'title',
                    'moduleName',
                    'startRoute',
                    'description',
                    'acceptanceCriteria',
                    'priority',
                    'observedStates',
                  ],
                },
              },
              requirements: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    description: { type: Type.STRING },
                    acceptanceCriteria: { type: Type.STRING },
                    priority: { type: Type.STRING },
                    moduleName: { type: Type.STRING },
                    routePath: { type: Type.STRING },
                  },
                  required: [
                    'title',
                    'description',
                    'acceptanceCriteria',
                    'priority',
                    'moduleName',
                    'routePath',
                  ],
                },
              },
              testData: {
                type: Type.OBJECT,
                properties: {
                  title: { type: Type.STRING },
                  summary: { type: Type.STRING },
                  structure: { type: Type.STRING },
                  qaNotes: { type: Type.ARRAY, items: { type: Type.STRING } },
                  recordsJson: { type: Type.STRING },
                  recordCount: { type: Type.INTEGER },
                },
                required: ['title', 'summary', 'structure', 'qaNotes', 'recordsJson', 'recordCount'],
              },
            },
            required: ['summary', 'enrichedFlows', 'requirements', 'testData'],
          },
        },
      });

      const now = new Date().toISOString();
      const parsed = JSON.parse((response.text ?? '{}').trim());
      const cleanBase = String(baseUrl || '').trim().replace(/\/$/, '');

      const enrichedFlowsRaw = Array.isArray(parsed.enrichedFlows) ? parsed.enrichedFlows : [];
      const originalFlows = Array.isArray(flows) ? flows : [];
      const mergedFlows = originalFlows.map((orig: Record<string, unknown>, idx: number) => {
        const match =
          enrichedFlowsRaw.find(
            (ef: Record<string, unknown>) =>
              String(ef.title || '').toLowerCase() === String(orig.title || '').toLowerCase(),
          ) || enrichedFlowsRaw[idx];
        if (!match) return orig;
        return {
          ...orig,
          title: String(match.title || orig.title).trim(),
          moduleName: String(match.moduleName || orig.moduleName || 'Core Flow').trim(),
          description: String(match.description || orig.description || '').trim(),
          acceptanceCriteria: String(
            match.acceptanceCriteria || orig.acceptanceCriteria || '',
          ).trim(),
          priority: VALID_PRIORITIES.has(String(match.priority))
            ? String(match.priority)
            : String(orig.priority || 'P0'),
          observedStates:
            Array.isArray(match.observedStates) && match.observedStates.length > 0
              ? match.observedStates.map((s: unknown) => String(s).trim()).filter(Boolean)
              : orig.observedStates,
          lastDiscoveredAt: now,
        };
      });

      const rawReqs = Array.isArray(parsed.requirements) ? parsed.requirements : [];
      const requirements = rawReqs.slice(0, 8).map((r: Record<string, unknown>, idx: number) => {
        const routePath = normalizeDiscoveryRoutePattern(String(r.routePath || '/'));
        return {
          id: `REQ-${String(projectKey || 'QA').toUpperCase()}-EXP-${Date.now().toString().slice(-4)}-${idx + 1}`,
          title: String(r.title || `Captured Requirement ${idx + 1}`).trim(),
          description: String(r.description || '').trim(),
          acceptanceCriteria: String(r.acceptanceCriteria || '').trim(),
          priority: VALID_PRIORITIES.has(String(r.priority)) ? String(r.priority) : 'P1',
          moduleName: String(r.moduleName || 'Core Flow').trim(),
          sourceType: 'discovered',
          sourceRef: `Explore System · Guided Capture (${environmentName} · ${routePath})`,
          sourceUrl: cleanBase ? `${cleanBase}${routePath === '/' ? '' : routePath}` : undefined,
          routePath,
          reviewStatus: 'Confirmed',
          createdAt: now,
          updatedAt: now,
        };
      });

      const td = (parsed.testData ?? {}) as Record<string, unknown>;
      let formattedOutput = String(td.recordsJson || '[]').trim();
      let recordCount = Number(td.recordCount) || 0;
      try {
        const parsedRecords = JSON.parse(formattedOutput);
        if (Array.isArray(parsedRecords)) {
          formattedOutput = JSON.stringify(parsedRecords, null, 2);
          recordCount = parsedRecords.length;
        }
      } catch {
        // Keep raw JSON text if model returned formatted string
        if (!recordCount) recordCount = 5;
      }

      const testDataSet = {
        id: `data-explore-${Date.now()}`,
        title: String(td.title || `${projectName} · Guided Explore Test Data`).trim(),
        summary: String(
          td.summary ||
            'Valid, invalid, and boundary test data generated from live browser exploration and QA engineer rules.',
        ).trim(),
        structure: String(td.structure || 'scenario, inputs, expectedOutcome').trim(),
        format: 'json' as const,
        constraint: 'mixed' as const,
        recordCount: Math.max(1, recordCount),
        formattedOutput,
        qaNotes: Array.isArray(td.qaNotes)
          ? td.qaNotes.map((n) => String(n).trim()).filter(Boolean).slice(0, 6)
          : ['Built from live captured form fields and QA answers in Explore System.'],
        createdAt: now,
        sourceType: 'exploration' as const,
      };

      res.json({
        summary: String(
          parsed.summary ||
            `Synthesized ${requirements.length} confirmed requirement(s), enriched ${mergedFlows.length} flow(s), and generated ${testDataSet.recordCount} test data records.`,
        ),
        flows: mergedFlows,
        requirements,
        testDataSet,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // --- Connect Git Repository: Safe Public GitHub High-Signal File Fetcher ---
  const GITHUB_OWNER_REPO_RE = /^[a-zA-Z0-9_.-]{1,100}$/;
  const GITHUB_BRANCH_RE = /^[a-zA-Z0-9._/-]{1,120}$/;
  const SERVER_SENSITIVE_FILE_RE =
    /(^\.env(\.|$)|\.pem$|\.key$|\.p12$|\.pfx$|id_rsa|secrets?\.(json|ya?ml|ts|js|env)$|credentials?\.(json|ya?ml)$|package-lock\.json$|yarn\.lock$|pnpm-lock\.yaml$)/i;
  const SERVER_ALLOWED_REPO_EXT_RE =
    /\.(tsx?|jsx?|vue|svelte|html|py|rb|go|java|kt|cs|php|ya?ml|json|graphql|gql|prisma)$/i;

  function redactRepoSecrets(raw: string): string {
    return raw
      .replace(
        /(api[_-]?key|secret|token|password|passwd|private[_-]?key)\s*[:=]\s*['"`][^'"`\n]{6,}['"`]/gi,
        '$1: "[REDACTED]"',
      )
      .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_GOOGLE_KEY]')
      .replace(/gh[pousr]_[0-9A-Za-z_]{20,}/g, '[REDACTED_GITHUB_TOKEN]')
      .replace(/sk-[0-9A-Za-z_-]{20,}/g, '[REDACTED_SECRET_KEY]')
      .replace(
        /-----BEGIN [A-Z ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z ]+PRIVATE KEY-----/g,
        '[REDACTED_PRIVATE_KEY]',
      );
  }

  function scoreRepoPathServer(filePath: string): {
    score: number;
    category: 'route' | 'ui-form' | 'validation' | 'api' | 'config' | 'other';
  } {
    const lower = filePath.toLowerCase();
    const baseName = lower.split('/').pop() || '';
    if (
      lower.includes('node_modules/') ||
      lower.startsWith('.git/') ||
      lower.includes('/dist/') ||
      lower.includes('/build/') ||
      SERVER_SENSITIVE_FILE_RE.test(baseName) ||
      !SERVER_ALLOWED_REPO_EXT_RE.test(lower)
    ) {
      return { score: -1, category: 'other' };
    }
    if (/\.(spec|test|stories)\.[jt]sx?$/.test(lower)) {
      return { score: 1, category: 'other' };
    }
    let score = 2;
    let category: 'route' | 'ui-form' | 'validation' | 'api' | 'config' | 'other' = 'other';
    if (/(route|router|app\.tsx|app\.jsx|page\.tsx|pages\/|app\/.*\/page\.)/i.test(lower)) {
      score += 12;
      category = 'route';
    }
    if (/(schema|validat|zod|yup|joi|rules|form|register|checkout|login|auth|signup|modal)/i.test(lower)) {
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

  app.post('/api/agent/repo-explore/fetch-github', async (req: Request, res: Response) => {
    try {
      const rawUrl = String(req.body?.repoUrl || '').trim();
      const requestedBranch = String(req.body?.branch || '').trim();

      const cleanedUrl = rawUrl.replace(/\.git$/i, '').replace(/\/+$/, '');
      const ghMatch = cleanedUrl.match(
        /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/]+)\/([^/]+)(?:\/tree\/(.+))?$/i,
      );
      if (!ghMatch) {
        res.status(400).json({
          error:
            'Enter a valid GitHub repository URL (for example: https://github.com/owner/repo). For private or GitLab/Bitbucket repos, use Link Local Git Folder.',
        });
        return;
      }

      const owner = ghMatch[1].trim();
      const repo = ghMatch[2].trim();
      const urlBranch = ghMatch[3]?.trim() || '';
      const branchCandidate = requestedBranch || urlBranch;

      if (!GITHUB_OWNER_REPO_RE.test(owner) || !GITHUB_OWNER_REPO_RE.test(repo)) {
        res.status(400).json({ error: 'Invalid GitHub owner or repository name.' });
        return;
      }
      if (branchCandidate && !GITHUB_BRANCH_RE.test(branchCandidate)) {
        res.status(400).json({ error: 'Invalid Git branch name.' });
        return;
      }

      const ghHeaders = {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'Intelligent-Testing-QA-Explorer',
      };

      const metaResp = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
        { headers: ghHeaders, signal: AbortSignal.timeout(10_000) },
      );

      if (metaResp.status === 404 || metaResp.status === 403) {
        res.status(metaResp.status).json({
          error:
            metaResp.status === 404
              ? `Repository "${owner}/${repo}" was not found or is private. For private repositories, switch to Link Local Git Folder (no token required).`
              : 'GitHub public API rate limit reached or repository requires authentication. Use Link Local Git Folder for instant unlimited scanning.',
        });
        return;
      }
      if (!metaResp.ok) {
        res.status(502).json({ error: `GitHub API returned status ${metaResp.status}.` });
        return;
      }

      const repoMeta = (await metaResp.json()) as { default_branch?: string; full_name?: string };
      const resolvedBranch = branchCandidate || repoMeta.default_branch || 'main';

      const treeResp = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(resolvedBranch)}?recursive=1`,
        { headers: ghHeaders, signal: AbortSignal.timeout(12_000) },
      );
      if (!treeResp.ok) {
        res.status(400).json({
          error: `Could not read branch "${resolvedBranch}" from ${owner}/${repo}. Verify the branch name and try again.`,
        });
        return;
      }

      const treeJson = (await treeResp.json()) as {
        tree?: Array<{ path?: string; type?: string; size?: number }>;
      };
      const blobs = (Array.isArray(treeJson.tree) ? treeJson.tree : []).filter(
        (item) => item.type === 'blob' && typeof item.path === 'string' && (item.size ?? 0) < 120_000,
      );

      const ranked = blobs
        .map((b) => {
          const p = String(b.path);
          const { score, category } = scoreRepoPathServer(p);
          return { path: p, score, category };
        })
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
        .slice(0, 16);

      const encodedBranchPath = resolvedBranch
        .split('/')
        .map((seg) => encodeURIComponent(seg))
        .join('/');

      const fetchedFiles: Array<{
        path: string;
        category: 'route' | 'ui-form' | 'validation' | 'api' | 'config' | 'other';
        content: string;
        extractedTestIds: string[];
        extractedRoutes: string[];
      }> = [];

      let totalChars = 0;
      const results = await Promise.allSettled(
        ranked.map(async (item) => {
          const encodedPath = item.path
            .split('/')
            .map((seg) => encodeURIComponent(seg))
            .join('/');
          const rawResp = await fetch(
            `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodedBranchPath}/${encodedPath}`,
            { headers: { 'User-Agent': 'Intelligent-Testing-QA-Explorer' }, signal: AbortSignal.timeout(8_000) },
          );
          if (!rawResp.ok) return null;
          const text = await rawResp.text();
          return { item, text };
        }),
      );

      for (const r of results) {
        if (r.status !== 'fulfilled' || !r.value || totalChars >= 26_000) continue;
        const redacted = redactRepoSecrets(r.value.text);
        const clipped = redacted.slice(0, Math.min(1_700, 26_000 - totalChars));
        if (!clipped.trim()) continue;
        totalChars += clipped.length;
        fetchedFiles.push({
          path: r.value.item.path,
          category: r.value.item.category,
          content: clipped,
          extractedTestIds: [],
          extractedRoutes: [],
        });
      }

      if (fetchedFiles.length === 0) {
        res.status(400).json({
          error:
            'No scannable frontend/API source files were found in this repository branch. Try specifying a branch or using Link Local Git Folder.',
        });
        return;
      }

      res.json({
        repoLabel: repoMeta.full_name || `${owner}/${repo}`,
        repoUrl: `https://github.com/${owner}/${repo}`,
        branch: resolvedBranch,
        totalFilesVisited: blobs.length,
        files: fetchedFiles,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch GitHub repository.';
      res.status(500).json({ error: msg });
    }
  });

  // --- Connect Git Repository: White-Box Codebase & Git Diff QA Analyzer ---
  app.post('/api/agent/repo-explore/analyze', async (req: Request, res: Response) => {
    try {
      const {
        projectName = 'QA Project',
        environmentName = 'Dev',
        baseUrl = '',
        sourceType = 'local-folder',
        repoLabel = 'Connected Git Repository',
        repoUrl = '',
        branch = '',
        focusNotes = '',
        files = [],
        diffText = '',
        existingRoutes = [],
        rememberedRules = [],
      } = req.body ?? {};

      const safeFiles = Array.isArray(files) ? files.slice(0, 26) : [];
      const safeDiff = typeof diffText === 'string' ? redactRepoSecrets(diffText).slice(0, 22_000) : '';

      if (safeFiles.length === 0 && !safeDiff.trim()) {
        res.status(400).json({
          error: 'Provide scanned repository files or a git diff to analyze.',
        });
        return;
      }

      const safeRemembered = Array.isArray(rememberedRules) ? rememberedRules.slice(0, 20) : [];
      const ai = getGeminiClient();

      const prompt = [
        `You are a Principal White-Box QA Architect inspecting source code${safeDiff ? ' and a Git diff' : ''} for "${String(projectName).slice(0, 120)}" (${String(repoLabel).slice(0, 100)}${branch ? ` · branch: ${String(branch).slice(0, 60)}` : ''}).`,
        baseUrl ? `Target Environment (${String(environmentName).slice(0, 40)}): ${String(baseUrl).slice(0, 200)}` : '',
        focusNotes ? `QA Focus Notes: ${String(focusNotes).slice(0, 400)}` : '',
        Array.isArray(existingRoutes) && existingRoutes.length > 0
          ? `Already Mapped Routes: ${existingRoutes.slice(0, 20).join(', ')}`
          : '',
        '',
        'Remembered Project Knowledge (do NOT re-ask these):',
        safeRemembered.length > 0
          ? safeRemembered
              .map(
                (r: { category?: string; label?: string; value?: string }) =>
                  `- [${r.category || 'rule'}] ${r.label}: ${r.value}`,
              )
              .join('\n')
          : 'None yet.',
        '',
        ...(safeFiles.length > 0
          ? [
              'High-Signal Repository Source Files (secret-redacted):',
              JSON.stringify(safeFiles).slice(0, 26_000),
            ]
          : []),
        ...(safeDiff.trim() ? ['', 'Git Diff / Pull Request Changes:', safeDiff] : []),
        '',
        'IMPORTANT QA GUARDRAIL: Code shows what was BUILT, not always what SHOULD happen. Extract exact source facts AND actively question potential missing validations, edge cases, or security gaps.',
        '',
        'Produce:',
        '1. "summary": concise architectural overview of screens, state, validation, and API surface.',
        '2. "pages": normalized App Map routes with source-extracted Playwright locators (prioritize exact data-testid, getByRole, getByLabel, placeholder found in code).',
        '3. "flows": key end-to-end user journeys derived from routes, forms, and handlers.',
        '4. "apiEndpoints": list of REST/GraphQL endpoints observed (method, path, purpose, authRequired, errorStatuses).',
        '5. "validationRules": exact form/input validation rules found in code (routeOrComponent, field, rule, errorCopy).',
        '6. "detectedFields": form input schema (fieldName, routePath, inputType, required, sampleValue) to drive Test Data generation.',
        '7. "impactSummary": 3-6 concise change-impact or high-risk QA regression bullets (especially highlighting changed routes/locators if a git diff was supplied).',
        '8. "questions": 3 to 5 SHARP product-intent or potential-bug questions ("branchLabel", "question", "rationale", "quickOptions") that do NOT ask obvious facts already proven in code, and instead clarify ambiguous rules, missing checks, or role boundaries.',
      ]
        .filter(Boolean)
        .join('\n');

      const response = await generateWithFallback(ai, {
        contents: prompt,
        config: {
          systemInstruction:
            'You are a Principal White-Box QA Architect extracting routes, resilient Playwright locators, form validation rules, API contracts, regression risks, and sharp product-intent QA questions from source code and git diffs. Return strictly valid JSON.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              impactSummary: { type: Type.ARRAY, items: { type: Type.STRING } },
              apiEndpoints: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    method: { type: Type.STRING },
                    path: { type: Type.STRING },
                    purpose: { type: Type.STRING },
                    authRequired: { type: Type.BOOLEAN },
                    errorStatuses: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: ['method', 'path', 'purpose', 'authRequired', 'errorStatuses'],
                },
              },
              validationRules: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    routeOrComponent: { type: Type.STRING },
                    field: { type: Type.STRING },
                    rule: { type: Type.STRING },
                    errorCopy: { type: Type.STRING },
                  },
                  required: ['routeOrComponent', 'field', 'rule'],
                },
              },
              pages: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    routePattern: { type: Type.STRING },
                    sampleUrl: { type: Type.STRING },
                    title: { type: Type.STRING },
                    moduleName: { type: Type.STRING },
                    depth: { type: Type.INTEGER },
                    observedStates: { type: Type.ARRAY, items: { type: Type.STRING } },
                    notes: { type: Type.STRING },
                    locators: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          label: { type: Type.STRING },
                          selector: { type: Type.STRING },
                          tier: { type: Type.STRING },
                          region: { type: Type.STRING },
                          elementType: { type: Type.STRING },
                        },
                        required: ['label', 'selector', 'tier', 'region', 'elementType'],
                      },
                    },
                    functions: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          region: { type: Type.STRING },
                          name: { type: Type.STRING },
                          summary: { type: Type.STRING },
                          controls: { type: Type.ARRAY, items: { type: Type.STRING } },
                        },
                        required: ['region', 'name', 'summary', 'controls'],
                      },
                    },
                  },
                  required: [
                    'routePattern',
                    'sampleUrl',
                    'title',
                    'moduleName',
                    'depth',
                    'observedStates',
                    'locators',
                    'functions',
                  ],
                },
              },
              flows: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    moduleName: { type: Type.STRING },
                    startRoute: { type: Type.STRING },
                    description: { type: Type.STRING },
                    acceptanceCriteria: { type: Type.STRING },
                    priority: { type: Type.STRING },
                    observedStates: { type: Type.ARRAY, items: { type: Type.STRING } },
                    steps: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          fromRoute: { type: Type.STRING },
                          action: { type: Type.STRING },
                          targetLabel: { type: Type.STRING },
                          locator: { type: Type.STRING },
                          toRoute: { type: Type.STRING },
                          expectedOutcome: { type: Type.STRING },
                        },
                        required: [
                          'fromRoute',
                          'action',
                          'targetLabel',
                          'locator',
                          'toRoute',
                          'expectedOutcome',
                        ],
                      },
                    },
                  },
                  required: [
                    'title',
                    'moduleName',
                    'startRoute',
                    'description',
                    'acceptanceCriteria',
                    'priority',
                    'observedStates',
                    'steps',
                  ],
                },
              },
              detectedFields: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    fieldName: { type: Type.STRING },
                    routePath: { type: Type.STRING },
                    inputType: { type: Type.STRING },
                    required: { type: Type.BOOLEAN },
                    sampleValue: { type: Type.STRING },
                  },
                  required: ['fieldName', 'routePath', 'inputType', 'required'],
                },
              },
              questions: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    category: { type: Type.STRING },
                    routePattern: { type: Type.STRING },
                    branchLabel: { type: Type.STRING },
                    question: { type: Type.STRING },
                    rationale: { type: Type.STRING },
                    quickOptions: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: [
                    'category',
                    'routePattern',
                    'branchLabel',
                    'question',
                    'rationale',
                    'quickOptions',
                  ],
                },
              },
            },
            required: [
              'summary',
              'impactSummary',
              'apiEndpoints',
              'validationRules',
              'pages',
              'flows',
              'detectedFields',
              'questions',
            ],
          },
        },
      });

      const now = new Date().toISOString();
      const parsed = JSON.parse((response.text ?? '{}').trim());
      const cleanBase = String(baseUrl || '').trim().replace(/\/$/, '');

      const pages = (Array.isArray(parsed.pages) ? parsed.pages : [])
        .slice(0, 14)
        .map((p: Record<string, unknown>, idx: number) => {
          const rp = normalizeDiscoveryRoutePattern(String(p.routePattern || '/'));
          return {
            id: `page-repo-${Date.now()}-${idx}`,
            routePattern: rp,
            sampleUrl: String(p.sampleUrl || (cleanBase ? `${cleanBase}${rp === '/' ? '' : rp}` : rp)).trim(),
            title: String(p.title || rp).trim(),
            moduleName: String(p.moduleName || 'Codebase Module').trim(),
            depth: typeof p.depth === 'number' ? Math.max(0, Math.min(3, Math.round(p.depth))) : 1,
            branchStatus: 'Discovered',
            skipByDefault: true,
            observedStates: Array.isArray(p.observedStates)
              ? p.observedStates.map((s) => String(s).trim()).filter(Boolean).slice(0, 8)
              : ['default'],
            notes: `Source: Codebase (${String(repoLabel).slice(0, 60)})${typeof p.notes === 'string' && p.notes.trim() ? ` · ${p.notes.trim()}` : ''}`,
            lastDiscoveredAt: now,
            locators: (Array.isArray(p.locators) ? p.locators : [])
              .slice(0, 24)
              .map((l: Record<string, unknown>, lIdx: number) => {
                const tier = VALID_LOCATOR_TIERS.has(String(l.tier))
                  ? String(l.tier)
                  : 'semantic-css';
                return {
                  id: `loc-repo-${Date.now()}-${idx}-${lIdx}`,
                  label: String(l.label || 'Control').trim(),
                  selector: String(l.selector || '').trim(),
                  tier,
                  region: VALID_REGIONS.has(String(l.region)) ? String(l.region) : 'content',
                  elementType: String(l.elementType || 'element').trim(),
                  // Source-code data-testid selectors are high-confidence; others remain Discovered until live-verified
                  verificationStatus: tier === 'data-testid' ? 'Verified' : 'Discovered',
                };
              }),
            functions: (Array.isArray(p.functions) ? p.functions : [])
              .slice(0, 10)
              .map((f: Record<string, unknown>) => ({
                region: VALID_REGIONS.has(String(f.region)) ? String(f.region) : 'content',
                name: String(f.name || 'Component Section').trim(),
                summary: String(f.summary || '').trim(),
                controls: Array.isArray(f.controls)
                  ? f.controls.map((c) => String(c).trim()).filter(Boolean).slice(0, 12)
                  : [],
              })),
          };
        });

      const flows = (Array.isArray(parsed.flows) ? parsed.flows : [])
        .slice(0, 10)
        .map((f: Record<string, unknown>, idx: number) => ({
          id: `dflow-repo-${Date.now()}-${idx}`,
          title: String(f.title || `Codebase Flow ${idx + 1}`).trim(),
          moduleName: String(f.moduleName || 'Codebase Module').trim(),
          startRoute: normalizeDiscoveryRoutePattern(String(f.startRoute || '/')),
          description: String(f.description || '').trim(),
          acceptanceCriteria: String(f.acceptanceCriteria || '').trim(),
          priority: VALID_PRIORITIES.has(String(f.priority)) ? String(f.priority) : 'P1',
          observedStates: Array.isArray(f.observedStates)
            ? f.observedStates.map((s) => String(s).trim()).filter(Boolean).slice(0, 8)
            : ['default', 'validation-error', 'success'],
          steps: (Array.isArray(f.steps) ? f.steps : [])
            .slice(0, 14)
            .map((s: Record<string, unknown>) => ({
              fromRoute: normalizeDiscoveryRoutePattern(String(s.fromRoute || '/')),
              action: String(s.action || 'click').trim(),
              targetLabel: String(s.targetLabel || 'Control').trim(),
              locator: String(s.locator || '').trim(),
              toRoute: normalizeDiscoveryRoutePattern(String(s.toRoute || '/')),
              expectedOutcome: String(s.expectedOutcome || '').trim(),
            })),
          lastDiscoveredAt: now,
        }));

      const apiEndpoints = (Array.isArray(parsed.apiEndpoints) ? parsed.apiEndpoints : [])
        .slice(0, 20)
        .map((a: Record<string, unknown>) => ({
          method: String(a.method || 'GET').toUpperCase().slice(0, 10),
          path: String(a.path || '/api').trim().slice(0, 140),
          purpose: String(a.purpose || '').trim().slice(0, 180),
          authRequired: Boolean(a.authRequired),
          errorStatuses: Array.isArray(a.errorStatuses)
            ? a.errorStatuses.map((s) => String(s).trim()).filter(Boolean).slice(0, 6)
            : [],
        }));

      const validationRules = (Array.isArray(parsed.validationRules) ? parsed.validationRules : [])
        .slice(0, 25)
        .map((v: Record<string, unknown>) => ({
          routeOrComponent: String(v.routeOrComponent || '/').trim().slice(0, 100),
          field: String(v.field || 'Field').trim().slice(0, 80),
          rule: String(v.rule || '').trim().slice(0, 220),
          errorCopy: typeof v.errorCopy === 'string' && v.errorCopy.trim() ? v.errorCopy.trim().slice(0, 180) : undefined,
        }));

      const detectedFields = (Array.isArray(parsed.detectedFields) ? parsed.detectedFields : [])
        .slice(0, 24)
        .map((d: Record<string, unknown>) => ({
          fieldName: String(d.fieldName || 'Field').trim(),
          routePath: normalizeDiscoveryRoutePattern(String(d.routePath || '/')),
          inputType: String(d.inputType || 'text').trim(),
          required: Boolean(d.required),
          sampleValue: typeof d.sampleValue === 'string' ? d.sampleValue.trim().slice(0, 120) : '',
        }));

      const questions = (Array.isArray(parsed.questions) ? parsed.questions : [])
        .slice(0, 6)
        .map((q: Record<string, unknown>, idx: number) => ({
          id: `dq-repo-${Date.now()}-${idx}`,
          category: VALID_QUESTION_CATEGORIES.has(String(q.category))
            ? String(q.category)
            : 'business-rule',
          routePattern: normalizeDiscoveryRoutePattern(String(q.routePattern || '/')),
          branchLabel: String(q.branchLabel || 'Codebase Verification').trim(),
          question: String(q.question || '').trim(),
          rationale: String(
            q.rationale || 'Confirms product intent beyond what the implementation enforces.',
          ).trim(),
          quickOptions: Array.isArray(q.quickOptions)
            ? q.quickOptions.map((o) => String(o).trim()).filter(Boolean).slice(0, 4)
            : [],
          status: 'pending',
          createdAt: now,
        }));

      const impactSummary = (Array.isArray(parsed.impactSummary) ? parsed.impactSummary : [])
        .map((s: unknown) => String(s).trim())
        .filter(Boolean)
        .slice(0, 8);

      const repoIntelligence = {
        sourceType:
          sourceType === 'github-url' || sourceType === 'git-diff' || sourceType === 'uploaded-index'
            ? sourceType
            : 'local-folder',
        repoLabel: String(repoLabel || 'Connected Repository').trim().slice(0, 120),
        repoUrl: typeof repoUrl === 'string' && repoUrl.trim() ? repoUrl.trim().slice(0, 240) : undefined,
        branch: typeof branch === 'string' && branch.trim() ? branch.trim().slice(0, 80) : undefined,
        scannedAt: now,
        scannedFilesCount: safeFiles.length || (safeDiff.trim() ? 1 : 0),
        summary: String(
          parsed.summary ||
            `Analyzed ${safeFiles.length} high-signal source file(s) from ${repoLabel}.`,
        ).trim(),
        apiEndpoints,
        validationRules,
        impactSummary,
      };

      res.json({
        repoIntelligence,
        pages,
        flows,
        detectedFields,
        questions,
      });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  const portArgIdx = process.argv.indexOf('--port');
  const cliPort =
    portArgIdx !== -1 && process.argv[portArgIdx + 1]
      ? Number(process.argv[portArgIdx + 1])
      : NaN;
  const port = Number.isFinite(cliPort) && cliPort > 0 ? cliPort : Number(process.env.PORT) || 3000;
  const httpServer = http.createServer(app);

  let viteServerRef: { close: () => Promise<void> } | null = null;

  if (process.env.NODE_ENV !== 'production') {
    const viteReady = import('vite').then(({ createServer: createViteServer }) =>
      createViteServer({
        server: {
          middlewareMode: true,
          hmr: process.env.DISABLE_HMR === 'true' ? false : true,
        },
        appType: 'spa',
      }),
    );

    viteReady
      .then((vite) => {
        viteServerRef = vite;
      })
      .catch((err) => {
        console.error('Failed to initialize Vite dev middleware:', err);
      });

    app.use((req: Request, res: Response, next: NextFunction) => {
      viteReady
        .then((vite) => vite.middlewares(req, res, next))
        .catch(next);
    });
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Intelligent Testing server listening on http://0.0.0.0:${port}`);
  });

  const shutdown = () => {
    httpServer.close(() => {
      Promise.resolve(viteServerRef?.close()).finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

createApp().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

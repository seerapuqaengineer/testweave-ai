import type { FeatureSuite, QAProject } from '../types/qa';

export interface RequirementPreset {
  id: string;
  name: string;
  domain: string;
  moduleName: string;
  jiraId?: string;
  prReference?: string;
  requirement: string;
  acceptanceCriteria: string;
  apiContext: string;
}

export const REQUIREMENT_PRESETS: RequirementPreset[] = [
  {
    id: 'organizer-emoji-reactions',
    name: 'Let Organizers Change Emoji Reactions',
    domain: 'Live Events · JIRA + PR',
    moduleName: 'Live Events',
    jiraId: 'EVT-418',
    prReference: 'PR #214 — feat(reactions): organizer custom emoji bar & role guard',
    requirement:
      'Event Organizers can customize the active set of emoji reactions (between 3 and 8 emojis) available to attendees during live sessions. Organizers can enable/disable reactions globally, swap default emojis from a curated Unicode set or custom workspace emojis, and reset to defaults. Changes propagate in real time to all connected attendees without dropping existing reaction counts.',
    acceptanceCriteria:
      '- Only users with the Organizer or Co-Host role can edit or reset emoji reaction sets; Attendees and Speakers receive 403 Forbidden.\n- Minimum 3 active emojis and maximum 8 active emojis must be enforced in both UI and API.\n- Duplicate emojis in the same event reaction bar are rejected with a clear validation message.\n- Disabling reactions hides the reaction picker for attendees immediately and rejects new POST reaction calls with 409 Conflict.\n- Existing historical reaction metrics remain intact when an emoji is swapped out.',
    apiContext:
      'GET /api/v1/events/:eventId/reactions/config\nPUT /api/v1/events/:eventId/reactions/config { enabled: boolean, emojis: string[] }\nPOST /api/v1/events/:eventId/reactions/reset\nAuth: Bearer JWT (role: organizer | co_host | attendee). Rate limit: 20 updates/min.',
  },
  {
    id: 'oauth-mfa-login',
    name: 'User Login & TOTP Multi-Factor Authentication',
    domain: 'Identity & Access',
    moduleName: 'Authentication & Access',
    jiraId: 'AUTH-109',
    prReference: 'PR #182 — feat(auth): totp verification & 30d trusted device',
    requirement:
      'Registered users sign in with email and password, followed by a 6-digit TOTP authenticator code when MFA is enabled. Accounts lock for 15 minutes after 5 consecutive failed attempts. Users can opt into "Remember this device for 30 days" via an HttpOnly signed cookie.',
    acceptanceCriteria:
      '- Email lookup is case-insensitive and trims leading/trailing whitespace.\n- Password verification returns a generic error message without revealing whether the email exists.\n- TOTP code accepts +/- 30s clock skew and cannot be replayed once consumed.\n- 5th consecutive failure locks the account and sends a security alert email.',
    apiContext:
      'POST /api/v1/auth/login { email, password }\nPOST /api/v1/auth/mfa/verify { challengeToken, totpCode, rememberDevice }\nReturns 200 with session cookies, 401 on invalid credentials, 423 on locked account, 429 on rate limit.',
  },
  {
    id: 'checkout-promo-refund',
    name: 'E-Commerce Checkout, Promo Codes & Partial Refunds',
    domain: 'Payments & Billing',
    moduleName: 'Checkout & Billing',
    requirement:
      'Customers apply percentage or fixed-amount promo codes at checkout before paying via card. Promo codes have expiration timestamps, minimum cart thresholds, and per-user redemption limits. Support agents can issue partial or full refunds against settled orders.',
    acceptanceCriteria:
      '- Promo discount cannot exceed the order subtotal (order total floors at $0.00).\n- Concurrent checkout requests with the same single-use promo code must succeed only once.\n- Partial refunds cannot exceed the remaining refundable balance of the order.\n- Payment capture requests must support Idempotency-Key headers.',
    apiContext:
      'POST /api/v1/cart/apply-promo { cartId, code }\nPOST /api/v1/orders/checkout { cartId, paymentMethodId } (Header: Idempotency-Key)\nPOST /api/v1/orders/:orderId/refunds { amountCents, reason }',
  },
  {
    id: 'rbac-document-upload',
    name: 'Role-Based Document Upload & Signed Download Links',
    domain: 'Enterprise SaaS',
    moduleName: 'Documents & Storage',
    requirement:
      'Workspace Members and Admins can upload PDF, DOCX, and PNG files up to 25 MB into project folders. Uploaded files are scanned asynchronously before becoming downloadable. Viewers can request short-lived signed download URLs (5-minute TTL) only for clean files inside workspaces they belong to.',
    acceptanceCriteria:
      '- Files exceeding 25 MB or unsupported MIME types are rejected prior to storage write.\n- File type validation checks magic bytes in addition to file extension.\n- Files marked as quarantined or pending scan cannot generate download links.\n- Signed URLs expire strictly after 300 seconds.',
    apiContext:
      'POST /api/v1/workspaces/:wsId/files (multipart/form-data)\nGET /api/v1/workspaces/:wsId/files/:fileId/download-url\nRoles: Admin, Member, Viewer. Bearer JWT auth.',
  },
  {
    id: 'wallet-transfer',
    name: 'Multi-Currency Wallet Transfer & Daily Limit Engine',
    domain: 'FinTech',
    moduleName: 'Wallets & Transfers',
    requirement:
      'Verified users transfer funds from their primary wallet to another user wallet in USD, EUR, or GBP using live FX quotes locked for 60 seconds. Standard accounts have a $5,000 rolling 24-hour outbound transfer limit. Transfers require atomic debit/credit ledger entries.',
    acceptanceCriteria:
      '- Minimum transfer amount is 0.01 in source currency; negative or zero amounts are rejected.\n- Expired FX quotes (>60s) must fail cleanly and prompt a refreshed quote.\n- Self-transfers to the same wallet ID are rejected.\n- Concurrent transfers near the $5,000 limit must never bypass the daily cap.',
    apiContext:
      'POST /api/v1/fx/quote { sourceCurrency, targetCurrency, amount }\nPOST /api/v1/transfers { quoteId, recipientWalletId, idempotencyKey }',
  },
];

export const SAMPLE_FEATURE_SUITE: FeatureSuite = {
  id: 'suite-auth-mfa',
  suiteTitle: 'User Login & TOTP Multi-Factor Authentication',
  moduleName: 'Authentication & Access',
  featureSummary:
    'End-to-end manual QA verification suite covering credential authentication, case-insensitive email handling, TOTP challenge validation, account lockout policies, HTTP contract enforcement, and authentication security controls.',
  requirement: REQUIREMENT_PRESETS[0].requirement,
  acceptanceCriteria: REQUIREMENT_PRESETS[0].acceptanceCriteria,
  apiContext: REQUIREMENT_PRESETS[0].apiContext,
  depth: 'comprehensive',
  outputStyle: 'hybrid',
  createdAt: '2026-12-06T09:00:00.000Z',
  updatedAt: '2026-12-06T09:00:00.000Z',
  jiraId: 'AUTH-109',
  prReference: 'PR #182 — feat(auth): totp verification & 30d trusted device',
  isSample: true,
  requirements: [
    {
      id: 'REQ-001',
      title: 'Email & Password Credential Sign-In',
      description:
        'Users authenticate with normalized (trimmed, case-insensitive) email and password without revealing account existence on failure.',
      priority: 'P0',
      sourceRef: 'AUTH-109 · PR #182',
      acceptanceCriteria:
        '- Email lookup is case-insensitive and trims leading/trailing whitespace.\n- Password verification returns a generic 401 message without revealing account existence.',
    },
    {
      id: 'REQ-002',
      title: 'TOTP 6-Digit MFA Verification & Replay Protection',
      description:
        'MFA-enabled accounts require a valid 6-digit TOTP code allowing +/- 30s clock skew and blocking replay of consumed codes.',
      priority: 'P0',
      sourceRef: 'AUTH-109 · PR #182',
      acceptanceCriteria:
        '- Accepts +/- 30s clock skew on valid 6-digit TOTP codes.\n- Rejects replayed TOTP codes within the 90-second window with HTTP 401.',
    },
    {
      id: 'REQ-003',
      title: 'Brute-Force Account Lockout Policy',
      description:
        'Accounts lock for 15 minutes upon the 5th consecutive failed login attempt and dispatch a security alert email.',
      priority: 'P0',
      sourceRef: 'AUTH-109 · SEC-042',
      acceptanceCriteria:
        '- 5th consecutive failure returns HTTP 423 Locked for 15 minutes.\n- Dispatches account lockout alert email asynchronously.',
    },
    {
      id: 'REQ-004',
      title: 'Signed 30-Day Trusted Device Cookie',
      description:
        'Remembering a device issues a cryptographically signed HttpOnly, Secure cookie valid for 30 days scoped to the specific user.',
      priority: 'P1',
      sourceRef: 'AUTH-109 · PR #182',
      acceptanceCriteria:
        '- Sets HttpOnly, Secure, SameSite cookie with Max-Age=2592000.\n- Tampered signatures fail closed and force fresh MFA verification.',
    },
  ],
  assumptions: [
    'TOTP follows RFC 6238 with 30-second step size and 6-digit codes.',
    'Account lockout counter resets automatically after a successful login or after the 15-minute cooldown expires.',
    'Challenge tokens issued between password check and MFA verification expire within 5 minutes.',
  ],
  riskAreas: [
    {
      area: 'Lockout Race Conditions Under Parallel Requests',
      severity: 'Critical',
      rationale:
        'Concurrent failed login requests could bypass the 5-attempt threshold if the failure counter is not incremented atomically.',
      clarifyingQuestion:
        'Is the failed attempt counter stored in an atomic Redis counter or a database row with strict locking?',
    },
    {
      area: 'TOTP Replay Within the Same 30s Window',
      severity: 'High',
      rationale:
        'Accepting +/- 30s clock skew widens the valid token window to 90 seconds, making replay protection essential.',
      clarifyingQuestion:
        'Are consumed TOTP codes persisted per user for at least 90 seconds to reject duplicate submissions?',
    },
    {
      area: 'Timing-Based Account Enumeration',
      severity: 'High',
      rationale:
        'Even with identical error copy, skipping password hashing for unknown emails creates a measurable response-time discrepancy.',
      clarifyingQuestion:
        'Does the authentication handler run a constant-time dummy hash check when an email does not exist?',
    },
  ],
  testCases: [
    {
      id: 'TC-001',
      title: 'Valid email, password, and active TOTP code completes MFA sign-in',
      category: 'positive',
      priority: 'P0',
      severity: 'Critical',
      reviewStatus: 'Approved',
      requirementIds: ['REQ-001', 'REQ-002'],
      preconditions: [
        'Active user account exists with MFA enabled and enrolled TOTP secret.',
        'Account has 0 failed login attempts and is not locked.',
      ],
      testData: 'email: "qa.lead@acme.io", password: "Valid#Password99", totpCode: current 6-digit code',
      steps: [
        'Navigate to the Sign In screen and enter the registered email and valid password.',
        'Submit the credentials form.',
        'Observe transition to the 6-digit MFA verification prompt.',
        'Enter the valid 6-digit TOTP code from the authenticator app and submit.',
      ],
      expectedResults: [
        'Password step returns HTTP 200 with a short-lived challengeToken and prompts for MFA.',
        'MFA verification returns HTTP 200 and sets HttpOnly, Secure, SameSite session cookies.',
        'User is redirected to the authenticated dashboard and failed attempt count remains 0.',
      ],
    },
    {
      id: 'TC-002',
      title: 'Email normalization handles mixed case and surrounding whitespace',
      category: 'positive',
      priority: 'P1',
      severity: 'Medium',
      reviewStatus: 'Approved',
      requirementIds: ['REQ-001'],
      preconditions: ['User registered as "qa.lead@acme.io" with MFA disabled.'],
      testData: 'email: "  QA.Lead@ACME.IO  ", password: "Valid#Password99"',
      steps: [
        'Enter the email with leading/trailing spaces and uppercase letters.',
        'Enter the valid password and submit the login form.',
      ],
      expectedResults: [
        'Backend trims whitespace and performs a case-insensitive lookup.',
        'Authentication succeeds with HTTP 200 and establishes the user session.',
      ],
    },
    {
      id: 'TC-003',
      title: 'Invalid password returns generic error without account enumeration',
      category: 'negative',
      priority: 'P0',
      severity: 'High',
      reviewStatus: 'Approved',
      requirementIds: ['REQ-001'],
      preconditions: ['Registered user exists with 0 prior failed attempts.'],
      testData: 'email: "qa.lead@acme.io", password: "WrongPassword!123"',
      steps: [
        'Submit the registered email with an incorrect password.',
        'Repeat the request with an unregistered email "nobody@acme.io" and any password.',
        'Compare UI error copy, HTTP status codes, and response JSON structure.',
      ],
      expectedResults: [
        'Both requests return HTTP 401 with an identical generic message ("Invalid email or password").',
        'No user existence hints appear in error codes, headers, or response body.',
        'Failed attempt counter increments to 1 for the registered account.',
      ],
    },
    {
      id: 'TC-004',
      title: 'Account locks for 15 minutes on the exact 5th consecutive failure',
      category: 'boundary',
      priority: 'P0',
      severity: 'Critical',
      requirementIds: ['REQ-003'],
      preconditions: ['Active user account with 0 failed login attempts.'],
      testData: '4 invalid attempts followed by a 5th invalid attempt, then a 6th attempt with the valid password',
      steps: [
        'Submit 4 consecutive login requests with an incorrect password and confirm each returns HTTP 401.',
        'Submit a 5th login request with an incorrect password.',
        'Immediately submit a 6th login request using the correct password.',
        'After 15 minutes + 1 second elapse, submit the correct password again.',
      ],
      expectedResults: [
        'Attempts 1 through 4 return HTTP 401 without locking the account.',
        'Attempt 5 locks the account, returns HTTP 423 Locked, and triggers the security alert email.',
        'Attempt 6 with valid credentials is still rejected with HTTP 423 during the 15-minute window.',
        'After 15 minutes expire, login with valid credentials succeeds and resets the failure counter.',
      ],
    },
    {
      id: 'TC-005',
      title: 'TOTP clock skew boundary accepts +/- 30s and rejects +/- 60s codes',
      category: 'boundary',
      priority: 'P1',
      severity: 'High',
      requirementIds: ['REQ-002'],
      preconditions: ['User has passed primary credential check and holds a valid challengeToken.'],
      testData: 'TOTP generated for T-30s, T+30s, T-60s, and T+60s relative to server UTC time',
      steps: [
        'Submit a TOTP code generated for T-60s to MFA verification.',
        'Submit a TOTP code generated for T+60s to MFA verification.',
        'Obtain a fresh challenge and submit a valid T-30s code.',
        'Obtain another fresh challenge and submit a valid T+30s code.',
      ],
      expectedResults: [
        'Both T-60s and T+60s codes are rejected with HTTP 401.',
        'Both T-30s and T+30s codes are accepted with HTTP 200.',
      ],
    },
    {
      id: 'TC-006',
      title: 'POST /api/v1/auth/mfa/verify enforces schema contract and cookie flags',
      category: 'api',
      priority: 'P0',
      severity: 'High',
      requirementIds: ['REQ-002', 'REQ-004'],
      preconditions: ['Valid challengeToken obtained from POST /api/v1/auth/login.'],
      testData: '{"challengeToken":"<valid_token>","totpCode":"123456","rememberDevice":true}',
      steps: [
        'Send POST /api/v1/auth/mfa/verify with missing totpCode field and verify 400 validation error.',
        'Send POST /api/v1/auth/mfa/verify with valid challengeToken, valid TOTP code, and rememberDevice: true.',
        'Inspect Set-Cookie headers and JSON response schema.',
      ],
      expectedResults: [
        'Missing field returns HTTP 400 Bad Request with structured validation details.',
        'Valid request returns HTTP 200 with session cookie and 30-day device trust cookie.',
        'Both cookies include HttpOnly, Secure, and SameSite=Lax/Strict attributes; Max-Age on device cookie is 2592000s.',
      ],
      apiDetails: {
        method: 'POST',
        endpoint: '/api/v1/auth/mfa/verify',
        headers: 'Content-Type: application/json',
        payload: '{\n  "challengeToken": "chg_9f8a7c6b...",\n  "totpCode": "482910",\n  "rememberDevice": true\n}',
        expectedStatus: '200 OK (valid) / 400 Bad Request (schema error)',
      },
    },
    {
      id: 'TC-007',
      title: 'Consumed TOTP code cannot be replayed within the same 30-second window',
      category: 'security',
      priority: 'P0',
      severity: 'Critical',
      requirementIds: ['REQ-002'],
      preconditions: ['User has MFA enabled and obtains two challengeTokens within 10 seconds.'],
      testData: 'Same 6-digit TOTP code submitted twice in rapid succession',
      steps: [
        'Complete MFA verification using challengeToken #1 and current valid TOTP code.',
        'Within the same 30-second interval, submit challengeToken #2 with the exact same TOTP code.',
      ],
      expectedResults: [
        'First submission returns HTTP 200 and marks the TOTP code as consumed.',
        'Second submission is rejected with HTTP 401 Unauthorized and logged as a replay attempt.',
      ],
      apiDetails: {
        method: 'POST',
        endpoint: '/api/v1/auth/mfa/verify',
        headers: 'Content-Type: application/json',
        payload: '{\n  "challengeToken": "chg_second_attempt",\n  "totpCode": "<previously_used_code>",\n  "rememberDevice": false\n}',
        expectedStatus: '401 Unauthorized',
      },
    },
    {
      id: 'TC-008',
      title: 'SQL injection and forged device-trust cookie cannot bypass MFA',
      category: 'security',
      priority: 'P0',
      severity: 'Critical',
      requirementIds: ['REQ-001', 'REQ-004'],
      preconditions: ['MFA-enabled user exists; valid remember-device cookie captured from another account.'],
      testData: 'email: "qa.lead@acme.io\' OR \'1\'=\'1", forged/tampered device_trust cookie signature',
      steps: [
        'Send POST /api/v1/auth/login with SQL injection payloads in email and password fields.',
        'Send a valid login request for User A while attaching User B\'s remember-device cookie.',
        'Modify 1 byte in User A\'s signed remember-device cookie and retry login.',
      ],
      expectedResults: [
        'SQL injection payloads are safely parameterized and return HTTP 401 without database errors or stack traces.',
        'User B\'s device cookie does not bypass MFA for User A; MFA challenge is strictly enforced.',
        'Tampered cookie fails signature verification and forces a fresh MFA challenge.',
      ],
      apiDetails: {
        method: 'POST',
        endpoint: '/api/v1/auth/login',
        headers: 'Content-Type: application/json\nCookie: device_trust=tampered.signature.value',
        payload: '{\n  "email": "qa.lead@acme.io\' OR \'1\'=\'1",\n  "password": "anything"\n}',
        expectedStatus: '401 Unauthorized (injection) / 200 MFA Required (tampered cookie)',
      },
    },
  ],
};

export const INITIAL_SAMPLE_PROJECT: QAProject = {
  id: 'proj-identity-platform',
  key: 'IDP',
  name: 'Identity & Access Platform',
  description:
    'Core authentication, multi-factor verification, session management, and security policy verification for web and API clients.',
  releaseVersion: 'v2.4.0',
  createdAt: '2026-12-06T09:00:00.000Z',
  updatedAt: '2026-12-06T09:30:00.000Z',
  moduleFolders: ['Authentication & Access'],
  customRequirements: [
    {
      id: 'REQ-005',
      title: 'Passkey / WebAuthn Passwordless Sign-In Fallback',
      description:
        'Users enrolled with a hardware or platform passkey can sign in without entering a password or TOTP code, with graceful fallback to email + password when WebAuthn is unavailable.',
      acceptanceCriteria:
        '- WebAuthn assertion verifies challenge nonce and origin strictly.\n- Unsupported browsers fall back cleanly to standard email/password flow.\n- Revoked passkeys return HTTP 401 and prompt credential sign-in.',
      priority: 'P1',
      moduleName: 'Authentication & Access',
      sourceRef: 'AUTH-114 · RFC-WebAuthn-v2',
      jiraId: 'AUTH-114',
      createdAt: '2026-12-06T09:15:00.000Z',
      updatedAt: '2026-12-06T09:15:00.000Z',
    },
  ],
  suites: [SAMPLE_FEATURE_SUITE],
  testPlans: [
    {
      id: 'TP-001',
      name: 'v2.4 Authentication & MFA Release Plan',
      sprintOrMilestone: 'Sprint 14 · v2.4.0 Release',
      createdBy: 'AI',
      objective:
        'Verify all P0/P1 login, TOTP MFA, brute-force lockout, HTTP contract, and security requirements prior to production release.',
      scope:
        'Covers User Login & TOTP MFA feature suite across web login UI and /api/v1/auth/* endpoints.',
      releaseTarget: 'v2.4.0',
      entryCriteria: [
        'Staging environment deployed with release candidate build and seeded MFA test accounts.',
        'API contract specification frozen for /api/v1/auth/login and /api/v1/auth/mfa/verify.',
      ],
      exitCriteria: [
        '100% of P0 test cases executed with zero open Critical or High security defects.',
        'All requirements REQ-001 through REQ-004 verified with documented actual results.',
      ],
      riskNotes: [
        'TOTP replay window enforcement requires Redis TTL verification under concurrent requests.',
      ],
      status: 'Active',
      testCaseRefs: SAMPLE_FEATURE_SUITE.testCases.map((tc) => ({
        suiteId: SAMPLE_FEATURE_SUITE.id,
        testCaseId: tc.id,
      })),
      createdAt: '2026-12-06T09:10:00.000Z',
      updatedAt: '2026-12-06T09:10:00.000Z',
    },
  ],
  testRuns: [
    {
      id: 'TR-001',
      name: 'Cycle 1: Staging Release Verification — Build 2.4.18',
      cycleName: 'Cycle 1 — P0/P1 Smoke & Security',
      sprintOrMilestone: 'Sprint 14 · v2.4.0 Release',
      planId: 'TP-001',
      executionMode: 'Hybrid',
      environment: 'Staging',
      browser: 'Chromium',
      buildVersion: '2.4.18-rc2',
      assignee: 'QA Lead + AI Testing',
      status: 'In Progress',
      createdAt: '2026-12-06T09:20:00.000Z',
      updatedAt: '2026-12-06T09:30:00.000Z',
      entries: [
        {
          suiteId: SAMPLE_FEATURE_SUITE.id,
          testCaseId: 'TC-001',
          status: 'Pass',
          executionSource: 'AI Playwright',
          durationMs: 2140,
          automationLogs: [
            '[Playwright/Chromium] goto https://staging.identity-platform.example.com/login',
            '[Playwright/Chromium] fill [data-testid="email-input"] -> qa.lead@acme.io',
            '[Playwright/Chromium] assert Set-Cookie includes HttpOnly & Secure (PASS)',
          ],
          actualResult: 'MFA sign-in succeeded; HttpOnly and Secure flags verified in response headers.',
          defectId: '',
          notes: 'Verified via Playwright Chromium + Firefox spot check.',
          completedSteps: [0, 1, 2, 3],
          stepResults: {
            0: { status: 'Pass' },
            1: { status: 'Pass' },
            2: { status: 'Pass' },
            3: { status: 'Pass', actualResult: 'Redirected to /dashboard with Secure & HttpOnly cookies.' },
          },
          executedAt: '2026-12-06T09:22:00.000Z',
        },
        {
          suiteId: SAMPLE_FEATURE_SUITE.id,
          testCaseId: 'TC-002',
          status: 'Pass',
          actualResult: 'Trimmed mixed-case email authenticated with HTTP 200.',
          defectId: '',
          notes: '',
          completedSteps: [0, 1],
          stepResults: {
            0: { status: 'Pass' },
            1: { status: 'Pass' },
          },
          executedAt: '2026-12-06T09:24:00.000Z',
        },
        {
          suiteId: SAMPLE_FEATURE_SUITE.id,
          testCaseId: 'TC-003',
          status: 'Pass',
          actualResult: 'Identical 401 payload returned for existing and non-existing accounts.',
          defectId: '',
          notes: '',
          completedSteps: [0, 1, 2],
          stepResults: {
            0: { status: 'Pass' },
            1: { status: 'Pass' },
            2: { status: 'Pass' },
          },
          executedAt: '2026-12-06T09:25:00.000Z',
        },
        {
          suiteId: SAMPLE_FEATURE_SUITE.id,
          testCaseId: 'TC-004',
          status: 'Not Run',
          actualResult: '',
          defectId: '',
          notes: '',
          completedSteps: [],
        },
        {
          suiteId: SAMPLE_FEATURE_SUITE.id,
          testCaseId: 'TC-005',
          status: 'Not Run',
          actualResult: '',
          defectId: '',
          notes: '',
          completedSteps: [],
        },
        {
          suiteId: SAMPLE_FEATURE_SUITE.id,
          testCaseId: 'TC-006',
          status: 'Pass',
          actualResult: 'Schema validation returns 400; cookie Max-Age confirmed at 2592000.',
          defectId: '',
          notes: '',
          completedSteps: [0, 1, 2],
          stepResults: {
            0: { status: 'Pass' },
            1: { status: 'Pass' },
            2: { status: 'Pass' },
          },
          executedAt: '2026-12-06T09:27:00.000Z',
        },
        {
          suiteId: SAMPLE_FEATURE_SUITE.id,
          testCaseId: 'TC-007',
          status: 'Fail',
          executionSource: 'AI Playwright',
          durationMs: 1890,
          automationLogs: [
            '[Playwright/API] POST /api/v1/auth/mfa/verify (first TOTP submit) -> 200 OK',
            '[Playwright/API] POST /api/v1/auth/mfa/verify (immediate replay) -> expected 401, received 200 OK',
            'Error: expect(received).toBe(401) — TOTP token replay accepted within 30s window',
          ],
          actualResult: 'Staging API accepted the same 6-digit TOTP code twice within 15 seconds.',
          defectId: 'BUG-001',
          linkedBugIds: ['BUG-001'],
          notes: 'Needs per-user consumed TOTP cache for 90s TTL.',
          completedSteps: [0],
          stepResults: {
            0: { status: 'Pass', actualResult: 'First verification returned HTTP 200 as expected.' },
            1: {
              status: 'Fail',
              actualResult: 'Second submission with identical TOTP code returned HTTP 200 instead of 401.',
            },
          },
          executedAt: '2026-12-06T09:30:00.000Z',
        },
        {
          suiteId: SAMPLE_FEATURE_SUITE.id,
          testCaseId: 'TC-008',
          status: 'Not Run',
          actualResult: '',
          defectId: '',
          notes: '',
          completedSteps: [],
        },
      ],
    },
  ],
  bugs: [
    {
      id: 'BUG-001',
      title: 'TOTP MFA code replay accepted within 30-second window on /api/v1/auth/mfa/verify',
      summary:
        'Submitting a previously consumed 6-digit TOTP code a second time within 15 seconds returns HTTP 200 OK instead of rejecting with HTTP 401 Unauthorized.',
      severity: 'Critical',
      priority: 'P0',
      status: 'Open',
      executionSource: 'AI Playwright',
      environment: 'Staging',
      buildVersion: '2.4.18-rc2',
      runId: 'TR-001',
      runName: 'Cycle 1: Staging Release Verification — Build 2.4.18',
      suiteId: SAMPLE_FEATURE_SUITE.id,
      suiteTitle: SAMPLE_FEATURE_SUITE.suiteTitle,
      testCaseId: 'TC-007',
      testCaseTitle: 'Prevent TOTP Code Replay Within Same 30-Second Window',
      failedStepIndex: 1,
      failedStepText: 'Immediately replay the exact same 6-digit TOTP code against /api/v1/auth/mfa/verify.',
      stepsToReproduce: [
        'Authenticate with a valid MFA-enabled account (qa.lead@acme.io) to receive a pending MFA challenge token.',
        'Submit a valid 6-digit TOTP code to POST /api/v1/auth/mfa/verify and confirm HTTP 200 OK.',
        'Within 15 seconds, replay the exact same 6-digit TOTP code in a second verification call.',
      ],
      expectedResult: 'Second submission is rejected with HTTP 401 Unauthorized and an error indicating the MFA code has already been used.',
      actualResult: 'Staging API returned HTTP 200 OK and issued a fresh session token for the replayed code.',
      suspectedRootCause:
        'MFA verification service validates TOTP time-step window without persisting consumed (userId, code) keys in Redis with a 90-second TTL.',
      playwrightTrace:
        'expect(replayResponse.status()).toBe(401)\nExpected: 401\nReceived: 200\n  at specs/user-login-totp-mfa.spec.ts:118:36',
      requirementIds: ['REQ-002'],
      assignee: 'Auth Backend Team',
      createdAt: '2026-12-06T09:31:00.000Z',
      updatedAt: '2026-12-06T09:31:00.000Z',
    },
  ],
};

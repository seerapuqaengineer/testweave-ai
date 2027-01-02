testweave-ai

testweave-ai is an end-to-end, AI-driven Quality Assurance system built to elevate Manual QA to the next level. Going far beyond basic code assistance, it understands your entire system under test—automating test planning, test case generation, live execution via Playwright MCP, and the transformation of manual testing workflows into robust, scalable automation frameworks.

Key Capabilities

• Deep System Understanding: Analyzes application behavior, user flows, requirements, and interfaces to build a complete contextual model of your product.
• AI-Driven Test Planning & Generation: Automatically creates comprehensive test strategies, structured test plans, and edge-case scenarios directly from system context.
• Autonomous Execution with Playwright MCP: Connects AI agents directly to browser environments using the Model Context Protocol (MCP) to interact with UI elements, run tests, and validate flows in real time.
• Manual-to-Framework Transformation: Bridges the gap for Manual QA teams by converting manual test steps and exploratory sessions into maintainable, production-grade automation frameworks.

AI Tester (AI Explore)

1. npm install, then npx playwright install chromium (once). Put GEMINI_API_KEY in .env.local.
2. npm run dev, open http://localhost:3000, choose a project, then AI Explore > AI Tester (or press Start AI Tester).
3. Enter the application address and, if needed, a test login. Say what to test in the chat.
4. Close the browser (or press Review scenarios & tests): the AI writes test scenarios, tested cases, untested ideas and app rules
   for you to review. Saved scenarios appear in Test Scenarios, cases in Test Cases, code in Automation Studio.
   Untested ideas are saved as Manual Only and get no code. App Rules are used as expected results in the next session.
   The generated tests read the test login from TEST_USERNAME and TEST_PASSWORD.

Pictures: paste, drop or choose up to four per message, for example a screenshot with a circle around what to test. They are sent to Gemini,
   so leave out passwords and private data. They are not saved in the project.
New test: ends the current test, also while the AI is working or asking something, and starts a clean one in the same browser. To test another
   application, close the browser first.
Modules: say "explore the application" (or Modules > Explore the app). The AI lists the modules and features it saw, with the pages it did
   not open. "Test this" tests one module. The list is kept in the project.
Errors: console errors, crashed scripts, failed requests and API answers of 400 and up are recorded by the browser itself. Crashed scripts,
   failed requests and 5xx answers of the application make a test fail, even when the page looks fine. Others are shown for you to judge.

Test logins (Test Data): one per role and project, used by the AI Tester and by Playwright runs. They are kept unencrypted in
~/.testweave/test-logins.json, which only your user account can read (another folder: TESTWEAVE_DATA_DIR), and copied to the .env file of
the test project. They are never saved in the project, in Supabase or in Git. An extra role is TEST_ADMIN_USERNAME and so on.
The code is in server/testLogins.ts.

Run in browser (Test Cases): runs one saved case, or all selected ones in turn, in the same browser. Results go to Test Runs.
Each case starts on the first page, logged out when a test login is saved.

Optional settings in .env.local: PLAYWRIGHT_CDP_URL (cloud browser), QA_BROWSER_MODEL (default gemini-3.5-flash-lite),
QA_BROWSER_FALLBACK_MODELS (comma-separated, tried in order while the first is at its limit or busy; default
gemini-3.1-flash-lite, gemini-3.6-flash, gemini-3.7-flash, gemini-3.8-flash; "off" to disable).
The code is in server/qaBrowserSession.ts (browser and AI), src/services/qaBrowserStore.ts, src/components/QaChatBrowserPanel.tsx,
src/components/QaReviewPanel.tsx and src/utils/qaBrowserCase.ts (saving).

Access

AI features need a logged-in user. The server checks the login with Supabase (VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY).
Set ALLOWED_EMAILS in .env.local (comma-separated) to let only those accounts use them; empty means every account.
Without Supabase, AI features work only on the computer the server runs on. Local test runs and the AI Tester always do,
and test runs do not receive TestWeave's own keys. The code is in server/requestAccess.ts.

testweave-ai

testweave-ai is an end-to-end, AI-driven Quality Assurance system built to elevate Manual QA to the next level. Going far beyond basic code assistance, it understands your entire system under test—automating test planning, test case generation, live execution via Playwright MCP, and the transformation of manual testing workflows into robust, scalable automation frameworks.

Key Capabilities

• Deep System Understanding: Analyzes application behavior, user flows, requirements, and interfaces to build a complete contextual model of your product.
• AI-Driven Test Planning & Generation: Automatically creates comprehensive test strategies, structured test plans, and edge-case scenarios directly from system context.
• Autonomous Execution with Playwright MCP: Connects AI agents directly to browser environments using the Model Context Protocol (MCP) to interact with UI elements, run tests, and validate flows in real time.
• Manual-to-Framework Transformation: Bridges the gap for Manual QA teams by converting manual test steps and exploratory sessions into maintainable, production-grade automation frameworks.

QA Chat Browser (AI Explore)

1. npm install, then npx playwright install chromium (once). Put GEMINI_API_KEY in .env.local.
2. npm run dev, open http://localhost:3000, choose a project, then AI Explore > QA Chat Browser.
3. Enter the application address and, if needed, a test login. Say what to test in the chat.
4. Save as test case: the case appears in AI Test Cases and its Playwright code in Automation Studio.
   The generated tests read the test login from TEST_USERNAME and TEST_PASSWORD.

Optional settings in .env.local: PLAYWRIGHT_CDP_URL (cloud browser), QA_BROWSER_MODEL (default gemini-3.5-flash-lite).
The code is in server/qaBrowserSession.ts (browser and AI), src/services/qaBrowserStore.ts, src/components/QaChatBrowserPanel.tsx
and src/utils/qaBrowserCase.ts (saving).

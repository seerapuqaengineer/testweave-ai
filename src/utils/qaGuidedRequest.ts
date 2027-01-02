/** Turns a few clicks into one short, complete request for the AI Tester. Uses no AI. */
export type GuidedGoal = 'login' | 'form' | 'search' | 'flow' | 'layout' | 'api' | 'errors' | 'explore';
export type GuidedDepth = 'quick' | 'main' | 'full';

export interface GuidedRequest {
  goal: GuidedGoal;
  /** Route such as /cart, or '' for the page that is open */
  route: string;
  /** Role of a saved login, or '' */
  role: string;
  depth: GuidedDepth;
  detail: string;
}

interface Goal { label: string; request: string; cases: Record<GuidedDepth, string[]>; detail?: string; usesLogin?: boolean }

export const GUIDED_GOALS: Record<GuidedGoal, Goal> = {
  login: {
    label: 'Login', request: 'Test the login',
    cases: { quick: ['valid login'], main: ['valid login', 'wrong password', 'empty fields'], full: ['valid login', 'wrong password', 'unknown user', 'empty fields', 'log out, then open a page that needs a login'] },
  },
  form: {
    label: 'A form', request: 'Test the form', detail: 'Which form, and what should happen? (optional)', usesLogin: true,
    cases: { quick: ['valid values'], main: ['valid values', 'empty required fields', 'wrong format'], full: ['valid values', 'empty required fields', 'wrong format', 'very long values', 'special characters'] },
  },
  search: {
    label: 'Search or filter', request: 'Test the search and filters', detail: 'A word that should give results (optional)', usesLogin: true,
    cases: { quick: ['a search with results'], main: ['a search with results', 'a search without results', 'clear the search'], full: ['a search with results', 'a search without results', 'clear the search', 'special characters', 'each filter once'] },
  },
  flow: {
    label: 'A user journey', request: 'Test this user journey', detail: 'For example: add a product to the cart and change its amount', usesLogin: true,
    cases: { quick: ['the main path'], main: ['the main path', 'one likely mistake by the user'], full: ['the main path', 'two likely mistakes by the user', 'go back halfway', 'reload halfway'] },
  },
  layout: {
    label: 'Page layout', request: 'Check the layout', usesLogin: true,
    cases: { quick: ['phone size'], main: ['desktop size', 'phone size'], full: ['desktop size', 'phone size', 'the same on the two main pages linked from here'] },
  },
  api: {
    label: 'APIs', request: 'Test the APIs behind the page', detail: 'Only a certain API? (optional)', usesLogin: true,
    cases: { quick: ['the main API answers correctly'], main: ['the main API answers correctly', 'the same API without a login'], full: ['each API answers correctly', 'without a login', 'with wrong values', 'with an unknown id'] },
  },
  errors: {
    label: 'Hidden errors', request: 'Look for errors behind the page (scripts, console, APIs)', usesLogin: true,
    cases: { quick: ['load the page and check for errors'], main: ['load the page and check for errors', 'use its main buttons and watch for errors'], full: ['load the page and check for errors', 'use its main buttons and watch for errors', 'check the main pages linked from here for errors'] },
  },
  explore: {
    label: 'Explore the app', request: 'Explore the application, list its modules and features, and tell me what it does', usesLogin: true,
    cases: { quick: ['up to 3 main pages, each once'], main: ['up to 6 main pages, each once'], full: ['all pages in the main menu, each once'] },
  },
};

/** The request behind "Test this module" */
export const moduleMessage = (m: { name: string; routes: string[]; features: string[] }) => [
  `Test the module "${m.name}".`,
  m.routes.length > 0 && `Pages: ${m.routes.slice(0, 15).join(', ')}.`,
  m.features.length > 0 && `Features: ${m.features.slice(0, 20).join('; ')}.`,
  'For each feature, test the main path and one likely mistake by the user. Then check the main page of the module for errors behind it. Do only this, then finish.',
].filter(Boolean).join('\n');

export const GUIDED_DEPTHS: Array<[GuidedDepth, string]> = [['quick', 'Quick'], ['main', 'Main and errors'], ['full', 'Full']];

/** What still has to be filled in, or '' */
export const guidedProblem = (r: GuidedRequest) => (r.goal === 'flow' && !r.detail.trim() ? 'Describe the journey in a few words.' : '');

export function guidedMessage(r: GuidedRequest): string {
  const goal = GUIDED_GOALS[r.goal];
  const cases = goal.cases[r.depth];
  const where = r.goal === 'explore' ? '' : r.route ? ` on ${r.route}` : ' on the page that is open';
  return [
    `${goal.request}${where}.`,
    goal.detail && r.detail.trim() && `Details: ${r.detail.trim()}`,
    r.role && (goal.usesLogin ? `Log in as ${r.role} first, if needed.` : `Use the login of ${r.role}.`),
    r.goal === 'api' && 'Look up the API calls the application has made and test only those.',
    `${r.goal === 'explore' ? 'Open' : 'Cases'}: ${cases.join('; ')}.`,
    'Do only this, then finish.',
  ].filter(Boolean).join('\n');
}

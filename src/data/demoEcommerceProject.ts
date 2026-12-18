import type { ActivityEvent, QAProject } from '../types/qa';

export const DEMO_ECOMMERCE_PROJECT_ID = 'proj-demo-ecommerce-saucedemo';

const DEMO_TS = '2026-12-14T14:00:00.000Z';
const DEMO_TS_EARLIER = '2026-12-13T10:30:00.000Z';
const DEMO_TS_RECENT = '2026-12-14T16:45:00.000Z';

const AUTH_SUITE_ID = 'demo-suite-auth';
const CATALOG_SUITE_ID = 'demo-suite-catalog';
const CHECKOUT_SUITE_ID = 'demo-suite-checkout';

export function createDemoEcommerceProject(): QAProject {
  return {
    id: DEMO_ECOMMERCE_PROJECT_ID,
    key: 'SHOP',
    name: 'SauceDemo E-Commerce (Demo)',
    description:
      'Protected end-to-end reference project targeting the free public SauceDemo storefront (https://www.saucedemo.com). Demonstrates every section: AI App Discovery, Locator Registry, Requirements, Smart Design, Test Data, Traceability, Agentic Execution, Bug Reporting, and vendor-agnostic Playwright POM Automation.',
    releaseVersion: 'v3.2.0',
    isDemo: true,
    createdAt: DEMO_TS_EARLIER,
    updatedAt: DEMO_TS_RECENT,
    moduleFolders: ['Authentication', 'Catalog & Search', 'Cart & Checkout'],
    environmentUrls: {
      devUrl: 'https://www.saucedemo.com',
      qaUrl: 'https://www.saucedemo.com',
      liveUrl: 'https://www.saucedemo.com',
      liveSafeMode: true,
    },

    // =========================================================================
    // 1. AI APP DISCOVERY (App Map & Routes, Locators, Flows, Questions, Rules)
    // =========================================================================
    appDiscovery: {
      scope: {
        maxPages: 8,
        maxDepth: 3,
        skipDiscoveredByDefault: true,
        deltaOnly: false,
        excludePatterns: ['/logout', 'reset-app-state', 'delete', 'cancel-subscription'],
      },
      lastCrawledAt: DEMO_TS,
      lastEnvironmentName: 'QA',
      lastCrawlSummary:
        'Mapped 6 storefront routes, 20 resilient Playwright locators (12 Locked, 5 Verified, 3 Discovered), and 4 end-to-end shopping flows on https://www.saucedemo.com.',
      pages: [
        {
          id: 'demo-page-login',
          routePattern: '/',
          sampleUrl: 'https://www.saucedemo.com/',
          title: 'Swag Labs Sign In',
          moduleName: 'Authentication',
          depth: 0,
          branchStatus: 'Discovered',
          skipByDefault: false,
          observedStates: ['default', 'empty-validation-error', 'locked-out-error', 'authenticated-redirect'],
          lastDiscoveredAt: DEMO_TS,
          locators: [
            {
              id: 'loc-login-user',
              label: 'Username Input',
              selector: '[data-test="username"]',
              tier: 'data-testid',
              region: 'auth',
              elementType: 'input',
              fallbackSelectors: ['#user-name', 'input[placeholder="Username"]'],
              verificationStatus: 'Locked',
            },
            {
              id: 'loc-login-pass',
              label: 'Password Input',
              selector: '[data-test="password"]',
              tier: 'data-testid',
              region: 'auth',
              elementType: 'input',
              fallbackSelectors: ['#password', 'input[placeholder="Password"]'],
              verificationStatus: 'Locked',
            },
            {
              id: 'loc-login-btn',
              label: 'Login Button',
              selector: '[data-test="login-button"]',
              tier: 'data-testid',
              region: 'auth',
              elementType: 'button',
              fallbackSelectors: ['#login-button', 'getByRole("button", { name: "Login" })'],
              verificationStatus: 'Locked',
            },
            {
              id: 'loc-login-error',
              label: 'Login Error Banner',
              selector: '[data-test="error"]',
              tier: 'data-testid',
              region: 'auth',
              elementType: 'banner',
              fallbackSelectors: ['h3[data-test="error"]'],
              verificationStatus: 'Verified',
            },
          ],
          functions: [
            {
              region: 'auth',
              name: 'Credential Sign-In Form',
              summary:
                'Authenticates storefront users (standard_user, locked_out_user, problem_user) and redirects valid sessions to /inventory.html.',
              controls: ['Username Input', 'Password Input', 'Login Button', 'Login Error Banner'],
            },
          ],
        },
        {
          id: 'demo-page-inventory',
          routePattern: '/inventory.html',
          sampleUrl: 'https://www.saucedemo.com/inventory.html',
          title: 'Products Catalog',
          moduleName: 'Catalog & Search',
          depth: 1,
          branchStatus: 'Discovered',
          skipByDefault: false,
          observedStates: ['default-az-sort', 'price-low-high', 'items-in-cart', 'drawer-menu-open'],
          lastDiscoveredAt: DEMO_TS,
          locators: [
            {
              id: 'loc-inv-sort',
              label: 'Product Sort Dropdown',
              selector: '[data-test="product-sort-container"]',
              tier: 'data-testid',
              region: 'search-filter',
              elementType: 'select',
              fallbackSelectors: ['select.product_sort_container'],
              verificationStatus: 'Locked',
            },
            {
              id: 'loc-inv-item-card',
              label: 'Inventory Product Card',
              selector: '[data-test="inventory-item"]',
              tier: 'data-testid',
              region: 'content',
              elementType: 'card',
              fallbackSelectors: ['.inventory_item'],
              verificationStatus: 'Locked',
            },
            {
              id: 'loc-inv-add-backpack',
              label: 'Add Sauce Labs Backpack',
              selector: '[data-test="add-to-cart-sauce-labs-backpack"]',
              tier: 'data-testid',
              region: 'crud',
              elementType: 'button',
              fallbackSelectors: ['#add-to-cart-sauce-labs-backpack'],
              verificationStatus: 'Locked',
            },
            {
              id: 'loc-inv-cart-link',
              label: 'Shopping Cart Link',
              selector: '[data-test="shopping-cart-link"]',
              tier: 'data-testid',
              region: 'nav',
              elementType: 'link',
              fallbackSelectors: ['a.shopping_cart_link'],
              verificationStatus: 'Locked',
            },
            {
              id: 'loc-inv-cart-badge',
              label: 'Cart Counter Badge',
              selector: '.shopping_cart_badge',
              tier: 'semantic-css',
              region: 'nav',
              elementType: 'badge',
              fallbackSelectors: ['[data-test="shopping-cart-badge"]'],
              verificationStatus: 'Discovered',
            },
            {
              id: 'loc-inv-menu-btn',
              label: 'Storefront Menu Drawer Button',
              selector: 'getByRole("button", { name: "Open Menu" })',
              tier: 'role',
              region: 'nav',
              elementType: 'button',
              fallbackSelectors: ['#react-burger-menu-btn'],
              verificationStatus: 'Verified',
            },
          ],
          functions: [
            {
              region: 'search-filter',
              name: 'Catalog Sort Bar',
              summary: 'Reorders the 6 storefront SKUs by Name (A–Z / Z–A) or Price (Low–High / High–Low).',
              controls: ['Product Sort Dropdown'],
            },
            {
              region: 'crud',
              name: 'Quick Add-to-Cart Grid',
              summary: 'Displays product thumbnail, description, price, and toggles Add to Cart / Remove state.',
              controls: ['Inventory Product Card', 'Add Sauce Labs Backpack', 'Cart Counter Badge'],
            },
          ],
        },
        {
          id: 'demo-page-product-detail',
          routePattern: '/inventory-item.html?id=:id',
          sampleUrl: 'https://www.saucedemo.com/inventory-item.html?id=4',
          title: 'Product Detail View',
          moduleName: 'Catalog & Search',
          depth: 2,
          branchStatus: 'Discovered',
          skipByDefault: false,
          observedStates: ['default', 'added-to-cart'],
          lastDiscoveredAt: DEMO_TS,
          locators: [
            {
              id: 'loc-pdp-name',
              label: 'Product Detail Title',
              selector: '[data-test="inventory-item-name"]',
              tier: 'data-testid',
              region: 'content',
              elementType: 'heading',
              verificationStatus: 'Verified',
            },
            {
              id: 'loc-pdp-price',
              label: 'Product Detail Price',
              selector: '[data-test="inventory-item-price"]',
              tier: 'data-testid',
              region: 'content',
              elementType: 'text',
              verificationStatus: 'Verified',
            },
            {
              id: 'loc-pdp-back',
              label: 'Back to Products Button',
              selector: '[data-test="back-to-products"]',
              tier: 'data-testid',
              region: 'nav',
              elementType: 'button',
              verificationStatus: 'Discovered',
            },
          ],
          functions: [
            {
              region: 'content',
              name: 'Single SKU Detail Panel',
              summary: 'Shows full product specifications, unit price, and Add/Remove cart toggle.',
              controls: ['Product Detail Title', 'Product Detail Price', 'Back to Products Button'],
            },
          ],
        },
        {
          id: 'demo-page-cart',
          routePattern: '/cart.html',
          sampleUrl: 'https://www.saucedemo.com/cart.html',
          title: 'Your Shopping Cart',
          moduleName: 'Cart & Checkout',
          depth: 2,
          branchStatus: 'Discovered',
          skipByDefault: false,
          observedStates: ['populated-cart', 'empty-cart'],
          lastDiscoveredAt: DEMO_TS,
          locators: [
            {
              id: 'loc-cart-checkout',
              label: 'Proceed to Checkout Button',
              selector: '[data-test="checkout"]',
              previousSelector: 'button.btn_action.checkout_button',
              lastHealedAt: DEMO_TS_RECENT,
              tier: 'data-testid',
              region: 'crud',
              elementType: 'button',
              fallbackSelectors: ['#checkout', 'getByRole("button", { name: "Checkout" })'],
              verificationStatus: 'Locked',
            },
            {
              id: 'loc-cart-remove-backpack',
              label: 'Remove Backpack Button',
              selector: '[data-test="remove-sauce-labs-backpack"]',
              tier: 'data-testid',
              region: 'crud',
              elementType: 'button',
              verificationStatus: 'Verified',
            },
            {
              id: 'loc-cart-continue',
              label: 'Continue Shopping Button',
              selector: '[data-test="continue-shopping"]',
              tier: 'data-testid',
              region: 'nav',
              elementType: 'button',
              verificationStatus: 'Discovered',
            },
          ],
          functions: [
            {
              region: 'table',
              name: 'Cart Line Items & Checkout CTA',
              summary: 'Lists selected SKUs with quantities, item removal, and handoff into Checkout Step 1.',
              controls: ['Proceed to Checkout Button', 'Remove Backpack Button', 'Continue Shopping Button'],
            },
          ],
        },
        {
          id: 'demo-page-checkout-one',
          routePattern: '/checkout-step-one.html',
          sampleUrl: 'https://www.saucedemo.com/checkout-step-one.html',
          title: 'Checkout: Your Information',
          moduleName: 'Cart & Checkout',
          depth: 3,
          branchStatus: 'Discovered',
          skipByDefault: false,
          observedStates: ['default', 'missing-postal-error', 'valid-submit'],
          lastDiscoveredAt: DEMO_TS,
          locators: [
            {
              id: 'loc-co-first',
              label: 'First Name Field',
              selector: '[data-test="firstName"]',
              tier: 'data-testid',
              region: 'form',
              elementType: 'input',
              fallbackSelectors: ['input[placeholder="First Name"]'],
              verificationStatus: 'Locked',
            },
            {
              id: 'loc-co-last',
              label: 'Last Name Field',
              selector: '[data-test="lastName"]',
              tier: 'data-testid',
              region: 'form',
              elementType: 'input',
              fallbackSelectors: ['input[placeholder="Last Name"]'],
              verificationStatus: 'Locked',
            },
            {
              id: 'loc-co-zip',
              label: 'Zip / Postal Code Field',
              selector: '[data-test="postalCode"]',
              tier: 'data-testid',
              region: 'form',
              elementType: 'input',
              fallbackSelectors: ['input[placeholder="Zip/Postal Code"]'],
              verificationStatus: 'Locked',
            },
            {
              id: 'loc-co-continue',
              label: 'Continue to Overview Button',
              selector: '[data-test="continue"]',
              tier: 'data-testid',
              region: 'form',
              elementType: 'button',
              verificationStatus: 'Locked',
            },
          ],
          functions: [
            {
              region: 'form',
              name: 'Shipping Customer Form',
              summary: 'Validates required First Name, Last Name, and Postal Code before order review.',
              controls: ['First Name Field', 'Last Name Field', 'Zip / Postal Code Field', 'Continue to Overview Button'],
            },
          ],
        },
        {
          id: 'demo-page-checkout-two',
          routePattern: '/checkout-step-two.html',
          sampleUrl: 'https://www.saucedemo.com/checkout-step-two.html',
          title: 'Checkout: Overview & Order Complete',
          moduleName: 'Cart & Checkout',
          depth: 3,
          branchStatus: 'Needs Input',
          skipByDefault: false,
          observedStates: ['order-summary', 'order-confirmed'],
          lastDiscoveredAt: DEMO_TS,
          locators: [
            {
              id: 'loc-co-total',
              label: 'Order Grand Total Label',
              selector: '[data-test="total-label"]',
              tier: 'data-testid',
              region: 'content',
              elementType: 'text',
              verificationStatus: 'Locked',
            },
            {
              id: 'loc-co-finish',
              label: 'Finish Order Button',
              selector: '[data-test="finish"]',
              tier: 'data-testid',
              region: 'crud',
              elementType: 'button',
              verificationStatus: 'Locked',
            },
            {
              id: 'loc-co-complete',
              label: 'Order Confirmation Heading',
              selector: '[data-test="complete-header"]',
              tier: 'data-testid',
              region: 'content',
              elementType: 'heading',
              verificationStatus: 'Locked',
            },
          ],
          functions: [
            {
              region: 'content',
              name: 'Order Totals & Final Submission',
              summary: 'Calculates item subtotal, 8% tax, grand total, and submits the completed order.',
              controls: ['Order Grand Total Label', 'Finish Order Button', 'Order Confirmation Heading'],
            },
          ],
        },
      ],
      flows: [
        {
          id: 'demo-flow-login',
          title: 'Standard Shopper Sign-In & Session Entry',
          moduleName: 'Authentication',
          startRoute: '/',
          description:
            'Authenticate with valid storefront credentials (standard_user / secret_sauce) and land on the Products Catalog.',
          acceptanceCriteria:
            'Valid credentials redirect to /inventory.html and render 6 inventory items; locked_out_user displays an inline lockout error.',
          priority: 'P0',
          observedStates: ['default', 'authenticated-redirect', 'locked-out-error'],
          promotedRequirementId: 'REQ-001',
          lastDiscoveredAt: DEMO_TS,
          steps: [
            {
              fromRoute: '/',
              action: 'fill',
              targetLabel: 'Username Input',
              locator: '[data-test="username"]',
              toRoute: '/',
              expectedOutcome: 'Username standard_user populated',
            },
            {
              fromRoute: '/',
              action: 'fill',
              targetLabel: 'Password Input',
              locator: '[data-test="password"]',
              toRoute: '/',
              expectedOutcome: 'Password field masked and populated',
            },
            {
              fromRoute: '/',
              action: 'click',
              targetLabel: 'Login Button',
              locator: '[data-test="login-button"]',
              toRoute: '/inventory.html',
              expectedOutcome: 'User redirected to /inventory.html with 6 catalog items visible',
            },
          ],
        },
        {
          id: 'demo-flow-sort-add',
          title: 'Sort Catalog by Price & Add Backpack to Cart',
          moduleName: 'Catalog & Search',
          startRoute: '/inventory.html',
          description:
            'Sort storefront items from low-to-high price, inspect item details, and add Sauce Labs Backpack to the shopping cart.',
          acceptanceCriteria:
            'Price Low-to-High orders Onesie ($7.99) first and Fleece Jacket ($49.99) last; cart badge increments to 1.',
          priority: 'P1',
          observedStates: ['default-az-sort', 'price-low-high', 'items-in-cart'],
          promotedRequirementId: 'REQ-003',
          lastDiscoveredAt: DEMO_TS,
          steps: [
            {
              fromRoute: '/inventory.html',
              action: 'select',
              targetLabel: 'Product Sort Dropdown',
              locator: '[data-test="product-sort-container"]',
              toRoute: '/inventory.html',
              expectedOutcome: 'Catalog reorders ascending from $7.99 to $49.99',
            },
            {
              fromRoute: '/inventory.html',
              action: 'click',
              targetLabel: 'Add Sauce Labs Backpack',
              locator: '[data-test="add-to-cart-sauce-labs-backpack"]',
              toRoute: '/inventory.html',
              expectedOutcome: 'Button changes to Remove and cart badge displays 1',
            },
          ],
        },
        {
          id: 'demo-flow-checkout',
          title: 'End-to-End Two-Step Checkout & Order Confirmation',
          moduleName: 'Cart & Checkout',
          startRoute: '/cart.html',
          description:
            'Proceed from Cart through Shipping Information and Order Overview, verifying 8% sales tax and order confirmation.',
          acceptanceCriteria:
            'Subtotal ($29.99) + 8% Tax ($2.40) = $32.39 Total; clicking Finish displays "Thank you for your order!".',
          priority: 'P0',
          observedStates: ['populated-cart', 'order-summary', 'order-confirmed'],
          promotedRequirementId: 'REQ-005',
          lastDiscoveredAt: DEMO_TS,
          steps: [
            {
              fromRoute: '/cart.html',
              action: 'click',
              targetLabel: 'Proceed to Checkout Button',
              locator: '[data-test="checkout"]',
              toRoute: '/checkout-step-one.html',
              expectedOutcome: 'Shipping Information form opens',
            },
            {
              fromRoute: '/checkout-step-one.html',
              action: 'fill',
              targetLabel: 'Shipping Fields (First, Last, Zip)',
              locator: '[data-test="firstName"]',
              toRoute: '/checkout-step-two.html',
              expectedOutcome: 'Order Overview displays item subtotal, tax, and grand total',
            },
            {
              fromRoute: '/checkout-step-two.html',
              action: 'click',
              targetLabel: 'Finish Order Button',
              locator: '[data-test="finish"]',
              toRoute: '/checkout-complete.html',
              expectedOutcome: 'Confirmation header displays "Thank you for your order!"',
            },
          ],
        },
        {
          id: 'demo-flow-cart-remove',
          title: 'Cart Item Removal & Continue Shopping Return',
          moduleName: 'Cart & Checkout',
          startRoute: '/cart.html',
          description:
            'Remove an item from the cart, confirm cart badge clears, and navigate back to /inventory.html.',
          acceptanceCriteria:
            'Removing the sole item empties cart list and removes the numeric cart badge from the header.',
          priority: 'P2',
          observedStates: ['populated-cart', 'empty-cart'],
          lastDiscoveredAt: DEMO_TS,
          steps: [
            {
              fromRoute: '/cart.html',
              action: 'click',
              targetLabel: 'Remove Backpack Button',
              locator: '[data-test="remove-sauce-labs-backpack"]',
              toRoute: '/cart.html',
              expectedOutcome: 'Line item disappears and header cart badge clears',
            },
            {
              fromRoute: '/cart.html',
              action: 'click',
              targetLabel: 'Continue Shopping Button',
              locator: '[data-test="continue-shopping"]',
              toRoute: '/inventory.html',
              expectedOutcome: 'Catalog reloads with Add to Cart button restored',
            },
          ],
        },
      ],
      questions: [
        {
          id: 'demo-q-finish-order',
          category: 'destructive',
          routePattern: '/checkout-step-two.html',
          branchLabel: 'Finish Order Submission Guard',
          question:
            'Should Autonomous Discovery submit the final "Finish" order action on QA/Demo environments or stop at the Order Overview screen?',
          rationale:
            'The button [data-test="finish"] finalizes a checkout transaction. Safe Mode paused this branch until a QA engineer approves order submission on the sandbox.',
          quickOptions: [
            'Allow Finish submission on QA/Demo sandbox',
            'Stop at Order Overview (read-only)',
            'Skip final payment step in discovery',
          ],
          status: 'pending',
          createdAt: DEMO_TS,
        },
        {
          id: 'demo-q-auth-gate',
          category: 'auth',
          routePattern: '/',
          branchLabel: 'Storefront Login Gate',
          question:
            'Which SauceDemo test account should be used to crawl authenticated catalog and checkout screens?',
          rationale:
            'Navigating directly to /inventory.html redirects unauthenticated users back to / with an access-denied message.',
          quickOptions: [
            'Use standard_user / secret_sauce (Happy Path)',
            'Use problem_user / secret_sauce (Defect Audit)',
          ],
          status: 'answered',
          answer: 'Use standard_user / secret_sauce (Happy Path)',
          rememberedToProject: true,
          createdAt: DEMO_TS_EARLIER,
          answeredAt: DEMO_TS,
        },
      ],
      rememberedRules: [
        {
          id: 'demo-rule-auth',
          category: 'auth',
          label: 'Demo Standard Shopper',
          value: 'standard_user / secret_sauce',
          routePattern: '/',
          savedAt: DEMO_TS,
        },
        {
          id: 'demo-rule-shipping',
          category: 'test-input',
          label: 'Default Checkout Shipping',
          value: 'Alex Rivera · Postal 94107',
          routePattern: '/checkout-step-one.html',
          savedAt: DEMO_TS,
        },
      ],
    },

    // =========================================================================
    // 2. REQUIREMENTS (Additional canonical & uncovered requirements for RTM)
    // =========================================================================
    customRequirements: [
      {
        id: 'REQ-007',
        title: 'Cart Persistence Across Page Reload & Session Navigation',
        description:
          'Items added to the shopping cart must persist in browser storage across full page reloads and route transitions until explicitly removed or checked out.',
        acceptanceCriteria:
          '- Reloading /inventory.html or /cart.html retains all added SKUs and badge counts.\n- Logging out and logging back in resets or restores session cart state cleanly.',
        priority: 'P1',
        moduleName: 'Cart & Checkout',
        sourceRef: 'SHOP-118 · Discovered',
        sourceType: 'discovered',
        routePath: '/cart.html',
        reviewStatus: 'Draft · Observed',
        createdAt: DEMO_TS_EARLIER,
        updatedAt: DEMO_TS,
      },
      {
        id: 'REQ-008',
        title: 'Promo Code & Seasonal Discount Calculation (Upcoming)',
        description:
          'Allow shoppers to apply percentage or fixed-amount promo codes on the Checkout Overview screen before order tax calculation.',
        acceptanceCriteria:
          '- Valid promo code SAVE10 reduces item subtotal by 10% prior to 8% tax.\n- Expired or invalid codes display a clear inline error without clearing cart items.',
        priority: 'P2',
        moduleName: 'Cart & Checkout',
        sourceRef: 'SHOP-142 · Planned Sprint 19',
        sourceType: 'jira',
        jiraId: 'SHOP-142',
        routePath: '/checkout-step-two.html',
        reviewStatus: 'Approved',
        createdAt: DEMO_TS,
        updatedAt: DEMO_TS,
      },
    ],

    // =========================================================================
    // 3. SMART DESIGN — GENERATED TEST SUITES & CASES (3 Modules, 12 Cases)
    // =========================================================================
    suites: [
      {
        id: AUTH_SUITE_ID,
        suiteTitle: 'Storefront Authentication & Session Security',
        moduleName: 'Authentication',
        featureSummary:
          'End-to-end login verification, locked-out account handling, empty form validation, and route protection on SauceDemo.',
        requirement:
          'Users must sign in via https://www.saucedemo.com/ using valid credentials; locked-out accounts must be blocked with a descriptive banner and unauthenticated direct URL access must redirect to login.',
        acceptanceCriteria:
          '- standard_user authenticates and lands on /inventory.html.\n- locked_out_user sees "Epic sadface: Sorry, this user has been locked out."\n- Unauthenticated navigation to /inventory.html or /cart.html redirects to / with an error.',
        depth: 'comprehensive',
        outputStyle: 'hybrid',
        createdAt: DEMO_TS_EARLIER,
        updatedAt: DEMO_TS,
        jiraId: 'SHOP-101',
        sourceType: 'exploration',
        linkedDatasetId: 'demo-ds-users',
        linkedFlowId: 'demo-flow-login',
        requirements: [
          {
            id: 'REQ-001',
            title: 'Standard Shopper Login & Catalog Redirect',
            description:
              'Valid credentials authenticate the shopper and load /inventory.html with all 6 storefront products.',
            priority: 'P0',
            sourceRef: 'SHOP-101',
            sourceType: 'discovered',
            routePath: '/',
            reviewStatus: 'Approved',
          },
          {
            id: 'REQ-002',
            title: 'Locked-Out User Rejection & Route Access Control',
            description:
              'Locked accounts are denied login with a clear error banner, and protected routes reject unauthenticated visitors.',
            priority: 'P0',
            sourceRef: 'SHOP-102',
            sourceType: 'jira',
            routePath: '/',
            reviewStatus: 'Approved',
          },
        ],
        assumptions: [
          'Public SauceDemo sandbox accounts use the shared password secret_sauce.',
          'Session cookies clear cleanly between isolated Playwright browser contexts.',
        ],
        riskAreas: [
          {
            area: 'Direct URL Session Bypass',
            severity: 'High',
            rationale: 'Navigating straight to /checkout-step-two.html without a session cookie could expose stale cart data.',
            clarifyingQuestion: 'Should direct unauthenticated access redirect to / with a returnUrl parameter?',
          },
        ],
        testCases: [
          {
            id: 'TC-001',
            title: 'Verify standard_user logs in successfully and lands on Products catalog',
            category: 'positive',
            priority: 'P0',
            severity: 'Critical',
            reviewStatus: 'Approved',
            automationReadiness: 'Automate',
            requirementIds: ['REQ-001'],
            preconditions: ['Browser session is unauthenticated on https://www.saucedemo.com/'],
            testData: '{"username": "standard_user", "password": "secret_sauce"}',
            steps: [
              'Navigate to https://www.saucedemo.com/',
              'Enter "standard_user" into [data-test="username"]',
              'Enter "secret_sauce" into [data-test="password"]',
              'Click [data-test="login-button"]',
            ],
            expectedResults: [
              'URL transitions to /inventory.html',
              'Page heading displays "Products" and 6 [data-test="inventory-item"] cards render',
            ],
          },
          {
            id: 'TC-002',
            title: 'Verify locked_out_user is blocked with explicit lockout error message',
            category: 'negative',
            priority: 'P0',
            severity: 'High',
            reviewStatus: 'Approved',
            automationReadiness: 'Automate',
            requirementIds: ['REQ-002'],
            preconditions: ['User is on https://www.saucedemo.com/'],
            testData: '{"username": "locked_out_user", "password": "secret_sauce"}',
            steps: [
              'Enter "locked_out_user" into [data-test="username"]',
              'Enter "secret_sauce" into [data-test="password"]',
              'Click [data-test="login-button"]',
            ],
            expectedResults: [
              'User remains on /',
              'Error banner [data-test="error"] displays "Epic sadface: Sorry, this user has been locked out."',
            ],
          },
          {
            id: 'TC-003',
            title: 'Verify empty username and missing password trigger required-field validation',
            category: 'boundary',
            priority: 'P1',
            severity: 'Medium',
            reviewStatus: 'Approved',
            automationReadiness: 'Automate',
            requirementIds: ['REQ-001'],
            preconditions: ['User is on https://www.saucedemo.com/ with blank fields'],
            testData: '{"username": "", "password": ""}',
            steps: [
              'Leave [data-test="username"] and [data-test="password"] empty and click [data-test="login-button"]',
              'Enter "standard_user" only and click [data-test="login-button"] again',
            ],
            expectedResults: [
              'First submission shows "Epic sadface: Username is required"',
              'Second submission shows "Epic sadface: Password is required"',
            ],
          },
          {
            id: 'TC-004',
            title: 'Verify unauthenticated direct navigation to /inventory.html and SQLi payload are rejected',
            category: 'security',
            priority: 'P0',
            severity: 'Critical',
            reviewStatus: 'Approved',
            automationReadiness: 'Hybrid',
            requirementIds: ['REQ-002'],
            preconditions: ['Browser storage and cookies are cleared'],
            testData: '{"username": "\' OR 1=1 --", "password": "any"}',
            steps: [
              'Directly open https://www.saucedemo.com/inventory.html without logging in',
              'Attempt sign-in with SQL injection string "\' OR 1=1 --" in [data-test="username"]',
            ],
            expectedResults: [
              'Direct access redirects back to / with "You can only access \'/inventory.html\' when you are logged in."',
              'Injection payload is rejected cleanly with standard invalid-credential error',
            ],
          },
        ],
      },
      {
        id: CATALOG_SUITE_ID,
        suiteTitle: 'Product Catalog, Sorting & Detail Views',
        moduleName: 'Catalog & Search',
        featureSummary:
          'Validates product sorting (Name A–Z, Z–A, Price Low–High, High–Low), detail page navigation, media integrity, and keyboard accessibility.',
        requirement:
          'Authenticated shoppers can sort products by name or price, open individual product detail pages with matching title and price, and view accurate product images.',
        acceptanceCriteria:
          '- Selecting "lohi" sorts catalog strictly ascending from $7.99 to $49.99.\n- Product detail view title and price match the catalog card.\n- Product thumbnails load unique valid images (no broken placeholder duplicates).',
        depth: 'comprehensive',
        outputStyle: 'hybrid',
        createdAt: DEMO_TS_EARLIER,
        updatedAt: DEMO_TS,
        jiraId: 'SHOP-108',
        sourceType: 'exploration',
        linkedDatasetId: 'demo-ds-catalog',
        linkedFlowId: 'demo-flow-sort-add',
        requirements: [
          {
            id: 'REQ-003',
            title: 'Catalog Sorting by Name and Price',
            description:
              'Shoppers can dynamically sort all inventory products by A–Z, Z–A, Price Low–High, and Price High–Low.',
            priority: 'P1',
            sourceRef: 'SHOP-108',
            sourceType: 'discovered',
            routePath: '/inventory.html',
            reviewStatus: 'Approved',
          },
          {
            id: 'REQ-004',
            title: 'Product Detail Consistency & Media Integrity',
            description:
              'Clicking any product opens its detail view with matching SKU name, price, description, and valid product image.',
            priority: 'P1',
            sourceRef: 'SHOP-109',
            sourceType: 'jira',
            routePath: '/inventory-item.html?id=:id',
            reviewStatus: 'Approved',
          },
        ],
        assumptions: ['Catalog contains 6 fixed demo SKUs priced between $7.99 and $49.99.'],
        riskAreas: [
          {
            area: 'Broken Media Rendering on Problem User Profile',
            severity: 'High',
            rationale: 'SauceDemo problem_user intentionally serves a broken placeholder image across every SKU card.',
            clarifyingQuestion: 'Should visual regression assertions fail builds when duplicate img src URLs exceed 1?',
          },
        ],
        testCases: [
          {
            id: 'TC-005',
            title: 'Verify sorting products by Price (low to high) orders $7.99 first and $49.99 last',
            category: 'positive',
            priority: 'P1',
            severity: 'Medium',
            reviewStatus: 'Approved',
            automationReadiness: 'Automate',
            requirementIds: ['REQ-003'],
            preconditions: ['Signed in as standard_user on /inventory.html'],
            testData: '{"sortOption": "lohi", "expectedFirstPrice": "$7.99", "expectedLastPrice": "$49.99"}',
            steps: [
              'Open [data-test="product-sort-container"] on /inventory.html',
              'Select option value "lohi" (Price low to high)',
              'Read all visible [data-test="inventory-item-price"] values in DOM order',
            ],
            expectedResults: [
              'First item is Sauce Labs Onesie at $7.99',
              'Prices are monotonically non-decreasing ending with Sauce Labs Fleece Jacket at $49.99',
            ],
          },
          {
            id: 'TC-006',
            title: 'Verify clicking Sauce Labs Backpack opens matching product detail view',
            category: 'positive',
            priority: 'P1',
            severity: 'Medium',
            reviewStatus: 'Approved',
            automationReadiness: 'Automate',
            requirementIds: ['REQ-004'],
            preconditions: ['Signed in as standard_user on /inventory.html'],
            testData: '{"sku": "Sauce Labs Backpack", "price": "$29.99"}',
            steps: [
              'Click product title "Sauce Labs Backpack" on /inventory.html',
              'Verify [data-test="inventory-item-name"] and [data-test="inventory-item-price"]',
              'Click [data-test="back-to-products"]',
            ],
            expectedResults: [
              'Detail page displays "Sauce Labs Backpack" and "$29.99"',
              'Back to Products returns cleanly to /inventory.html',
            ],
          },
          {
            id: 'TC-007',
            title: 'Verify each catalog SKU renders a unique, valid product image (catches problem_user defect)',
            category: 'boundary',
            priority: 'P1',
            severity: 'High',
            reviewStatus: 'Approved',
            automationReadiness: 'Hybrid',
            requirementIds: ['REQ-004'],
            preconditions: ['Signed in as problem_user on /inventory.html to verify media guardrails'],
            testData: '{"username": "problem_user", "expectedUniqueImages": 6}',
            steps: [
              'Sign in as problem_user and navigate to /inventory.html',
              'Inspect src attributes of all 6 product images inside [data-test="inventory-item"]',
              'Assert no image uses sl-404.jpg and all 6 SKUs have distinct image URLs',
            ],
            expectedResults: [
              'Each SKU loads its own product thumbnail with HTTP 200 and naturalWidth > 0',
              'Zero cards display the broken placeholder sl-404 image',
            ],
          },
          {
            id: 'TC-008',
            title: 'Manual accessibility audit: keyboard Tab order & screen reader labels on catalog cards',
            category: 'positive',
            priority: 'P2',
            severity: 'Medium',
            reviewStatus: 'Draft',
            automationReadiness: 'Manual Only',
            requirementIds: ['REQ-003', 'REQ-004'],
            preconditions: ['VoiceOver or NVDA active on /inventory.html'],
            testData: 'Keyboard-only navigation (Tab, Shift+Tab, Enter, Space)',
            steps: [
              'Tab from the header menu button through sort dropdown and product cards',
              'Verify visible focus ring on every Add to Cart button and product link',
              'Confirm screen reader announces product name, price, and cart button action',
            ],
            expectedResults: [
              'No keyboard traps exist in the product grid or slide-out navigation drawer',
              'All interactive controls expose clear accessible names',
            ],
          },
        ],
      },
      {
        id: CHECKOUT_SUITE_ID,
        suiteTitle: 'Shopping Cart & Two-Step Checkout',
        moduleName: 'Cart & Checkout',
        featureSummary:
          'Covers cart additions, removals, persistence, shipping form validation, 8% tax calculation, and order confirmation.',
        requirement:
          'Shoppers can add/remove items in the cart, enter required shipping info, review accurate subtotal + 8% tax totals, and complete checkout.',
        acceptanceCriteria:
          '- Missing First Name, Last Name, or Postal Code blocks step 1 with a specific error message.\n- Order overview calculates exact 8% tax rounded to 2 decimals.\n- Finish displays "Thank you for your order!" and clears the cart badge.',
        depth: 'deep',
        outputStyle: 'hybrid',
        createdAt: DEMO_TS_EARLIER,
        updatedAt: DEMO_TS_RECENT,
        jiraId: 'SHOP-115',
        sourceType: 'exploration',
        linkedDatasetId: 'demo-ds-shipping',
        linkedFlowId: 'demo-flow-checkout',
        requirements: [
          {
            id: 'REQ-005',
            title: 'End-to-End Two-Step Checkout & Order Confirmation',
            description:
              'Shoppers complete shipping details, verify subtotal + 8% tax, and receive immediate order confirmation.',
            priority: 'P0',
            sourceRef: 'SHOP-115',
            sourceType: 'discovered',
            routePath: '/checkout-step-two.html',
            reviewStatus: 'Approved',
          },
          {
            id: 'REQ-006',
            title: 'Shipping Form Required-Field Validation',
            description:
              'Checkout Step 1 enforces non-empty First Name, Last Name, and Postal Code before advancing to Overview.',
            priority: 'P0',
            sourceRef: 'SHOP-116',
            sourceType: 'jira',
            routePath: '/checkout-step-one.html',
            reviewStatus: 'Approved',
          },
        ],
        assumptions: ['Flat 8% sales tax applies to all storefront orders in the SauceDemo sandbox.'],
        riskAreas: [
          {
            area: 'Floating-Point Tax Rounding & Missing Last Name Binding',
            severity: 'Critical',
            rationale: 'Multi-item carts must round 8% tax accurately, and problem_user drops Last Name input state.',
            clarifyingQuestion: 'Should checkout allow completing an order when the cart contains 0 items?',
          },
        ],
        testCases: [
          {
            id: 'TC-009',
            title: 'Verify end-to-end checkout of Backpack ($29.99) + Bike Light ($9.99) with 8% tax calculation',
            category: 'positive',
            priority: 'P0',
            severity: 'Critical',
            reviewStatus: 'Approved',
            automationReadiness: 'Automate',
            requirementIds: ['REQ-005'],
            preconditions: ['Signed in as standard_user on /inventory.html with empty cart'],
            testData: '{"items": ["Sauce Labs Backpack ($29.99)", "Sauce Labs Bike Light ($9.99)"], "shipping": {"firstName": "Alex", "lastName": "Rivera", "postalCode": "94107"}}',
            steps: [
              'Click [data-test="add-to-cart-sauce-labs-backpack"] and [data-test="add-to-cart-sauce-labs-bike-light"]',
              'Click [data-test="shopping-cart-link"] then click [data-test="checkout"]',
              'Fill [data-test="firstName"]="Alex", [data-test="lastName"]="Rivera", [data-test="postalCode"]="94107" and click [data-test="continue"]',
              'Verify subtotal "$39.98", tax "$3.20", total "$43.18" on /checkout-step-two.html and click [data-test="finish"]',
            ],
            expectedResults: [
              'Order Overview shows exact Item total $39.98, Tax $3.20, and Total $43.18',
              '/checkout-complete.html renders [data-test="complete-header"] with "Thank you for your order!"',
            ],
          },
          {
            id: 'TC-010',
            title: 'Verify omitting Postal Code on Checkout Step 1 blocks progression with validation banner',
            category: 'negative',
            priority: 'P0',
            severity: 'High',
            reviewStatus: 'Approved',
            automationReadiness: 'Automate',
            requirementIds: ['REQ-006'],
            preconditions: ['1 item in cart and user is on /checkout-step-one.html'],
            testData: '{"firstName": "Alex", "lastName": "Rivera", "postalCode": ""}',
            steps: [
              'Fill [data-test="firstName"] with "Alex" and [data-test="lastName"] with "Rivera"',
              'Leave [data-test="postalCode"] blank',
              'Click [data-test="continue"]',
            ],
            expectedResults: [
              'Navigation stays on /checkout-step-one.html',
              'Error banner displays "Error: Postal Code is required"',
            ],
          },
          {
            id: 'TC-011',
            title: 'Verify cart items persist after browser reload and badge clears on item removal',
            category: 'boundary',
            priority: 'P1',
            severity: 'Medium',
            reviewStatus: 'Approved',
            automationReadiness: 'Automate',
            requirementIds: ['REQ-007'],
            preconditions: ['Signed in as standard_user on /inventory.html'],
            testData: '{"item": "Sauce Labs Backpack"}',
            steps: [
              'Add Sauce Labs Backpack to cart and reload the browser page',
              'Open /cart.html and verify Sauce Labs Backpack is still present',
              'Click [data-test="remove-sauce-labs-backpack"]',
            ],
            expectedResults: [
              'Cart badge remains "1" after page reload',
              'After removal, cart list is empty and cart badge element disappears',
            ],
          },
          {
            id: 'TC-012',
            title: 'Verify order summary subtotal + 8% tax arithmetic contract for max-cart (all 6 SKUs)',
            category: 'api',
            priority: 'P1',
            severity: 'High',
            reviewStatus: 'Approved',
            automationReadiness: 'Automate',
            requirementIds: ['REQ-005'],
            preconditions: ['All 6 SauceDemo SKUs added to cart'],
            testData: '{"expectedSubtotal": 129.94, "taxRate": 0.08, "expectedTax": 10.40, "expectedTotal": 140.34}',
            steps: [
              'Add all 6 storefront items to cart and advance to /checkout-step-two.html',
              'Parse numeric values from [data-test="subtotal-label"], [data-test="tax-label"], and [data-test="total-label"]',
              'Assert Math.round(subtotal * 0.08 * 100) / 100 === tax and subtotal + tax === total',
            ],
            expectedResults: [
              'Subtotal equals $129.94, Tax equals $10.40, Grand Total equals $140.34',
              'Zero floating-point rounding drift across multi-SKU checkout',
            ],
            apiDetails: {
              method: 'POST',
              endpoint: '/api/v1/checkout/calculate-totals',
              headers: 'Content-Type: application/json',
              payload: '{"skus": ["backpack","bike-light","bolt-tshirt","fleece-jacket","onesie","red-tshirt"]}',
              expectedStatus: '200 OK · subtotal=129.94, tax=10.40, total=140.34',
            },
          },
        ],
      },
    ],

    // =========================================================================
    // 4. SMART DESIGN — TEST DATA SETS (3 realistic datasets)
    // =========================================================================
    testDataSets: [
      {
        id: 'demo-ds-users',
        title: 'SauceDemo Storefront Accounts Matrix',
        summary:
          'Official public SauceDemo sandbox accounts covering happy-path, locked-out, defective UI, and latency profiles.',
        structure: 'username, password, role, expectedLoginOutcome',
        format: 'json',
        constraint: 'mixed',
        recordCount: 4,
        formattedOutput: JSON.stringify(
          [
            {
              username: 'standard_user',
              password: 'secret_sauce',
              role: 'Standard Shopper',
              expectedLoginOutcome: '200 Redirect -> /inventory.html',
            },
            {
              username: 'locked_out_user',
              password: 'secret_sauce',
              role: 'Suspended Account',
              expectedLoginOutcome: 'Blocked: Sorry, this user has been locked out.',
            },
            {
              username: 'problem_user',
              password: 'secret_sauce',
              role: 'Defect Injection Profile',
              expectedLoginOutcome: 'Logs in with broken thumbnails & lastName bug',
            },
            {
              username: 'performance_glitch_user',
              password: 'secret_sauce',
              role: 'Latency Stress Profile',
              expectedLoginOutcome: 'Logs in with 5s artificial catalog delay',
            },
          ],
          null,
          2,
        ),
        qaNotes: [
          'Use standard_user for baseline smoke and E2E checkout suites.',
          'Use problem_user to verify image-integrity assertions and checkout field-binding defect detection.',
        ],
        createdAt: DEMO_TS_EARLIER,
        linkedSuiteId: AUTH_SUITE_ID,
        linkedSuiteTitle: 'Storefront Authentication & Session Security',
        jiraId: 'SHOP-101',
        sourceType: 'exploration',
      },
      {
        id: 'demo-ds-shipping',
        title: 'Checkout Shipping & Postal Boundary Dataset',
        summary: 'Valid, missing-field, and international postal code payloads for Checkout Step 1.',
        structure: 'caseType, firstName, lastName, postalCode, expectedValidation',
        format: 'csv',
        constraint: 'boundary',
        recordCount: 4,
        formattedOutput: [
          'caseType,firstName,lastName,postalCode,expectedValidation',
          'valid_us,Alex,Rivera,94107,Proceed to /checkout-step-two.html',
          'valid_ca,Priya,Patel,M5V 3L9,Proceed to /checkout-step-two.html',
          'missing_zip,Alex,Rivera,,Error: Postal Code is required',
          'missing_last,Alex,,94107,Error: Last Name is required',
        ].join('\n'),
        qaNotes: [
          'Covers both numeric US ZIP codes and alphanumeric Canadian postal codes.',
          'Directly feeds TC-009 and TC-010 data-driven runs.',
        ],
        createdAt: DEMO_TS,
        linkedSuiteId: CHECKOUT_SUITE_ID,
        linkedSuiteTitle: 'Shopping Cart & Two-Step Checkout',
        jiraId: 'SHOP-116',
        sourceType: 'suite-sync',
      },
      {
        id: 'demo-ds-catalog',
        title: 'Catalog SKU Pricing & 8% Tax Reference',
        summary: 'Authoritative SKU catalog prices on saucedemo.com for sorting and checkout total assertions.',
        structure: 'sku, price, tax8Percent, totalWithTax, dataTestAdd',
        format: 'json',
        constraint: 'valid',
        recordCount: 4,
        formattedOutput: JSON.stringify(
          [
            {
              sku: 'Sauce Labs Onesie',
              price: 7.99,
              tax8Percent: 0.64,
              totalWithTax: 8.63,
              dataTestAdd: 'add-to-cart-sauce-labs-onesie',
            },
            {
              sku: 'Sauce Labs Bike Light',
              price: 9.99,
              tax8Percent: 0.8,
              totalWithTax: 10.79,
              dataTestAdd: 'add-to-cart-sauce-labs-bike-light',
            },
            {
              sku: 'Sauce Labs Backpack',
              price: 29.99,
              tax8Percent: 2.4,
              totalWithTax: 32.39,
              dataTestAdd: 'add-to-cart-sauce-labs-backpack',
            },
            {
              sku: 'Sauce Labs Fleece Jacket',
              price: 49.99,
              tax8Percent: 4.0,
              totalWithTax: 53.99,
              dataTestAdd: 'add-to-cart-sauce-labs-fleece-jacket',
            },
          ],
          null,
          2,
        ),
        qaNotes: [
          'Matches exact live catalog pricing on https://www.saucedemo.com/inventory.html.',
        ],
        createdAt: DEMO_TS,
        linkedSuiteId: CATALOG_SUITE_ID,
        linkedSuiteTitle: 'Product Catalog, Sorting & Detail Views',
        jiraId: 'SHOP-108',
        sourceType: 'ai-generated',
      },
    ],

    // =========================================================================
    // 5. AGENTIC EXECUTION — TEST PLANS & SPRINTS (2 Plans)
    // =========================================================================
    testPlans: [
      {
        id: 'TP-001',
        name: 'Sprint 18 — Storefront Core & Checkout Regression',
        sprintOrMilestone: 'Sprint 18 · v3.2.0 Release',
        createdBy: 'AI',
        objective:
          'Verify all P0/P1 authentication, product catalog sorting, shopping cart persistence, and two-step checkout flows against https://www.saucedemo.com.',
        scope:
          'Includes Authentication (TC-001..TC-004), Catalog & Search (TC-005..TC-007), and Cart & Checkout (TC-009..TC-012).',
        releaseTarget: 'v3.2.0',
        entryCriteria: [
          'QA environment https://www.saucedemo.com reachable with demo accounts active.',
          'Verified & Locked Playwright locators published in AI App Discovery.',
        ],
        exitCriteria: [
          '100% of P0 checkout and authentication test cases pass with zero open Critical defects.',
          'All healed selectors synced back to the single Locator Registry.',
        ],
        riskNotes: [
          'problem_user profile exposes broken product image thumbnails (BUG-001) and dropped Last Name input (BUG-002).',
        ],
        status: 'Active',
        testCaseRefs: [
          { suiteId: AUTH_SUITE_ID, testCaseId: 'TC-001' },
          { suiteId: AUTH_SUITE_ID, testCaseId: 'TC-002' },
          { suiteId: AUTH_SUITE_ID, testCaseId: 'TC-003' },
          { suiteId: AUTH_SUITE_ID, testCaseId: 'TC-004' },
          { suiteId: CATALOG_SUITE_ID, testCaseId: 'TC-005' },
          { suiteId: CATALOG_SUITE_ID, testCaseId: 'TC-006' },
          { suiteId: CATALOG_SUITE_ID, testCaseId: 'TC-007' },
          { suiteId: CHECKOUT_SUITE_ID, testCaseId: 'TC-009' },
          { suiteId: CHECKOUT_SUITE_ID, testCaseId: 'TC-010' },
          { suiteId: CHECKOUT_SUITE_ID, testCaseId: 'TC-011' },
          { suiteId: CHECKOUT_SUITE_ID, testCaseId: 'TC-012' },
        ],
        createdAt: DEMO_TS_EARLIER,
        updatedAt: DEMO_TS_RECENT,
      },
      {
        id: 'TP-002',
        name: 'Sprint 19 — Accessibility & Promo Readiness',
        sprintOrMilestone: 'Sprint 19 · v3.3.0 Preview',
        createdBy: 'Manual',
        objective:
          'Validate manual keyboard/screen-reader accessibility across product cards and prepare test coverage for upcoming promo code discounts (REQ-008).',
        scope: 'Catalog accessibility (TC-008) plus cart boundary checks (TC-011).',
        releaseTarget: 'v3.3.0',
        entryCriteria: ['Screen-reader QA checklist approved by Design & Accessibility leads.'],
        exitCriteria: ['Zero WCAG AA focus or label blockers on catalog and cart screens.'],
        status: 'Draft',
        testCaseRefs: [
          { suiteId: CATALOG_SUITE_ID, testCaseId: 'TC-008' },
          { suiteId: CHECKOUT_SUITE_ID, testCaseId: 'TC-011' },
        ],
        createdAt: DEMO_TS,
        updatedAt: DEMO_TS,
      },
    ],

    // =========================================================================
    // 6. AGENTIC EXECUTION — TEST CYCLES & MANUAL/HYBRID RUNS (2 Runs)
    // =========================================================================
    testRuns: [
      {
        id: 'TR-001',
        name: 'Cycle 1 — QA Storefront Smoke & Checkout',
        cycleName: 'Cycle 1 — P0/P1 Core Verification',
        sprintOrMilestone: 'Sprint 18 · v3.2.0 Release',
        planId: 'TP-001',
        executionMode: 'Hybrid',
        environment: 'QA',
        browser: 'Chromium',
        buildVersion: '3.2.0-rc1',
        assignee: 'QA Lead + AI Testing',
        status: 'Completed',
        linkedAutomationRunId: 'demo-auto-run-1',
        createdAt: DEMO_TS_EARLIER,
        updatedAt: DEMO_TS,
        entries: [
          {
            suiteId: AUTH_SUITE_ID,
            testCaseId: 'TC-001',
            status: 'Pass',
            executionSource: 'AI Playwright',
            durationMs: 1480,
            actualResult: 'standard_user logged in cleanly and rendered 6 products on /inventory.html.',
            defectId: '',
            notes: 'Verified via Playwright Chromium.',
            completedSteps: [0, 1, 2, 3],
            stepResults: {
              0: { status: 'Pass' },
              1: { status: 'Pass' },
              2: { status: 'Pass' },
              3: { status: 'Pass', actualResult: 'Redirected to /inventory.html with 6 SKUs.' },
            },
            automationLogs: [
              '[Playwright/Chromium] goto https://www.saucedemo.com/',
              '[Playwright/Chromium] fill [data-test="username"] -> standard_user',
              '[Playwright/Chromium] click [data-test="login-button"] -> /inventory.html (PASS)',
            ],
            executedAt: DEMO_TS,
          },
          {
            suiteId: AUTH_SUITE_ID,
            testCaseId: 'TC-002',
            status: 'Pass',
            executionSource: 'AI Playwright',
            durationMs: 920,
            actualResult: 'locked_out_user blocked with exact lockout banner text.',
            defectId: '',
            notes: '',
            completedSteps: [0, 1, 2],
            stepResults: {
              0: { status: 'Pass' },
              1: { status: 'Pass' },
              2: { status: 'Pass' },
            },
            executedAt: DEMO_TS,
          },
          {
            suiteId: CATALOG_SUITE_ID,
            testCaseId: 'TC-005',
            status: 'Pass',
            executionSource: 'AI Playwright',
            durationMs: 1120,
            actualResult: 'Price Low-to-High sorted strictly ascending ($7.99 to $49.99).',
            defectId: '',
            notes: '',
            completedSteps: [0, 1, 2],
            stepResults: {
              0: { status: 'Pass' },
              1: { status: 'Pass' },
              2: { status: 'Pass' },
            },
            executedAt: DEMO_TS,
          },
          {
            suiteId: CATALOG_SUITE_ID,
            testCaseId: 'TC-007',
            status: 'Fail',
            executionSource: 'AI Playwright',
            durationMs: 1640,
            actualResult:
              'All 6 product cards under problem_user rendered broken /static/media/sl-404.jpg image instead of SKU thumbnails.',
            defectId: 'BUG-001',
            linkedBugIds: ['BUG-001'],
            notes: 'Auto-drafted BUG-001 with DOM snapshot.',
            completedSteps: [0, 1],
            stepResults: {
              0: { status: 'Pass' },
              1: { status: 'Pass' },
              2: {
                status: 'Fail',
                actualResult: 'Expected 6 unique product image URLs; found 6 identical sl-404.jpg references.',
              },
            },
            automationLogs: [
              '[Playwright/Chromium] login problem_user -> /inventory.html',
              '[Playwright/Chromium] assert unique img[src] count === 6 (FAIL: got 1 -> sl-404.jpg)',
            ],
            executedAt: DEMO_TS,
          },
          {
            suiteId: CHECKOUT_SUITE_ID,
            testCaseId: 'TC-009',
            status: 'Pass',
            executionSource: 'AI Playwright',
            durationMs: 2490,
            actualResult:
              'Checkout completed: Item total $39.98 + Tax $3.20 = $43.18; confirmation header rendered.',
            defectId: '',
            notes: 'Self-healed legacy checkout button selector to [data-test="checkout"].',
            healedSelectorNote:
              'Auto-healed button.btn_action.checkout_button → [data-test="checkout"] (synced to Locator Registry)',
            completedSteps: [0, 1, 2, 3],
            stepResults: {
              0: { status: 'Pass' },
              1: { status: 'Pass' },
              2: { status: 'Pass' },
              3: { status: 'Pass' },
            },
            executedAt: DEMO_TS,
          },
          {
            suiteId: CHECKOUT_SUITE_ID,
            testCaseId: 'TC-010',
            status: 'Pass',
            executionSource: 'Manual',
            durationMs: 18000,
            actualResult: 'Blank postal code correctly prevented step 2 and showed inline error.',
            defectId: '',
            notes: 'Manual exploratory confirmation.',
            completedSteps: [0, 1, 2],
            stepResults: {
              0: { status: 'Pass' },
              1: { status: 'Pass' },
              2: { status: 'Pass' },
            },
            executedAt: DEMO_TS,
          },
        ],
      },
      {
        id: 'TR-002',
        name: 'Cycle 2 — Staging Pre-Release Regression',
        cycleName: 'Cycle 2 — Cross-Browser & Edge Cases',
        sprintOrMilestone: 'Sprint 18 · v3.2.0 Release',
        planId: 'TP-001',
        executionMode: 'Hybrid',
        environment: 'Staging',
        browser: 'Firefox',
        buildVersion: '3.2.0-rc2',
        assignee: 'Senior QA Engineer',
        status: 'In Progress',
        createdAt: DEMO_TS,
        updatedAt: DEMO_TS_RECENT,
        entries: [
          {
            suiteId: AUTH_SUITE_ID,
            testCaseId: 'TC-003',
            status: 'Pass',
            executionSource: 'AI Playwright',
            durationMs: 980,
            actualResult: 'Required field validations matched spec for empty username and password.',
            defectId: '',
            notes: '',
            completedSteps: [0, 1],
            stepResults: { 0: { status: 'Pass' }, 1: { status: 'Pass' } },
            executedAt: DEMO_TS_RECENT,
          },
          {
            suiteId: AUTH_SUITE_ID,
            testCaseId: 'TC-004',
            status: 'Pass',
            executionSource: 'Manual',
            actualResult: 'Direct unauthenticated visit redirected to /; SQLi input safely rejected.',
            defectId: '',
            notes: '',
            completedSteps: [0, 1],
            stepResults: { 0: { status: 'Pass' }, 1: { status: 'Pass' } },
            executedAt: DEMO_TS_RECENT,
          },
          {
            suiteId: CHECKOUT_SUITE_ID,
            testCaseId: 'TC-009',
            status: 'Fail',
            executionSource: 'Manual',
            actualResult:
              'When testing under problem_user, typing into Last Name overwrites First Name and fails with "Error: Last Name is required".',
            defectId: 'BUG-002',
            linkedBugIds: ['BUG-002'],
            notes: 'Reproduced consistently on Firefox 132 & Chromium.',
            completedSteps: [0, 1],
            stepResults: {
              0: { status: 'Pass' },
              1: { status: 'Pass' },
              2: {
                status: 'Fail',
                actualResult: 'Last Name field fails to retain input under problem_user profile.',
              },
            },
            executedAt: DEMO_TS_RECENT,
          },
          {
            suiteId: CHECKOUT_SUITE_ID,
            testCaseId: 'TC-011',
            status: 'Pass',
            executionSource: 'AI Playwright',
            durationMs: 1340,
            actualResult: 'Cart persisted across reload and cleared badge on item removal.',
            defectId: '',
            notes: '',
            completedSteps: [0, 1, 2],
            stepResults: { 0: { status: 'Pass' }, 1: { status: 'Pass' }, 2: { status: 'Pass' } },
            executedAt: DEMO_TS_RECENT,
          },
          {
            suiteId: CHECKOUT_SUITE_ID,
            testCaseId: 'TC-012',
            status: 'Not Run',
            actualResult: '',
            defectId: '',
            notes: '',
            completedSteps: [],
          },
        ],
      },
    ],

    // =========================================================================
    // 7. QA REPORTING — RELEASE BRIEF
    // =========================================================================
    releaseBrief: {
      verdict: 'Conditional Go',
      headline: 'Core standard_user shopping & checkout flows pass; 2 profile-scoped defects open',
      executiveSummary:
        'Across Cycle 1 (QA) and Cycle 2 (Staging), 8 of 10 executed test cases passed (80% pass rate), including all standard_user authentication, sorting, cart persistence, and 8% tax checkout calculations. Two defects remain open under the problem_user edge profile (BUG-001 broken catalog thumbnails and BUG-002 checkout Last Name field binding).',
      keyHighlights: [
        'All P0 standard_user login, lockout, and end-to-end checkout flows passed on Chromium & Firefox.',
        'Closed-loop Self-Healing upgraded legacy checkout selector to [data-test="checkout"] across both Automation Studio and the AI App Discovery Locator Registry.',
        '20 Playwright locators mapped across 6 storefront routes (12 Locked, 5 Verified).',
      ],
      releaseRisks: [
        'BUG-002 (Critical): Checkout Step 1 Last Name input fails to bind for problem_user sessions.',
        'BUG-001 (High): All 6 inventory thumbnails serve sl-404.jpg under problem_user.',
        'REQ-008 (Promo Code Discounts) has 0 linked test cases yet — targeted for Sprint 19.',
      ],
      recommendedActions: [
        'Fix Last Name state binding on /checkout-step-one.html and re-run Cycle 2 before GA sign-off.',
        'Apply the pending Self-Healing patch for [data-test="shopping-cart-badge"] in Automation Studio.',
        'Generate test cases for REQ-008 from AI App Discovery / Requirements when Promo UI merges.',
      ],
      scopeLabel: 'Sprint 18 · v3.2.0 Release (QA + Staging)',
      generatedAt: DEMO_TS_RECENT,
    },

    // =========================================================================
    // 8. BUG REPORTING (2 Bugs: 1 AI-Drafted with Evidence + 1 Manual QA)
    // =========================================================================
    bugs: [
      {
        id: 'BUG-001',
        title: 'Product catalog renders broken placeholder image (sl-404.jpg) for all 6 SKUs under problem_user',
        summary:
          'When authenticated as problem_user on https://www.saucedemo.com/inventory.html, every product card loads the identical broken placeholder image instead of its SKU thumbnail.',
        severity: 'High',
        priority: 'P1',
        status: 'Open',
        executionSource: 'AI Playwright',
        environment: 'QA',
        buildVersion: '3.2.0-rc1',
        runId: 'TR-001',
        runName: 'Cycle 1 — QA Storefront Smoke & Checkout',
        suiteId: CATALOG_SUITE_ID,
        suiteTitle: 'Product Catalog, Sorting & Detail Views',
        testCaseId: 'TC-007',
        testCaseTitle: 'Verify each catalog SKU renders a unique, valid product image (catches problem_user defect)',
        failedStepIndex: 2,
        failedStepText: 'Assert no image uses sl-404.jpg and all 6 SKUs have distinct image URLs',
        stepsToReproduce: [
          'Navigate to https://www.saucedemo.com/',
          'Sign in with username "problem_user" and password "secret_sauce"',
          'Inspect the 6 product card thumbnails on /inventory.html',
        ],
        expectedResult: 'Each of the 6 catalog items renders its own distinct product image.',
        actualResult: 'All 6 cards display /static/media/sl-404.168b1cce.jpg.',
        suspectedRootCause:
          'Image asset resolver short-circuits to the 404 fallback path when user feature flag "problem_user" is enabled.',
        playwrightTrace:
          'AssertionError: Expected 6 unique product image URLs on /inventory.html, received 1 ("/static/media/sl-404.168b1cce.jpg") across 6 [data-test="inventory-item"] elements.',
        requirementIds: ['REQ-004'],
        assignee: 'Storefront Frontend Team',
        occurrenceCount: 2,
        userEdited: false,
        evidenceHistory: [
          {
            id: 'ev-demo-1',
            runId: 'TR-001',
            runName: 'Cycle 1 — QA Storefront Smoke & Checkout',
            environment: 'QA',
            buildVersion: '3.2.0-rc1',
            failedStepIndex: 2,
            failedStepText: 'Assert no image uses sl-404.jpg and all 6 SKUs have distinct image URLs',
            expectedResult: '6 distinct product image src attributes',
            actualResult: '6/6 images pointed to /static/media/sl-404.168b1cce.jpg',
            errorMessage: 'expect(uniqueSrcCount).toBe(6) // received: 1',
            playwrightTrace:
              'at tests/catalog-media.spec.ts:28:32 — locator("[data-test=\'inventory-item\'] img")',
            domSnippet:
              '<img alt="Sauce Labs Backpack" class="inventory_item_img" src="/static/media/sl-404.168b1cce.jpg">',
            capturedAt: DEMO_TS,
          },
        ],
        createdAt: DEMO_TS,
        updatedAt: DEMO_TS,
      },
      {
        id: 'BUG-002',
        title: 'Checkout Step 1 drops Last Name value and blocks order continuation for problem_user',
        summary:
          'Typing into the Last Name input on /checkout-step-one.html overwrites the First Name field instead of updating Last Name, making it impossible to proceed past shipping validation.',
        severity: 'Critical',
        priority: 'P0',
        status: 'In Progress',
        executionSource: 'Manual',
        environment: 'Staging',
        buildVersion: '3.2.0-rc2',
        runId: 'TR-002',
        runName: 'Cycle 2 — Staging Pre-Release Regression',
        suiteId: CHECKOUT_SUITE_ID,
        suiteTitle: 'Shopping Cart & Two-Step Checkout',
        testCaseId: 'TC-009',
        testCaseTitle: 'Verify end-to-end checkout of Backpack ($29.99) + Bike Light ($9.99) with 8% tax calculation',
        failedStepIndex: 2,
        failedStepText: 'Fill First Name, Last Name, and Postal Code and click Continue',
        stepsToReproduce: [
          'Log in as problem_user on https://www.saucedemo.com/',
          'Add Sauce Labs Backpack to cart and click Checkout on /cart.html',
          'Enter "Alex" in First Name, "Rivera" in Last Name, and "94107" in Postal Code',
          'Click Continue ([data-test="continue"])',
        ],
        expectedResult:
          'All three shipping fields retain their values and navigation advances to /checkout-step-two.html.',
        actualResult:
          'Last Name remains empty while First Name is overwritten with "Rivera"; clicking Continue displays "Error: Last Name is required".',
        suspectedRootCause:
          'onChange handler for [data-test="lastName"] updates firstName state variable instead of lastName.',
        requirementIds: ['REQ-005', 'REQ-006'],
        assignee: 'Checkout Engineering',
        occurrenceCount: 1,
        userEdited: true,
        userEditedAt: DEMO_TS_RECENT,
        createdAt: DEMO_TS_RECENT,
        updatedAt: DEMO_TS_RECENT,
      },
    ],

    // =========================================================================
    // 9. AUTOMATION STUDIO (Vendor-Agnostic Playwright POM Files, Recorded Flows,
    //    Automated Runs, Environments, and Self-Healing Events)
    // =========================================================================
    automationWorkspace: {
      framework: 'playwright-ts',
      architecture: 'pom',
      localProjectPath: '~/qa-automation/saucedemo-playwright-pom',
      lastSyncedAt: DEMO_TS_RECENT,
      syncMethod: 'bundle-export',
      autoSelfHeal: true,
      activeEnvironmentId: 'demo-env-qa',
      updatedAt: DEMO_TS_RECENT,
      environments: [
        {
          id: 'demo-env-qa',
          name: 'QA',
          baseUrl: 'https://www.saucedemo.com',
          apiBaseUrl: 'https://www.saucedemo.com',
          browser: 'Chromium',
          viewport: '1440x900',
          headless: true,
          safeMode: false,
          configuredAtProjectLevel: true,
          notes: 'Public SauceDemo QA storefront (standard_user / secret_sauce)',
        },
        {
          id: 'demo-env-dev',
          name: 'Dev',
          baseUrl: 'https://www.saucedemo.com',
          apiBaseUrl: 'https://www.saucedemo.com',
          browser: 'Chromium',
          viewport: '1440x900',
          headless: false,
          safeMode: false,
          configuredAtProjectLevel: true,
          notes: 'Headed local debugging profile for SauceDemo',
        },
        {
          id: 'demo-env-live',
          name: 'Live',
          baseUrl: 'https://www.saucedemo.com',
          apiBaseUrl: 'https://www.saucedemo.com',
          browser: 'WebKit',
          viewport: '1440x900',
          headless: true,
          safeMode: true,
          configuredAtProjectLevel: true,
          notes: 'Safe-mode read-only smoke verification',
        },
      ],
      files: [
        {
          path: 'playwright.config.ts',
          moduleName: 'Core Framework',
          kind: 'config',
          language: 'typescript',
          linkedTestCaseIds: [],
          updatedAt: DEMO_TS,
          content: `import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  retries: process.env.CI ? 2 : 0,
  reporter: [['html', { open: 'never' }], ['list']],
  use: {
    baseURL: process.env.BASE_URL ?? 'https://www.saucedemo.com',
    testIdAttribute: 'data-test',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
`,
        },
        {
          path: 'package.json',
          moduleName: 'Core Framework',
          kind: 'config',
          language: 'json',
          linkedTestCaseIds: [],
          updatedAt: DEMO_TS,
          content: JSON.stringify(
            {
              name: 'saucedemo-playwright-pom',
              version: '3.2.0',
              private: true,
              scripts: {
                test: 'playwright test',
                'test:headed': 'playwright test --headed',
                'test:checkout': 'playwright test tests/e2e-checkout.spec.ts',
                report: 'playwright show-report',
              },
              devDependencies: {
                '@playwright/test': '^1.50.0',
                '@types/node': '^22.10.0',
                typescript: '^5.7.0',
              },
            },
            null,
            2,
          ),
        },
        {
          path: 'tsconfig.json',
          moduleName: 'Core Framework',
          kind: 'config',
          language: 'json',
          linkedTestCaseIds: [],
          updatedAt: DEMO_TS,
          content: JSON.stringify(
            {
              compilerOptions: {
                target: 'ES2022',
                module: 'ESNext',
                moduleResolution: 'Bundler',
                strict: true,
                esModuleInterop: true,
                skipLibCheck: true,
                noEmit: true,
              },
              include: ['pages/**/*.ts', 'fixtures/**/*.ts', 'data/**/*.ts', 'tests/**/*.ts'],
            },
            null,
            2,
          ),
        },
        {
          path: 'README.md',
          moduleName: 'Core Framework',
          kind: 'readme',
          language: 'markdown',
          linkedTestCaseIds: [],
          updatedAt: DEMO_TS,
          content: `# SauceDemo E-Commerce — Vendor-Agnostic Playwright POM

Standard \`@playwright/test\` TypeScript test suite targeting \`https://www.saucedemo.com\`.
Zero proprietary runtime dependencies — run locally or in any CI pipeline:

\`\`\`bash
npm install
npx playwright install
npx playwright test
\`\`\`

## Structure
- \`pages/\` — Page Object Models built from verified & locked AI App Discovery locators
- \`fixtures/\` — Reusable authenticated storefront Playwright fixtures
- \`data/\` — Typed test data factories (accounts, SKUs, shipping addresses)
- \`tests/\` — Executable end-to-end & negative specs mapped to REQ-001..REQ-007
`,
        },
        {
          path: 'pages/login.page.ts',
          moduleName: 'Authentication',
          kind: 'page-object',
          language: 'typescript',
          linkedTestCaseIds: ['TC-001', 'TC-002', 'TC-003', 'TC-004'],
          updatedAt: DEMO_TS,
          content: `import { expect, type Locator, type Page } from '@playwright/test';

export class LoginPage {
  readonly page: Page;
  readonly usernameInput: Locator;
  readonly passwordInput: Locator;
  readonly loginButton: Locator;
  readonly errorBanner: Locator;

  constructor(page: Page) {
    this.page = page;
    this.usernameInput = page.locator('[data-test="username"]');
    this.passwordInput = page.locator('[data-test="password"]');
    this.loginButton = page.locator('[data-test="login-button"]');
    this.errorBanner = page.locator('[data-test="error"]');
  }

  async goto() {
    await this.page.goto('/');
  }

  async signIn(username: string, password: string) {
    await this.usernameInput.fill(username);
    await this.passwordInput.fill(password);
    await this.loginButton.click();
  }

  async expectErrorMessage(expectedSubstring: string) {
    await expect(this.errorBanner).toBeVisible();
    await expect(this.errorBanner).toContainText(expectedSubstring);
  }
}
`,
        },
        {
          path: 'pages/inventory.page.ts',
          moduleName: 'Catalog & Search',
          kind: 'page-object',
          language: 'typescript',
          linkedTestCaseIds: ['TC-005', 'TC-006', 'TC-007', 'TC-011'],
          updatedAt: DEMO_TS,
          content: `import { expect, type Locator, type Page } from '@playwright/test';

export class InventoryPage {
  readonly page: Page;
  readonly sortDropdown: Locator;
  readonly itemCards: Locator;
  readonly itemPrices: Locator;
  readonly cartLink: Locator;
  readonly cartBadge: Locator;

  constructor(page: Page) {
    this.page = page;
    this.sortDropdown = page.locator('[data-test="product-sort-container"]');
    this.itemCards = page.locator('[data-test="inventory-item"]');
    this.itemPrices = page.locator('[data-test="inventory-item-price"]');
    this.cartLink = page.locator('[data-test="shopping-cart-link"]');
    this.cartBadge = page.locator('.shopping_cart_badge');
  }

  async sortBy(option: 'az' | 'za' | 'lohi' | 'hilo') {
    await this.sortDropdown.selectOption(option);
  }

  async addSkuToCart(skuSlug: string) {
    await this.page.locator(\`[data-test="add-to-cart-\${skuSlug}"]\`).click();
  }

  async openCart() {
    await this.cartLink.click();
    await expect(this.page).toHaveURL(/\\/cart\\.html/);
  }
}
`,
        },
        {
          path: 'pages/checkout.page.ts',
          moduleName: 'Cart & Checkout',
          kind: 'page-object',
          language: 'typescript',
          linkedTestCaseIds: ['TC-009', 'TC-010', 'TC-012'],
          updatedAt: DEMO_TS_RECENT,
          content: `import { expect, type Locator, type Page } from '@playwright/test';

export interface ShippingDetails {
  firstName: string;
  lastName: string;
  postalCode: string;
}

export class CheckoutPage {
  readonly page: Page;
  readonly checkoutButton: Locator;
  readonly firstNameInput: Locator;
  readonly lastNameInput: Locator;
  readonly postalCodeInput: Locator;
  readonly continueButton: Locator;
  readonly subtotalLabel: Locator;
  readonly taxLabel: Locator;
  readonly totalLabel: Locator;
  readonly finishButton: Locator;
  readonly completeHeader: Locator;
  readonly errorBanner: Locator;

  constructor(page: Page) {
    this.page = page;
    this.checkoutButton = page.locator('[data-test="checkout"]');
    this.firstNameInput = page.locator('[data-test="firstName"]');
    this.lastNameInput = page.locator('[data-test="lastName"]');
    this.postalCodeInput = page.locator('[data-test="postalCode"]');
    this.continueButton = page.locator('[data-test="continue"]');
    this.subtotalLabel = page.locator('[data-test="subtotal-label"]');
    this.taxLabel = page.locator('[data-test="tax-label"]');
    this.totalLabel = page.locator('[data-test="total-label"]');
    this.finishButton = page.locator('[data-test="finish"]');
    this.completeHeader = page.locator('[data-test="complete-header"]');
    this.errorBanner = page.locator('[data-test="error"]');
  }

  async beginCheckout() {
    await this.checkoutButton.click();
    await expect(this.page).toHaveURL(/\\/checkout-step-one\\.html/);
  }

  async submitShipping(details: ShippingDetails) {
    if (details.firstName) await this.firstNameInput.fill(details.firstName);
    if (details.lastName) await this.lastNameInput.fill(details.lastName);
    if (details.postalCode) await this.postalCodeInput.fill(details.postalCode);
    await this.continueButton.click();
  }

  async finishOrder() {
    await this.finishButton.click();
    await expect(this.completeHeader).toHaveText('Thank you for your order!');
  }
}
`,
        },
        {
          path: 'data/saucedemo.factory.ts',
          moduleName: 'Cart & Checkout',
          kind: 'fixture',
          language: 'typescript',
          linkedTestCaseIds: ['TC-001', 'TC-002', 'TC-009', 'TC-010'],
          updatedAt: DEMO_TS,
          content: `import type { ShippingDetails } from '../pages/checkout.page';

export const SAUCEDEMO_ACCOUNTS = {
  standard: { username: 'standard_user', password: 'secret_sauce' },
  lockedOut: { username: 'locked_out_user', password: 'secret_sauce' },
  problem: { username: 'problem_user', password: 'secret_sauce' },
} as const;

export function buildShippingDetails(
  overrides: Partial<ShippingDetails> = {},
): ShippingDetails {
  return {
    firstName: 'Alex',
    lastName: 'Rivera',
    postalCode: '94107',
    ...overrides,
  };
}
`,
        },
        {
          path: 'fixtures/storefront.fixture.ts',
          moduleName: 'Core Framework',
          kind: 'fixture',
          language: 'typescript',
          linkedTestCaseIds: ['TC-001', 'TC-005', 'TC-009'],
          updatedAt: DEMO_TS,
          content: `import { test as base, expect } from '@playwright/test';
import { LoginPage } from '../pages/login.page';
import { InventoryPage } from '../pages/inventory.page';
import { CheckoutPage } from '../pages/checkout.page';
import { SAUCEDEMO_ACCOUNTS } from '../data/saucedemo.factory';

interface StorefrontFixtures {
  loginPage: LoginPage;
  inventoryPage: InventoryPage;
  checkoutPage: CheckoutPage;
  authenticatedInventory: InventoryPage;
}

export const test = base.extend<StorefrontFixtures>({
  loginPage: async ({ page }, use) => {
    await use(new LoginPage(page));
  },
  inventoryPage: async ({ page }, use) => {
    await use(new InventoryPage(page));
  },
  checkoutPage: async ({ page }, use) => {
    await use(new CheckoutPage(page));
  },
  authenticatedInventory: async ({ page }, use) => {
    const login = new LoginPage(page);
    await login.goto();
    await login.signIn(SAUCEDEMO_ACCOUNTS.standard.username, SAUCEDEMO_ACCOUNTS.standard.password);
    await expect(page).toHaveURL(/\\/inventory\\.html/);
    await use(new InventoryPage(page));
  },
});

export { expect };
`,
        },
        {
          path: 'tests/auth-security.spec.ts',
          moduleName: 'Authentication',
          kind: 'spec',
          language: 'typescript',
          linkedTestCaseIds: ['TC-001', 'TC-002', 'TC-003'],
          updatedAt: DEMO_TS,
          content: `import { test, expect } from '../fixtures/storefront.fixture';
import { SAUCEDEMO_ACCOUNTS } from '../data/saucedemo.factory';

test.describe('Authentication & Session Guardrails (REQ-001, REQ-002)', () => {
  test('TC-001: standard_user signs in and sees 6 catalog items', async ({ loginPage, inventoryPage }) => {
    await loginPage.goto();
    await loginPage.signIn(SAUCEDEMO_ACCOUNTS.standard.username, SAUCEDEMO_ACCOUNTS.standard.password);
    await expect(inventoryPage.itemCards).toHaveCount(6);
  });

  test('TC-002: locked_out_user sees explicit lockout banner', async ({ loginPage }) => {
    await loginPage.goto();
    await loginPage.signIn(SAUCEDEMO_ACCOUNTS.lockedOut.username, SAUCEDEMO_ACCOUNTS.lockedOut.password);
    await loginPage.expectErrorMessage('Sorry, this user has been locked out.');
  });

  test('TC-003: empty credentials trigger required validation', async ({ loginPage }) => {
    await loginPage.goto();
    await loginPage.loginButton.click();
    await loginPage.expectErrorMessage('Username is required');
  });
});
`,
        },
        {
          path: 'tests/e2e-checkout.spec.ts',
          moduleName: 'Cart & Checkout',
          kind: 'spec',
          language: 'typescript',
          linkedTestCaseIds: ['TC-005', 'TC-009', 'TC-010', 'TC-011'],
          updatedAt: DEMO_TS_RECENT,
          content: `import { test, expect } from '../fixtures/storefront.fixture';
import { buildShippingDetails } from '../data/saucedemo.factory';

test.describe('Catalog, Cart & Two-Step Checkout (REQ-003, REQ-005, REQ-006)', () => {
  test('TC-005: sort products low-to-high orders $7.99 first', async ({ authenticatedInventory }) => {
    await authenticatedInventory.sortBy('lohi');
    await expect(authenticatedInventory.itemPrices.first()).toHaveText('$7.99');
    await expect(authenticatedInventory.itemPrices.last()).toHaveText('$49.99');
  });

  test('TC-009: end-to-end Backpack + Bike Light checkout verifies 8% tax', async ({
    authenticatedInventory,
    checkoutPage,
  }) => {
    await authenticatedInventory.addSkuToCart('sauce-labs-backpack');
    await authenticatedInventory.addSkuToCart('sauce-labs-bike-light');
    await expect(authenticatedInventory.cartBadge).toHaveText('2');
    await authenticatedInventory.openCart();

    await checkoutPage.beginCheckout();
    await checkoutPage.submitShipping(buildShippingDetails());

    await expect(checkoutPage.subtotalLabel).toContainText('$39.98');
    await expect(checkoutPage.taxLabel).toContainText('$3.20');
    await expect(checkoutPage.totalLabel).toContainText('$43.18');
    await checkoutPage.finishOrder();
  });

  test('TC-010: missing postal code shows validation error', async ({
    authenticatedInventory,
    checkoutPage,
  }) => {
    await authenticatedInventory.addSkuToCart('sauce-labs-backpack');
    await authenticatedInventory.openCart();
    await checkoutPage.beginCheckout();
    await checkoutPage.submitShipping(buildShippingDetails({ postalCode: '' }));
    await expect(checkoutPage.errorBanner).toContainText('Postal Code is required');
  });
});
`,
        },
      ],
      recordedFlows: [
        {
          id: 'demo-rec-checkout',
          name: 'End-to-End Backpack Checkout Flow',
          environmentName: 'QA',
          startUrl: 'https://www.saucedemo.com',
          linkedSuiteId: CHECKOUT_SUITE_ID,
          linkedTestCaseId: 'TC-009',
          jiraId: 'SHOP-115',
          explorationGoal: 'Record standard_user login, add Backpack to cart, and complete checkout.',
          createdAt: DEMO_TS_EARLIER,
          updatedAt: DEMO_TS,
          steps: [
            {
              id: 'rec-s1',
              action: 'navigate',
              targetLabel: 'Swag Labs Login Page',
              selector: 'https://www.saucedemo.com/',
              fallbackSelectors: [],
              expectedOutcome: 'Login form visible',
              timestamp: DEMO_TS_EARLIER,
            },
            {
              id: 'rec-s2',
              action: 'fill',
              targetLabel: 'Username Input',
              selector: '[data-test="username"]',
              fallbackSelectors: ['#user-name'],
              value: 'standard_user',
              expectedOutcome: 'Username entered',
              timestamp: DEMO_TS_EARLIER,
            },
            {
              id: 'rec-s3',
              action: 'fill',
              targetLabel: 'Password Input',
              selector: '[data-test="password"]',
              fallbackSelectors: ['#password'],
              value: 'secret_sauce',
              expectedOutcome: 'Password entered',
              timestamp: DEMO_TS_EARLIER,
            },
            {
              id: 'rec-s4',
              action: 'click',
              targetLabel: 'Login Button',
              selector: '[data-test="login-button"]',
              fallbackSelectors: ['#login-button'],
              expectedOutcome: 'Redirected to /inventory.html',
              timestamp: DEMO_TS_EARLIER,
            },
            {
              id: 'rec-s5',
              action: 'click',
              targetLabel: 'Add Sauce Labs Backpack',
              selector: '[data-test="add-to-cart-sauce-labs-backpack"]',
              fallbackSelectors: ['#add-to-cart-sauce-labs-backpack'],
              expectedOutcome: 'Cart badge shows 1',
              timestamp: DEMO_TS_EARLIER,
            },
            {
              id: 'rec-s6',
              action: 'click',
              targetLabel: 'Shopping Cart Link',
              selector: '[data-test="shopping-cart-link"]',
              fallbackSelectors: ['a.shopping_cart_link'],
              expectedOutcome: 'Opens /cart.html with Backpack listed',
              timestamp: DEMO_TS_EARLIER,
            },
            {
              id: 'rec-s7',
              action: 'click',
              targetLabel: 'Proceed to Checkout Button',
              selector: '[data-test="checkout"]',
              fallbackSelectors: ['#checkout'],
              expectedOutcome: 'Opens /checkout-step-one.html',
              timestamp: DEMO_TS_EARLIER,
            },
          ],
        },
        {
          id: 'demo-rec-locked',
          name: 'Locked-Out User Rejection Flow',
          environmentName: 'QA',
          startUrl: 'https://www.saucedemo.com',
          linkedSuiteId: AUTH_SUITE_ID,
          linkedTestCaseId: 'TC-002',
          jiraId: 'SHOP-102',
          explorationGoal: 'Verify locked_out_user sees an error banner and cannot enter catalog.',
          createdAt: DEMO_TS,
          updatedAt: DEMO_TS,
          steps: [
            {
              id: 'rec-l1',
              action: 'fill',
              targetLabel: 'Username Input',
              selector: '[data-test="username"]',
              fallbackSelectors: ['#user-name'],
              value: 'locked_out_user',
              expectedOutcome: 'Locked account entered',
              timestamp: DEMO_TS,
            },
            {
              id: 'rec-l2',
              action: 'fill',
              targetLabel: 'Password Input',
              selector: '[data-test="password"]',
              fallbackSelectors: ['#password'],
              value: 'secret_sauce',
              expectedOutcome: 'Password entered',
              timestamp: DEMO_TS,
            },
            {
              id: 'rec-l3',
              action: 'click',
              targetLabel: 'Login Button',
              selector: '[data-test="login-button"]',
              fallbackSelectors: ['#login-button'],
              expectedOutcome: 'Login rejected',
              timestamp: DEMO_TS,
            },
            {
              id: 'rec-l4',
              action: 'assert-text',
              targetLabel: 'Login Error Banner',
              selector: '[data-test="error"]',
              fallbackSelectors: ['h3[data-test="error"]'],
              value: 'Sorry, this user has been locked out.',
              expectedOutcome: 'Lockout banner visible',
              timestamp: DEMO_TS,
            },
          ],
        },
      ],
      runs: [
        {
          id: 'demo-auto-run-1',
          name: 'QA Chromium Storefront E2E Suite (v3.2.0)',
          framework: 'playwright-ts',
          environmentName: 'QA',
          baseUrl: 'https://www.saucedemo.com',
          browser: 'Chromium',
          viewport: '1440x900',
          headless: true,
          buildVersion: '3.2.0-rc1',
          triggeredBy: 'QA Lead',
          selfHealingEnabled: true,
          startedAt: DEMO_TS,
          completedAt: DEMO_TS,
          totalDurationMs: 7650,
          passed: 4,
          failed: 1,
          healed: 1,
          skipped: 0,
          results: [
            {
              testCaseId: 'TC-001',
              title: 'Verify standard_user logs in successfully and lands on Products catalog',
              moduleName: 'Authentication',
              filePath: 'tests/auth-security.spec.ts',
              status: 'Pass',
              durationMs: 1480,
              logs: [
                'goto https://www.saucedemo.com/ (210ms)',
                'fill [data-test="username"] = standard_user',
                'click [data-test="login-button"]',
                'expect(inventoryPage.itemCards).toHaveCount(6) -> PASS',
              ],
            },
            {
              testCaseId: 'TC-002',
              title: 'Verify locked_out_user is blocked with explicit lockout error message',
              moduleName: 'Authentication',
              filePath: 'tests/auth-security.spec.ts',
              status: 'Pass',
              durationMs: 920,
              logs: [
                'fill [data-test="username"] = locked_out_user',
                'expect([data-test="error"]).toContainText("locked out") -> PASS',
              ],
            },
            {
              testCaseId: 'TC-005',
              title: 'Verify sorting products by Price (low to high) orders $7.99 first and $49.99 last',
              moduleName: 'Catalog & Search',
              filePath: 'tests/e2e-checkout.spec.ts',
              status: 'Pass',
              durationMs: 1120,
              logs: [
                'selectOption [data-test="product-sort-container"] -> lohi',
                'expect(firstPrice).toHaveText("$7.99") -> PASS',
              ],
            },
            {
              testCaseId: 'TC-007',
              title: 'Verify each catalog SKU renders a unique, valid product image',
              moduleName: 'Catalog & Search',
              filePath: 'tests/e2e-checkout.spec.ts',
              status: 'Fail',
              durationMs: 1640,
              errorMessage:
                'Expected 6 distinct SKU image URLs; received 1 ("/static/media/sl-404.168b1cce.jpg") for problem_user.',
              logs: [
                'login problem_user -> /inventory.html',
                'FAIL: 6/6 img tags point to sl-404.jpg -> linked BUG-001',
              ],
            },
            {
              testCaseId: 'TC-009',
              title: 'Verify end-to-end checkout of Backpack + Bike Light with 8% tax',
              moduleName: 'Cart & Checkout',
              filePath: 'tests/e2e-checkout.spec.ts',
              status: 'Healed',
              durationMs: 2490,
              healedEventId: 'demo-heal-checkout-btn',
              logs: [
                'WARN: Legacy selector button.btn_action.checkout_button timed out; self-healed to [data-test="checkout"]',
                'assert Subtotal $39.98 + Tax $3.20 = Total $43.18 -> PASS',
                'assert [data-test="complete-header"] -> "Thank you for your order!" (PASS)',
              ],
            },
          ],
        },
        {
          id: 'demo-auto-run-2',
          name: 'Live Safe-Mode WebKit Smoke (v3.2.0)',
          framework: 'playwright-ts',
          environmentName: 'Live',
          baseUrl: 'https://www.saucedemo.com',
          browser: 'WebKit',
          viewport: '1440x900',
          headless: true,
          buildVersion: '3.2.0-rc2',
          triggeredBy: 'CI Pipeline',
          selfHealingEnabled: true,
          startedAt: DEMO_TS_RECENT,
          completedAt: DEMO_TS_RECENT,
          totalDurationMs: 2610,
          passed: 2,
          failed: 0,
          healed: 0,
          skipped: 1,
          results: [
            {
              testCaseId: 'TC-001',
              title: 'Verify standard_user logs in successfully and lands on Products catalog',
              moduleName: 'Authentication',
              filePath: 'tests/auth-security.spec.ts',
              status: 'Pass',
              durationMs: 1410,
              logs: ['WebKit login + 6 inventory items verified -> PASS'],
            },
            {
              testCaseId: 'TC-005',
              title: 'Verify sorting products by Price (low to high)',
              moduleName: 'Catalog & Search',
              filePath: 'tests/e2e-checkout.spec.ts',
              status: 'Pass',
              durationMs: 1200,
              logs: ['WebKit sort lohi verified ($7.99 -> $49.99) -> PASS'],
            },
            {
              testCaseId: 'TC-009',
              title: 'Verify end-to-end checkout submission (skipped in Live Safe Mode)',
              moduleName: 'Cart & Checkout',
              filePath: 'tests/e2e-checkout.spec.ts',
              status: 'Skipped',
              durationMs: 0,
              logs: ['Skipped write-mutation step because Live Safe Mode is active.'],
            },
          ],
        },
      ],
      healEvents: [
        {
          id: 'demo-heal-cart-badge',
          runId: 'demo-auto-run-1',
          testCaseId: 'TC-009',
          filePath: 'pages/inventory.page.ts',
          stepDescription: 'Verify shopping cart badge displays item count "2" after adding Backpack & Bike Light',
          brokenSelector: '.shopping_cart_badge',
          healedSelector: '[data-test="shopping-cart-badge"]',
          fallbackSelectors: ['span[data-test="shopping-cart-badge"]', '.shopping_cart_link span'],
          confidence: 98,
          rootCause:
            'Brittle CSS class selector ".shopping_cart_badge" can be replaced with the stable data-test attribute exposed in SauceDemo DOM. Click Apply to patch pages/inventory.page.ts AND auto-sync the AI App Discovery Locator Registry.',
          domSnippet: '<span class="shopping_cart_badge" data-test="shopping-cart-badge">2</span>',
          status: 'Pending',
          createdAt: DEMO_TS_RECENT,
        },
        {
          id: 'demo-heal-checkout-btn',
          runId: 'demo-auto-run-1',
          testCaseId: 'TC-009',
          filePath: 'pages/checkout.page.ts',
          stepDescription: 'Click Checkout CTA on /cart.html to begin Checkout Step 1',
          brokenSelector: 'button.btn_action.checkout_button',
          healedSelector: '[data-test="checkout"]',
          fallbackSelectors: ['#checkout', 'getByRole("button", { name: "Checkout" })'],
          confidence: 99,
          rootCause:
            'Upgraded legacy class-chain button selector to stable [data-test="checkout"] attribute and wrote back to Locator Registry.',
          domSnippet: '<button class="btn btn_action btn_medium checkout_button" data-test="checkout" id="checkout">Checkout</button>',
          status: 'Applied',
          createdAt: DEMO_TS,
        },
      ],
    },
  };
}

export const DEMO_ECOMMERCE_PROJECT: QAProject = createDemoEcommerceProject();

export const DEMO_ECOMMERCE_ACTIVITIES: ActivityEvent[] = [
  {
    id: 'act-demo-shop-1',
    projectId: DEMO_ECOMMERCE_PROJECT_ID,
    projectKey: 'SHOP',
    projectName: 'SauceDemo E-Commerce (Demo)',
    type: 'automation',
    title: 'Self-Healing synced [data-test="checkout"] to Locator Registry',
    detail: 'Upgraded button.btn_action.checkout_button across pages/checkout.page.ts and AI App Discovery.',
    timestamp: DEMO_TS_RECENT,
  },
  {
    id: 'act-demo-shop-2',
    projectId: DEMO_ECOMMERCE_PROJECT_ID,
    projectKey: 'SHOP',
    projectName: 'SauceDemo E-Commerce (Demo)',
    type: 'bug',
    title: 'Logged BUG-001 & BUG-002 on SauceDemo storefront',
    detail: 'Catalog sl-404.jpg image defect (AI Testing) and Checkout Last Name binding defect (Manual QA).',
    timestamp: DEMO_TS,
  },
  {
    id: 'act-demo-shop-3',
    projectId: DEMO_ECOMMERCE_PROJECT_ID,
    projectKey: 'SHOP',
    projectName: 'SauceDemo E-Commerce (Demo)',
    type: 'suite',
    title: 'Seeded 3 SauceDemo E-Commerce suites (12 test cases)',
    detail: 'Authentication, Catalog & Search, and Cart & Checkout mapped to REQ-001..REQ-008.',
    timestamp: DEMO_TS_EARLIER,
  },
];

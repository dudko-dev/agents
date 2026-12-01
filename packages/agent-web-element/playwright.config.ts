import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'

/**
 * Browser tests of the element on TEST-ONLY pages (`e2e/page-server.ts`): plain HTML, an import
 * map, the element's browser build and the core's own `dist/agent-web.js` - no bundler, no React
 * on the page. Never a route of the demo or the site. Gemini is scripted per test (the React
 * package's `e2e/gemini.ts`, imported from there).
 */

// Some sandboxes ship a Chromium that predates this Playwright's pinned build (the React
// package's config does the same).
const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium'
const executablePath = existsSync(PREINSTALLED_CHROMIUM) ? PREINSTALLED_CHROMIUM : undefined

export default defineConfig({
  // One retry on CI: a test that passes the second time is reported as flaky (to be fixed),
  // never a red build - what fails twice is a failure.
  retries: process.env.CI ? 1 : 0,
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['list'], ['github']] : [['list']],
  use: {
    trace: 'retain-on-failure',
    launchOptions: executablePath ? { executablePath } : {},
  },
  // Every spec in both: the element as it ships (its chat in an open shadow root) and with the
  // `light-dom` attribute (the opt-out) - `e2e/helpers.ts`' `forProject`.
  projects: [
    { name: 'shadow', use: { browserName: 'chromium' } },
    { name: 'light', use: { browserName: 'chromium' } },
  ],
})

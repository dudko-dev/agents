import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'

/**
 * Browser tests of the binding in a real Svelte component - Svelte 5 (runes) and Svelte 4 - on a
 * TEST-ONLY page (`e2e/page-server.ts`): the component compiled by that version's compiler at
 * test time, bundled with the built `dist`; the core's own `dist/agent-web.js` by an import map.
 * Never a route of the demo or the site. Gemini is scripted per test (the React package's
 * `e2e/gemini.ts`, imported from there).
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
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
})

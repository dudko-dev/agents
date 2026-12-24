import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'

/**
 * Browser tests of the IndexedDB backend: the contract's own scenarios through a real Chromium, and
 * the engine's behaviour only a browser has (keys, transactions, Web Locks, versions, several tabs).
 * The page is TEST-ONLY (`web/page.ts`, bundled to `build/page.js`) and is served on a secure origin
 * that does not exist (`tool/serve.mjs`): no network, no app, no demo.
 */

// Some sandboxes ship a Chromium that predates this Playwright's pinned build; the other packages'
// configs do the same.
// `STORE_BROWSER=firefox|webkit`: the specs in another engine (CI runs the move's there); Chromium
// otherwise. A spec that needs the DevTools protocol, or measures, is Chromium's alone.
const BROWSER = (process.env.STORE_BROWSER || 'chromium') as 'chromium' | 'firefox' | 'webkit'
const CHROMIUM = BROWSER === 'chromium'

const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium'
const executablePath =
  process.env.DUDKO_STORE_CHROME ||
  (existsSync(PREINSTALLED_CHROMIUM) ? PREINSTALLED_CHROMIUM : undefined)

export default defineConfig({
  // One retry on CI: a test that passes the second time is reported as flaky (to be fixed), never a
  // red build - what fails twice is a failure.
  retries: process.env.CI ? 1 : 0,
  testDir: './e2e',
  testIgnore: CHROMIUM ? [] : ['**/full.spec.ts', '**/move-quota.spec.ts', '**/*-measure.spec.ts'],
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['list'], ['github']] : [['list']],
  use: {
    browserName: BROWSER,
    trace: 'off',
    launchOptions: CHROMIUM
      ? {
          ...(executablePath ? { executablePath } : {}),
          args: process.getuid?.() === 0 ? ['--no-sandbox'] : [],
        }
      : {},
  },
})

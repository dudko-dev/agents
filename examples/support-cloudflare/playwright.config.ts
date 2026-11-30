import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'

/**
 * The support chat end to end: the Worker under `wrangler dev` (local only, its own port) with the
 * demo page, a scripted Anthropic model and a fake siteverify (`e2e/serve.ts`); Turnstile's widget
 * stubbed in the page. Run with CI=1 and --trace off (`pnpm test:e2e`).
 */
const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium'
const executablePath = existsSync(PREINSTALLED_CHROMIUM) ? PREINSTALLED_CHROMIUM : undefined

export default defineConfig({
  testDir: './e2e',
  testMatch: /.*\.spec\.ts$/,
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 30_000 },
  reporter: process.env.CI ? [['list'], ['github']] : [['list']],
  use: {
    baseURL: 'http://localhost:8791',
    trace: 'off',
    launchOptions: executablePath ? { executablePath } : {},
  },
  webServer: {
    command: 'node --experimental-strip-types --disable-warning=ExperimentalWarning e2e/serve.ts',
    url: 'http://localhost:8791/healthz',
    timeout: 120_000,
    reuseExistingServer: false,
    stdout: 'ignore',
    stderr: 'pipe',
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
})

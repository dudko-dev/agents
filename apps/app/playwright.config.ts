import { existsSync } from 'node:fs'
import { defineConfig } from '@playwright/test'

/**
 * Browser tests over the BUILT app (`vite preview` of `dist`, served under /app/ as on the
 * site). Every model provider is answered by a scripted route (`e2e/providers.ts`): no test
 * calls a real API. nx builds the app first (`test:e2e` depends on `build`).
 */

// A sandbox may ship a Chromium that predates this Playwright's pinned build: use it when it is
// there; CI runs `playwright install chromium` and takes the normal path.
const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium'
const executablePath = existsSync(PREINSTALLED_CHROMIUM) ? PREINSTALLED_CHROMIUM : undefined

const PORT = Number(process.env.APP_E2E_PORT) || 4174
const ORIGIN = `http://127.0.0.1:${PORT}`

export default defineConfig({
  // One retry on CI: a test that passes the second time is reported as flaky (to be fixed),
  // never a red build - what fails twice is a failure.
  retries: process.env.CI ? 1 : 0,
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [['list'], ['github']] : [['list']],
  use: {
    baseURL: `${ORIGIN}/app/`,
    trace: 'retain-on-failure',
    // The service worker would answer requests before `page.route` sees them; the PWA spec
    // turns it back on for itself.
    serviceWorkers: 'block',
    locale: 'en-US',
    launchOptions: executablePath ? { executablePath } : {},
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: {
    // 127.0.0.1, not localhost: the address Playwright polls (see the React package's config).
    command: `pnpm --filter app run preview --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `${ORIGIN}/app/`,
    reuseExistingServer: !process.env.CI,
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 120_000,
  },
})

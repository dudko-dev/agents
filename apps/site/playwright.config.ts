import { existsSync } from 'node:fs'
import { defineConfig } from '@playwright/test'

/**
 * The site's own browser tests: the BUILT site (`pnpm nx build site` first) served with
 * public/_headers by e2e/serve.mjs, on a port of its own. Every host outside it is answered by a
 * route in the spec or refused: no test reaches the network.
 */
const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium'
const executablePath = existsSync(PREINSTALLED_CHROMIUM) ? PREINSTALLED_CHROMIUM : undefined

const PORT = Number(process.env.SITE_E2E_PORT) || 4195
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
    baseURL: ORIGIN,
    trace: 'retain-on-failure',
    serviceWorkers: 'block',
    locale: 'en-US',
    launchOptions: executablePath ? { executablePath } : {},
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: {
    command: `node e2e/serve.mjs ${PORT}`,
    url: `${ORIGIN}/`,
    reuseExistingServer: !process.env.CI,
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 60_000,
  },
})

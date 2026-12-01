import { existsSync } from 'node:fs'
import { defineConfig } from '@playwright/test'

/**
 * Browser tests over the BUILT Studio (`vite preview` of `dist`, under /studio/ as on the site,
 * with the site's Content-Security-Policy for /studio/*) against a LOCAL executor: examples/
 * pipelines under `wrangler dev` with the agent package's scripted model (e2e/global-setup.ts) -
 * no provider, no key, nothing deployed. nx builds the Studio and its dependencies first.
 */
const PREINSTALLED_CHROMIUM = '/opt/pw-browsers/chromium'
const executablePath = existsSync(PREINSTALLED_CHROMIUM) ? PREINSTALLED_CHROMIUM : undefined

export const STUDIO_PORT = Number(process.env.STUDIO_E2E_PORT) || 4176
const ORIGIN = `http://127.0.0.1:${STUDIO_PORT}`

export default defineConfig({
  // One retry on CI: a test that passes the second time is reported as flaky (to be fixed),
  // never a red build - what fails twice is a failure.
  retries: process.env.CI ? 1 : 0,
  testDir: './e2e',
  testMatch: /.*\.spec\.ts$/,
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 30_000 },
  reporter: process.env.CI ? [['list'], ['github']] : [['list']],
  use: {
    baseURL: `${ORIGIN}/studio/`,
    locale: 'en-US',
    launchOptions: executablePath ? { executablePath } : {},
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: {
    command: `pnpm --filter studio run preview --host 127.0.0.1 --port ${STUDIO_PORT} --strictPort`,
    url: `${ORIGIN}/studio/`,
    reuseExistingServer: !process.env.CI,
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 120_000,
  },
})

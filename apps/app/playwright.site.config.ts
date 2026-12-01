import { defineConfig } from '@playwright/test'
import base from './playwright.config.ts'

/**
 * The whole browser suite again, against the BUILT SITE served with apps/site/public/_headers
 * (e2e/serve-site.mjs): the app as deployed, under its Content-Security-Policy. Every test fails
 * on a CSP violation (e2e/test.ts). Needs `pnpm nx build site` first.
 */
const PORT = Number(process.env.APP_SITE_E2E_PORT) || 4190
const ORIGIN = `http://127.0.0.1:${PORT}`

export default defineConfig({
  // One retry on CI: a test that passes the second time is reported as flaky (to be fixed),
  // never a red build - what fails twice is a failure.
  retries: process.env.CI ? 1 : 0,
  ...base,
  use: { ...base.use, baseURL: `${ORIGIN}/app/` },
  webServer: {
    command: `node e2e/serve-site.mjs ${PORT}`,
    url: `${ORIGIN}/app/`,
    reuseExistingServer: !process.env.CI,
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 60_000,
  },
})

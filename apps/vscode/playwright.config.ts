import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'

/**
 * The chat's webview page in Chromium (`e2e/webview.spec.ts`): the built `dist/webview/` under the
 * view's own HTML and Content-Security-Policy, VS Code's `acquireVsCodeApi` stood in for by the
 * test, the host's side (the channel, the bridge, the gateway, the agent on a scripted model) in
 * the test's Node process. VS Code itself is the integration suite's (`test:integration`).
 */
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
    browserName: 'chromium',
    launchOptions: executablePath ? { executablePath } : {},
  },
})

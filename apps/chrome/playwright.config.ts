import { defineConfig } from '@playwright/test'

/**
 * The unpacked extension (`dist/`, built first by nx) loaded into Chromium: each test opens a
 * persistent context with `--load-extension` (`e2e/extension.ts`). Gemini is scripted (the React
 * package's `e2e/gemini.ts`): no real model, nothing leaves the machine.
 */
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
  use: { trace: 'retain-on-failure' },
})

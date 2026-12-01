import { defineConfig } from '@playwright/test'

/**
 * The unpacked extension (`dist/`, built first by nx) loaded into Chromium: each test opens a
 * persistent context with `--load-extension` (`e2e/extension.ts`). Gemini is scripted (the React
 * package's `e2e/gemini.ts`): no real model, nothing leaves the machine.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['list'], ['github']] : [['list']],
  use: { trace: 'retain-on-failure' },
})

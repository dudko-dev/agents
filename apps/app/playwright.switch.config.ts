import { defineConfig } from '@playwright/test'
import base from './playwright.config.ts'

/**
 * Browser tests of a build with the storage switch (`e2e-switch/`): `vite preview` of
 * `dist-switch` (`APP_STORAGE_SWITCH=on vite build --outDir dist-switch`). The release before the
 * switch is stood in for by the files of `SWITCH_OLD_DIST` (default `dist`, the build without the
 * switch), served to a page in its place (`e2e-switch/builds.ts`). `SWITCH_BROWSER=firefox|webkit`
 * runs them in another engine (CI does, for `move.spec.ts`); `shut-out.spec.ts` is Chromium's.
 */
const PORT = Number(process.env.APP_E2E_PORT) || 4175
const ORIGIN = `http://127.0.0.1:${PORT}`
const BROWSER = process.env.SWITCH_BROWSER as 'firefox' | 'webkit' | undefined

export default defineConfig({
  ...base,
  testDir: './e2e-switch',
  use: { ...base.use, baseURL: `${ORIGIN}/app/` },
  ...(BROWSER ? { projects: [{ name: BROWSER, use: { browserName: BROWSER } }] } : {}),
  webServer: {
    command: `pnpm --filter app exec vite preview --outDir dist-switch --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `${ORIGIN}/app/`,
    reuseExistingServer: !process.env.CI,
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 120_000,
  },
})

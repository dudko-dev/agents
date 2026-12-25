import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect } from './test.ts'

/**
 * The next version, as a deployment makes it: the served `sw.js` replaced by the same build's with
 * another version in its plan - a new service worker, whose install and activation are a new
 * version's (its own cache, the old one deleted). Written where the server reads it (`vite
 * preview`: the app's `dist`; the site's server: the site's `dist/app`), put back after.
 * (`context.route` does not see a service worker's update check, only its first fetch.)
 */
export const nextVersion = async (page: Page, url = './sw.js') => {
  const served = await (await page.request.get(url)).text()
  // (The site's copy of the app is the same build: every copy that is the served file.)
  const swFiles = [
    new URL('../dist/sw.js', import.meta.url),
    new URL('../../site/dist/app/sw.js', import.meta.url),
  ].filter((f) => existsSync(f) && readFileSync(f, 'utf8') === served)
  expect(swFiles.length, 'the served sw.js on disk').toBeGreaterThan(0)
  const version = '0123456789abcdef'
  const next = served.replace(/"version":"[0-9a-f]{16}"/, `"version":"${version}"`)
  expect(next).not.toBe(served)
  return {
    version,
    /** The shell every install keeps, as the plan names it. */
    precache: JSON.parse(/"precache":(\[[^\]]*\])/.exec(served)![1]!) as string[],
    // Served until the test ends: the old file back meanwhile would be one more update.
    publish: () => swFiles.forEach((f) => writeFileSync(f, next)),
    withdraw: () => swFiles.forEach((f) => writeFileSync(f, served)),
  }
}

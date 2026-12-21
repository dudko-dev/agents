// The stdio harness the contract's runner drives (packages/agent-protocol/storage, README
// "Storage conformance"), with a REAL browser behind it: one line of JSON in per call, one out.
//
//   node --experimental-strip-types storage/src/cli.ts -- node <this file>
//
// It starts Chromium (Playwright), opens the page `build/harness.js` makes (see
// `web/storage_harness.dart`) on a secure origin of its own - so a fresh browser context, a fresh
// IndexedDB, per harness process, which is per scenario - and carries each call to the page's
// `ConformanceStore`. The compiled page is `build/harness.js`: `dart compile js web/storage_harness.dart
// -o build/harness.js`. Playwright is the monorepo's (`packages/agent-web-react`).
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createInterface } from 'node:readline'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const bundle = process.env.DUDKO_STORE_PAGE ?? join(here, '..', 'build', 'harness.js')
const requireFromReact = createRequire(join(here, '..', '..', 'agent-web-react', 'package.json'))
const { chromium } = requireFromReact('@playwright/test')

const ORIGIN = 'https://dudko-store.test'

// A line holds one JSON value whatever reads it: U+2028 / U+2029 are written as escapes.
const line = (value) =>
  `${JSON.stringify(value).replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029')}\n`

// DUDKO_STORE_CHROME names a Chrome / Chromium to use instead of Playwright's own download (a
// machine whose browsers were installed by another version).
const browser = await chromium.launch({
  executablePath: process.env.DUDKO_STORE_CHROME || undefined,
  args: process.getuid?.() === 0 ? ['--no-sandbox'] : [],
})
const context = await browser.newContext()
const page = await context.newPage()
page.on('pageerror', (e) => process.stderr.write(`page error: ${e}\n`))
page.on('console', (m) => {
  if (m.type() === 'error') process.stderr.write(`page console: ${m.text()}\n`)
})
await page.route(`${ORIGIN}/**`, (route) => {
  const url = new URL(route.request().url())
  if (url.pathname === '/harness.js') {
    return route.fulfill({
      status: 200,
      contentType: 'text/javascript',
      body: readFileSync(bundle),
    })
  }
  return route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><meta charset="utf-8"><script src="/harness.js"></script>',
  })
})
await page.goto(`${ORIGIN}/`)
await page.waitForFunction(() => globalThis.__ready === true, null, { timeout: 30_000 })
const version = await page.evaluate(() => globalThis.__version)
process.stdout.write(
  line({ harness: { backend: 'dudko_agent_store_indexeddb (chromium)', version } }),
)

// One call at a time, in the order they came.
let queue = Promise.resolve()
const rl = createInterface({ input: process.stdin })
rl.on('line', (text) => {
  if (text.trim() === '') return
  queue = queue.then(async () => {
    let id
    try {
      const req = JSON.parse(text)
      id = req.id
      const answer = await page.evaluate(
        ([op, args]) => globalThis.__call(op, args),
        [req.op, JSON.stringify(req.args ?? {})],
      )
      process.stdout.write(line({ id, ...JSON.parse(answer) }))
    } catch (e) {
      process.stdout.write(line({ id, error: { code: 'internal', message: String(e) } }))
    }
  })
})
rl.on('close', () => {
  queue
    .catch(() => undefined)
    .then(() => browser.close())
    .then(() => process.exit(0))
})

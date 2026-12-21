// The stdio harness the contract's runner drives (packages/agent-protocol/storage, README
// "Storage conformance"), with a REAL browser behind it: one line of JSON in per call, one out.
//
//   node --experimental-strip-types ../agent-protocol/storage/src/cli.ts -- node --experimental-strip-types --disable-warning=ExperimentalWarning tool/browser-harness.ts
//
// It starts Chromium (Playwright), opens the page `build/page.js` makes (web/page.ts) on a secure
// origin of its own, and carries each call to the page's `ConformanceStore` - a fresh browser
// context, so a fresh IndexedDB, per harness process, which is per scenario.
import { chromium } from '@playwright/test'
import { createInterface } from 'node:readline'
import { chromiumOptions, ORIGIN, serve } from './serve.ts'

// A line holds one JSON value whatever reads it: U+2028 / U+2029 are written as escapes.
const line = (value: unknown): string =>
  `${JSON.stringify(value).replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029')}\n`

const browser = await chromium.launch(chromiumOptions())
const context = await browser.newContext()
const page = await context.newPage()
page.on('pageerror', (e) => process.stderr.write(`page error: ${e}\n`))
page.on('console', (m) => {
  if (m.type() === 'error') process.stderr.write(`page console: ${m.text()}\n`)
})
await serve(context)
await page.goto(`${ORIGIN}/`)
await page.waitForFunction(() => (globalThis as { __ready?: boolean }).__ready === true, null, {
  timeout: 30_000,
})
await page.evaluate(() => (globalThis as any).__lib.harness('conformance'))
const version = await page.evaluate(() => (globalThis as any).__version)
process.stdout.write(
  line({ harness: { backend: '@dudko.dev/agent-store-indexeddb (chromium)', version } }),
)

// One call at a time, in the order they came.
let queue: Promise<unknown> = Promise.resolve()
const rl = createInterface({ input: process.stdin })
rl.on('line', (text) => {
  if (text.trim() === '') return
  queue = queue.then(async () => {
    let id: unknown
    try {
      const req = JSON.parse(text)
      id = req.id
      const answer = await page.evaluate(([op, args]) => (globalThis as any).__call(op, args), [
        req.op,
        JSON.stringify(req.args ?? {}),
      ] as [string, string])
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

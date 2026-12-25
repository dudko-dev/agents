import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { findAtRest } from './at-rest.ts'
import { serveBuilds } from '../e2e-switch/builds.ts'
import { expect, test } from './test.ts'
import { freePort, startLocalLlm, type LocalLlm, type LocalLlmCall } from './local-llm.ts'
import { nextVersion } from './next-version.ts'
import { sidewaysScroll } from './providers.ts'

/**
 * "Local server": the person's own OpenAI-compatible server (Ollama, LM Studio, llama.cpp, vLLM)
 * - here a REAL HTTP server on loopback (`e2e/local-llm.ts`), on another port than the app, so
 * the browser applies CORS to it exactly as it would from https://agent.dudko.dev. Nothing else
 * is reached: every request of the page is read, and none goes to another host.
 */

const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
const answer = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble').last()
const tier = (page: Page, name: string) => page.locator(`.tier[data-tier="${name}"] .tier__model`)

/**
 * The core's prompted JSON, stage by stage: a plan of one step; the step searches the catalogue
 * (`find_tools`: the app has more tools than the core lists at once, so a prompted executor sees
 * the search), then lists the files with what it found (`fs_list`); then the answer.
 */
const prompted = (call: LocalLlmCall): string => {
  if (call.stage === 'planner')
    return JSON.stringify({ reply: 'Look.', plan: ['List the files of the workspace'], skills: [] })
  if (call.stage === 'executor')
    return !call.user.includes('- find_tools ')
      ? JSON.stringify({
          reply: 'Searching.',
          actions: [{ tool: 'find_tools', args: { query: 'list files workspace' } }],
        })
      : !call.user.includes('- fs_list ')
        ? JSON.stringify({ reply: 'Listing.', actions: [{ tool: 'fs_list', args: { path: '/' } }] })
        : JSON.stringify({ reply: 'The workspace has no files.', actions: [] })
  if (call.stage === 'replanner') return JSON.stringify({ decision: 'finish', reason: 'Done.' })
  if (call.stage === 'synthesizer') return 'Your workspace has no files yet.'
  return 'Files'
}

/** Every request the page makes to a host that is neither the app nor the local server. */
const watchHosts = (page: Page, allowed: () => string[]) => {
  const elsewhere: string[] = []
  page.on('request', (r) => {
    const url = new URL(r.url())
    if (url.protocol === 'data:' || url.protocol === 'blob:') return
    if (!allowed().includes(url.origin)) elsewhere.push(r.url())
  })
  return elsewhere
}

const openForm = async (page: Page) => {
  await page.goto('./')
  await page.getByRole('button', { name: /^Your server/ }).click()
}

let server: LocalLlm | undefined
test.afterEach(async () => {
  await server?.close()
  server = undefined
})

test('connect, list the models, chat a turn with tools in the prompted mode - only to that server', async ({
  page,
  baseURL,
}) => {
  const appOrigin = new URL(baseURL!).origin
  server = await startLocalLlm({ cors: appOrigin, script: prompted })
  const elsewhere = watchHosts(page, () => [appOrigin, new URL(server!.url).origin])
  await openForm(page)
  // The help: each server's setting, with this page's origin in it.
  await page.getByText('How to start your server for this page').click()
  await expect(page.locator('.localhelp')).toContainText(`OLLAMA_ORIGINS=${appOrigin}`)
  await expect(page.locator('.localhelp')).toContainText('lms server start --cors')
  // The sentences around the commands come from the catalog; the commands stay the servers' own.
  await expect(page.locator('.localhelp')).toContainText('macOS app: run this, then restart Ollama')
  await expect(page.locator('.localhelp')).toContainText('add this line under [Service]')
  await expect(page.locator('.localhelp')).toContainText(
    'In the app: Developer → Server Settings → Enable CORS',
  )
  await expect(page.locator('.localhelp')).toContainText(`--cors-origins ${appOrigin}`)
  await expect(page.locator('.localhelp')).toContainText(`--allowed-origins '["${appOrigin}"]'`)
  await expect(page.locator('.localhelp')).toContainText('Safari')
  // The defaults: tools through instructions, no pictures.
  await expect(page.getByLabel('Tool calls')).toHaveValue('prompted')
  await expect(page.getByLabel('Pictures')).toHaveValue('no')

  // A pasted endpoint: cut to its base, and the base said.
  await page.getByLabel('Server address').fill(`${server.url}/models`)
  await page.getByRole('button', { name: 'Test connection' }).click()
  await expect(
    page.getByRole('status').filter({ hasText: `The server at ${server.url} answers` }),
  ).toContainText('Models: 3 - llama3.1:70b, qwen2.5:7b, llama3.2:3b')
  await page.getByLabel('Server address').fill(server.url)
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(tier(page, 'smart')).toHaveText('llama3.1:70b')
  await expect(tier(page, 'medium')).toHaveText('qwen2.5:7b')
  await expect(tier(page, 'cheap')).toHaveText('llama3.2:3b')
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await send(page, 'What files do I have?')
  await expect(answer(page)).toHaveText('Your workspace has no files yet.')

  // Prompted: no request carried `tools`; the executor got the catalogue as text and ran fs_list.
  const chats = server.calls
  expect(chats.length).toBeGreaterThanOrEqual(3)
  for (const c of chats) expect(c.tools, c.stage).toBeUndefined()
  const planner = chats.find((c) => c.stage === 'planner')!
  expect(planner.model).toBe('llama3.1:70b')
  expect(planner.system).toContain('Reply with a single JSON object')
  const steps = chats.filter((c) => c.stage === 'executor')
  expect(steps[0].user).toContain('TOOLS:')
  expect(steps[0].user).toContain('find_tools')
  // The search made fs_list callable, and the step ran it: its result went back as text.
  const last = steps[steps.length - 1].user
  expect(last).toMatch(/- find_tools .*→ ok/)
  expect(last).toMatch(/- fs_list .*→ ok/)
  expect(chats.find((c) => c.stage === 'synthesizer')?.model).toBe('llama3.1:70b')
  // No key: no Authorization header at all; every request from this page's origin.
  for (const r of server.requests) {
    expect(r.authorization, r.path).toBeUndefined()
    if (r.mode === 'cors') expect(r.origin).toBe(appOrigin)
  }
  expect(elsewhere).toEqual([])
})

test('a key: kept in the vault, sent to that server only, in the Authorization header', async ({
  page,
  baseURL,
}) => {
  const appOrigin = new URL(baseURL!).origin
  server = await startLocalLlm({ cors: appOrigin, script: prompted })
  const elsewhere = watchHosts(page, () => [appOrigin, new URL(server!.url).origin])
  const key = 'sk-local-e2e-secret-4242'
  await openForm(page)
  await page.getByLabel('Server address').fill(server.url)
  await page.getByLabel('API key (optional)').fill(key)
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await send(page, 'What files do I have?')
  await expect(answer(page)).toHaveText('Your workspace has no files yet.')
  const real = server.requests.filter((r) => r.method !== 'OPTIONS')
  expect(real.length).toBeGreaterThan(2)
  for (const r of real) expect(r.authorization, r.path).toBe(`Bearer ${key}`)
  expect(server.requests.every((r) => !r.path.includes(key))).toBe(true)
  // At rest: nowhere in Web Storage, and IndexedDB holds it only encrypted (the vault) - the
  // settings and the model records too, wherever a build keeps them.
  const atRest = await findAtRest(page, key)
  expect(atRest.rows.length).toBeGreaterThan(0)
  expect(atRest.where).toEqual([])
  expect(elsewhere).toEqual([])
})

test('CORS refused: the server answers, but not to this page - said in words, with the setting', async ({
  page,
}) => {
  server = await startLocalLlm({})
  await openForm(page)
  await page.getByLabel('Server address').fill(server.url)
  await page.getByRole('button', { name: 'Test connection' }).click()
  const alert = page.getByRole('alert')
  await expect(alert).toContainText('answered but refused this page (CORS)')
  // An unknown port: every server's setting is named.
  for (const s of [
    'OLLAMA_ORIGINS=',
    'lms server start --cors',
    '--cors-origins',
    '--allowed-origins',
  ])
    await expect(alert).toContainText(s)
  // The plain probe carried no key and no cookie.
  const probe = server.requests.find((r) => r.mode === 'no-cors')
  expect(probe?.authorization).toBeUndefined()
  // A key makes it a preflighted request: refused the same way, said the same way.
  await page.getByLabel('API key (optional)').fill('sk-local-cors')
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(alert).toContainText('refused this page (CORS)')
  expect(server.requests.some((r) => r.method === 'OPTIONS')).toBe(true)
  // Nothing was stored: the start screen still has no provider.
  await page.goto('./')
  await expect(page.getByRole('button', { name: /^Your server/ })).toBeVisible()
})

test('nothing listening, and an address refused before any request - each in words', async ({
  page,
}) => {
  const port = await freePort()
  await openForm(page)
  await page.getByLabel('Server address').fill(`http://127.0.0.1:${port}/v1`)
  await page.getByRole('button', { name: 'Test connection' }).click()
  await expect(page.getByRole('alert')).toContainText(
    `Nothing answered at http://127.0.0.1:${port}/v1`,
  )
  const asked: string[] = []
  page.on('request', (r) => asked.push(r.url()))
  for (const [address, said] of [
    ['http://192.168.1.20:11434/v1', 'Plain http works only at localhost or 127.0.0.1'],
    ['ftp://localhost:11434', 'Only http:// and https://'],
    ['http://user:pw@localhost:11434', 'no user name or password'],
    ['nonsense here', 'This is not a server address'],
  ] as const) {
    await page.getByLabel('Server address').fill(address)
    await page.getByRole('button', { name: 'Test connection' }).click()
    await expect(page.getByRole('alert')).toContainText(said)
  }
  expect(asked.filter((u) => !u.startsWith(new URL(page.url()).origin))).toEqual([])
})

test('the form and its help at 320, 390 and 1280 px: no sideways scroll', async ({ page }) => {
  await openForm(page)
  await page.getByText('How to start your server for this page').click()
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await sidewaysScroll(page), `${width}px`).toBe(0)
    // Every control at least 40 px tall.
    for (const box of await page
      .locator('.keyform input, .keyform select, .keyform button')
      .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height)))
      expect(box, `${width}px`).toBeGreaterThanOrEqual(40)
  }
})

/** Where the renders go when asked for (`LOCAL_RENDERS=<dir>`): dark, at twice the pixels. */
const RENDERS = process.env.LOCAL_RENDERS

test.describe('renders', () => {
  test.use({ colorScheme: 'dark', deviceScaleFactor: 2 })
  test('the form with its help, a test that answered, CORS refused - at 320, 390 and 1280 px', async ({
    page,
    baseURL,
  }) => {
    test.skip(!RENDERS, 'LOCAL_RENDERS=<dir> writes them')
    mkdirSync(RENDERS!, { recursive: true })
    const appOrigin = new URL(baseURL!).origin
    server = await startLocalLlm({ cors: appOrigin })
    const refusing = await startLocalLlm({})
    try {
      for (const width of [320, 390, 1280]) {
        await page.setViewportSize({ width, height: 900 })
        await openForm(page)
        await page.getByText('How to start your server for this page').click()
        await page.getByLabel('Server address').fill(server.url)
        // The whole page from its top (a sticky header scrolled with the page would cut it).
        const shot = async (name: string) => {
          await page.evaluate(() => window.scrollTo(0, 0))
          await page.screenshot({
            path: join(RENDERS!, `local-${name}-${width}.png`),
            fullPage: true,
          })
        }
        await shot('form-help')
        await page.getByRole('button', { name: 'Test connection' }).click()
        await expect(page.getByRole('status').filter({ hasText: 'answers' })).toBeVisible()
        await shot('test-ok')
        await page.getByLabel('Server address').fill(refusing.url)
        await page.getByRole('button', { name: 'Test connection' }).click()
        await expect(page.getByRole('alert')).toContainText('(CORS)')
        await shot('cors-refused')
      }
    } finally {
      await refusing.close()
    }
  })
})

test.describe('offline, after the app is updated', () => {
  test.use({ serviceWorkers: 'allow' })

  test('the new version installed, the app unreachable before its page ran: "Reload", and the agent on your server starts', async ({
    page,
  }) => {
    // The app on a server of its own: closed, its origin is gone for the page and its service
    // worker, while the person's server on loopback still answers.
    const app = await serveBuilds(
      () => 'before',
      fileURLToPath(new URL('../dist', import.meta.url)),
    )
    const update = await nextVersion(page, `${app.url}sw.js`)
    try {
      // What the server answers once the page is the new version's.
      let after = false
      server = await startLocalLlm({
        cors: new URL(app.url).origin,
        script: (call) => (after && call.stage === 'synthesizer' ? 'Still here.' : prompted(call)),
      })
      await page.goto(app.url)
      await page.evaluate(() => navigator.serviceWorker.ready)
      await expect
        .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
        .toBe(true)
      await page.getByRole('button', { name: /^Your server/ }).click()
      await page.getByLabel('Server address').fill(server.url)
      await page.getByRole('button', { name: 'Connect', exact: true }).click()
      await page.getByRole('button', { name: 'Start chatting' }).click()
      await send(page, 'What files do I have?')
      await expect(answer(page)).toHaveText('Your workspace has no files yet.')
      // Unsent text: the new version waits for the person's "Reload".
      await page.getByRole('textbox', { name: 'Message' }).fill('half a thought')

      update.publish()
      await page.evaluate(async () => {
        await (await navigator.serviceWorker.getRegistration())?.update()
      })
      const reload = page.getByRole('button', { name: 'Reload', exact: true })
      await expect(reload).toBeVisible({ timeout: 30_000 })
      app.close()
      page.on('dialog', (dialog) => void dialog.accept())
      await page.evaluate(() => Object.assign(window, { before: true }))
      await reload.click()
      await expect
        .poll(() => page.evaluate(() => 'before' in window).catch(() => true), { timeout: 30_000 })
        .toBe(false)

      after = true
      await send(page, 'And now?')
      await expect(answer(page)).toHaveText('Still here.', { timeout: 30_000 })
    } finally {
      update.withdraw()
      app.close()
    }
  })
})

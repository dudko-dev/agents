import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { discPng } from '../tests/helpers/files.ts'
import { expect, test } from './test.ts'
import { startLocalLlm, type LocalLlm, type LocalLlmCall } from './local-llm.ts'
import { sidewaysScroll } from './providers.ts'

/**
 * Several of the person's own servers ("Your server (OpenAI-compatible)", each `local:<id>`): two
 * REAL scripted servers on loopback (`e2e/local-llm.ts`, each on a port of its own - two origins),
 * the chat on one ("Desk") and the pictures on the other ("Pictures", which lists an image model
 * only). A picture made on B while the chat runs on A; every request of both read for the other's
 * key and extra header; Edit and Remove; an install of the one "Local server" moved to the first
 * server; the screens at 320 px. `SERVERS_RENDERS=<dir>` writes the renders.
 */

const png = discPng(64)
const KEY_A = 'sk-e2e-key-of-desk'
const KEY_B = 'sk-e2e-key-of-pictures'
const GATE_A = 'gate-secret-of-desk'

const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
const answer = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble').last()
const picture = (page: Page) => page.locator('.awr-msg--assistant img.awr-media__img').last()
const chip = (page: Page) => page.locator('.awr-popwrap--model .awr-tchip--btn')

/** The core's prompted JSON: a plan of one step; the step finds the tool, then makes the picture. */
const draws = (call: LocalLlmCall): string => {
  if (call.stage === 'planner')
    return JSON.stringify({ reply: 'On it.', plan: ['Make the picture'], skills: [] })
  if (call.stage === 'executor')
    return !call.user.includes('- find_tools ')
      ? JSON.stringify({
          reply: 'Searching.',
          actions: [{ tool: 'find_tools', args: { query: 'generate image picture' } }],
        })
      : !call.user.includes('- generate_image ')
        ? JSON.stringify({
            reply: 'Making it.',
            actions: [{ tool: 'generate_image', args: { prompt: 'An orange fox' } }],
          })
        : JSON.stringify({ reply: 'Made.', actions: [] })
  if (call.stage === 'replanner') return JSON.stringify({ decision: 'finish', reason: 'Done.' })
  if (call.stage === 'synthesizer') return 'Here is your fox.'
  return 'Fox'
}

/** The vault's refs and the model records' keys, as they are at rest. */
const stored = (page: Page) =>
  page.evaluate(async () => {
    const request = <T>(r: IDBRequest<T>) =>
      new Promise<T>((ok, ko) => {
        r.onsuccess = () => ok(r.result)
        r.onerror = () => ko(r.error)
      })
    const keys = async (name: string, storeName: string) => {
      const db = await request(indexedDB.open(name))
      const out = await request(db.transaction(storeName).objectStore(storeName).getAllKeys())
      db.close()
      return out.map(String).sort()
    }
    return {
      secrets: await keys('agent-app', 'secrets'),
      models: await keys('agent-app-models', 'models'),
    }
  })

/** Fill a server's form: its name, address, key and (optionally) one extra header. */
const fillServer = async (
  page: Page,
  server: { name?: string; url: string; key?: string; header?: [string, string] },
) => {
  if (server.name) await page.getByTestId('server-name').fill(server.name)
  await page.getByLabel('Server address').fill(server.url)
  if (server.key) await page.getByLabel('API key (optional)').fill(server.key)
  if (server.header) {
    await page.getByTestId('header-add').click()
    await page.getByTestId('header-name').last().fill(server.header[0])
    await page.getByTestId('header-value').last().fill(server.header[1])
  }
}

/** The chat's server first (from the start screen), then the pictures' from Settings → Providers. */
const connectBoth = async (page: Page, a: LocalLlm, b: LocalLlm) => {
  await page.goto('./')
  await page.getByRole('button', { name: /^Your server/ }).click()
  await expect(page.getByTestId('address-help')).toContainText('localhost and 127.0.0.1')
  await fillServer(page, { name: 'Desk', url: a.url, key: KEY_A, header: ['X-Gate', GATE_A] })
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByTestId('add-server').click()
  await fillServer(page, { name: 'Pictures', url: b.url, key: KEY_B })
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
}

const servers: LocalLlm[] = []
test.afterEach(async () => {
  for (const s of servers.splice(0)) await s.close()
})

const twoServers = async (appOrigin: string, chatOnB = false) => {
  const a = await startLocalLlm({ cors: appOrigin, models: ['llama3.1:70b'], script: draws })
  const b = await startLocalLlm({
    cors: appOrigin,
    models: chatOnB ? ['x/z-image-turbo', 'qwen2.5:7b'] : ['x/z-image-turbo'],
    images: { png, form: 'b64_json' },
  })
  servers.push(a, b)
  return { a, b }
}

test('two servers: the chat on one, a picture made on the other - each key and header only to its own server', async ({
  page,
  baseURL,
}) => {
  const appOrigin = new URL(baseURL!).origin
  const { a, b } = await twoServers(appOrigin)
  await connectBoth(page, a, b)

  // Settings → Providers: each server a row of its own, by the name it was given, then "Add".
  const rows = page.locator('.prow[data-provider^="local:"] .prow__name')
  await expect(rows).toHaveText(['Desk', 'Pictures'])
  await expect(page.locator('.prow[data-provider="add-server"]')).toBeVisible()
  // Settings → Images: the pictures' server makes them (the chat's server cannot).
  await page.getByRole('tab', { name: 'Images' }).click()
  const imageProvider = page.getByTestId('image-provider')
  await expect(imageProvider.locator('option:checked')).toHaveText('Pictures')
  await page.getByRole('button', { name: 'Back to the chat' }).click()

  await send(page, 'Make me a picture of a fox')
  await expect(answer(page)).toHaveText('Here is your fox.')
  await expect(picture(page)).toBeVisible()

  // The chat went to A, the picture to B - each with its own key; A's header to A only.
  expect(a.calls.length).toBeGreaterThan(0)
  expect(b.calls).toHaveLength(0)
  expect(b.images).toHaveLength(1)
  expect(b.images[0]!.authorization).toBe(`Bearer ${KEY_B}`)
  for (const r of a.requests.filter((r) => r.method !== 'OPTIONS')) {
    expect(r.authorization).toBe(`Bearer ${KEY_A}`)
    expect(r.raw).toContain(`"x-gate":"${GATE_A}"`)
    expect(r.raw).not.toContain(KEY_B)
  }
  for (const r of b.requests) {
    expect(r.raw).not.toContain(KEY_A)
    expect(r.raw).not.toContain(GATE_A)
    expect(r.raw.toLowerCase()).not.toContain('x-gate')
  }

  // Edit B: its name and address back, no secret - the key field empty, kept while the address is.
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Providers' }).click()
  await page.locator('.prow[data-provider^="local:"]').nth(1).getByTestId('server-edit').click()
  await expect(page.getByTestId('server-name')).toHaveValue('Pictures')
  await expect(page.getByLabel('Server address')).toHaveValue(b.url)
  await expect(page.getByLabel('API key (optional)')).toHaveValue('')
  const form = await page.locator('form.keyform').innerHTML()
  expect(form).not.toContain(KEY_B)
  await page.getByTestId('server-name').fill('Pictures 2')
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(rows).toHaveText(['Desk', 'Pictures 2'])
  // The key it kept is still the one sent (a re-check lists again with it).
  const listed = b.requests.filter((r) => r.path === '/v1/models' && r.method === 'GET')
  expect(listed.at(-1)!.authorization).toBe(`Bearer ${KEY_B}`)

  // Remove it: asked first; its key and model list go.
  const before = await stored(page)
  const id = await page
    .locator('.prow[data-provider^="local:"]')
    .nth(1)
    .getAttribute('data-provider')
  expect(before.secrets).toContain(`app:${id}`)
  page.once('dialog', (d) => {
    expect(d.message()).toContain('Remove Pictures 2?')
    void d.accept()
  })
  await page
    .locator(`.prow[data-provider="${id}"]`)
    .getByRole('button', { name: 'Delete', exact: true })
    .click()
  await expect(rows).toHaveText(['Desk'])
  const after = await stored(page)
  expect(after.secrets).not.toContain(`app:${id}`)
  expect(after.models).not.toContain(id)
  const settings = await page.evaluate(() => localStorage.getItem('agent-app:settings') ?? '')
  expect(settings).not.toContain(id!.slice(6))
  // Nothing secret at rest outside the vault.
  expect(settings).not.toContain(KEY_A)
  expect(settings).not.toContain(GATE_A)

  // At 320 px: no sideways scroll on the list or the form.
  await page.setViewportSize({ width: 320, height: 800 })
  expect(await sidewaysScroll(page)).toBe(0)
  await page.getByTestId('add-server').click()
  await page.getByTestId('header-add').click()
  expect(await sidewaysScroll(page)).toBe(0)
})

test('an install of the one "Local server" opens with it as the first of the servers - nothing lost', async ({
  page,
  baseURL,
}) => {
  const appOrigin = new URL(baseURL!).origin
  const a = await startLocalLlm({
    cors: appOrigin,
    models: ['llama3.1:70b'],
    script: (c) =>
      c.stage === 'planner'
        ? JSON.stringify({ reply: 'Hi.', plan: [], skills: [] })
        : 'Hello from the moved server.',
  })
  servers.push(a)
  await page.goto('./')
  await page.getByRole('button', { name: /^Your server/ }).click()
  await fillServer(page, { url: a.url, key: KEY_A })
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await page.getByRole('button', { name: 'Start chatting' }).click()
  // Make it an install of then: the credential under `app:local` (the same encrypted record), the
  // model record under `local`, version-4 settings naming `local` - and no list of servers.
  await page.evaluate(async () => {
    const request = <T>(r: IDBRequest<T>) =>
      new Promise<T>((ok, ko) => {
        r.onsuccess = () => ok(r.result)
        r.onerror = () => ko(r.error)
      })
    const open = (name: string) => request(indexedDB.open(name))
    const core = await open('agent-app')
    const secrets = () => core.transaction('secrets', 'readwrite').objectStore('secrets')
    const ref = ((await request(secrets().getAllKeys())) as string[]).find((k) =>
      k.startsWith('app:local:'),
    )!
    const sealed = await request(secrets().get(ref))
    await request(secrets().put(sealed, 'app:local'))
    await request(secrets().delete(ref))
    core.close()
    const models = await open('agent-app-models')
    const store = () => models.transaction('models', 'readwrite').objectStore('models')
    const record = await request(store().get(ref.slice(4)))
    await request(
      store().put({
        ...record,
        provider: 'local',
        listing: { ...record.listing, provider: 'local' },
        overrides: { smart: 'llama3.1:70b' },
      }),
    )
    await request(store().delete(ref.slice(4)))
    models.close()
    const settings = JSON.parse(localStorage.getItem('agent-app:settings') ?? '{}')
    delete settings.servers
    localStorage.setItem(
      'agent-app:settings',
      JSON.stringify({
        ...settings,
        v: 4,
        roles: { chat: 'local' },
        chatModel: { provider: 'local', id: 'llama3.1:70b' },
      }),
    )
  })
  await page.reload()
  await expect(chip(page)).toContainText('llama3.1:70b')
  const host = new URL(a.url).host
  await expect(chip(page)).toContainText(host)
  await send(page, 'hello')
  await expect(answer(page)).toHaveText('Hello from the moved server.')
  expect(a.requests.filter((r) => r.path === '/v1/chat/completions').at(-1)!.authorization).toBe(
    `Bearer ${KEY_A}`,
  )
  const at = await stored(page)
  expect(at.secrets).toContain('app:local:main')
  expect(at.secrets).not.toContain('app:local')
  expect(at.models).toContain('local:main')
  expect(at.models).not.toContain('local')
  const settings = JSON.parse(
    await page.evaluate(() => localStorage.getItem('agent-app:settings')!),
  )
  expect(settings.v).toBe(5)
  expect(settings.servers).toEqual([{ id: 'main', name: host }])
  expect(settings.chatModel).toEqual({ provider: 'local:main', id: 'llama3.1:70b' })
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.locator('.prow[data-provider="local:main"] .prow__name')).toHaveText(host)
})

/** Where the renders go when asked for (`SERVERS_RENDERS=<dir>`): dark, at twice the pixels. */
const RENDERS = process.env.SERVERS_RENDERS

test.describe('renders', () => {
  test.use({ colorScheme: 'dark', deviceScaleFactor: 2 })
  test('the providers with two servers, the form with its address help, the pickers - 320, 390, 1280 px', async ({
    page,
    baseURL,
  }) => {
    test.skip(!RENDERS, 'SERVERS_RENDERS=<dir> writes them')
    mkdirSync(RENDERS!, { recursive: true })
    const appOrigin = new URL(baseURL!).origin
    const { a, b } = await twoServers(appOrigin, true)
    await connectBoth(page, a, b)
    const shot = async (name: string, width: number, full = true) => {
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.screenshot({
        path: join(RENDERS!, `servers-${name}-${width}.png`),
        fullPage: full,
      })
    }
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 900 })
      await page.getByRole('tab', { name: 'Providers' }).click()
      await shot('providers', width)
      await page.getByRole('tab', { name: 'Models' }).click()
      await page.getByRole('button', { name: 'Models', exact: true }).first().click()
      await shot('roles', width)
      await page.getByRole('button', { name: 'Back', exact: true }).click()
      await page.getByRole('tab', { name: 'Images' }).click()
      await shot('images', width)
      await page.getByRole('tab', { name: 'Providers' }).click()
      await page
        .locator('.prow[data-provider^="local:"]')
        .first()
        .getByTestId('server-edit')
        .click()
      await page.getByText('How to start your server for this page').click()
      await shot('edit', width)
      await page.getByRole('button', { name: 'Back', exact: true }).click()
      await page.getByTestId('add-server').click()
      await page.getByTestId('header-add').click()
      await page.getByTestId('header-name').fill('CF-Access-Client-Id')
      await page.getByTestId('header-value').fill('0123456789abcdef.access')
      await shot('add', width)
      await page.getByRole('button', { name: 'Back', exact: true }).click()
      await page.getByRole('button', { name: 'Back to the chat' }).click()
      await chip(page).click()
      await shot('composer', width, false)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Settings' }).click()
    }
  })
})

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { startLocalMcpServer, type LocalMcpServer } from './servers.ts'
import { connectGoogle, mockGemini, plan, sidewaysScroll, type GeminiCall } from './providers.ts'
import { expect, test } from './test.ts'

/**
 * Settings → MCP servers, a server's tools as it lists them and the person's permission for each:
 * the built app, the core's connector and a REAL server on loopback (`@dudko.dev/test-servers`,
 * with its "travel" app tools: one for the app only, one with an interface). Only the model is
 * scripted. `MCP_RENDERS=<dir>` writes the renders (dark, twice the pixels) at 320, 390, 1280 px.
 */
const RENDERS = process.env.MCP_RENDERS
test.use({ deviceScaleFactor: RENDERS ? 2 : 1, colorScheme: 'dark' })

let server: LocalMcpServer | undefined
test.afterEach(async () => {
  await server?.close().catch(() => {})
  server = undefined
})

const row = (page: Page, name: string) => page.locator(`[data-mcp="${name}"]`)
const toolOf = (page: Page, key: string) => row(page, 'docs').locator(`[data-tool="${key}"]`)

const render = async (page: Page, name: string, top: Locator) => {
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: width === 1280 ? 900 : 844 })
    await top.evaluate((el) => el.scrollIntoView({ block: 'start' }))
    expect(await sidewaysScroll(page), `${name} at ${width}`).toBe(0)
    if (!RENDERS) continue
    mkdirSync(RENDERS, { recursive: true })
    await page.screenshot({ path: join(RENDERS, `${name}-${width}.png`) })
  }
  await page.setViewportSize({ width: 1280, height: 900 })
}

const openMcp = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'MCP servers' }).click()
  await expect(page.getByRole('heading', { name: 'MCP servers' })).toBeVisible()
}

const start = async (page: Page) => {
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await openMcp(page)
}

const addDocs = async (page: Page, url: string) => {
  await page.getByRole('button', { name: 'Add a server' }).click()
  const form = page.getByTestId('mcp-form')
  await form.getByLabel('Address').fill(url)
  await form.getByLabel('Name (optional)').fill('docs')
  await form.getByRole('button', { name: 'Connect' }).click()
  await expect(row(page, 'docs').getByRole('status')).toHaveText('Connected')
}

const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
const answer = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble').last()

const methods = (s: LocalMcpServer) => s.requests.map((r) => r.method)

test('every tool the server lists, with its badges - the app-only one too; Refresh lists them again over the same connection', async ({
  page,
}) => {
  server = await startLocalMcpServer({ cors: '*', appTools: true })
  await mockGemini(page, () => ({ text: 'ok' }))
  await start(page)
  await addDocs(page, server.url)
  const docs = row(page, 'docs')
  // Connected: the button says what it does - no "Connect again" on a server that is connected.
  await expect(docs.getByRole('button', { name: 'Refresh tools' })).toBeVisible()
  await expect(docs.getByRole('button', { name: 'Connect again' })).toHaveCount(0)
  // What Refresh does is on the screen (a tooltip is not seen on a phone).
  await expect(docs.locator('[data-refresh-hint]')).toContainText('over the same connection')
  await docs.locator('summary').click()

  // Apps off: every tool is the model's (as before), and the one with an interface says it is
  // not shown.
  await expect(docs.locator('.mcp-tool')).toHaveCount(10)
  await expect(toolOf(page, 'docs__flights_search').locator('[data-badge="app"]')).toHaveText(
    'has an interface',
  )
  await expect(toolOf(page, 'docs__flights_search')).toContainText(
    'Its interface is not shown: apps are off for this server.',
  )
  await expect(toolOf(page, 'docs__echo').locator('[data-badge="destructive"]')).toHaveText(
    'may delete data',
  )
  await expect(toolOf(page, 'docs__secret')).toContainText('read-only')
  await expect(toolOf(page, 'docs__secret').locator('[data-badge="destructive"]')).toHaveCount(0)
  // What happens now, under the default mode ("Ask").
  await expect(toolOf(page, 'docs__secret')).toHaveAttribute('data-model', 'runs')
  await expect(toolOf(page, 'docs__echo')).toHaveAttribute('data-model', 'asks')
  await expect(toolOf(page, 'docs__echo')).toContainText('Now, for the assistant: asks you first')
  await expect(docs).toContainText('now: Ask')

  // Apps on: the app-only tool is still listed, as the app's only.
  await docs.getByRole('switch', { name: 'Apps of the server docs' }).check()
  await expect(docs.getByRole('status')).toHaveText('Connected')
  // Connected again: the list is drawn anew, closed.
  await docs.locator('summary').click()
  await expect(docs.locator('.mcp-tool')).toHaveCount(10)
  const refresh = toolOf(page, 'docs__flights_refresh')
  await expect(refresh).toContainText('for the app only')
  await expect(refresh.locator('.mono')).toHaveText('flights.refresh')
  await expect(refresh).toHaveAttribute('data-model', 'none')
  await expect(refresh).toHaveAttribute('data-app', 'runs')
  await expect(refresh).toContainText('Now, for its app: runs without asking')
  // The write an app may call asks in "Ask" for both.
  await expect(toolOf(page, 'docs__flights_book')).toHaveAttribute('data-app', 'asks')
  await expect(toolOf(page, 'docs__flights_search')).not.toContainText('Its interface is not shown')

  // The choices open, and a warning on a destructive "Always allow" (not saved yet).
  await toolOf(page, 'docs__echo').getByLabel('Permission for echo').selectOption('allow')
  await expect(toolOf(page, 'docs__echo').getByRole('alert')).toContainText(
    'may delete or change data',
  )
  await expect(toolOf(page, 'docs__echo')).toHaveAttribute('data-permission', 'mode')
  await render(page, 'mcp-tools', docs)
  await toolOf(page, 'docs__echo').getByRole('button', { name: 'Cancel' }).click()
  await expect(toolOf(page, 'docs__echo')).toHaveAttribute('data-permission', 'mode')
  await render(page, 'mcp-connected', docs)

  // Refresh: a new tools/list on the same connection - no new handshake.
  const initializes = methods(server).filter((m) => m === 'initialize').length
  const lists = methods(server).filter((m) => m === 'tools/list').length
  await docs.getByRole('button', { name: 'Refresh tools' }).click()
  await expect
    .poll(() => methods(server!).filter((m) => m === 'tools/list').length)
    .toBeGreaterThan(lists)
  expect(methods(server).filter((m) => m === 'initialize').length).toBe(initializes)
  await expect(docs.getByRole('status')).toHaveText('Connected')
  await expect(docs.locator('.mcp-tool')).toHaveCount(10)
})

test('a server that does not answer: "Connect again", no tools; the card at every width', async ({
  page,
}) => {
  const gone = await startLocalMcpServer({ cors: '*' })
  const url = gone.url
  await gone.close()
  await mockGemini(page, () => ({ text: 'ok' }))
  await start(page)
  await page.getByRole('button', { name: 'Add a server' }).click()
  const form = page.getByTestId('mcp-form')
  await form.getByLabel('Address').fill(url)
  await form.getByLabel('Name (optional)').fill('docs')
  await form.getByRole('button', { name: 'Connect' }).click()
  const docs = row(page, 'docs')
  await expect(docs).toHaveAttribute('data-status', 'error')
  await expect(docs.getByRole('button', { name: 'Connect again' })).toBeVisible()
  await expect(docs.getByRole('button', { name: 'Refresh tools' })).toHaveCount(0)
  await render(page, 'mcp-error', docs)
})

test('per tool: "Always allow" on a write runs without a card in Ask; "Always ask" asks in Auto; "Block" is not offered to the model', async ({
  page,
}) => {
  server = await startLocalMcpServer({ cors: '*' })
  const { calls } = await mockGemini(page, (c: GeminiCall) => {
    if (c.stage === 'planner') return plan('Use the server')
    if (c.stage !== 'executor') return { text: 'Done.' }
    const want = /write it/.test(c.user)
      ? 'docs__echo'
      : /read it/.test(c.user)
        ? 'docs__secret'
        : ''
    if (want && !c.functionResponses.some((r) => r.name === want))
      return { call: { name: want, args: want === 'docs__echo' ? { text: 'hi' } : {} } }
    return { text: 'Called.' }
  })
  await start(page)
  await addDocs(page, server.url)
  const docs = row(page, 'docs')
  await docs.locator('summary').click()

  // "Always allow" on a destructive tool: said first, saved on the second click.
  await toolOf(page, 'docs__echo').getByLabel('Permission for echo').selectOption('allow')
  await toolOf(page, 'docs__echo').getByRole('button', { name: 'Allow anyway' }).click()
  await expect(toolOf(page, 'docs__echo')).toHaveAttribute('data-permission', 'allow')
  await expect(toolOf(page, 'docs__echo')).toHaveAttribute('data-model', 'runs')
  // "Always ask" on a read-only tool.
  await toolOf(page, 'docs__secret').getByLabel('Permission for secret').selectOption('ask')
  await expect(toolOf(page, 'docs__secret')).toHaveAttribute('data-model', 'asks')

  // Ask (the default): the write runs, no card.
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  await send(page, 'write it')
  await expect(answer(page)).toHaveText('Done.')
  await expect(page.locator('.awr-approval')).toHaveCount(0)
  expect(server.calls.map((c) => c.name)).toEqual(['echo'])

  // Auto: the read-only tool still asks.
  await page.locator('.awr-mode').click()
  await page.getByRole('menuitemradio', { name: /^Auto Never ask/ }).click()
  await expect(page.locator('.awr-mode')).toHaveClass(/awr-mode--autopilot/)
  await send(page, 'read it')
  const card = page.locator('.awr-approval').first()
  await expect(card).toContainText('docs__secret')
  // No "Always allow" on the card of a tool set to "Always ask": it would undo the rule.
  await expect(card.getByRole('button', { name: 'Always allow' })).toHaveCount(0)
  expect(server.calls.map((c) => c.name)).toEqual(['echo'])
  await card.getByRole('button', { name: 'Allow once' }).click()
  await expect(answer(page)).toHaveText('Done.')
  expect(server.calls.map((c) => c.name)).toEqual(['echo', 'secret'])

  // The row follows the chat's mode.
  await openMcp(page)
  await docs.locator('summary').click()
  await expect(docs).toContainText('now: Auto')
  await expect(toolOf(page, 'docs__boom')).toHaveAttribute('data-model', 'runs')
  // Block: the model's next request carries no such tool.
  await toolOf(page, 'docs__echo').getByLabel('Permission for echo').selectOption('deny')
  await expect(toolOf(page, 'docs__echo')).toHaveAttribute('data-model', 'blocked')
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  const before = calls.length
  await send(page, 'write it')
  await expect(page.locator('.awr-msg--assistant .awr-msg__bubble')).toHaveCount(3)
  await expect(answer(page)).toHaveText('Done.')
  const later = calls.slice(before).filter((c) => c.stage === 'executor')
  expect(later.length).toBeGreaterThan(0)
  for (const c of later) {
    expect(c.tools).not.toContain('docs__echo')
    expect(c.tools).toContain('docs__secret')
  }
  expect(server.calls.map((c) => c.name)).toEqual(['echo', 'secret'])

  // Stored with the record: a reload keeps them.
  await page.reload()
  await openMcp(page)
  await expect(row(page, 'docs').getByRole('status')).toHaveText('Connected')
  await row(page, 'docs').locator('summary').click()
  await expect(toolOf(page, 'docs__echo')).toHaveAttribute('data-permission', 'deny')
  await expect(toolOf(page, 'docs__secret')).toHaveAttribute('data-permission', 'ask')
})

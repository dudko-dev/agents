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
/** The server card's list of tools opened (each group inside it has a summary of its own). */
const openTools = (server: Locator) => server.locator('details.tools > summary').click()

const render = async (page: Page, name: string, top: Locator) => {
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: width === 1280 ? 900 : 844 })
    // At the top of the screen, below whatever stays on it (the header, and the tabs on a wide
    // one): scrolled back until the element itself is what is drawn at its top edge.
    await top.evaluate((el) => {
      el.scrollIntoView({ block: 'start' })
      let box: Element | null = el.parentElement
      const scrolls = (e: Element) =>
        e.scrollHeight > e.clientHeight && /auto|scroll/.test(getComputedStyle(e).overflowY)
      while (box && !scrolls(box)) box = box.parentElement
      const scroller = box ?? document.scrollingElement
      for (let i = 0; i < 40; i++) {
        const r = el.getBoundingClientRect()
        const hit = document.elementFromPoint(r.left + 4, Math.max(r.top + 2, 0))
        if (hit && el.contains(hit)) break
        scroller?.scrollBy(0, -16)
      }
      scroller?.scrollBy(0, -8)
    })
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
  await openTools(docs)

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
  await openTools(docs)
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
  await openTools(docs)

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
  await openTools(docs)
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
  await openTools(row(page, 'docs'))
  await expect(toolOf(page, 'docs__echo')).toHaveAttribute('data-permission', 'deny')
  await expect(toolOf(page, 'docs__secret')).toHaveAttribute('data-permission', 'ask')
})

// ── Groups: a picker per group and one for all tools (Settings → MCP servers) ──────────────

const groupOf = (page: Page, group: string) => row(page, 'docs').locator(`[data-group="${group}"]`)
const pickerOf = (page: Page, kind: string) => row(page, 'docs').locator(`[data-picker="${kind}"]`)
/** Each row's stored choice, in order. */
const permissions = (rows: Locator) =>
  rows.locator('.mcp-tool').evaluateAll((els) => els.map((e) => e.getAttribute('data-permission')))
const GROUP_LABELS: Record<string, string> = {
  app: 'For the app only',
  write: 'Changes or deletes data',
  interactive: 'Interactive',
  read: 'Read-only',
}
const groupPicker = (page: Page, group: string) =>
  pickerOf(page, group).getByLabel(`Permission for every tool in “${GROUP_LABELS[group]}”`)

test('groups: each tool in the first group that fits, the risk first; a group’s choice sets each of its tools, one changed on its own makes it “Custom”; “All tools” sets every tool', async ({
  page,
}) => {
  server = await startLocalMcpServer({ cors: '*', appTools: true })
  await mockGemini(page, () => ({ text: 'ok' }))
  await start(page)
  await addDocs(page, server.url)
  const docs = row(page, 'docs')
  // Apps on: the app-only tools are not offered to the assistant - "For the app only".
  await docs.getByRole('switch', { name: 'Apps of the server docs' }).check()
  await expect(docs.getByRole('status')).toHaveText('Connected')
  await openTools(docs)
  const groups = docs.locator('[data-group]')
  await expect(groups).toHaveCount(4)
  expect(
    await groups.evaluateAll((els) =>
      els.map((e) => [e.getAttribute('data-group'), e.querySelector('h3')?.textContent]),
    ),
  ).toEqual([
    ['app', 'For the app only · 3'],
    ['write', 'Changes or deletes data · 4'],
    ['interactive', 'Interactive · 2'],
    ['read', 'Read-only · 1'],
  ])
  await expect(pickerOf(page, 'all').locator('h3')).toHaveText('All tools · 10')
  await expect(docs.locator('[data-groups-note]')).toContainText(
    'So “Always allow” on “Interactive” or “Read-only” never covers a tool that writes.',
  )
  // The first group that fits: an app-only tool that deletes is the app's; a write with an
  // interface is a write; badges stay on the rows.
  const inGroup = (group: string, name: string) =>
    groupOf(page, group).locator(`[data-tool-name="${name}"]`)
  await expect(inGroup('app', 'flights.cancel')).toHaveCount(1)
  await expect(inGroup('app', 'flights.cancel').locator('[data-badge="destructive"]')).toHaveCount(
    1,
  )
  await expect(inGroup('write', 'flights.book')).toHaveCount(1)
  await expect(inGroup('write', 'flights.book').locator('[data-badge="app"]')).toHaveCount(1)
  await expect(inGroup('interactive', 'flights.search')).toHaveCount(1)
  // A `ui://` page that is not an app is still an interface: read-only with one is interactive.
  await expect(inGroup('interactive', 'flights.bad')).toHaveCount(1)
  await expect(inGroup('read', 'secret')).toHaveCount(1)
  // What happens now, per group, under Ask (the default) - with how many when they differ.
  await expect(pickerOf(page, 'write').locator('[data-effects]')).toHaveText(
    'Now, for the assistant: asks you first · Now, for its app: asks you first',
  )
  await expect(pickerOf(page, 'app').locator('[data-effects]')).toHaveText(
    'Now, for its app: runs without asking (1), asks you first (2)',
  )
  await render(page, 'mcp-groups', docs.locator('details.tools > summary'))

  // A group's choice: each of its tools, nothing else.
  await groupPicker(page, 'interactive').selectOption('ask')
  const interactive = pickerOf(page, 'interactive')
  await expect(interactive).toHaveAttribute('data-permission', 'ask')
  expect(await permissions(groupOf(page, 'interactive'))).toEqual(['ask', 'ask'])
  expect(await permissions(groupOf(page, 'write'))).toEqual(['mode', 'mode', 'mode', 'mode'])
  expect(await permissions(groupOf(page, 'read'))).toEqual(['mode'])
  await expect(interactive.locator('[data-effects]')).toHaveText(
    'Now, for the assistant: asks you first · Now, for its app: asks you first',
  )
  // One of them changed on its own: "Custom" - shown, not a choice; the line gives the counts.
  await toolOf(page, 'docs__flights_search')
    .getByLabel('Permission for flights.search')
    .selectOption('deny')
  await expect(interactive).toHaveAttribute('data-permission', 'custom')
  await expect(groupPicker(page, 'interactive')).toHaveValue('custom')
  await expect(interactive.locator('option[value="custom"]')).toHaveText('Custom')
  await expect(interactive.locator('option[value="custom"]')).toBeDisabled()
  await expect(interactive.locator('[data-effects]')).toHaveText('Always ask: 1 · Block: 1')
  await expect(pickerOf(page, 'all')).toHaveAttribute('data-permission', 'custom')
  await expect(pickerOf(page, 'write')).toHaveAttribute('data-permission', 'mode')
  await render(page, 'mcp-group-custom', groupOf(page, 'interactive'))
  // Back to one choice from Custom.
  await groupPicker(page, 'interactive').selectOption('mode')
  expect(await permissions(groupOf(page, 'interactive'))).toEqual(['mode', 'mode'])
  await expect(interactive.locator('option[value="custom"]')).toHaveCount(0)

  // "All tools": every tool of the server at once.
  const all = pickerOf(page, 'all').getByLabel('Permission for every tool of docs')
  await all.selectOption('deny')
  expect(await permissions(docs)).toEqual(Array(10).fill('deny'))
  for (const group of Object.keys(GROUP_LABELS))
    await expect(pickerOf(page, group)).toHaveAttribute('data-permission', 'deny')
  await expect(toolOf(page, 'docs__echo')).toHaveAttribute('data-model', 'blocked')
  await expect(toolOf(page, 'docs__flights_refresh')).toHaveAttribute('data-app', 'blocked')
  // Stored per tool: a reload shows them as they were.
  await page.reload()
  await openMcp(page)
  await expect(row(page, 'docs').getByRole('status')).toHaveText('Connected')
  await openTools(row(page, 'docs'))
  expect(await permissions(row(page, 'docs'))).toEqual(Array(10).fill('deny'))
  await expect(pickerOf(page, 'all')).toHaveAttribute('data-permission', 'deny')
})

test('a group’s “Always allow” names first how many of its tools may delete data; the agent then runs them without a card; “All tools” → “Block” takes all of them away; a tool added later starts “By mode”', async ({
  page,
}) => {
  server = await startLocalMcpServer({ cors: '*' })
  server.addTool('notes_add', { annotations: { readOnlyHint: false, destructiveHint: false } })
  const { calls } = await mockGemini(page, (c: GeminiCall) => {
    if (c.stage === 'planner') return plan('Use the server')
    if (c.stage !== 'executor') return { text: 'Done.' }
    if (/write it/.test(c.user) && !c.functionResponses.some((r) => r.name === 'docs__echo'))
      return { call: { name: 'docs__echo', args: { text: 'hi' } } }
    return { text: 'Called.' }
  })
  await start(page)
  await addDocs(page, server.url)
  const docs = row(page, 'docs')
  await openTools(docs)
  const write = pickerOf(page, 'write')
  await expect(write.locator('h3')).toHaveText('Changes or deletes data · 3')

  // Two of its three tools may delete data: said first, nothing saved yet.
  await groupPicker(page, 'write').selectOption('allow')
  const warning = write.getByRole('alert')
  await expect(warning).toContainText(
    'Tools here that may delete or change data on the server: 2. With “Always allow” they run without asking, in every mode.',
  )
  expect(await permissions(groupOf(page, 'write'))).toEqual(['mode', 'mode', 'mode'])
  await render(page, 'mcp-group-warning', groupOf(page, 'write'))
  await warning.getByRole('button', { name: 'Cancel' }).click()
  await expect(write).toHaveAttribute('data-permission', 'mode')
  await expect(groupPicker(page, 'write')).toHaveValue('mode')
  await groupPicker(page, 'write').selectOption('allow')
  await write.getByRole('button', { name: 'Allow anyway' }).click()
  expect(await permissions(groupOf(page, 'write'))).toEqual(['allow', 'allow', 'allow'])
  await expect(toolOf(page, 'docs__echo')).toHaveAttribute('data-model', 'runs')
  // Nothing in "Read-only" may delete data: no warning.
  await groupPicker(page, 'read').selectOption('allow')
  await expect(pickerOf(page, 'read').getByRole('alert')).toHaveCount(0)
  await expect(pickerOf(page, 'read')).toHaveAttribute('data-permission', 'allow')

  // The agent's rules changed: under Ask, the write runs without a card.
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  await send(page, 'write it')
  await expect(answer(page)).toHaveText('Done.')
  await expect(page.locator('.awr-approval')).toHaveCount(0)
  expect(server.calls.map((c) => c.name)).toEqual(['echo'])

  // "All tools" → "Block": the model's next request carries none of the server's tools.
  await openMcp(page)
  await openTools(docs)
  await pickerOf(page, 'all').getByLabel('Permission for every tool of docs').selectOption('deny')
  expect(await permissions(docs)).toEqual(['deny', 'deny', 'deny', 'deny'])
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  const before = calls.length
  await send(page, 'write it')
  await expect(page.locator('.awr-msg--assistant .awr-msg__bubble')).toHaveCount(2)
  await expect(answer(page)).toHaveText('Done.')
  const later = calls.slice(before).filter((c) => c.stage === 'executor')
  expect(later.length).toBeGreaterThan(0)
  for (const c of later) expect(c.tools.filter((t) => t.startsWith('docs__'))).toEqual([])
  expect(server.calls.map((c) => c.name)).toEqual(['echo'])

  // A tool the server lists later starts "By mode" (no group rule is stored): its group, and
  // "All tools", show "Custom".
  server.addTool('notes_wipe')
  await openMcp(page)
  await openTools(docs)
  await docs.getByRole('button', { name: 'Refresh tools' }).click()
  await expect(toolOf(page, 'docs__notes_wipe')).toHaveAttribute('data-permission', 'mode')
  await expect(write).toHaveAttribute('data-permission', 'custom')
  await expect(write.locator('[data-effects]')).toHaveText('By mode: 1 · Block: 3')
  await expect(pickerOf(page, 'all')).toHaveAttribute('data-permission', 'custom')
  await expect(pickerOf(page, 'read')).toHaveAttribute('data-permission', 'deny')
})

test('300 tools: a group over 15 starts closed and its picker works closed; the filter narrows the rows, never what a picker sets; “All tools” sets all 300 - “Always allow” after its warning, “Block”', async ({
  page,
}) => {
  server = await startLocalMcpServer({ cors: '*' })
  const ui = (visibility?: string[]) => ({
    ui: { resourceUri: 'ui://bulk/view.html', ...(visibility ? { visibility } : {}) },
  })
  // 297 of its own beside echo, secret and boom: reads, writes, interactive and app-only ones.
  for (let i = 0; i < 297; i++) {
    const name = `tool_${String(i).padStart(3, '0')}`
    const kind = i % 4
    if (kind === 0) server.addTool(name, { annotations: { readOnlyHint: true } })
    else if (kind === 1) server.addTool(name)
    else if (kind === 2) server.addTool(name, { annotations: { readOnlyHint: true }, meta: ui() })
    else
      server.addTool(name, {
        annotations: { readOnlyHint: i % 8 === 3 },
        meta: ui(['app']),
      })
  }
  await mockGemini(page, () => ({ text: 'ok' }))
  await start(page)
  await addDocs(page, server.url)
  const docs = row(page, 'docs')
  await docs.getByRole('switch', { name: 'Apps of the server docs' }).check()
  await expect(docs.getByRole('status')).toHaveText('Connected')
  await openTools(docs)
  await expect(pickerOf(page, 'all').locator('h3')).toHaveText('All tools · 300')
  expect(
    await docs.locator('[data-group] h3').evaluateAll((els) => els.map((e) => e.textContent)),
  ).toEqual([
    'For the app only · 74',
    'Changes or deletes data · 76',
    'Interactive · 74',
    'Read-only · 76',
  ])
  // Every group is over 15: closed, and none of its rows drawn.
  for (const group of Object.keys(GROUP_LABELS))
    expect(
      await groupOf(page, group)
        .locator('details')
        .evaluate((d) => (d as HTMLDetailsElement).open),
    ).toBe(false)
  await expect(docs.locator('.mcp-tool')).toHaveCount(0)
  // A closed group's picker works.
  await groupPicker(page, 'read').selectOption('ask')
  await expect(pickerOf(page, 'read')).toHaveAttribute('data-permission', 'ask')
  await groupOf(page, 'read').locator('summary').click()
  await expect(groupOf(page, 'read').locator('.mcp-tool')).toHaveCount(76)
  expect(new Set(await permissions(groupOf(page, 'read')))).toEqual(new Set(['ask']))

  // The filter narrows the rows in each group (and opens the groups it finds one in); it says
  // that a picker still sets the whole group.
  await expect(docs).toContainText('The filter only narrows the list')
  const filter = docs.getByLabel('Find a tool by name')
  await filter.fill('tool_01')
  await expect(docs.locator('.mcp-tool')).toHaveCount(10)
  await expect(groupOf(page, 'write').locator('summary')).toHaveText('Matching: 2 of 76')
  await expect(groupOf(page, 'app').locator('summary')).toHaveText('Matching: 3 of 74')
  await expect(groupOf(page, 'write').locator('.mcp-tool')).toHaveCount(2)
  await groupPicker(page, 'write').selectOption('deny')
  await expect(pickerOf(page, 'write')).toHaveAttribute('data-permission', 'deny')
  await render(page, 'mcp-300-filtered', docs.locator('.mcp-filter'))
  await filter.fill('')
  await expect(groupOf(page, 'write').locator('.mcp-tool')).toHaveCount(76)
  expect(new Set(await permissions(groupOf(page, 'write')))).toEqual(new Set(['deny']))

  // "All tools" on all 300 (a server keeps up to 1,024 choices): "Always allow" names first how
  // many of them may delete data - nothing saved yet -, then sets every one, in one write.
  await expect(docs.locator('.mcp-tool')).toHaveCount(300)
  const all = pickerOf(page, 'all')
  const allPicker = all.getByLabel('Permission for every tool of docs')
  await allPicker.selectOption('allow')
  await expect(all.getByRole('alert')).toContainText(
    'Tools here that may delete or change data on the server: 113. With “Always allow” they run without asking, in every mode.',
  )
  expect(new Set(await permissions(docs))).toEqual(new Set(['mode', 'deny', 'ask']))
  await render(page, 'mcp-300-all-warning', all)
  await all.getByRole('button', { name: 'Allow anyway' }).click()
  await expect(all).toHaveAttribute('data-permission', 'allow')
  for (const group of Object.keys(GROUP_LABELS))
    await expect(pickerOf(page, group)).toHaveAttribute('data-permission', 'allow')
  const allowed = await permissions(docs)
  expect([allowed.length, new Set(allowed)]).toEqual([300, new Set(['allow'])])
  await expect(all.getByRole('alert')).toHaveCount(0)
  await expect(all.locator('[data-effects]')).toHaveText(
    'Now, for the assistant: runs without asking · Now, for its app: runs without asking',
  )
  await expect(toolOf(page, 'docs__tool_001')).toHaveAttribute('data-model', 'runs')
  await render(page, 'mcp-300-all-allow', all)
  // "Block" on all 300.
  await allPicker.selectOption('deny')
  await expect(all).toHaveAttribute('data-permission', 'deny')
  const blocked = await permissions(docs)
  expect([blocked.length, new Set(blocked)]).toEqual([300, new Set(['deny'])])
  await expect(toolOf(page, 'docs__tool_001')).toHaveAttribute('data-model', 'blocked')
  // "By mode" for all of them.
  await allPicker.selectOption('mode')
  await expect(all).toHaveAttribute('data-permission', 'mode')
  for (const group of Object.keys(GROUP_LABELS))
    await expect(pickerOf(page, group)).toHaveAttribute('data-permission', 'mode')
})

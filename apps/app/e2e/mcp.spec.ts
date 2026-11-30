import type { Page } from '@playwright/test'
import { startLocalMcp, startLocalMcpServer, type LocalMcp } from './servers.ts'
import { findAtRest, findInReact } from './at-rest.ts'
import { connectGoogle, mockGemini, plan, sidewaysScroll, type GeminiCall } from './providers.ts'
import { expect, test } from './test.ts'

/**
 * The person's own MCP servers, end to end: the built app in a real page, the core's Streamable
 * HTTP connector and OAuth provider, and REAL servers on loopback (`@dudko.dev/test-servers`: an
 * MCP server, and the authorization server that guards it). Only the model is scripted.
 * Under the site's headers (`test:e2e:site`) these also prove the policy: a loopback server is
 * reached, and nothing the app does is refused.
 */
const servers: { close: () => Promise<void> }[] = []
test.afterEach(async () => {
  for (const s of servers.splice(0)) await s.close().catch(() => {})
})
const started = async <T extends { close: () => Promise<void> }>(
  server: Promise<T>,
): Promise<T> => {
  const s = await server
  servers.push(s)
  return s
}

const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
const answer = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble').last()

/** Onboard with Google, open the chat, then Settings → MCP servers. */
const openMcp = async (page: Page) => {
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'MCP servers' }).click()
  await expect(page.getByRole('heading', { name: 'MCP servers' })).toBeVisible()
}

const addServer = async (
  page: Page,
  input: {
    url: string
    name?: string
    auth?: 'None' | 'Headers' | 'Sign in (OAuth)'
    headers?: [string, string][]
  },
) => {
  await page.getByRole('button', { name: 'Add a server' }).click()
  const form = page.getByTestId('mcp-form')
  await form.getByLabel('Address').fill(input.url)
  if (input.name) await form.getByLabel('Name (optional)').fill(input.name)
  if (input.auth) await form.getByRole('radio', { name: input.auth }).check()
  for (const [i, [name, value]] of (input.headers ?? []).entries()) {
    if (i > 0) await form.getByRole('button', { name: 'Add a header' }).click()
    await form.getByLabel('Header name').nth(i).fill(name)
    await form.getByLabel('Value').nth(i).fill(value)
  }
  await form.getByRole('button', { name: 'Connect' }).click()
  return form
}

const row = (page: Page, name: string) => page.locator(`[data-mcp="${name}"]`)

test('a server without authorization: connected, its tools listed; in a run a read-only tool goes, another asks first', async ({
  page,
}) => {
  const mcp = await started(startLocalMcpServer({ cors: '*' }))
  const { calls } = await mockGemini(page, (c: GeminiCall) => {
    if (c.stage === 'planner') return plan('Ask the server')
    if (c.stage !== 'executor') return { text: `Done: ${/echo:[\w-]+/.exec(c.user)?.[0] ?? '?'}` }
    const done = c.functionResponses.map((r) => r.name)
    if (!done.includes('docs__secret')) return { call: { name: 'docs__secret', args: {} } }
    if (!done.includes('docs__echo'))
      return { call: { name: 'docs__echo', args: { text: 'hello-mcp' } } }
    return { text: 'Both called.' }
  })
  // The connector is a chunk of its own: nothing of it is fetched before the section is opened.
  const connector: string[] = []
  page.on('request', (r) => {
    if (/\/assets\/manager-[\w-]+\.js$/.test(r.url())) connector.push(r.url())
  })
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  await page.getByRole('button', { name: 'Settings' }).click()
  expect(connector).toEqual([])
  await page.getByRole('tab', { name: 'MCP servers' }).click()
  await expect(page.getByText('No servers yet.')).toBeVisible()
  expect(connector.length).toBe(1)

  await addServer(page, { url: mcp.url, name: 'docs' })
  await expect(row(page, 'docs').getByRole('status')).toHaveText('Connected')
  await row(page, 'docs').locator('details.tools > summary').click()
  // Namespaced as the core does, and which of them only read.
  // `echo` says nothing of itself: not read-only, and so destructive (MCP's default).
  await expect(row(page, 'docs').locator('[data-tool="docs__echo"] .badge')).toHaveText(
    'may delete data',
  )
  await expect(row(page, 'docs').locator('[data-tool="docs__secret"] .badge')).toHaveText(
    'read-only',
  )
  expect(await sidewaysScroll(page)).toBe(0)

  await page.getByRole('button', { name: 'Back to the chat' }).click()
  await send(page, 'Use the server')
  // `docs__secret` is read-only: no card. `docs__echo` is not: it asks, showing what it sends.
  const card = page.locator('.awr-approval').first()
  await expect(card).toContainText('docs__echo')
  await expect(card).toContainText('hello-mcp')
  expect(mcp.calls.map((c) => c.name)).toEqual(['secret'])
  await card.getByRole('button', { name: 'Allow once' }).click()
  await expect(answer(page)).toHaveText('Done: echo:hello-mcp')
  expect(mcp.calls.map((c) => c.name)).toEqual(['secret', 'echo'])
  expect(calls.find((c) => c.stage === 'executor')?.tools).toEqual(
    expect.arrayContaining(['docs__echo', 'docs__secret', 'run_js']),
  )

  // Switched off: not connected, and its tools are no longer the assistant's.
  await page.getByRole('button', { name: 'Settings' }).click()
  await row(page, 'docs').getByRole('switch', { name: 'Use the server docs' }).uncheck()
  await expect(row(page, 'docs').getByRole('status')).toHaveText('Off')
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  const before = calls.length
  await send(page, 'Again')
  await expect(answer(page)).toContainText('Done:')
  const later = calls.slice(before).find((c) => c.stage === 'executor')
  expect(later?.tools.filter((t) => t.startsWith('docs__'))).toEqual([])
})

test('header authorization: the server gets the header; its value is in the vault and nowhere else; a reload reconnects; removing forgets it', async ({
  page,
}) => {
  const SECRET = 'hdr-secret-Zx81-do-not-leak'
  const mcp = await started(startLocalMcpServer({ cors: '*', requireAuth: true }))
  mcp.validTokens.add(SECRET)
  const logged: string[] = []
  page.on('console', (m) => logged.push(m.text()))
  const seen: string[] = []
  page.on('request', (r) => seen.push(r.url()))
  await mockGemini(page)
  await openMcp(page)

  // Without the header the server refuses: said in words, with what to do.
  await addServer(page, { url: mcp.url, name: 'plain' })
  await expect(row(page, 'plain').getByRole('alert')).toHaveText(
    'The server refused the request (401). Check the headers, or choose sign-in.',
  )
  page.once('dialog', (d) => void d.accept())
  await row(page, 'plain').getByRole('button', { name: 'Remove' }).click()
  await expect(row(page, 'plain')).toHaveCount(0)

  const form = page.getByTestId('mcp-form')
  await page.getByRole('button', { name: 'Add a server' }).click()
  await form.getByLabel('Address').fill(mcp.url)
  await form.getByLabel('Name (optional)').fill('vault')
  await form.getByRole('radio', { name: 'Headers' }).check()
  // Masked as typed, with the eye to look.
  const value = form.getByLabel('Value')
  await expect(value).toHaveAttribute('type', 'password')
  await value.fill(`Bearer ${SECRET}`)
  await form.getByRole('button', { name: 'Show' }).click()
  await expect(value).toHaveAttribute('type', 'text')
  await form.getByRole('button', { name: 'Hide' }).click()
  await form.getByRole('button', { name: 'Connect' }).click()
  // The server took the header: it answers only a request that carries the token.
  await expect(row(page, 'vault').getByRole('status')).toHaveText('Connected')
  await expect(row(page, 'vault')).toContainText('Headers: Authorization')
  await expect(row(page, 'vault')).not.toContainText(SECRET)

  const atRest = await findAtRest(page, SECRET)
  expect(atRest.where).toEqual([])
  // The scan reached the vault's row for this server, and the list in localStorage.
  expect(atRest.rows.some((r) => /agent-app\/secrets: app:mcp:[\w-]+:headers/.test(r))).toBe(true)
  expect(atRest.rows.some((r) => r.startsWith('web storage agent-app:mcp-servers'))).toBe(true)
  expect(await findInReact(page, SECRET)).toEqual([])
  expect(logged.filter((l) => l.includes(SECRET))).toEqual([])
  expect(seen.filter((u) => u.includes(SECRET))).toEqual([])

  // A reload: the list is remembered, the header read from the vault, the server connected.
  await page.reload()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'MCP servers' }).click()
  await expect(row(page, 'vault').getByRole('status')).toHaveText('Connected')

  // Removing the server removes what was stored for it.
  page.once('dialog', (d) => void d.accept())
  await row(page, 'vault').getByRole('button', { name: 'Remove' }).click()
  await expect(row(page, 'vault')).toHaveCount(0)
  const after = await findAtRest(page, SECRET)
  expect(after.rows.filter((r) => r.includes('app:mcp:'))).toEqual([])
  expect(await page.evaluate(() => localStorage.getItem('agent-app:mcp-servers'))).toBe('[]')
})

/** The consent page of the test authorization server: it has none, so the test answers "yes". */
const approveAt = async (page: Page, mcp: LocalMcp, answerWith?: Record<string, string>) => {
  await page.route(`${mcp.issuer}/authorize*`, async (route) => {
    const asked = new URL(route.request().url())
    const back = new URL(asked.searchParams.get('redirect_uri')!)
    for (const [k, v] of Object.entries(answerWith ?? { code: 'the-code' }))
      back.searchParams.set(k, v)
    back.searchParams.set('state', asked.searchParams.get('state') ?? '')
    await route.fulfill({ status: 302, headers: { location: back.href } })
  })
}

test('OAuth: sign in at the server, come back connected; tokens only in the vault; a reload reconnects without signing in again; removing forgets them', async ({
  page,
}) => {
  const mcp = await started(startLocalMcp({ cors: '*', requireAuth: true }))
  await approveAt(page, mcp)
  await mockGemini(page)
  await openMcp(page)
  await addServer(page, { url: mcp.url, name: 'guarded', auth: 'Sign in (OAuth)' })
  await expect(row(page, 'guarded').getByRole('status')).toHaveText('Sign-in needed')
  expect(mcp.registrations()).toBe(1)

  await row(page, 'guarded').getByRole('button', { name: 'Sign in' }).click()
  // Back in the app, on its servers, with the answer already out of the address.
  await expect(row(page, 'guarded').getByRole('status')).toHaveText('Connected')
  expect(new URL(page.url()).search).toBe('')
  expect(new URL(page.url()).pathname).toBe('/app/')
  expect(mcp.grants()).toEqual(['authorization_code'])
  await row(page, 'guarded').locator('details.tools > summary').click()
  await expect(row(page, 'guarded').locator('[data-tool="guarded__echo"]')).toBeVisible()

  // The tokens at rest: the vault's encrypted rows only.
  const [token] = [...mcp.validTokens]
  expect(token).toBeTruthy()
  const atRest = await findAtRest(page, token)
  expect(atRest.where).toEqual([])
  expect(atRest.rows.some((r) => r.includes('agent-app/secrets: mcp-oauth:'))).toBe(true)
  expect(await page.evaluate(() => localStorage.getItem('agent-app:mcp-oauth-pending'))).toBeNull()

  // A reload: no new sign-in, no new registration - the stored token is used.
  await page.reload()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'MCP servers' }).click()
  await expect(row(page, 'guarded').getByRole('status')).toHaveText('Connected')
  expect(mcp.registrations()).toBe(1)
  expect(mcp.grants()).toEqual(['authorization_code'])

  page.once('dialog', (d) => void d.accept())
  await row(page, 'guarded').getByRole('button', { name: 'Remove' }).click()
  await expect(row(page, 'guarded')).toHaveCount(0)
  const after = await findAtRest(page, token)
  expect(after.rows.filter((r) => r.includes('mcp-oauth:'))).toEqual([])
})

test('OAuth: a sign-in the server refused is said in words, and an answer nobody asked for is not used', async ({
  page,
}) => {
  const mcp = await started(startLocalMcp({ cors: '*', requireAuth: true }))
  await approveAt(page, mcp, { error: 'access_denied', error_description: 'the user said no' })
  await mockGemini(page)
  await openMcp(page)
  await addServer(page, { url: mcp.url, name: 'guarded', auth: 'Sign in (OAuth)' })
  await row(page, 'guarded').getByRole('button', { name: 'Sign in' }).click()
  await expect(row(page, 'guarded').getByRole('alert')).toHaveText(
    'Sign-in was not completed. Try again.',
  )
  await expect(page.getByText('the user said no')).toHaveCount(0)
  expect(new URL(page.url()).search).toBe('')
  expect(mcp.grants()).toEqual([])
  // An answer in the address without a sign-in started here: the app opens as usual, exchanges nothing.
  await page.goto('./?code=planted&state=planted')
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  expect(mcp.grants()).toEqual([])
})

test('a server that cannot be reached, one that refuses this origin, and an address that is not allowed: each said in words', async ({
  page,
}) => {
  // No CORS headers at all: the browser gives the page no answer.
  const closed = await started(startLocalMcpServer({}))
  const requested: string[] = []
  page.on('request', (r) => requested.push(r.url()))
  await mockGemini(page)
  await openMcp(page)
  const origin = new URL(page.url()).origin
  const noAnswer = `No answer from the server. It is unreachable, or it does not allow requests from ${origin} (its CORS settings must allow this address).`

  await addServer(page, { url: closed.url, name: 'nocors' })
  await expect(row(page, 'nocors').getByRole('alert')).toHaveText(noAnswer)
  await expect(row(page, 'nocors').getByRole('status')).toHaveText('Not connected')
  // Nothing listens on this port.
  await addServer(page, { url: 'http://127.0.0.1:9/mcp', name: 'down' })
  await expect(row(page, 'down').getByRole('alert')).toHaveText(noAnswer)
  await expect(page.getByText(/Failed to fetch|TypeError|NetworkError/)).toHaveCount(0)

  // Mixed content, a scheme, a secret in the address, the same server twice: refused before any request.
  const before = requested.length
  const form = await addServer(page, { url: 'http://mcp.example.com/mcp' })
  await expect(form.getByRole('alert')).toHaveText(
    'Only https:// addresses can be used (http:// works for localhost only).',
  )
  for (const url of ['ftp://example.com/mcp', 'https://user:pw@example.com/mcp', 'example']) {
    await form.getByLabel('Address').fill(url)
    await form.getByRole('button', { name: 'Connect' }).click()
    await expect(form.getByRole('alert')).toHaveText(
      'Enter a web address like https://example.com/mcp, without a user name or password in it.',
    )
  }
  await form.getByLabel('Address').fill(closed.url)
  await form.getByRole('button', { name: 'Connect' }).click()
  await expect(form.getByRole('alert')).toHaveText('This server is already in the list.')
  expect(requested.slice(before).filter((u) => u.includes('example.com'))).toEqual([])
  await expect(page.locator('[data-mcp]')).toHaveCount(2)
  expect(await sidewaysScroll(page)).toBe(0)
})

test('Delete everything on this device clears the servers, their headers and sign-ins, and the skills', async ({
  page,
}) => {
  const SECRET = 'hdr-secret-to-be-deleted'
  const mcp = await started(startLocalMcpServer({ cors: '*', requireAuth: true }))
  mcp.validTokens.add(SECRET)
  const guarded = await started(startLocalMcp({ cors: '*', requireAuth: true }))
  await approveAt(page, guarded)
  await mockGemini(page)
  await openMcp(page)
  await addServer(page, {
    url: mcp.url,
    name: 'vault',
    auth: 'Headers',
    headers: [['Authorization', `Bearer ${SECRET}`]],
  })
  await expect(row(page, 'vault').getByRole('status')).toHaveText('Connected')
  await addServer(page, { url: guarded.url, name: 'guarded', auth: 'Sign in (OAuth)' })
  await row(page, 'guarded').getByRole('button', { name: 'Sign in' }).click()
  await expect(row(page, 'guarded').getByRole('status')).toHaveText('Connected')
  await page.getByRole('tab', { name: 'Skills' }).click()
  await page.getByTestId('skill-file').setInputFiles({
    name: 'house-style.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# House style\n\nWrite short sentences.\n'),
  })
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(page.locator('[data-skill="house-style"]')).toBeVisible()
  const stored = await findAtRest(page, SECRET)
  for (const part of ['app:mcp:', 'mcp-oauth:', 'agent-app-skills/', 'agent-app:mcp-servers'])
    expect(
      stored.rows.some((r) => r.includes(part)),
      part,
    ).toBe(true)

  await page.getByRole('tab', { name: 'App and data' }).click()
  await page.getByRole('button', { name: 'Delete everything on this device' }).click()
  // The confirmation offers a backup first; this test deletes.
  await page
    .getByTestId('delete-dialog')
    .getByRole('button', { name: 'Delete everything', exact: true })
    .click()
  await expect(page.getByRole('heading', { name: 'Your assistant, in this browser' })).toBeVisible()
  const left = (await findAtRest(page, SECRET)).rows
  for (const part of [
    'app:mcp:',
    'mcp-oauth:',
    'agent-app-skills/',
    'agent-app:mcp',
    'house-style',
  ])
    expect(
      left.filter((r) => r.includes(part)),
      part,
    ).toEqual([])
})

test('the MCP settings on a phone: 390 and 320 px, no sideways scroll, controls tall enough to touch', async ({
  page,
}) => {
  const mcp = await started(startLocalMcpServer({ cors: '*' }))
  await mockGemini(page)
  await page.setViewportSize({ width: 390, height: 780 })
  await openMcp(page)
  await addServer(page, { url: mcp.url, name: 'a-rather-long-server-name' })
  await expect(page.locator('[data-mcp]').getByRole('status')).toHaveText('Connected')
  await page.locator('[data-mcp] details.tools > summary').click()
  await page.getByRole('button', { name: 'Add a server' }).click()
  await page.getByRole('radio', { name: 'Headers' }).check()
  await page.getByRole('button', { name: 'Add a header' }).click()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 780 })
    expect(await sidewaysScroll(page), `${width}px`).toBe(0)
    const heights = await page
      .locator(
        '.settings button:visible, .settings input:visible, .settings .switch, .settings summary',
      )
      .evaluateAll((els) =>
        els.map((el) => ({
          what: `${el.tagName} ${el.className} ${(el.textContent ?? '').slice(0, 20)}`,
          // A radio or a checkbox is touched by its label's row.
          height: (/^(radio|checkbox)$/.test((el as HTMLInputElement).type)
            ? (el.closest('label') ?? el)
            : el
          ).getBoundingClientRect().height,
        })),
      )
    for (const h of heights) expect(h.height, `${width}px ${h.what}`).toBeGreaterThanOrEqual(40)
  }
})

import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { startLocalMcpServer, type LocalMcpServer } from './servers.ts'
import { findAtRest, findInReact } from './at-rest.ts'
import { connectGoogle, mockGemini, plan, sidewaysScroll, type GeminiCall } from './providers.ts'
import { expect, test } from './test.ts'

/**
 * What a person's MCP server may do besides its tools, end to end - the built app, the core's
 * connector and a REAL server on loopback (`@dudko.dev/test-servers`), only the model scripted:
 *
 * - a question during a tool call (MCP elicitation): a form in the chat, answered there; the
 *   answer goes to that server and to nothing else - not the model, not the page once sent, not
 *   the device;
 * - the server's skills (experimental), off until the person turns them on for that server:
 *   then offered to the assistant, and a skill's text reaches the model only after the person
 *   allowed it on the consent card.
 *
 * `MCP_RENDERS=<dir>` writes the renders (dark, twice the pixels) at 390, 1280 and 320 px.
 */
const RENDERS = process.env.MCP_RENDERS
test.use({ deviceScaleFactor: RENDERS ? 2 : 1, colorScheme: 'dark' })

const render = async (page: Page, name: string, top?: Locator) => {
  for (const width of [390, 1280, 320]) {
    await page.setViewportSize({ width, height: width === 1280 ? 900 : 844 })
    // What the render is of, from its head (the chat follows the end of the transcript).
    await top?.evaluate((el) => el.scrollIntoView({ block: 'start' }))
    expect(await sidewaysScroll(page), `${name} at ${width}`).toBe(0)
    if (!RENDERS) continue
    mkdirSync(RENDERS, { recursive: true })
    await page.screenshot({ path: join(RENDERS, `${name}-${width}.png`) })
  }
  await page.setViewportSize({ width: 1280, height: 900 })
}

let server: LocalMcpServer | undefined
test.afterEach(async () => {
  await server?.close().catch(() => {})
  server = undefined
})

const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
const answer = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble').last()
const row = (page: Page, name: string) => page.locator(`[data-mcp="${name}"]`)

/** Onboard with Google, then add the server as `name` in Settings → MCP servers. */
const addServer = async (page: Page, url: string, name: string) => {
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'MCP servers' }).click()
  await page.getByRole('button', { name: 'Add a server' }).click()
  const form = page.getByTestId('mcp-form')
  await form.getByLabel('Address').fill(url)
  await form.getByLabel('Name (optional)').fill(name)
  await form.getByRole('button', { name: 'Connect' }).click()
  await expect(row(page, name).getByRole('status')).toHaveText('Connected')
}

test("a server's question: a form in the chat, the answer to that server only - never to the model, the page or the device", async ({
  page,
}) => {
  server = await startLocalMcpServer({ cors: '*', elicitationTools: true, protocol: 'dual' })
  // The server keeps the answer out of its tool result: nothing but the app could put it anywhere.
  server.elicitationFaults.quietResult = true
  const { calls } = await mockGemini(page, (c: GeminiCall) => {
    if (c.stage === 'planner') return plan('Ask the server')
    if (c.stage === 'executor')
      return c.functionResponses.length === 0
        ? { call: { name: 'asks__elicit_form', args: {} } }
        : { text: 'The server answered.' }
    if (c.stage === 'replanner')
      return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
    return { text: 'All done.' }
  })
  const logged: string[] = []
  page.on('console', (m) => logged.push(m.text()))
  await addServer(page, server.url, 'asks')
  // Forms only: the capability says so, and nothing of URL mode is declared.
  const declared = server.initializeCapabilities.at(-1) as { elicitation?: unknown }
  expect(declared.elicitation).toEqual({ form: {} })
  // The section says what a question is, and where its answer goes.
  await expect(page.getByText('During a tool call a server may ask you')).toBeVisible()
  await page.getByRole('button', { name: 'Back to the chat' }).click()

  await send(page, 'Fill in my profile')
  // The tool is not read-only: the consent card first (ask before changes), then the question.
  await page.locator('.awr-approval').getByRole('button', { name: 'Allow once' }).click()
  const card = page.locator('.awr-elicit')
  await expect(card).toBeVisible({ timeout: 30_000 })
  await expect(card.locator('.awr-elicit__head')).toContainText(
    'The MCP server “asks” asks for your input',
  )
  await expect(card.locator('.awr-elicit__from')).toHaveText('From the server “asks”')
  await expect(card.locator('.awr-elicit__message')).toHaveText('Fill in the profile')
  await expect(card.getByLabel('Score')).toHaveValue('5')
  await render(page, 'mcp-question', card)

  // A rule the form breaks is said before anything is sent.
  await card.getByRole('button', { name: 'Submit' }).click()
  await expect(card.locator('.awr-elicit__fix')).toHaveText('Fields to correct: 2')
  expect(server.elicitations.flatMap((r) => Object.keys(r.responses ?? {}))).toEqual([])

  const TYPED = 'Qm-typed-answer-5502'
  await card.getByLabel('Name').fill(TYPED)
  await card.getByLabel('Email').fill('qm5502@example.test')
  await card.getByRole('button', { name: 'Submit' }).click()
  await expect(answer(page)).toHaveText('All done.', { timeout: 45_000 })
  await expect(card).toHaveCount(0)

  // The server got the form's answer.
  const answered = server.elicitations.flatMap((r) =>
    r.responses?.profile ? [r.responses.profile] : [],
  )
  expect(answered).toEqual([
    expect.objectContaining({
      action: 'accept',
      content: expect.objectContaining({ name: TYPED, email: 'qm5502@example.test' }),
    }),
  ])
  // And nothing else did: not the model, not the page (the activity opened), not React, not the
  // device (the saved chat included), not the console.
  await page.locator('.awr-activity__summary').last().click()
  await expect
    .poll(async () => (await findAtRest(page, 'Fill in my profile')).where.length)
    .toBeGreaterThan(0)
  for (const typed of [TYPED, 'qm5502@example.test']) {
    expect(
      calls.some((c) => c.raw.includes(typed)),
      `${typed} went to the model`,
    ).toBe(false)
    expect(await page.content()).not.toContain(typed)
    expect((await findAtRest(page, typed)).where).toEqual([])
    expect(await findInReact(page, typed)).toEqual([])
    expect(logged.filter((l) => l.includes(typed))).toEqual([])
  }
})

test("a server's skills: off until turned on for it; then offered, and its text reaches the model only once the person allowed it", async ({
  page,
}) => {
  server = await startLocalMcpServer({ cors: '*', skills: true, protocol: 'dual' })
  const SKILL = 'team/git-workflow'
  const BODY = 'GIT-WORKFLOW-BODY'
  const { calls } = await mockGemini(page, (c: GeminiCall) => {
    if (c.stage === 'planner')
      return c.system.includes(`- ${SKILL}:`)
        ? {
            text: JSON.stringify({
              thought: 'Follow the team skill.',
              steps: [{ description: 'Name the branch' }],
              skills: [SKILL],
            }),
          }
        : plan('Name the branch')
    if (c.stage === 'executor')
      return { text: c.system.includes(BODY) ? 'Branch: feature/x' : 'Branch: x' }
    if (c.stage === 'replanner')
      return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
    return { text: c.user.includes('feature/x') ? 'feature/x' : 'x' }
  })
  await addServer(page, server.url, 'team')
  // Off by default: nothing of the extension asked for, the 2025 handshake as before.
  await expect(row(page, 'team').locator('[data-mcp-skills]')).toHaveAttribute(
    'data-mcp-skills',
    'off',
  )
  expect(server.requests.map((r) => r.method)).not.toContain('skills/list')
  expect(server.requests.every((r) => r.era === 'legacy')).toBe(true)

  await row(page, 'team').getByRole('switch', { name: 'Skills of the server team' }).check()
  await expect(row(page, 'team').locator('[data-mcp-skills]')).toHaveAttribute(
    'data-mcp-skills',
    'on',
  )
  await expect(row(page, 'team').getByRole('status')).toHaveText('Connected')
  await expect.poll(() => server!.requests.map((r) => r.method)).toContain('skills/list')
  // Listed, not read: no skill's text has left the server yet.
  expect(server.skillReads).toEqual([])
  expect(server.skillGets).toEqual([])
  await render(page, 'mcp-skills-setting')

  await page.getByRole('button', { name: 'Back to the chat' }).click()
  await send(page, 'Which branch name?')
  const card = page.locator('.awr-approval--skill')
  await expect(card).toContainText('The server “team” offers the skill “git-workflow”', {
    timeout: 30_000,
  })
  await expect(card).toContainText('Instructions written by the server “team”, not by you.')
  // Before the yes, the text is nowhere in what the model was sent.
  expect(calls.some((c) => c.raw.includes(BODY))).toBe(false)
  await card.locator('summary').click()
  await expect(card.locator('.awr-approval__body')).toContainText(BODY)
  await render(page, 'mcp-skill-consent')
  await card.getByRole('button', { name: 'Allow once' }).click()
  await expect(answer(page)).toHaveText('feature/x', { timeout: 45_000 })
  // The executor read it, under the core's third-party preamble that names the server.
  const executor = calls.find((c) => c.stage === 'executor' && c.system.includes(BODY))
  expect(executor?.system).toContain('[A skill from the MCP server "team"')
})

test('a skill declined: its text never reaches the model, and the run goes on without it', async ({
  page,
}) => {
  server = await startLocalMcpServer({ cors: '*', skills: true, protocol: 'dual' })
  const SKILL = 'team/git-workflow'
  const BODY = 'GIT-WORKFLOW-BODY'
  const { calls } = await mockGemini(page, (c: GeminiCall) => {
    if (c.stage === 'planner')
      return c.system.includes(`- ${SKILL}:`)
        ? {
            text: JSON.stringify({
              thought: 'Follow the team skill.',
              steps: [{ description: 'Name the branch' }],
              skills: [SKILL],
            }),
          }
        : plan('Name the branch')
    if (c.stage === 'replanner')
      return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
    return { text: 'Branch: x' }
  })
  await addServer(page, server.url, 'team')
  await row(page, 'team').getByRole('switch', { name: 'Skills of the server team' }).check()
  await expect.poll(() => server!.requests.map((r) => r.method)).toContain('skills/list')
  await page.getByRole('button', { name: 'Back to the chat' }).click()
  await send(page, 'Which branch name?')
  const card = page.locator('.awr-approval--skill')
  await expect(card).toBeVisible({ timeout: 30_000 })
  await card.getByRole('button', { name: 'Deny' }).click()
  await expect(answer(page)).toHaveText('Branch: x', { timeout: 45_000 })
  expect(calls.some((c) => c.raw.includes(BODY))).toBe(false)
})

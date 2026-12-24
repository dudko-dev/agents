import { expect, test, type Page } from '@playwright/test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import type { FileChange, Review } from '../src/tools/write-tools.ts'
import { planJson } from '../tests/helpers/scripted-model.ts'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createAgentRunner } from '../src/agent-runner.ts'
import { createLocalGateway } from '../src/gateway.ts'
import { BRIDGE_BASE_URL, type HostMessage } from '../src/protocol.ts'
import { runProcess, shellOf } from '../src/tools/process.ts'
import { createViewChannel, webviewHtml } from '../src/view-channel.ts'
import { createKeyStore } from '../src/keys.ts'
import { createSetup } from '../src/setup.ts'
import { fsHost, tempDir } from '../tests/helpers/fs-host.ts'
import { readFileScript, scriptedModel } from '../tests/helpers/scripted-model.ts'

/**
 * The chat's webview as VS Code shows it: the built page (`dist/webview/`) under the view's HTML
 * and Content-Security-Policy (`webviewHtml`), `acquireVsCodeApi` stood in for by the test, and the
 * host's side in this process - the view's channel, the bridge, the local gateway, the real Node
 * agent on a scripted model over a real folder. A message typed into `<dd-agent-chat>` becomes a
 * turn; its plan, its `read_file` call and its answer are drawn. Nothing on the page reaches the
 * network: every request of the chat goes through `postMessage`.
 */

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'webview')
const TYPES: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css' }

let server: Server
let origin: string
let session: string | undefined

test.beforeAll(async () => {
  server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x')
    if (url.pathname === '/view.html') {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end(
        webviewHtml({
          cspSource: origin,
          nonce: 'test-nonce',
          scriptUri: `${origin}/main.js`,
          styleUri: `${origin}/webview.css`,
          lang: 'en',
          preamble:
            'window.acquireVsCodeApi = () => ({ postMessage: (m) => window.toHost(JSON.parse(JSON.stringify(m))) })',
        }),
      )
      return
    }
    const file = path.join(dist, path.normalize(url.pathname))
    if (!file.startsWith(dist)) return void res.writeHead(404).end()
    try {
      const body = await readFile(file)
      res.writeHead(200, {
        'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      })
      res.end(body)
    } catch {
      res.writeHead(404).end()
    }
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
test.afterAll(() => new Promise<void>((r) => server.close(() => r())))

/** The host's side for one page: the channel over the gateway and a scripted agent. */
const openView = async (
  page: Page,
  gateway: ReturnType<typeof createLocalGateway>,
  context?: () => Record<string, string>,
) => {
  const commands: string[] = []
  let chain = Promise.resolve()
  const channel = createViewChannel({
    handler: gateway.handle,
    // In order, as VS Code delivers them.
    post: (m: HostMessage) => {
      chain = chain.then(() =>
        page.evaluate((msg) => window.postMessage(msg, '*'), m).catch(() => {}),
      )
    },
    lang: () => 'en',
    session: () => session,
    setSession: (id) => void (session = id),
    onCommand: (c) => void commands.push(c),
    ...(context ? { context } : {}),
  })
  await page.exposeFunction('toHost', (raw: unknown) => channel.receive(raw))
  await page.goto(`${origin}/view.html`)
  return { channel, commands }
}

const workspaceAgent = async () => {
  const root = path.join(await tempDir(), 'project')
  await mkdir(path.join(root, 'src'), { recursive: true })
  await writeFile(
    path.join(root, 'src', 'main.ts'),
    'export const greeting = "hi from the webview test"\n',
  )
  const { model } = scriptedModel(readFileScript('src/main.ts'))
  const runner = createAgentRunner({
    settings: () => ({
      model: { provider: 'anthropic', id: 'x', baseUrl: '' },
      planner: { provider: '', id: '', baseUrl: '' },
      synthesizer: { provider: '', id: '', baseUrl: '' },
      maxIterations: 4,
    }),
    key: async () => undefined,
    host: fsHost([{ name: 'project', path: root }]),
    modelOverride: () => model,
  })
  return { gateway: createLocalGateway({ runTurn: runner.runTurn }), runner }
}

test('a message in the webview becomes a turn of the agent in the host; the answer is drawn', async ({
  page,
}) => {
  session = undefined
  const requests: string[] = []
  page.on('request', (r) => requests.push(r.url()))
  const cspErrors: string[] = []
  page.on('console', (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) cspErrors.push(m.text())
  })
  const { gateway, runner } = await workspaceAgent()
  const { channel } = await openView(page, gateway)
  const chat = page.locator('dd-agent-chat')
  const box = chat.getByRole('textbox')
  await expect(box).toBeVisible()
  await expect(chat.getByText(/Ask about this project/)).toBeVisible()
  await box.fill('What does src/main.ts export?')
  await box.press('Enter')
  await expect(
    chat.getByText('The file starts with: export const greeting = "hi from the webview test"'),
  ).toBeVisible()
  // The plan's step and its tool call are in the answer (folded away once the turn ended).
  await expect(chat.getByText('Read src/main.ts').first()).toBeAttached()
  await expect(chat.getByText('read_file').first()).toBeAttached()
  // The host was told the session; the page fetched only its own files.
  expect(session).toMatch(/^[0-9a-f-]{36}$/)
  expect(requests.every((u) => u.startsWith(origin))).toBe(true)
  expect(requests.some((u) => u.includes(new URL(BRIDGE_BASE_URL).host))).toBe(false)
  expect(cspErrors).toEqual([])

  // The view is made again (hidden and shown): the host hands it the session, the transcript is
  // replayed from the gateway.
  channel.dispose()
  const again = await page.context().newPage()
  await openView(again, gateway)
  const chat2 = again.locator('dd-agent-chat')
  await expect(chat2.getByText('What does src/main.ts export?')).toBeVisible()
  await expect(chat2.getByText(/The file starts with: export const greeting/)).toBeVisible()
  gateway.close()
  await runner.dispose()
})

test('/new is the panel’s "New chat": an empty chat, the host told, also while a turn runs', async ({
  page,
}) => {
  session = undefined
  const { runner } = await workspaceAgent()
  // A turn the test holds: under way until it is let go.
  let release = () => {}
  let held: Promise<void> | undefined
  const gateway = createLocalGateway({
    runTurn: async (...args) => {
      await held
      return runner.runTurn(...args)
    },
  })
  await openView(page, gateway)
  const chat = page.locator('dd-agent-chat')
  const box = chat.getByRole('textbox')
  const option = chat.getByRole('option', { name: /\/new/ })
  const asked = chat.getByText('What does src/main.ts export?')
  await box.fill('What does src/main.ts export?')
  await box.press('Enter')
  await expect(chat.getByText(/The file starts with: export const greeting/)).toBeVisible()
  expect(session).toMatch(/^[0-9a-f-]{36}$/)

  await box.fill('/new')
  await expect(option).toContainText('New chat')
  await box.press('Enter')
  await expect(asked).toHaveCount(0)
  await expect.poll(() => session).toBeUndefined()

  // While a turn runs too, as the panel's button.
  held = new Promise<void>((r) => (release = r))
  await box.fill('What does src/main.ts export?')
  await box.press('Enter')
  await expect(chat.getByRole('button', { name: 'Stop' })).toBeVisible()
  await box.fill('/new')
  await option.click()
  await expect(asked).toHaveCount(0)
  await expect.poll(() => session).toBeUndefined()
  release()
  gateway.close()
  await runner.dispose()
})

test('the chat follows VS Code’s theme (the body class)', async ({ page }) => {
  session = undefined
  const { gateway, runner } = await workspaceAgent()
  await openView(page, gateway)
  const chat = page.locator('dd-agent-chat')
  await expect(chat).toHaveAttribute('theme', 'dark')
  await page.evaluate(() => document.body.classList.add('vscode-light'))
  await expect(chat).toHaveAttribute('theme', 'light')
  gateway.close()
  await runner.dispose()
})

test('the editor context: the "Sharing" chip shows it; an approval is answered in the chat and the edit is made', async ({
  page,
}) => {
  session = undefined
  const root = path.join(await tempDir(), 'project')
  await mkdir(path.join(root, 'src'), { recursive: true })
  const file = path.join(root, 'src', 'main.ts')
  await writeFile(file, 'export const a = 1\n')
  const reviews: FileChange[] = []
  const plannerPrompts: string[] = []
  const { model } = scriptedModel((call) => {
    if (call.stage === 'planner') {
      plannerPrompts.push(call.user)
      return { text: planJson([{ id: 's1', description: 'Edit main.ts', tools: ['edit_file'] }]) }
    }
    if (call.stage === 'replanner') return { text: JSON.stringify({ mode: 'finish', reason: '.' }) }
    if (call.stage === 'synthesizer') return { text: 'Edited.' }
    if (call.toolResults.length === 0) {
      return {
        toolCalls: [
          { name: 'edit_file', input: { path: 'src/main.ts', content: 'export const a = 2\n' } },
        ],
      }
    }
    return { text: 'ok' }
  })
  const runner = createAgentRunner({
    settings: () => ({
      model: { provider: 'anthropic', id: 'x', baseUrl: '' },
      planner: { provider: '', id: '', baseUrl: '' },
      synthesizer: { provider: '', id: '', baseUrl: '' },
      maxIterations: 2,
    }),
    key: async () => undefined,
    host: fsHost([{ name: 'project', path: root }]),
    modelOverride: () => model,
    trusted: () => true,
    approvalMode: () => 'ask-writes',
    write: {
      readText: (abs) => readFile(abs, 'utf8'),
      apply: async (c) => {
        if (c.kind === 'edit') await writeFile(c.target.absolute, c.after)
      },
    },
    review: async (c): Promise<Review> => {
      reviews.push(c)
      return { finalText: () => undefined, close: async () => {} }
    },
    editorContext: () => ({ file: 'src/main.ts', cursor: '1:8' }),
  })
  const gateway = createLocalGateway({ runTurn: runner.runTurn })
  await openView(page, gateway, () => ({ file: 'src/main.ts', cursor: '1:8' }))
  const chat = page.locator('dd-agent-chat')
  // The host's context reaches the chat: its chip says what goes with the next message.
  await expect(chat.getByText(/Sharing/).first()).toBeVisible()
  const box = chat.getByRole('textbox')
  await box.fill('Set a to 2')
  await box.press('Enter')
  const allow = chat.getByRole('button', { name: 'Allow once' })
  await expect(allow).toBeVisible()
  expect(reviews.map((r) => r.kind)).toEqual(['edit'])
  expect(await readFile(file, 'utf8')).toBe('export const a = 1\n')
  await allow.click()
  await expect(chat.getByText('Edited.')).toBeVisible()
  expect(await readFile(file, 'utf8')).toBe('export const a = 2\n')
  // The context went with the message: the host's values, in the planner's prompt.
  expect(plannerPrompts[0]).toContain('src/main.ts')
  expect(plannerPrompts[0]).toContain('1:8')
  gateway.close()
  await runner.dispose()
})

test('a helper the agent starts is drawn as its row; its edit is asked on the same card', async ({
  page,
}) => {
  session = undefined
  const root = path.join(await tempDir(), 'project')
  await mkdir(path.join(root, 'src'), { recursive: true })
  const file = path.join(root, 'src', 'main.ts')
  await writeFile(file, 'export const a = 1\n')
  const TASK = 'HELPER-TASK: set a to 2 in src/main.ts'
  const { model } = scriptedModel((call) => {
    const helper = call.user.includes('HELPER-TASK')
    if (call.stage === 'planner') {
      return {
        text: planJson([
          helper
            ? { id: 'h1', description: 'Edit main.ts', tools: ['edit_file'] }
            : { id: 's1', description: 'Delegate the edit', tools: ['spawn_subagent'] },
        ]),
      }
    }
    if (call.stage === 'replanner') return { text: JSON.stringify({ mode: 'finish', reason: '.' }) }
    if (call.stage === 'synthesizer') return { text: helper ? 'Helper edited it.' : 'Delegated.' }
    if (helper) {
      return call.toolResults.length === 0
        ? {
            toolCalls: [
              {
                name: 'edit_file',
                input: { path: 'src/main.ts', content: 'export const a = 2\n' },
              },
            ],
          }
        : { text: 'ok' }
    }
    return call.toolResults.length === 0
      ? { toolCalls: [{ name: 'spawn_subagent', input: { task: TASK, tools: ['edit_file'] } }] }
      : { text: 'ok' }
  })
  const runner = createAgentRunner({
    settings: () => ({
      model: { provider: 'anthropic', id: 'x', baseUrl: '' },
      planner: { provider: '', id: '', baseUrl: '' },
      synthesizer: { provider: '', id: '', baseUrl: '' },
      maxIterations: 2,
    }),
    key: async () => undefined,
    host: fsHost([{ name: 'project', path: root }]),
    modelOverride: () => model,
    trusted: () => true,
    approvalMode: () => 'ask-writes',
    subagents: () => true,
    write: {
      readText: (abs) => readFile(abs, 'utf8'),
      apply: async (c) => {
        if (c.kind === 'edit') await writeFile(c.target.absolute, c.after)
      },
    },
    review: async (): Promise<Review> => ({ finalText: () => undefined, close: async () => {} }),
  })
  const gateway = createLocalGateway({ runTurn: runner.runTurn })
  await openView(page, gateway)
  const chat = page.locator('dd-agent-chat')
  const box = chat.getByRole('textbox')
  await box.fill('Set a to 2')
  await box.press('Enter')
  // The helper's edit waits on the chat's card; its row is drawn with its task.
  const allow = chat.getByRole('button', { name: 'Allow once' })
  await expect(allow).toBeVisible()
  const row = chat.locator('.awr-subagent--dynamic').first()
  await expect(row).toBeAttached()
  await expect(row.locator('.awr-subagent__task')).toContainText('HELPER-TASK')
  expect(await readFile(file, 'utf8')).toBe('export const a = 1\n')
  await allow.click()
  await expect(chat.getByText('Delegated.')).toBeVisible()
  expect(await readFile(file, 'utf8')).toBe('export const a = 2\n')
  gateway.close()
  await runner.dispose()
})

test('no mode picker; `/review` is offered, runs one read-only turn on its own tools, then the chat is the chat again', async ({
  page,
}) => {
  session = undefined
  const root = path.join(await tempDir(), 'project')
  await mkdir(path.join(root, 'src'), { recursive: true })
  await writeFile(path.join(root, 'src', 'main.ts'), 'export const a = 1\n')
  const seen: { tools: string[]; user: string }[] = []
  const { model } = scriptedModel((call) => {
    if (call.stage === 'planner')
      return { text: planJson([{ id: 's1', description: 'Look', tools: ['read_file'] }]) }
    if (call.stage === 'replanner') return { text: JSON.stringify({ mode: 'finish', reason: '.' }) }
    if (call.stage === 'synthesizer')
      return { text: call.system.includes('Review: you review') ? 'No findings.' : 'Hello.' }
    if (call.toolResults.length === 0) seen.push({ tools: call.tools, user: call.user })
    return { text: 'ok' }
  })
  const runner = createAgentRunner({
    settings: () => ({
      model: { provider: 'anthropic', id: 'x', baseUrl: '' },
      planner: { provider: '', id: '', baseUrl: '' },
      synthesizer: { provider: '', id: '', baseUrl: '' },
      maxIterations: 4,
    }),
    key: async () => undefined,
    host: fsHost([{ name: 'project', path: root }]),
    modelOverride: () => model,
    trusted: () => true,
    approvalMode: () => 'ask-writes',
    write: { readText: (abs) => readFile(abs, 'utf8'), apply: async () => {} },
    review: async () => ({ finalText: () => undefined, close: async () => {} }),
    reviewComments: { add: async () => {} },
    code: {
      problems: () => [],
      workspaceSymbols: async () => [],
      references: async () => [],
      definitions: async () => [],
      implementations: async () => [],
      documentSymbols: async () => [],
      callHierarchy: async () => [],
    },
  })
  const gateway = createLocalGateway({ runTurn: runner.runTurn })
  const { channel } = await openView(page, gateway)
  const chat = page.locator('dd-agent-chat')
  const box = chat.getByRole('textbox')
  await expect(box).toBeVisible()
  // The header: no mode picker (and no "Mode" label anywhere).
  await expect(page.getByRole('combobox')).toHaveCount(0)
  await expect(page.locator('select#mode')).toHaveCount(0)
  await expect(page.getByText('Write code', { exact: true })).toHaveCount(0)
  // `/` offers `/review`; `/mode` is gone.
  await box.fill('/')
  const palette = chat.getByRole('listbox')
  await expect(palette.getByRole('option', { name: /review/ })).toBeVisible()
  await expect(palette.getByRole('option', { name: /^\/?mode\b/ })).toHaveCount(0)
  await box.fill('/review src/main.ts')
  await box.press('Enter')
  await expect(chat.getByText('No findings.')).toBeVisible()
  expect(seen[0]!.user).toContain('Review: src/main.ts')
  expect(seen[0]!.tools).toContain('add_review_comment')
  for (const t of ['edit_file', 'create_file', 'delete_file', 'rename_file'])
    expect(seen[0]!.tools).not.toContain(t)
  // The next message: the normal chat, its write tools back.
  await box.fill('Hi')
  await box.press('Enter')
  await expect(chat.getByText('Hello.')).toBeVisible()
  expect(seen[1]!.tools).toContain('edit_file')
  expect(seen[1]!.tools).not.toContain('add_review_comment')
  // "Agent: Review Changes": the host tells the page, which sends `/review` itself.
  channel.review()
  await expect(chat.getByText('No findings.')).toHaveCount(2)
  expect(seen[2]!.user).toContain("Review the current branch's changes against its base")
  expect(seen[2]!.tools).not.toContain('edit_file')
  channel.dispose()
  gateway.close()
  await runner.dispose()
})

test('a command is asked on its card with the exact line, allowed with its button, and run', async ({
  page,
}) => {
  session = undefined
  const root = path.join(await tempDir(), 'project')
  await mkdir(root, { recursive: true })
  const line = 'echo ran > ran.txt && echo "done $((2+3))"'
  const { model } = scriptedModel((call) => {
    if (call.stage === 'planner')
      return { text: planJson([{ id: 's1', description: 'Run it', tools: ['run_command'] }]) }
    if (call.stage === 'replanner') return { text: JSON.stringify({ mode: 'finish', reason: '.' }) }
    if (call.stage === 'synthesizer') return { text: 'Ran it.' }
    if (call.toolResults.length === 0)
      return { toolCalls: [{ name: 'run_command', input: { command: line } }] }
    return { text: 'ok' }
  })
  let ran = 0
  const runner = createAgentRunner({
    settings: () => ({
      model: { provider: 'anthropic', id: 'x', baseUrl: '' },
      planner: { provider: '', id: '', baseUrl: '' },
      synthesizer: { provider: '', id: '', baseUrl: '' },
      maxIterations: 2,
    }),
    key: async () => undefined,
    host: fsHost([{ name: 'project', path: root }]),
    modelOverride: () => model,
    trusted: () => true,
    approvalMode: () => 'ask-writes',
    commands: {
      run: (plan, signal) => {
        ran += 1
        return runProcess({
          shell: plan.shell,
          commandLine: plan.commandLine,
          cwd: plan.cwd,
          timeoutMs: plan.timeoutMs,
          ...(signal ? { signal } : {}),
        })
      },
    },
    commandSettings: () => ({ shell: shellOf(''), timeoutSeconds: 30, allowed: [] }),
  })
  const gateway = createLocalGateway({ runTurn: runner.runTurn })
  await openView(page, gateway)
  const chat = page.locator('dd-agent-chat')
  const box = chat.getByRole('textbox')
  await box.fill('Run the thing')
  await box.press('Enter')
  const allow = chat.getByRole('button', { name: 'Allow once' })
  await expect(allow).toBeVisible()
  // The card shows the exact line.
  await expect(chat.getByText(line, { exact: false }).first()).toBeVisible()
  expect(ran).toBe(0)
  await allow.click()
  await expect(chat.getByText('Ran it.')).toBeVisible()
  expect(ran).toBe(1)
  expect(await readFile(path.join(root, 'ran.txt'), 'utf8')).toBe('ran\n')
  gateway.close()
  await runner.dispose()
})

test('a test run: its card wraps the line at spaces; the result under the answer shows the counts and the failures', async ({
  page,
}) => {
  session = undefined
  await page.setViewportSize({ width: 320, height: 700 })
  const root = path.join(await tempDir(), 'project')
  await mkdir(path.join(root, 'src'), { recursive: true })
  await writeFile(path.join(root, 'src', 'retry.test.ts'), 'a\nb\nc\nd\ne\nf\ng\nh\ni\n')
  const line = 'npx vitest run src/retry.test.ts --reporter=default && git status --short'
  const { model } = scriptedModel((call) => {
    if (call.stage === 'planner')
      return { text: planJson([{ id: 's1', description: 'Run the test', tools: ['run_tests'] }]) }
    if (call.stage === 'replanner') return { text: JSON.stringify({ mode: 'finish', reason: '.' }) }
    if (call.stage === 'synthesizer') return { text: 'One test fails.' }
    if (call.toolResults.length === 0)
      return { toolCalls: [{ name: 'run_tests', input: { command: line } }] }
    return { text: 'ok' }
  })
  const runner = createAgentRunner({
    settings: () => ({
      model: { provider: 'anthropic', id: 'x', baseUrl: '' },
      planner: { provider: '', id: '', baseUrl: '' },
      synthesizer: { provider: '', id: '', baseUrl: '' },
      maxIterations: 2,
    }),
    key: async () => undefined,
    host: fsHost([{ name: 'project', path: root }]),
    modelOverride: () => model,
    trusted: () => true,
    approvalMode: () => 'ask-writes',
    commands: {
      run: async () => ({
        exitCode: 1,
        output: [
          ' FAIL  src/retry.test.ts > backoff > doubles',
          'AssertionError: expected 750 to be 1000',
          ' ❯ src/retry.test.ts:9:24',
          '      Tests  1 failed | 4 passed (5)',
          '<b>not markup</b>',
        ].join('\n'),
      }),
    },
    commandSettings: () => ({ shell: shellOf(''), timeoutSeconds: 30, allowed: [] }),
  })
  const gateway = createLocalGateway({ runTurn: runner.runTurn })
  await openView(page, gateway)
  const chat = page.locator('dd-agent-chat')
  const box = chat.getByRole('textbox')
  await box.fill('Run the retry test')
  await box.press('Enter')
  const allow = chat.getByRole('button', { name: 'Allow once' })
  await expect(allow).toBeVisible()
  // Each word of the card is drawn whole on one line (no break after `--`), at every width.
  const words = chat.locator('.awr-approval__word')
  await expect(words.filter({ hasText: /^--short$/ })).toHaveCount(1)
  for (let width = 260; width <= 420; width += 6) {
    await page.setViewportSize({ width, height: 700 })
    const split = await words.evaluateAll((spans) =>
      spans.filter((s) => s.getClientRects().length > 1).map((s) => s.textContent),
    )
    expect(split, `at ${width}px`).toEqual([])
  }
  await allow.click()
  await expect(chat.getByText('One test fails.')).toBeVisible()
  const card = chat.locator('.awr-testrun')
  await expect(card).toHaveAttribute('data-state', 'failed')
  await expect(card).toContainText('Failed - 1 failed · 4 passed')
  await expect(card).toContainText('src/retry.test.ts:9')
  expect(await card.locator('b').count()).toBe(0)
  gateway.close()
  await runner.dispose()
})

test('the Thinking chip: the setting’s level, the provider’s levels; a pick goes to the gateway as the message’s `thinking` and into the setting; a change in Settings moves it; a provider change keeps the draft', async ({
  page,
}) => {
  session = undefined
  const root = path.join(await tempDir(), 'project')
  await mkdir(path.join(root, 'src'), { recursive: true })
  await writeFile(path.join(root, 'src', 'main.ts'), 'export const greeting = "hi"\n')
  // The person's settings, in memory: a model of Anthropic's, its key saved, thinking `high`.
  const settings = new Map<string, unknown>([
    ['model.provider', 'anthropic'],
    ['model.id', 'claude-test'],
    ['thinking', 'high'],
  ])
  const secrets = new Map<string, string>()
  const keys = createKeyStore({
    get: async (k) => secrets.get(k),
    store: async (k, v) => void secrets.set(k, v),
    delete: async (k) => void secrets.delete(k),
  })
  await keys.set('anthropic', 'sk-ant-test-key')
  const setup = createSetup({
    read: (k) => settings.get(k),
    write: async (k, v) => {
      if (v === undefined) settings.delete(k)
      else settings.set(k, v)
    },
    keys,
    list: async () => [{ id: 'claude-test', label: 'Claude Test' }],
    changed: () => {},
  })
  const { model } = scriptedModel(readFileScript('src/main.ts'))
  const runner = createAgentRunner({
    settings: () => ({
      model: { provider: 'anthropic', id: 'claude-test', baseUrl: '' },
      planner: { provider: '', id: '', baseUrl: '' },
      synthesizer: { provider: '', id: '', baseUrl: '' },
      maxIterations: 4,
    }),
    key: (p) => keys.get(p),
    host: fsHost([{ name: 'project', path: root }]),
    modelOverride: () => model,
  })
  const gateway = createLocalGateway({ runTurn: runner.runTurn })
  // What the chat POSTs to the gateway as its messages.
  const messages: Record<string, unknown>[] = []
  const handler = async (request: Request) => {
    const route = new URL(request.url).pathname
    if (request.method === 'POST' && /^\/sessions(\/[^/]+\/messages)?$/.test(route)) {
      messages.push(JSON.parse(await request.clone().text()) as Record<string, unknown>)
    }
    return gateway.handle(request)
  }
  let chain = Promise.resolve()
  const channel = createViewChannel({
    handler,
    post: (m: HostMessage) => {
      chain = chain.then(() =>
        page.evaluate((msg) => window.postMessage(msg, '*'), m).catch(() => {}),
      )
    },
    lang: () => 'en',
    session: () => session,
    setSession: (id) => void (session = id),
    onCommand: () => {},
    setup,
  })
  await page.exposeFunction('toHost', (raw: unknown) => channel.receive(raw))
  await page.goto(`${origin}/view.html`)

  const chat = page.locator('dd-agent-chat')
  const chip = chat.locator('.awr-popwrap--model .awr-tchip--btn')
  const answers = chat.getByText(/The file starts with: export const greeting/)
  // The chip is there, at the setting's level, with Anthropic's levels (Extra high, Max too).
  await expect(chip).toBeVisible()
  await expect(chip).toContainText('High')
  await chip.click()
  for (const level of ['Default', 'No thinking', 'Low', 'Medium', 'High', 'Extra high', 'Max']) {
    await expect(chat.getByRole('menuitemradio', { name: level, exact: true })).toBeVisible()
  }
  await page.keyboard.press('Escape')

  const box = chat.getByRole('textbox')
  await box.fill('What does src/main.ts export?')
  await box.press('Enter')
  await expect(answers).toHaveCount(1)
  expect(messages[0]).toMatchObject({ message: 'What does src/main.ts export?', thinking: 'high' })

  // A pick in the chip: the next message carries it, and the setting keeps it.
  await chip.click()
  await chat.getByRole('menuitemradio', { name: 'Max', exact: true }).click()
  await expect(chip).toContainText('Max')
  await expect.poll(() => settings.get('thinking')).toBe('max')
  await box.fill('And again?')
  await box.press('Enter')
  await expect.poll(() => messages.length).toBe(2)
  expect(messages[1]).toMatchObject({ text: 'And again?', thinking: 'max' })
  await expect(answers).toHaveCount(2)

  // Default (auto): nothing sent.
  await chip.click()
  await chat.getByRole('menuitemradio', { name: 'Default', exact: true }).click()
  await expect.poll(() => settings.get('thinking')).toBe('auto')
  await box.fill('Third?')
  await box.press('Enter')
  await expect.poll(() => messages.length).toBe(3)
  expect(messages[2]).not.toHaveProperty('thinking')
  await expect(answers).toHaveCount(3)

  // Changed in Settings: the chip follows.
  settings.set('thinking', 'low')
  channel.refreshSetup()
  await expect(chip).toContainText('Low')

  // The chat's provider changes (Google: no Max) with a draft in the box: the SAME chat offers
  // the new levels - nothing remounted, the draft and the transcript stay, nothing sent.
  settings.set('thinking', 'max')
  channel.refreshSetup()
  await expect(chip).toContainText('Max')
  await box.fill('A draft I have not sent')
  await box.evaluate((node) => {
    ;(window as never as { box: unknown }).box = node
  })
  await chat.evaluate((node) => {
    ;(window as never as { chatNode: unknown }).chatNode = node
  })
  await keys.set('google', 'AIza-test-key')
  settings.set('model.provider', 'google')
  channel.refreshSetup()
  // Max is not Google's: Default (nothing sent), and the menu has Google's levels.
  await expect(chip).toContainText('Default')
  await chip.click()
  await expect(chat.getByRole('menuitemradio', { name: 'Extra high', exact: true })).toBeVisible()
  await expect(chat.getByRole('menuitemradio', { name: 'Max', exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(box).toHaveValue('A draft I have not sent')
  expect(await box.evaluate((node) => (window as never as { box: unknown }).box === node)).toBe(
    true,
  )
  expect(
    await chat.evaluate((node) => (window as never as { chatNode: unknown }).chatNode === node),
  ).toBe(true)
  await expect(chat).toHaveCount(1)
  await expect(answers).toHaveCount(3)
  expect(messages.length).toBe(3)
  gateway.close()
  await runner.dispose()
})

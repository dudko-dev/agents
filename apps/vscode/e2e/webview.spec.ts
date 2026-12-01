import { expect, test, type Page } from '@playwright/test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createAgentRunner } from '../src/agent-runner.ts'
import { createLocalGateway } from '../src/gateway.ts'
import { BRIDGE_BASE_URL, type HostMessage } from '../src/protocol.ts'
import { createViewChannel, webviewHtml } from '../src/view-channel.ts'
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
const openView = async (page: Page, gateway: ReturnType<typeof createLocalGateway>) => {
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

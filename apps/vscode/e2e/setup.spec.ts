import { expect, test, type Page } from '@playwright/test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createAgentRunner } from '../src/agent-runner.ts'
import { createLocalGateway } from '../src/gateway.ts'
import { createKeyStore } from '../src/keys.ts'
import type { HostMessage } from '../src/protocol.ts'
import { createSetup } from '../src/setup.ts'
import { createSpeech, type Speech } from '../src/speech.ts'
import { readAloudEngineOf } from '../src/setup-names.ts'
import { createChatHistory, type SavedChat } from '../src/chat-history.ts'
import { createStoredChatHistory, openChatStore, viewChats } from '../src/chat-store.ts'
import type { McpItem } from '../src/protocol.ts'
import { createViewChannel, webviewHtml } from '../src/view-channel.ts'
import { fsHost, tempDir } from '../tests/helpers/fs-host.ts'
import { readFileScript, scriptedModel } from '../tests/helpers/scripted-model.ts'

/**
 * The quick start in the chat's webview: no key → the setup card in the chat's place; a provider
 * picked, a key pasted and saved → the host checks it against the provider's listing (a stand-in
 * here), keeps it, picks the model → the chat; the models and the rest in the settings panel (no chip in the header). The key goes
 * to the host once and never comes back to the page. Renders under VS Code's Dark Modern, Light
 * Modern and High Contrast colours (`SHOTS` = a folder: the PNGs are written there).
 */

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'webview')
const TYPES: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css' }
const SHOTS = process.env.SHOTS

let server: Server
let origin: string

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

/** VS Code's colours for a theme, as the workbench sets them on a webview's <html>. */
const THEMES = {
  'dark-modern': {
    bodyClass: 'vscode-dark',
    vars: {
      'sideBar-background': '#181818',
      'editor-background': '#1f1f1f',
      foreground: '#cccccc',
      descriptionForeground: '#9d9d9d',
      'button-background': '#0078d4',
      'button-foreground': '#ffffff',
      'button-hoverBackground': '#026ec1',
      'button-secondaryBackground': '#313131',
      'button-secondaryForeground': '#cccccc',
      'input-background': '#313131',
      'input-foreground': '#cccccc',
      'input-border': '#3c3c3c',
      'input-placeholderForeground': '#989898',
      'dropdown-background': '#313131',
      'dropdown-foreground': '#cccccc',
      'dropdown-border': '#3c3c3c',
      'widget-border': '#313131',
      focusBorder: '#0078d4',
      'textBlockQuote-background': '#2b2b2b',
      'textBlockQuote-border': '#616161',
      'textCodeBlock-background': '#2b2b2b',
      'textLink-foreground': '#4daafc',
      'badge-background': '#616161',
      'badge-foreground': '#f8f8f8',
      'list-hoverBackground': '#2a2d2e',
      'list-activeSelectionBackground': '#04395e',
      'list-activeSelectionForeground': '#ffffff',
      errorForeground: '#f85149',
      'testing-iconPassed': '#73c991',
      'quickInput-background': '#222222',
      'quickInput-foreground': '#cccccc',
      'toolbar-hoverBackground': '#5a5d5e50',
    },
  },
  'light-modern': {
    bodyClass: 'vscode-light',
    vars: {
      'sideBar-background': '#f8f8f8',
      'editor-background': '#ffffff',
      foreground: '#3b3b3b',
      descriptionForeground: '#3b3b3b',
      'button-background': '#005fb8',
      'button-foreground': '#ffffff',
      'button-hoverBackground': '#0258a8',
      'button-secondaryBackground': '#e5e5e5',
      'button-secondaryForeground': '#3b3b3b',
      'input-background': '#ffffff',
      'input-foreground': '#3b3b3b',
      'input-border': '#cecece',
      'input-placeholderForeground': '#767676',
      'dropdown-background': '#ffffff',
      'dropdown-foreground': '#3b3b3b',
      'dropdown-border': '#cecece',
      'widget-border': '#e5e5e5',
      focusBorder: '#005fb8',
      'textBlockQuote-background': '#f8f8f8',
      'textBlockQuote-border': '#e5e5e5',
      'textCodeBlock-background': '#f0f0f0',
      'textLink-foreground': '#005fb8',
      'badge-background': '#cccccc',
      'badge-foreground': '#3b3b3b',
      'list-hoverBackground': '#f2f2f2',
      'list-activeSelectionBackground': '#e8e8e8',
      'list-activeSelectionForeground': '#000000',
      errorForeground: '#f85149',
      'testing-iconPassed': '#388a34',
      'quickInput-background': '#f8f8f8',
      'quickInput-foreground': '#3b3b3b',
      'toolbar-hoverBackground': '#b8b8b850',
    },
  },
  'high-contrast': {
    bodyClass: 'vscode-high-contrast',
    vars: {
      'sideBar-background': '#000000',
      'editor-background': '#000000',
      foreground: '#ffffff',
      descriptionForeground: '#ffffff',
      'button-background': '#000000',
      'button-foreground': '#ffffff',
      'button-border': '#6fc3df',
      'button-secondaryBackground': '#000000',
      'button-secondaryForeground': '#ffffff',
      'input-background': '#000000',
      'input-foreground': '#ffffff',
      'input-border': '#6fc3df',
      'input-placeholderForeground': '#ffffffb3',
      'dropdown-background': '#000000',
      'dropdown-foreground': '#ffffff',
      'dropdown-border': '#6fc3df',
      'widget-border': '#6fc3df',
      contrastBorder: '#6fc3df',
      focusBorder: '#f38518',
      'textBlockQuote-background': '#000000',
      'textBlockQuote-border': '#ffffff',
      'textCodeBlock-background': '#000000',
      'textLink-foreground': '#21a6ff',
      'badge-background': '#000000',
      'badge-foreground': '#ffffff',
      'list-hoverBackground': '#000000',
      errorForeground: '#f48771',
      'testing-iconPassed': '#73c991',
      'quickInput-background': '#000000',
      'quickInput-foreground': '#ffffff',
    },
  },
} as const

const applyTheme = async (page: Page, name: keyof typeof THEMES) => {
  const theme = THEMES[name]
  const css = `html { ${Object.entries(theme.vars)
    .map(([k, v]) => `--vscode-${k}: ${v};`)
    .join(
      ' ',
    )} --vscode-font-family: system-ui, sans-serif; --vscode-font-size: 13px; --vscode-editor-font-family: monospace; }`
  await page.addStyleTag({ content: css })
  await page.evaluate((cls) => {
    document.body.classList.remove('vscode-dark', 'vscode-light', 'vscode-high-contrast')
    document.body.classList.add(cls)
  }, theme.bodyClass)
}

const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `vscode-${name}.png`) })
}

/** The host's side: a setup over in-memory settings and keys, a scripted agent built from them. */
const host = async () => {
  const root = path.join(await tempDir(), 'project')
  await mkdir(path.join(root, 'src'), { recursive: true })
  await writeFile(path.join(root, 'src', 'main.ts'), 'export const greeting = "hi from setup"\n')
  const settings = new Map<string, unknown>([
    ['model.provider', ''],
    ['model.id', ''],
    ['approval.mode', 'ask-writes'],
    ['context.selection', false],
    ['conventions.claudeMd', true],
  ])
  const secrets = new Map<string, string>()
  const keys = createKeyStore({
    get: async (k) => secrets.get(k),
    store: async (k, v) => void secrets.set(k, v),
    delete: async (k) => void secrets.delete(k),
  })
  const listedWith: (string | undefined)[] = []
  const { model } = scriptedModel(readFileScript('src/main.ts'))
  let runner: ReturnType<typeof createAgentRunner>
  const setup = createSetup({
    read: (k) => settings.get(k),
    write: async (k, v) => {
      if (v === undefined) settings.delete(k)
      else settings.set(k, v)
    },
    keys,
    // The provider's listing, stood in for: what a key of the right shape gets.
    list: async (_provider, key) => {
      listedWith.push(key)
      if (key !== 'sk-ant-test-key')
        throw new Error('the provider refused the key - check it and paste it again')
      return [
        { id: 'claude-opus-9', label: 'Claude Opus 9' },
        { id: 'claude-sonnet-9', label: 'Claude Sonnet 9' },
        { id: 'claude-haiku-9', label: 'Claude Haiku 9' },
      ]
    },
    changed: () => runner?.invalidate(),
  })
  runner = createAgentRunner({
    settings: () => ({
      model: {
        provider: String(settings.get('model.provider') ?? ''),
        id: String(settings.get('model.id') ?? ''),
        baseUrl: '',
      },
      planner: { provider: '', id: '', baseUrl: '' },
      synthesizer: { provider: '', id: '', baseUrl: '' },
      maxIterations: 4,
    }),
    key: (p) => keys.get(p),
    host: fsHost([{ name: 'project', path: root }]),
    // No network: the scripted model once the setup is done (the settings still decide).
    modelOverride: () => (settings.get('model.id') ? model : undefined),
  })
  let saved: SavedChat[] = []
  const database = await tempDir()
  const chats = createStoredChatHistory({
    open: () => openChatStore(database, undefined),
    workspace: 'ws-e2e',
    old: createChatHistory({ get: () => saved, set: async (v) => void (saved = v) }),
    deletions: { get: () => [], set: async () => {} },
    warn: (reason) => {
      throw new Error(reason)
    },
  })
  let refresh: () => void = () => {}
  const gateway = createLocalGateway({
    runTurn: runner.runTurn,
    onTurnEnded: (id, turn) => void chats.addTurn(id, turn).then(() => refresh()),
  })
  const mcpServers: McpItem[] = [
    {
      name: 'files',
      kind: 'stdio',
      enabled: true,
      label: 'npx -y @modelcontextprotocol/server-filesystem /home/me/notes',
      consent: 'allowed',
      oauth: false,
      tools: 11,
    },
    {
      name: 'tracker',
      kind: 'http',
      enabled: true,
      label: 'https://mcp.tracker.example/mcp (signs in with OAuth)',
      consent: 'ask',
      oauth: true,
    },
  ]
  const signedIn: string[] = []
  return {
    setup,
    settings,
    secrets,
    listedWith,
    gateway,
    runner,
    chats,
    mcpServers,
    signedIn,
    onRefresh: (fn: () => void) => void (refresh = fn),
  }
}

const openView = async (page: Page, h: Awaited<ReturnType<typeof host>>, speech?: Speech) => {
  const posted: HostMessage[] = []
  let chain = Promise.resolve()
  let session: string | undefined
  const channel = createViewChannel({
    handler: h.gateway.handle,
    post: (m) => {
      posted.push(m)
      chain = chain.then(() =>
        page.evaluate((msg) => window.postMessage(msg, '*'), m).catch(() => {}),
      )
    },
    lang: () => 'en',
    session: () => session,
    setSession: (id) => void (session = id),
    onCommand: () => {},
    setup: h.setup,
    ...(speech ? { speech } : {}),
    chats: viewChats(h.chats, h.gateway),
    mcp: {
      state: async () => ({ type: 'mcp', servers: h.mcpServers, skipped: [] }),
      enable: async (name, enabled) => {
        const s = h.mcpServers.find((x) => x.name === name)
        if (s) s.enabled = enabled
      },
      signIn: async (name) => void h.signedIn.push(name),
    },
  })
  h.onRefresh(() => channel.refreshChats())
  /** What the page sent the host (bridge traffic left out). */
  const received: unknown[] = []
  await page.exposeFunction('toHost', (raw: unknown) => {
    const type = (raw as { type?: string })?.type
    if (type !== 'fetch' && type !== 'abort') received.push(raw)
    channel.receive(raw)
  })
  await page.goto(`${origin}/view.html`)
  return { channel, posted, received }
}

test.use({ viewport: { width: 400, height: 640 } })

test('the quick start: no key → the setup card; a key pasted → the model picked → the chat; the key never comes back', async ({
  page,
}) => {
  const h = await host()
  await page.goto('about:blank')
  const { posted, received } = await openView(page, h)
  await applyTheme(page, 'dark-modern')
  const card = page.locator('#setup-card')
  await expect(card).toBeVisible()
  await expect(page.locator('dd-agent-chat')).toBeHidden()
  await expect(card.getByText('Pick a provider and paste your API key to start.')).toBeVisible()
  await shot(page, 'setup-empty')

  await card.getByRole('button', { name: 'Anthropic' }).click()
  const field = card.getByLabel('Paste your Anthropic API key')
  await expect(field).toBeVisible()
  await expect(field).toHaveAttribute('type', 'password')
  await expect(card.getByRole('link', { name: 'Get a key' })).toHaveAttribute(
    'href',
    'https://console.anthropic.com/settings/keys',
  )
  // A key the provider refuses: said on the card, not saved.
  await field.fill('sk-wrong')
  await card.getByRole('button', { name: 'Save and start' }).click()
  await expect(card.getByText(/The key was not saved: the provider refused the key/)).toBeVisible()
  expect(h.secrets.size).toBe(0)

  await field.fill('sk-ant-test-key')
  await shot(page, 'setup-key')
  await card.getByRole('button', { name: 'Save and start' }).click()
  // Ready: the chat in the card's place, the model picked from the listing (its middle tier).
  await expect(page.locator('dd-agent-chat')).toBeVisible()
  await expect(card).toBeHidden()
  // The header has no model control: the chats button and the gear only.
  await expect(page.locator('#model-chip')).toHaveCount(0)
  await expect(page.locator('#model-menu')).toHaveCount(0)
  await expect(page.locator('.chat-bar').getByRole('button')).toHaveCount(2)
  expect(h.settings.get('model.id')).toBe('claude-sonnet-9')
  expect(h.secrets.get('dudkoAgent.apiKey.anthropic')).toBe('sk-ant-test-key')
  // The page holds no key: the field was cleared, nothing the host sent carries it.
  expect(JSON.stringify(posted)).not.toContain('sk-ant-test-key')
  await shot(page, 'ready')

  // A turn: the plan, read_file, the answer.
  const chat = page.locator('dd-agent-chat')
  const box = chat.getByRole('textbox')
  await box.fill('What does src/main.ts export?')
  await box.press('Enter')
  await expect(chat.getByText(/The file starts with: export const greeting/)).toBeVisible()
  await chat
    .getByText(/1 tool call/)
    .first()
    .click()
    .catch(() => {})
  await shot(page, 'chat-tool-call')

  // A narrow side bar (240 px): the header's buttons stay inside, no sideways scroll.
  await page.setViewportSize({ width: 240, height: 640 })
  const fit = await page.evaluate(() => ({
    gear: document.getElementById('settings-button')!.getBoundingClientRect().right,
    page: document.documentElement.scrollWidth,
  }))
  expect(fit.gear).toBeLessThanOrEqual(240)
  expect(fit.page).toBeLessThanOrEqual(240)
  await page.setViewportSize({ width: 400, height: 640 })

  // The quick model switch under the message box: the main model by name; its menu the
  // provider's models under its name and "All models…" - after the Thinking levels of that
  // provider (`dudkoAgent.thinking`, unset here: Default).
  const quick = chat.getByRole('button', { name: 'Claude Sonnet 9' })
  await expect(quick).toBeVisible()
  await expect(quick).toHaveAttribute('aria-haspopup', 'menu')
  await quick.click()
  const quickMenu = chat.getByRole('menu')
  await expect(quickMenu.getByRole('group', { name: 'Anthropic' })).toBeVisible()
  await expect(quickMenu.getByRole('menuitemradio')).toHaveText([
    'Default',
    'No thinking',
    'Low',
    'Medium',
    'High',
    'Extra high',
    'Max',
    'Claude Sonnet 9',
    'Claude Opus 9',
    'Claude Haiku 9',
    'All models…',
  ])
  await expect(quickMenu.getByRole('menuitemradio', { name: 'Claude Sonnet 9' })).toHaveAttribute(
    'aria-checked',
    'true',
  )
  // A pick goes to the host as ⚙ → Models' change does: the main model.
  await quickMenu.getByRole('menuitemradio', { name: 'Claude Opus 9' }).click()
  await expect.poll(() => h.settings.get('model.id')).toBe('claude-opus-9')
  expect(received).toContainEqual({
    type: 'set-model',
    role: 'main',
    provider: 'anthropic',
    model: 'claude-opus-9',
  })
  await expect(chat.getByRole('button', { name: 'Claude Opus 9' })).toBeVisible()

  // The settings panel shows the same model; a change there moves the chip (in sync).
  await page.locator('#settings-button').click()
  const panel = page.locator('#settings-panel')
  await expect(panel.getByLabel('Model: model')).toHaveValue('claude-opus-9')
  await shot(page, 'settings-models')
  await panel.getByLabel('Model: model').selectOption('claude-haiku-9')
  await expect.poll(() => h.settings.get('model.id')).toBe('claude-haiku-9')
  await expect(chat.getByRole('button', { name: 'Claude Haiku 9' })).toBeAttached()
  await panel.getByRole('button', { name: 'Close the settings' }).click()
  // "All models…" opens ⚙ → Models.
  await chat.getByRole('button', { name: 'Claude Haiku 9' }).click()
  await chat.getByRole('menuitemradio', { name: 'All models…' }).click()
  await expect(panel).toBeVisible()
  await expect(panel.getByLabel('Model: model')).toHaveValue('claude-haiku-9')
  await expect(panel.locator('[data-provider="anthropic"]')).toContainText('Connected ✓')
  await panel.locator('input[data-pref="context.selection"]').check()
  await expect.poll(() => h.settings.get('context.selection')).toBe(true)
  await shot(page, 'settings-switches')
  await panel.evaluate((el) => (el.scrollTop = 0))
  await shot(page, 'settings')
  // Remove the key: the card again.
  await panel.locator('[data-provider="anthropic"]').getByRole('button', { name: 'Remove' }).click()
  await expect.poll(() => h.secrets.size).toBe(0)
  await panel.getByRole('button', { name: 'Close the settings' }).click()
  await expect(card).toBeVisible()
  h.gateway.close()
  await h.runner.dispose()
})

for (const theme of Object.keys(THEMES) as (keyof typeof THEMES)[]) {
  test(`the chat in ${theme}: answers on the panel, the person's message a quiet tint`, async ({
    page,
  }) => {
    const h = await host()
    await h.setup.saveKey('anthropic', 'sk-ant-test-key')
    await openView(page, h)
    await applyTheme(page, theme)
    const chat = page.locator('dd-agent-chat')
    const box = chat.getByRole('textbox')
    await box.fill('What does src/main.ts export?')
    await box.press('Enter')
    await expect(chat.getByText(/The file starts with: export const greeting/)).toBeVisible()
    // No slab behind the answer: its bubble is transparent; the person's is not the button colour.
    const colours = await chat.evaluate((el) => {
      const root = el.shadowRoot ?? el
      const bg = (sel: string) => {
        const node = root.querySelector(sel)
        return node ? getComputedStyle(node).backgroundColor : 'none'
      }
      return {
        assistant: bg('.awr-msg--assistant .awr-msg__bubble'),
        user: bg('.awr-msg--user .awr-msg__bubble'),
        button: getComputedStyle(document.documentElement).getPropertyValue(
          '--vscode-button-background',
        ),
      }
    })
    expect(colours.assistant).toBe('rgba(0, 0, 0, 0)')
    expect(colours.user).not.toBe('rgb(0, 120, 212)')
    await shot(page, `theme-${theme}`)
    // The header (☰ and ⚙ only) and the model chip under the message box, closed and open - at a
    // usual side bar width and a narrow one (240 px): nothing leaves the page sideways.
    for (const width of [400, 240]) {
      await page.setViewportSize({ width, height: 640 })
      const chip = chat.getByRole('button', { name: 'Claude Sonnet 9' })
      await expect(chip).toBeVisible()
      // The header: ☰ at the start, ⚙ at the end.
      const bar = await page.evaluate(() => {
        const [chats, gear] = [...document.querySelectorAll('.chat-bar > button')].map((b) =>
          b.getBoundingClientRect(),
        )
        return { chats: chats!.left, gear: gear!.right, width: window.innerWidth }
      })
      expect(bar.chats).toBeLessThan(24)
      expect(bar.gear).toBeGreaterThan(bar.width - 24)
      if (theme === 'dark-modern') await shot(page, `nomodes-header${width === 400 ? '' : '-240'}`)
      await shot(page, `quickmodel-${theme}-${width}-closed`)
      await chip.click()
      const menu = chat.getByRole('menu')
      await expect(menu.getByRole('menuitemradio', { name: 'All models…' })).toBeVisible()
      const box = await menu.boundingBox()
      expect(box!.x).toBeGreaterThanOrEqual(0)
      expect(box!.x + box!.width).toBeLessThanOrEqual(width)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      )
      await shot(page, `quickmodel-${theme}-${width}-open`)
      await chip.click()
      await expect(menu).toHaveCount(0)
      // The menu's closing transition ends before the next picture.
      await expect
        .poll(() =>
          chat.evaluate((el) => (el.shadowRoot ?? el).querySelectorAll('.awr-menu').length),
        )
        .toBe(0)
      await page.waitForTimeout(400)
    }
    h.gateway.close()
    await h.runner.dispose()
  })
}

test('past chats: kept as turns end, a new chat, an old one opened again (replayed); the MCP servers in the panel', async ({
  page,
}) => {
  const h = await host()
  await h.setup.saveKey('anthropic', 'sk-ant-test-key')
  await openView(page, h)
  await applyTheme(page, 'dark-modern')
  const chat = page.locator('dd-agent-chat')
  const box = chat.getByRole('textbox')
  await box.fill('What does src/main.ts export?')
  await box.press('Enter')
  await expect(chat.getByText(/The file starts with: export const greeting/)).toBeVisible()

  await page.locator('#chats-button').click()
  const list = page.locator('#chats-panel')
  await expect(list.getByText('What does src/main.ts export?')).toBeVisible()
  await list.getByRole('button', { name: 'New chat' }).click()
  await expect(chat.getByText(/The file starts with/)).toHaveCount(0)
  await box.fill('Second question')
  await box.press('Enter')
  await expect(chat.getByText(/The file starts with/).first()).toBeVisible()
  await page.locator('#chats-button').click()
  await expect(list.locator('.chats-item')).toHaveCount(2)
  await shot(page, 'chats')
  // The first chat again, as after a reload of VS Code: brought back from what was kept.
  const first = (await h.chats.list()).find((c) => c.title.startsWith('What does'))!
  h.gateway.close()
  const h2 = { ...h, gateway: createLocalGateway({ runTurn: h.runner.runTurn }) }
  const page2 = await page.context().newPage()
  await page2.setViewportSize({ width: 400, height: 640 })
  await openView(page2, h2)
  await applyTheme(page2, 'dark-modern')
  await page2.locator('#chats-button').click()
  await page2.locator(`[data-chat="${first.id}"] .chats-item__open`).click()
  const chat2 = page2.locator('dd-agent-chat')
  await expect(chat2.getByText('What does src/main.ts export?')).toBeVisible()
  await expect(chat2.getByText(/The file starts with: export const greeting/)).toBeVisible()
  // The chat on screen deleted: gone from the list, and the view starts a new one.
  await page2.locator('#chats-button').click()
  await page2
    .locator(`[data-chat="${first.id}"]`)
    .getByRole('button', { name: /^Delete/ })
    .click()
  await expect(page2.locator('.chats-item')).toHaveCount(1)
  await expect(chat2.getByText('What does src/main.ts export?')).toHaveCount(0)
  await page2.getByRole('button', { name: 'Close the chats' }).click()

  // The settings panel's MCP section: what each runs, its state, its switch, Sign in.
  await page2.locator('#settings-button').click()
  const mcp = page2.locator('#settings-mcp')
  await expect(mcp.locator('[data-server="files"]')).toContainText('11 tools')
  await expect(mcp.locator('[data-server="tracker"]')).toContainText('asked on the next message')
  // The section in view BEFORE anything is clicked: every answer of the host draws the panel
  // again (new nodes), so a locator resolved earlier may be detached under an action - the
  // panel keeps its scroll and the focus across that instead (`renderPanel`).
  const panel = page2.locator('#settings-panel')
  await panel.evaluate((el) => {
    const section = el.querySelector('#settings-mcp') as HTMLElement
    el.scrollTop = section.offsetTop - 8
  })
  const top = await panel.evaluate((el) => el.scrollTop)
  expect(top).toBeGreaterThan(0)
  await mcp.locator('[data-server="tracker"]').getByRole('button', { name: 'Sign in' }).click()
  await expect.poll(() => h.signedIn).toEqual(['tracker'])
  await mcp.locator('[data-server="files"] input[type="checkbox"]').uncheck()
  await expect.poll(() => h.mcpServers[0]!.enabled).toBe(false)
  // The host's answer drawn: the server says "off" (only the re-render writes it).
  await expect(mcp.locator('[data-server="files"]')).toContainText('off')
  // Drawn again, the panel stayed where the person was, the switch kept the focus.
  expect(await panel.evaluate((el) => el.scrollTop)).toBe(top)
  await expect(mcp.locator('[data-server="files"] input[type="checkbox"]')).toBeFocused()
  await shot(page2, 'settings-mcp')
  h2.gateway.close()
  await h.runner.dispose()
})

test('a custom address left aside in this workspace is said on the setup card and in the settings', async ({
  page,
}) => {
  const h = await host()
  h.setup.state = ((state) => async () => ({
    ...(await state()),
    addressNotUsed: ['main' as const],
  }))(h.setup.state)
  await openView(page, h)
  await applyTheme(page, 'dark-modern')
  const said = /custom address \(Base URL\) is not used here for: Model\./
  await expect(page.getByText(said)).toBeVisible()
  await shot(page, 'address-card')
  await h.setup.saveKey('anthropic', 'sk-ant-test-key')
  await page.reload()
  await applyTheme(page, 'dark-modern')
  await page.locator('#settings-button').click()
  await expect(page.locator('#settings-panel').getByText(said)).toBeVisible()
})

/** A second of silence as a WAV: what the stand-in provider answers with. */
const wav = (seconds = 0.3): Uint8Array<ArrayBuffer> => {
  const samples = Math.round(8000 * seconds)
  const out = Buffer.alloc(44 + samples * 2)
  out.write('RIFF', 0)
  out.writeUInt32LE(36 + samples * 2, 4)
  out.write('WAVEfmt ', 8)
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(1, 22)
  out.writeUInt32LE(8000, 24)
  out.writeUInt32LE(16000, 28)
  out.writeUInt16LE(2, 32)
  out.writeUInt16LE(16, 34)
  out.write('data', 36)
  out.writeUInt32LE(samples * 2, 40)
  return new Uint8Array(out)
}

test("read aloud: this computer's voices when it has some, a provider's with its key; no button that cannot work", async ({
  page,
}) => {
  const cspErrors: string[] = []
  page.on('console', (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) cspErrors.push(m.text())
  })
  // The computer's speech synthesis, stood in for: no voice until the test gives one.
  await page.addInitScript(() => {
    const spoken: string[] = []
    const voices: unknown[] = []
    const synth = Object.assign(new EventTarget(), {
      getVoices: () => voices,
      speak: (u: SpeechSynthesisUtterance) => {
        spoken.push(u.text)
        setTimeout(() => u.onend?.(new Event('end') as SpeechSynthesisEvent), 20)
      },
      cancel: () => {},
      pause: () => {},
      resume: () => {},
    })
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true })
    Object.assign(window, {
      spoken,
      gainVoice: () => {
        voices.push({ name: 'Test', lang: 'en-US', localService: true, default: true })
        synth.dispatchEvent(new Event('voiceschanged'))
      },
    })
  })
  const h = await host()
  h.secrets.set('dudkoAgent.apiKey.anthropic', 'sk-ant-test-key')
  h.settings.set('model.provider', 'anthropic')
  h.settings.set('model.id', 'acme-chat-1')
  // The provider's speech endpoint: a fetch in the host, never the page.
  let status = 200
  const asked: string[] = []
  const askedAt: string[] = []
  const speech = createSpeech({
    engine: () => readAloudEngineOf(h.settings.get('readAloud.engine')),
    voice: () => '',
    key: async (p) => h.secrets.get(`dudkoAgent.apiKey.${p}`),
    // Wired as the extension wires it: where the person's settings use that provider's key.
    baseUrlOf: h.setup.keyAddressOf,
    list: async () => [{ id: 'acme-voice-mini-tts', label: 'Voice' }],
    fetch: async (input, init) => {
      askedAt.push(new URL(String(input)).origin)
      asked.push((JSON.parse(String(init?.body)) as { input: string }).input)
      return status === 200
        ? new Response(wav(), { headers: { 'content-type': 'audio/wav' } })
        : new Response('{"error":{"message":"no"}}', {
            status,
            headers: { 'content-type': 'application/json' },
          })
    },
  })
  const requests: string[] = []
  page.on('request', (r) => requests.push(r.url()))
  const { channel, received } = await openView(page, h, speech)
  await applyTheme(page, 'dark-modern')
  const chat = page.locator('dd-agent-chat')
  const box = chat.getByRole('textbox')
  await box.fill('What does src/main.ts export?')
  await box.press('Enter')
  await expect(chat.getByText(/The file starts with: export const greeting/)).toBeVisible()
  const listen = chat.getByRole('button', { name: 'Listen' })
  // No voice on this computer (VS Code on Linux): no button.
  await expect(listen).toHaveCount(0)
  await box.fill('a draft that stays')
  await page.evaluate(() => (window as unknown as { gainVoice: () => void }).gainVoice())
  await expect(listen).toBeVisible()
  await expect(box).toHaveValue('a draft that stays')
  await listen.click()
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { spoken: string[] }).spoken.join(' ')))
    .toContain('export const greeting')
  await expect(listen).toBeVisible()
  expect(received).not.toContainEqual(expect.objectContaining({ type: 'speak' }))
  expect(asked).toEqual([])

  // OpenAI's voice picked in ⚙: nothing to press until its key is saved.
  await page.locator('#settings-button').click()
  const panel = page.locator('#settings-panel')
  await panel.locator('select[data-pref="readAloud.engine"]').selectOption('openai')
  await expect.poll(() => h.settings.get('readAloud.engine')).toBe('openai')
  await shot(page, 'settings-read-aloud')
  await panel.getByRole('button', { name: 'Close the settings' }).click()
  await expect(listen).toHaveCount(0)
  h.secrets.set('dudkoAgent.apiKey.openai', 'sk-test')
  channel.refreshSetup()
  await expect(listen).toBeVisible()
  await listen.click()
  // Made by the host with the key, played by the page, then the button is back.
  await expect.poll(() => asked.join(' ')).toContain('export const greeting')
  await expect(listen).toBeVisible()
  await expect(chat.getByRole('button', { name: 'Stop reading' })).toHaveCount(0)
  await expect(chat.locator('.awr-readaloud__error')).toHaveCount(0)
  expect(new Set(askedAt)).toEqual(new Set(['https://api.openai.com']))

  // OpenAI used through a gateway by the planner, while the chat is on another provider: the key
  // and the text go to the gateway, not to the provider's own address.
  h.settings.set('planner.provider', 'openai')
  h.settings.set('planner.baseUrl', 'https://gateway.example/v1')
  askedAt.length = 0
  await listen.click()
  await expect.poll(() => askedAt.length).toBeGreaterThan(0)
  await expect(chat.getByRole('button', { name: 'Stop reading' })).toHaveCount(0)
  expect(new Set(askedAt)).toEqual(new Set(['https://gateway.example']))

  // Two addresses for one key: nothing goes anywhere, said under the answer.
  h.settings.set('synthesizer.provider', 'openai')
  askedAt.length = 0
  await listen.click()
  await expect(chat.getByRole('alert')).toContainText('more than one address')
  expect(askedAt).toEqual([])
  h.settings.delete('planner.provider')
  h.settings.delete('planner.baseUrl')
  h.settings.delete('synthesizer.provider')

  // The provider refuses: said under the answer, in words.
  status = 401
  await listen.click()
  await expect(chat.getByRole('alert')).toHaveText(
    "OpenAI refused the key. Check it in the chat's ⚙.",
  )
  await shot(page, 'read-aloud-refused')

  // Off: no button at all.
  await page.locator('#settings-button').click()
  await panel.locator('select[data-pref="readAloud.engine"]').selectOption('off')
  await panel.getByRole('button', { name: 'Close the settings' }).click()
  await expect(listen).toHaveCount(0)

  // The policy let the audio play and nothing else out: every request was the view's own files
  // or a blob the page made.
  expect(cspErrors).toEqual([])
  expect(requests.filter((u) => !u.startsWith(origin) && !u.startsWith('blob:'))).toEqual([])
})

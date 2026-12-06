// The README's screenshots (`docs/screenshots/*.png`), rendered from a REAL VS Code: the built
// extension (`dist/`, `pnpm nx build vscode` first) in a pinned VS Code (`@vscode/test-electron`
// downloads it once into `.vscode-test/`, as the integration suite does), on a display (`xvfb-run`
// is started when there is none), driven over the Chrome DevTools protocol by Playwright. The
// model is a scripted OpenAI-compatible server on loopback (`dudkoAgent.model.provider`
// `openai-compatible`): no key, no provider, nothing leaves the machine. The project is a small
// sample made in a temporary folder; the user data is a fresh temporary profile. Run again, it
// gives the same pictures (one VS Code version, one window size, the same script).
//
//   node scripts/screenshots.mjs [--out docs/screenshots] [--raw <dir>] [--extension <dir>]
//
// Each PNG is written at twice the pixels and quantized (sharp's palette PNG: libimagequant), so
// it stays small. Dark Modern, and one in Light Modern. `--raw <dir>` also keeps the unquantized
// captures. The pictures belong to the docs, not to the package: `.vscodeignore` ships none.
import { chromium } from '@playwright/test'
import { downloadAndUnzipVSCode } from '@vscode/test-electron'
import { spawn, spawnSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : fallback
}
const OUT = path.resolve(root, arg('--out', 'docs/screenshots'))
/** The built extension to picture: this folder, or another checkout's (`--extension <dir>`). */
const EXTENSION = path.resolve(arg('--extension', root))
const RAW = arg('--raw') ? path.resolve(arg('--raw')) : undefined
/** One VS Code for every run: the same workbench, the same pictures. Bump it on purpose. */
const VSCODE_VERSION = process.env.VSCODE_VERSION || '1.149.0'
/** The window, in CSS pixels; the display has twice as many (`--force-device-scale-factor=2`). */
const WINDOW = { width: 1280, height: 800 }

// No display: run this script again under a virtual one of the window's size at 2x.
if (process.platform === 'linux' && !process.env.DISPLAY) {
  const r = spawnSync(
    'xvfb-run',
    [
      '-a',
      '-s',
      `-screen 0 ${WINDOW.width * 2}x${WINDOW.height * 2}x24`,
      process.execPath,
      ...process.argv.slice(1),
    ],
    { stdio: 'inherit' },
  )
  process.exit(r.status ?? 1)
}

// --- The model: a scripted OpenAI-compatible server --------------------------------------------

/** What the server lists: sample names, a local server's kind (no real model is named). */
const MODELS = ['sample-coder:14b', 'sample-coder:7b', 'sample-chat:8b']

const CART_BEFORE = [
  'export interface Item {',
  '  name: string',
  '  price: number',
  '  quantity: number',
  '}',
  '',
  '/** The cart total, in cents. */',
  'export function total(items: Item[]): number {',
  '  return items.reduce(',
  '    (sum, item) => sum + item.price,',
  '    0,',
  '  )',
  '}',
  '',
].join('\n')

const stageOf = (system) => {
  if (system.includes('You are the Planner')) return 'planner'
  if (system.includes('You are the Replanner')) return 'replanner'
  if (system.includes('You are the Synthesizer')) return 'synthesizer'
  if (system.includes('Executor')) return 'executor'
  return 'other'
}

/** The reply for one call: `{ text }` or `{ tool: { name, args } }`. */
const script = (body) => {
  const messages = body.messages ?? []
  const system = messages
    .filter((m) => m.role === 'system')
    .map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)))
    .join('\n')
  const done = new Set(
    messages
      .filter((m) => m.role === 'assistant')
      .flatMap((m) => (m.tool_calls ?? []).map((c) => c.function.name)),
  )
  switch (stageOf(system)) {
    case 'planner':
      return {
        text: JSON.stringify({
          thought: 'Read the cart, then fix the total.',
          steps: [
            {
              id: 's1',
              description: 'Read src/cart.ts and fix total() to count quantities',
              expectedOutcome: 'total() multiplies each price by its quantity',
              suggestedTools: ['read_file', 'edit_file'],
            },
          ],
        }),
      }
    case 'replanner':
      return { text: JSON.stringify({ mode: 'finish', reason: 'The fix is in.' }) }
    case 'synthesizer':
      return {
        text: [
          'Fixed: `total()` in `src/cart.ts` ignored the quantity of each item.',
          '',
          'It now adds `price * quantity` for every item, so two mugs at 1200 cents count as 2400.',
        ].join('\n'),
      }
    case 'executor':
      if (!done.has('read_file'))
        return { tool: { name: 'read_file', args: { path: 'src/cart.ts' } } }
      if (!done.has('edit_file'))
        return {
          tool: {
            name: 'edit_file',
            args: {
              path: 'src/cart.ts',
              edits: [
                {
                  oldText: 'sum + item.price,',
                  newText: 'sum + item.price * item.quantity,',
                },
              ],
            },
          },
        }
      return { text: 'total() now multiplies each price by its quantity.' }
    default:
      return { text: 'ok' }
  }
}

const usage = { prompt_tokens: 1200, completion_tokens: 80, total_tokens: 1280 }

const startModelServer = async () => {
  let calls = 0
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x')
    if (req.method === 'GET' && url.pathname === '/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          object: 'list',
          data: MODELS.map((id) => ({ id, object: 'model', created: 0, owned_by: 'local' })),
        }),
      )
      return
    }
    if (req.method !== 'POST' || url.pathname !== '/v1/chat/completions') {
      res.writeHead(404).end()
      return
    }
    let raw = ''
    for await (const chunk of req) raw += chunk
    const body = JSON.parse(raw)
    const reply = script(body)
    const id = `chatcmpl-${++calls}`
    const toolCall = reply.tool && {
      index: 0,
      id: `call_${calls}`,
      type: 'function',
      function: { name: reply.tool.name, arguments: JSON.stringify(reply.tool.args) },
    }
    const finish = reply.tool ? 'tool_calls' : 'stop'
    if (!body.stream) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          id,
          object: 'chat.completion',
          created: 0,
          model: body.model,
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: reply.text ?? null,
                ...(toolCall ? { tool_calls: [toolCall] } : {}),
              },
              finish_reason: finish,
            },
          ],
          usage,
        }),
      )
      return
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const send = (delta, finishReason = null, extra = {}) =>
      res.write(
        `data: ${JSON.stringify({
          id,
          object: 'chat.completion.chunk',
          created: 0,
          model: body.model,
          choices: [{ index: 0, delta, finish_reason: finishReason }],
          ...extra,
        })}\n\n`,
      )
    send({ role: 'assistant', content: '' })
    if (toolCall) send({ tool_calls: [toolCall] })
    else send({ content: reply.text })
    send({}, finish, { usage })
    res.end('data: [DONE]\n\n')
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return { server, baseUrl: `http://127.0.0.1:${server.address().port}/v1` }
}

// --- VS Code ------------------------------------------------------------------------------------

const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer()
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address()
      s.close(() => resolve(port))
    })
  })

/** The sample project: a cart with a bug the agent fixes. Nothing of anyone's own. */
const makeWorkspace = async () => {
  const dir = path.join(await mkdtemp(path.join(os.tmpdir(), 'dd-shots-')), 'acme-shop')
  const file = async (rel, text) => {
    await mkdir(path.dirname(path.join(dir, rel)), { recursive: true })
    await writeFile(path.join(dir, rel), text)
  }
  await file('src/cart.ts', CART_BEFORE)
  await file(
    'src/format.ts',
    'export const money = (cents: number): string => `$${(cents / 100).toFixed(2)}`\n',
  )
  await file(
    'package.json',
    JSON.stringify({ name: 'acme-shop', private: true, type: 'module' }, null, 2) + '\n',
  )
  await file('README.md', '# acme-shop\n\nA sample shop.\n')
  return dir
}

const WORKBENCH = {
  'workbench.startupEditor': 'none',
  'workbench.tips.enabled': false,
  'workbench.enableExperiments': false,
  'workbench.secondarySideBar.defaultVisibility': 'visible',
  'update.mode': 'none',
  'telemetry.telemetryLevel': 'off',
  'extensions.autoCheckUpdates': false,
  'extensions.autoUpdate': false,
  'extensions.ignoreRecommendations': true,
  'chat.disableAIFeatures': true,
  'window.restoreWindows': 'none',
  'window.commandCenter': true,
  'editor.minimap.enabled': false,
  'editor.occurrencesHighlight': 'off',
  'editor.cursorBlinking': 'solid',
  // What the language server adds arrives at its own pace: the grammar's colours only, and no
  // symbols in the breadcrumbs, so every run draws the code the same.
  'editor.semanticHighlighting.enabled': false,
  'breadcrumbs.symbolPath': 'off',
  'editor.hover.enabled': false,
  'editor.lightbulb.enabled': 'off',
  'git.enabled': false,
  'typescript.disableAutomaticTypeAcquisition': true,
  'files.autoSave': 'off',
}

/** Open VS Code over `workspace` (and `files`) with these user settings; Playwright on it. */
const launch = async (code, workspace, files, settings) => {
  const profile = await mkdtemp(path.join(os.tmpdir(), 'dd-shots-profile-'))
  await mkdir(path.join(profile, 'data', 'User'), { recursive: true })
  await writeFile(
    path.join(profile, 'data', 'User', 'settings.json'),
    JSON.stringify({ ...WORKBENCH, ...settings }, null, 2),
  )
  // Installed as a .vsix would be (its files in the profile's extensions folder), not as an
  // extension under development: the window's title is the workspace's, as a person sees it.
  const manifest = JSON.parse(await readFile(path.join(EXTENSION, 'package.json'), 'utf8'))
  const installed = path.join(
    profile,
    'extensions',
    `${manifest.publisher}.${manifest.name}-${manifest.version}`,
  )
  for (const f of ['package.json', 'README.md', 'LICENSE', 'dist', 'media'])
    await cp(path.join(EXTENSION, f), path.join(installed, f), { recursive: true })
  const port = await freePort()
  const child = spawn(
    code,
    [
      ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []),
      '--disable-gpu',
      '--force-device-scale-factor=2',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${path.join(profile, 'data')}`,
      `--extensions-dir=${path.join(profile, 'extensions')}`,
      '--disable-workspace-trust',
      '--skip-welcome',
      '--skip-release-notes',
      '--new-window',
      workspace,
      ...files,
    ],
    { stdio: 'ignore', env: { ...process.env, VSCODE_CLI: undefined } },
  )
  let browser
  for (let i = 0; i < 100 && !browser; i++) {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => undefined)
    if (!browser) await new Promise((r) => setTimeout(r, 300))
  }
  if (!browser) throw new Error('VS Code did not open its debugging port')
  let page
  for (let i = 0; i < 100 && !page; i++) {
    page = browser
      .contexts()
      .flatMap((c) => c.pages())
      .find((p) => p.url().includes('workbench'))
    if (!page) await new Promise((r) => setTimeout(r, 300))
  }
  if (!page) throw new Error('no workbench window')
  await page.locator('.monaco-workbench').waitFor()
  return {
    page,
    close: async () => {
      await browser.close().catch(() => {})
      child.kill()
      await new Promise((r) => setTimeout(r, 500))
      await rm(profile, { recursive: true, force: true }).catch(() => {})
    },
  }
}

/** Run a command from the Command Palette, as a person does. */
const runCommand = async (page, title) => {
  await page.keyboard.press('F1')
  const input = page.locator('.quick-input-widget input')
  await input.waitFor()
  await input.fill(`>${title}`)
  await page.locator('.quick-input-list .monaco-list-row', { hasText: title }).first().waitFor()
  await page.keyboard.press('Enter')
}

/** The chat's webview frame (the one that draws `#settings-button`), opened if it is not. */
const chatFrame = async (page) => {
  for (let i = 0; i < 200; i++) {
    if (i === 25) await runCommand(page, 'Agent: Open Chat')
    for (const frame of page.frames()) {
      if (
        await frame
          .locator('#settings-button')
          .count()
          .catch(() => 0)
      ) {
        await layout(page)
        return frame
      }
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error('the chat view did not open')
}

/**
 * The chat's clock, pinned: the chat stamps each event with `Date.now()` as it arrives and draws
 * durations from those stamps (a tool call's, the turn's, the composer's running time). Pinned to
 * `ms` (moved only by the script, between the moments it waits for), every picture shows the
 * same durations on every run.
 */
const pinClock = (frame, ms) =>
  frame.evaluate((t) => {
    globalThis.__ddShotsNow = t
    if (!globalThis.__ddShotsPinned) {
      globalThis.__ddShotsPinned = true
      Date.now = () => globalThis.__ddShotsNow
    }
  }, ms)
const T0 = Date.UTC(2026, 0, 5, 10, 0, 0)

/**
 * The chat holds still: no animation or transition in its document and in the chat's shadow root
 * (a spinner frozen at its first frame), as the repository's browser tests run. Playwright's own
 * `animations: 'disabled'` does not reach into the webview's frame.
 */
const STILL =
  '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}'
const holdStill = (frame) =>
  frame.evaluate((css) => {
    const add = (root) => {
      if (root.querySelector?.('style[data-dd-shots]')) return
      const style = document.createElement('style')
      style.dataset.ddShots = ''
      style.textContent = css
      ;(root === document ? document.head : root).append(style)
    }
    add(document)
    for (const el of document.querySelectorAll('*')) if (el.shadowRoot) add(el.shadowRoot)
  }, STILL)

/** Drag the sash nearest to a part's edge by `dx` CSS pixels, as a person widens a side bar. */
const dragEdge = async (page, part, edge, dx) => {
  const b = await page.locator(part).boundingBox()
  if (!b || Math.abs(dx) < 2) return
  const at = edge === 'left' ? b.x : b.x + b.width
  const sashes = await page.locator('.monaco-sash.vertical').evaluateAll((els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y, h: r.height, w: r.width }
    }),
  )
  const sash = sashes
    .filter((s) => s.h > 100 && s.w > 0)
    .sort((p, q) => Math.abs(p.x - at) - Math.abs(q.x - at))[0]
  if (!sash || Math.abs(sash.x - at) > 12) return
  const y = sash.y + sash.h / 2
  await page.mouse.move(sash.x, y)
  await page.mouse.down()
  await page.mouse.move(sash.x + dx / 2, y, { steps: 5 })
  await page.mouse.move(sash.x + dx, y, { steps: 5 })
  await page.mouse.up()
}

/** The layout of every picture: a narrower Explorer, a chat about 400 px wide. */
const layout = async (page) => {
  await dragEdge(page, '.part.sidebar', 'right', 220 - (await widthOf(page, '.part.sidebar')))
  await dragEdge(
    page,
    '.part.auxiliarybar',
    'left',
    (await widthOf(page, '.part.auxiliarybar')) - 400,
  )
}
const widthOf = async (page, sel) => (await page.locator(sel).boundingBox())?.width ?? 0

/** Notifications and hovers out of the picture; the mouse parked off every control. */
const settle = async (page) => {
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('.notifications-toasts, .notifications-center'))
      el.style.display = 'none'
  })
  await page.mouse.move(WINDOW.width / 2, WINDOW.height - 2)
  await page.waitForTimeout(1_200)
}

const shots = []
const capture = async (page, name, clip, { hover } = {}) => {
  for (const frame of page.frames()) await holdStill(frame).catch(() => {})
  await settle(page)
  if (hover) {
    await hover.hover()
    await page
      .locator('.monaco-hover, .workbench-hover')
      .first()
      .waitFor()
      .catch(() => {})
    await page.waitForTimeout(400)
  }
  const png = await page.screenshot({ ...(clip ? { clip } : {}), animations: 'disabled' })
  if (RAW) {
    await mkdir(RAW, { recursive: true })
    await writeFile(path.join(RAW, `${name}.png`), png)
  }
  // Quantized to a palette (libimagequant): flat UI colours survive, the file shrinks ~4x.
  const out = await sharp(png)
    .png({ palette: true, quality: 90, effort: 10, compressionLevel: 9, dither: 0.6 })
    .toBuffer()
  await mkdir(OUT, { recursive: true })
  await writeFile(path.join(OUT, `${name}.png`), out)
  const { width, height } = await sharp(out).metadata()
  shots.push(`${name}.png ${width}x${height} ${(out.length / 1024).toFixed(0)} KB`)
}

/** The box of an element of the workbench, widened by `pad`, inside the window. */
const boxOf = async (locator, pad = 0, maxHeight = Infinity) => {
  const b = await locator.boundingBox()
  if (!b) throw new Error('not on screen')
  const x = Math.max(0, Math.floor(b.x - pad))
  const y = Math.max(0, Math.floor(b.y - pad))
  return {
    x,
    y,
    width: Math.min(WINDOW.width - x, Math.ceil(b.width + 2 * pad)),
    height: Math.min(WINDOW.height - y, Math.ceil(b.height + 2 * pad), maxHeight),
  }
}

// --- The pictures -------------------------------------------------------------------------------

const code = await downloadAndUnzipVSCode({
  version: VSCODE_VERSION,
  cachePath: path.join(root, '.vscode-test'),
})
const { server, baseUrl } = await startModelServer()
const onServer = {
  'dudkoAgent.model.provider': 'openai-compatible',
  'dudkoAgent.model.id': MODELS[0],
  'dudkoAgent.model.baseUrl': baseUrl,
  'dudkoAgent.openaiCompatible.baseUrl': baseUrl,
  'dudkoAgent.approval.mode': 'ask-writes',
}

try {
  // 1. The quick start: no provider yet - the setup card in the chat's place; the editor's title
  // bar with the Agent button (where this build has one).
  {
    const ws = await makeWorkspace()
    const vs = await launch(code, ws, [path.join(ws, 'src', 'cart.ts')], {})
    const { page } = vs
    const frame = await chatFrame(page)
    await frame.locator('#setup-card').waitFor()
    await frame.getByText('Pick a provider and paste your API key to start.').waitFor()
    const sidebar = page.locator('.part.auxiliarybar')
    await capture(page, 'vscode-setup', await boxOf(sidebar, 0, 300))
    const button = page.locator('.editor-actions .action-label[aria-label^="Open Chat"]').first()
    if (await button.count()) {
      // The editor's title bar: the file's tab, the Agent button and its tooltip.
      const group = await boxOf(page.locator('.editor-group-container').first())
      await capture(
        page,
        'vscode-editor-button',
        {
          x: group.x,
          y: group.y,
          width: Math.min(WINDOW.width - group.x, group.width + 24),
          height: 96,
        },
        { hover: button },
      )
    } else {
      console.warn(
        'no Agent button in the editor title bar in this build: vscode-editor-button skipped',
      )
    }
    await vs.close()
  }

  // 2. A turn on the scripted server: the plan, read_file, then edit_file - its diff in VS Code's
  // diff editor and the approval card in the chat. Then the model chip. Dark Modern.
  for (const theme of ['Default Dark Modern', 'Default Light Modern']) {
    const dark = theme.includes('Dark')
    const ws = await makeWorkspace()
    const vs = await launch(code, ws, [path.join(ws, 'src', 'cart.ts')], {
      ...onServer,
      'workbench.colorTheme': theme,
    })
    const { page } = vs
    const frame = await chatFrame(page)
    const chat = frame.locator('dd-agent-chat')
    const box = chat.getByRole('textbox')
    await box.waitFor()
    await box.fill('The cart total ignores quantities. Fix it.')
    // Everything up to the card happens "at" T0; the card waits 3 s; the person allows it at 4.2 s.
    await pinClock(frame, T0)
    await box.press('Enter')
    const allow = chat.getByRole('button', { name: 'Allow once' })
    await allow.waitFor({ timeout: 60_000 })
    await page.locator('.monaco-diff-editor').first().waitFor()
    await pinClock(frame, T0 + 3_000)
    await page.waitForTimeout(1_500) // the composer's running time ticks once a second
    if (dark) await capture(page, 'vscode-approval')
    await pinClock(frame, T0 + 4_200)
    await allow.click()
    await chat.getByText(/Fixed: /).waitFor({ timeout: 60_000 })
    if (dark) {
      // The chat's ⚙ settings: its Models section (a model per role) and the keys below it.
      await frame.locator('#settings-button').click()
      const settings = frame.locator('#settings-panel')
      await settings.getByText('Models', { exact: true }).waitFor()
      const top = (await settings.boundingBox()).y
      const keys = await frame.locator('#settings-keys').boundingBox()
      const side = await boxOf(page.locator('.part.auxiliarybar'))
      await capture(page, 'vscode-settings-models', {
        x: side.x,
        y: Math.floor(top),
        width: side.width,
        height: Math.ceil(keys.y + keys.height - top + 12),
      })
    } else {
      // The answer with its step unfolded: the plan's step and the two tool calls.
      await chat.getByText(/1 step · 2 tool calls/).click()
      await chat.getByText('edit_file').first().waitFor()
      await capture(page, 'vscode-answer-light')
    }
    await vs.close()
  }
} finally {
  server.close()
}

console.log(`wrote ${shots.length} screenshots to ${path.relative(process.cwd(), OUT) || '.'}:`)
for (const s of shots) console.log(`  ${s}`)

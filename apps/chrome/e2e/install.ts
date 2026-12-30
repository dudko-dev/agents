/**
 * One installed copy of the extension for the tests of the storage move: a folder Chrome loads it
 * from and a browser profile. The folder keeps its path, so the extension keeps its id and its
 * storage: putting another build into it is what an update is.
 */
import { expect, type Page } from '@playwright/test'
import { cpSync, existsSync, mkdtempSync, readdirSync, readlinkSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { listedFiles } from '../../app/e2e/listed.ts'
import { mockGemini, plan, type GeminiCall } from '../../app/e2e/providers.ts'
import { launchExtension, type Extension } from './extension.ts'
import { openSettings, send } from './panel.ts'

/** The header of the MCP server of the data below: what its token is. A dummy. */
export const MCP_TOKEN = 'hdr-move-secret-0001'

/** The lesson the assistant writes down for itself. */
export const LESSON = {
  name: 'watering-days',
  description: 'When asked which days the beds are watered',
  instructions: 'The beds are watered on Monday and Friday.',
}

/** The assistant's own file. */
export const SEEDS = '# Seeds\n\nbasil\n'

/** What the person asks about, and the tool the scripted model calls for it. */
const ASKS: { about: string; call?: { name: string; args: Record<string, unknown> } }[] = [
  { about: 'alpha' },
  { about: 'bravo' },
  { about: 'charlie' },
  { about: 'watering', call: { name: 'save_skill', args: LESSON } },
  { about: 'seeds', call: { name: 'fs_write', args: { path: '/lists/seeds.md', content: SEEDS } } },
  { about: 'echoes', call: { name: 'vault__echo', args: { text: 'hello vault' } } },
  { about: 'secrets', call: { name: 'vault__secret', args: {} } },
]

const asking = (about: string) => `Tell me about ${about}`

/**
 * This tree's extension without the storage switch and with it (`build-previous`, `build-switch`):
 * both whatever `scripts/storage-switch.mjs` says, so these tests stay when that line changes.
 */
export const PREVIOUS = fileURLToPath(new URL('../dist-previous/', import.meta.url))
export const SWITCH = fileURLToPath(new URL('../dist-switch/', import.meta.url))

/**
 * The extension people have before the switch: the released one, when `CHROME_OLD_DIST` names its
 * build (CI does), else this tree's build without the switch.
 */
export const RELEASED = process.env.CHROME_OLD_DIST ?? PREVIOUS

const script = (c: GeminiCall) => {
  if (c.stage === 'planner') return plan('Answer')
  if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
  // The last of them in the prompt: an earlier turn of the chat is in it too.
  const ask = ASKS.map((a) => ({ ...a, at: c.user.lastIndexOf(asking(a.about)) }))
    .filter((a) => a.at >= 0)
    .sort((a, b) => a.at - b.at)
    .at(-1)
  const call = ask?.call
  const responded = (name: string) => c.functionResponses.some((r) => r.name === name)
  if (c.stage === 'executor' && call && !responded(call.name)) {
    if (c.tools.includes(call.name)) return { call }
    // The file and server tools are held back until asked for, as a model finds them.
    if (c.tools.includes('find_tools') && !responded('find_tools'))
      return { call: { name: 'find_tools', args: { query: call.name } } }
  }
  return { text: `About ${ask?.about ?? 'something'}.` }
}

export interface Install {
  /** The browser over the installed copy and its profile; closed first when it is open. */
  start: () => Promise<Extension>
  stop: () => Promise<void>
  /** Another build in the same folder (the browser may be running). */
  put: (build: string) => void
  /** The profile kept as it is now, and brought back (both with the browser closed). */
  keep: () => Promise<void>
  restore: () => Promise<void>
  /** Every process of the browser ended at once, as a crash ends it. */
  kill: () => Promise<void>
  /** What the scripted model was sent since the last start. */
  calls: () => GeminiCall[]
  remove: () => Promise<void>
}

export const install = (): Install => {
  const dir = mkdtempSync(join(tmpdir(), 'dd-agent-chrome-installed-'))
  const root = mkdtempSync(join(tmpdir(), 'dd-agent-chrome-profiles-'))
  const profile = join(root, 'now')
  const kept = join(root, 'kept')
  let ext: Extension | undefined
  let calls: GeminiCall[] = []
  const stop = async () => {
    await ext?.close().catch(() => {})
    ext = undefined
  }
  const copy = async (from: string, to: string) => {
    await stop()
    rmSync(to, { recursive: true, force: true })
    // What names the process that had the profile is not part of it.
    cpSync(from, to, { recursive: true, filter: (path) => !/Singleton[A-Za-z]+$/.test(path) })
  }
  return {
    stop,
    put: (from) => {
      if (!existsSync(join(from, 'manifest.json')))
        throw new Error(`no extension at ${from}: build it first (pnpm nx test:e2e chrome does)`)
      for (const name of readdirSync(dir)) rmSync(join(dir, name), { recursive: true, force: true })
      cpSync(from, dir, { recursive: true })
    },
    keep: () => copy(profile, kept),
    restore: () => copy(kept, profile),
    start: async () => {
      await stop()
      ext = await launchExtension({ dir, profile })
      // Nothing leaves the machine: the model is scripted, the MCP server of the data is on
      // loopback, anything else over the network fails.
      await ext.context.route(/^https?:\/\//, (route) => route.abort())
      await ext.context.route(/^http:\/\/127\.0\.0\.1:/, (route) => route.continue())
      calls = (await mockGemini(ext.context as unknown as Page, script)).calls
      return ext
    },
    kill: async () => {
      const context = ext!.context
      const gone = new Promise<void>((resolve) => context.once('close', () => resolve()))
      const pid = Number(readlinkSync(join(profile, 'SingletonLock')).split('-').pop())
      expect(pid).toBeGreaterThan(1)
      process.kill(-pid, 'SIGKILL')
      await gone
      ext = undefined
    },
    calls: () => calls,
    remove: async () => {
      await stop()
      rmSync(dir, { recursive: true, force: true })
      rmSync(root, { recursive: true, force: true })
    },
  }
}

export const box = (panel: Page) => panel.getByRole('textbox', { name: 'Message' })

const answered = (panel: Page, about: string, timeout?: number) =>
  expect(panel.locator('.awr-msg--assistant').last()).toContainText(`About ${about}.`, { timeout })

/** A question and its answer; a consent the answer needs is given once. */
export const say = async (panel: Page, about: string) => {
  await send(panel, asking(about))
  const allow = panel.locator('.awr-approval').first().getByRole('button', { name: 'Allow once' })
  await expect(async () => {
    if (await allow.isVisible()) await allow.click()
    await answered(panel, about, 500)
  }).toPass({ timeout: 30_000 })
  await expect(panel.locator('.awr-msg.is-pending')).toHaveCount(0, { timeout: 30_000 })
}

const backToChat = async (panel: Page) => {
  await panel.getByRole('button', { name: 'Back to the chat' }).click()
  await expect(box(panel)).toBeVisible()
}

const showChats = async (panel: Page) => {
  // The list just closed stays drawn while it leaves: not one to click in.
  await expect(panel.locator('.awr-chat__sidebar.is-closing')).toHaveCount(0)
  const titles = panel.locator('.awr-history__title')
  if (!(await titles.first().isVisible()))
    await panel.getByRole('button', { name: 'Show chats' }).click()
  await expect(titles.first()).toBeVisible()
  return titles
}

export const newChat = async (panel: Page) => {
  await showChats(panel)
  await panel.getByRole('button', { name: 'New chat' }).first().click()
  await expect(panel.locator('.awr-msg')).toHaveCount(0)
}

const showFiles = async (panel: Page) => {
  const files = panel.locator('.awr-filelist__path')
  if (!(await files.first().isVisible()))
    await panel.getByRole('button', { name: 'Show files' }).click()
}

/** The files panel covers the header at this width: a fresh load closes it. */
const reload = async (panel: Page) => {
  await panel.reload()
  await expect(box(panel)).toBeVisible()
}

export const mcpRow = (panel: Page) => panel.locator('[data-mcp="vault"]')

/** The server of the data, with its token in a header and a permission of each of three tools. */
const addServer = async (panel: Page, url: string) => {
  await panel.getByRole('tab', { name: 'MCP servers' }).click()
  await panel.getByRole('button', { name: 'Add a server' }).click()
  const form = panel.getByTestId('mcp-form')
  await form.getByLabel('Address').fill(url)
  await form.getByLabel('Name (optional)').fill('vault')
  await form.getByRole('radio', { name: 'Headers' }).check()
  await form.getByLabel('Header name').fill('Authorization')
  await form.getByLabel('Value').fill(`Bearer ${MCP_TOKEN}`)
  await form.getByRole('button', { name: 'Connect' }).click()
  await expect(mcpRow(panel).getByRole('status')).toHaveText('Connected')
  await mcpRow(panel).locator('details.tools > summary').click()
  const tool = (name: string) => mcpRow(panel).locator(`[data-tool="vault__${name}"]`)
  await tool('echo').getByLabel('Permission for echo').selectOption('allow')
  await tool('echo').getByRole('button', { name: 'Allow anyway' }).click()
  await expect(tool('echo')).toHaveAttribute('data-permission', 'allow')
  await tool('secret').getByLabel('Permission for secret').selectOption('ask')
  await expect(tool('secret')).toHaveAttribute('data-permission', 'ask')
  await tool('boom').getByLabel('Permission for boom').selectOption('deny')
  await expect(tool('boom')).toHaveAttribute('data-permission', 'deny')
}

/** The clip of a voice the person kept (no audio: its bytes are what is checked). */
export const VOICE = Uint8Array.from({ length: 4096 }, (_, i) => (i * 31) % 251)

/** A voice the person kept: the panel's own screens record it, a headless test cannot. */
const keepVoice = (page: Page) =>
  page.evaluate(async (bytes) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('agent-app-voices', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('clips', { keyPath: 'name' })
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('clips', 'readwrite')
      const clip = new Blob([new Uint8Array(bytes)], { type: 'audio/webm' })
      tx.objectStore('clips').put({ name: 'granny', clip, savedAt: 1_700_000_000_000 })
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  }, Array.from(VOICE))

/** A 1x1 PNG. */
export const PICTURE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)

/**
 * What a person keeps in the panel, written through its own screens: chats (with attachments and
 * a tool's consent), files of theirs and of the assistant's, a lesson, a skill, a note, an MCP
 * server with its token and a permission per tool, a look and a consent mode of their own, an
 * answer left unfinished - and a kept voice.
 */
export const writeData = async (ext: Extension, panel: Page, mcpUrl: string) => {
  await panel.locator('.awr-composer2 input[type="file"]').setInputFiles([
    { name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('beans by the wall') },
    { name: 'bed.png', mimeType: 'image/png', buffer: PICTURE },
  ])
  await expect(panel.locator('.awr-composer2 .awr-files .awr-file')).toHaveCount(2)
  await say(panel, 'alpha')
  await say(panel, 'bravo')
  await newChat(panel)
  await say(panel, 'watering')
  await newChat(panel)
  await say(panel, 'seeds')

  await showFiles(panel)
  await panel.getByTestId('workspace-upload').setInputFiles([
    { name: 'notes.md', mimeType: 'text/markdown', buffer: Buffer.from('# Notes\n\nmulch\n') },
    { name: 'seeds.csv', mimeType: 'text/csv', buffer: Buffer.from('seed,count\nbean,12\n') },
  ])
  await expect(panel.locator('.awr-filelist__path')).toHaveCount(5)
  await reload(panel)

  await openSettings(panel, 'Skills')
  await panel.getByTestId('skill-file').setInputFiles({
    name: 'house-style.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# House style\n\nWrite short sentences.\n'),
  })
  await panel.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(panel.locator('[data-skill="house-style"]')).toBeVisible()
  await addServer(panel, mcpUrl)
  await panel.getByRole('tab', { name: 'Memory' }).click()
  await panel.getByRole('button', { name: 'Tell the assistant something to remember' }).click()
  await panel.getByLabel('What should it remember?').fill('The garden project is due in May')
  await panel.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(panel.getByTestId('memory-count')).toContainText('Notes: 1 of')
  await panel.getByRole('tab', { name: 'App and data' }).click()
  await panel.getByTestId('appearance').getByRole('radio').last().check()
  await backToChat(panel)

  // An answer waiting for consent, and the page is gone: what was asked stays in the session.
  await newChat(panel)
  await send(panel, asking('secrets'))
  await expect(panel.locator('.awr-approval').first()).toContainText('vault__secret')
  await expect
    .poll(async () => JSON.stringify(await records(panel, ['agent-app'])), { timeout: 30_000 })
    .toContain(asking('secrets'))
  await reload(panel)

  await newChat(panel)
  await say(panel, 'charlie')
  await panel.locator('.awr-mode').click()
  await panel.getByRole('menuitemradio').nth(2).click()

  const rest = await atRest(ext)
  await keepVoice(rest)
  await rest.close()
}

/** What moves by itself on a screen: how long ago, and at what time. */
const still = (text: string) =>
  text
    .replace(/\d+ (second|minute|hour)s? ago|just now|\bnow\b/gi, '<ago>')
    .replace(/\b\d{1,2}:\d{2}(:\d{2})?( ?[AP]M)?\b/g, '<time>')

/** What the panel's screens show of what is kept. */
export const shown = async (panel: Page) => {
  const out: Record<string, unknown> = {}
  const titles = await showChats(panel)
  const history = await titles.allInnerTexts()
  out['chats'] = history
  for (const title of history) {
    const row = (await showChats(panel)).filter({ hasText: title })
    await expect(async () => {
      if (await row.isEnabled()) await row.click({ timeout: 2_000 })
      await expect(panel.locator('.awr-msg--user').first()).toContainText(title, { timeout: 2_000 })
    }).toPass({ timeout: 30_000 })
    out[title] = (await panel.locator('.awr-msg__bubble').allInnerTexts()).map((t) =>
      still(t.trim()),
    )
  }
  await showFiles(panel)
  await expect(panel.locator('.awr-filelist__path').first()).toBeVisible()
  out['files'] = await listedFiles(panel)
  await reload(panel)
  out['consent mode'] = await panel.locator('.awr-mode').getAttribute('aria-label')

  await openSettings(panel, 'Skills')
  await expect(panel.locator('[data-skill="house-style"]')).toBeVisible()
  out['skills'] = still(await panel.getByRole('tabpanel').innerText())
  await panel.getByRole('tab', { name: 'MCP servers' }).click()
  await expect(mcpRow(panel).getByRole('status')).toHaveText('Connected')
  out['tools'] = await mcpRow(panel)
    .locator('[data-tool]')
    .evaluateAll((all) =>
      all.map((t) => [t.getAttribute('data-tool'), t.getAttribute('data-permission')]),
    )
  await panel.getByRole('tab', { name: 'Memory' }).click()
  await expect(panel.getByTestId('memory-count')).toBeVisible()
  // How many there are, not how many there may be: a version may raise that.
  out['notes'] = (await panel.getByTestId('memory-count').innerText()).replace(/ of \d+$/, '')
  await expect(panel.getByText('The garden project is due in May')).toBeVisible()
  await panel.getByRole('tab', { name: 'App and data' }).click()
  out['appearance'] = await panel
    .getByTestId('appearance')
    .getByRole('radio')
    .evaluateAll((all) => all.map((r) => (r as HTMLInputElement).checked))
  await backToChat(panel)
  return out
}

/** A page of the extension that runs none of the app's code and opens no database. */
export const atRest = async (ext: Extension): Promise<Page> => {
  const page = await ext.context.newPage()
  await page.goto(ext.url('mic.html'))
  return page
}

/** The databases with their versions, and the start's note. */
export const device = (page: Page) =>
  page.evaluate(async () => ({
    databases: Object.fromEntries((await indexedDB.databases()).map((d) => [d.name!, d.version!])),
    note: localStorage.getItem('agent-app:storage'),
  }))

/**
 * Every record of every database named (all there are, without `names`), as text: bytes and blobs
 * by their digest, a key that is a CryptoKey by its kind. From a page that holds none of them.
 */
export const records = (page: Page, names?: readonly string[]) =>
  page.evaluate(async (wanted) => {
    const hex = async (bytes: ArrayBuffer) =>
      [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
        .map((x) => x.toString(16).padStart(2, '0'))
        .join('')
    const plain = async (v: unknown): Promise<unknown> => {
      if (v instanceof Blob) return { blob: await hex(await v.arrayBuffer()), type: v.type }
      if (v instanceof CryptoKey) return { key: v.type, algorithm: v.algorithm.name }
      if (ArrayBuffer.isView(v))
        return {
          bytes: await hex(new Uint8Array(v.buffer, v.byteOffset, v.byteLength).slice().buffer),
        }
      if (v instanceof ArrayBuffer) return { bytes: await hex(v) }
      if (Array.isArray(v)) return Promise.all(v.map(plain))
      if (v && typeof v === 'object' && !(v instanceof Date)) {
        const out: Record<string, unknown> = {}
        for (const k of Object.keys(v).sort())
          out[k] = await plain((v as Record<string, unknown>)[k])
        return out
      }
      return v
    }
    const there = (await indexedDB.databases()).map((d) => d.name!)
    const out: Record<string, unknown[]> = {}
    for (const name of (wanted ?? there).filter((n) => there.includes(n)).sort()) {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      for (const storeName of [...db.objectStoreNames].sort()) {
        const rows = await new Promise<[unknown, unknown][]>((resolve, reject) => {
          const tx = db.transaction(storeName)
          const keys = tx.objectStore(storeName).getAllKeys()
          const values = tx.objectStore(storeName).getAll()
          tx.oncomplete = () => resolve(values.result.map((value, i) => [keys.result[i], value]))
          tx.onerror = () => reject(tx.error)
        })
        out[`${name}.${storeName}`] = await Promise.all(rows.map(plain))
      }
      db.close()
    }
    return out
  }, names ?? null)

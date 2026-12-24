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
import { mockGemini, plan, type GeminiCall } from '../../app/e2e/providers.ts'
import { launchExtension, type Extension } from './extension.ts'
import { openSettings, send } from './panel.ts'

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
  const asked = /(alpha|bravo|charlie)/i.exec(c.user)?.[1]?.toLowerCase() ?? 'something'
  return { text: `About ${asked}.` }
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
      // Nothing leaves the machine: the model is scripted, anything else over the network fails.
      await ext.context.route(/^https?:\/\//, (route) => route.abort())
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

export const say = async (panel: Page, word: string) => {
  await send(panel, `Tell me about ${word}`)
  await expect(panel.locator('.awr-msg--assistant').last()).toContainText(`About ${word}.`)
  await expect(panel.locator('.awr-msg.is-pending')).toHaveCount(0, { timeout: 30_000 })
}

const backToChat = async (panel: Page) => {
  await panel.getByRole('button', { name: 'Back to the chat' }).click()
  await expect(box(panel)).toBeVisible()
}

const showChats = async (panel: Page) => {
  const titles = panel.locator('.awr-history__title')
  if (!(await titles.first().isVisible()))
    await panel.getByRole('button', { name: 'Show chats' }).click()
  await expect(titles.first()).toBeVisible()
  return titles
}

const showFiles = async (panel: Page) => {
  const files = panel.locator('.awr-filelist__path')
  if (!(await files.first().isVisible()))
    await panel.getByRole('button', { name: 'Show files' }).click()
}

/** Two chats, two files of the workspace, a note of the memory and a look of one's own. */
export const writeData = async (panel: Page) => {
  await say(panel, 'alpha')
  await say(panel, 'bravo')
  await showChats(panel)
  await panel.getByRole('button', { name: 'New chat' }).first().click()
  await say(panel, 'charlie')

  await showFiles(panel)
  await panel.getByTestId('workspace-upload').setInputFiles([
    { name: 'notes.md', mimeType: 'text/markdown', buffer: Buffer.from('# Notes\n\nmulch\n') },
    { name: 'seeds.csv', mimeType: 'text/csv', buffer: Buffer.from('seed,count\nbean,12\n') },
  ])
  await expect(panel.locator('.awr-filelist__path')).toHaveCount(2)
  await panel.reload()
  await expect(box(panel)).toBeVisible()

  await openSettings(panel, 'Memory')
  await panel.getByRole('button', { name: 'Tell the assistant something to remember' }).click()
  await panel.getByLabel('What should it remember?').fill('The garden project is due in May')
  await panel.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(panel.getByTestId('memory-count')).toContainText('Notes: 1 of')
  await panel.getByRole('tab', { name: 'App and data' }).click()
  await panel.getByTestId('appearance').getByRole('radio').last().check()
  await backToChat(panel)
}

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
    out[title] = (await panel.locator('.awr-msg__bubble').allInnerTexts()).map((t) => t.trim())
  }
  await showFiles(panel)
  await expect(panel.locator('.awr-filelist__path').first()).toBeVisible()
  out['files'] = (await panel.locator('.awr-filelist__path').allInnerTexts()).sort()
  // The files panel covers the header at this width: a fresh load closes it.
  await panel.reload()
  await expect(box(panel)).toBeVisible()
  await openSettings(panel, 'Memory')
  await expect(panel.getByTestId('memory-count')).toBeVisible()
  out['notes'] = await panel.getByTestId('memory-count').innerText()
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

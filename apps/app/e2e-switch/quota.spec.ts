/**
 * A device that fills up while the move WRITES: the browser's estimate said there was room (it
 * hardly ever refuses), so the move began. The app stays on the old data and works there, and the
 * old data is as it was. The quota is lowered with the DevTools protocol, which `estimate` does
 * not see; it is enforced only over a profile on disk, and seen by a browser started after the
 * data was written.
 */
import { chromium, type BrowserContext, type Page } from '@playwright/test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '../e2e/test.ts'
import { mockGemini } from '../e2e/providers.ts'
import { MOVED, begin, device, everything, saved, script, send, shows } from './app.ts'
import { oldBuild } from './builds.ts'

const PREINSTALLED = '/opt/pw-browsers/chromium'
const MB = 1024 * 1024

/** The bytes of the big file as the new store holds them, as base64. */
const movedBytes = (page: Page) =>
  page.evaluate(async () => {
    const ask = <T>(req: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
    const db = await ask(indexedDB.open('agent-app-store'))
    const all = <T>(table: string) => ask<T[]>(db.transaction(table).objectStore(table).getAll())
    const file = (await all<{ path: string; sha256: string }>('files')).find((f) =>
      f.path.includes('big.bin'),
    )!
    const parts = (await all<{ sha256: string; idx: number; data: BlobPart }>('blob_parts'))
      .filter((p) => p.sha256 === file.sha256)
      .sort((a, b) => a.idx - b.idx)
    db.close()
    const bytes = new Uint8Array(await new Blob(parts.map((p) => p.data)).arrayBuffer())
    let text = ''
    for (let i = 0; i < bytes.length; i += 1) text += String.fromCharCode(bytes[i]!)
    return btoa(text)
  })

/** A file of 6 MB that does not compress, in the workspace of the release before. */
const addBigFile = (page: Page) =>
  page.evaluate(async (bytes) => {
    const chunk = new Uint8Array(60_000)
    const parts: string[] = []
    for (let n = 0; n < bytes; n += chunk.length) {
      crypto.getRandomValues(chunk)
      parts.push(btoa(String.fromCharCode(...chunk)))
    }
    const content = parts.join('')
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('agent-app-files')
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    await new Promise<void>((resolve, reject) => {
      const t = db.transaction('files', 'readwrite')
      t.objectStore('files').put(
        {
          path: '/big.bin',
          content,
          encoding: 'base64',
          mimeType: 'application/octet-stream',
          size: (content.length / 4) * 3,
          updatedAt: 500,
        },
        'default:/big.bin',
      )
      t.oncomplete = () => resolve()
      t.onerror = () => reject(t.error)
    })
    db.close()
    return content
  }, 6 * MB)

test('the room runs out while the data is written: the app stays on its data and works, moved once there is room', async ({
  baseURL,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'the quota is lowered with the DevTools protocol')
  test.setTimeout(180_000)
  const profile = mkdtempSync(join(tmpdir(), 'switch-quota-'))
  /** A browser over the one profile, closed after `use`. */
  const browse = async (use: (page: Page, context: BrowserContext) => Promise<void>) => {
    const context = await chromium.launchPersistentContext(profile, {
      ...(existsSync(PREINSTALLED) ? { executablePath: PREINSTALLED } : {}),
      baseURL,
      serviceWorkers: 'block',
      locale: 'en-US',
    })
    try {
      const page = await context.newPage()
      await mockGemini(page, script)
      await use(page, context)
    } finally {
      await context.close()
    }
  }
  try {
    let chats = ''
    let files = ''
    let content = ''
    await browse(async (page) => {
      await oldBuild(page)
      await begin(page)
      await send(page, 'alpha')
      await saved(page, 'agent-app-chats', 'About alpha.')
      content = await addBigFile(page)
      chats = await everything(page, 'agent-app-chats')
      files = await everything(page, 'agent-app-files')
    })

    await browse(async (page, context) => {
      const origin = new URL(baseURL!).origin
      const cdp = await context.newCDPSession(page)
      // A page of the origin that runs no code of the app; the browser counts an origin's usage
      // once something has read its databases.
      await page.goto('favicon.svg')
      const usage = async () => {
        for (const name of ['agent-app-chats', 'agent-app-files']) await everything(page, name)
        return (await cdp.send('Storage.getUsageAndQuota', { origin })).usage
      }
      await expect.poll(usage, { timeout: 15_000 }).toBeGreaterThan(6 * MB)
      // Room for a chat, not for a second copy of the file.
      const before = await usage()
      await cdp.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: before + 2 * MB })

      await page.goto('./')
      await shows(page, ['Tell me about alpha', 'About alpha.'])
      await expect(page.getByTestId('storage-note')).toContainText('not enough free space')
      // The check of room passed and the move began: the old databases are raised. It is a write
      // that failed.
      const found = await device(page)
      expect(found.databases['agent-app-chats']).toBe(MOVED['agent-app-chats'])
      expect(found.note).not.toBe('moved')
      expect(await everything(page, 'agent-app-chats')).toBe(chats)
      expect(await everything(page, 'agent-app-files')).toBe(files)
      // What the move had written is gone again (the app's `discard`): the room is what it was.
      await expect.poll(usage, { timeout: 30_000 }).toBeLessThan(before + MB / 2)
      await send(page, 'bravo')
      await saved(page, 'agent-app-chats', 'About bravo.')

      await cdp.send('Storage.overrideQuotaForOrigin', { origin })
      // A start does not move by itself after the room ran out: "Try again" does.
      await page.reload()
      await shows(page, ['About alpha.', 'About bravo.'])
      await expect(page.getByTestId('storage-note')).toContainText('not enough free space')
      expect((await device(page)).note).not.toBe('moved')
      await page.getByRole('button', { name: 'Try again' }).click()
      await expect(page.getByTestId('storage-note')).toHaveCount(0)
      await shows(page, ['About alpha.', 'About bravo.'])
      await expect.poll(async () => (await device(page)).note).toBe('moved')
      expect((await device(page)).databases).toMatchObject(MOVED)
      expect(await everything(page, 'agent-app-files')).toBe(files)
      // The file arrived byte for byte.
      const arrived = Buffer.from(await movedBytes(page), 'base64')
      expect(arrived.length).toBeGreaterThan(5 * MB)
      expect(arrived.equals(Buffer.from(content, 'base64'))).toBe(true)
    })
  } finally {
    rmSync(profile, { recursive: true, force: true })
  }
})

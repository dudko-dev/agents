/**
 * The recovery plan's trial (MAINTAINERS.md), on a profile the release before wrote and the build
 * with the switch really moved: the script that is pasted into the console lists what the old side
 * has and the new store lacks, a delete told from a loss, and writes back what is picked.
 */
import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import { expect, test } from '../e2e/test.ts'
import { mockGemini } from '../e2e/providers.ts'
import { answers, begin, saved, script, send, shows } from './app.ts'
import { newBuild, oldBuild } from './builds.ts'

const APP = fileURLToPath(new URL('..', import.meta.url))
let recovery = ''

test.beforeAll(() => {
  execSync('pnpm run build:recovery', { cwd: APP, stdio: 'pipe' })
  recovery = readFileSync(new URL('../dist-recovery/recovery.js', import.meta.url), 'utf8')
})

interface Lacking {
  id: string
  store: string
  message?: string
  label: string
  deleted: boolean
}

/** Takes the answer's message out of the new store, leaving no trace of it: a loss. */
const lose = (page: Page, text: string) =>
  page.evaluate(async (wanted) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('agent-app-store')
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    let lost = 0
    await new Promise<void>((resolve, reject) => {
      const t = db.transaction('messages', 'readwrite')
      t.objectStore('messages').openCursor().onsuccess = (e) => {
        const cursor = (e.target as IDBRequest<IDBCursorWithValue | null>).result
        if (!cursor) return
        if ((cursor.value as { json: string }).json.includes(wanted)) {
          cursor.delete()
          lost += 1
        }
        cursor.continue()
      }
      t.oncomplete = () => resolve()
      t.onerror = () => reject(t.error)
    })
    db.close()
    return lost
  }, text)

test('a lost message and a deleted chat are listed apart, and the picked one comes back', async ({
  page,
}) => {
  await mockGemini(page, script)
  await oldBuild(page)
  await begin(page)
  await send(page, 'alpha')
  await send(page, 'bravo')
  await page.getByRole('button', { name: 'New chat' }).click()
  await expect(answers(page)).toHaveCount(0)
  await send(page, 'charlie')
  await saved(page, 'agent-app-chats', 'About charlie.')
  await newBuild(page)
  await page.reload()
  await shows(page, ['Tell me about charlie', 'About charlie.'])

  // The person deletes one chat; an answer of the other is lost.
  await page.getByRole('button', { name: 'Delete the chat: Tell me about charlie' }).click()
  const confirm = page.getByRole('button', { name: 'Delete', exact: true })
  if (await confirm.isVisible()) await confirm.click()
  await expect(page.getByRole('button', { name: /^Tell me about charlie/ })).toHaveCount(0)
  expect(await lose(page, 'About bravo.')).toBe(1)
  await page.reload()

  // As the plan says it is run: the script pasted into the console.
  await page.evaluate(recovery)
  const listed = (await page.evaluate('window.agentAppRecovery.list()')) as Lacking[]
  const said = listed.map((l) => [l.store, l.label, l.deleted])
  expect(said.sort()).toEqual([
    ['agent-app-chats.chats', 'Tell me about alpha: assistant: About bravo.', false],
    ['agent-app-chats.chats', 'Tell me about charlie', true],
  ])

  const picked = listed.filter((l) => !l.deleted).map((l) => l.id)
  const restored = (await page.evaluate(
    `window.agentAppRecovery.restore(${JSON.stringify(picked)})`,
  )) as { restored: string[]; failed: unknown[] }
  expect(restored).toEqual({ restored: picked, failed: [] })
  await page.reload()
  await shows(page, ['Tell me about alpha', 'About alpha.', 'Tell me about bravo', 'About bravo.'])
  await expect(page.getByRole('button', { name: /^Tell me about charlie/ })).toHaveCount(0)
  // Run again, nothing lost is left.
  await page.evaluate(recovery)
  const left = (await page.evaluate('window.agentAppRecovery.list()')) as Lacking[]
  expect(left.filter((l) => !l.deleted)).toEqual([])
})

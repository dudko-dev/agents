import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { makePdf } from '../tests/helpers/files.ts'
import {
  connectGoogle,
  mockGemini,
  plan,
  sidewaysScroll,
  type GeminiCall,
  type GeminiReply,
} from './providers.ts'
import { expect, test } from './test.ts'

/**
 * The message box's limit over the BUILT app (the composer's `longText`, 4,000 characters): a
 * paste that would go over it is the WHOLE text as `pasted-<date-time>.txt`; the model gets its
 * beginning and its path - never the whole -, the file is written into the workspace when the
 * message is SENT (an unsent chip leaves nothing), and `fs_read` / `search_files` reach its end.
 * Only the model is scripted. `LONGTEXT_RENDERS=<dir>` writes renders (dark, 2x, not committed).
 */

if (process.env.LONGTEXT_RENDERS) test.use({ deviceScaleFactor: 2, colorScheme: 'dark' })

const box = (page: Page) => page.getByRole('textbox', { name: 'Message' })
const chips = (page: Page) => page.locator('.awr-files .awr-file')
const answer = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble').last()
const rows = (page: Page) => page.locator('.awr-filelist__path')
const send = async (page: Page, text: string) => {
  await box(page).fill(text)
  await page.getByRole('button', { name: 'Send', exact: true }).click()
}

/** A real Ctrl+V of `text` (the browser's own paste). */
const paste = async (page: Page, text: string) => {
  await page.evaluate((t) => navigator.clipboard.writeText(t), text)
  await box(page).focus()
  await page.keyboard.press('ControlOrMeta+V')
}

const END = 'zebracorn quartzwhistle THE-END-OF-THE-PASTE'
/** 400 numbered lines of 50 characters with their breaks; the last one names the end. */
const TEXT = Array.from(
  { length: 399 },
  (_, i) => `line ${String(i + 1).padStart(4, '0')} ${'-'.repeat(39)}`,
)
  .concat(END)
  .join('\n')

const SUMMARISE = 'Summarise the pasted text'
const FIND = 'Where does quartzwhistle appear?'
const pathIn = (c: GeminiCall) => /the whole text: (\/attachments\/[^\s)]+)\)/.exec(c.user)?.[1]

const script = (c: GeminiCall): GeminiReply => {
  const finding = c.user.includes(FIND)
  if (c.stage === 'planner') return plan(finding ? 'Search the files' : 'Read the rest')
  if (c.stage === 'executor') {
    if (c.functionResponses.length > 0) return { text: 'ok' }
    if (finding && c.tools.includes('search_files'))
      return { call: { name: 'search_files', args: { query: 'quartzwhistle' } } }
    const path = pathIn(c)
    if (path && c.tools.includes('fs_read'))
      return { call: { name: 'fs_read', args: { path, startLine: 81 } } }
    return { text: 'ok' }
  }
  if (c.stage === 'replanner')
    return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
  return { text: finding ? 'Found it.' : 'Numbered lines.' }
}

const start = async (page: Page) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const gemini = await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(box(page)).toBeVisible()
  return gemini
}

/** What the workspace holds, as the Files panel lists it (opened when it is not). */
const workspace = async (page: Page): Promise<string[]> => {
  const toggle = page.getByRole('button', { name: 'Show files' })
  if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click()
  await expect(page.locator('.awr-panel__title').filter({ hasText: 'Files' }).first()).toBeVisible()
  // A listing is read when the panel opens: give it its turn before counting.
  await page.waitForTimeout(300)
  return rows(page).allTextContents()
}

/** The documents the search index holds, read without ever making its database. */
const indexed = (page: Page): Promise<string[]> =>
  page.evaluate(async () => {
    const name = 'agent-app-knowledge'
    if (!(await indexedDB.databases()).some((d) => d.name === name)) return []
    const db = await new Promise<IDBDatabase>((ok, ko) => {
      const r = indexedDB.open(name)
      r.onsuccess = () => ok(r.result)
      r.onerror = () => ko(r.error)
    })
    try {
      if (!db.objectStoreNames.contains('docs')) return []
      return await new Promise<string[]>((ok) => {
        const r = db.transaction('docs').objectStore('docs').getAllKeys()
        r.onsuccess = () => ok((r.result as string[]).map(String))
        r.onerror = () => ok([])
      })
    } finally {
      db.close()
    }
  })

const render = async (page: Page, name: string) => {
  const dir = process.env.LONGTEXT_RENDERS
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: join(dir, `${name}.png`) })
}

test('a long paste: the model gets its beginning and its path, the workspace the whole text, and fs_read / search_files reach its end', async ({
  page,
}) => {
  const { calls } = await start(page)
  await paste(page, TEXT)
  await expect(box(page)).toHaveValue('')
  await expect(chips(page).locator('.awr-file__note')).toHaveText(
    `Pasted text · ${TEXT.length.toLocaleString('en-US')} characters`,
  )
  const name = (await chips(page).locator('.awr-file__name').textContent()) as string
  expect(name).toMatch(/^pasted-\d{4}-\d\d-\d\d-\d{6}\.txt$/)
  const path = `/attachments/${name}`
  // Nothing is written before the message is sent.
  expect(await workspace(page)).not.toContain(path)

  await send(page, SUMMARISE)
  await expect(answer(page)).toHaveText('Numbered lines.')

  // The request carries the beginning and the path - not the whole text.
  const planner = calls.find((c) => c.stage === 'planner' && c.user.includes(SUMMARISE))!
  expect(planner.user).toContain('line 0001 ')
  expect(planner.user).not.toContain('line 0081 ')
  expect(planner.user).toContain(`the whole text: ${path}`)
  expect(planner.user).toContain('read on with fs_read from line 81')
  for (const c of calls.filter((c) => c.functionResponses.length === 0))
    expect(c.raw, `${c.stage}: the end of the paste is not in a request`).not.toContain(END)

  // fs_read reached the end of the file the send wrote.
  const read = calls.find((c) => c.functionResponses.some((f) => f.name === 'fs_read'))
  expect(read, 'a request with the result of fs_read').toBeTruthy()
  expect(JSON.stringify(read!.functionResponses)).toContain(END)

  // The file is in the workspace (Files panel), and the index has it.
  expect(await workspace(page)).toContain(path)
  await expect.poll(() => indexed(page), { timeout: 20_000 }).toContain(`file:${path}`)

  // A later turn: search_files finds its end, and the goal of that turn is not the paste.
  const before = calls.length
  await send(page, FIND)
  await expect(answer(page)).toHaveText('Found it.')
  const found = calls
    .slice(before)
    .find((c) => c.functionResponses.some((f) => f.name === 'search_files'))
  expect(found, 'a request with the result of search_files').toBeTruthy()
  const hits = JSON.stringify(found!.functionResponses)
  expect(hits).toContain(path)
  expect(hits).toContain('quartzwhistle')
  const nextPlanner = calls.slice(before).find((c) => c.stage === 'planner')!
  expect(nextPlanner.raw).not.toContain('line 0200 ')

  // The sent message shows its chip.
  await expect(page.locator('.awr-msg--user').first()).toContainText(name)
  await render(page, `sent-${page.viewportSize()?.width}`)
})

test('an unsent chip leaves nothing in the workspace: removed, or left in the draft', async ({
  page,
}) => {
  await start(page)
  await paste(page, TEXT)
  await expect(chips(page)).toHaveCount(1)
  await chips(page)
    .getByRole('button', { name: /Remove/ })
    .click()
  await expect(chips(page)).toHaveCount(0)
  await paste(page, TEXT)
  await expect(chips(page)).toHaveCount(1)
  expect((await workspace(page)).filter((p) => p.includes('pasted-'))).toEqual([])
  await page.reload()
  await expect(box(page)).toBeVisible()
  expect((await workspace(page)).filter((p) => p.includes('pasted-'))).toEqual([])
  expect((await indexed(page)).filter((p) => p.includes('pasted-'))).toEqual([])
})

test('a PDF is the converter’s: its Markdown reaches the model whole (under 40,000 characters), never cut to the box’s 4,000', async ({
  page,
}) => {
  const { calls } = await start(page)
  // 12 pages of 10 lines: about 6,800 characters of Markdown, its end marked.
  const pages = Array.from({ length: 12 }, (_, p) =>
    Array.from(
      { length: 10 },
      (_, i) => `Section ${p + 1} sentence ${i + 1}: revenue and costs in the quarter.`,
    ),
  )
  pages[11][9] = 'PDF-END-MARKER: the last words of the report.'
  await page.locator('.awr-composer2 input[type="file"]').setInputFiles({
    name: 'long report.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(makePdf(pages)),
  })
  await expect(chips(page).locator('.awr-file__name')).toHaveText(['long_report.md'])
  await send(page, SUMMARISE)
  await expect(answer(page)).toHaveText('Numbered lines.')
  const planner = calls.find((c) => c.stage === 'planner' && c.user.includes(SUMMARISE))!
  expect(planner.user).toContain('Section 1 sentence 1:')
  expect(planner.user).toContain('PDF-END-MARKER')
  expect(planner.user).not.toContain('its beginning; the whole text')
})

for (const width of [320, 390, 1280]) {
  test(`the chip and the counter at ${width} px: no sideways scroll`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await start(page)
    await box(page).fill('a'.repeat(3700))
    await expect(page.locator('.awr-composer2__count')).toHaveText('3,700 / 4,000')
    await paste(page, TEXT)
    await expect(chips(page)).toHaveCount(1)
    await expect(box(page)).toHaveValue('a'.repeat(3700))
    expect(await sidewaysScroll(page)).toBe(0)
    await render(page, `composer-${width}`)
  })
}

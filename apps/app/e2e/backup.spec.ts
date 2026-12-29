import type { Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { inflateRawSync } from 'node:zlib'
import { findAtRest, findInReact } from './at-rest.ts'
import { connectGoogle, mockGemini, plan, sidewaysScroll, type GeminiCall } from './providers.ts'
import { startLocalMcpServer, type LocalMcpServer } from './servers.ts'
import { expect, test } from './test.ts'
import { filePaths } from './listed.ts'

/**
 * Backup and restore end to end, over the BUILT app: the real stores (the vault, the chat
 * history, the workspace, the skills, the MCP list), the app's own ZIP writer and reader, WebCrypto
 * in the page, a real MCP server on loopback that takes only the right header - and the flow of a
 * person moving to a new copy of the app: back up in one, "Delete everything" (the new copy is
 * empty from the start), restore from the file through the file picker. Only the model is
 * scripted.
 */
const KEY = 'AIza-test-key'
const HEADER = 'hdr-backup-secret-0001'
const PASS = 'violet anchor ninety glass'

const servers: LocalMcpServer[] = []
test.afterEach(async () => {
  for (const s of servers.splice(0)) await s.close().catch(() => {})
})

const send = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
const answer = (page: Page) => page.locator('.awr-msg--assistant .awr-msg__bubble').last()
const script = (c: GeminiCall) =>
  c.stage === 'planner' ? plan('Answer') : { text: c.stage === 'executor' ? 'ok' : 'Noted.' }

const openSettings = async (page: Page, tab: string) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: tab }).click()
}
const backupDialog = (page: Page) => page.getByTestId('backup-dialog')
const restoreDialog = (page: Page) => page.getByTestId('restore-dialog')

/** Back up from Settings → App and data; the downloaded file's bytes. */
const backUp = async (page: Page, passphrase?: string): Promise<Buffer> => {
  await page.getByRole('button', { name: 'Back up', exact: true }).click()
  const dialog = backupDialog(page)
  await expect(dialog.getByTestId('backup-keys-note')).toHaveText(
    'Without a passphrase the keys are not in this backup - you will enter them again after a restore.',
  )
  if (passphrase) {
    await dialog.getByLabel('Passphrase', { exact: true }).fill(passphrase)
    await dialog.getByLabel('Passphrase again').fill(passphrase)
    await expect(dialog.getByTestId('backup-keys-note')).toContainText(
      'encrypted with this passphrase',
    )
    await expect(dialog.locator('[data-strength]')).toHaveText('Strength: strong')
  }
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', { name: 'Download the backup' }).click(),
  ])
  expect(download.suggestedFilename()).toMatch(/^agent-backup-\d{4}-\d{2}-\d{2}\.zip$/)
  await expect(dialog.getByRole('status')).toContainText('Saved as agent-backup-')
  // The passphrase has left its fields.
  if (passphrase) await expect(dialog.getByLabel('Passphrase', { exact: true })).toHaveValue('')
  const bytes = readFileSync((await download.path())!)
  await dialog.getByRole('button', { name: 'Close' }).last().click()
  return bytes
}

/** Every byte of an archive: raw, and every entry unpacked (Node's zlib - an independent reader). */
const everyByte = (zip: Buffer): string => {
  const end = zip.length - 22
  expect(zip.readUInt32LE(end)).toBe(0x06054b50)
  let at = zip.readUInt32LE(end + 16)
  const out = [zip.toString('latin1')]
  for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
    const method = zip.readUInt16LE(at + 10)
    const packed = zip.readUInt32LE(at + 20)
    const nameLength = zip.readUInt16LE(at + 28)
    const offset = zip.readUInt32LE(at + 42)
    const start = offset + 30 + zip.readUInt16LE(offset + 26) + zip.readUInt16LE(offset + 28)
    const raw = zip.subarray(start, start + packed)
    out.push((method === 8 ? inflateRawSync(raw) : raw).toString('latin1'))
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
  }
  return out.join('\n')
}

/** "Delete everything on this device", confirmed: the app starts over, empty. */
const deleteEverything = async (page: Page) => {
  await page.getByRole('button', { name: 'Delete everything on this device' }).click()
  await page
    .getByTestId('delete-dialog')
    .getByRole('button', { name: 'Delete everything', exact: true })
    .click()
  await expect(page.getByRole('heading', { name: 'Your assistant, in this browser' })).toBeVisible()
}

/** What the page holds at rest, row by row (the key and the header are looked for by the tests). */
const rowsAtRest = async (page: Page) => (await findAtRest(page, '\u0000none\u0000')).rows

/** Pick the backup in the restore dialog (the start screen's or Settings'). */
const pick = async (page: Page, bytes: Buffer) => {
  await restoreDialog(page)
    .getByTestId('restore-file')
    .setInputFiles({ name: 'agent-backup.zip', mimeType: 'application/zip', buffer: bytes })
}

test('back up with a passphrase, delete everything, restore in the empty copy: keys, chat, file, skill and MCP header come back', async ({
  page,
}) => {
  const mcp = await startLocalMcpServer({ cors: '*', requireAuth: true })
  servers.push(mcp)
  mcp.validTokens.add(HEADER)
  const { calls } = await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await send(page, 'Remember the backup')
  await expect(answer(page)).toHaveText('Noted.')
  // A file, a skill, a server with a header.
  await page.getByRole('button', { name: 'Show files' }).click()
  await page.getByTestId('workspace-upload').setInputFiles({
    name: 'note.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('kept across copies'),
  })
  await expect.poll(() => filePaths(page)).toEqual(['/uploads/note.txt'])
  await openSettings(page, 'Skills')
  await page.getByTestId('skill-file').setInputFiles({
    name: 'house-style.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# House style\n\nWrite short sentences.\n'),
  })
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(page.locator('[data-skill="house-style"]')).toBeVisible()
  await page.getByRole('tab', { name: 'MCP servers' }).click()
  await page.getByRole('button', { name: 'Add a server' }).click()
  const form = page.getByTestId('mcp-form')
  await form.getByLabel('Address').fill(mcp.url)
  await form.getByLabel('Name (optional)').fill('vault')
  await form.getByRole('radio', { name: 'Headers' }).check()
  await form.getByLabel('Header name').fill('Authorization')
  await form.getByLabel('Value').fill(`Bearer ${HEADER}`)
  await form.getByRole('button', { name: 'Connect' }).click()
  await expect(page.locator('[data-mcp="vault"]').getByRole('status')).toHaveText('Connected')

  await page.getByRole('tab', { name: 'App and data' }).click()
  await expect(page.getByTestId('last-backup')).toHaveText('Last backup: never')
  const file = await backUp(page, PASS)
  await expect(page.getByTestId('last-backup')).not.toHaveText('Last backup: never')
  // The keys are in the file only as ciphertext.
  const all = everyByte(file)
  expect(all.includes(KEY)).toBe(false)
  expect(all.includes(HEADER)).toBe(false)
  expect(all).toContain('"iterations":600000')
  expect(all).toContain('Remember the backup')

  await deleteEverything(page)
  // The new copy: empty, with a way in.
  const empty = await rowsAtRest(page)
  await page.getByRole('button', { name: 'Restore from a backup' }).click()
  await pick(page, file)
  const dialog = restoreDialog(page)
  await expect(dialog.getByTestId('restore-made')).toContainText('Made on')
  await expect(dialog.locator('[data-part="chats"]')).toContainText('Chats: 1')
  await expect(dialog.locator('[data-part="files"]')).toContainText('Files: 1')
  await expect(dialog.locator('[data-part="skills"]')).toContainText('Skills: 1')
  await expect(dialog.locator('[data-part="mcp"]')).toContainText('MCP servers: 1')
  await expect(dialog.getByText('Keys are in this backup, under a passphrase.')).toBeVisible()

  // A wrong passphrase: refused, and nothing at all is written.
  await dialog.getByLabel("The backup's passphrase").fill('not the passphrase at all')
  await dialog.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(dialog.getByRole('alert')).toHaveText(
    'This passphrase does not open the keys of this backup. Nothing was restored.',
  )
  expect(await rowsAtRest(page)).toEqual(empty)

  await dialog.getByLabel("The backup's passphrase").fill(PASS)
  await dialog.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(dialog.getByText('Restored. Restart the app to see everything.')).toBeVisible()
  await expect(dialog.getByRole('list').last()).toContainText('Chats: 1 added')
  await expect(dialog.getByRole('list').last()).toContainText('Keys: 1 restored')
  await expect(dialog.getByRole('list').last()).toContainText('MCP servers: 1 added')
  // Nothing of the keys in React (the dialog is still on the screen).
  expect(await findInReact(page, KEY)).toEqual([])
  expect(await findInReact(page, HEADER)).toEqual([])
  await dialog.getByRole('button', { name: 'Restart the app' }).click()

  // The chat is back, with the key: the next model call carries it.
  await expect(answer(page)).toHaveText('Noted.')
  await expect(page.locator('.awr-history__title')).toHaveText(['Remember the backup'])
  const before = calls.length
  await send(page, 'And now?')
  await expect(answer(page)).toHaveText('Noted.')
  expect(calls.slice(before).length).toBeGreaterThan(0)
  expect(calls.slice(before).every((c) => c.key === KEY)).toBe(true)
  // The file and the skill are back; the server connects with its header.
  await page.getByRole('button', { name: 'Show files' }).click()
  await expect.poll(() => filePaths(page)).toEqual(['/uploads/note.txt'])
  await openSettings(page, 'Skills')
  await expect(page.locator('[data-skill="house-style"]')).toBeVisible()
  await page.getByRole('tab', { name: 'MCP servers' }).click()
  await expect(page.locator('[data-mcp="vault"]').getByRole('status')).toHaveText('Connected')
  // The key and the header at rest: only ciphertext in the vault, as before the move.
  for (const secret of [KEY, HEADER]) {
    const found = await findAtRest(page, secret)
    expect(found.where, secret).toEqual([])
  }
  expect(await findInReact(page, KEY)).toEqual([])
})

test('a backup WITHOUT a passphrase holds no key; restored, everything but the keys comes back, and it says so', async ({
  page,
}) => {
  await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await send(page, 'A chat to keep')
  await expect(answer(page)).toHaveText('Noted.')
  await openSettings(page, 'App and data')
  const file = await backUp(page)
  expect(everyByte(file).includes(KEY)).toBe(false)
  expect(everyByte(file)).toContain('A chat to keep')

  await deleteEverything(page)
  await page.getByRole('button', { name: 'Restore from a backup' }).click()
  await pick(page, file)
  const dialog = restoreDialog(page)
  await expect(
    dialog.getByText('Keys are not in this backup - you will enter them again.'),
  ).toBeVisible()
  await expect(dialog.getByLabel("The backup's passphrase")).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(
    dialog.getByText('No keys were restored: enter them again in Settings, Providers.'),
  ).toBeVisible()
  await dialog.getByRole('button', { name: 'Restart the app' }).click()
  // No key: the start screen. Once the key is entered again, the chat is there.
  await expect(page.getByRole('heading', { name: 'Your assistant, in this browser' })).toBeVisible()
  expect((await findAtRest(page, KEY)).where).toEqual([])
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(page.locator('.awr-history__title')).toHaveText(['A chat to keep'])
})

test('a backup of the FLUTTER app, with its keys, restored into an empty copy: what does not come back is said', async ({
  page,
}) => {
  // A real Flutter backup, made by the Flutter app's own writer with fake keys
  // (`apps/app-flutter/test/flutter_backup_fixtures_test.dart`).
  const file = readFileSync(
    new URL('../tests/fixtures/flutter-backup/v1_keys.zip', import.meta.url),
  )
  const googleKey = 'FAKE-google-key-not-real-0001'
  await page.goto('./')
  // Drawn: what a start writes by itself is there.
  await expect(page.getByRole('heading', { name: 'Your assistant, in this browser' })).toBeVisible()
  const empty = await rowsAtRest(page)
  await page.getByRole('button', { name: 'Restore from a backup' }).click()
  await pick(page, file)
  const dialog = restoreDialog(page)
  await expect(dialog.locator('[data-part="chats"]')).toContainText('Chats: 2')
  await expect(dialog.locator('[data-part="skills"]')).toContainText('Skills: 2')
  await expect(dialog.locator('[data-part="mcp"]')).toContainText('MCP servers: 2')
  const notes = dialog.getByTestId('restore-flutter')
  await expect(notes).toContainText('Made by the Flutter app.')
  await expect(notes.locator('[data-left-out="sse"]')).toHaveText(
    'MCP servers over the older HTTP+SSE transport: 1',
  )
  await expect(notes.locator('[data-left-out="skillBuiltin"]')).toHaveText(
    'Skills named as a built-in skill here: 1',
  )
  await expect(notes.locator('[data-left-out="server"]')).toBeVisible()
  await expect(dialog.getByText('Keys are in this backup, under a passphrase.')).toBeVisible()

  // A wrong passphrase: nothing at all is written.
  await dialog.getByLabel("The backup's passphrase").fill('not the passphrase at all')
  await dialog.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(dialog.getByRole('alert')).toHaveText(
    'This passphrase does not open the keys of this backup. Nothing was restored.',
  )
  expect(await rowsAtRest(page)).toEqual(empty)

  await dialog.getByLabel("The backup's passphrase").fill('fake passphrase for tests only')
  await dialog.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(dialog.getByText('Restored. Restart the app to see everything.')).toBeVisible()
  const result = dialog.getByRole('list').last()
  await expect(result).toContainText('Chats: 2 added')
  await expect(result).toContainText('Keys: 4 restored')
  await expect(result).toContainText('Keys with no provider here, left out: 1')
  expect(await findInReact(page, googleKey)).toEqual([])
  await dialog.getByRole('button', { name: 'Restart the app' }).click()
  // Its language came with the settings; the keys are only ciphertext at rest.
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  expect((await findAtRest(page, googleKey)).where).toEqual([])
})

test('a file that is not a backup, or a changed one, is refused in words; nothing is written', async ({
  page,
}) => {
  await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await openSettings(page, 'App and data')
  const file = await backUp(page)
  await page.getByRole('button', { name: 'Restore from a backup' }).click()
  const dialog = restoreDialog(page)
  const before = await rowsAtRest(page)
  await dialog.getByTestId('restore-file').setInputFiles({
    name: 'photo.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from('not an archive at all'),
  })
  await expect(dialog.getByRole('alert')).toHaveText('This file is not a backup of this app.')
  const changed = Buffer.from(file)
  changed[60] ^= 0xff
  await pick(page, changed)
  await expect(dialog.getByRole('alert')).toHaveText(
    'This backup is damaged or was changed, so it cannot be read. Nothing was restored.',
  )
  expect(await rowsAtRest(page)).toEqual(before)
})

test('"Delete everything" offers "Back up first"', async ({ page }) => {
  await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await openSettings(page, 'App and data')
  await page.getByRole('button', { name: 'Delete everything on this device' }).click()
  await page.getByTestId('delete-dialog').getByRole('button', { name: 'Back up first' }).click()
  await expect(page.getByTestId('delete-dialog')).toHaveCount(0)
  await expect(backupDialog(page)).toBeVisible()
})

test.describe('on an iPhone', () => {
  test.use({
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  })
  test('the install hint says each copy on the Home Screen keeps its own data - and how to move', async ({
    page,
  }) => {
    await mockGemini(page, script)
    await page.goto('./')
    await connectGoogle(page)
    await page.getByRole('button', { name: 'Start chatting' }).click()
    await openSettings(page, 'App and data')
    await expect(page.getByText('To install: tap Share')).toBeVisible()
    const note = page.getByTestId('ios-copies')
    await expect(note).toContainText('each copy of the app on the Home Screen keeps its own')
    await expect(note).toContainText('back up in the old one and restore in the new one')
    // Said once on this screen (the backup section leaves it to the install section).
    await expect(page.getByText('each copy of the app on the Home Screen')).toHaveCount(1)
  })
})

test('a phone (390 px): the backup section and both dialogs fit, every control at least 40 px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await send(page, 'Something to back up')
  await expect(answer(page)).toHaveText('Noted.')
  await openSettings(page, 'App and data')
  await expect(page.getByText('each copy of the app on the Home Screen')).toBeVisible()
  const tooSmall = (root: string) =>
    page.evaluate((selector) => {
      const out: string[] = []
      for (const el of document.querySelectorAll<HTMLElement>(
        `${selector} button, ${selector} input:not([type="file"]), ${selector} select, ${selector} label.check`,
      )) {
        // A radio inside its label (Appearance's cards): the label is the control it measures.
        const radioLabel =
          el instanceof HTMLInputElement && el.type === 'radio' ? el.closest('label') : null
        const box = (radioLabel ?? el).getBoundingClientRect()
        if (box.width === 0 && box.height === 0) continue
        // A checkbox is as tall as its label: the label is the control.
        if (el instanceof HTMLInputElement && el.type === 'checkbox') continue
        // The eye inside a field is as tall as the field.
        if (box.height < 40) out.push(`${el.tagName} "${el.textContent ?? ''}" ${box.height}`)
      }
      return out
    }, root)
  expect(await tooSmall('#set-panel')).toEqual([])
  expect(await sidewaysScroll(page)).toBe(0)

  await page.getByRole('button', { name: 'Back up', exact: true }).click()
  await backupDialog(page).getByLabel('Passphrase', { exact: true }).fill(PASS)
  expect(await tooSmall('[data-testid="backup-dialog"]')).toEqual([])
  expect(await sidewaysScroll(page)).toBe(0)
  const width = await backupDialog(page).evaluate((d) => d.getBoundingClientRect().width)
  expect(width).toBeLessThanOrEqual(390)
  await backupDialog(page).getByLabel('Passphrase again').fill(PASS)
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    backupDialog(page).getByRole('button', { name: 'Download the backup' }).click(),
  ])
  const file = readFileSync((await download.path())!)
  await backupDialog(page).getByRole('button', { name: 'Close' }).last().click()

  await page.getByRole('button', { name: 'Restore from a backup' }).click()
  await pick(page, file)
  await expect(restoreDialog(page).locator('[data-part="chats"]')).toBeVisible()
  expect(await tooSmall('[data-testid="restore-dialog"]')).toEqual([])
  expect(await sidewaysScroll(page)).toBe(0)
  const scrollable = await restoreDialog(page).evaluate((d) => d.scrollWidth - d.clientWidth)
  expect(scrollable).toBe(0)
})

test('the first listing after a restore fails: the models come by themselves, without a reload', async ({
  page,
}) => {
  const { calls, listing } = await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await openSettings(page, 'App and data')
  const file = await backUp(page, PASS)
  await deleteEverything(page)
  await page.getByRole('button', { name: 'Restore from a backup' }).click()
  await pick(page, file)
  const dialog = restoreDialog(page)
  await dialog.getByLabel("The backup's passphrase").fill(PASS)
  await dialog.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(dialog.getByText('Restored. Restart the app to see everything.')).toBeVisible()
  // The network is away while the app starts again (this used to leave the chat without models
  // until the next reload).
  let refused = 0
  await page.route(/\/v1beta\/models(\?.*)?$/, (route) =>
    refused++ < 1 ? route.abort() : route.fallback(),
  )
  const before = listing.requests
  await dialog.getByRole('button', { name: 'Restart the app' }).click()
  await expect(page.getByRole('button', { name: /Google AI · Auto/ })).toBeVisible()
  expect(refused).toBeGreaterThan(1)
  expect(listing.requests).toBeGreaterThan(before)
  await expect(page.getByTestId('unread-models')).toHaveCount(0)
  await send(page, 'Still there?')
  await expect(answer(page)).toHaveText('Noted.')
  expect(calls.at(-1)!.key).toBe(KEY)
})

test('a restored key that the provider refuses: the chat says so, with a button that reads again', async ({
  page,
}) => {
  await mockGemini(page, script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await openSettings(page, 'App and data')
  const file = await backUp(page, PASS)
  await deleteEverything(page)
  await page.getByRole('button', { name: 'Restore from a backup' }).click()
  await pick(page, file)
  const dialog = restoreDialog(page)
  await dialog.getByLabel("The backup's passphrase").fill(PASS)
  await dialog.getByRole('button', { name: 'Restore', exact: true }).click()
  let refusing = true
  await page.route(/\/v1beta\/models(\?.*)?$/, (route) =>
    refusing
      ? route.fulfill({
          status: 401,
          headers: { 'access-control-allow-origin': '*' },
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 401, message: 'API key expired' } }),
        })
      : route.fallback(),
  )
  await dialog.getByRole('button', { name: 'Restart the app' }).click()
  const note = page.getByTestId('unread-models')
  await expect(note).toContainText('Google AI')
  refusing = false
  await note.getByRole('button', { name: 'Refresh the list' }).click()
  await expect(note).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Google AI · Auto/ })).toBeVisible()
})

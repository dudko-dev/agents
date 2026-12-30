import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import type { Page } from '@playwright/test'
import { findAtRest, findInReact } from './at-rest.ts'
import {
  connectGoogle,
  mockGemini,
  plan,
  sidewaysScroll,
  type GeminiCall,
  type GeminiReply,
} from './providers.ts'
import { editSettings, savedSettings } from './saved.ts'
import { expect, test } from './test.ts'

/**
 * A site's own headers (Settings → Tools): set up by the person, sent by the library with each
 * request to that one host, never shown again and never seen by the model. A change needs the
 * site's own permission and is asked about in the chat; taking the site off acts on the run that
 * goes. `KEYS_SHOTS=<dir>` writes the screens, in Russian: in the app's own dark look and its
 * light one (Paper).
 */

const HOST = 'api.example.com'
const TOKEN = 'tok-e2e-not-a-real-token-0000'
const SECOND = 'second-e2e-not-a-real-value-0000'
const PASS = 'violet anchor ninety glass'
/** The vault's record of the site: there while the key is. */
const REF = `app:site:${HOST}:headers`

interface Ask {
  url: string
  method?: string
  body?: string
  contentType?: 'json' | 'text' | 'form'
}

/**
 * The model makes the request of `next.call` in each run, then answers. With `next.again`, it
 * waits for that and then makes one more request, to `/again`.
 */
const reader = () => {
  const next: { call: Ask; again?: Promise<unknown> } = { call: { url: `https://${HOST}/me` } }
  const script = (c: GeminiCall): GeminiReply => {
    if (c.stage === 'planner') return plan('Call the service')
    if (c.stage === 'replanner') return { text: JSON.stringify({ mode: 'continue', reason: '' }) }
    if (c.stage === 'synthesizer') return { text: 'Here you are.' }
    if (c.stage !== 'executor' || !c.tools.includes('web_fetch')) return { text: 'Hello.' }
    if (c.functionResponses.length === 0)
      return { call: { name: 'web_fetch', args: { ...next.call } } }
    const wait = next.again
    if (wait) {
      delete next.again
      return { call: { name: 'web_fetch', args: { url: `https://${HOST}/again` } }, waitFor: wait }
    }
    return { text: 'Done.' }
  }
  return { script, next }
}

interface Sent {
  method: string
  url: string
  headers: Record<string, string>
  body: string | null
}

/** The service: it repeats the authorization it got. `cors` off: a browser gets no answer. */
const service = async (page: Page, host = HOST) => {
  const sent: Sent[] = []
  const state = { cors: true }
  const open = {
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE',
    'access-control-allow-headers': 'authorization, content-type, x-api-key, x-team',
  }
  await page.context().route(`https://${host}/**`, async (route) => {
    const req = route.request()
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: open })
    sent.push({
      method: req.method(),
      url: req.url(),
      headers: await req.allHeaders(),
      body: req.postData(),
    })
    if (!state.cors) return route.abort('failed')
    return route.fulfill({
      headers: open,
      contentType: 'text/plain',
      body: `you sent ${req.headers()['authorization'] ?? 'nothing'}`,
    })
  })
  return { sent, state }
}

const start = async (page: Page) => {
  const model = reader()
  const api = await service(page)
  const { calls } = await mockGemini(page, model.script)
  await page.goto('./')
  await connectGoogle(page)
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
  return { calls, api, next: model.next }
}

const ask = async (page: Page, text: string) => {
  await page.getByRole('textbox', { name: 'Message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
}
const answered = (page: Page) =>
  expect(page.locator('.awr-msg--assistant').last()).not.toHaveClass(/is-pending/, {
    timeout: 45_000,
  })
const openTools = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Tools', exact: true }).click()
  await expect(page.getByTestId('webfetch-setting')).toBeVisible()
}
const back = (page: Page) => page.getByRole('button', { name: 'Back to the chat' }).click()

const reading = (page: Page) => page.getByTestId('webfetch-setting')
const row = (page: Page, host = HOST) => reading(page).locator(`.sites__row[data-site="${host}"]`)
const form = (page: Page) => page.getByTestId('site-key-form')
const save = (page: Page) => form(page).getByRole('button', { name: 'Save', exact: true }).click()
const writeSwitch = (page: Page) => form(page).getByRole('switch', { name: 'Allow changing data' })
const deleteDialog = (page: Page) => page.getByTestId('site-delete-dialog')

/** A new site with a Bearer token, from Settings → Tools. */
const addSite = async (page: Page, { host = HOST, token = TOKEN, write = false } = {}) => {
  await reading(page).getByRole('button', { name: 'Add a site with a key' }).click()
  await form(page).getByLabel('Site address').fill(host)
  await form(page).getByLabel('Token', { exact: true }).fill(token)
  if (write) await writeSwitch(page).check()
  await save(page)
  await expect(form(page)).toHaveCount(0)
  await expect(row(page, host)).toContainText('Key added: Authorization')
}
const deleteSite = async (page: Page, host = HOST) => {
  await row(page, host)
    .getByRole('button', { name: `Remove ${host}` })
    .click()
  await deleteDialog(page).getByRole('button', { name: 'Delete site', exact: true }).click()
  await expect(row(page, host)).toHaveCount(0)
}

/** Every text and field value the page has now. */
const onScreen = (page: Page) =>
  page.evaluate(() =>
    [
      document.documentElement.outerHTML,
      ...[...document.querySelectorAll('input, textarea')].map(
        (f) => (f as HTMLInputElement).value,
      ),
    ].join('\n'),
  )
/** The whole run of the last answer, opened. */
const activity = async (page: Page) => {
  const run = page.locator('.awr-msg--assistant').last().locator('details.awr-activity')
  if ((await run.getAttribute('open')) === null) await run.locator('.awr-activity__summary').click()
  return run
}

const responses = (calls: GeminiCall[], from: number) =>
  calls
    .slice(from)
    .filter((c) => c.stage === 'executor')
    .flatMap((c) => c.functionResponses.map((r) => JSON.stringify(r.response)))

test('a key set up in Settings goes with the request to that site, and is nowhere else', async ({
  page,
}) => {
  const { calls, api } = await start(page)
  await openTools(page)
  await addSite(page)

  // Saved: the name of the header, and the value nowhere - not on the screen, not in a field,
  // not in React, not at rest but as the vault's ciphertext.
  await expect(row(page)).not.toContainText('Can change data')
  expect(await onScreen(page)).not.toContain(TOKEN)
  expect(await findInReact(page, TOKEN)).toEqual([])
  expect((await findAtRest(page, TOKEN)).where).toEqual([])
  expect((await findAtRest(page, REF)).where.length).toBeGreaterThan(0)
  // The settings have the site and the header's name. The list is as it was: the site is allowed
  // by its key.
  await expect
    .poll(async () => (await savedSettings(page)).siteKeys)
    .toEqual([{ host: HOST, headers: ['Authorization'], bearer: true }])
  const kept = await savedSettings(page)
  expect(String(kept.egressAllow ?? '')).not.toContain(HOST)
  expect(JSON.stringify(kept)).not.toContain(TOKEN)
  // Changing it shows a stored value, and not which.
  await row(page)
    .getByRole('button', { name: `Edit ${HOST}` })
    .click()
  await expect(form(page).getByLabel('Token', { exact: true })).toHaveValue('')
  await expect(form(page).getByLabel('Token', { exact: true })).toHaveAttribute(
    'placeholder',
    'Saved',
  )
  await expect(writeSwitch(page)).not.toBeChecked()
  await form(page).getByRole('button', { name: 'Cancel' }).click()

  await back(page)
  await ask(page, 'Who am I there?')
  await answered(page)
  expect(api.sent).toHaveLength(1)
  expect(api.sent[0]!.headers['authorization']).toBe(`Bearer ${TOKEN}`)
  // No question about the site; the model is told of the key and never sees it.
  await expect(page.locator('.awr-approval')).toHaveCount(0)
  expect(calls.map((c) => c.raw).join('\n')).not.toContain(TOKEN)
  expect(responses(calls, 0).at(-1)).toContain('you sent')
  const run = await activity(page)
  await expect(run).toContainText('web_fetch')
  await expect(run).not.toContainText('undefined')
  expect(await onScreen(page)).not.toContain(TOKEN)
  expect((await findAtRest(page, TOKEN)).where).toEqual([])
})

test('changing data: off until the person allows it, then asked in the chat', async ({ page }) => {
  const { calls, api, next } = await start(page)
  await openTools(page)
  await addSite(page)
  await back(page)
  next.call = {
    url: `https://${HOST}/issues`,
    method: 'POST',
    body: '{"title":"A test"}',
    contentType: 'json',
  }
  await ask(page, 'Make an issue.')
  await answered(page)
  // With no site to be changed the tool has no `method`: what the model asks for is left out, and
  // the site is only read.
  expect(api.sent.map((s) => [s.method, s.body])).toEqual([['GET', null]])
  await expect(page.locator('.awr-approval')).toHaveCount(0)
  expect(calls.map((c) => c.raw).join('\n')).not.toContain('a GET unless')

  await openTools(page)
  await row(page)
    .getByRole('button', { name: `Edit ${HOST}` })
    .click()
  await writeSwitch(page).check()
  // The token left empty stays.
  await save(page)
  await expect(row(page)).toContainText('Can change data')
  await back(page)
  const from = calls.length
  await ask(page, 'Make the issue now.')
  const card = page.locator(`.awr-approval--write[data-site="${HOST}"]`)
  await expect(card).toBeVisible()
  await expect(card).toContainText(`Always on ${HOST}`)
  await expect(card).not.toContainText('undefined')
  expect(api.sent).toHaveLength(1)
  expect(
    calls
      .slice(from)
      .map((c) => c.raw)
      .join('\n'),
  ).toContain('a GET unless')
  await card.getByRole('button', { name: 'Allow once' }).click()
  await answered(page)
  expect(api.sent.slice(1).map((s) => [s.method, s.url, s.body])).toEqual([
    ['POST', `https://${HOST}/issues`, '{"title":"A test"}'],
  ])
  expect(api.sent[1]!.headers['authorization']).toBe(`Bearer ${TOKEN}`)
  await expect(await activity(page)).not.toContainText('undefined')
  expect(
    calls
      .slice(from)
      .map((c) => c.raw)
      .join('\n'),
  ).not.toContain(TOKEN)
})

test('deleting a site asks first and takes the key with it, for a run that goes too', async ({
  page,
}) => {
  const { api, next } = await start(page)
  await openTools(page)
  await addSite(page)

  // Asked, and "Cancel" keeps it: from the row, and from the form.
  await row(page)
    .getByRole('button', { name: `Remove ${HOST}` })
    .click()
  await expect(deleteDialog(page)).toContainText(`Delete ${HOST}? Its key is deleted too.`)
  await deleteDialog(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(row(page)).toContainText('Key added')
  await row(page)
    .getByRole('button', { name: `Edit ${HOST}` })
    .click()
  await form(page).getByRole('button', { name: 'Delete site' }).click()
  await expect(deleteDialog(page)).toBeVisible()
  await deleteDialog(page).getByRole('button', { name: 'Cancel' }).click()
  expect((await findAtRest(page, REF)).where.length).toBeGreaterThan(0)
  await form(page).getByRole('button', { name: 'Cancel' }).click()
  await back(page)

  // A run that goes: its first request is sent, the site is deleted, its second is not.
  let release = () => {}
  next.again = new Promise<void>((resolve) => (release = resolve))
  await ask(page, 'Call it twice.')
  await expect.poll(() => api.sent.length).toBe(1)
  await openTools(page)
  await deleteSite(page)
  expect((await findAtRest(page, REF)).where).toEqual([])
  await back(page)
  release()
  await answered(page)
  expect(api.sent.map((s) => new URL(s.url).pathname)).toEqual(['/me'])

  // The next run has no such site: a site off the list, asked about, and no key goes with it.
  await ask(page, 'Once more.')
  const question = page.locator(`.awr-approval--site[data-site="${HOST}"]`)
  await expect(question).toBeVisible()
  await question.getByRole('button', { name: 'Once', exact: true }).click()
  await answered(page)
  expect(api.sent).toHaveLength(2)
  expect(api.sent[1]!.headers['authorization']).toBeUndefined()
})

test('a request the browser lets nothing through of is said in words', async ({ page }) => {
  const { api, next } = await start(page)
  await openTools(page)
  await addSite(page, { write: true })
  await back(page)
  api.state.cors = false
  await ask(page, 'Read it.')
  await answered(page)
  const note = page.getByTestId('site-blocked')
  await expect(note).toContainText(
    `${HOST} did not answer the browser. Only services that accept requests from a browser work here`,
  )
  await expect(note).not.toContainText('The change may still have been made')

  next.call = { url: `https://${HOST}/issues`, method: 'POST', body: 'x', contentType: 'text' }
  await ask(page, 'Write to it.')
  await page.locator('.awr-approval--write').getByRole('button', { name: 'Allow once' }).click()
  await answered(page)
  await expect(note).toHaveCount(2)
  await expect(note.last()).toContainText('The change may still have been made')
})

test('headers of their own; the form says what is wrong; a key for a site of the list', async ({
  page,
}) => {
  const { api, next } = await start(page)
  const github = await service(page, 'api.github.com')
  await openTools(page)
  // `*.host` is no one address: its row has no key.
  const address = reading(page).getByRole('textbox', { name: 'Site address' })
  await address.fill('*.example.org')
  await address.press('Enter')
  await expect(row(page, '*.example.org')).toHaveCount(1)
  await expect(row(page, '*.example.org').getByRole('button', { name: /Add a key/ })).toHaveCount(0)
  // The hint about it stands right under the address field.
  const hint = reading(page).locator('.sites__note')
  const under = (await hint.boundingBox())!
  const field = (await address.boundingBox())!
  expect(under.y - (field.y + field.height)).toBeLessThan(16)
  expect(Math.abs(under.x - field.x)).toBeLessThan(2)

  await reading(page).getByRole('button', { name: 'Add a key api.github.com' }).click()
  await expect(form(page).getByLabel('Site address')).toHaveCount(0)
  await form(page).getByRole('radio', { name: 'Custom header' }).check()
  await save(page)
  await expect(form(page).getByRole('alert')).toHaveText('Type the header name.')
  await form(page).getByLabel('Header name').fill('Cookie')
  await form(page).getByLabel('Value').fill(SECOND)
  await save(page)
  await expect(form(page).getByRole('alert')).toHaveText('A browser does not let Cookie be set.')
  await form(page).getByLabel('Header name').fill('X-Api-Key')
  await form(page).getByRole('button', { name: 'Add another header' }).click()
  await form(page).getByLabel('Header name').nth(1).fill('Authorization')
  await form(page).getByLabel('Value').nth(1).fill(`Basic ${TOKEN}`)
  // Said once, under the first value, before the next header's fields.
  const note = form(page).getByText('The assistant does not see the key.')
  await expect(note).toHaveCount(1)
  const first = (await form(page).getByLabel('Value').first().boundingBox())!
  const nextName = (await form(page).getByLabel('Header name').nth(1).boundingBox())!
  const at = (await note.boundingBox())!.y
  expect(at).toBeGreaterThan(first.y)
  expect(at).toBeLessThan(nextName.y)
  await save(page)
  await expect(form(page)).toHaveCount(0)
  await expect(row(page, 'api.github.com')).toContainText('Key added: X-Api-Key, Authorization')
  expect(await onScreen(page)).not.toContain(SECOND)
  expect((await findAtRest(page, SECOND)).where).toEqual([])

  // Save and Cancel: side by side, on the left.
  await reading(page).getByRole('button', { name: 'Add a site with a key' }).click()
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 })
    const whole = (await form(page).boundingBox())!
    const ok = (await form(page).getByRole('button', { name: 'Save' }).boundingBox())!
    const no = (await form(page).getByRole('button', { name: 'Cancel' }).boundingBox())!
    expect(ok.x - whole.x).toBeLessThan(2)
    expect(no.y).toBe(ok.y)
    expect(no.x - (ok.x + ok.width)).toBeGreaterThan(0)
    expect(no.x - (ok.x + ok.width)).toBeLessThan(24)
    expect(await sidewaysScroll(page)).toBe(0)
  }
  await page.setViewportSize({ width: 1280, height: 720 })
  await form(page).getByRole('button', { name: 'Cancel' }).click()

  await back(page)
  next.call = { url: 'https://api.github.com/user' }
  await ask(page, 'Who am I there?')
  await answered(page)
  expect(github.sent).toHaveLength(1)
  expect(github.sent[0]!.headers['x-api-key']).toBe(SECOND)
  expect(github.sent[0]!.headers['authorization']).toBe(`Basic ${TOKEN}`)
  expect(api.sent).toEqual([])

  // The only site of the list left: its key is deleted, the site stays.
  await openTools(page)
  await row(page, 'en.wikipedia.org')
    .getByRole('button', { name: 'Remove en.wikipedia.org' })
    .click()
  await row(page, '*.example.org').getByRole('button', { name: 'Remove *.example.org' }).click()
  await row(page, 'api.github.com').getByRole('button', { name: 'Remove api.github.com' }).click()
  await expect(deleteDialog(page)).toContainText('is the only allowed site, so it stays')
  await deleteDialog(page).getByRole('button', { name: 'Delete key', exact: true }).click()
  await expect(row(page, 'api.github.com')).not.toContainText('Key added')
  expect((await findAtRest(page, 'app:site:api.github.com:headers')).where).toEqual([])
})

test('a value shown is that field alone, and an emptied field hides again', async ({ page }) => {
  await start(page)
  await openTools(page)
  await reading(page).getByRole('button', { name: 'Add a site with a key' }).click()
  await form(page).getByRole('radio', { name: 'Custom header' }).check()
  const more = form(page).getByRole('button', { name: 'Add another header' })
  await more.click()
  await more.click()
  const rows = form(page).getByTestId('site-key-header')
  await expect(rows).toHaveCount(3)
  const value = (at: number) => rows.nth(at).getByLabel('Value')
  const show = (at: number) => rows.nth(at).getByRole('button', { name: 'Show', exact: true })
  for (let at = 0; at < 3; at++) {
    await rows.nth(at).getByLabel('Header name').fill(`X-${at}`)
    await value(at).fill(`value-${at}`)
  }
  await show(1).click()
  await expect(value(1)).toHaveAttribute('type', 'text')
  // The row after the removed one takes its place, not its being shown.
  await rows.nth(1).getByRole('button', { name: 'Remove header' }).click()
  await expect(rows).toHaveCount(2)
  await expect(value(1)).toHaveValue('value-2')
  await expect(value(1)).toHaveAttribute('type', 'password')
  await expect(value(0)).toHaveAttribute('type', 'password')

  await show(1).click()
  await value(1).fill('')
  await value(1).fill('typed-after')
  await expect(value(1)).toHaveAttribute('type', 'password')

  await form(page).getByRole('radio', { name: 'Bearer token' }).check()
  const token = form(page).getByLabel('Token', { exact: true })
  await token.fill(TOKEN)
  await form(page).getByRole('button', { name: 'Show', exact: true }).first().click()
  await expect(token).toHaveAttribute('type', 'text')
  await token.fill('')
  await token.fill(SECOND)
  await expect(token).toHaveAttribute('type', 'password')
})

test('"Any": the list stays any, and the sites with keys are shown apart', async ({ page }) => {
  await start(page)
  await openTools(page)
  await reading(page).getByRole('radio', { name: 'Any' }).check()
  await reading(page).getByRole('button', { name: 'Add a site with a key' }).click()
  await expect(form(page)).not.toContainText('appears in the allowed list')
  await form(page).getByRole('button', { name: 'Cancel' }).click()
  await addSite(page)
  await expect(reading(page).getByRole('heading', { name: 'Sites with keys' })).toBeVisible()
  await expect(reading(page).getByTestId('any-site-warning')).toBeVisible()
  await expect(reading(page).getByRole('radio', { name: 'Any' })).toBeChecked()
  await expect.poll(async () => (await savedSettings(page)).egressAllow).toBe('')
  await deleteSite(page)
  await expect(reading(page).getByRole('heading', { name: 'Sites with keys' })).toHaveCount(0)
})

/** Every byte of an archive: raw, and every entry unpacked. */
const everyByte = (zip: Buffer): string => {
  const end = zip.length - 22
  expect(zip.readUInt32LE(end)).toBe(0x06054b50)
  let at = zip.readUInt32LE(end + 16)
  const out = [zip.toString('latin1')]
  for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
    const method = zip.readUInt16LE(at + 10)
    const packed = zip.readUInt32LE(at + 20)
    const offset = zip.readUInt32LE(at + 42)
    const from = offset + 30 + zip.readUInt16LE(offset + 26) + zip.readUInt16LE(offset + 28)
    const raw = zip.subarray(from, from + packed)
    out.push((method === 8 ? inflateRawSync(raw) : raw).toString('latin1'))
    at += 46 + zip.readUInt16LE(at + 28) + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
  }
  return out.join('\n')
}

test('a backup: the key only under the passphrase, and back in an emptied app; "Delete everything" removes it', async ({
  page,
}) => {
  const { api } = await start(page)
  await openTools(page)
  await addSite(page)
  await page.getByRole('tab', { name: 'App and data' }).click()
  const backUp = async (passphrase?: string) => {
    await page.getByRole('button', { name: 'Back up', exact: true }).click()
    const dialog = page.getByTestId('backup-dialog')
    if (passphrase) {
      await dialog.getByLabel('Passphrase', { exact: true }).fill(passphrase)
      await dialog.getByLabel('Passphrase again').fill(passphrase)
    }
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      dialog.getByRole('button', { name: 'Download the backup' }).click(),
    ])
    const bytes = readFileSync((await download.path())!)
    await dialog.getByRole('button', { name: 'Close' }).last().click()
    return bytes
  }
  const plain = everyByte(await backUp())
  expect(plain).not.toContain(TOKEN)
  // The site is in it, with no key.
  expect(plain).toContain('"siteKeys"')
  const file = await backUp(PASS)
  expect(everyByte(file)).not.toContain(TOKEN)

  await page.getByRole('button', { name: 'Delete everything on this device' }).click()
  await page
    .getByTestId('delete-dialog')
    .getByRole('button', { name: 'Delete everything', exact: true })
    .click()
  await expect(page.getByRole('heading', { name: 'Your assistant, in this browser' })).toBeVisible()
  expect((await findAtRest(page, REF)).where).toEqual([])

  await page.getByRole('button', { name: 'Restore from a backup' }).click()
  const dialog = page.getByTestId('restore-dialog')
  await dialog
    .getByTestId('restore-file')
    .setInputFiles({ name: 'agent-backup.zip', mimeType: 'application/zip', buffer: file })
  await dialog.getByLabel("The backup's passphrase").fill(PASS)
  await dialog.getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(dialog.getByText('Restored. Restart the app to see everything.')).toBeVisible()
  await expect(dialog.getByRole('list').last()).toContainText('Keys: 2 restored')
  await dialog.getByRole('button', { name: 'Restart the app' }).click()
  expect((await findAtRest(page, TOKEN)).where).toEqual([])
  await openTools(page)
  await expect(row(page)).toContainText('Key added: Authorization')
  await back(page)
  await ask(page, 'Who am I there?')
  await answered(page)
  expect(api.sent.at(-1)!.headers['authorization']).toBe(`Bearer ${TOKEN}`)
})

test('a site restored without its passphrase says its key is missing, and sends none', async ({
  page,
}) => {
  const { api } = await start(page)
  await openTools(page)
  await addSite(page)
  // The vault's record gone, the site's kept: what such a restore leaves.
  await page.evaluate(async (ref) => {
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((ok) => {
        const r = indexedDB.open(name!)
        r.onsuccess = () => ok(r.result)
      })
      if (db.objectStoreNames.contains('secrets')) {
        await new Promise((ok) => {
          const t = db.transaction('secrets', 'readwrite')
          t.objectStore('secrets').delete(ref)
          t.oncomplete = () => ok(undefined)
        })
      }
      db.close()
    }
  }, REF)
  await page.reload()
  await openTools(page)
  await expect(row(page)).toContainText('Key missing')
  await back(page)
  await ask(page, 'Read it.')
  // With no key it is a site like any other off the list: asked about.
  const question = page.locator(`.awr-approval--site[data-site="${HOST}"]`)
  await expect(question).toBeVisible()
  await question.getByRole('button', { name: 'No', exact: true }).click()
  await answered(page)
  expect(api.sent).toEqual([])
})

const SHOTS = process.env.KEYS_SHOTS

test.describe('pictures, in Russian', () => {
  test.skip(!SHOTS, 'KEYS_SHOTS=<dir>')
  test.use({ locale: 'ru-RU', deviceScaleFactor: 2 })

  for (const scheme of ['light', 'dark'] as const)
    for (const [name, viewport] of [
      ['390', { width: 390, height: 844 }],
      ['844x390', { width: 844, height: 390 }],
      ['1280', { width: 1280, height: 800 }],
    ] as const)
      test(`${name} ${scheme}`, async ({ page }) => {
        mkdirSync(SHOTS!, { recursive: true })
        const shot = (file: string) =>
          page.screenshot({ path: join(SHOTS!, `${file}-${name}-${scheme}.png`) })
        await page.setViewportSize(viewport)
        const model = reader()
        await service(page)
        const github = await service(page, 'api.github.com')
        await mockGemini(page, model.script)
        await page.goto('./')
        await page.getByRole('button', { name: /^Google AI/ }).click()
        await page.getByLabel('API-ключ').fill('AIza-test-key')
        await page.getByRole('button', { name: 'Подключить' }).click()
        await page.getByRole('button', { name: 'Начать разговор' }).click()
        await expect(page.getByRole('textbox', { name: 'Сообщение' })).toBeVisible()
        if (scheme === 'light') {
          await expect.poll(async () => (await savedSettings(page)).appearance).toBeDefined()
          await editSettings(page, { appearance: 'paper' })
          await page.reload()
          await expect(page.locator('.awr-chat')).toHaveAttribute('data-awr-theme', 'light')
        }
        const tools = async () => {
          await page.getByRole('button', { name: 'Настройки' }).click()
          await page.getByRole('tab', { name: 'Инструменты', exact: true }).click()
          await expect(reading(page)).toBeVisible()
        }
        const link = () =>
          reading(page).getByRole('button', { name: 'Добавить сайт с ключом' }).click()
        const top = (target: ReturnType<typeof form>) =>
          target.evaluate((el) => el.scrollIntoView({ block: 'start' }))
        const bottom = (target: ReturnType<typeof form>) =>
          target.evaluate((el) => el.scrollIntoView({ block: 'end' }))
        await tools()
        const address = reading(page).getByRole('textbox', { name: 'Адрес сайта' })
        await address.fill('*.example.org')
        await address.press('Enter')

        // A new site, with a token.
        await link()
        await form(page).getByLabel('Адрес сайта').fill(HOST)
        await form(page).getByLabel('Токен', { exact: true }).fill(TOKEN)
        await top(form(page))
        await shot('form-bearer')
        await bottom(form(page))
        await shot('form-bearer-end')
        await form(page).getByRole('button', { name: 'Сохранить' }).click()
        await expect(row(page)).toContainText('Ключ добавлен')

        // Headers of its own, for a site of the list.
        await reading(page).getByRole('button', { name: 'Добавить ключ api.github.com' }).click()
        await form(page).getByRole('radio', { name: 'Свой заголовок' }).check()
        await form(page).getByLabel('Имя заголовка').fill('X-Api-Key')
        await form(page).getByLabel('Значение').fill(SECOND)
        await form(page).getByRole('button', { name: 'Добавить ещё заголовок' }).click()
        await form(page).getByLabel('Имя заголовка').nth(1).fill('X-Team')
        await form(page).getByLabel('Значение').nth(1).fill(SECOND)
        await top(form(page))
        await shot('form-header')
        await form(page).getByRole('switch', { name: 'Разрешить изменять данные' }).check()
        await form(page).getByRole('button', { name: 'Сохранить' }).click()
        await expect(row(page, 'api.github.com')).toContainText('Может изменять данные')

        await top(reading(page))
        await shot('list')
        await bottom(reading(page))
        await shot('list-end')

        // Changing one: the stored value is not shown.
        await row(page, 'api.github.com')
          .getByRole('button', { name: 'Изменить api.github.com' })
          .click()
        await bottom(form(page))
        await shot('saved')
        await form(page).getByRole('button', { name: 'Удалить сайт' }).click()
        await expect(deleteDialog(page)).toBeVisible()
        await shot('delete')
        await deleteDialog(page).getByRole('button', { name: 'Отмена' }).click()
        await form(page).getByRole('button', { name: 'Отмена' }).click()

        await reading(page).getByRole('radio', { name: 'Любые' }).check()
        await top(reading(page))
        await shot('any')
        await reading(page).getByRole('radio', { name: 'Только разрешённые' }).check()
        await page.getByRole('button', { name: 'Назад к чату' }).click()

        // The chat: a change asked about, then a request that gets no answer.
        model.next.call = {
          url: 'https://api.github.com/repos/o/r/issues',
          method: 'POST',
          body: '{"title":"Проверка"}',
          contentType: 'json',
        }
        github.state.cors = false
        await page.getByRole('textbox', { name: 'Сообщение' }).fill('Заведи задачу на GitHub')
        await page.getByRole('button', { name: 'Отправить' }).click()
        const card = page.locator('.awr-approval--write')
        await expect(card).toBeVisible()
        await shot('chat-card')
        await card.getByRole('button', { name: 'Разрешить один раз' }).click()
        await answered(page)
        const note = page.getByTestId('site-blocked')
        await expect(note).toBeVisible()
        await note.evaluate((el) => el.scrollIntoView({ block: 'center' }))
        await shot('chat-blocked')
        expect(await sidewaysScroll(page)).toBe(0)
      })
})

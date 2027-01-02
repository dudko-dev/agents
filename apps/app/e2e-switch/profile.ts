// A profile as the release before the switch writes one through its own screens, what those screens
// show of it, what its backup holds and what its databases hold - to compare before and after.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { inflateRawSync } from 'node:zlib'
import type { Page } from '@playwright/test'
import { decryptKeys } from '../src/backup/keys.ts'
import { connectGoogle, mockGemini, plan, type GeminiCall } from '../e2e/providers.ts'
import { expect } from '../e2e/test.ts'
import { fileButton, listedFiles } from '../e2e/listed.ts'
import { answers, box, saved } from './app.ts'

export const PASSPHRASE = 'violet anchor ninety glass'
export const MCP_HEADER = 'hdr-profile-secret-0001'

/** A 1x1 PNG. */
const PICTURE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)

const LESSON = {
  name: 'watering-days',
  description: 'When asked which days the beds are watered',
  instructions: 'The beds are watered on Monday and Friday.',
}

/** What the person asks for, and the tool calls the scripted model makes for it, in order. */
const ASKS: { goal: string; calls?: { name: string; args: Record<string, unknown> }[] }[] = [
  { goal: 'Tell me about alpha' },
  { goal: 'Tell me about bravo' },
  {
    goal: 'Remember that I grow tomatoes, and how the beds are watered',
    calls: [
      { name: 'remember_fact', args: { fact: 'Grows tomatoes' } },
      { name: 'save_skill', args: LESSON },
    ],
  },
  {
    goal: 'Write down the seeds',
    calls: [{ name: 'fs_write', args: { path: '/lists/seeds.md', content: '# Seeds\n\nbasil\n' } }],
  },
  { goal: 'Add one and two', calls: [{ name: 'run_js', args: { code: '1 + 2' } }] },
  { goal: 'Add two and three', calls: [{ name: 'run_js', args: { code: '2 + 3' } }] },
  { goal: 'And what did I ask first?' },
]
const latest = (c: GeminiCall) =>
  ASKS.filter((a) => c.user.includes(a.goal))
    .sort((a, b) => c.user.lastIndexOf(a.goal) - c.user.lastIndexOf(b.goal))
    .at(-1)

export const profileScript = (c: GeminiCall) => {
  const ask = latest(c)
  if (c.stage === 'planner') return plan('Do it')
  if (c.stage === 'executor') {
    const next = ask?.calls?.[c.functionResponses.length]
    if (next && c.tools.includes(next.name)) return { call: next }
    return { text: 'Step done.' }
  }
  if (c.stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
  return { text: `Answer to: ${ask?.goal ?? 'something'}.` }
}

/** The chat left waiting to be allowed, and what was said to it meanwhile. */
const WAITING = 'Add two and three'
const SAID = 'Only the total'

/**
 * What the last answer of the saved chat `WAITING` holds of its run: the requests for consent, the
 * rows of its calls and what was said to it, as the release before stores them.
 */
const leftWaiting = async (page: Page) => {
  type Call = { name: string; status: string }
  type Turn = { approvals?: Call[]; steps?: { toolCalls: Call[] }[]; queued?: { text: string }[] }
  const stored = await records(page, ['agent-app-chats'])
  const chats = (stored['agent-app-chats.chats'] ?? []) as [
    string,
    { title: string; messages: Turn[] },
  ][]
  const turn = chats.find(([, chat]) => chat.title === WAITING)?.[1].messages.at(-1)
  const told = (c: Call) => `${c.name} ${c.status}`
  return {
    requests: turn?.approvals?.map(told),
    calls: turn?.steps?.flatMap((s) => s.toolCalls.map(told)),
    said: turn?.queued?.map((q) => q.text),
  }
}

const openSettings = async (page: Page, tab: string) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: tab }).click()
}
const backToChat = (page: Page) => page.getByRole('button', { name: 'Back to the chat' }).click()

/** A message sent, every consent it asks for given once, its answer shown. */
const say = async (page: Page, goal: string) => {
  await box(page).fill(goal)
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  const answer = answers(page).last()
  const allow = page.locator('.awr-approval').first().getByRole('button', { name: 'Allow once' })
  await expect(async () => {
    if (await allow.isVisible()) await allow.click()
    await expect(answer).toContainText(`Answer to: ${goal}.`, { timeout: 500 })
  }).toPass({ timeout: 30_000 })
  await expect(page.locator('.awr-msg.is-pending')).toHaveCount(0, { timeout: 30_000 })
}

const newChat = async (page: Page) => {
  await page.getByRole('button', { name: 'New chat' }).click()
  await expect(answers(page)).toHaveCount(0)
}

/**
 * Written through the screens of the release the page runs: chats (with attachments, tool calls
 * and their consent), files of the person's and of the assistant's, a note of each kind, a lesson,
 * a skill, an MCP server with a secret header, search by meaning (the index), a model choice, the
 * look and the consent mode.
 */
export const writeProfile = async (page: Page, mcpUrl: string) => {
  await mockGemini(page, profileScript)
  await page.goto('./')
  await connectGoogle(page)
  // A choice of the person's among the models.
  await page
    .locator('.tier[data-tier="cheap"]')
    .getByRole('combobox')
    .selectOption('google|gemini-4-neon')
  await page.getByRole('button', { name: 'Start chatting' }).click()
  await expect(box(page)).toBeVisible()

  await page.locator('.awr-composer2 input[type="file"]').setInputFiles([
    { name: 'plan.txt', mimeType: 'text/plain', buffer: Buffer.from('beans by the wall') },
    { name: 'bed.png', mimeType: 'image/png', buffer: PICTURE },
  ])
  await expect(page.locator('.awr-composer2 .awr-files .awr-file')).toHaveCount(2)
  await say(page, 'Tell me about alpha')
  await say(page, 'Tell me about bravo')
  await newChat(page)
  await say(page, 'Remember that I grow tomatoes, and how the beds are watered')
  await newChat(page)
  await say(page, 'Write down the seeds')
  await newChat(page)
  await say(page, 'Add one and two')

  await page.getByRole('button', { name: 'Show files' }).click()
  await page.getByTestId('workspace-upload').setInputFiles([
    { name: 'notes.md', mimeType: 'text/markdown', buffer: Buffer.from('# Notes\n\nmulch\n') },
    { name: 'photo.png', mimeType: 'image/png', buffer: PICTURE },
  ])
  // The two attached to the chat, the assistant's and these two.
  await expect(page.locator('.awr-filelist__path')).toHaveCount(5)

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
  await form.getByLabel('Address').fill(mcpUrl)
  await form.getByLabel('Name (optional)').fill('vault')
  await form.getByRole('radio', { name: 'Headers' }).check()
  await form.getByLabel('Header name').fill('Authorization')
  await form.getByLabel('Value').fill(`Bearer ${MCP_HEADER}`)
  await form.getByRole('button', { name: 'Connect' }).click()
  await expect(page.locator('[data-mcp="vault"]').getByRole('status')).toHaveText('Connected')

  await page.getByRole('tab', { name: 'Memory' }).click()
  await page.getByRole('button', { name: 'Tell the assistant something to remember' }).click()
  await page.getByLabel('What should it remember?').fill('The garden project is due in May')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(page.getByTestId('memory-count')).toContainText('Notes: 2 of')
  const meaning = page.getByTestId('semantic-search')
  await meaning.getByRole('switch', { name: 'Search by meaning' }).check()
  await expect(page.getByTestId('semantic-state')).toHaveAttribute('data-state', 'done', {
    timeout: 30_000,
  })

  await page.getByRole('tab', { name: 'App and data' }).click()
  await page.getByTestId('appearance').getByRole('radio').last().check()
  await backToChat(page)

  await page.locator('.awr-mode').click()
  await page.getByRole('menuitemradio').nth(2).click()

  // A turn left unfinished: asked for consent, and the page is gone. What is at rest then is the
  // request AND the row of the call it is for, every time. The release saves the turn as the
  // request comes, but tells the two apart, so that save may lack the row; and the goal alone is
  // in the save made as it was sent. So: the row on screen, then something said, which saves the
  // turn once more, and the page goes only when that is stored.
  await newChat(page)
  await box(page).fill(WAITING)
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.locator('.awr-approval').first()).toContainText('run_js')
  await expect(answers(page).locator('.awr-tool__name')).toHaveText('run_js')
  await box(page).fill(SAID)
  await page.getByRole('button', { name: 'Send to the assistant' }).click()
  await expect
    .poll(() => leftWaiting(page))
    .toEqual({ requests: ['run_js pending'], calls: ['run_js calling'], said: [SAID] })
  await saved(page, 'agent-app', WAITING)
  await page.reload()
  await expect(box(page)).toBeVisible()
}

const sha = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex')

/** What moves by itself on a screen: how long ago, and at what time. */
const still = (text: string) =>
  text
    .replace(/\d+ (second|minute|hour)s? ago|just now|now/gi, '<ago>')
    .replace(/\b\d{1,2}:\d{2}(:\d{2})?( ?[AP]M)?\b/g, '<time>')
    // Counted per page, not kept.
    .replace(/\s*Sent from this page so far:[^\n]*/g, '')

const SCREENS = ['Providers', 'Models', 'Skills', 'MCP servers', 'Memory', 'Voice']

/**
 * Added to Settings since the releases before the switch: to Providers a provider's row and a
 * button of a row, to MCP servers the built-in "App settings" card, to Voice the conversation's
 * settings. Those builds do not have them, so they are hidden where the screens of the two are
 * compared.
 */
const ADDED_SINCE = {
  rows: ['cloudflare-gateway'],
  buttons: ['Replace the key'],
  cards: ['.awr-hostsettings', '[data-testid="talk"]'],
}

/**
 * `shown` by a release before the switch, as this build reads the same records. Two readings have
 * changed since, by no part of the move (this code without the switch reads them the same):
 * - more notes and lessons may be kept (100 and 50 then), which their counts say;
 * - the turn left waiting. Its saved answer holds the call's row, which those releases counted;
 *   since #698 a call still waiting to be allowed has no row. The record itself is kept: the
 *   backups are equal;
 * - Settings → Voice. A voice message is no longer recorded (voice turn by turn is in its place):
 *   its group is gone, and what is said of where sound goes no longer names it.
 */
export const asReadNow = (shown: Record<string, unknown>) => {
  const text = JSON.stringify(shown)
    .replace(/(?<n>Notes: \d+ of )100\b/g, '$<n>300')
    .replace(/(?<n>Lessons: \d+ of )50\b/g, '$<n>150')
    .replace(
      'A recording goes to Google AI with your key, only when you use the microphone. It is not kept on this device unless you send it as a voice message.',
      'Sound goes to Google AI with your key, only when you use the microphone or attach a recording. What the microphone hears is not kept on this device.',
    )
    .replace(
      '\\n\\nVoice messages\\n\\nGoogle AI turns a voice message into text before the assistant reads it; the recording is kept with your files.',
      '',
    )
  // Each reading above is of something this profile has: one that no longer matches is said.
  for (const gone of ['unless you send it as a voice message', 'Voice messages'])
    if (text.includes(gone)) throw new Error(`the screens still say "${gone}"`)
  const now = JSON.parse(text) as Record<string, unknown>
  const key = `chat ${WAITING}`
  const chat = now[key] as { messages: string[] }
  const messages = chat.messages.map((m) =>
    m.replace('1 step · 1 tool call\n', '1 step · 0 tool calls\n'),
  )
  return { ...now, [key]: { ...chat, messages } }
}

/**
 * A backup by a release before the switch, as this build writes one from the same records: the
 * settings added since are in it with their defaults, and the one of voice messages, which are no
 * longer recorded, is not.
 */
export const asBackedUpNow = (entries: Record<string, unknown>) => {
  const { voiceMessages: _gone, ...settings } = entries['settings.json'] as Record<string, unknown>
  return {
    ...entries,
    'settings.json': {
      ...settings,
      selfSettings: true,
      selfSettingsOff: [],
      egress: true,
      egressAllow: 'en.wikipedia.org, api.github.com',
      askUser: true,
      voiceChat: true,
      voiceChatName: '',
      voiceChatSilenceMinutes: 3,
      voiceChatMaxMinutes: 30,
      voiceChatStrict: false,
      voiceChatAutopilot: true,
      voiceChatAutopilotSeenVersion: 0,
      voiceChatConsent: [],
      voiceChatTasks: true,
      voiceChatTaskTokens: 1_000_000,
      voiceTurnsBargeInMode: 'off',
      voiceTurnsBargeIn: false,
    },
  }
}

/** The chat of the list with `title`, opened; the open chat's own row is disabled. */
export const openChat = async (page: Page, title: string) => {
  const row = page.locator('.awr-history__title').filter({ hasText: title })
  // After a load the app may open this chat by itself, between a look at the row and the click.
  await expect(async () => {
    if (await row.isEnabled()) await row.click({ timeout: 2_000 })
    await expect(row).toBeDisabled({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
}

/** What the app's screens show of what is kept. */
export const screens = async (page: Page) => {
  const out: Record<string, unknown> = {}
  const titles = page.locator('.awr-history__title')
  await expect(titles.first()).toBeVisible()
  const history = await titles.allInnerTexts()
  out['history'] = history
  for (const title of history) {
    await openChat(page, title)
    await expect(page.locator('.awr-msg--user').first()).toContainText(title.slice(0, 20))
    const activity = page.locator('.awr-activity__summary[aria-expanded="false"]')
    while ((await activity.count()) > 0) await activity.first().click()
    out[`chat ${title}`] = {
      messages: (await page.locator('.awr-msg').allInnerTexts()).map(still),
      pictures: await page
        .locator('.awr-msg img')
        .evaluateAll((all) => all.map((i) => (i.getAttribute('src') ?? '').slice(0, 400))),
    }
  }

  const files = page.locator('.awr-filelist__path')
  if ((await files.count()) === 0) await page.getByRole('button', { name: 'Show files' }).click()
  await expect(files.first()).toBeVisible()
  out['files'] = await listedFiles(page)
  await fileButton(page, '/uploads/notes.md').click()
  await expect(page.locator('.awr-filepreview')).toContainText('mulch')
  out['file preview'] = still(await page.locator('.awr-filepreview').innerText())

  await page.getByRole('button', { name: 'Settings' }).click()
  for (const tab of SCREENS) {
    await page.getByRole('tab', { name: tab }).click()
    await page.waitForTimeout(700)
    for (const added of [
      ...ADDED_SINCE.rows.map((id) => page.locator(`[data-provider="${id}"]`)),
      ...ADDED_SINCE.buttons.map((name) => page.getByRole('button', { name, exact: true })),
      ...ADDED_SINCE.cards.map((css) => page.locator(css)),
    ])
      await added.evaluateAll((all) =>
        all.forEach((el) => ((el as HTMLElement).style.display = 'none')),
      )
    out[`settings ${tab}`] = still(await page.getByRole('tabpanel').innerText())
  }
  await page.getByRole('tab', { name: 'App and data' }).click()
  out['appearance'] = await page
    .getByTestId('appearance')
    .getByRole('radio')
    .evaluateAll((all) => all.map((r) => (r as HTMLInputElement).checked))
  await backToChat(page)
  out['consent mode'] = await page.locator('.awr-mode').getAttribute('aria-label')
  return out
}

/** A ZIP's entries, by its central directory (Node's zlib inflates: not the app's reader). */
const unzip = (zip: Buffer): Map<string, Buffer> => {
  const end = zip.length - 22
  expect(zip.readUInt32LE(end)).toBe(0x06054b50)
  let at = zip.readUInt32LE(end + 16)
  const out = new Map<string, Buffer>()
  for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
    const method = zip.readUInt16LE(at + 10)
    const packed = zip.readUInt32LE(at + 20)
    const nameLength = zip.readUInt16LE(at + 28)
    const offset = zip.readUInt32LE(at + 42)
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength)
    const start = offset + 30 + zip.readUInt16LE(offset + 26) + zip.readUInt16LE(offset + 28)
    const data = zip.subarray(start, start + packed)
    out.set(name, method === 8 ? inflateRawSync(data) : Buffer.from(data))
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
  }
  return out
}

/**
 * A backup with the files and, under a passphrase, the keys, entry by entry: JSON read, the keys
 * opened, anything else as its digest. Without what a backup says about itself (its id, when it
 * was made, by which build).
 */
export const backup = async (page: Page) => {
  await openSettings(page, 'App and data')
  await page.getByRole('button', { name: 'Back up', exact: true }).click()
  const dialog = page.getByTestId('backup-dialog')
  await dialog.getByLabel('Passphrase', { exact: true }).fill(PASSPHRASE)
  await dialog.getByLabel('Passphrase again').fill(PASSPHRASE)
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', { name: 'Download the backup' }).click(),
  ])
  const entries = unzip(readFileSync((await download.path())!))
  await dialog.getByRole('button', { name: 'Close' }).last().click()
  await backToChat(page)
  const manifest = JSON.parse(entries.get('manifest.json')!.toString()) as {
    id: string
    contents: unknown
  }
  const out: Record<string, unknown> = {}
  /** When each file was last written, as the backup says it: apart from the rest. */
  const times: number[] = []
  for (const [name, bytes] of [...entries].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (name === 'manifest.json') out[name] = manifest.contents
    else if (name.startsWith('keys'))
      out[name] = await decryptKeys(JSON.parse(bytes.toString()), PASSPHRASE, manifest.id)
    else if (name === 'files.json')
      out[name] = (JSON.parse(bytes.toString()) as { updatedAt: number }[]).map(
        ({ updatedAt, ...file }) => (times.push(updatedAt), file),
      )
    else if (name.endsWith('.json') && !name.startsWith('files/'))
      out[name] = JSON.parse(bytes.toString())
    else out[name] = sha(bytes)
  }
  return { entries: out, times }
}

/**
 * Every record of every database named (all of the app's old ones by default), as text: a Blob or
 * bytes by their digest, a key that is a CryptoKey by its kind. Read from a page of the origin
 * that holds none of them; nothing is created.
 */
export const records = (page: Page, names: readonly string[]) =>
  page.evaluate(async (wanted) => {
    const hex = async (b: ArrayBuffer) =>
      [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))]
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
    const there = new Set((await indexedDB.databases()).map((d) => d.name!))
    const out: Record<string, unknown> = {}
    for (const name of wanted) {
      if (!there.has(name)) continue
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const r = indexedDB.open(name)
        r.onsuccess = () => resolve(r.result)
        r.onerror = () => reject(r.error)
      })
      for (const store of [...db.objectStoreNames].sort()) {
        const [keys, values] = await new Promise<[IDBValidKey[], unknown[]]>((resolve, reject) => {
          const t = db.transaction(store)
          const k = t.objectStore(store).getAllKeys()
          const v = t.objectStore(store).getAll()
          t.oncomplete = () => resolve([k.result, v.result])
          t.onerror = () => reject(t.error)
        })
        const rows: unknown[] = []
        for (let i = 0; i < keys.length; i++) rows.push([keys[i], await plain(values[i])])
        out[`${name}.${store}`] = rows
      }
      db.close()
    }
    return out
  }, names)

/** The old databases: what the move reads, and never writes to. */
export const OLD = [
  'agent-app',
  'agent-app-chats',
  'agent-app-files',
  'agent-app-knowledge',
  'agent-app-lessons',
  'agent-app-memory',
  'agent-app-models',
  'agent-app-skills',
  'agent-app-voices',
]

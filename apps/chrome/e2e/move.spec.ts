/**
 * The move of the panel's data to the new storage, in a real Chromium with the unpacked extension:
 * one profile that the extension before the switch wrote through its own screens (chats, files, a
 * lesson, a skill, a note, an MCP server with its token and permissions, an answer left
 * unfinished, a kept voice, the settings), then the build with the switch in its folder
 * (`install.ts`).
 */
import { expect, test, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { reloadExtension, type Extension } from './extension.ts'
import {
  LESSON,
  MCP_TOKEN,
  PICTURE,
  PREVIOUS,
  RELEASED,
  SEEDS,
  SWITCH,
  VOICE,
  atRest,
  box,
  device,
  install,
  mcpRow,
  newChat,
  records,
  say,
  shown,
  writeData,
  type Install,
} from './install.ts'
import { openPanel, openSettings, panelPage, send, TEST_KEY } from './panel.ts'
import { LISTING_SCHEMA } from '../../app/src/models/tiers.ts'
import { connectGoogle } from '../../app/e2e/providers.ts'
import { startLocalMcpServer, type LocalMcpServer } from '../../app/e2e/servers.ts'

test.describe.configure({ mode: 'default' })

let installed: Install
/** The MCP server of the data: it refuses a request without the token in its header. */
let mcp: LocalMcpServer
/** What was kept beside the databases, before the move. */
let kept: Awaited<ReturnType<typeof local>>
/** What the screens showed, and the old databases as they were left. */
let before: Record<string, unknown> = {}
let old: Record<string, unknown[]> = {}
let oldNames: string[] = []
/** The new storage after a move nothing got in the way of. */
let reference: Record<string, unknown> = {}

const MOVED = { 'agent-app': 4, 'agent-app-chats': 2, 'agent-app-store': 1 }

/**
 * The new storage's rows, without what says when a row was written - or, of a provider's stored
 * model listing, when it was read from the provider.
 */
const rows = async (page: Page) =>
  JSON.parse(
    JSON.stringify(
      await records(page, ['agent-app-store']),
      function (this: { ns?: string }, name, value: unknown) {
        if (name === 'updated_at' || name === 'change_seq' || name === '_i_touched')
          return undefined
        if (name !== 'json' || this.ns !== 'models') return value
        const record = JSON.parse(value as string) as { listing: { fetchedAt?: number } }
        delete record.listing.fetchedAt
        return record
      },
    ),
  ) as Record<string, unknown>

/**
 * A listing an earlier build stored under another `LISTING_SCHEMA` - the released extension's,
 * after the move - is read from the provider again once a panel opens. Waited for, so that the
 * rows are the same however soon the panel is closed.
 */
const listingRead = (panel: Page) =>
  expect
    .poll(async () => {
      const kv = (await records(panel, ['agent-app-store']))['agent-app-store.kv'] as [
        unknown,
        { ns: string; json: string },
      ][]
      return kv
        .filter(([, row]) => row.ns === 'models')
        .map(([, row]) => (JSON.parse(row.json) as { listing: { schema: number } }).listing.schema)
    })
    .toEqual([LISTING_SCHEMA])

const note = (page: Page) => page.evaluate(() => localStorage.getItem('agent-app:storage'))

/** What the app keeps beside its databases, and the extension's own switches. */
const local = (page: Page) =>
  page.evaluate(async () => ({
    settings: localStorage.getItem('agent-app:settings'),
    servers: localStorage.getItem('agent-app:mcp-servers'),
    extension: await chrome.storage.local.get(null),
  }))

/** A panel on the moved data: the move is over, nothing said about it. */
const movedPanel = async (ext: Extension) => {
  const panel = await panelPage(ext)
  await expect(box(panel)).toBeVisible({ timeout: 45_000 })
  expect(await note(panel)).toBe('moved')
  await expect(panel.getByTestId('storage-note')).toHaveCount(0)
  await listingRead(panel)
  return panel
}

/** With every panel closed: moved, once, and the old databases as the old build left them. */
const moved = async (ext: Extension) => {
  for (const page of ext.context.pages())
    if (page.url().includes('/app/index.html')) await page.close()
  const rest = await atRest(ext)
  expect((await device(rest)).databases).toMatchObject(MOVED)
  expect(await records(rest, oldNames)).toEqual(old)
  expect(await rows(rest)).toEqual(reference)
  await rest.close()
}

/**
 * A panel whose move waits at its second file, with the page still answering: a transaction of the
 * test's own, taken in the middle of the move's, holds the files until `__release`.
 */
const heldPanel = async (ext: Extension) => {
  const panel = await ext.context.newPage()
  await panel.addInitScript(() => {
    let files = 0
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey,
    ) {
      const db = this.transaction.db
      if (db.name === 'agent-app-store' && this.name === 'files' && ++files === 2) {
        const held = db.transaction(['files'], 'readwrite').objectStore('files')
        const spin = () => {
          held.count().onsuccess = () => {
            if (!(window as { __release?: boolean }).__release) spin()
          }
        }
        spin()
        console.log('test: held')
      }
      return key === undefined ? put.call(this, value) : put.call(this, value, key)
    }
  })
  const held = panel.waitForEvent('console', {
    predicate: (m) => m.text() === 'test: held',
    timeout: 45_000,
  })
  await panel.goto(ext.url('app/index.html'), { waitUntil: 'commit' })
  await held
  expect(await note(panel)).toBe('moving')
  return panel
}

test.beforeAll(async () => {
  test.setTimeout(240_000)
  mcp = await startLocalMcpServer({ cors: '*', requireAuth: true })
  mcp.validTokens.add(MCP_TOKEN)
  installed = install()
  installed.put(RELEASED)
  let ext = await installed.start()
  const panel = await openPanel(ext)
  await writeData(ext, panel, mcp.url)
  before = await shown(panel)
  await panel.close()
  const rest = await atRest(ext)
  old = await records(rest)
  kept = await local(rest)
  oldNames = Object.keys((await device(rest)).databases)
  expect((await device(rest)).databases['agent-app-store']).toBeUndefined()
  await rest.close()
  await installed.keep()

  installed.put(SWITCH)
  await installed.restore()
  ext = await installed.start()
  await (await movedPanel(ext)).close()
  reference = await rows(await atRest(ext))
  await installed.stop()
})

test.afterAll(async () => {
  await installed?.remove()
  await mcp?.close()
})

test.beforeEach(async () => {
  test.setTimeout(120_000)
  await installed.restore()
  installed.put(SWITCH)
})

test('what the extension before the switch wrote is moved, shown the same, and gone on with', async () => {
  const ext = await installed.start()
  const panel = await movedPanel(ext)
  expect(await shown(panel)).toEqual(before)
  await panel.close()
  await moved(ext)
  // The conversation goes on where it was, with the key in the vault where it was.
  const next = await movedPanel(ext)
  await say(next, 'alpha')
  expect(JSON.stringify(installed.calls().map((c) => c.user))).toContain('Tell me about charlie')
})

for (const stop of ['the panel is closed', 'the browser is killed', 'the extension is reloaded']) {
  test(`${stop} in the middle of the move: the next start ends the same`, async () => {
    let ext = await installed.start()
    const panel = await heldPanel(ext)
    if (stop === 'the panel is closed') await panel.close()
    else if (stop === 'the extension is reloaded') await reloadExtension(ext, panel)
    else {
      await installed.kill()
      ext = await installed.start()
    }
    const next = await movedPanel(ext)
    expect(await shown(next)).toEqual(before)
    await moved(ext)
  })
}

test('panels of two windows: one moves, the other waits for it, and the data is there once', async () => {
  const ext = await installed.start()
  const first = await heldPanel(ext)
  await expect(first.getByText('Keep this panel open.')).toBeVisible()
  const rest = await atRest(ext)
  const opened = ext.context.waitForEvent('page')
  await rest.evaluate(
    (url) => chrome.windows.create({ url, width: 400, height: 800 }),
    ext.url('app/index.html'),
  )
  const second = await opened
  const windows = await rest.evaluate(async () =>
    (await chrome.windows.getAll({ populate: true }))
      .filter((w) => w.tabs!.some((t) => t.url!.endsWith('/app/index.html')))
      .map((w) => w.id),
  )
  expect(windows).toHaveLength(2)
  await rest.close()
  await expect(
    second.getByText("The app's panel in another window is working on your data"),
  ).toBeVisible()
  // Nothing to write with beside a move: no message box, and no "Not now" past the old data.
  await expect(box(second)).toHaveCount(0)
  await expect(second.getByRole('button', { name: 'Not now' })).toHaveCount(0)
  await first.evaluate(() => ((window as { __release?: boolean }).__release = true))
  await expect(box(first)).toBeVisible({ timeout: 45_000 })
  await expect(box(second)).toBeVisible({ timeout: 45_000 })
  await listingRead(second)
  expect(await shown(second)).toEqual(before)
  await moved(ext)
})

test('updated while a panel of the old build is open: Chrome closes it, and the next one moves', async () => {
  installed.put(RELEASED)
  const ext = await installed.start()
  const open = await panelPage(ext)
  await expect(box(open)).toBeVisible()
  await say(open, 'bravo')
  // The new build in the extension's folder, then the reload an update does.
  installed.put(SWITCH)
  await reloadExtension(ext, open)
  expect(open.isClosed()).toBe(true)
  const next = await movedPanel(ext)
  const chats = await shown(next)
  expect(chats['chats']).toEqual(before['chats'])
  expect(JSON.stringify(chats)).toContain('About bravo.')
  const rest = await atRest(ext)
  expect((await device(rest)).databases).toMatchObject(MOVED)
})

/** The chat the panel opens on: the last one `writeData` made. */
const OPEN_CHAT = 'Tell me about charlie'

/** The moved data under an older build, which `look`s at it; then the newer one again. */
const underOlder = async (build: string, look: (panel: Page) => Promise<void>) => {
  let ext = await installed.start()
  await (await movedPanel(ext)).close()
  const rest = await atRest(ext)
  // Every byte of it: an older build writes nothing.
  const newSide = await records(rest, ['agent-app-store'])
  const oldSide = await records(rest, oldNames)
  const beside = await local(rest)
  installed.put(build)
  ext = await installed.start()
  const panel = await panelPage(ext)
  await look(panel)
  await panel.close()
  const after = await atRest(ext)
  expect(await records(after, ['agent-app-store'])).toEqual(newSide)
  expect(await records(after, oldNames)).toEqual(oldSide)
  expect(await local(after)).toEqual(beside)
  installed.put(SWITCH)
  ext = await installed.start()
  expect(await shown(await movedPanel(ext))).toEqual(before)
  await moved(ext)
}

test('a build without the switch over moved data says so and writes nothing; the newer one back has everything', async () => {
  await underOlder(PREVIOUS, async (panel) => {
    await expect(panel.getByTestId('outdated')).toBeVisible()
    await expect(box(panel)).toHaveCount(0)
    // Its button loads the panel again (no address to go to here), and it says the same.
    await panel.getByTestId('outdated').getByRole('button', { name: 'Reload' }).click()
    await expect(panel.getByText('This is still the older version')).toBeVisible()
    expect(panel.url()).toMatch(/\/app\/index\.html$/)
  })
})

// The version people have knows nothing of the move: over moved data it starts as if new, and
// cannot even connect a provider. Nothing is lost, and it must never be published again
// (MAINTAINERS.md, "The storage switch").
test('the released extension over moved data starts as new and writes nothing; the newer one back has everything', async () => {
  test.skip(RELEASED === PREVIOUS, 'no released build named (CHROME_OLD_DIST)')
  await underOlder(RELEASED, async (panel) => {
    await expect(
      panel.getByRole('heading', { name: 'Your assistant, in this browser' }),
    ).toBeVisible()
    await connectGoogle(panel)
    await expect(panel.getByText('The provider answered in a way the app did not')).toBeVisible()
  })
})

const sha = (bytes: Buffer | Uint8Array | string) =>
  createHash('sha256').update(bytes).digest('hex')

/** The rows of a table of the new storage, bytes by their digest. */
const table = <Row = Record<string, string>>(page: Page, name: string) =>
  page.evaluate(async (name) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('agent-app-store')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const rows = await new Promise<Record<string, unknown>[]>((resolve, reject) => {
      const request = db.transaction(name).objectStore(name).getAll()
      request.onsuccess = () => resolve(request.result as Record<string, unknown>[])
      request.onerror = () => reject(request.error)
    })
    db.close()
    const hex = async (bytes: ArrayBufferView) =>
      [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource))]
        .map((x) => x.toString(16).padStart(2, '0'))
        .join('')
    return Promise.all(
      rows.map(async (row) =>
        Object.fromEntries(
          await Promise.all(
            Object.entries(row).map(
              async ([key, v]) => [key, ArrayBuffer.isView(v) ? await hex(v) : v] as const,
            ),
          ),
        ),
      ),
    )
  }, name) as Promise<Row[]>

test('everything the released extension kept is in the new storage, by its content', async () => {
  const ext = await installed.start()
  await (await movedPanel(ext)).close()
  const rest = await atRest(ext)
  // The old databases are as they were, the vault among them: the key, the token.
  expect(await records(rest, oldNames)).toEqual(old)
  expect(await local(rest)).toEqual(kept)

  // A small file's bytes are in its row; a large one names its blob by the digest.
  const files = (await table(rest, 'files')).map((f) => `${f.ns} ${f.path} ${f.sha256 ?? f.inline}`)
  for (const [ns, path, content] of [
    ['workspace', '/uploads/notes.md', '# Notes\n\nmulch\n'],
    ['workspace', '/uploads/seeds.csv', 'seed,count\nbean,12\n'],
    ['workspace', '/attachments/plan.txt', 'beans by the wall'],
    ['workspace', '/attachments/bed.png', PICTURE],
    ['workspace', '/lists/seeds.md', SEEDS],
    ['voices', 'granny', VOICE],
  ] as const)
    expect(files).toContain(`${ns} ${path} ${sha(content)}`)

  const text = async (name: string) => JSON.stringify(await table(rest, name))
  expect(await text('skills')).toContain('Write short sentences.')
  expect(await text('lessons')).toContain(LESSON.instructions)
  expect(await text('memory_facts')).toContain('The garden project is due in May')

  const chats = await table(rest, 'chats')
  expect(chats.map((c) => c.title).sort()).toEqual([...(before['chats'] as string[])].sort())
  const messages = await text('messages')
  for (const about of ['alpha', 'bravo', 'watering', 'seeds', 'charlie']) {
    expect(messages).toContain(`Tell me about ${about}`)
    expect(messages).toContain(`About ${about}.`)
  }
  // The answer left unfinished: what was asked is in its conversation (no chat of the list, and
  // no run to go on with: the panel keeps none).
  expect(await text('session_messages')).toContain('Tell me about secrets')
  const settings = (await table(rest, 'kv')).find((r) => r.ns === 'settings' && r.key === 'app')!
  expect(JSON.parse(settings.json!)).toEqual(JSON.parse(kept.settings!))
})

test('the key, the server’s token and the permissions of its tools are in use after the move', async () => {
  const ext = await installed.start()
  const panel = await movedPanel(ext)
  const called = mcp.calls.length
  await openSettings(panel, 'MCP servers')
  // The server refuses a request without the token.
  await expect(mcpRow(panel).getByRole('status')).toHaveText('Connected')
  await panel.getByRole('button', { name: 'Back to the chat' }).click()
  const answer = panel.locator('.awr-msg--assistant').last()
  // "Always allow": runs with no card, in a mode that asks for every other tool.
  await newChat(panel)
  await send(panel, 'Tell me about echoes')
  await expect(answer).toContainText('About echoes.')
  await expect(panel.locator('.awr-approval')).toHaveCount(0)
  expect(mcp.calls.slice(called).map((c) => c.name)).toEqual(['echo'])
  // "Always ask": a card, and nothing runs before the person's answer.
  await newChat(panel)
  await send(panel, 'Tell me about secrets')
  const card = panel.locator('.awr-approval').first()
  await expect(card).toContainText('vault__secret')
  expect(mcp.calls.slice(called).map((c) => c.name)).toEqual(['echo'])
  await card.getByRole('button', { name: 'Allow once' }).click()
  await expect(answer).toContainText('About secrets.')
  expect(mcp.calls.slice(called).map((c) => c.name)).toEqual(['echo', 'secret'])
  const calls = installed.calls()
  expect(new Set(calls.map((c) => c.key))).toEqual(new Set([TEST_KEY]))
  // "Block": never offered to the model.
  const offered = calls.filter((c) => c.stage === 'executor').flatMap((c) => c.tools)
  expect(offered).toContain('vault__secret')
  expect(offered).not.toContain('vault__boom')
})

test('too little free space: the panel stays on its data and says so, loses nothing, and moves at a later start', async () => {
  const ext = await installed.start()
  const rest = await atRest(ext)
  // What `navigator.storage.estimate` answers the extension's pages. With `unlimitedStorage` the
  // quota it tells is what is free on the disk, and nothing is enforced: only the start's own check
  // of the room sees this.
  const cdp = await ext.context.newCDPSession(rest)
  const origin = `chrome-extension://${ext.id}`
  await cdp.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: 1024 })
  let panel = await panelPage(ext)
  await expect(panel.getByTestId('storage-note')).toContainText('There is not enough free space')
  await expect(box(panel)).toBeVisible()
  expect(await note(panel)).toBeNull()
  expect((await device(rest)).databases['agent-app']).toBe(3)
  // The new storage was made, and holds its version alone.
  const made = Object.entries(await records(rest, ['agent-app-store']))
  expect(
    made.filter(([name]) => name !== 'agent-app-store.meta').flatMap(([, rows]) => rows),
  ).toEqual([])
  // The panel works on the data as it was; what it writes now goes with the move later.
  await say(panel, 'bravo')
  await panel.close()
  await cdp.send('Storage.overrideQuotaForOrigin', { origin })
  panel = await movedPanel(ext)
  // All as it was, but the chat that was written in: longer by the turn made on the old data.
  const { [OPEN_CHAT]: grown, ...now } = await shown(panel)
  const { [OPEN_CHAT]: was, ...then } = before
  expect(now).toEqual(then)
  expect((grown as string[]).slice(0, (was as string[]).length)).toEqual(was)
  expect((grown as string[]).at(-1)).toContain('About bravo.')
})

test('"Delete everything" on the new storage: the panel starts over', async () => {
  const ext = await installed.start()
  const panel = await movedPanel(ext)
  await openSettings(panel, 'App and data')
  await panel.getByRole('button', { name: 'Delete everything on this device' }).click()
  await panel
    .getByTestId('delete-dialog')
    .getByRole('button', { name: 'Delete everything' })
    .click()
  await expect(
    panel.getByRole('heading', { name: 'Your assistant, in this browser' }),
  ).toBeVisible()
  expect(panel.url()).toBe(ext.url('app/index.html'))
  await panel.close()
  const rest = await atRest(ext)
  expect(JSON.stringify(await records(rest))).not.toContain('Tell me about')
})

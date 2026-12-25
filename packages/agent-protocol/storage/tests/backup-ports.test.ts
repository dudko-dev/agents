// A backup made from a store through its ports, and put back through them
// (reference/backup-ports.ts): what a restore does to what is there already, the keys of an older
// store, the bytes of a file in the byte store, and what is told rather than dropped.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  readBackup,
  writeBackup,
  type IBackupContent,
  type IBackupRead,
} from '../reference/backup.ts'
import { exportBackup, importBackup } from '../reference/backup-ports.ts'
import { createMemoryBackend } from '../reference/memory.ts'
import { backupOutcome } from '../src/backup-outcome.ts'
import {
  SAMPLE_APP_VERSION,
  SAMPLE_CREATED,
  SAMPLE_ID,
  sampleContent,
} from '../src/backup-sample.ts'
import { INLINE_MAX_BYTES, StorageError, legacyId, type IStorageBackend } from '../src/contract.ts'
import { FIXTURES_DIR } from '../src/paths.ts'

const fixture = (file: string): Uint8Array =>
  new Uint8Array(readFileSync(join(FIXTURES_DIR, 'backup', file)))
const readOf = (content: IBackupContent): IBackupRead =>
  readBackup(
    writeBackup(content, {
      app: { name: 'web', version: SAMPLE_APP_VERSION },
      id: SAMPLE_ID,
      created: SAMPLE_CREATED,
    }),
  )
const byKey = <T>(list: T[] | undefined, key: (t: T) => string): T[] =>
  [...(list ?? [])].sort((a, b) => (key(a) < key(b) ? -1 : 1))
const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

const messages = async (store: IStorageBackend, chatId: string): Promise<{ msgId: string }[]> =>
  ((await store.call('messages.list', { chatId })) as { items: { msgId: string }[] }).items

test('a backup put into a store and taken out again is the same backup', async () => {
  const read = readBackup(fixture('old/web-v3.zip'), { app: 'web' })
  const store = createMemoryBackend()
  const report = await importBackup(store, read)
  assert.deepEqual(report.chats, { added: 2, updated: 0, kept: 0 })
  assert.deepEqual(report.skills, { added: 3, replaced: 0, kept: 0 })
  assert.deepEqual(report.lessons, { added: 1, kept: 0 })
  assert.deepEqual(report.facts, { added: 2, kept: 0 })
  assert.deepEqual(report.files, { added: 2, renamed: 0, same: 0 })
  assert.deepEqual(report.leftOut, [])

  const out = await exportBackup(store)
  assert.deepEqual(out.skipped, [])
  const first = (p: { ok: boolean; value?: unknown } | undefined) => {
    assert.ok(p?.ok)
    return p.value as never
  }
  assert.deepEqual(
    byKey(out.content.chats, (c) => c.id),
    byKey(first(read.chats), (c: { id: string }) => c.id),
  )
  assert.deepEqual(
    byKey(out.content.skills, (c) => String(c.name)),
    byKey(first(read.skills), (c: { name: string }) => c.name),
  )
  assert.deepEqual(
    byKey(out.content.facts, (c) => String(c.id)),
    byKey(first(read.facts), (c: { id: string }) => c.id),
  )
  assert.deepEqual(out.content.lessons, first(read.lessons))
  assert.deepEqual(
    byKey(out.content.files, (f) => f.path).map((f) => [f.path, f.mimeType, f.text, [...f.bytes]]),
    byKey(
      first(read.files) as { path: string; mimeType: string; text: boolean; bytes: Uint8Array }[],
      (f) => f.path,
    ).map((f) => [f.path, f.mimeType, f.text, [...f.bytes]]),
  )
  // The sections the ports do not hold are handed on, for the app to apply.
  assert.deepEqual(report.sections.settings, first(read.settings))
  assert.deepEqual(report.sections.mcp, first(read.mcp))
  assert.equal(report.sections.keys, undefined)
})

test("the keys of a backup are handed on as they are (they are the app's, under a passphrase)", async () => {
  const read = readBackup(fixture('old/web-v3-keys.zip'), { app: 'web' })
  assert.ok(read.keys?.ok)
  const report = await importBackup(createMemoryBackend(), read)
  assert.deepEqual(report.sections.keys, read.keys)
  assert.deepEqual(report.leftOut, [])
})

test('what is exported can be written, read again and put into another store', async () => {
  const a = createMemoryBackend()
  await importBackup(a, readOf(sampleContent('web')))
  const out = await exportBackup(a, { extras: { settings: sampleContent('web').settings! } })
  const zip = writeBackup(out.content, {
    app: { name: 'web', version: SAMPLE_APP_VERSION },
    id: SAMPLE_ID,
    created: SAMPLE_CREATED,
  })
  assert.deepEqual(backupOutcome(zip), { left: [] })
  const b = createMemoryBackend()
  const report = await importBackup(b, readBackup(zip, { app: 'web' }))
  assert.deepEqual(report.chats, { added: 2, updated: 0, kept: 0 })
  assert.deepEqual(report.sections.settings, sampleContent('web').settings)
  const again = await exportBackup(b)
  assert.deepEqual(
    byKey(again.content.chats, (c) => c.id),
    byKey(out.content.chats, (c) => c.id),
  )
})

test('of two chats with one id the newer content stays, and a restore replaces, never mixes', async () => {
  const store = createMemoryBackend()
  const chat = sampleContent('web').chats![0]!
  await importBackup(store, readOf({ chats: [chat] }))
  // The store's own chat grows a message later (another window): its content is newer now.
  await store.call('messages.put', {
    chatId: chat.id,
    msgId: 'm3',
    ord: 10,
    json: { id: 'm3', role: 'user', content: 'Later.' },
    contentAt: chat.contentAt + 1000,
  })
  await store.call('chats.put', {
    id: chat.id,
    title: 'Stored',
    createdAt: chat.createdAt,
    contentAt: chat.contentAt + 1000,
  })
  assert.equal((await messages(store, chat.id)).length, 3)
  // An older backup of it: the stored one stays.
  let report = await importBackup(store, readOf({ chats: [chat] }))
  assert.deepEqual(report.chats, { added: 0, updated: 0, kept: 1 })
  assert.equal((await messages(store, chat.id)).length, 3)
  // The same moment is "kept" too: the stored one is not replaced by an equal.
  const same = { ...chat, contentAt: chat.contentAt + 1000, title: 'Changed' }
  report = await importBackup(store, readOf({ chats: [same] }))
  assert.deepEqual(report.chats, { added: 0, updated: 0, kept: 1 })
  // A newer one replaces it whole: its messages are the chat's, the stored extra one is gone.
  const newer = { ...chat, contentAt: chat.contentAt + 5000, title: 'Newer' }
  report = await importBackup(store, readOf({ chats: [newer] }))
  assert.deepEqual(report.chats, { added: 0, updated: 1, kept: 0 })
  assert.deepEqual(
    (await messages(store, chat.id)).map((m) => m.msgId),
    ['m1', 'm2'],
  )
  const header = (await store.call('chats.get', { id: chat.id })) as {
    title: string
    contentAt: number
  }
  assert.equal(header.title, 'Newer')
  assert.equal(header.contentAt, newer.contentAt)
})

test('a skill the person has is kept, unless they said to replace it; a lesson or a fact is kept', async () => {
  const store = createMemoryBackend()
  const content = sampleContent('web')
  await importBackup(store, readOf(content))
  const changed: IBackupContent = {
    skills: [{ ...content.skills![0]!, content: 'Changed.' }, content.skills![1]!],
    lessons: [{ ...content.lessons![0]!, content: 'Changed.' }],
    facts: [{ ...content.facts![0]!, text: 'Changed.' }],
  }
  let report = await importBackup(store, readOf(changed))
  assert.deepEqual(report.skills, { added: 0, replaced: 0, kept: 2 })
  assert.deepEqual(report.lessons, { added: 0, kept: 1 })
  assert.deepEqual(report.facts, { added: 0, kept: 1 })
  report = await importBackup(store, readOf(changed), { replaceSkills: true })
  assert.deepEqual(report.skills, { added: 0, replaced: 2, kept: 0 })
  const skill = (await store.call('skills.get', { id: 'trip-planner' })) as {
    json: { content: string }
  }
  assert.equal(skill.json.content, 'Changed.')
  // Neither lesson nor fact was touched.
  const fact = (await store.call('memory.get', { id: 'f0001' })) as { json: { text: string } }
  assert.equal(fact.json.text, 'Prefers trains to planes.')
})

test('a file never replaces another: the same bytes are not written twice, others get a free name', async () => {
  const store = createMemoryBackend()
  const file = (path: string, text: string) => ({
    path,
    mimeType: 'text/markdown',
    text: true,
    updatedAt: 1,
    bytes: new TextEncoder().encode(text),
  })
  await importBackup(store, readOf({ files: [file('/notes/a.md', 'one')] }))
  let report = await importBackup(store, readOf({ files: [file('/notes/a.md', 'one')] }))
  assert.deepEqual(report.files, { added: 0, renamed: 0, same: 1 })
  report = await importBackup(store, readOf({ files: [file('/notes/a.md', 'two')] }))
  assert.deepEqual(report.files, { added: 1, renamed: 1, same: 0 })
  report = await importBackup(store, readOf({ files: [file('/notes/a.md', 'three')] }))
  assert.deepEqual(report.files, { added: 1, renamed: 1, same: 0 })
  const paths = (
    (await store.call('files.list', { ns: 'workspace' })) as { items: { path: string }[] }
  ).items.map((i) => i.path)
  assert.deepEqual(paths, ['/notes/a-2.md', '/notes/a-3.md', '/notes/a.md'])
  // The renamed one is the backup's file, the first one is untouched.
  const first = (await store.call('files.get', { ns: 'workspace', path: '/notes/a.md' })) as {
    inline: string
  }
  assert.equal(Buffer.from(first.inline, 'base64').toString(), 'one')
})

test('a file larger than the catalogue holds inline goes through the byte store, and comes back', async () => {
  const big = Uint8Array.from(
    { length: INLINE_MAX_BYTES * 2 + 123 },
    (_, i) => (i * 7 + (i >> 8)) & 0xff,
  )
  const content: IBackupContent = {
    files: [
      {
        path: '/media/big.bin',
        mimeType: 'application/octet-stream',
        text: false,
        updatedAt: 1,
        bytes: big,
      },
      {
        path: '/media/edge.bin',
        mimeType: 'application/octet-stream',
        text: false,
        updatedAt: 1,
        bytes: new Uint8Array(INLINE_MAX_BYTES),
      },
    ],
  }
  const store = createMemoryBackend()
  await importBackup(store, readOf(content))
  const header = (await store.call('files.get', { ns: 'workspace', path: '/media/big.bin' })) as {
    sha256: string | null
    inline: string | null
    size: number
  }
  assert.equal(header.sha256, sha(big))
  assert.equal(header.inline, null)
  assert.equal(header.size, big.length)
  // The largest an inline entry may be stays inline.
  const edge = (await store.call('files.get', { ns: 'workspace', path: '/media/edge.bin' })) as {
    sha256: string | null
  }
  assert.equal(edge.sha256, null)
  const out = await exportBackup(store)
  const back = out.content.files!.find((f) => f.path === '/media/big.bin')!
  assert.deepEqual(back.bytes, big)
})

test('a key of an older store is put back as it was: stored as its encoding, written as itself', async () => {
  const lesson = {
    name: 'tab\there',
    description: 'A name with a tab.',
    content: 'Text.',
    origin: { kind: 'learned', at: 1, revision: 1 },
  }
  const fact = {
    id: 'f\n1',
    text: 'A fact whose id has a line feed.',
    at: 1,
    by: 'person' as const,
  }
  const file = {
    path: '/notes/100%.md',
    mimeType: 'text/markdown',
    text: true,
    updatedAt: 1,
    bytes: new TextEncoder().encode('Per cent.'),
  }
  const store = createMemoryBackend()
  await importBackup(store, readOf({ lessons: [lesson], facts: [fact], files: [file] }))
  // A `%` is part of the encoding, so a key that has one is stored as its encoding too.
  const fileRow = (await store.call('files.get', {
    ns: 'workspace',
    path: '/notes/100%25.md',
  })) as { legacyKey: string | null } | null
  assert.equal(fileRow?.legacyKey, '/notes/100%.md')
  // The id is the encoding, and the row says what it was.
  const row = (await store.call('lessons.get', { id: legacyId(lesson.name) })) as {
    id: string
    legacyKey: string | null
  }
  assert.equal(row.id, 'tab%09here')
  assert.equal(row.legacyKey, 'tab\there')
  const factRow = (await store.call('memory.get', { id: legacyId(fact.id) })) as {
    legacyKey: string | null
  }
  assert.equal(factRow.legacyKey, 'f\n1')
  // The backup holds the original key: what it names is what the app has always called it.
  const out = await exportBackup(store)
  assert.deepEqual(out.skipped, [])
  assert.deepEqual(out.content.lessons, [lesson])
  assert.deepEqual(out.content.facts, [fact])
  assert.deepEqual(
    out.content.files!.map((f) => f.path),
    [file.path],
  )
  // And a second restore finds the ones that are there (no second copy under the encoding of
  // its encoding).
  const report = await importBackup(store, readOf({ lessons: [lesson], files: [file] }))
  assert.deepEqual(report.lessons, { added: 0, kept: 1 })
  assert.deepEqual(report.files, { added: 0, renamed: 0, same: 1 })
})

test('what a backup cannot hold is told, never dropped silently', async () => {
  const store = createMemoryBackend()
  await store.call('chats.put', { id: 'ok', title: 'Fine', createdAt: 1, contentAt: 1 })
  await store.call('chats.put', { id: 'odd', title: 'Odd', createdAt: 1, contentAt: 2 })
  await store.call('messages.put', {
    chatId: 'odd',
    msgId: 'm1',
    ord: 1,
    json: { id: 'm1', role: 'tool', content: 'x' },
    contentAt: 2,
  })
  // A chat of an older store whose key is not one a backup names (a control character).
  await store.call('chats.put', {
    id: legacyId('with\tab'),
    legacyKey: 'with\tab',
    title: 'Old',
    createdAt: 1,
    contentAt: 3,
  })
  // A chat whose message has such a key: the id of a message in a backup has no control
  // character, so the backup holds the store's id and the original beside it - the chat is not
  // left out, and the original is not lost.
  await store.call('chats.put', { id: 'old-message', title: 'Old', createdAt: 1, contentAt: 4 })
  await store.call('messages.put', {
    chatId: 'old-message',
    msgId: legacyId('m\t1'),
    legacyKey: 'm\t1',
    ord: 1,
    json: { id: 'm%091', role: 'user', content: 'x' },
    contentAt: 4,
  })
  await store.call('skills.put', { id: 'broken', json: { name: 'broken' } })
  await store.call('skills.put', {
    id: 'other-name',
    json: { name: 'x', description: '', content: '', files: [] },
  })
  await store.call('files.put', {
    ns: 'workspace',
    path: '/bad/utf8',
    mime: 'text/plain',
    encoding: 'utf8',
    inline: Buffer.from([0xff, 0xfe]).toString('base64'),
  })
  await store.call('files.put', {
    ns: 'workspace',
    path: legacyId('/with\nline'),
    legacyKey: '/with\nline',
    mime: 'text/plain',
    encoding: 'utf8',
    inline: Buffer.from('x').toString('base64'),
  })
  await store.call('files.put', {
    ns: 'workspace',
    path: '/good.txt',
    mime: null,
    encoding: 'utf8',
    inline: Buffer.from('fine').toString('base64'),
  })
  const out = await exportBackup(store)
  assert.deepEqual(
    out.content.chats!.map((c) => c.id),
    ['old-message', 'ok'],
  )
  assert.deepEqual(out.content.chats![0]!.legacyKeys, { [legacyId('m\t1')]: 'm\t1' })
  assert.equal(out.content.chats![0]!.messages[0]!.id, legacyId('m\t1'))
  assert.deepEqual(out.skipped.map((s) => [s.part, s.key]).sort(), [
    ['chats', 'odd'],
    ['chats', 'with\tab'],
    ['files', '/bad/utf8'],
    ['files', '/with\nline'],
    ['skills', 'broken'],
    ['skills', 'other-name'],
  ])
  // A file without a type is `application/octet-stream`, and what is skipped is not in the backup.
  assert.deepEqual(
    out.content.files!.map((f) => [f.path, f.mimeType]),
    [['/good.txt', 'application/octet-stream']],
  )
  // What is left is a backup that reads whole.
  const zip = writeBackup(out.content, {
    app: { name: 'web', version: SAMPLE_APP_VERSION },
    id: SAMPLE_ID,
    created: SAMPLE_CREATED,
  })
  assert.deepEqual(backupOutcome(zip), { left: [] })
  const back = readBackup(zip).files
  assert.ok(back?.ok)
  assert.deepEqual(
    back.value.map((f) => f.path),
    ['/good.txt'],
  )
})

test('a part that was left out is not written, and the report says so; owners do not see each other', async () => {
  // The skills are broken in this archive (the same one the damaged fixtures have).
  const damaged = readBackup(fixture('damaged/skill-without-content.zip'))
  assert.equal(damaged.skills!.ok, false)
  const store = createMemoryBackend()
  const report = await importBackup(store, damaged, { owner: 'alice' })
  assert.deepEqual(report.leftOut, ['skills'])
  assert.equal(report.skills, undefined)
  assert.deepEqual(report.chats, { added: 2, updated: 0, kept: 0 })
  assert.equal(
    ((await store.call('skills.list', { owner: 'alice' })) as { items: unknown[] }).items.length,
    0,
  )
  // Alice's chats are hers.
  assert.equal(
    ((await store.call('chats.list', { owner: 'alice' })) as { items: unknown[] }).items.length,
    2,
  )
  assert.equal(((await store.call('chats.list', {})) as { items: unknown[] }).items.length, 0)
  assert.equal((await exportBackup(store)).content.chats, undefined)
  assert.equal((await exportBackup(store, { owner: 'alice' })).content.chats!.length, 2)
})

test('an old backup with ids of its own kind goes into a store, keeps the originals on the rows, and comes out whole', async () => {
  const read = readBackup(fixture('legacy/web-message-ids-with-control-characters.zip'), {
    app: 'web',
  })
  assert.ok(read.chats?.ok)
  const store = createMemoryBackend()
  const report = await importBackup(store, read)
  assert.deepEqual(report.chats, { added: 2, updated: 0, kept: 0 })
  // The one message whose id was made different (it met `a%09b`) keeps no original on its row: the
  // row's key is what its id is the encoding of. It is said.
  assert.deepEqual(report.skipped, [
    {
      part: 'chats',
      key: 'chat-web-0002',
      why: "the original key of the message a%09b~2 is not kept on its row: its id was made different from another message's",
    },
  ])
  // The rows: the encoding is the id, the key the old store had is the row's `legacyKey`.
  const rows = (await store.call('messages.list', { chatId: 'chat-web-0001' })) as {
    items: { msgId: string; legacyKey: string | null; json: { id: string; content: string } }[]
  }
  assert.deepEqual(
    rows.items.map((m) => [m.msgId, m.legacyKey, m.json.id]),
    [
      ['a%09b', 'a\tb', 'a%09b'],
      ['%', '', '%'],
      ['line%0Afeed', 'line\nfeed', 'line%0Afeed'],
      ['cr%0Did', 'cr\rid', 'cr%0Did'],
      ['p%q', null, 'p%q'],
    ],
  )
  assert.deepEqual(
    rows.items.map((m) => m.json.content),
    [
      'Tab.',
      'Nothing.',
      'Line feed.',
      'Carriage return.',
      'A percent sign is not a control character.',
    ],
  )
  // Out again: the same chats, nothing skipped, and the shared format takes them.
  const out = await exportBackup(store)
  assert.deepEqual(out.skipped, [])
  const [first, second] = read.chats.value
  assert.deepEqual(
    byKey(out.content.chats, (c) => c.id),
    [first, { ...second!, legacyKeys: undefined }].map((c) => JSON.parse(JSON.stringify(c))),
  )
  const zip = writeBackup(out.content, {
    app: { name: 'web', version: SAMPLE_APP_VERSION },
    id: SAMPLE_ID,
    created: SAMPLE_CREATED,
  })
  const again = createMemoryBackend()
  await importBackup(again, readBackup(zip, { app: 'web' }))
  const keys = (await again.call('messages.list', { chatId: 'chat-web-0001' })) as {
    items: { legacyKey: string | null }[]
  }
  assert.deepEqual(
    keys.items.map((m) => m.legacyKey),
    ['a\tb', '', 'line\nfeed', 'cr\rid', null],
  )
  // A second restore of the same backup finds everything there.
  const again2 = await importBackup(store, read)
  assert.deepEqual(again2.chats, { added: 0, updated: 0, kept: 2 })
  // A newer one replaces the chat and the originals stay on the rows that stay.
  const newer = structuredClone(read.chats.value)
  newer[0]!.contentAt += 1000
  newer[0]!.messages.pop()
  const third = await importBackup(store, { ...read, chats: { ok: true, value: newer } })
  assert.deepEqual(third.chats, { added: 0, updated: 1, kept: 1 })
  const after = (await store.call('messages.list', { chatId: 'chat-web-0001' })) as {
    items: { legacyKey: string | null }[]
  }
  assert.deepEqual(
    after.items.map((m) => m.legacyKey),
    ['a\tb', '', 'line\nfeed', 'cr\rid'],
  )
})

test('the ids made for the messages of a Flutter chat are the ones the store keeps, restore after restore', async () => {
  const read = readBackup(fixture('legacy/flutter-messages-without-ids.zip'), { app: 'flutter' })
  const store = createMemoryBackend()
  assert.deepEqual((await importBackup(store, read)).chats, { added: 1, updated: 0, kept: 0 })
  assert.deepEqual(
    (await messages(store, 'chat-fl-0001')).map((m) => m.msgId),
    [
      'legacy-e3ypxbksrvjky7gruhihvme7vque6i5dc7u5lc4lqxisl43wdifa',
      'm2',
      'legacy-fyfzzh6ctm6pxtdtfn2n4udcqwz66ekaobr4dyxeeri5ds4kedqa',
    ],
  )
  // The same archive read again makes the same ids: a newer copy of it replaces without a duplicate.
  const again = readBackup(fixture('legacy/flutter-messages-without-ids.zip'), { app: 'flutter' })
  assert.ok(again.chats?.ok)
  again.chats.value[0]!.contentAt += 1
  assert.deepEqual((await importBackup(store, again)).chats, { added: 0, updated: 1, kept: 0 })
  assert.equal((await messages(store, 'chat-fl-0001')).length, 3)
})

test('a backup of the shared format with a rule named by the tool only is not written', () => {
  const content = sampleContent('web')
  const bad = structuredClone(content.mcp!)
  bad[0]!.toolPermissions = { show: 'allow' }
  assert.throws(
    () =>
      writeBackup(
        { mcp: bad },
        {
          app: { name: 'web', version: SAMPLE_APP_VERSION },
          id: SAMPLE_ID,
          created: SAMPLE_CREATED,
        },
      ),
    (err: unknown) => (err as { code?: string }).code === 'invalid',
  )
})

// ---- the byte store: what `blobs.begin` answers is what is done

// A backend that records its calls and, where told, refuses some.
const spy = (
  store: IStorageBackend,
  refuse: (op: string, args: Record<string, unknown>) => Error | undefined = () => undefined,
): { backend: IStorageBackend; calls: { op: string; args: Record<string, unknown> }[] } => {
  const calls: { op: string; args: Record<string, unknown> }[] = []
  return {
    calls,
    backend: {
      name: store.name,
      call: async (op, args) => {
        calls.push({ op, args })
        const why = refuse(op, args)
        if (why) throw why
        return store.call(op, args)
      },
    },
  }
}
const PART = 512 * 1024
// Three parts of the upload: two full ones and a short one.
const BIG = Uint8Array.from({ length: PART * 2 + 100 }, (_, i) => (i * 13 + (i >> 9)) & 0xff)
const bigFile = (path: string, bytes = BIG): NonNullable<IBackupContent['files']>[number] => ({
  path,
  mimeType: 'application/octet-stream',
  text: false,
  updatedAt: 1,
  bytes,
})
const of = (calls: { op: string; args: Record<string, unknown> }[], op: string): unknown[] =>
  calls.filter((c) => c.op === op).map((c) => c.args.index ?? c.args.sha256 ?? c.args.path)
const fileBytes = async (store: IStorageBackend, path: string): Promise<Uint8Array | undefined> =>
  (await exportBackup(store)).content.files?.find((f) => f.path === path)?.bytes

test('two paths with the same large bytes: the second finds the blob complete and only names it', async () => {
  const store = createMemoryBackend()
  const { backend, calls } = spy(store)
  const report = await importBackup(
    backend,
    readOf({ files: [bigFile('/a/one.bin'), bigFile('/b/two.bin')] }),
  )
  assert.deepEqual(report.files, { added: 2, renamed: 0, same: 0 })
  assert.deepEqual(report.skipped, [])
  // Sent once: three parts and one commit; the second path went straight to `files.put`.
  assert.deepEqual(of(calls, 'blobs.putPart'), [0, 1, 2])
  assert.equal(of(calls, 'blobs.commit').length, 1)
  assert.equal(of(calls, 'blobs.begin').length, 2)
  assert.equal(of(calls, 'files.put').length, 2)
  assert.deepEqual(await fileBytes(store, '/a/one.bin'), BIG)
  assert.deepEqual(await fileBytes(store, '/b/two.bin'), BIG)
})

test('a store that already holds the bytes (from another file) is sent nothing', async () => {
  const store = createMemoryBackend()
  await importBackup(store, readOf({ files: [bigFile('/seed/first.bin')] }))
  const { backend, calls } = spy(store)
  const report = await importBackup(backend, readOf({ files: [bigFile('/new/second.bin')] }))
  assert.deepEqual(report.files, { added: 1, renamed: 0, same: 0 })
  assert.deepEqual(report.skipped, [])
  assert.deepEqual(of(calls, 'blobs.putPart'), [])
  assert.deepEqual(of(calls, 'blobs.commit'), [])
  assert.deepEqual(await fileBytes(store, '/new/second.bin'), BIG)
  // The same path and the same bytes is "the same", as before.
  const again = await importBackup(store, readOf({ files: [bigFile('/new/second.bin')] }))
  assert.deepEqual(again.files, { added: 0, renamed: 0, same: 1 })
})

test('an upload that stopped goes on from the parts the store has', async () => {
  const store = createMemoryBackend()
  const hash = sha(BIG)
  await store.call('blobs.begin', { sha256: hash, size: BIG.length })
  await store.call('blobs.putPart', {
    sha256: hash,
    index: 0,
    data: Buffer.from(BIG.subarray(0, PART)).toString('base64'),
  })
  const { backend, calls } = spy(store)
  const report = await importBackup(backend, readOf({ files: [bigFile('/media/resumed.bin')] }))
  assert.deepEqual(report.skipped, [])
  assert.deepEqual(report.files, { added: 1, renamed: 0, same: 0 })
  assert.deepEqual(of(calls, 'blobs.putPart'), [1, 2], 'part 0 is not sent again')
  assert.deepEqual(await fileBytes(store, '/media/resumed.bin'), BIG)
})

test('parts another uploader left that do not fit are replaced: the set is sent whole', async () => {
  const store = createMemoryBackend()
  const hash = sha(BIG)
  await store.call('blobs.begin', { sha256: hash, size: BIG.length })
  // Part 0 of another size: the commit finds out, the parts are written again from 0.
  await store.call('blobs.putPart', {
    sha256: hash,
    index: 0,
    data: Buffer.from(new Uint8Array(10)).toString('base64'),
  })
  const { backend, calls } = spy(store)
  const report = await importBackup(backend, readOf({ files: [bigFile('/media/mended.bin')] }))
  assert.deepEqual(report.skipped, [])
  assert.deepEqual(of(calls, 'blobs.putPart'), [1, 2, 0, 1, 2])
  assert.equal(of(calls, 'blobs.commit').length, 2)
  assert.deepEqual(await fileBytes(store, '/media/mended.bin'), BIG)
})

test('a resumed upload that fails for another reason than a mismatch is not sent again from 0', async () => {
  const store = createMemoryBackend()
  const hash = sha(BIG)
  await store.call('blobs.begin', { sha256: hash, size: BIG.length })
  await store.call('blobs.putPart', {
    sha256: hash,
    index: 0,
    data: Buffer.from(BIG.subarray(0, PART)).toString('base64'),
  })
  const { backend, calls } = spy(store, (op, a) =>
    op === 'blobs.putPart' && a.index === 2
      ? new StorageError('crashed', 'the store crashed')
      : undefined,
  )
  const report = await importBackup(backend, readOf({ files: [bigFile('/media/failing.bin')] }))
  // Parts 1 and 2 were tried once each; nothing started again from 0, nothing was committed, and
  // the file is said not to be restored.
  assert.deepEqual(of(calls, 'blobs.putPart'), [1, 2])
  assert.deepEqual(of(calls, 'blobs.commit'), [])
  assert.deepEqual(report.files, { added: 0, renamed: 0, same: 0 })
  assert.deepEqual(
    report.skipped.map((s) => ('why' in s ? [s.part, s.key, s.why.split(':')[0]] : [])),
    [['files', '/media/failing.bin', 'crashed']],
  )
})

test('bytes another uploader completes after `blobs.begin` are stored all the same', async () => {
  const hash = sha(BIG)
  // Before the first part of this upload, and between two of them.
  for (const at of [0, 1]) {
    const store = createMemoryBackend()
    let beaten = false
    const { backend, calls } = spy({
      name: store.name,
      call: async (op, a) => {
        if (!beaten && op === 'blobs.putPart' && a.index === at) {
          beaten = true
          for (let i = 0; i * PART < BIG.length; i += 1)
            await store.call('blobs.putPart', {
              sha256: hash,
              index: i,
              data: Buffer.from(BIG.subarray(i * PART, (i + 1) * PART)).toString('base64'),
            })
          await store.call('blobs.commit', { sha256: hash })
        }
        return store.call(op, a)
      },
    })
    const report = await importBackup(backend, readOf({ files: [bigFile('/media/raced.bin')] }))
    assert.deepEqual(report.skipped, [])
    assert.deepEqual(report.files, { added: 1, renamed: 0, same: 0 })
    assert.equal(of(calls, 'blobs.has').length, 1, 'the store was asked whether it has them')
    assert.deepEqual(await fileBytes(store, '/media/raced.bin'), BIG)
  }
})

test('a part refused while the bytes are not complete is still a failure', async () => {
  const { backend } = spy(createMemoryBackend(), (op, a) =>
    op === 'blobs.putPart' && a.index === 1
      ? new StorageError('invalid_argument', 'no such part')
      : undefined,
  )
  const report = await importBackup(backend, readOf({ files: [bigFile('/media/refused.bin')] }))
  assert.deepEqual(report.files, { added: 0, renamed: 0, same: 0 })
  assert.deepEqual(report.skipped, [
    { part: 'files', key: '/media/refused.bin', why: 'invalid_argument: no such part' },
  ])
})

// ---- a restore never stops halfway

test('what the store refuses is said, and the rest of the part and the other parts go on', async () => {
  const content = sampleContent('web')
  const store = createMemoryBackend()
  const failing = (op: string, a: Record<string, unknown>): Error | undefined => {
    if (op === 'messages.saveChat' && a.id === 'chat-0001')
      return new StorageError('invalid_argument', 'no such chat for you')
    if (op === 'skills.put' && a.id === 'trip-planner') return new Error('the disk is full')
    if (op === 'lessons.put') return new StorageError('crashed', 'the store crashed')
    if (op === 'memory.put' && a.id === 'f0001') return new StorageError('invalid_argument', 'no')
    if (op === 'files.put' && a.path === '/notes/lisbon.md')
      return new StorageError('invalid_argument', 'not that one')
    return undefined
  }
  const { backend } = spy(store, failing)
  const report = await importBackup(backend, readOf(content))
  assert.deepEqual(report.skipped, [
    { part: 'chats', key: 'chat-0001', why: 'invalid_argument: no such chat for you' },
    { part: 'skills', key: 'trip-planner', why: 'the disk is full' },
    { part: 'lessons', key: 'csv-dates', why: 'crashed: the store crashed' },
    { part: 'facts', key: 'f0001', why: 'invalid_argument: no' },
    { part: 'files', key: '/notes/lisbon.md', why: 'invalid_argument: not that one' },
  ])
  // Everything else was restored, the sections handed on as they are.
  assert.deepEqual(report.chats, { added: 1, updated: 0, kept: 0 })
  assert.deepEqual(report.skills, { added: 1, replaced: 0, kept: 0 })
  assert.deepEqual(report.lessons, { added: 0, kept: 0 })
  assert.deepEqual(report.facts, { added: 1, kept: 0 })
  assert.deepEqual(report.files, { added: 2, renamed: 0, same: 0 })
  assert.ok(report.sections.settings && report.sections.models && report.sections.mcp)
  assert.deepEqual(
    (await exportBackup(store)).content.chats!.map((c) => c.id),
    ['chat-0002'],
  )
  assert.deepEqual((await exportBackup(store)).content.files!.map((f) => f.path).sort(), [
    '/media/dot.png',
    '/notes/café.md',
  ])
})

test('a message key that cannot be written on its row says so, and the chat stays restored', async () => {
  const read = readBackup(fixture('legacy/web-message-ids-with-control-characters.zip'), {
    app: 'web',
  })
  const store = createMemoryBackend()
  const { backend } = spy(store, (op) =>
    op === 'messages.put' ? new StorageError('crashed', 'gone') : undefined,
  )
  const report = await importBackup(backend, read)
  assert.deepEqual(report.chats, { added: 2, updated: 0, kept: 0 })
  assert.ok(
    report.skipped.some(
      (s) =>
        'why' in s &&
        s.key === 'chat-web-0001' &&
        s.why === 'restored, but the original key of a message could not be written: crashed: gone',
    ),
  )
  assert.equal((await messages(store, 'chat-web-0001')).length, 5)
})

// ---- one message id twice, on the way out

test('two messages that come to one id are both exported: the later one is <id>~2, and it is said', async () => {
  const store = createMemoryBackend()
  await store.call('chats.put', { id: 'c', title: 't', createdAt: 1, contentAt: 2 })
  // An id the app made (`50%`), and a message of an older store whose key was `50%`.
  await store.call('messages.put', {
    chatId: 'c',
    msgId: '50%',
    ord: 1,
    json: { id: '50%', role: 'user', content: 'first' },
    contentAt: 2,
  })
  await store.call('messages.put', {
    chatId: 'c',
    msgId: legacyId('50%'),
    ord: 2,
    json: { id: legacyId('50%'), role: 'assistant', content: 'second' },
    contentAt: 2,
    legacyKey: '50%',
  })
  const out = await exportBackup(store)
  assert.deepEqual(out.skipped, [])
  assert.deepEqual(out.notes, ['message_id_repeated:c'])
  const chat = out.content.chats![0]!
  assert.deepEqual(
    chat.messages.map((m) => [m.id, m.content]),
    [
      ['50%', 'first'],
      ['50%~2', 'second'],
    ],
  )
  // It is a backup the writer takes, and it comes back whole.
  const read = readOf(out.content)
  assert.deepEqual(read.notes, [])
  const again = createMemoryBackend()
  await importBackup(again, read)
  assert.deepEqual(
    (await messages(again, 'c')).map((m) => m.msgId),
    ['50%', '50%~2'],
  )
})

test("a message that came to another message's id and has an original key keeps it under the id it was given", async () => {
  const store = createMemoryBackend()
  await store.call('chats.put', { id: 'c', title: 't', createdAt: 1, contentAt: 2 })
  // A message of an older store whose key was the text `a%09b` (a row under its encoding), and a
  // message of an older store whose key had a tab: the encoding of that key is the first one's key.
  await store.call('messages.put', {
    chatId: 'c',
    msgId: legacyId('a%09b'),
    ord: 1,
    json: { id: legacyId('a%09b'), role: 'user', content: 'first' },
    contentAt: 2,
    legacyKey: 'a%09b',
  })
  await store.call('messages.put', {
    chatId: 'c',
    msgId: legacyId('a\tb'),
    ord: 2,
    json: { id: legacyId('a\tb'), role: 'assistant', content: 'second' },
    contentAt: 2,
    legacyKey: 'a\tb',
  })
  const out = await exportBackup(store)
  assert.deepEqual(out.skipped, [])
  const chat = out.content.chats![0]!
  assert.deepEqual(
    chat.messages.map((m) => m.id),
    ['a%09b', 'a%09b~2'],
  )
  assert.deepEqual(chat.legacyKeys, { 'a%09b~2': 'a\tb' })
  // The writer takes it (the pairing of the key and the id is checked there) and it reads back whole.
  const read = readOf(out.content)
  assert.ok(read.chats?.ok)
  assert.deepEqual(read.chats.value[0]!.legacyKeys, { 'a%09b~2': 'a\tb' })
})

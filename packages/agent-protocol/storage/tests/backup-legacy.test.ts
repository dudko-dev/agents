// Reading a backup loses nothing the old app's own reader took (README "Backup"): a message
// without an id, a message id with a tab in it, a rule named by the tool, a name that is not in
// normal form - and, in any format, a message id a chat has twice. Each leniency has its archive
// (fixtures/backup/legacy), its test, and a mutant of the reader without it (`LegacyFault`) that
// the test catches. The shared format stays strict about the rest of it (a control character in an
// id, a rule by the tool, a name not in normal form): its own damaged archives are in
// backup.test.ts.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  BackupError,
  LEGACY_FAULTS,
  base32,
  breaksIdRules,
  generatedMessageId,
  readBackup,
  uniqueMessageIds,
  writeBackup,
  type IBackupChat,
  type Part,
} from '../reference/backup.ts'
import { listZip, readZip } from '../reference/zip.ts'
import { backupOutcome } from '../src/backup-outcome.ts'
import {
  SAMPLE_APP_VERSION,
  SAMPLE_CREATED,
  SAMPLE_ID,
  sampleContent,
} from '../src/backup-sample.ts'
import { BACKUP_LIMITS } from '../src/backup-spec.ts'
import { legacyId } from '../src/contract.ts'
import { LEGACY_CASES, LONG_ID } from '../src/legacy-cases.ts'
import { FIXTURES_DIR } from '../src/paths.ts'
import type { IIndexFile } from '../scripts/backup-fixtures.ts'

const DIR = join(FIXTURES_DIR, 'backup')
const index = JSON.parse(readFileSync(join(DIR, 'index.json'), 'utf8')) as IIndexFile
const bytesOf = (file: string): Uint8Array => new Uint8Array(readFileSync(join(DIR, file)))
const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const fixture = (name: string): Uint8Array => bytesOf(`legacy/${name}.zip`)
const value = <T>(p: Part<T> | undefined): T => {
  assert.ok(p?.ok, 'the part is read')
  return p.value
}
const chatOf = (zip: Uint8Array, app: 'web' | 'flutter', id: string): IBackupChat => {
  const chat = value(readBackup(zip, { app }).chats).find((c) => c.id === id)
  assert.ok(chat, `chat ${id}`)
  return chat
}
const ids = (chat: IBackupChat): string[] => chat.messages.map((m) => String(m.id))

// ---- every case: its archive, its answer, and the mutant without the leniency

test('every leniency of the reader has an archive, and every archive a leniency', () => {
  assert.deepEqual([...new Set(LEGACY_CASES.map((c) => c.fault))].sort(), [...LEGACY_FAULTS].sort())
  assert.equal(new Set(LEGACY_CASES.map((c) => c.name)).size, LEGACY_CASES.length)
})

for (const c of LEGACY_CASES) {
  test(`legacy: ${c.name} - ${c.note}`, () => {
    const entry = index.archives.find((a) => a.file === `legacy/${c.name}.zip`)
    assert.ok(entry, 'the archive is in the index')
    const committed = bytesOf(entry.file)
    assert.equal(sha(committed), entry.sha256)
    assert.deepEqual(entry.expect, c.expect)
    for (const zip of [committed, c.build()]) {
      const o = backupOutcome(zip, { app: c.app })
      assert.deepEqual(o, c.expect === 'read' ? { left: [] } : c.expect)
    }
    // The mutant: the same archive, without the leniency, answers otherwise.
    const mutant = backupOutcome(committed, { app: c.app, faults: [c.fault] })
    assert.notDeepEqual(
      mutant,
      backupOutcome(committed, { app: c.app }),
      `${c.fault} is what reads it`,
    )
    assert.ok(
      'left' in mutant ? mutant.left.length > 0 : mutant.error !== 'crash',
      'the mutant loses what the reader keeps, and does not fall over',
    )
  })
}

// ---- a message without an id (the Flutter format)

test('a message of a Flutter chat without an id gets one that is the same every time', () => {
  const zip = fixture('flutter-messages-without-ids')
  const r = readBackup(zip, { app: 'flutter' })
  const chat = chatOf(zip, 'flutter', 'chat-fl-0001')
  // Worked out apart from the reader: `legacy-` + lower-case base32 of SHA-256 of "<chat>\n<index>"
  // (Python: base64.b32encode(hashlib.sha256(b"chat-fl-0001\n0").digest())).
  assert.deepEqual(ids(chat), [
    'legacy-e3ypxbksrvjky7gruhihvme7vque6i5dc7u5lc4lqxisl43wdifa',
    'm2',
    'legacy-fyfzzh6ctm6pxtdtfn2n4udcqwz66ekaobr4dyxeeri5ds4kedqa',
  ])
  assert.deepEqual(r.notes, ['message_id_generated:chat-fl-0001'])
  // The message is whole: only its id was made.
  assert.deepEqual(chat.messages[0], {
    id: ids(chat)[0],
    role: 'user',
    content: 'Plan two days in Lisbon.',
    pending: false,
  })
  assert.equal(chat.legacyKeys, undefined)
  assert.deepEqual(
    ids(chatOf(fixture('flutter-messages-without-ids'), 'flutter', 'chat-fl-0001')),
    ids(chat),
  )
})

test('the made id is a function of the chat and the place, and is an id', () => {
  assert.equal(
    generatedMessageId('chat-fl-0001', 0),
    'legacy-e3ypxbksrvjky7gruhihvme7vque6i5dc7u5lc4lqxisl43wdifa',
  )
  assert.notEqual(generatedMessageId('chat-fl-0001', 0), generatedMessageId('chat-fl-0001', 1))
  assert.notEqual(generatedMessageId('chat-fl-0001', 0), generatedMessageId('chat-fl-0002', 0))
  assert.equal(generatedMessageId('a', 0).length, 'legacy-'.length + 52)
  assert.equal(breaksIdRules(generatedMessageId('a', 0)), false)
  // RFC 4648 base32 (lower case, no padding): the vectors of the RFC.
  const text = (s: string): Uint8Array => new TextEncoder().encode(s)
  assert.deepEqual(
    ['', 'f', 'fo', 'foo', 'foob', 'fooba', 'foobar'].map((s) => base32(text(s))),
    ['', 'my', 'mzxq', 'mzxw6', 'mzxw6yq', 'mzxw6ytb', 'mzxw6ytboi'],
  )
})

test('a message id a chat has twice: every message is kept, the later ones take <id>~<k>', () => {
  const zip = fixture('flutter-message-id-used-twice')
  const chat = chatOf(zip, 'flutter', 'chat-fl-0002')
  assert.deepEqual(ids(chat), ['m1', 'm1~2', 'm1~3'])
  assert.deepEqual(
    chat.messages.map((m) => m.content),
    ['One.', 'Two.', 'Three.'],
  )
  assert.deepEqual(readBackup(zip, { app: 'flutter' }).notes, ['message_id_repeated:chat-fl-0002'])
})

test('the ids of a chat are made different the same way every time, and only where they repeat', () => {
  const same = (ids: string[], want: string[]): void =>
    assert.deepEqual(uniqueMessageIds(ids), want, ids.join(' '))
  same([], [])
  same(['a', 'b', 'c'], ['a', 'b', 'c'])
  same(['a', 'a'], ['a', 'a~2'])
  same(['a', 'a', 'a'], ['a', 'a~2', 'a~3'])
  // A name another message has as its own is not taken (the later `a` finds the first one free).
  same(['a', 'a', 'a~2', 'a'], ['a', 'a~3', 'a~2', 'a~4'])
  same(['a~2', 'a', 'a'], ['a~2', 'a', 'a~3'])
  // The same for an id that is itself a made-looking name: `a~2` has `a~2~2` as its own, so its
  // repeat is `a~2~3`.
  same(['a', 'a', 'a~2~2', 'a~2', 'a~2'], ['a', 'a~3', 'a~2~2', 'a~2', 'a~2~3'])
  // The first one of an id keeps it, wherever it is; the ids as written are not changed otherwise.
  same(['b', 'a', 'b', 'a'], ['b', 'a', 'b~2', 'a~2'])
  // 1024 characters is the longest an id is: the id is cut to make room for the suffix, by
  // characters (the first one of this id is two UTF-16 units).
  const out = uniqueMessageIds([LONG_ID, LONG_ID, LONG_ID])
  assert.equal(out[0], LONG_ID)
  assert.equal(out[1], `\u{1f600}${'b'.repeat(1021)}~2`)
  assert.equal(out[2], `\u{1f600}${'b'.repeat(1021)}~3`)
  assert.equal([...out[1]!].length, 1024)
  assert.equal(new Set(out).size, 3)
  // The length is counted in characters, not in UTF-16 units: 1022 of two units each plus `~2` is
  // 1024 characters, so nothing is cut; one more, and the id loses its last character.
  const wide = '\u{1f600}'.repeat(1022)
  same([wide, wide, wide], [wide, `${wide}~2`, `${wide}~3`])
  assert.equal([...`${wide}~2`].length, 1024)
  const wider = '\u{1f600}'.repeat(1023)
  same([wider, wider], [wider, `${'\u{1f600}'.repeat(1022)}~2`])
})

test('a chat of the shared format that has an id twice is read whole, as an old one is', () => {
  const zip = fixture('shared-message-ids-repeated')
  const r = readBackup(zip, { app: 'web' })
  const first = chatOf(zip, 'web', 'chat-sh-0001')
  assert.deepEqual(ids(first), ['a', 'a~3', 'a~2', 'a~4'])
  assert.deepEqual(
    first.messages.map((m) => m.content),
    [
      'Message 1 of chat-sh-0001.',
      'Message 2 of chat-sh-0001.',
      'Message 3 of chat-sh-0001.',
      'Message 4 of chat-sh-0001.',
    ],
  )
  const second = chatOf(zip, 'web', 'chat-sh-0002')
  assert.deepEqual(ids(second), [LONG_ID, `\u{1f600}${'b'.repeat(1021)}~2`])
  assert.deepEqual(r.notes, [
    'message_id_repeated:chat-sh-0001',
    'message_id_repeated:chat-sh-0002',
  ])
  assert.equal(first.legacyKeys, undefined)
  // The made ids are plain ids: what is read is written and read again as it is.
  const again = writeBackup(
    { chats: value(r.chats) },
    { app: { name: 'web', version: SAMPLE_APP_VERSION }, id: SAMPLE_ID, created: SAMPLE_CREATED },
  )
  const back = readBackup(again, { app: 'web' })
  assert.deepEqual(back.notes, [])
  assert.deepEqual(value(back.chats), value(r.chats))
})

test('the writer does not take an id twice in a chat (the exporter makes them different first)', () => {
  const chat = value(readBackup(fixture('shared-message-ids-repeated'), { app: 'web' }).chats)[0]!
  const twice = JSON.parse(JSON.stringify(chat)) as IBackupChat
  twice.messages[1]!.id = String(twice.messages[0]!.id)
  assert.throws(
    () =>
      writeBackup(
        { chats: [twice] },
        {
          app: { name: 'web', version: SAMPLE_APP_VERSION },
          id: SAMPLE_ID,
          created: SAMPLE_CREATED,
        },
      ),
    (err: unknown) => err instanceof BackupError && err.code === 'invalid',
  )
})

// ---- a message id with a control character, or nothing (both formats)

test('a message id the old formats took is kept: its id is the encoding and the original is kept', () => {
  const zip = fixture('web-message-ids-with-control-characters')
  const r = readBackup(zip, { app: 'web' })
  const chat = chatOf(zip, 'web', 'chat-web-0001')
  assert.deepEqual(ids(chat), ['a%09b', '%', 'line%0Afeed', 'cr%0Did', 'p%q'])
  assert.deepEqual(chat.legacyKeys, {
    'a%09b': 'a\tb',
    '%': '',
    'line%0Afeed': 'line\nfeed',
    'cr%0Did': 'cr\rid',
  })
  // The ids are what `legacyId` makes of the originals, and none has a control character.
  for (const [id, original] of Object.entries(chat.legacyKeys!)) {
    assert.equal(legacyId(original), id)
    assert.equal(breaksIdRules(id), false)
  }
  // A percent sign is no control character: that id is as it was, with no original beside it.
  assert.equal('p%q' in chat.legacyKeys!, false)
  assert.equal(chat.messages[0]!.content, 'Tab.')
  assert.ok(r.notes.includes('message_id_mapped:chat-web-0001'))
  assert.equal(r.notes.includes('message_id_repeated:chat-web-0001'), false)
})

test('an id that meets another once mapped is made different, and its original is kept', () => {
  const zip = fixture('web-message-ids-with-control-characters')
  const chat = chatOf(zip, 'web', 'chat-web-0002')
  // "a%09b" is a good id as it is, and it is what "a<tab>b" would be: the second message is
  // `a%09b~2`, and the original key stays with it.
  assert.deepEqual(ids(chat), ['a%09b', 'a%09b~2'])
  assert.deepEqual(chat.legacyKeys, { 'a%09b~2': 'a\tb' })
  assert.deepEqual(
    chat.messages.map((m) => m.content),
    ['Plain.', 'Tab.'],
  )
  assert.deepEqual(readBackup(zip, { app: 'web' }).notes, [
    'message_id_mapped:chat-web-0001',
    'message_id_mapped:chat-web-0002',
    'message_id_repeated:chat-web-0002',
  ])
})

test('the shared format keeps its ids strict and carries the originals: written, read, the same', () => {
  const zip = fixture('web-message-ids-with-control-characters')
  const read = readBackup(zip, { app: 'web' })
  const written = writeBackup(
    { chats: value(read.chats) },
    { app: { name: 'web', version: SAMPLE_APP_VERSION }, id: SAMPLE_ID, created: SAMPLE_CREATED },
  )
  const back = readBackup(written, { app: 'web' })
  assert.deepEqual(back.notes, [])
  assert.deepEqual(value(back.chats), value(read.chats))
  // A backup of the shared format with a control character in an id is not taken (it is left out).
  const chat = value(read.chats)[0]!
  const bad = { ...chat, messages: [{ ...chat.messages[0]!, id: 'a\tb' }], legacyKeys: undefined }
  assert.throws(
    () =>
      writeBackup(
        { chats: [JSON.parse(JSON.stringify(bad)) as IBackupChat] },
        { app: { name: 'web', version: '1' }, id: SAMPLE_ID, created: SAMPLE_CREATED },
      ),
    (err: unknown) => err instanceof BackupError && err.code === 'invalid',
  )
})

// ---- a tool's rule named by the tool (the web format)

test("a web server's rule is named by its server and tool, as the Flutter app names it", () => {
  const zip = fixture('web-tool-rules-by-tool-name')
  const [maps, docs] = value(readBackup(zip, { app: 'web' }).mcp)
  assert.deepEqual(maps!.toolPermissions, {
    maps__show: 'allow',
    maps__a__b: 'ask',
    maps__delete_all: 'deny',
  })
  assert.deepEqual(docs!.toolPermissions, {})
})

test("the web app's own old backups name their rules so too (frozen archives)", () => {
  for (const v of ['v1', 'v2', 'v3']) {
    const mcp = value(readBackup(bytesOf(`old/web-${v}.zip`), { app: 'web' }).mcp)
    assert.deepEqual(mcp[0]!.toolPermissions, { maps__show: 'allow', maps__delete_all: 'deny' }, v)
  }
  // The Flutter app's own are as that app wrote them.
  const flutter = value(readBackup(bytesOf('old/flutter-v1.zip'), { app: 'flutter' }).mcp)
  assert.deepEqual(flutter[0]!.toolPermissions, { maps__show: 'allow', maps__delete_all: 'deny' })
})

test("the Flutter app's rules are not touched, whatever their keys are", () => {
  const zip = bytesOf('old/flutter-v1.zip')
  const mcp = value(readBackup(zip, { app: 'flutter', faults: ['mcpKeys'] }).mcp)
  assert.deepEqual(mcp[0]!.toolPermissions, { maps__show: 'allow', maps__delete_all: 'deny' })
})

// ---- a name that is not in normal form

test('the container reads a name as its normal form when told to, and refuses it when not', () => {
  const zip = fixture('web-entry-name-not-nfc')
  const limits = { ...BACKUP_LIMITS, maxFileBytes: BACKUP_LIMITS.maxEntryBytes }
  assert.throws(
    () => listZip(zip, limits),
    (err: unknown) => (err as { guard?: string }).guard === 'nameNotNfc',
  )
  const listed = listZip(zip, limits, [], { normalise: true })
  const odd = listed.find((e) => e.normalized)
  assert.equal(odd?.name, '\u00e9.txt')
  assert.equal(
    listed.filter((e) => e.normalized).length,
    1,
    'only the name that had to be changed is marked',
  )
  assert.deepEqual(
    readZip(zip, { limits, normalise: true }).map((f) => f.name),
    ['manifest.json', '\u00e9.txt'],
  )
})

test('a backup of an old format with such a name is read as the web reader reads it: as a name no backup has', () => {
  const zip = fixture('web-entry-name-not-nfc')
  assert.deepEqual(backupOutcome(zip, { app: 'web' }), {
    error: 'not_backup',
    guard: 'foreignEntry',
  })
  // The shared format is strict: the name itself is refused, whatever it would be.
  assert.deepEqual(backupOutcome(bytesOf('damaged/name-not-nfc-in-the-shared-format.zip')), {
    error: 'damaged',
    guard: 'nameNotNfc',
  })
})

// ---- the old formats of the apps themselves are read as before

test('what the apps wrote is still read whole, with nothing to say about it', () => {
  for (const f of ['web-v1', 'web-v2', 'web-v3', 'flutter-v1']) {
    const app = f.startsWith('web') ? 'web' : 'flutter'
    const r = readBackup(bytesOf(`old/${f}.zip`), { app })
    assert.deepEqual(r.notes, [], f)
    assert.deepEqual(backupOutcome(bytesOf(`old/${f}.zip`), { app }), { left: [] }, f)
  }
  // And a sample of the shared format is unchanged by all of this.
  const sample = writeBackup(sampleContent('web'), {
    app: { name: 'web', version: SAMPLE_APP_VERSION },
    id: SAMPLE_ID,
    created: SAMPLE_CREATED,
  })
  assert.deepEqual(backupOutcome(sample), { left: [] })
})

// The backup format (spec/backup.schema.json) and its reference reader and writer
// (reference/backup.ts): the two old formats read forever from frozen archives of the apps' own
// writers, the shared format written and read back, and a test - with a mutant of the reader - for
// every guard above the container. The container's own guards are in backup-zip.test.ts.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { Ajv2020 } from 'ajv/dist/2020.js'
import {
  BACKUP_ONLY_FAULTS,
  BackupError,
  openKeys,
  readBackup,
  sealKeys,
  sealKeysFixedForTests,
  writeBackup,
  writeBackupFixedForTests,
  type IBackupContent,
  type Part,
} from '../reference/backup.ts'
import { readZip, writeZip, type IZipLimits } from '../reference/zip.ts'
import { backupOutcome, leftOut } from '../src/backup-outcome.ts'
import { BACKUP_CASES, baseArchive } from '../src/backup-cases.ts'
import {
  SAMPLE_APP_VERSION,
  SAMPLE_CREATED,
  SAMPLE_ID,
  SAMPLE_KEYS,
  SAMPLE_PASSPHRASE,
  SAMPLE_SEAL,
  sampleContent,
  sampleFiles,
} from '../src/backup-sample.ts'
import {
  BACKUP_FORMAT,
  BACKUP_LIMITS,
  BACKUP_SCHEMA,
  BACKUP_VERSION,
  FLUTTER_FORMAT,
  WEB_FORMAT,
  loadBackupSchema,
} from '../src/backup-spec.ts'
import { FIXTURES_DIR, STORAGE_ROOT } from '../src/paths.ts'
import { readsOf, staleBackup, type IIndexFile } from '../scripts/backup-fixtures.ts'

const DIR = join(FIXTURES_DIR, 'backup')
const index = JSON.parse(readFileSync(join(DIR, 'index.json'), 'utf8')) as IIndexFile
const expectedReads = JSON.parse(readFileSync(join(DIR, 'reads.json'), 'utf8')) as Record<
  string,
  Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
>
const bytesOf = (file: string): Uint8Array => new Uint8Array(readFileSync(join(DIR, file)))
const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const REPO_ROOT = join(STORAGE_ROOT, '..', '..', '..')

const zipLimits = (): IZipLimits => ({
  ...BACKUP_LIMITS,
  maxFileBytes: Math.max(BACKUP_LIMITS.maxEntryBytes, BACKUP_LIMITS.maxFileBytes),
})
// The value of a part that was read (the test fails when it was left out or is not there).
const part = <T>(p: Part<T> | undefined): T => {
  assert.ok(p?.ok, 'the part is read')
  return p.value
}
const written = (content: IBackupContent, app = 'web'): Uint8Array =>
  writeBackup(content, {
    app: { name: app, version: SAMPLE_APP_VERSION },
    id: SAMPLE_ID,
    created: SAMPLE_CREATED,
  })

// ---- the schema

test('the schema is valid, its formats are the ones the code names, every definition compiles', () => {
  const ajv = new Ajv2020({ strict: false, validateFormats: false })
  assert.ok(ajv.validateSchema(BACKUP_SCHEMA as unknown as object), JSON.stringify(ajv.errors))
  assert.equal(BACKUP_FORMAT, 'agent.dudko.dev/backup')
  assert.equal(BACKUP_VERSION, 1)
  assert.deepEqual(
    BACKUP_SCHEMA['x-readable'].map((r) => [r.format, r.versions]),
    [
      [BACKUP_FORMAT, [1]],
      [WEB_FORMAT, [1, 2, 3, 4]],
      [FLUTTER_FORMAT, [1]],
    ],
  )
  ajv.addSchema(loadBackupSchema(), 'backup.schema.json')
  for (const def of Object.keys(BACKUP_SCHEMA.$defs))
    assert.ok(ajv.compile({ $ref: `backup.schema.json#/$defs/${def}` }), def)
})

// ---- the frozen archives

test('the committed fixtures are what the index froze, and the generator agrees', () => {
  assert.ok(index.archives.length >= 100)
  for (const a of index.archives)
    assert.equal(sha(bytesOf(a.file)), a.sha256, `${a.file}: the bytes changed`)
  assert.deepEqual(staleBackup(), [])
})

test("an old fixture is the app's own file, byte for byte (while the app still has it)", () => {
  const old = index.archives.filter((a) => a.group === 'old')
  assert.equal(old.length, 12)
  for (const a of old) {
    const own = join(REPO_ROOT, a.source!)
    if (existsSync(own))
      assert.equal(sha(new Uint8Array(readFileSync(own))), a.sha256, `${a.file} is not ${a.source}`)
  }
})

test('every readable fixture is read as its frozen answer says, by either app', () => {
  for (const file of Object.keys(expectedReads)) {
    const now = JSON.parse(JSON.stringify(readsOf(bytesOf(file)))) as unknown
    assert.deepEqual(now, expectedReads[file], file)
  }
})

test("the web app's three versions: what each has, and a chat's times are the shared names", () => {
  const v = (n: string) => readBackup(bytesOf(`old/web-${n}.zip`), { app: 'web' })
  const counts = (n: string) => v(n).manifest.contents
  assert.deepEqual(
    [counts('v1').facts, counts('v1').lessons, counts('v2').facts, counts('v2').lessons],
    [0, 0, 2, 0],
  )
  assert.deepEqual([counts('v3').facts, counts('v3').lessons], [2, 1])
  const r = v('v3')
  assert.deepEqual(leftOut(r), [])
  assert.equal(r.manifest.format, WEB_FORMAT)
  assert.deepEqual(r.manifest.app, { name: 'web', version: 'fixture' })
  const chat = part(r.chats)[0]!
  // `updatedAt` is `contentAt` and `totalUsage` is `usage`: the names of the contract.
  assert.equal(chat.id, 'chat-web-0001')
  assert.equal(chat.contentAt, 1796115600000)
  assert.deepEqual(chat.usage, { inputTokens: 120, outputTokens: 30, totalTokens: 150 })
  assert.equal('updatedAt' in chat, false)
  // The section is the web app's own, marked so.
  assert.equal(part(r.settings).app, 'web')
  const files = part(r.files)
  assert.equal(files.length, 2)
  // The workspace's files are numbered, held by their bytes, and a text file is text.
  for (const f of files) assert.equal(f.bytes.length, f.size)
  assert.equal(
    new TextDecoder('utf-8', { fatal: true }).decode(files.find((f) => f.text)!.bytes).length,
    16,
  )
})

test("the Flutter app's backup: a chat keeps its `source`, the settings are the Flutter app's", () => {
  const r = readBackup(bytesOf('old/flutter-v1.zip'), { app: 'web' })
  assert.equal(r.manifest.format, FLUTTER_FORMAT)
  assert.deepEqual(r.manifest.app, { name: 'flutter', version: null })
  // Read by the web app: the Flutter app's settings and model choice are not its own - skipped,
  // and said - and everything else is read.
  assert.deepEqual(r.skipped, [
    { part: 'settings', app: 'flutter' },
    { part: 'models', app: 'flutter' },
  ])
  assert.equal(r.settings, undefined)
  assert.deepEqual(leftOut(r), [])
  const own = readBackup(bytesOf('old/flutter-v1.zip'), { app: 'flutter' })
  assert.deepEqual(own.skipped, [])
  assert.equal(part(own.settings).app, 'flutter')
  assert.equal(Array.isArray(part(own.models).data), true)
  // Without a reader's app nothing is skipped.
  assert.equal(readBackup(bytesOf('old/flutter-v1.zip')).settings!.ok, true)
})

test('an old chat that carries a field the format has no place for is read, the field dropped and said', () => {
  const entries = readZip(bytesOf('old/web-v3.zip'), { limits: zipLimits() })
  const edited = entries.map((f) => {
    if (f.name !== 'chats/1.json') return f
    const chat = JSON.parse(new TextDecoder().decode(f.bytes)) as Record<string, unknown>
    chat.pinned = true
    return { name: f.name, bytes: new TextEncoder().encode(JSON.stringify(chat)) }
  })
  const zip = writeZip(edited, zipLimits())
  const r = readBackup(zip, { app: 'web' })
  assert.deepEqual(leftOut(r), [])
  assert.deepEqual(r.notes, ['chat_field_dropped:chat-web-0001:pinned'])
})

test('the old manifests are held to what the old writers could make', () => {
  const entries = readZip(bytesOf('old/web-v1.zip'), { limits: zipLimits() })
  const edit = (name: string, fn: (v: any) => void): Uint8Array => {
    // eslint-disable-line @typescript-eslint/no-explicit-any
    return writeZip(
      entries.map((f) => {
        if (f.name !== name) return f
        const v = JSON.parse(new TextDecoder().decode(f.bytes))
        fn(v)
        return { name, bytes: new TextEncoder().encode(JSON.stringify(v)) }
      }),
      zipLimits(),
    )
  }
  // Version 1 has no notes and no lessons: a manifest that counts them is not a version 1.
  const withLessons = edit('manifest.json', (m) => {
    m.contents.lessons = 0
  })
  assert.deepEqual(backupOutcome(withLessons), { error: 'damaged', guard: 'entryCounts' })
  const withNotes = writeZip(
    [...entries, { name: 'memory.json', bytes: new TextEncoder().encode('[]') }],
    zipLimits(),
  )
  assert.deepEqual(backupOutcome(withNotes), { error: 'damaged', guard: 'entryCounts' })
  // A version this reader does not have is said to be newer, before anything else is read.
  const five = edit('manifest.json', (m) => {
    m.version = 5
    m.contents.nonsense = true
  })
  assert.deepEqual(backupOutcome(five), { error: 'newer', guard: 'newer' })
  assert.deepEqual(backupOutcome(bytesOf('old/web-newer5.zip')), {
    error: 'newer',
    guard: 'newer',
  })
})

test("the web app's version 4: the headers of a site are among its keys, and only its own", () => {
  const r = readBackup(bytesOf('old/web-v4-sites.zip'), { app: 'web' })
  assert.equal(r.manifest.version, 4)
  assert.deepEqual(leftOut(r), [])
  // The sites are settings of the web app: names only, handed on as the rest of them are.
  assert.deepEqual((part(r.settings).data as { siteKeys?: unknown }).siteKeys, [
    { host: 'api.example.test', headers: ['Authorization'], bearer: true, write: true },
  ])
  const keys = openKeys(r, 'fake passphrase for tests only')
  assert.deepEqual(keys.siteHeaders, {
    'api.example.test': { Authorization: 'Bearer FAKE-site-token-not-real-0006' },
  })
  assert.ok(Object.keys(keys.providers).length > 0)
  // The shared format has no sites: keys that say otherwise are not its keys.
  const shared = readBackup(written({ keys: { plain: keys, passphrase: SAMPLE_PASSPHRASE } }))
  assert.throws(() => openKeys(shared, SAMPLE_PASSPHRASE), { code: 'damaged' })
})

// ---- the shared format

test('what is written is read back: every part, the files byte for byte', () => {
  const content = sampleContent('web', true)
  const r = readBackup(written(content), { app: 'web' })
  assert.deepEqual(leftOut(r), [])
  assert.deepEqual(r.manifest, {
    format: BACKUP_FORMAT,
    version: 1,
    id: SAMPLE_ID,
    created: SAMPLE_CREATED,
    app: { name: 'web', version: SAMPLE_APP_VERSION },
    contents: {
      chats: 2,
      settings: true,
      models: true,
      skills: 2,
      mcp: 2,
      facts: 2,
      lessons: 1,
      files: 3,
      keys: true,
    },
  })
  assert.deepEqual(part(r.chats), content.chats)
  assert.deepEqual(part(r.settings), content.settings)
  assert.deepEqual(part(r.models), content.models)
  assert.deepEqual(part(r.skills), content.skills)
  assert.deepEqual(part(r.mcp), content.mcp)
  assert.deepEqual(part(r.facts), content.facts)
  assert.deepEqual(part(r.lessons), content.lessons)
  const files = part(r.files)
  assert.deepEqual(
    files.map((f) => [f.n, f.path, f.mimeType, f.text, f.size, [...f.bytes]]),
    sampleFiles().map((f, i) => [i + 1, f.path, f.mimeType, f.text, f.bytes.length, [...f.bytes]]),
  )
  assert.deepEqual(openKeys(r, SAMPLE_PASSPHRASE), SAMPLE_KEYS)
})

test('an empty backup is a manifest and nothing else', () => {
  const zip = written({})
  assert.deepEqual(
    readZip(zip, { limits: zipLimits() }).map((f) => f.name),
    ['manifest.json'],
  )
  const r = readBackup(zip)
  assert.deepEqual(leftOut(r), [])
  assert.equal(r.chats, undefined)
})

test('a backup holds a section of the app that made it, and only that app reads it', () => {
  const zip = written(sampleContent('flutter'), 'flutter')
  const web = readBackup(zip, { app: 'web' })
  assert.deepEqual(web.skipped, [
    { part: 'settings', app: 'flutter' },
    { part: 'models', app: 'flutter' },
  ])
  assert.equal(web.settings, undefined)
  assert.equal(web.models, undefined)
  assert.equal(web.chats!.ok, true)
  const flutter = readBackup(zip, { app: 'flutter' })
  assert.deepEqual(flutter.skipped, [])
  assert.equal(flutter.settings!.ok, true)
})

test('the writer refuses what a reader would leave out, and says which part', () => {
  const refused = (content: IBackupContent, app = 'web'): string => {
    try {
      written(content, app)
    } catch (err) {
      if (err instanceof BackupError && err.code === 'invalid') return err.message.split(':')[0]!
      throw err
    }
    return 'written'
  }
  const good = sampleContent('web')
  assert.equal(refused(good), 'written')
  // Another app's section.
  assert.equal(refused(good, 'flutter'), 'settings')
  assert.equal(refused({ chats: [{ ...good.chats![0]!, id: 'a/b' }] }), 'chats')
  assert.equal(
    refused({
      chats: [{ ...good.chats![0]!, messages: [{ id: 'm', role: 'tool', content: '' }] }],
    }),
    'chats',
  )
  assert.equal(refused({ skills: [good.skills![0]!, good.skills![0]!] }), 'skills')
  assert.equal(refused({ mcp: [{ ...good.mcp![0]!, headerNames: ['not a header'] }] }), 'mcp')
  assert.equal(refused({ files: [{ ...sampleFiles()[0]!, path: '/a/../b' }] }), 'files')
  assert.equal(
    refused({ files: [{ ...sampleFiles()[0]!, bytes: Uint8Array.from([0xff, 0xfe]) }] }),
    'files',
  )
})

// ---- every guard above the container

test('every guard above the container has a damaged archive that only it refuses', () => {
  const covered = new Set(BACKUP_CASES.map((c) => c.expect.guard))
  // `keysAad` is a guard of opening the keys (below), not of reading the file.
  assert.deepEqual(
    BACKUP_ONLY_FAULTS.filter((f) => f !== 'keysAad' && !covered.has(f)),
    [],
    'guards with no archive',
  )
  assert.equal(new Set(BACKUP_CASES.map((c) => c.name)).size, BACKUP_CASES.length)
})

for (const c of BACKUP_CASES) {
  test(`damaged: ${c.name} - ${c.note}`, () => {
    const entry = index.archives.find((a) => a.file === `damaged/${c.name}.zip`)
    assert.ok(entry, 'the archive is in the index')
    const committed = bytesOf(entry.file)
    assert.equal(sha(committed), entry.sha256)
    assert.deepEqual(entry.expect, c.expect)
    const opts = { limits: c.limits }
    for (const zip of [committed, c.build()]) {
      const o = backupOutcome(zip, opts)
      if ('error' in c.expect) assert.deepEqual(o, { error: c.expect.error, guard: c.expect.guard })
      else assert.deepEqual(o, { left: [{ part: c.expect.left, guard: c.expect.guard }] })
    }
    // A part that fails is left out whole and NOTHING else is: the rest is read.
    if ('left' in c.expect) {
      const r = readBackup(committed, opts)
      const good = baseArchive()
      const base = readBackup(good)
      for (const part of [
        'chats',
        'settings',
        'models',
        'skills',
        'mcp',
        'facts',
        'lessons',
        'files',
        'keys',
      ] as const) {
        if (part === c.expect.left) assert.equal(r[part]!.ok, false, part)
        else assert.deepEqual(r[part], base[part], `${part} is read as in the good archive`)
      }
    }
    // The mutant: the same archive, the guard switched off.
    const mutant = backupOutcome(committed, { ...opts, faults: [c.expect.guard] })
    assert.notDeepEqual(mutant, backupOutcome(committed, opts), 'the guard is what refuses it')
  })
}

// ---- the keys

test('the keys open with the passphrase, only with it, and only in the backup they were made for', () => {
  const zip = written(sampleContent('web', true))
  const r = readBackup(zip)
  assert.deepEqual(openKeys(r, SAMPLE_PASSPHRASE), SAMPLE_KEYS)
  assert.throws(() => openKeys(r, 'another passphrase of mine'), { code: 'passphrase' })
  // The same passphrase, written in the other normal form of Unicode.
  const sealed = sealKeys(SAMPLE_KEYS, 'café et thé, sans sucre', {
    backupFormat: BACKUP_FORMAT,
    backupId: SAMPLE_ID,
  })
  const composed = readBackup(zip)
  composed.keys = { ok: true, value: sealed }
  assert.deepEqual(openKeys(composed, 'caf\u0065\u0301 et th\u0065\u0301, sans sucre'), SAMPLE_KEYS)
  // A changed byte: one refusal, as for a wrong passphrase.
  assert.ok(r.keys?.ok)
  const data = Buffer.from(r.keys.value.data, 'base64')
  data[3] = data[3]! ^ 1
  const tampered = readBackup(zip)
  tampered.keys = { ok: true, value: { ...r.keys.value, data: data.toString('base64') } }
  assert.throws(() => openKeys(tampered, SAMPLE_PASSPHRASE), { code: 'passphrase' })
  // Keys cut out of this backup and put in another one (another id) do not open: they are bound
  // to the backup. The mutant that leaves the id out of what is signed opens them.
  const moved = readBackup(zip)
  moved.manifest = { ...moved.manifest, id: '6c1c7f2e-0000-4000-8000-000000000001' }
  assert.throws(() => openKeys(moved, SAMPLE_PASSPHRASE), { code: 'passphrase' })
  const bound = sealKeys(SAMPLE_KEYS, SAMPLE_PASSPHRASE, {
    backupFormat: BACKUP_FORMAT,
    backupId: SAMPLE_ID,
  })
  const unbound = readBackup(zip)
  unbound.keys = { ok: true, value: bound }
  assert.deepEqual(openKeys(unbound, SAMPLE_PASSPHRASE), SAMPLE_KEYS)
  const slipped = readBackup(zip)
  slipped.manifest = { ...slipped.manifest, id: '6c1c7f2e-0000-4000-8000-000000000001' }
  slipped.keys = {
    ok: true,
    value: sealKeys(SAMPLE_KEYS, SAMPLE_PASSPHRASE, {
      backupFormat: BACKUP_FORMAT,
      backupId: '',
    }),
  }
  assert.deepEqual(openKeys(slipped, SAMPLE_PASSPHRASE, ['keysAad']), SAMPLE_KEYS)
  assert.throws(() => openKeys(slipped, SAMPLE_PASSPHRASE), { code: 'passphrase' })
})

test('the salt and the IV are drawn at random every time: a caller cannot give them, only the fixtures fix them', () => {
  const o = { backupFormat: BACKUP_FORMAT, backupId: SAMPLE_ID }
  const a = sealKeys(SAMPLE_KEYS, SAMPLE_PASSPHRASE, o)
  const b = sealKeys(SAMPLE_KEYS, SAMPLE_PASSPHRASE, o)
  assert.notEqual(a.kdf.salt, b.kdf.salt)
  assert.notEqual(a.cipher.iv, b.cipher.iv)
  assert.equal(Buffer.from(a.kdf.salt, 'base64').length, 16)
  assert.equal(Buffer.from(a.cipher.iv, 'base64').length, 12)
  // Values given anyway (past the types) are not used.
  const given = {
    ...o,
    salt: SAMPLE_SEAL.salt,
    iv: SAMPLE_SEAL.iv,
  } as unknown as typeof o
  const c = sealKeys(SAMPLE_KEYS, SAMPLE_PASSPHRASE, given)
  assert.notEqual(c.kdf.salt, Buffer.from(SAMPLE_SEAL.salt).toString('base64'))
  assert.notEqual(c.cipher.iv, Buffer.from(SAMPLE_SEAL.iv).toString('base64'))
  // The same for a whole backup: written twice, the keys entry differs (and opens).
  const content = sampleContent('web', true)
  const meta = {
    app: { name: 'web', version: SAMPLE_APP_VERSION },
    id: SAMPLE_ID,
    created: SAMPLE_CREATED,
  }
  const one = writeBackup(content, meta)
  const two = writeBackup(content, meta)
  assert.notDeepEqual(one, two)
  assert.deepEqual(openKeys(readBackup(two), SAMPLE_PASSPHRASE), SAMPLE_KEYS)
  // A seal given in the options (past the types) is not used either.
  const slipped = writeBackup(content, {
    ...meta,
    fixed: SAMPLE_SEAL,
    salt: SAMPLE_SEAL.salt,
    iv: SAMPLE_SEAL.iv,
  } as unknown as typeof meta)
  assert.notDeepEqual(slipped, writeBackupFixedForTests(content, meta, SAMPLE_SEAL))
  const sealed = readBackup(slipped).keys
  assert.ok(sealed?.ok)
  assert.notEqual(sealed.value.kdf.salt, Buffer.from(SAMPLE_SEAL.salt).toString('base64'))
  // The test-only seam fixes them: same archive, byte for byte, with the values that were given.
  assert.deepEqual(
    writeBackupFixedForTests(content, meta, SAMPLE_SEAL),
    writeBackupFixedForTests(content, meta, SAMPLE_SEAL),
  )
  const fixed = sealKeysFixedForTests(SAMPLE_KEYS, SAMPLE_PASSPHRASE, o, SAMPLE_SEAL)
  assert.equal(fixed.kdf.salt, Buffer.from(SAMPLE_SEAL.salt).toString('base64'))
  assert.equal(fixed.cipher.iv, Buffer.from(SAMPLE_SEAL.iv).toString('base64'))
})

test('the passphrase has at least 12 characters (of text, not of bytes)', () => {
  const seal = (p: string) =>
    sealKeys(SAMPLE_KEYS, p, { backupFormat: BACKUP_FORMAT, backupId: SAMPLE_ID })
  assert.throws(() => seal('eleven char'), { code: 'passphrase' })
  assert.ok(seal('twelve chars'))
  assert.ok(seal('ёёёёёёёёёёёё'))
  assert.throws(() => seal('ёёёёёёёёёёё'), { code: 'passphrase' })
})

test('without a passphrase no key material is written at all', () => {
  const zip = written(sampleContent('web'))
  const entries = readZip(zip, { limits: zipLimits() })
  assert.equal(
    entries.some((f) => f.name === 'keys.enc.json'),
    false,
  )
  const text = entries.map((f) => new TextDecoder('utf-8').decode(f.bytes)).join('\n')
  for (const secret of ['FAKE-anthropic', 'FAKE-maps', 'apiKey'])
    assert.equal(text.includes(secret), false)
  // And with one, the secrets are in no entry in the clear.
  const sealed = readZip(written(sampleContent('web', true)), { limits: zipLimits() })
  const all = sealed.map((f) => new TextDecoder('utf-8').decode(f.bytes)).join('\n')
  for (const secret of ['FAKE-anthropic', 'FAKE-maps']) assert.equal(all.includes(secret), false)
})

test('the keys of the old backups open with the same scheme', () => {
  for (const file of ['old/web-v3-keys.zip', 'old/flutter-v1-keys.zip']) {
    const r = readBackup(bytesOf(file))
    const keys = openKeys(r, 'fake passphrase for tests only')
    assert.ok(Object.keys(keys.providers).length > 0, file)
    assert.throws(() => openKeys(r, 'a wrong passphrase, quite long'), { code: 'passphrase' })
  }
  // The format is part of what is signed: the web backup's keys do not open as the Flutter one's.
  const web = readBackup(bytesOf('old/web-v3-keys.zip'))
  const flutter = readBackup(bytesOf('old/flutter-v1-keys.zip'))
  web.manifest = { ...web.manifest, format: FLUTTER_FORMAT }
  assert.throws(() => openKeys(web, 'fake passphrase for tests only'), { code: 'passphrase' })
  assert.ok(flutter.keys!.ok)
})

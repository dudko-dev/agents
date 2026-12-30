import assert from 'node:assert/strict'
import { inflateRawSync } from 'node:zlib'
import { describe, test } from 'node:test'
import {
  BACKUP_LIMITS,
  BACKUP_UNZIP_LIMITS,
  BACKUP_VERSION,
  ENTRY,
  backupName,
  chatEntry,
  entryKind,
  fileEntry,
} from '../src/backup/format.ts'
import { normalizePath } from '@dudko.dev/agent-web'
import {
  checkFiles,
  checkKeys,
  checkMcp,
  checkSkills,
  openBackup,
  type OpenedBackup,
} from '../src/backup/read.ts'
import { memoryOf, restoreBackup, type RestoreChoice } from '../src/backup/restore.ts'
import { decryptKeys, KeysError } from '../src/backup/keys.ts'
import { BackupError, makeBackup, packFor } from '../src/backup/write.ts'
import { FILE_LIMITS } from '../src/files/limits.ts'
import { MEMORY_LIMITS } from '../src/memory/facts.ts'
import { LESSON_LIMITS } from '../src/memory/lessons.ts'
import { listZip } from '../src/files/unzip.ts'
import { ZIP_LIMITS } from '../src/files/zip.ts'
import { legacyRoleModels } from '../src/models/roles.ts'
import { serverNameOf } from '../src/mcp/servers.ts'
import { DEFAULT_SETTINGS, SETTINGS_VERSION } from '../src/state/settings.ts'
import type { ProviderId } from '../src/providers/types.ts'
import {
  FAKE_HEADER,
  FAKE_KEY,
  LESSON_CSV,
  LESSON_DATES,
  World,
  alter,
  asJson,
  bytesOf,
  chatRecord,
  fullWorld,
  jsonBytes,
} from './helpers/backup.ts'

const PASS = 'violet-anchor-ninety-glass'
const BUILTIN = ['run-js', 'sql', 'files']
const ALL: RestoreChoice = {
  chats: true,
  settings: true,
  models: true,
  skills: true,
  mcp: true,
  facts: true,
  lessons: true,
  files: true,
  replaceSkills: false,
}

const made = async (
  world: World,
  options: { passphrase?: string; includeFiles?: boolean } = {},
) => {
  const backup = await makeBackup(world.source(), {
    includeFiles: options.includeFiles ?? true,
    appVersion: 'test',
    now: new Date(2026, 10, 29, 12, 0, 0),
    ...(options.passphrase ? { passphrase: options.passphrase } : {}),
  })
  return { ...backup, archive: await bytesOf(backup.parts) }
}
const open = (archive: Uint8Array) => openBackup(archive, { builtinSkills: BUILTIN })
const refused = async (archive: Uint8Array, code: BackupError['code']) =>
  assert.rejects(
    () => open(archive),
    (err: unknown) => {
      assert.ok(err instanceof BackupError, String(err))
      assert.equal(err.code, code, err.message)
      return true
    },
  )
/** Every byte of the archive, raw and with each entry unpacked: what a scan looks through. */
const everyByte = (archive: Uint8Array): string => {
  const raw = Buffer.from(archive)
  const out = [raw.toString('latin1')]
  for (const e of listZip(archive, BACKUP_UNZIP_LIMITS)) {
    const start = e.offset + 30 + raw.readUInt16LE(e.offset + 26) + raw.readUInt16LE(e.offset + 28)
    const packed = raw.subarray(start, start + e.packedSize)
    out.push((e.method === 8 ? inflateRawSync(packed) : packed).toString('latin1'))
  }
  return out.join('\n')
}
const restoreInto = async (
  target: World,
  opened: OpenedBackup,
  choice: Partial<RestoreChoice> = {},
) => restoreBackup(opened, { ...ALL, ...choice }, target.target())

describe('the backup file', () => {
  test('one ZIP named by the day: a manifest, a chat each, the parts, the files under numbers', async () => {
    const { archive, name, manifest } = await made(fullWorld())
    assert.equal(name, 'agent-backup-2026-11-29.zip')
    assert.equal(backupName(new Date(2026, 0, 5)), 'agent-backup-2026-01-05.zip')
    const names = listZip(archive, BACKUP_UNZIP_LIMITS).map((e) => e.name)
    assert.deepEqual(names.sort(), [
      'chats/1.json',
      'chats/2.json',
      'files.json',
      'files/1',
      'files/2',
      'lessons.json',
      'manifest.json',
      'mcp.json',
      'memory.json',
      'models.json',
      'settings.json',
      'skills.json',
    ])
    assert.deepEqual(manifest.contents, {
      chats: 2,
      settings: true,
      models: 1,
      skills: 1,
      mcp: 2,
      facts: 2,
      lessons: 2,
      files: 2,
      keys: false,
    })
    assert.equal(manifest.format, 'agent.dudko.dev/app-backup')
    assert.equal(manifest.version, 3)
    assert.equal(manifest.app.settings, SETTINGS_VERSION)
    assert.equal(manifest.app.version, 'test')
    // The names of the workspace are never names in the archive.
    assert.ok(names.every((n) => entryKind(n)))
    assert.equal(chatEntry(3), 'chats/3.json')
    assert.equal(fileEntry(3), 'files/3')
  })

  test('the round trip: everything comes back as it was, the keys under the passphrase', async () => {
    const from = fullWorld()
    const { archive } = await made(from, { passphrase: PASS })
    const opened = await open(archive)
    assert.equal(opened.manifest.contents.keys, true)
    for (const part of ['chats', 'settings', 'models', 'skills', 'mcp', 'files', 'keys'] as const)
      assert.equal(opened[part]?.ok, true, part)
    const keys = checkKeys(
      await decryptKeys(
        opened.keys!.ok ? opened.keys!.value : (undefined as never),
        PASS,
        opened.manifest.id,
      ),
      opened.mcp!.ok ? opened.mcp!.value : [],
    )
    const to = new World()
    const result = await restoreInto(to, opened, { keys })
    assert.deepEqual([...to.chats.values()], [...from.chats.values()])
    assert.deepEqual(to.settings, from.settings)
    assert.deepEqual([...to.models.values()], [...from.models.values()])
    assert.deepEqual([...to.skills.values()], [...from.skills.values()])
    assert.deepEqual(to.mcp, from.mcp)
    assert.deepEqual(to.headers.get('srv-aaaa-0001'), { Authorization: FAKE_HEADER })
    assert.deepEqual(to.credentials.get('google'), { apiKey: FAKE_KEY })
    assert.equal(to.files.get('/uploads/note.txt')?.content, 'keep me')
    assert.deepEqual(
      to.files.get('/media/pic.png')?.content,
      new Uint8Array([137, 80, 78, 71, 1, 2, 3]),
    )
    assert.equal(to.files.get('/media/pic.png')?.mimeType, 'image/png')
    // The memory's facts: the same ids, texts, times and authors.
    const facts = (w: World) => w.facts.list().sort((a, b) => (a.id < b.id ? -1 : 1))
    assert.deepEqual(facts(to), facts(from))
    assert.equal(facts(to).length, 2)
    // The lessons: the same names, "when", steps, revisions, times and sources.
    assert.deepEqual(await to.lessons.list(), await from.lessons.list())
    assert.equal((await to.lessons.list()).length, 2)
    // The model remembers each restored chat as the transcript the person reads, nothing more.
    assert.deepEqual(to.memory.get('chat-a'), [
      { role: 'user', content: 'What is 2+2?' },
      { role: 'assistant', content: '**4**' },
    ])
    assert.deepEqual(result, {
      files: { ok: true, counts: { added: 2, renamed: 0, same: 0 } },
      chats: { ok: true, counts: { added: 2, updated: 0, kept: 0 } },
      skills: { ok: true, counts: { added: 1, replaced: 0, kept: 0 } },
      mcp: { ok: true, counts: { added: 2, kept: 0, signIn: 1, noHeaders: 0, allowed: 0 } },
      facts: { ok: true, counts: { added: 2, kept: 0, full: 0 } },
      lessons: { ok: true, counts: { added: 2, kept: 0, full: 0 } },
      models: { ok: true, counts: { restored: 1 } },
      settings: { ok: true, counts: { restored: 1 } },
      keys: { ok: true, counts: { added: 1, kept: 0 } },
    })
  })

  test("chats of both id shapes - a new chat's UUID and the ids saved before it - round trip and merge", async () => {
    // A new chat's id is a lower-case UUID (`newChatId()`); a chat saved before keeps its
    // `chat-<time36>-<random36>` (or the first version's shorter one). A backup holds them side
    // by side and restores each under its own id: nothing renamed, nothing migrated.
    const UUID = '3f2c1b0a-9e8d-4c7b-a6f5-e4d3c2b1a098'
    const LEGACY = 'chat-mgx3k2a1-0a1b2c3d4e5f'
    const FIRST = 'chat-lz9q0b2-k3f9x'
    const from = fullWorld()
    from.chats.set(UUID, chatRecord(UUID, 4_000_000, 'New shape'))
    from.chats.set(LEGACY, chatRecord(LEGACY, 5_000_000, 'Old shape'))
    from.chats.set(FIRST, chatRecord(FIRST, 6_000_000, 'First shape'))
    const { archive, manifest } = await made(from)
    assert.equal(manifest.contents.chats, 5)
    const opened = await open(archive)
    assert.equal(opened.chats?.ok, true)
    const to = new World()
    // Already here: the UUID chat, newer than the backup's, and one of its own.
    const OTHER = 'ffffffff-ffff-4fff-bfff-ffffffffffff'
    to.chats.set(UUID, chatRecord(UUID, 9_000_000, 'Mine, newer'))
    to.chats.set(OTHER, chatRecord(OTHER, 1, 'Only here'))
    const result = await restoreInto(to, opened, { settings: false })
    assert.deepEqual(result.chats, { ok: true, counts: { added: 4, updated: 0, kept: 1 } })
    assert.deepEqual(
      [...to.chats.keys()].sort(),
      [FIRST, LEGACY, UUID, OTHER, 'chat-a', 'chat-b'].sort(),
    )
    assert.equal(to.chats.get(UUID)?.title, 'Mine, newer')
    assert.equal(to.chats.get(OTHER)?.title, 'Only here')
    assert.deepEqual(to.chats.get(LEGACY), from.chats.get(LEGACY))
    assert.deepEqual(to.chats.get(FIRST), from.chats.get(FIRST))
    // Each restored chat's memory is under its own id, whatever its shape.
    for (const id of [LEGACY, FIRST])
      assert.equal(to.memory.get(id)?.[0]?.content, from.chats.get(id)?.title)
    assert.equal(to.memory.has(UUID), false, 'a chat kept as it was keeps its memory')
    // And a fresh store takes the backup back exactly, both shapes.
    const empty = new World()
    await restoreInto(empty, opened)
    assert.deepEqual(
      [...empty.chats.values()].sort((a, b) => (a.id < b.id ? -1 : 1)),
      [...from.chats.values()].sort((a, b) => (a.id < b.id ? -1 : 1)),
    )
  })

  test('WITHOUT a passphrase the file holds no key material at all (every byte scanned)', async () => {
    const { archive, manifest } = await made(fullWorld())
    assert.equal(manifest.contents.keys, false)
    const all = everyByte(archive)
    assert.ok(!all.includes(FAKE_KEY), 'the provider key')
    assert.ok(!all.includes(FAKE_HEADER), "the MCP header's value")
    assert.ok(!all.includes('hdr-test-value'))
    assert.ok(!listZip(archive, BACKUP_UNZIP_LIMITS).some((e) => e.name === ENTRY.keys))
    // The header's NAME is in the list (it is not a secret); its value is not.
    assert.ok(all.includes('"headerNames":["Authorization"]'))
    // Restored: everything but the keys - a server with headers is back without its values.
    const to = new World()
    const result = await restoreInto(to, await open(archive))
    assert.equal(to.credentials.size, 0)
    assert.equal(to.headers.size, 0)
    assert.equal(to.chats.size, 2)
    assert.equal(result.keys, undefined)
    assert.deepEqual(result.mcp, {
      ok: true,
      counts: { added: 2, kept: 0, signIn: 1, noHeaders: 1, allowed: 0 },
    })
  })

  test('WITH a passphrase the plaintext key is nowhere in the file', async () => {
    const all = everyByte((await made(fullWorld(), { passphrase: PASS })).archive)
    assert.ok(!all.includes(FAKE_KEY))
    assert.ok(!all.includes(FAKE_HEADER))
    assert.ok(!all.includes(Buffer.from(FAKE_KEY).toString('base64')))
    assert.ok(all.includes('"iterations":600000'))
  })

  test('"Include files" off: no workspace in it', async () => {
    const { archive, manifest } = await made(fullWorld(), { includeFiles: false })
    assert.equal(manifest.contents.files, 0)
    const names = listZip(archive, BACKUP_UNZIP_LIMITS).map((e) => e.name)
    assert.ok(!names.some((n) => n.startsWith('files')))
    assert.equal((await open(archive)).files, undefined)
  })
})

describe('making a backup: the caps of "Download all", before a byte is read', () => {
  test('files over the cap are refused and not one is read', async () => {
    const w = fullWorld()
    let reads = 0
    const source = w.source()
    source.files.list = async () => [
      {
        path: '/big/a.bin',
        size: ZIP_LIMITS.maxTotalBytes,
        mimeType: 'application/octet-stream',
        updatedAt: 1,
      },
      { path: '/big/b.bin', size: 1, mimeType: 'application/octet-stream', updatedAt: 1 },
    ]
    source.files.read = async () => {
      reads++
      return undefined
    }
    let keys = 0
    source.keys = async () => {
      keys++
      return { providers: {}, mcpHeaders: {} }
    }
    await assert.rejects(
      () => makeBackup(source, { includeFiles: true, appVersion: 't', passphrase: PASS }),
      (err: unknown) => err instanceof BackupError && err.code === 'files-too-large',
    )
    assert.equal(reads, 0)
    assert.equal(keys, 0, 'nothing of the keys was read either')
    // Without the files, the same device backs up.
    await makeBackup(source, { includeFiles: false, appVersion: 't' })
  })

  test('too many files: refused the same way', async () => {
    const source = fullWorld().source()
    source.files.list = async () =>
      Array.from({ length: ZIP_LIMITS.maxEntries }, (_, i) => ({
        path: `/f/${i}`,
        size: 1,
        mimeType: 'text/plain',
        updatedAt: 1,
      }))
    await assert.rejects(
      () => makeBackup(source, { includeFiles: true, appVersion: 't' }),
      (err: unknown) => err instanceof BackupError && err.code === 'files-too-large',
    )
  })

  test('the keys are read only with a passphrase', async () => {
    const source = fullWorld().source()
    let keys = 0
    source.keys = async () => {
      keys++
      return { providers: {}, mcpHeaders: {} }
    }
    await makeBackup(source, { includeFiles: false, appVersion: 't' })
    assert.equal(keys, 0)
    await makeBackup(source, { includeFiles: false, appVersion: 't', passphrase: PASS })
    assert.equal(keys, 1)
  })

  test('a very repetitive file is STORED, so the reader (and its zip-bomb guard) takes it back', async () => {
    const w = new World()
    const zeros = new Uint8Array(2 * 1024 * 1024)
    w.files.set('/data/zeros.bin', {
      content: zeros,
      mimeType: 'application/octet-stream',
      updatedAt: 1,
    })
    const { archive } = await made(w)
    const entry = listZip(archive, BACKUP_UNZIP_LIMITS).find((e) => e.name === 'files/1')!
    assert.equal(entry.method, 0)
    const opened = await open(archive)
    assert.equal(opened.files?.ok, true)
    const to = new World()
    await restoreInto(to, opened)
    assert.deepEqual(to.files.get('/data/zeros.bin')?.content, zeros)
    // Ordinary text is still deflated.
    assert.ok((await packFor()(new TextEncoder().encode('hello '.repeat(1000))))!.length < 6000)
  })
})

describe('reading a backup: the file is untrusted', () => {
  test('not a ZIP, or a truncated one: refused, nothing written', async () => {
    const { archive } = await made(fullWorld())
    await refused(new TextEncoder().encode('just text, not an archive'), 'not-backup')
    await refused(archive.subarray(0, archive.length - 30), 'not-backup')
    await refused(archive.subarray(0, Math.floor(archive.length / 2)), 'not-backup')
  })

  test('a ZIP the reader refuses: "damaged" only when it names a manifest', async () => {
    const { archive } = await made(fullWorld())
    // The desktop app's own download has symbolic links; so has no backup.
    const linked = (zip: Uint8Array): Uint8Array => {
      const out = zip.slice()
      const view = new DataView(out.buffer)
      const at = view.getUint32(out.length - 6, true)
      view.setUint16(at + 4, (3 << 8) | 20, true)
      view.setUint32(at + 38, 0xa1ff0000, true)
      return out
    }
    await refused(linked(await alter(archive, (e) => e.delete(ENTRY.manifest))), 'not-backup')
    await refused(linked(archive), 'damaged')
  })

  test('a ZIP that is not a backup (other entries, or no manifest): refused', async () => {
    const { archive } = await made(fullWorld())
    await refused(
      await alter(archive, (e) => e.set('readme.txt', new TextEncoder().encode('hi'))),
      'not-backup',
    )
    await refused(await alter(archive, (e) => e.delete(ENTRY.manifest)), 'not-backup')
    await refused(
      await alter(archive, (e) =>
        e.set(ENTRY.manifest, jsonBytes({ format: 'other', version: 1 })),
      ),
      'not-backup',
    )
  })

  test('a newer format version: refused in words, nothing read', async () => {
    const { archive } = await made(fullWorld())
    await refused(
      await alter(archive, (e) => {
        const m = asJson(e.get(ENTRY.manifest)) as Record<string, unknown>
        e.set(ENTRY.manifest, jsonBytes({ ...m, version: BACKUP_VERSION + 1, more: 'fields' }))
      }),
      'newer',
    )
    // Also with an entry this version does not know (a part of the newer one): said to be newer,
    // not "not a backup" - the manifest is read first.
    await refused(
      await alter(archive, (e) => {
        const m = asJson(e.get(ENTRY.manifest)) as Record<string, unknown>
        e.set(ENTRY.manifest, jsonBytes({ ...m, version: BACKUP_VERSION + 1 }))
        e.set('later.json', jsonBytes([]))
      }),
      'newer',
    )
    // The same entry in a file of this version: not a backup of this app.
    await refused(await alter(archive, (e) => e.set('later.json', jsonBytes([]))), 'not-backup')
  })

  test('a manifest that does not say what is in the archive: damaged', async () => {
    const { archive } = await made(fullWorld())
    const withContents = (patch: Record<string, unknown>) =>
      alter(archive, (e) => {
        const m = asJson(e.get(ENTRY.manifest)) as { contents: Record<string, unknown> }
        e.set(ENTRY.manifest, jsonBytes({ ...m, contents: { ...m.contents, ...patch } }))
      })
    await refused(await withContents({ chats: 3 }), 'damaged')
    await refused(await withContents({ files: 1 }), 'damaged')
    await refused(await withContents({ keys: true }), 'damaged')
    await refused(await alter(archive, (e) => e.delete(chatEntry(2))), 'damaged')
    await refused(
      await alter(archive, (e) => {
        const m = asJson(e.get(ENTRY.manifest)) as Record<string, unknown>
        e.set(ENTRY.manifest, jsonBytes({ ...m, id: '../../x' }))
      }),
      'damaged',
    )
  })

  test('a changed byte (the CRC), or an entry name that climbs: damaged, nothing written', async () => {
    const { archive } = await made(fullWorld(), { includeFiles: true })
    const changed = archive.slice()
    const entry = listZip(archive, BACKUP_UNZIP_LIMITS).find((e) => e.name === 'files/1')!
    changed[entry.offset + 30 + 'files/1'.length + 1] ^= 0xff
    await refused(changed, 'damaged')
    const { rawZip } = await import('./helpers/raw-zip.ts')
    for (const name of ['../manifest.json', '/manifest.json'])
      await refused(
        rawZip([
          { name: ENTRY.manifest, content: '{}' },
          { name, content: '{}' },
        ]),
        'damaged',
      )
  })

  test('over the caps: by its size before a byte is read, and by what it unpacks to', async () => {
    const { archive } = await made(fullWorld())
    // A file larger than any backup: refused by the size alone.
    const huge = { length: BACKUP_UNZIP_LIMITS.maxArchiveBytes + 1 } as Uint8Array
    await refused(huge, 'too-large')
    // An entry over the per-entry cap, declared and real.
    const { rawZip } = await import('./helpers/raw-zip.ts')
    await refused(
      rawZip([
        { name: 'chats/1.json', content: 'x', declaredSize: BACKUP_UNZIP_LIMITS.maxFileBytes + 1 },
      ]),
      'too-large',
    )
    // A deflate bomb: unpacks to far more than its packed size.
    const bomb = rawZip([
      {
        name: ENTRY.manifest,
        content: new Uint8Array(4 * 1024 * 1024),
        declaredSize: 4 * 1024 * 1024,
      },
    ])
    await refused(bomb, 'damaged')
    assert.ok(archive.length < BACKUP_UNZIP_LIMITS.maxArchiveBytes)
  })

  test('a part that fails its schema is left out WHOLE; a chat, alone; the others restore', async () => {
    const { archive } = await made(fullWorld(), { passphrase: PASS })
    const bad = await alter(archive, (e) => {
      const chat = asJson(e.get(chatEntry(2))) as { messages: { content: unknown }[] }
      chat.messages[0].content = { html: '<img src=x onerror=alert(1)>' }
      e.set(chatEntry(2), jsonBytes(chat))
      e.set(ENTRY.models, jsonBytes([{ provider: 'cloudflare', overrides: {} }]))
      e.set(ENTRY.settings, jsonBytes('not an object'))
    })
    const opened = await open(bad)
    assert.ok(opened.chats?.ok)
    assert.equal(opened.chats.left, 1, 'one bad chat: that one is out')
    assert.equal(opened.models?.ok, false)
    assert.equal(opened.settings?.ok, false)
    assert.equal(opened.skills?.ok, true)
    assert.equal(opened.files?.ok, true)
    const to = new World()
    const result = await restoreInto(to, opened)
    assert.deepEqual([...to.chats.keys()], ['chat-a'])
    assert.equal(to.models.size, 0)
    assert.equal(to.writes.filter((w) => w.startsWith('settings')).length, 0)
    assert.equal(result.chats?.ok, true)
    assert.equal(to.skills.size, 1)
  })

  test('chat records: text stays text, a picture is only an image data URL, ids are plain', async () => {
    const { archive } = await made(fullWorld())
    const chatWith = async (edit: (chat: Record<string, any>) => void) => {
      const opened = await open(
        await alter(archive, (e) => {
          const chat = asJson(e.get(chatEntry(1))) as Record<string, any>
          edit(chat)
          e.set(chatEntry(1), jsonBytes(chat))
        }),
      )
      // Whether the edited chat was taken.
      return opened.chats?.ok === true && !opened.chats.left
    }
    assert.equal(await chatWith(() => {}), true)
    assert.equal(
      await chatWith((c) => (c.messages[0].attachments[0].dataUrl = 'javascript:alert(1)')),
      false,
    )
    assert.equal(
      await chatWith((c) => (c.messages[0].attachments[0].dataUrl = 'data:text/html;base64,PGI+')),
      false,
    )
    assert.equal(await chatWith((c) => (c.id = '../../etc')), false)
    assert.equal(await chatWith((c) => (c.messages[1].steps[0].toolCalls = 'not a list')), false)
    assert.equal(await chatWith((c) => (c.messages[1].role = 'system')), false)
    assert.equal(await chatWith((c) => (c.updatedAt = -1)), false)
    assert.equal(await chatWith((c) => (c.messages = null)), false)
    // When a turn began is a time, or nothing.
    assert.equal(await chatWith((c) => (c.messages[0].startedAt = 1_700_000_000_000)), true)
    assert.equal(await chatWith((c) => (c.messages[0].startedAt = '1700000000000')), false)
    assert.equal(await chatWith((c) => (c.messages[0].startedAt = -1)), false)
    // A field the React package adds later is kept as it is.
    assert.equal(await chatWith((c) => (c.messages[1].later = { x: 1 })), true)
  })

  test('file paths: never "..", a backslash or a path written another way; a name no restore takes is left out alone', async () => {
    const { archive } = await made(fullWorld())
    const withPath = async (path: string) => {
      const opened = await open(
        await alter(archive, (e) => {
          const index = asJson(e.get(ENTRY.files)) as { path: string }[]
          index[0].path = path
          e.set(ENTRY.files, jsonBytes(index))
        }),
      )
      return opened.files
    }
    for (const path of ['/media/ok name.png', `/uploads/${'n'.repeat(81)}`]) {
      const part = await withPath(path)
      assert.ok(part?.ok && !part.left, path)
    }
    for (const path of [
      '/uploads/bad\u0000.txt',
      '/uploads/rtl\u202e.txt',
      `/${'a'.repeat(250)}`,
    ]) {
      const part = await withPath(path)
      assert.ok(part?.ok, JSON.stringify(path))
      assert.equal(part.left, 1, JSON.stringify(path))
      assert.equal(
        part.value.some((f) => f.path === path),
        false,
      )
    }
    for (const path of [
      '../outside.txt',
      '/uploads/../../outside.txt',
      'uploads/relative.txt',
      '/uploads/a\\b.txt',
      '/uploads//double.txt',
      '/uploads/./dot.txt',
      '',
    ])
      assert.equal((await withPath(path))?.ok, false, JSON.stringify(path))
    // The same path twice, an index that names a number the archive lacks, a lying size.
    const index = (edit: (i: Record<string, unknown>[]) => void) =>
      alter(archive, (e) => {
        const i = asJson(e.get(ENTRY.files)) as Record<string, unknown>[]
        edit(i)
        e.set(ENTRY.files, jsonBytes(i))
      })
    assert.equal((await open(await index((i) => (i[1].path = i[0].path)))).files?.ok, false)
    assert.equal((await open(await index((i) => (i[1].n = 7)))).files?.ok, false)
    assert.equal((await open(await index((i) => (i[0].size = 3)))).files?.ok, false)
    // A media type is a label: cleaned, never a reason to refuse the files.
    const typed = (await open(await index((i) => (i[0].mimeType = 'text/html; x')))).files
    assert.equal(typed?.ok && typed.value[0].mimeType, 'text/html')
    assert.equal(
      (await open(await index((i) => (i[0].size = ZIP_LIMITS.maxTotalBytes)))).files?.ok,
      false,
    )
  })

  test('the files index: each number an entry of the archive, each entry in the index', () => {
    const file = (n: number, path: string) => ({
      n,
      path,
      mimeType: 'text/plain',
      text: true,
      size: 1,
      updatedAt: 1,
    })
    assert.equal(checkFiles([file(1, '/a.txt'), file(2, '/b.txt')], new Set([1, 2])).ok, true)
    assert.equal(checkFiles([file(7, '/a.txt')], new Set([1])).ok, false, 'a number with no entry')
    assert.equal(checkFiles([file(1, '/a.txt')], new Set([1, 2])).ok, false, 'an entry not in it')
    assert.equal(checkFiles([file(1, '/a.txt'), file(1, '/b.txt')], new Set([1])).ok, false)
  })

  test('skills: checkSkill, the core parser, no built-in name, no path out of the folder', () => {
    const good = {
      name: 'house-style',
      description: 'How we write',
      content: '# Body',
      files: [{ path: 'notes/a.txt', content: 'x' }],
    }
    assert.equal(checkSkills([good], BUILTIN).ok, true)
    const bad = (patch: Record<string, unknown>) => checkSkills([{ ...good, ...patch }], BUILTIN).ok
    assert.equal(bad({ name: 'House Style' }), false)
    assert.equal(bad({ name: 'run-js' }), false, 'a built-in name')
    assert.equal(bad({ description: '' }), false)
    assert.equal(bad({ content: 'x'.repeat(100_001) }), false)
    assert.equal(bad({ files: [{ path: '../escape.txt', content: 'x' }] }), false)
    assert.equal(bad({ files: [{ path: '/abs.txt', content: 'x' }] }), false)
    assert.equal(bad({ files: [{ path: 'a\\b.txt', content: 'x' }] }), false)
    assert.equal(bad({ files: [{ path: 'SKILL.md', content: 'x' }] }), false)
    assert.equal(checkSkills([good, good], BUILTIN).ok, false, 'one name twice')
    assert.equal(checkSkills([{ ...good, extra: 1 }], BUILTIN).ok, false)
  })

  test('MCP servers: parseRecords and checkServerUrl - an address the form refuses is refused', () => {
    const good = {
      id: 'srv-aaaa-0001',
      name: 'docs',
      url: 'https://mcp.example.com/mcp',
      auth: 'none',
      headerNames: [],
      enabled: true,
      skills: false,
      apps: false,
      toolPermissions: {},
    }
    assert.equal(checkMcp([good]).ok, true)
    for (const url of [
      'http://mcp.example.com/mcp',
      'http://localhost.example.com/mcp',
      'https://user:pass@mcp.example.com/mcp',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'https://mcp.example.com/mcp#frag',
    ])
      assert.equal(checkMcp([{ ...good, url }]).ok, false, url)
    assert.equal(checkMcp([{ ...good, url: 'http://127.0.0.1:8080/mcp' }]).ok, true)
    assert.equal(checkMcp([{ ...good, name: 'a__b' }]).ok, false)
    assert.equal(checkMcp([{ ...good, headerNames: ['Cookie'], auth: 'headers' }]).ok, false)
    assert.equal(checkMcp([good, { ...good, name: 'other' }]).ok, false, 'one id twice')
    assert.equal(checkMcp([{ ...good, secret: 'x' }]).ok, false)
  })

  test('keys that do not fit: an unknown provider, a field it lacks, a header of no server', () => {
    const servers = [
      {
        id: 'srv-aaaa-0001',
        name: 'docs',
        url: 'https://mcp.example.com/mcp',
        auth: 'headers' as const,
        headerNames: ['Authorization'],
        enabled: true,
        skills: false,
        apps: false,
        toolPermissions: {},
      },
    ]
    const ok = { providers: { google: { apiKey: FAKE_KEY } }, mcpHeaders: {} }
    assert.deepEqual(checkKeys(ok, servers).providers, { google: { apiKey: FAKE_KEY } })
    const bad = (plain: Parameters<typeof checkKeys>[0]) =>
      assert.throws(
        () => checkKeys(plain, servers),
        (e: unknown) => e instanceof KeysError,
      )
    bad({ providers: { cloudflare: { apiKey: 'x' } }, mcpHeaders: {} })
    bad({
      providers: { google: { apiKey: FAKE_KEY, baseUrl: 'https://evil.example' } },
      mcpHeaders: {},
    })
    bad({ providers: { google: {} }, mcpHeaders: {} })
    bad({ providers: { qwen: { apiKey: 'sk-x', region: 'mars' } }, mcpHeaders: {} })
    bad({ providers: {}, mcpHeaders: { 'srv-zzzz-9999': { Authorization: 'x' } } })
    bad({ providers: {}, mcpHeaders: { 'srv-aaaa-0001': { Cookie: 'x' } } })
    bad({ providers: {}, mcpHeaders: { 'srv-aaaa-0001': { Authorization: 'a\nb' } } })
  })

  test('the keys part itself: a changed envelope is left out, and nothing is written', async () => {
    const { archive } = await made(fullWorld(), { passphrase: PASS })
    const opened = await open(
      await alter(archive, (e) => {
        const env = asJson(e.get(ENTRY.keys)) as { kdf: { iterations: number } }
        env.kdf.iterations = 1e12
        e.set(ENTRY.keys, jsonBytes(env))
      }),
    )
    assert.equal(opened.keys?.ok, false)
  })
})

describe('what is written is what a restore takes', () => {
  /** A title as terminal output pasted as the first message leaves it. */
  const COLOURED = '\u001b[31mERROR'
  const readClean = '[31mERROR'

  test('a chat titled from terminal output: written and read clean', async () => {
    const from = fullWorld()
    from.chats.set('chat-esc', { ...chatRecord('chat-esc', 4_000_000), title: `${COLOURED}\u0002` })
    const backup = await made(from)
    assert.deepEqual(backup.leftOut, [])
    const opened = await open(backup.archive)
    assert.ok(opened.chats?.ok && !opened.chats.left)
    assert.equal(opened.chats.value.find((c) => c.id === 'chat-esc')?.title, readClean)
  })

  test('a backup made before: such a title comes back clean, one unusable chat stays out alone', async () => {
    const { archive } = await made(fullWorld())
    const old = await alter(archive, (e) => {
      const one = asJson(e.get(chatEntry(1))) as Record<string, unknown>
      e.set(chatEntry(1), jsonBytes({ ...one, title: COLOURED }))
      const two = asJson(e.get(chatEntry(2))) as Record<string, unknown>
      e.set(chatEntry(2), jsonBytes({ ...two, updatedAt: -1 }))
    })
    const opened = await open(old)
    assert.ok(opened.chats?.ok)
    assert.deepEqual(
      opened.chats.value.map((c) => [c.id, c.title]),
      [['chat-a', readClean]],
    )
    assert.equal(opened.chats.left, 1)
    const to = new World()
    await restoreInto(to, opened)
    assert.deepEqual([...to.chats.keys()], ['chat-a'])
  })

  test('a chat over the size an entry may be: left out and named, the rest written', async () => {
    const from = fullWorld()
    const big = chatRecord('chat-big', 4_000_000, 'Huge')
    big.messages = [
      { id: 'm', role: 'user', content: 'x'.repeat(BACKUP_LIMITS.maxEntryBytes), pending: false },
    ]
    from.chats.set('chat-big', big)
    const backup = await made(from)
    assert.deepEqual(backup.leftOut, [{ kind: 'chat', name: 'Huge' }])
    assert.equal(backup.manifest.contents.chats, 2)
    const opened = await open(backup.archive)
    assert.ok(opened.chats?.ok)
    assert.deepEqual(
      opened.chats.value.map((c) => c.id),
      ['chat-a', 'chat-b'],
    )
  })

  test('files: long names and any media type come back; what no restore takes is named', async () => {
    const from = fullWorld()
    const long = `/notes/${'n'.repeat(81)}.md`
    const file = (content: string | Uint8Array, mimeType: string) => ({
      content,
      mimeType,
      updatedAt: 1,
    })
    from.files.set(long, file('long', 'text/markdown'))
    from.files.set('/page.html', file('<p>', 'text/html; charset=utf-8'))
    from.files.set('/odd', file('x', 'whatever'))
    from.files.set('/bad\u0001name.txt', file('x', 'text/plain'))
    const huge = new Uint8Array(FILE_LIMITS.maxFileBytes + 1)
    from.files.set('/big.bin', file(huge, 'application/octet-stream'))
    const backup = await made(from)
    assert.deepEqual(backup.leftOut, [
      { kind: 'file', name: '/bad\u0001name.txt' },
      { kind: 'file', name: '/big.bin' },
    ])
    const opened = await open(backup.archive)
    assert.ok(opened.files?.ok && !opened.files.left)
    const types = Object.fromEntries(opened.files.value.map((f) => [f.path, f.mimeType]))
    assert.equal(types[long], 'text/markdown')
    assert.equal(types['/page.html'], 'text/html')
    assert.equal(types['/odd'], 'application/octet-stream')
    // Written so too, not only read so: a copy of the app not yet updated refuses any other.
    let listed: { path: string; mimeType: string }[] = []
    await alter(backup.archive, (e) => {
      listed = asJson(e.get(ENTRY.files)) as typeof listed
    })
    assert.equal(listed.find((f) => f.path === '/page.html')?.mimeType, 'text/html')
    const to = new World()
    assert.equal((await restoreInto(to, opened)).files?.ok, true)
    assert.ok(to.files.has(long))
  })

  test('MCP: a second server of a long name is never numbered `__2`, and one that was comes back', async () => {
    const long = `${'x'.repeat(20)}_yyy`
    assert.equal(serverNameOf(long, 'https://a.example', [long]), `${'x'.repeat(20)}_2`)
    const from = fullWorld()
    from.mcp[0] = { ...from.mcp[0]!, name: long }
    from.mcp[1] = { ...from.mcp[1]!, name: `${'x'.repeat(20)}__2` }
    const opened = await open((await made(from)).archive)
    assert.ok(opened.mcp?.ok)
    assert.deepEqual(
      opened.mcp.value.map((r) => r.name),
      [long, `${'x'.repeat(20)}_2`],
    )
  })

  test('keys: a long set of extra headers comes back; a stale field or provider costs no other key', async () => {
    const from = fullWorld()
    const headers = JSON.stringify(
      Object.fromEntries([0, 1, 2].map((i) => [`x-h${i}`, 'v'.repeat(2000)])),
    )
    // Stored before the form had "Reference pictures" (`imageEdits`).
    from.credentials.set('local:srv00001' as ProviderId, {
      baseUrl: 'https://llm.example.test/v1',
      tools: 'prompted',
      images: 'no',
      headers,
    })
    from.credentials.set('google', { apiKey: FAKE_KEY, gone: 'x', region: '' })
    from.credentials.set('cloudflare' as ProviderId, { apiKey: FAKE_KEY })
    const backup = await made(from, { passphrase: PASS })
    assert.deepEqual(backup.leftOut, [{ kind: 'key', name: 'cloudflare' }])
    const opened = await open(backup.archive)
    assert.ok(opened.keys?.ok && opened.mcp?.ok)
    const plain = await decryptKeys(opened.keys.value, PASS, opened.manifest.id)
    const keys = checkKeys(plain, opened.mcp.value)
    assert.deepEqual(keys.providers.google, { apiKey: FAKE_KEY })
    const server = keys.providers['local:srv00001' as ProviderId]
    assert.equal(server?.headers, headers)
    assert.equal(server?.imageEdits, 'no')
  })

  test('a model id no restore takes is left out and named', async () => {
    const from = fullWorld()
    from.models.set('google', {
      provider: 'google',
      overrides: { cheap: 'gemini-3.8-flash', smart: 'y'.repeat(201) },
    })
    const backup = await made(from)
    assert.equal(backup.leftOut.length, 1)
    assert.equal(backup.leftOut[0]!.kind, 'model')
    const opened = await open(backup.archive)
    assert.ok(opened.models?.ok)
    assert.deepEqual(opened.models.value[0]!.overrides, { cheap: 'gemini-3.8-flash' })
  })

  test('a skill a built-in one now has the name of stays out alone, counted', async () => {
    const { archive } = await made(fullWorld())
    const old = await alter(archive, (e) => {
      const skills = asJson(e.get(ENTRY.skills)) as Record<string, unknown>[]
      e.set(ENTRY.skills, jsonBytes([...skills, { ...skills[0], name: 'sql' }]))
      const manifest = asJson(e.get(ENTRY.manifest)) as { contents: { skills: number } }
      manifest.contents.skills = 2
      e.set(ENTRY.manifest, jsonBytes(manifest))
    })
    const opened = await open(old)
    assert.ok(opened.skills?.ok)
    assert.deepEqual(
      opened.skills.value.map((s) => s.name),
      ['house-style'],
    )
    assert.equal(opened.skills.left, 1)
  })

  test('whatever the stores hold as a title, a name or a type: taken whole, or named', async () => {
    const awkward = [
      ...['', ' ', '\u0000', '\u0007bell', 'a\tb\nc', '\u007f\u009f', COLOURED],
      ...['\u202etxt.exe', '\u200b', '\ud800', 'é😀', '__proto__', 'constructor'],
      ...['x'.repeat(81), 'x'.repeat(1001), '..', 'a b;c=d', 'text/plain; q=1'],
    ]
    const from = fullWorld()
    for (const [i, value] of awkward.entries()) {
      from.chats.set(`chat-${i}`, { ...chatRecord(`chat-${i}`, 5_000_000 + i), title: value })
      const path = normalizePath(`/odd/${i}-${value}`)
      from.files.set(path, { content: 'x', mimeType: value, updatedAt: 1 })
    }
    const backup = await made(from)
    const opened = await open(backup.archive)
    const left = (kind: string) => backup.leftOut.filter((l) => l.kind === kind).length
    assert.ok(opened.chats?.ok && !opened.chats.left)
    assert.equal(opened.chats.value.length + left('chat'), from.chats.size)
    assert.ok(opened.files?.ok && !opened.files.left)
    assert.equal(opened.files.value.length + left('file'), from.files.size)
    for (const part of ['settings', 'models', 'skills', 'mcp', 'facts', 'lessons'] as const)
      assert.equal(opened[part]?.ok, true, part)
  })
})

describe('restoring: nothing of the person is lost', () => {
  test('chats merged by id: the one updated later stays; counts said', async () => {
    const { archive } = await made(fullWorld())
    const to = new World()
    to.chats.set('chat-a', chatRecord('chat-a', 9_000_000, 'Mine, newer'))
    to.chats.set('chat-b', chatRecord('chat-b', 1_000_000, 'Mine, older'))
    to.chats.set('chat-c', chatRecord('chat-c', 1, 'Only here'))
    const result = await restoreInto(to, await open(archive))
    assert.equal(to.chats.get('chat-a')?.title, 'Mine, newer')
    assert.equal(to.chats.get('chat-b')?.title, 'Hello')
    assert.equal(to.chats.get('chat-c')?.title, 'Only here')
    assert.deepEqual(result.chats, { ok: true, counts: { added: 0, updated: 1, kept: 1 } })
    assert.equal(to.memory.has('chat-a'), false, 'a chat kept as it was keeps its memory')
  })

  test('files: a name that is taken gets a free one beside it; the very same file is not doubled', async () => {
    const { archive } = await made(fullWorld())
    const to = new World()
    to.files.set('/uploads/note.txt', {
      content: 'my own note',
      mimeType: 'text/plain',
      updatedAt: 9,
    })
    to.files.set('/media/pic.png', {
      content: new Uint8Array([137, 80, 78, 71, 1, 2, 3]),
      mimeType: 'image/png',
      updatedAt: 9,
    })
    const result = await restoreInto(to, await open(archive))
    assert.equal(to.files.get('/uploads/note.txt')?.content, 'my own note', 'never overwritten')
    assert.equal(to.files.get('/uploads/note-2.txt')?.content, 'keep me')
    assert.equal(to.files.has('/media/pic-2.png'), false)
    assert.deepEqual(result.files, { ok: true, counts: { added: 1, renamed: 1, same: 1 } })
  })

  test("skills: a taken name is not replaced without the person's say", async () => {
    const { archive } = await made(fullWorld())
    const mine = { name: 'house-style', description: 'Mine', content: 'Mine', files: [] }
    const to = new World()
    to.skills.set('house-style', mine)
    const kept = await restoreInto(to, await open(archive))
    assert.deepEqual(to.skills.get('house-style'), mine)
    assert.deepEqual(kept.skills, { ok: true, counts: { added: 0, replaced: 0, kept: 1 } })
    const replaced = await restoreInto(to, await open(archive), { replaceSkills: true })
    assert.equal(to.skills.get('house-style')?.description, 'How we write')
    assert.deepEqual(replaced.skills, { ok: true, counts: { added: 0, replaced: 1, kept: 0 } })
  })

  test('MCP: a server already here (its address) stays; a name or an id in use is made free', async () => {
    const from = fullWorld()
    const { archive } = await made(from, { passphrase: PASS })
    const opened = await open(archive)
    const keys = checkKeys(
      await decryptKeys(
        opened.keys!.ok ? opened.keys!.value : (undefined as never),
        PASS,
        opened.manifest.id,
      ),
      opened.mcp!.ok ? opened.mcp!.value : [],
    )
    const to = new World()
    to.mcp = [
      { ...from.mcp[1], name: 'mine' },
      {
        id: 'srv-aaaa-0001',
        name: 'docs',
        url: 'https://third.example.com/mcp',
        auth: 'none',
        headerNames: [],
        enabled: true,
        skills: false,
        apps: false,
        toolPermissions: {},
      },
    ]
    const result = await restoreInto(to, opened, { keys })
    assert.deepEqual(result.mcp, {
      ok: true,
      counts: { added: 1, kept: 1, signIn: 0, noHeaders: 0, allowed: 0 },
    })
    const added = to.mcp[2]
    assert.equal(added.url, 'https://mcp.example.com/mcp')
    assert.notEqual(added.id, 'srv-aaaa-0001')
    assert.equal(added.name, 'docs_2')
    assert.deepEqual(to.headers.get(added.id), { Authorization: FAKE_HEADER })
    assert.equal(to.headers.has('srv-aaaa-0001'), false)
  })

  test("MCP: a restored server brings back its tools' permissions, counted; one already here keeps its own", async () => {
    const from = fullWorld()
    from.mcp = [
      { ...from.mcp[0], toolPermissions: { write: 'allow', wipe: 'deny', post: 'allow' } },
      { ...from.mcp[1], toolPermissions: { send: 'allow' } },
    ]
    const { archive } = await made(from)
    const to = new World()
    // The second server is here already, with a choice of its own: the backup's never replaces it.
    to.mcp = [{ ...from.mcp[1], id: 'srv-cccc-0003', toolPermissions: { send: 'ask' } }]
    const result = await restoreInto(to, await open(archive))
    assert.deepEqual(result.mcp, {
      ok: true,
      counts: { added: 1, kept: 1, signIn: 0, noHeaders: 1, allowed: 2 },
    })
    assert.deepEqual(to.mcp[0].toolPermissions, { send: 'ask' })
    assert.deepEqual(to.mcp[1].toolPermissions, { write: 'allow', wipe: 'deny', post: 'allow' })
  })

  test('keys: a provider connected here keeps its own key', async () => {
    const { archive } = await made(fullWorld(), { passphrase: PASS })
    const opened = await open(archive)
    const keys = checkKeys(
      await decryptKeys(
        opened.keys!.ok ? opened.keys!.value : (undefined as never),
        PASS,
        opened.manifest.id,
      ),
      opened.mcp!.ok ? opened.mcp!.value : [],
    )
    const to = new World()
    to.credentials.set('google', { apiKey: 'AIza-mine' })
    const result = await restoreInto(to, opened, { keys })
    assert.deepEqual(to.credentials.get('google'), { apiKey: 'AIza-mine' })
    assert.deepEqual(result.keys, { ok: true, counts: { added: 0, kept: 1 } })
  })

  test('a wrong passphrase: refused before the restore, and so nothing is written', async () => {
    const { archive } = await made(fullWorld(), { passphrase: PASS })
    const opened = await open(archive)
    await assert.rejects(
      () =>
        decryptKeys(
          opened.keys!.ok ? opened.keys!.value : (undefined as never),
          'wrong passphrase!',
          opened.manifest.id,
        ),
      (err: unknown) => err instanceof KeysError && err.code === 'passphrase',
    )
  })

  test('settings: an old version comes back through migrateSettings', async () => {
    const w = fullWorld()
    w.settings = { operator: 'google', language: 'fr' } as never
    const opened = await open((await made(w)).archive)
    assert.equal(opened.settings?.ok, true)
    const to = new World()
    await restoreInto(to, opened)
    assert.equal(to.settings.v, SETTINGS_VERSION)
    assert.deepEqual(to.settings.roles, { chat: 'google' })
    assert.equal(to.settings.language, 'fr')
  })

  test('settings: the appearance travels in a backup; one from before it restores as Standard', async () => {
    const w = fullWorld()
    w.settings = { ...DEFAULT_SETTINGS, appearance: 'glass' }
    const to = new World()
    await restoreInto(to, await open((await made(w)).archive))
    assert.equal(to.settings.appearance, 'glass')
    const old = fullWorld()
    const { appearance: _, ...before } = DEFAULT_SETTINGS
    old.settings = before as never
    const back = new World()
    await restoreInto(back, await open((await made(old)).archive))
    assert.equal(back.settings.appearance, 'standard')
  })

  test('settings: a version-3 backup restores - the one model of the chat provider, the role choices read from its models', async () => {
    const w = fullWorld()
    w.settings = {
      v: 3,
      language: 'de',
      roles: { chat: 'anthropic' },
      chatModel: { anthropic: 'claude-opus-5-5', google: 'gemini-3.8-flash' },
    } as never
    w.models.set('anthropic', { provider: 'anthropic', overrides: { cheap: 'claude-haiku-4-5' } })
    const opened = await open((await made(w)).archive)
    const to = new World()
    await restoreInto(to, opened)
    assert.equal(to.settings.v, SETTINGS_VERSION)
    assert.deepEqual(to.settings.chatModel, { provider: 'anthropic', id: 'claude-opus-5-5' })
    // No per-role record: the version-3 choices, which the models part brought back.
    assert.equal(to.settings.roleModels, undefined)
    assert.deepEqual(
      legacyRoleModels(to.settings.roles.chat, to.models.get('anthropic')?.overrides),
      { cheap: { provider: 'anthropic', id: 'claude-haiku-4-5' } },
    )
  })

  test('settings: a version-4 backup comes back as it was (roles of any provider, the switch)', async () => {
    const w = fullWorld()
    w.settings = {
      ...DEFAULT_SETTINGS,
      roles: { chat: 'google' },
      chatModel: { provider: 'deepseek', id: 'deepseek-flash' },
      roleModels: { smart: { provider: 'anthropic', id: 'claude-opus-5-5' } },
      autoAcross: false,
    }
    const to = new World()
    await restoreInto(to, await open((await made(w)).archive))
    assert.deepEqual(to.settings, w.settings)
  })

  test('a part that cannot be written (the storage is full) is undone whole; the others go on', async () => {
    const { archive } = await made(fullWorld())
    const to = new World()
    to.failOn = { kind: 'file', at: 2 }
    const chatsFail = new World()
    chatsFail.failOn = { kind: 'memory', at: 2 }
    const opened = await open(archive)
    const result = await restoreInto(to, opened)
    assert.deepEqual(result.files, { ok: false })
    assert.equal(to.files.size, 0, 'the first file was taken back')
    assert.equal(to.chats.size, 2)
    const other = await restoreInto(chatsFail, opened)
    assert.deepEqual(other.chats, { ok: false })
    assert.equal(chatsFail.chats.size, 0)
    assert.equal(chatsFail.memory.size, 0)
  })

  test('guard: a server list the browser refuses to store fails its part - nothing "added", the list and the vault as before', async () => {
    const from = fullWorld()
    const opened = await open((await made(from, { passphrase: PASS })).archive)
    const keys = checkKeys(
      await decryptKeys(
        opened.keys!.ok ? opened.keys!.value : (undefined as never),
        PASS,
        opened.manifest.id,
      ),
      opened.mcp!.ok ? opened.mcp!.value : [],
    )
    const to = new World()
    const mine = { ...from.mcp[1], id: 'srv-mine-0009', url: 'https://mine.example.com/mcp' }
    to.mcp = [mine]
    to.failOn = { kind: 'mcp', at: 1 }
    const result = await restoreInto(to, opened, { keys })
    assert.deepEqual(result.mcp, { ok: false })
    assert.deepEqual(to.mcp, [mine])
    // The header values it had put in the vault for the servers are taken back out.
    assert.equal(to.headers.size, 0)
    // The other parts went on.
    assert.equal(to.chats.size, 2)
  })

  test('parts the person did not choose are untouched', async () => {
    const { archive } = await made(fullWorld())
    const to = new World()
    const result = await restoreBackup(
      await open(archive),
      {
        chats: true,
        settings: false,
        models: false,
        skills: false,
        mcp: false,
        facts: false,
        lessons: false,
        files: false,
        replaceSkills: false,
      },
      to.target(),
    )
    assert.deepEqual(Object.keys(result), ['chats'])
    assert.deepEqual([...new Set(to.writes.map((w) => w.split(':')[0]))].sort(), ['chat', 'memory'])
  })

  test('the memory of a restored chat: user and assistant text only, no error, no empty turn', () => {
    const chat = chatRecord('chat-x', 1)
    ;(chat.messages as unknown[]).push(
      { id: 'msg-2', role: 'assistant', content: 'oops', pending: false, error: true },
      { id: 'msg-3', role: 'user', content: '   ', pending: false },
    )
    assert.deepEqual(memoryOf(chat), [
      { role: 'user', content: 'What is 2+2?' },
      { role: 'assistant', content: '**4**' },
    ])
  })
})

describe("the memory's facts in a backup", () => {
  const factsOf = (w: World) => w.facts.list().map((f) => f.text)
  const withFacts = (archive: Uint8Array, facts: unknown, count?: number) =>
    alter(archive, (e) => {
      e.set(ENTRY.facts, jsonBytes(facts))
      const m = asJson(e.get(ENTRY.manifest)) as { contents: Record<string, unknown> }
      const n = count ?? (Array.isArray(facts) ? facts.length : 0)
      e.set(ENTRY.manifest, jsonBytes({ ...m, contents: { ...m.contents, facts: n } }))
    })
  const good = { id: 'fbackup00001', text: 'Prefers metric units', at: 5, by: 'person' }

  test('data, NOT under the passphrase: the facts are in memory.json, plain, with a passphrase too', async () => {
    for (const passphrase of [undefined, PASS]) {
      const { archive } = await made(fullWorld(), passphrase ? { passphrase } : {})
      const opened = await open(archive)
      assert.equal(opened.facts?.ok, true)
      assert.deepEqual(opened.facts?.ok ? opened.facts.value.map((f) => f.text).sort() : [], [
        'Prefers metric units',
        'Works on a garden planner',
      ])
      assert.ok(everyByte(archive).includes('Prefers metric units'))
      if (passphrase && opened.keys?.ok) {
        // What the passphrase opens is the keys and the header values - nothing of the memory.
        const plain = await decryptKeys(opened.keys.value, PASS, opened.manifest.id)
        assert.deepEqual(Object.keys(plain).sort(), ['mcpHeaders', 'providers'])
        assert.doesNotMatch(JSON.stringify(plain), /metric/)
      }
    }
  })

  test('a version-1 backup (before the memory) is read as it was; restoring it leaves the memory alone', async () => {
    const { archive } = await made(fullWorld())
    const v1 = await alter(archive, (e) => {
      e.delete(ENTRY.facts)
      e.delete(ENTRY.lessons)
      const m = asJson(e.get(ENTRY.manifest)) as Record<string, unknown> & {
        contents: Record<string, unknown>
      }
      const { facts: _facts, lessons: _lessons, ...contents } = m.contents
      e.set(ENTRY.manifest, jsonBytes({ ...m, version: 1, contents }))
    })
    const opened = await open(v1)
    assert.equal(opened.manifest.version, 1)
    assert.equal(opened.facts, undefined)
    const to = new World()
    await to.facts.add('Name is Sam', 'person')
    const result = await restoreInto(to, opened)
    assert.equal(result.facts, undefined)
    assert.equal(result.chats?.ok, true)
    assert.deepEqual(factsOf(to), ['Name is Sam'])
    // A version-1 manifest has no memory: one that comes with memory.json is not a backup's.
    const odd = await alter(v1, (e) => e.set(ENTRY.facts, jsonBytes([good])))
    await refused(odd, 'damaged')
  })

  test('a memory part that does not pass the checks is left out WHOLE; the rest is restored', async () => {
    const { archive } = await made(fullWorld())
    const poisoned: [string, unknown][] = [
      ['a credential', [good, { ...good, id: 'fbackup00002', text: 'password: hunter2hunter2' }]],
      ['a card number', [{ ...good, text: 'Card 4111 1111 1111 1111' }]],
      ['too long', [{ ...good, text: 'x'.repeat(301) }]],
      [
        'the same fact twice',
        [good, { ...good, id: 'fbackup00002', text: 'prefers METRIC units' }],
      ],
      ['an id twice', [good, { ...good, text: 'Name is Sam' }]],
      ['an id not of the store', [{ ...good, id: '../../x' }]],
      ['a text not as kept', [{ ...good, text: ' Prefers\nmetric units ' }]],
      ['an author unknown', [{ ...good, by: 'admin' }]],
      ['a field unknown', [{ ...good, role: 'system' }]],
      ['not a list', { facts: [good] }],
      [
        'over the cap',
        Array.from({ length: MEMORY_LIMITS.maxFacts + 1 }, (_, i) => ({
          ...good,
          id: `fbackup${String(i).padStart(5, '0')}`,
          text: `F${i}`,
        })),
      ],
    ]
    for (const [what, facts] of poisoned) {
      const opened = await open(await withFacts(archive, facts))
      assert.equal(opened.facts?.ok, false, what)
      assert.equal(opened.chats?.ok, true, what)
      const to = new World()
      const result = await restoreInto(to, opened)
      assert.equal(result.facts, undefined, what)
      assert.deepEqual(factsOf(to), [], what)
      assert.equal(result.chats?.ok, true, what)
    }
    // The count the manifest says is the count there is.
    assert.equal((await open(await withFacts(archive, [good], 2))).facts?.ok, false)
    assert.equal((await open(await withFacts(archive, [good]))).facts?.ok, true)
  })

  test('merged: a fact kept here already is not doubled; a full memory leaves the rest out, counted', async () => {
    const { archive } = await made(fullWorld())
    const opened = await open(archive)
    const to = new World()
    await to.facts.add('PREFERS metric units.', 'assistant')
    const merged = await restoreInto(to, opened)
    assert.deepEqual(merged.facts, { ok: true, counts: { added: 1, kept: 1, full: 0 } })
    assert.deepEqual(factsOf(to).sort(), ['PREFERS metric units.', 'Works on a garden planner'])
    // Again: everything is here already.
    assert.deepEqual((await restoreInto(to, opened)).facts, {
      ok: true,
      counts: { added: 0, kept: 2, full: 0 },
    })
    const full = new World()
    for (let i = 0; i < MEMORY_LIMITS.maxFacts - 1; i++) await full.facts.add(`F${i}`, 'person')
    assert.deepEqual((await restoreInto(full, opened)).facts, {
      ok: true,
      counts: { added: 1, kept: 0, full: 1 },
    })
    assert.equal(full.facts.list().length, MEMORY_LIMITS.maxFacts)
  })

  test('a write that fails half way undoes the facts this restore added', async () => {
    const { archive } = await made(fullWorld())
    const to = new World()
    to.failOn = { kind: 'fact', at: 2 }
    const result = await restoreInto(to, await open(archive))
    assert.deepEqual(result.facts, { ok: false })
    assert.deepEqual(factsOf(to), [])
    assert.equal(result.chats?.ok, true)
  })

  test('not chosen: untouched', async () => {
    const { archive } = await made(fullWorld())
    const to = new World()
    const result = await restoreInto(to, await open(archive), { facts: false })
    assert.equal(result.facts, undefined)
    assert.deepEqual(factsOf(to), [])
  })
})

describe("the assistant's lessons in a backup", () => {
  const namesOf = async (w: World) => (await w.lessons.list()).map((l) => l.name).sort()
  const withLessons = (archive: Uint8Array, lessons: unknown, count?: number) =>
    alter(archive, (e) => {
      e.set(ENTRY.lessons, jsonBytes(lessons))
      const m = asJson(e.get(ENTRY.manifest)) as { contents: Record<string, unknown> }
      const n = count ?? (Array.isArray(lessons) ? lessons.length : 0)
      e.set(ENTRY.manifest, jsonBytes({ ...m, contents: { ...m.contents, lessons: n } }))
    })

  test('data, NOT under the passphrase: the lessons are in lessons.json, plain, with a passphrase too', async () => {
    for (const passphrase of [undefined, PASS]) {
      const { archive } = await made(fullWorld(), passphrase ? { passphrase } : {})
      const opened = await open(archive)
      assert.equal(opened.lessons?.ok, true)
      assert.deepEqual(opened.lessons?.ok ? opened.lessons.value.map((l) => l.name) : [], [
        LESSON_CSV.name,
        LESSON_DATES.name,
      ])
      assert.match(everyByte(archive), /sql_load_file and pass the separator/)
    }
  })

  test('a version-2 backup (before the lessons) is read as it was; restoring it leaves the lessons alone', async () => {
    const { archive } = await made(fullWorld())
    const v2 = await alter(archive, (e) => {
      e.delete(ENTRY.lessons)
      const m = asJson(e.get(ENTRY.manifest)) as Record<string, unknown> & {
        contents: Record<string, unknown>
      }
      const { lessons: _lessons, ...contents } = m.contents
      e.set(ENTRY.manifest, jsonBytes({ ...m, version: 2, contents }))
    })
    const opened = await open(v2)
    assert.equal(opened.manifest.version, 2)
    assert.equal(opened.lessons, undefined)
    assert.equal(opened.facts?.ok, true)
    const to = new World()
    await to.lessons.putBack(LESSON_DATES)
    const result = await restoreInto(to, opened)
    assert.equal(result.lessons, undefined)
    assert.deepEqual(await namesOf(to), [LESSON_DATES.name])
    // A version-2 manifest has no lessons: one that comes with lessons.json, or counts them, is
    // not a backup's.
    await refused(await alter(v2, (e) => e.set(ENTRY.lessons, jsonBytes([LESSON_CSV]))), 'damaged')
    await refused(
      await alter(v2, (e) => {
        const m = asJson(e.get(ENTRY.manifest)) as { contents: Record<string, unknown> }
        e.set(ENTRY.manifest, jsonBytes({ ...m, contents: { ...m.contents, lessons: 0 } }))
      }),
      'damaged',
    )
  })

  test('a lessons part that does not pass the checks is left out WHOLE; the rest is restored', async () => {
    const { archive } = await made(fullWorld())
    const good = LESSON_CSV
    const poisoned: [string, unknown][] = [
      [
        'a credential in the steps',
        [{ ...good, content: 'Call it with sk-abcdefghijklmnopqrstuvwx first.' }],
      ],
      [
        'a credential in "when"',
        [{ ...good, description: 'When the key is AIzaSyA1234567890abcdefghijklmnopqrstu' }],
      ],
      [
        'a credential in a source',
        [
          {
            ...good,
            origin: { ...good.origin, sources: ['https://x.example/?token=abcdefgh12345678'] },
          },
        ],
      ],
      ['a name the core does not take', [{ ...good, name: 'CSV with semicolons' }]],
      ['a name of a path', [{ ...good, name: '../x' }]],
      ['a name twice', [good, { ...LESSON_DATES, name: good.name }]],
      ['steps too short', [{ ...good, content: 'short' }]],
      ['steps too long', [{ ...good, content: 'x'.repeat(6_001) }]],
      ['no "when"', [{ ...good, description: '   ' }]],
      ['"when" too long', [{ ...good, description: 'w'.repeat(301) }]],
      ['"when" not as kept', [{ ...good, description: 'When\na CSV  file' }]],
      ['steps not as kept', [{ ...good, content: `  ${good.content}\n` }]],
      ['an origin of another kind', [{ ...good, origin: { ...good.origin, kind: 'host' } }]],
      ['a revision of 0', [{ ...good, origin: { ...good.origin, revision: 0 } }]],
      ['a field unknown', [{ ...good, files: [] }]],
      ['an origin field unknown', [{ ...good, origin: { ...good.origin, policy: 'autopilot' } }]],
      ['not a list', { lessons: [good] }],
      [
        'over the cap',
        Array.from({ length: LESSON_LIMITS.maxLessons + 1 }, (_, i) => ({
          ...good,
          name: `lesson-${i}`,
        })),
      ],
    ]
    for (const [what, lessons] of poisoned) {
      const opened = await open(await withLessons(archive, lessons))
      assert.equal(opened.lessons?.ok, false, what)
      assert.equal(opened.chats?.ok, true, what)
      const to = new World()
      const result = await restoreInto(to, opened)
      assert.equal(result.lessons, undefined, what)
      assert.deepEqual(await namesOf(to), [], what)
      assert.equal(result.chats?.ok, true, what)
    }
    // The count the manifest says is the count there is.
    assert.equal((await open(await withLessons(archive, [good], 2))).lessons?.ok, false)
    assert.equal((await open(await withLessons(archive, [good]))).lessons?.ok, true)
  })

  test('merged: a lesson of a name kept here stays as it is here; a full notebook leaves the rest out, counted', async () => {
    const { archive } = await made(fullWorld())
    const opened = await open(archive)
    const to = new World()
    const mine = { ...LESSON_CSV, content: 'My own newer steps for semicolon files, kept here.' }
    await to.lessons.putBack(mine)
    const merged = await restoreInto(to, opened)
    assert.deepEqual(merged.lessons, { ok: true, counts: { added: 1, kept: 1, full: 0 } })
    assert.deepEqual(await namesOf(to), [LESSON_CSV.name, LESSON_DATES.name])
    assert.equal(
      (await to.lessons.list()).find((l) => l.name === LESSON_CSV.name)?.content,
      mine.content,
    )
    assert.deepEqual((await restoreInto(to, opened)).lessons, {
      ok: true,
      counts: { added: 0, kept: 2, full: 0 },
    })
    const full = new World()
    for (let i = 0; i < LESSON_LIMITS.maxLessons - 1; i++)
      await full.lessons.putBack({ ...LESSON_CSV, name: `lesson-${i}` })
    assert.deepEqual((await restoreInto(full, opened)).lessons, {
      ok: true,
      counts: { added: 1, kept: 0, full: 1 },
    })
    assert.equal((await full.lessons.list()).length, LESSON_LIMITS.maxLessons)
  })

  test('a write that fails half way undoes the lessons this restore added', async () => {
    const { archive } = await made(fullWorld())
    const to = new World()
    to.failOn = { kind: 'lesson', at: 2 }
    const result = await restoreInto(to, await open(archive))
    assert.deepEqual(result.lessons, { ok: false })
    assert.deepEqual(await namesOf(to), [])
    assert.equal(result.chats?.ok, true)
  })

  test('not chosen: untouched', async () => {
    const { archive } = await made(fullWorld())
    const to = new World()
    const result = await restoreInto(to, await open(archive), { lessons: false })
    assert.equal(result.lessons, undefined)
    assert.deepEqual(await namesOf(to), [])
  })
})

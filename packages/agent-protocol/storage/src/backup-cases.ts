// The damaged backups: a good archive of the shared format (src/backup-sample.ts) with ONE thing
// wrong, one case per guard of the reader above the container (the container's own are in
// src/zip-cases.ts). They are the files of fixtures/backup/damaged (scripts/backup-fixtures.ts
// writes them) and the cases of tests/backup.test.ts. A case is either a file that is refused
// whole (`error`) or a part that is left out while every other part is read (`left`); `guard` is
// the `BackupFault` that switches the guard off, which makes the archive read as a good one.
import {
  writeBackupFixedForTests,
  type BackupErrorCode,
  type BackupFault,
  type PartName,
} from '../reference/backup.ts'
import { readZip, writeZip, type IZipLimits } from '../reference/zip.ts'
import { BACKUP_LIMITS, type IBackupLimits } from './backup-spec.ts'
import { craftZip } from './zip-craft.ts'
import {
  SAMPLE_APP_VERSION,
  SAMPLE_CREATED,
  SAMPLE_ID,
  SAMPLE_SEAL,
  sampleContent,
} from './backup-sample.ts'

export type BackupExpect =
  { error: BackupErrorCode; guard: BackupFault } | { left: PartName; guard: BackupFault }

export interface IBackupCase {
  name: string
  note: string
  expect: BackupExpect
  // Limits smaller than a real backup's, where the case needs them.
  limits?: Partial<IBackupLimits>
  build: () => Uint8Array
}

type Entries = Map<string, Uint8Array>

const enc = (v: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(v))
const dec = (b: Uint8Array | undefined): unknown => JSON.parse(new TextDecoder().decode(b))
const zipLimits = (limits: Partial<IBackupLimits> = {}): IZipLimits => {
  const l = { ...BACKUP_LIMITS, ...limits }
  return { ...l, maxFileBytes: Math.max(l.maxEntryBytes, l.maxFileBytes) }
}

export const baseArchive = (withKeys = true): Uint8Array =>
  writeBackupFixedForTests(
    sampleContent('web', withKeys),
    { app: { name: 'web', version: SAMPLE_APP_VERSION }, id: SAMPLE_ID, created: SAMPLE_CREATED },
    SAMPLE_SEAL,
  )

const entriesOf = (zip: Uint8Array): Entries =>
  new Map(readZip(zip, { limits: zipLimits() }).map((f) => [f.name, f.bytes]))

// A case: the good archive, changed by `edit`, packed again.
const edited = (
  edit: (e: Entries) => void,
  limits?: Partial<IBackupLimits>,
): (() => Uint8Array) => {
  return () => {
    const e = entriesOf(baseArchive())
    edit(e)
    return writeZip(
      [...e].map(([name, bytes]) => ({ name, bytes })),
      zipLimits(limits),
    )
  }
}

const change = (e: Entries, name: string, fn: (v: any) => unknown): void => {
  e.set(name, enc(fn(dec(e.get(name)))))
}
const manifest = (e: Entries, fn: (m: any) => void): void =>
  change(e, 'manifest.json', (m) => {
    fn(m)
    return m
  })

const partCase = (
  name: string,
  note: string,
  left: PartName,
  guard: BackupFault,
  edit: (e: Entries) => void,
  limits?: Partial<IBackupLimits>,
): IBackupCase => ({
  name,
  note,
  expect: { left, guard },
  ...(limits ? { limits } : {}),
  build: edited(edit, limits),
})
const errorCase = (
  name: string,
  note: string,
  error: BackupErrorCode,
  guard: BackupFault,
  edit: (e: Entries) => void,
  limits?: Partial<IBackupLimits>,
): IBackupCase => ({
  name,
  note,
  expect: { error, guard },
  ...(limits ? { limits } : {}),
  build: edited(edit, limits),
})

const tooMany = (n: number, make: (i: number) => unknown): unknown[] =>
  Array.from({ length: n }, (_, i) => make(i))

export const BACKUP_CASES: IBackupCase[] = [
  // ---- refused whole
  errorCase('no-manifest', 'an archive without manifest.json', 'not_backup', 'noManifest', (e) =>
    e.delete('manifest.json'),
  ),
  errorCase(
    'manifest-is-not-json',
    'a manifest that is not JSON',
    'not_backup',
    'headFormat',
    (e) => e.set('manifest.json', new TextEncoder().encode('{"format": ')),
  ),
  {
    name: 'name-not-nfc-in-the-shared-format',
    note: 'an entry named with a letter and a combining accent: the shared format is strict about it',
    expect: { error: 'damaged', guard: 'nameNotNfc' },
    build: () =>
      craftZip([
        ...[...entriesOf(baseArchive())].map(([name, data]) => ({ name, data })),
        { name: 'e\u0301.txt', data: new TextEncoder().encode('x') },
      ]),
  },
  errorCase('another-format', 'a manifest of some other format', 'not_backup', 'headFormat', (e) =>
    manifest(e, (m) => {
      m.format = 'example.test/other-backup'
    }),
  ),
  errorCase(
    'version-is-not-a-number',
    'a version that is not a whole number',
    'not_backup',
    'headFormat',
    (e) =>
      manifest(e, (m) => {
        m.version = '1'
      }),
  ),
  errorCase('version-zero', 'version 0', 'not_backup', 'headFormat', (e) =>
    manifest(e, (m) => {
      m.version = 0
    }),
  ),
  errorCase('newer-version', 'a version this reader does not have', 'newer', 'newer', (e) =>
    manifest(e, (m) => {
      m.version = 2
    }),
  ),
  errorCase(
    'entry-of-no-backup',
    'an entry a backup never has',
    'not_backup',
    'foreignEntry',
    (e) => e.set('notes.txt', new TextEncoder().encode('hello')),
  ),
  errorCase(
    'chat-entry-with-a-zero',
    'chats/0.json: a chat is numbered from 1',
    'not_backup',
    'foreignEntry',
    (e) => e.set('chats/0.json', enc({})),
  ),
  errorCase(
    'manifest-has-another-field',
    'a manifest with a field of its own',
    'damaged',
    'manifestShape',
    (e) =>
      manifest(e, (m) => {
        m.extra = true
      }),
  ),
  errorCase(
    'manifest-id-is-not-a-uuid',
    'an id that is not a UUID',
    'damaged',
    'manifestShape',
    (e) =>
      manifest(e, (m) => {
        m.id = 'not-a-uuid'
      }),
  ),
  errorCase(
    'manifest-time-is-not-a-time',
    'a time that is not one',
    'damaged',
    'manifestShape',
    (e) =>
      manifest(e, (m) => {
        m.created = '2026-13-45T99:99:99Z'
      }),
  ),
  errorCase('manifest-count-is-negative', 'a count below 0', 'damaged', 'manifestShape', (e) =>
    manifest(e, (m) => {
      m.contents.skills = -1
    }),
  ),
  errorCase(
    'manifest-counts-more-chats',
    'three chats where the archive has two',
    'damaged',
    'entryCounts',
    (e) =>
      manifest(e, (m) => {
        m.contents.chats = 3
      }),
  ),
  errorCase(
    'archive-has-more-chats',
    'a third chat that the manifest does not count',
    'damaged',
    'entryCounts',
    (e) => e.set('chats/3.json', e.get('chats/2.json')!),
  ),
  errorCase(
    'chats-are-not-numbered-from-1',
    'chats/1 and chats/3 where two are counted',
    'damaged',
    'entryCounts',
    (e) => {
      e.set('chats/3.json', e.get('chats/2.json')!)
      e.delete('chats/2.json')
    },
  ),
  errorCase(
    'manifest-counts-more-files',
    'four files counted where the archive has three',
    'damaged',
    'entryCounts',
    (e) =>
      manifest(e, (m) => {
        m.contents.files = 4
      }),
  ),
  errorCase(
    'file-entry-the-index-lacks',
    'files/9 that no index and no count has',
    'damaged',
    'entryCounts',
    (e) => e.set('files/9', new Uint8Array(3)),
  ),
  errorCase(
    'settings-flag-without-entry',
    'settings counted, settings.json gone',
    'damaged',
    'entryCounts',
    (e) => e.delete('settings.json'),
  ),
  errorCase(
    'settings-entry-without-flag',
    'settings.json that is not counted',
    'damaged',
    'entryCounts',
    (e) =>
      manifest(e, (m) => {
        m.contents.settings = false
      }),
  ),
  errorCase(
    'models-flag-without-entry',
    'models counted, models.json gone',
    'damaged',
    'entryCounts',
    (e) => e.delete('models.json'),
  ),
  errorCase(
    'skills-counted-but-gone',
    'skills counted, skills.json gone',
    'damaged',
    'entryCounts',
    (e) => e.delete('skills.json'),
  ),
  errorCase(
    'skills-entry-not-counted',
    'skills.json where no skill is counted',
    'damaged',
    'entryCounts',
    (e) =>
      manifest(e, (m) => {
        m.contents.skills = 0
      }),
  ),
  errorCase(
    'keys-counted-but-gone',
    'keys counted, keys.enc.json gone',
    'damaged',
    'entryCounts',
    (e) => e.delete('keys.enc.json'),
  ),

  // ---- a part left out whole, the rest read
  partCase('chat-unreadable', 'chats/1.json is not JSON', 'chats', 'partReadable', (e) =>
    e.set('chats/1.json', new TextEncoder().encode('{"id": ')),
  ),
  partCase(
    'chat-with-a-role-of-its-own',
    'a message of the role "tool"',
    'chats',
    'partShape',
    (e) =>
      change(e, 'chats/1.json', (c) => {
        c.messages[0].role = 'tool'
        return c
      }),
  ),
  partCase('message-without-an-id', 'a message without an id', 'chats', 'partShape', (e) =>
    change(e, 'chats/1.json', (c) => {
      delete c.messages[0].id
      return c
    }),
  ),
  partCase(
    'message-id-with-a-tab',
    'a message id that has a tab in it',
    'chats',
    'partShape',
    (e) =>
      change(e, 'chats/1.json', (c) => {
        c.messages[0].id = 'm\t1'
        return c
      }),
  ),
  partCase(
    'legacy-key-of-no-message',
    'an original key for an id the chat has no message of',
    'chats',
    'partShape',
    (e) =>
      change(e, 'chats/1.json', (c) => {
        c.legacyKeys = { 'm%099': 'm\t9' }
        return c
      }),
  ),
  partCase(
    'legacy-key-that-is-an-id',
    'an original key that is a good id (nothing to keep)',
    'chats',
    'partShape',
    (e) =>
      change(e, 'chats/1.json', (c) => {
        c.legacyKeys = { m1: 'm1' }
        return c
      }),
  ),
  partCase(
    'legacy-key-of-another-id',
    'an original key whose encoding is not the id it is given for',
    'chats',
    'partShape',
    (e) =>
      change(e, 'chats/1.json', (c) => {
        c.legacyKeys = { m1: 'a\tb' }
        return c
      }),
  ),
  partCase(
    'legacy-key-of-another-id-made-different',
    'an original key given for an id with a made-different suffix that is not its encoding',
    'chats',
    'partShape',
    (e) =>
      change(e, 'chats/1.json', (c) => {
        c.messages[0].id = 'm1~2'
        c.legacyKeys = { 'm1~2': 'a\tb' }
        return c
      }),
  ),
  partCase('picture-that-is-not-a-picture', 'a data URL of a script', 'chats', 'partShape', (e) =>
    change(e, 'chats/2.json', (c) => {
      c.messages[0].attachments[0].dataUrl = 'data:text/html;base64,PHNjcmlwdD4='
      return c
    }),
  ),
  partCase(
    'chat-with-a-field-of-its-own',
    'a chat record with a field the format does not have',
    'chats',
    'partShape',
    (e) =>
      change(e, 'chats/1.json', (c) => {
        c.pinned = true
        return c
      }),
  ),
  partCase('chat-id-used-twice', 'two chats of one id', 'chats', 'partUnique', (e) =>
    change(e, 'chats/2.json', (c) => {
      c.id = 'chat-0001'
      return c
    }),
  ),
  partCase('chat-id-that-is-not-an-id', 'a chat id with a slash', 'chats', 'partShape', (e) =>
    change(e, 'chats/1.json', (c) => {
      c.id = 'a/b'
      return c
    }),
  ),
  partCase(
    'settings-without-an-app',
    'a settings section no app marked',
    'settings',
    'partShape',
    (e) => e.set('settings.json', enc({ data: { v: 5 } })),
  ),
  partCase('models-not-readable', 'models.json that is not JSON', 'models', 'partReadable', (e) =>
    e.set('models.json', new TextEncoder().encode('[')),
  ),
  partCase('skill-without-content', 'a skill without its text', 'skills', 'partShape', (e) =>
    change(e, 'skills.json', (l) => {
      delete l[0].content
      return l
    }),
  ),
  ...(
    [
      ['skill-name-with-capitals', 'a name with a capital letter', 'Travel-Plan'],
      ['skill-name-with-two-hyphens', 'a name with two hyphens in a row', 'travel--plan'],
      ['skill-name-ending-with-a-hyphen', 'a name that ends with a hyphen', 'travel-'],
      ['skill-name-with-a-space', 'a name with a space', 'travel plan'],
      ['skill-name-too-long', 'a name of 65 characters', 'a'.repeat(65)],
    ] as const
  ).map(([name, note, bad]) =>
    partCase(name, note, 'skills', 'partShape', (e) =>
      change(e, 'skills.json', (l) => {
        l[0].name = bad
        return l
      }),
    ),
  ),
  ...(
    [
      ['skill-file-path-climbs', 'a path that climbs out of the skill', '../outside.md'],
      ['skill-file-path-is-absolute', 'a path with a slash first', '/etc/hosts'],
      ['skill-file-path-with-a-dot-segment', 'a "." segment', 'notes/./a.md'],
      ['skill-file-path-with-a-dot-dot-segment', 'a ".." segment in the middle', 'notes/../a.md'],
      ['skill-file-path-with-an-empty-segment', 'two slashes in a row', 'notes//a.md'],
      ['skill-file-path-ends-with-a-slash', 'a slash last', 'notes/'],
      ['skill-file-path-with-a-backslash', 'a backslash', 'notes\\a.md'],
      ['skill-file-path-with-a-control-character', 'a tab in a path', 'notes/a\tb.md'],
      ['skill-file-path-with-a-delete-character', 'U+007F in a path', 'notes/a\u007fb.md'],
    ] as const
  ).map(([name, note, bad]) =>
    partCase(name, note, 'skills', 'partShape', (e) =>
      change(e, 'skills.json', (l) => {
        l[0].files[0].path = bad
        return l
      }),
    ),
  ),
  partCase('skill-name-used-twice', 'two skills of one name', 'skills', 'partUnique', (e) =>
    change(e, 'skills.json', (l) => {
      l[1].name = l[0].name
      return l
    }),
  ),
  partCase(
    'skill-file-used-twice',
    'two files of one path in a skill',
    'skills',
    'skillFilePaths',
    (e) =>
      change(e, 'skills.json', (l) => {
        l[0].files.push({ ...l[0].files[0] })
        return l
      }),
  ),
  partCase(
    'skills-fewer-than-counted',
    'one skill where the manifest counts two',
    'skills',
    'partCount',
    (e) => change(e, 'skills.json', (l) => l.slice(0, 1)),
  ),
  partCase(
    'mcp-header-that-is-not-a-header',
    'a header name with a space',
    'mcp',
    'partShape',
    (e) =>
      change(e, 'mcp.json', (l) => {
        l[0].headerNames = ['X Api Key']
        return l
      }),
  ),
  partCase(
    'mcp-with-a-value-field',
    'a record with a field the format does not have (a header value)',
    'mcp',
    'partShape',
    (e) =>
      change(e, 'mcp.json', (l) => {
        l[0].headers = { 'X-Api-Key': 'FAKE' }
        return l
      }),
  ),
  partCase(
    'mcp-rule-by-the-tool-name',
    "a rule named by the tool only (the web app's old way): the shared format names the server too",
    'mcp',
    'partShape',
    (e) =>
      change(e, 'mcp.json', (l) => {
        l[0].toolPermissions = { show: 'allow' }
        return l
      }),
  ),
  partCase(
    'mcp-rule-with-no-tool',
    "a rule that is the server's name and two underscores and nothing more",
    'mcp',
    'partShape',
    (e) =>
      change(e, 'mcp.json', (l) => {
        l[0].toolPermissions = { maps__: 'allow' }
        return l
      }),
  ),
  partCase('too-many-mcp-servers', 'fifty-one servers', 'mcp', 'partCap', (e) => {
    e.set(
      'mcp.json',
      enc(
        tooMany(51, (i) => ({
          name: `s${i}`,
          url: 'https://x.example.test/mcp',
          auth: 'none',
          headerNames: [],
          enabled: false,
        })),
      ),
    )
    manifest(e, (m) => {
      m.contents.mcp = 51
    })
  }),
  partCase(
    'fact-by-nobody',
    'a fact by someone who is neither the assistant nor the person',
    'facts',
    'partShape',
    (e) =>
      change(e, 'memory.json', (l) => {
        l[0].by = 'stranger'
        return l
      }),
  ),
  partCase('fact-id-used-twice', 'two facts of one id', 'facts', 'partUnique', (e) =>
    change(e, 'memory.json', (l) => {
      l[1].id = l[0].id
      return l
    }),
  ),
  partCase('lesson-name-used-twice', 'two lessons of one name', 'lessons', 'partUnique', (e) =>
    change(e, 'lessons.json', (l) => [l[0], { ...l[0] }]),
  ),
  partCase('files-index-is-not-a-list', 'files.json that is an object', 'files', 'partShape', (e) =>
    e.set('files.json', enc({ files: [] })),
  ),
  partCase('file-path-climbs', 'a path with ..', 'files', 'filePath', (e) =>
    change(e, 'files.json', (l) => {
      l[0].path = '/notes/../../etc/passwd'
      return l
    }),
  ),
  partCase('file-path-with-a-backslash', 'a path with a backslash', 'files', 'filePath', (e) =>
    change(e, 'files.json', (l) => {
      l[0].path = '/notes\\lisbon.md'
      return l
    }),
  ),
  partCase('file-path-with-an-empty-segment', 'a path with // in it', 'files', 'filePath', (e) =>
    change(e, 'files.json', (l) => {
      l[0].path = '/notes//lisbon.md'
      return l
    }),
  ),
  partCase(
    'file-path-with-a-control-character',
    'a path with a line feed in it',
    'files',
    'filePath',
    (e) =>
      change(e, 'files.json', (l) => {
        l[0].path = '/notes/lis\nbon.md'
        return l
      }),
  ),
  partCase(
    'file-path-is-not-absolute',
    'a path that does not start at the root',
    'files',
    'partShape',
    (e) =>
      change(e, 'files.json', (l) => {
        l[0].path = 'notes/lisbon.md'
        return l
      }),
  ),
  partCase('file-path-used-twice', 'two files of one path', 'files', 'fileIndex', (e) =>
    change(e, 'files.json', (l) => {
      l[1].path = l[0].path
      return l
    }),
  ),
  partCase('file-number-used-twice', 'two files under one number', 'files', 'fileIndex', (e) =>
    change(e, 'files.json', (l) => {
      l[1].n = l[0].n
      return l
    }),
  ),
  partCase(
    'file-number-without-an-entry',
    'a file under a number no entry has',
    'files',
    'fileIndex',
    (e) =>
      change(e, 'files.json', (l) => {
        l[1].n = 77
        return l
      }),
  ),
  partCase(
    'file-size-is-not-the-index-size',
    'a file one byte longer than its index says',
    'files',
    'fileSize',
    (e) =>
      change(e, 'files.json', (l) => {
        l[0].size += 1
        return l
      }),
  ),
  partCase(
    'file-over-the-cap',
    'a file larger than a workspace file may be',
    'files',
    'fileCap',
    (e) => change(e, 'files.json', (l) => l),
    { maxFileBytes: 20, maxEntryBytes: 1_000_000 },
  ),
  partCase(
    'text-that-is-not-text',
    'a file called text whose bytes are not UTF-8',
    'files',
    'fileText',
    (e) => {
      e.set('files/1', Uint8Array.from([0xff, 0xfe, 0xfd]))
      change(e, 'files.json', (l) => {
        l[0].size = 3
        return l
      })
    },
  ),
  partCase(
    'files-add-up-to-more-than-all-may-hold',
    'sizes in the index above the total cap',
    'files',
    'filesTotal',
    (e) =>
      change(e, 'files.json', (l) => {
        for (const f of l) f.size = 10_485_760
        return l
      }),
    { maxTotalBytes: 20_000_000 },
  ),
  partCase(
    'keys-of-another-format',
    'keys that say they belong to the Flutter backup',
    'keys',
    'keysShape',
    (e) =>
      change(e, 'keys.enc.json', (k) => {
        k.format = 'agent.dudko.dev/flutter-demo-backup/keys'
        return k
      }),
  ),
  partCase(
    'keys-with-too-few-rounds',
    'a key derivation of 599999 rounds',
    'keys',
    'keysIterations',
    (e) =>
      change(e, 'keys.enc.json', (k) => {
        k.kdf.iterations = 599_999
        return k
      }),
  ),
  partCase(
    'keys-with-too-many-rounds',
    'a key derivation of 6000001 rounds (it would hang the reader)',
    'keys',
    'keysIterations',
    (e) =>
      change(e, 'keys.enc.json', (k) => {
        k.kdf.iterations = 6_000_001
        return k
      }),
  ),
  partCase('keys-with-a-short-salt', 'a salt of 8 bytes', 'keys', 'keysSizes', (e) =>
    change(e, 'keys.enc.json', (k) => {
      k.kdf.salt = Buffer.alloc(8, 7).toString('base64')
      return k
    }),
  ),
  partCase('keys-not-readable', 'keys.enc.json that is not JSON', 'keys', 'partReadable', (e) =>
    e.set('keys.enc.json', new TextEncoder().encode('not json')),
  ),
]

// storage/fixtures/backup - the archives a backup reader in any language is held to:
//
//   old/       the two formats the apps wrote before the shared one, FROZEN copies of the apps' own
//              fixtures (made by their real writers); never regenerated, only checked by hash
//   new/       archives of the shared format made by the reference writer
//   legacy/    archives that the apps' own writers do not make but their readers take - the OLD
//              formats', and a chat of any format with an id twice (src/legacy-cases.ts): what a
//              reader must not lose
//   hostile/   one archive per guard of the container (src/zip-cases.ts): a refusal each
//   damaged/   one archive per guard above it (src/backup-cases.ts): a refusal, or a part left out
//   index.json every archive with its SHA-256 and what a reader must answer
//   reads.json what a reader of the web app, and of the Flutter app, makes of each readable one
//
//   node --experimental-strip-types scripts/backup-fixtures.ts           # write them
//   node --experimental-strip-types scripts/backup-fixtures.ts --check   # fail when they are stale
//
// A copy under old/ is the file of the app that made it: writing copies it from there once and
// freezes its hash; a check fails if the copy or the app's file changed. The others are rewritten
// from their cases; their bytes may differ between runs of another zlib, so a check compares what a
// reader MAKES of the regenerated archive (its refusal, its read), not the bytes.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import {
  describeBackup,
  openKeys,
  readBackup,
  writeBackupFixedForTests,
  BackupError,
  type IBackupContent,
} from '../reference/backup.ts'
import { BACKUP_CASES, type BackupExpect } from '../src/backup-cases.ts'
import { backupOutcome, zipOutcome, type BackupOutcome } from '../src/backup-outcome.ts'
import {
  SAMPLE_APP_VERSION,
  SAMPLE_CREATED,
  SAMPLE_ID,
  SAMPLE_PASSPHRASE,
  SAMPLE_SEAL,
  sampleContent,
} from '../src/backup-sample.ts'
import { BACKUP_LIMITS, type IBackupLimits } from '../src/backup-spec.ts'
import { FIXTURES_DIR, STORAGE_ROOT } from '../src/paths.ts'
import { LEGACY_CASES, type LegacyExpect } from '../src/legacy-cases.ts'
import { ZIP_CASES } from '../src/zip-cases.ts'
import type { IZipLimits } from '../reference/zip.ts'
import { pretty } from './pretty.ts'

export const BACKUP_FIXTURES = join(FIXTURES_DIR, 'backup')
export const INDEX_FILE = join(BACKUP_FIXTURES, 'index.json')
export const READS_FILE = join(BACKUP_FIXTURES, 'reads.json')
const REPO_ROOT = join(STORAGE_ROOT, '..', '..', '..')

// The apps' own archives, copied once.
const OLD: { file: string; source: string; note: string }[] = [
  ...(
    [
      ['v1', 'web-v1', 'the web app, version 1 (no notes, no lessons)'],
      ['v2', 'web-v2', 'the web app, version 2 (notes)'],
      ['v3', 'web-v3', 'the web app, version 3 (notes and lessons)'],
      ['v3_keys', 'web-v3-keys', 'the web app, version 3, with keys under a passphrase'],
      ['damaged', 'web-damaged', 'the web app: the manifest counts three chats, there are two'],
      [
        'newer',
        'web-newer',
        'the web app: a version-4 manifest over a version-3 file (read since version 4 is)',
      ],
      ['newer5', 'web-newer5', 'the web app: a version 5'],
      ['v4_sites', 'web-v4-sites', "the web app, version 4: a site's headers under the passphrase"],
    ] as const
  ).map(([from, to, note]) => ({
    file: `old/${to}.zip`,
    source: `apps/app-flutter/test/fixtures/web_backup/${from}.zip`,
    note,
  })),
  ...(
    [
      ['v1', 'flutter-v1', 'the Flutter app, version 1'],
      ['v1_keys', 'flutter-v1-keys', 'the Flutter app, version 1, with keys under a passphrase'],
      [
        'damaged',
        'flutter-damaged',
        'the Flutter app: the manifest counts three chats, there are two',
      ],
      ['newer', 'flutter-newer', 'the Flutter app: a version 2'],
      [
        'v1_sites',
        'flutter-v1-sites',
        "the Flutter app, version 1: a site's headers under the passphrase",
      ],
    ] as const
  ).map(([from, to, note]) => ({
    file: `old/${to}.zip`,
    source: `apps/app/tests/fixtures/flutter-backup/${from}.zip`,
    note,
  })),
]

const emptyContent = (): IBackupContent => ({})

// The shared format's archives.
const NEW: { file: string; note: string; make: () => Uint8Array }[] = [
  {
    file: 'new/full-web.zip',
    note: 'made by the web app: every part, the keys under the passphrase',
    make: () =>
      writeBackupFixedForTests(
        sampleContent('web', true),
        {
          app: { name: 'web', version: SAMPLE_APP_VERSION },
          id: SAMPLE_ID,
          created: SAMPLE_CREATED,
        },
        SAMPLE_SEAL,
      ),
  },
  {
    file: 'new/full-flutter.zip',
    note: 'made by the Flutter app: its settings and model choice are its own',
    make: () =>
      writeBackupFixedForTests(
        sampleContent('flutter'),
        {
          app: { name: 'flutter', version: SAMPLE_APP_VERSION },
          id: SAMPLE_ID,
          created: SAMPLE_CREATED,
        },
        SAMPLE_SEAL,
      ),
  },
  {
    file: 'new/empty.zip',
    note: 'nothing but the manifest',
    make: () =>
      writeBackupFixedForTests(
        emptyContent(),
        {
          app: { name: 'web', version: SAMPLE_APP_VERSION },
          id: SAMPLE_ID,
          created: SAMPLE_CREATED,
        },
        SAMPLE_SEAL,
      ),
  },
]

export interface IIndexEntry {
  file: string
  group: 'old' | 'new' | 'legacy' | 'hostile' | 'damaged'
  note: string
  sha256: string
  // old: where the app keeps it
  source?: string
  // Limits smaller than a real backup's, where the case needs them (a reader takes them as given).
  limits?: Partial<IBackupLimits | IZipLimits>
  // hostile: what the CONTAINER reader answers; damaged: what the backup reader answers.
  expect?: { error: string; guard: string | null } | BackupExpect | LegacyExpect
}

export interface IIndexFile {
  protocolVersion: '1'
  passphrase: string
  archives: IIndexEntry[]
}

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

export interface IBuilt {
  entry: IIndexEntry
  bytes: Uint8Array
}

// Every archive, made (the old ones read from the apps' fixtures).
export const buildAll = (): IBuilt[] => {
  const out: IBuilt[] = []
  for (const o of OLD) {
    const bytes = new Uint8Array(readFileSync(join(REPO_ROOT, o.source)))
    out.push({
      bytes,
      entry: { file: o.file, group: 'old', note: o.note, sha256: sha256(bytes), source: o.source },
    })
  }
  for (const n of NEW) {
    const bytes = n.make()
    out.push({
      bytes,
      entry: { file: n.file, group: 'new', note: n.note, sha256: sha256(bytes) },
    })
  }
  for (const c of LEGACY_CASES) {
    const bytes = c.build()
    out.push({
      bytes,
      entry: {
        file: `legacy/${c.name}.zip`,
        group: 'legacy',
        note: c.note,
        sha256: sha256(bytes),
        expect: c.expect,
      },
    })
  }
  for (const c of ZIP_CASES) {
    const bytes = c.zip()
    const limits = c.limits
    out.push({
      bytes,
      entry: {
        file: `hostile/${c.name}.zip`,
        group: 'hostile',
        note: c.note,
        sha256: sha256(bytes),
        ...(limits ? { limits } : {}),
        expect: { error: c.code, guard: c.guard },
      },
    })
  }
  for (const c of BACKUP_CASES) {
    const bytes = c.build()
    out.push({
      bytes,
      entry: {
        file: `damaged/${c.name}.zip`,
        group: 'damaged',
        note: c.note,
        sha256: sha256(bytes),
        ...(c.limits ? { limits: c.limits } : {}),
        expect: c.expect,
      },
    })
  }
  return out
}

// What the two apps' readers make of a readable archive (the files by their SHA-256).
export const readsOf = (bytes: Uint8Array): Record<string, unknown> => {
  const out: Record<string, unknown> = {}
  for (const app of ['web', 'flutter']) {
    try {
      const read = readBackup(bytes, { app })
      const described = describeBackup(read)
      if (read.keys?.ok) {
        try {
          described.keysOpened = openKeys(read, SAMPLE_PASSPHRASE)
        } catch (err) {
          if (!(err instanceof BackupError)) throw err
          described.keysOpened = { error: err.code }
        }
      }
      // As JSON: a part a backup does not have is absent, not undefined.
      out[app] = JSON.parse(JSON.stringify(described)) as unknown
    } catch (err) {
      if (!(err instanceof BackupError)) throw err
      out[app] = { error: err.code, guard: err.guard ?? null }
    }
  }
  return out
}

export const reads = (built: IBuilt[]): Record<string, unknown> =>
  Object.fromEntries(
    built
      .filter((b) => ['old', 'new', 'legacy'].includes(b.entry.group))
      .map((b) => [b.entry.file, readsOf(b.bytes)]),
  )

const indexOf = (built: IBuilt[]): IIndexFile => ({
  protocolVersion: '1',
  passphrase: SAMPLE_PASSPHRASE,
  archives: built.map((b) => b.entry),
})

const write = (built: IBuilt[]): void => {
  // The old copies are frozen: written only when absent (their hashes are in the index).
  for (const group of ['new', 'legacy', 'hostile', 'damaged'])
    rmSync(join(BACKUP_FIXTURES, group), { force: true, recursive: true })
  for (const b of built) {
    const path = join(BACKUP_FIXTURES, b.entry.file)
    if (b.entry.group === 'old' && existsSync(path)) continue
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, b.bytes)
  }
  writeFileSync(INDEX_FILE, `${pretty(indexOf(built))}\n`)
  writeFileSync(READS_FILE, `${pretty(reads(built))}\n`)
}

// Why the committed fixtures are not what they must be (empty: they are).
export const staleBackup = (): string[] => {
  const problems: string[] = []
  const built = buildAll()
  if (!existsSync(INDEX_FILE)) return ['there is no index.json']
  const index = JSON.parse(readFileSync(INDEX_FILE, 'utf8')) as IIndexFile
  const listed = new Map(index.archives.map((a) => [a.file, a]))
  for (const b of built) {
    const e = listed.get(b.entry.file)
    const path = join(BACKUP_FIXTURES, b.entry.file)
    if (!e || !existsSync(path)) {
      problems.push(`${b.entry.file}: missing`)
      continue
    }
    const committed = new Uint8Array(readFileSync(path))
    if (sha256(committed) !== e.sha256) problems.push(`${b.entry.file}: its bytes changed`)
    if (b.entry.group === 'old') {
      if (b.entry.sha256 !== e.sha256) problems.push(`${b.entry.file}: the app's own file changed`)
      continue
    }
    // Regenerated: the same answer, not the same bytes.
    if (JSON.stringify(e.expect) !== JSON.stringify(b.entry.expect))
      problems.push(`${b.entry.file}: its expected answer changed`)
    if (JSON.stringify(e.limits) !== JSON.stringify(b.entry.limits))
      problems.push(`${b.entry.file}: its limits changed`)
    if (b.entry.group === 'new' || b.entry.group === 'legacy') {
      if (JSON.stringify(readsOf(b.bytes)) !== JSON.stringify(readsOf(committed)))
        problems.push(`${b.entry.file}: regenerated, it is read otherwise`)
    } else if (b.entry.group === 'hostile') {
      const limits = { ...zipLimits(), ...b.entry.limits } as IZipLimits
      const fresh = zipOutcome(b.bytes, limits)
      const old = zipOutcome(committed, limits)
      if (JSON.stringify(fresh) !== JSON.stringify(old))
        problems.push(`${b.entry.file}: regenerated, it is refused otherwise`)
    } else {
      const fresh: BackupOutcome = backupOutcome(b.bytes, { limits: b.entry.limits as never })
      const old: BackupOutcome = backupOutcome(committed, { limits: b.entry.limits as never })
      if (JSON.stringify(fresh) !== JSON.stringify(old))
        problems.push(`${b.entry.file}: regenerated, it is read otherwise`)
    }
  }
  for (const a of index.archives)
    if (!built.some((b) => b.entry.file === a.file)) problems.push(`${a.file}: no longer a case`)
  if (existsSync(READS_FILE)) {
    const committed = JSON.parse(readFileSync(READS_FILE, 'utf8')) as Record<string, unknown>
    const now = JSON.parse(
      JSON.stringify(reads(built.map((b) => ({ ...b, bytes: committedBytes(b) })))),
    ) as Record<string, unknown>
    if (JSON.stringify(committed) !== JSON.stringify(now)) problems.push('reads.json is stale')
  } else problems.push('there is no reads.json')
  return problems
}

// The committed bytes of an archive (what a reader in another language has), else the built ones.
const committedBytes = (b: IBuilt): Uint8Array => {
  const path = join(BACKUP_FIXTURES, b.entry.file)
  return existsSync(path) ? new Uint8Array(readFileSync(path)) : b.bytes
}

const zipLimits = (): IZipLimits => ({
  ...(BACKUP_LIMITS as IBackupLimits),
  maxFileBytes: Math.max(BACKUP_LIMITS.maxEntryBytes, BACKUP_LIMITS.maxFileBytes),
})

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href
if (isMain) {
  const { values } = parseArgs({ options: { check: { type: 'boolean' } } })
  if (values.check) {
    const problems = staleBackup()
    if (problems.length > 0) {
      console.error(`fixtures/backup is stale:\n  ${problems.join('\n  ')}`)
      console.error('regenerate: pnpm --filter @dudko.dev/agent-protocol storage:backup')
      process.exit(1)
    }
    console.log('fixtures/backup is up to date')
  } else {
    write(buildAll())
    console.log('wrote fixtures/backup')
  }
}

import { FILE_LIMITS } from '../files/limits.ts'
import { ZIP_LIMITS, ZipError, createZip, deflateRaw, type ZipEntry } from '../files/zip.ts'
import type { McpServerRecord } from '../mcp/servers.ts'
import { SETTINGS_VERSION } from '../state/settings.ts'
import {
  BACKUP_FORMAT,
  BACKUP_LIMITS,
  BACKUP_UNZIP_LIMITS,
  BACKUP_VERSION,
  ENTRY,
  backupName,
  chatEntry,
  fileEntry,
  type BackupFact,
  type BackupLesson,
  type BackupFileInfo,
  type BackupSkill,
  type Manifest,
  type ModelChoices,
} from './format.ts'
import { encryptKeys, type KeysPlain } from './keys.ts'

/** Why a backup was not made (each said in the catalog's words). */
export class BackupError extends Error {
  override readonly name = 'BackupError'
  readonly code: 'files-too-large' | 'too-large' | 'not-backup' | 'damaged' | 'newer' | 'failed'
  constructor(code: BackupError['code'], message: string) {
    super(message)
    this.code = code
  }
}

/** A workspace file as the backup lists it, before it is read. */
export interface SourceFileInfo {
  path: string
  size: number
  mimeType: string
  updatedAt: number
}

/**
 * Where a backup's parts come from (the app's stores: `app-io.ts`; plain objects in the tests).
 * `keys` is called ONLY when the person typed a passphrase, and what it gives is encrypted at
 * once and dropped.
 */
export interface BackupSource {
  chats: () => Promise<unknown[]>
  settings: () => unknown
  models: () => Promise<ModelChoices[]>
  skills: () => Promise<BackupSkill[]>
  mcp: () => McpServerRecord[]
  /** The assistant's notes (Settings → Memory). */
  facts: () => Promise<BackupFact[]>
  /** The assistant's lessons (Settings → Memory). */
  lessons: () => Promise<BackupLesson[]>
  files: {
    list: () => Promise<SourceFileInfo[]>
    /** The bytes of a file (text as UTF-8) and whether the workspace keeps it as text. */
    read: (path: string) => Promise<{ bytes: Uint8Array; text: boolean } | undefined>
  }
  keys: () => Promise<KeysPlain>
}

export interface BackupOptions {
  /** With one, the keys go in, encrypted; without, the file holds no key material at all. */
  passphrase?: string
  includeFiles: boolean
  /** The build that made it (the manifest says it). */
  appVersion: string
  now?: Date
  /** The page gets a turn between two entries. */
  pause?: () => Promise<void>
}

export interface MadeBackup {
  parts: Uint8Array[]
  bytes: number
  name: string
  manifest: Manifest
}

const json = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value))

/**
 * DEFLATE, unless the entry would pack tighter than the reader takes (`maxRatio` past
 * `ratioFloorBytes`: what a zip bomb looks like): then it is stored as it is. A backup the app
 * made is always one the app reads back, and the reader's guard against bombs stays whole.
 */
export const packFor =
  (limits = BACKUP_UNZIP_LIMITS, deflate = deflateRaw) =>
  async (bytes: Uint8Array): Promise<Uint8Array | undefined> => {
    const packed = await deflate(bytes)
    if (!packed) return undefined
    if (bytes.length > limits.ratioFloorBytes && bytes.length > packed.length * limits.maxRatio)
      return undefined
    return packed
  }

/**
 * Make the backup: ONE ZIP (see `format.ts`). The files, when asked for, are refused BEFORE a
 * byte of them is read when they are over the cap of "Download all" (`ZIP_LIMITS`), and read one
 * at a time as their turn comes. The keys go in only under a passphrase.
 */
export const makeBackup = async (
  source: BackupSource,
  options: BackupOptions,
): Promise<MadeBackup> => {
  const now = options.now ?? new Date()
  const list = options.includeFiles
    ? (await source.files.list()).slice().sort((a, b) => (a.path < b.path ? -1 : 1))
    : []
  if (
    list.length > ZIP_LIMITS.maxEntries - 16 ||
    list.reduce((n, f) => n + f.size, 0) > ZIP_LIMITS.maxTotalBytes
  )
    throw new BackupError('files-too-large', `more than ${ZIP_LIMITS.maxTotalBytes} bytes`)

  const chats = (await source.chats()).map(json)
  if (chats.some((c) => c.length > BACKUP_LIMITS.maxEntryBytes))
    throw new BackupError('too-large', 'a chat is larger than a backup takes')
  const settings = source.settings()
  const models = await source.models()
  const skills = await source.skills()
  const mcp = source.mcp()
  const facts = await source.facts()
  const lessons = await source.lessons()
  const id = globalThis.crypto.randomUUID()
  const keys = options.passphrase
    ? await encryptKeys(await source.keys(), options.passphrase, id)
    : undefined

  const index: BackupFileInfo[] = []
  async function* entries(): AsyncGenerator<ZipEntry> {
    const modified = now
    for (const [i, bytes] of chats.entries()) yield { path: chatEntry(i + 1), bytes, modified: now }
    yield { path: ENTRY.settings, bytes: json(settings), modified }
    yield { path: ENTRY.models, bytes: json(models), modified }
    yield { path: ENTRY.skills, bytes: json(skills), modified }
    yield { path: ENTRY.mcp, bytes: json(mcp), modified }
    yield { path: ENTRY.facts, bytes: json(facts), modified }
    yield { path: ENTRY.lessons, bytes: json(lessons), modified }
    if (options.includeFiles) {
      for (const info of list) {
        if (info.size > FILE_LIMITS.maxFileBytes) continue
        const file = await source.files.read(info.path)
        // Deleted since the list was read: not in the backup.
        if (!file) continue
        const n = index.length + 1
        index.push({
          n,
          path: info.path,
          mimeType: info.mimeType,
          text: file.text,
          size: file.bytes.length,
          updatedAt: info.updatedAt,
        })
        yield { path: fileEntry(n), bytes: file.bytes, modified: new Date(info.updatedAt) }
      }
      yield { path: ENTRY.files, bytes: json(index), modified }
    }
    if (keys) yield { path: ENTRY.keys, bytes: json(keys), modified }
    // Last: what it says is what is in the archive.
    yield { path: ENTRY.manifest, bytes: json(manifest()), modified }
  }
  const manifest = (): Manifest => ({
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    id,
    created: now.toISOString(),
    app: { version: options.appVersion.slice(0, 64), settings: SETTINGS_VERSION },
    contents: {
      chats: chats.length,
      settings: true,
      models: models.length,
      skills: skills.length,
      mcp: mcp.length,
      facts: facts.length,
      lessons: lessons.length,
      files: index.length,
      keys: Boolean(keys),
    },
  })
  try {
    const zip = await createZip(entries(), {
      compress: packFor(),
      ...(options.pause ? { pause: options.pause } : {}),
    })
    return { parts: zip.parts, bytes: zip.bytes, name: backupName(now), manifest: manifest() }
  } catch (err) {
    if (err instanceof ZipError && (err.code === 'too-large' || err.code === 'too-many'))
      throw new BackupError('too-large', err.message)
    throw err
  }
}

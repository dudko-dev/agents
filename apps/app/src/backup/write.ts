import { parseSiteKeys, type SiteKeyRecord } from '../agent/site-keys.ts'
import { FILE_LIMITS } from '../files/limits.ts'
import { ZIP_LIMITS, ZipError, createZip, deflateRaw, type ZipEntry } from '../files/zip.ts'
import type { McpServerRecord } from '../mcp/servers.ts'
import { PROVIDERS } from '../providers/registry.ts'
import type { ProviderId } from '../providers/types.ts'
import { SETTINGS_VERSION } from '../state/settings.ts'
import {
  BACKUP_FORMAT,
  BACKUP_LIMITS,
  BACKUP_UNZIP_LIMITS,
  BACKUP_VERSION,
  BACKUP_VERSION_NO_SITES,
  BackupError,
  ChatSchema,
  ENTRY,
  backupName,
  chatEntry,
  cleanTitle,
  fileEntry,
  fitMime,
  modelId,
  usablePath,
  type BackupFact,
  type BackupLesson,
  type BackupFileInfo,
  type BackupSkill,
  type Manifest,
  type ModelChoices,
} from './format.ts'
import { encryptKeys, type KeysPlain } from './keys.ts'
import { checkKeys, isCredentialField } from './read.ts'

export { BackupError }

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

/**
 * One thing the file does not hold because a restore would not take it (a chat over an entry's
 * cap, a file whose path or size it refuses, …). The rest is written; the person is told.
 */
export interface LeftOut {
  kind: 'chat' | 'file' | 'model' | 'key'
  /** What the person knows it by. */
  name: string
}

export interface MadeBackup {
  parts: Uint8Array[]
  bytes: number
  name: string
  manifest: Manifest
  leftOut: LeftOut[]
}

const json = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value))

/** An entry that holds a whole list: over the reader's cap, no backup is made. */
const listEntry = (value: unknown): Uint8Array => {
  const bytes = json(value)
  if (bytes.length > BACKUP_LIMITS.maxEntryBytes)
    throw new BackupError('too-large', 'an entry is larger than a backup takes')
  return bytes
}

/** A chat's entry as the reader takes it, or undefined: it would refuse it. */
const chatBytes = (record: unknown): Uint8Array | undefined => {
  const { title } = record as { title?: unknown }
  const bytes = json(
    typeof title === 'string' ? { ...(record as object), title: cleanTitle(title) } : record,
  )
  // The cap first: a ZIP with one entry over it is refused whole.
  if (bytes.length > BACKUP_LIMITS.maxEntryBytes) return undefined
  // Checked as it will be read: JSON turns `NaN` into `null`, and drops `undefined`.
  return ChatSchema.safeParse(JSON.parse(new TextDecoder().decode(bytes))).success
    ? bytes
    : undefined
}

const chatName = (record: unknown): string => {
  const { title, id } = record as { title?: unknown; id?: unknown }
  return (typeof title === 'string' && cleanTitle(title).trim().slice(0, 80)) || String(id)
}

const providerName = (id: string): string => PROVIDERS[id as ProviderId]?.label ?? id

/** The model choices, without an id the reader refuses (a typed one can be anything). */
const fitModels = (choices: ModelChoices[], leftOut: LeftOut[]): ModelChoices[] =>
  choices.flatMap((choice) => {
    const fits = (id: string) => {
      const ok = modelId.safeParse(id).success
      if (!ok)
        leftOut.push({
          kind: 'model',
          name: `${providerName(choice.provider)}: ${id.slice(0, 40)}`,
        })
      return ok
    }
    const overrides = Object.fromEntries(
      Object.entries(choice.overrides).filter(([, id]) => fits(id)),
    ) as ModelChoices['overrides']
    const imageModel = choice.imageModel && fits(choice.imageModel) ? choice.imageModel : undefined
    if (Object.keys(overrides).length === 0 && !imageModel) return []
    return [{ provider: choice.provider, overrides, ...(imageModel ? { imageModel } : {}) }]
  })

/**
 * The keys as `checkKeys` takes them: one provider's connection, or one server's header values,
 * that it would refuse is left out alone - otherwise it costs every other key at the restore.
 */
const fitKeys = (
  plain: KeysPlain,
  servers: readonly McpServerRecord[],
  sites: readonly SiteKeyRecord[],
  leftOut: LeftOut[],
  /** A site's headers are among what is taken. */
  onSite: () => void,
): KeysPlain => {
  const takes = (part: Partial<KeysPlain>): boolean => {
    try {
      checkKeys({ providers: {}, mcpHeaders: {}, ...part }, servers, sites)
      return true
    } catch {
      return false
    }
  }
  const out: KeysPlain = { providers: {}, mcpHeaders: {} }
  for (const [id, fields] of Object.entries(plain.providers)) {
    // A field the provider no longer has, or an empty one, is no part of the connection.
    const own = Object.fromEntries(
      Object.entries(fields).filter(([name, value]) => value !== '' && isCredentialField(id, name)),
    )
    if (takes({ providers: { [id]: own } })) out.providers[id] = own
    else leftOut.push({ kind: 'key', name: providerName(id) })
  }
  for (const [id, headers] of Object.entries(plain.mcpHeaders)) {
    if (takes({ mcpHeaders: { [id]: headers } })) out.mcpHeaders[id] = headers
    else leftOut.push({ kind: 'key', name: servers.find((r) => r.id === id)?.name ?? id })
  }
  for (const [host, headers] of Object.entries(plain.siteHeaders ?? {})) {
    if (takes({ siteHeaders: { [host]: headers } })) {
      out.siteHeaders = { ...out.siteHeaders, [host]: headers }
      onSite()
    } else leftOut.push({ kind: 'key', name: host })
  }
  return out
}

const sitesOf = (settings: unknown): SiteKeyRecord[] =>
  parseSiteKeys((settings as { siteKeys?: unknown } | undefined)?.siteKeys) ?? []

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

  const leftOut: LeftOut[] = []
  const chats: Uint8Array[] = []
  for (const record of await source.chats()) {
    const bytes = chatBytes(record)
    if (bytes) chats.push(bytes)
    else leftOut.push({ kind: 'chat', name: chatName(record) })
    await options.pause?.()
  }
  const settings = source.settings()
  const models = fitModels(await source.models(), leftOut)
  const skills = await source.skills()
  const mcp = source.mcp()
  const facts = await source.facts()
  const lessons = await source.lessons()
  const id = globalThis.crypto.randomUUID()
  // A file with a site's headers is one an app before them cannot read; any other stays as before.
  let version: typeof BACKUP_VERSION | typeof BACKUP_VERSION_NO_SITES = BACKUP_VERSION_NO_SITES
  const keys = options.passphrase
    ? await encryptKeys(
        fitKeys(await source.keys(), mcp, sitesOf(settings), leftOut, () => {
          version = BACKUP_VERSION
        }),
        options.passphrase,
        id,
      )
    : undefined

  const index: BackupFileInfo[] = []
  async function* entries(): AsyncGenerator<ZipEntry> {
    const modified = now
    for (const [i, bytes] of chats.entries()) yield { path: chatEntry(i + 1), bytes, modified: now }
    yield { path: ENTRY.settings, bytes: listEntry(settings), modified }
    yield { path: ENTRY.models, bytes: listEntry(models), modified }
    yield { path: ENTRY.skills, bytes: listEntry(skills), modified }
    yield { path: ENTRY.mcp, bytes: listEntry(mcp), modified }
    yield { path: ENTRY.facts, bytes: listEntry(facts), modified }
    yield { path: ENTRY.lessons, bytes: listEntry(lessons), modified }
    if (options.includeFiles) {
      for (const info of list) {
        const leave = () => leftOut.push({ kind: 'file', name: info.path })
        if (!usablePath(info.path) || info.size > FILE_LIMITS.maxFileBytes) {
          leave()
          continue
        }
        const file = await source.files.read(info.path)
        // Deleted since the list was read: not in the backup.
        if (!file) continue
        if (file.bytes.length > FILE_LIMITS.maxFileBytes) {
          leave()
          continue
        }
        const n = index.length + 1
        index.push({
          n,
          path: info.path,
          mimeType: fitMime(info.mimeType, info.path),
          text: file.text,
          size: file.bytes.length,
          updatedAt: info.updatedAt,
        })
        yield { path: fileEntry(n), bytes: file.bytes, modified: new Date(info.updatedAt) }
      }
      yield { path: ENTRY.files, bytes: listEntry(index), modified }
    }
    if (keys) yield { path: ENTRY.keys, bytes: json(keys), modified }
    // Last: what it says is what is in the archive.
    yield { path: ENTRY.manifest, bytes: json(manifest()), modified }
  }
  const manifest = (): Manifest => ({
    format: BACKUP_FORMAT,
    version,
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
    return {
      parts: zip.parts,
      bytes: zip.bytes,
      name: backupName(now),
      manifest: manifest(),
      leftOut,
    }
  } catch (err) {
    if (err instanceof ZipError && (err.code === 'too-large' || err.code === 'too-many'))
      throw new BackupError('too-large', err.message)
    throw err
  }
}

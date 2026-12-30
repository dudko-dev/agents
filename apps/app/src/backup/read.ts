import { parseSkillMarkdown } from '@dudko.dev/agent-web'
import { isSiteValue, type SiteKeyRecord } from '../agent/site-keys.ts'
import { FILE_LIMITS } from '../files/limits.ts'
import { workspacePath } from '../files/names.ts'
import { UnzipError, listZip, unzipEach } from '../files/unzip.ts'
import { ZIP_LIMITS } from '../files/zip.ts'
import { MCP_LIMITS, isHeaderValue, parseRecords, serverNameOf } from '../mcp/servers.ts'
import type { McpServerRecord } from '../mcp/servers.ts'
import { PROVIDERS } from '../providers/registry.ts'
import { LOCAL_FIELDS, LOCAL_WINDOW_FIELD, localHeadersOf } from '../providers/local.ts'
import type { ProviderDef } from '../providers/def.ts'

/** The one "Local server" as backups before several servers hold it: its fields then. */
const LEGACY_DEF = {
  fields: [
    ...LOCAL_FIELDS.filter((f) => f.name !== 'headers'),
    LOCAL_WINDOW_FIELD,
    { name: 'voiceUrl', label: 'key.baseUrl', secret: false, required: false },
  ],
} as unknown as ProviderDef
import {
  isProviderId,
  isServerProvider,
  type Credential,
  type ProviderId,
} from '../providers/types.ts'
import { FACT_ID, checkFact, type Fact } from '../memory/facts.ts'
import { LESSON_LIMITS, checkLesson } from '../memory/lessons.ts'
import { SKILL_LIMITS, checkSkill, skillMarkdownOf } from '../skills/import.ts'
import { migrateSettings, parseSettings, type AppSettings } from '../state/settings.ts'
import {
  BACKUP_UNZIP_LIMITS,
  BACKUP_VERSION,
  ChatSchema,
  ENTRY,
  FactsSchema,
  FilesSchema,
  LessonsSchema,
  ManifestHeadSchema,
  ManifestSchema,
  McpSchema,
  ModelsSchema,
  SettingsSchema,
  SkillsSchema,
  BackupError,
  chatEntry,
  entryKind,
  fileEntry,
  fitMime,
  isStoredPath,
  usablePath,
  type BackupFileInfo,
  type BackupLesson,
  type BackupSkill,
  type Manifest,
  type ModelChoices,
} from './format.ts'
import { KeysError, parseKeysEnvelope, type KeysEnvelope, type KeysPlain } from './keys.ts'
import {
  FLUTTER_BACKUP_FORMAT,
  FLUTTER_BACKUP_VERSION,
  checkFlutterManifest,
  flutterChat,
  flutterMcp,
  flutterModels,
  flutterNotes,
  flutterSettings,
  flutterSkills,
  type FlutterNotes,
} from './flutter.ts'

/**
 * A backup a person picked, read and checked - every part of it, before anything is written. The
 * file is somebody else's bytes: it goes through the app's ZIP reader (`unzip.ts`: its caps, its
 * refusals) with the backup's caps, every entry must be one a backup has, and each part is
 * parsed with its schema (`format.ts`) and then by the app's own guards - `workspacePath` for
 * files, `checkSkill` (and the core's skill parser) for skills, `parseRecords` / `checkServerUrl`
 * for MCP servers, `migrateSettings` for settings, and the chat records to the shape the React
 * package's history store keeps. A part that fails is left out WHOLE (`ok: false`); the rest can
 * still be restored. But what is one thing of many - a chat, a file, a skill a built-in one now
 * has the name of - is left out alone and counted (`left`), so that one the app once stored and a
 * restore does not take never costs the others. What makes the file itself unreadable is a
 * `BackupError`.
 */
export type PartName =
  'chats' | 'settings' | 'models' | 'skills' | 'mcp' | 'facts' | 'lessons' | 'files' | 'keys'
export const PART_NAMES: PartName[] = [
  'chats',
  'settings',
  'models',
  'skills',
  'mcp',
  'facts',
  'lessons',
  'files',
  'keys',
]

export type Part<T> = { ok: true; value: T; left?: number } | { ok: false }

/** A chat record as the React package's history store holds it (`ChatRecord`). */
export type BackupChat = { id: string; updatedAt: number } & Record<string, unknown>

export interface OpenedBackup {
  manifest: Manifest
  /** The archive itself: the files are unpacked from it when they are written. */
  archive: Uint8Array
  chats?: Part<BackupChat[]>
  settings?: Part<AppSettings>
  /**
   * The settings the backup sets, by name (a backup of this app: the file's record, brought to this
   * version; the Flutter app's: what it maps to). `settings` has a value for every setting - a
   * restore writes the named ones only. Present with `settings.ok`.
   */
  settingsRecord?: Record<string, unknown>
  models?: Part<ModelChoices[]>
  skills?: Part<BackupSkill[]>
  mcp?: Part<McpServerRecord[]>
  /** The assistant's notes (version 2 on). */
  facts?: Part<Fact[]>
  /** The assistant's lessons (version 3 on). */
  lessons?: Part<BackupLesson[]>
  files?: Part<BackupFileInfo[]>
  keys?: Part<KeysEnvelope>
  /**
   * A backup of the Flutter app (`flutter.ts`): its parts mapped to this app's and checked by
   * the same checks; what does not come back here, counted, for the preview to say. Its keys
   * are bound to ITS format (`decryptKeys(…, FLUTTER_BACKUP_FORMAT)`, then `checkFlutterKeys`).
   */
  flutter?: FlutterNotes
}

const fail = { ok: false } as const

const taken = <T>(value: T[], left: number): Part<T[]> => ({
  ok: true,
  value,
  ...(left ? { left } : {}),
})

/** A list part is as long as the manifest says, what was left out of it counted. */
const counted = <T>(part: Part<T[]>, count: number): Part<T[]> =>
  part.ok && part.value.length + (part.left ?? 0) !== count ? fail : part

const textOf = (bytes: Uint8Array): string | undefined => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return undefined
  }
}

const jsonOf = (bytes: Uint8Array | undefined): { ok: true; value: unknown } | { ok: false } => {
  if (!bytes) return fail
  const text = textOf(bytes)
  if (text === undefined) return fail
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch {
    return fail
  }
}

// ── the parts ────────────────────────────────────────────────────────────────

/**
 * The chats, each by itself: one that does not fit (or whose entry is not JSON: `undefined`
 * here), or a second one of an id, is left out and counted; the others come back.
 */
export const checkChats = (values: unknown[]): Part<BackupChat[]> => {
  const out: BackupChat[] = []
  const ids = new Set<string>()
  for (const value of values) {
    const parsed = ChatSchema.safeParse(value)
    if (!parsed.success || ids.has(parsed.data.id)) continue
    ids.add(parsed.data.id)
    out.push(parsed.data as BackupChat)
  }
  return taken(out, values.length - out.length)
}

/** Settings as stored, of any version: through `migrateSettings` (in `parseSettings`). */
export const checkSettings = (value: unknown): Part<AppSettings> => {
  const parsed = SettingsSchema.safeParse(value)
  if (!parsed.success) return fail
  return { ok: true, value: parseSettings(JSON.stringify(parsed.data)) }
}

export const checkModels = (value: unknown): Part<ModelChoices[]> => {
  const parsed = ModelsSchema.safeParse(value)
  if (!parsed.success) return fail
  if (new Set(parsed.data.map((m) => m.provider)).size !== parsed.data.length) return fail
  return { ok: true, value: parsed.data }
}

/** A skill's own file: a relative path inside its folder, as the workspace's rules take it. */
export const skillFilePath = (path: string): boolean => {
  if (!path || path.startsWith('/') || path.includes('\\')) return false
  const segments = path.split('/')
  if (segments.some((s) => !s || s === '.' || s === '..' || s.length > FILE_LIMITS.maxNameChars))
    return false
  try {
    return workspacePath(path) === `/${path}` && path !== 'SKILL.md'
  } catch {
    return false
  }
}

/** The person's skills: each as `checkSkill` and the core's parser take it, none a built-in's. */
export const checkSkills = (value: unknown, builtin: readonly string[]): Part<BackupSkill[]> => {
  const parsed = SkillsSchema.safeParse(value)
  if (!parsed.success || parsed.data.length > SKILL_LIMITS.maxSkills) return fail
  const names = new Set<string>()
  for (const skill of parsed.data) {
    if (checkSkill(skill) !== undefined) return fail
    if (builtin.includes(skill.name) || names.has(skill.name)) return fail
    names.add(skill.name)
    const paths = new Set<string>()
    for (const file of skill.files) {
      if (!skillFilePath(file.path) || paths.has(file.path)) return fail
      paths.add(file.path)
    }
    try {
      const read = parseSkillMarkdown(skillMarkdownOf(skill), skill.files)
      if (read.name !== skill.name) return fail
    } catch {
      return fail
    }
  }
  return { ok: true, value: parsed.data }
}

/** `checkSkills`, but a skill a built-in one now has the name of is left out alone, counted. */
const checkOwnSkills = (value: unknown, builtin: readonly string[]): Part<BackupSkill[]> => {
  if (!Array.isArray(value)) return fail
  const own = value.filter(
    (s) => !builtin.includes((s as { name?: unknown } | null)?.name as string),
  )
  const part = checkSkills(own, builtin)
  return part.ok ? taken(part.value, value.length - own.length) : part
}

/** The MCP list: every record exactly as `parseRecords` keeps it, every address `checkServerUrl`'s. */
export const checkMcp = (value: unknown): Part<McpServerRecord[]> => {
  const parsed = McpSchema.safeParse(value)
  if (!parsed.success || parsed.data.length > MCP_LIMITS.maxServers) return fail
  const kept = parseRecords(JSON.stringify(parsed.data))
  if (kept.length !== parsed.data.length) return fail
  // `parseRecords` takes a record only when `checkServerUrl` gives back its very address.
  const out: McpServerRecord[] = []
  for (const [i, record] of parsed.data.entries()) {
    if (JSON.stringify(kept[i]) !== JSON.stringify(record)) return fail
    // A name that can start a tool's name: what the form makes of it (never `__` in it). A
    // second server of a long name was once numbered `…__2`: that one gets the single `_`.
    const own = record.name.replace(/^(.{20})__(\d{1,2})$/, '$1_$2')
    if (serverNameOf(own, record.url, []) !== own) return fail
    out.push({
      ...kept[i]!,
      name: serverNameOf(
        own,
        record.url,
        out.map((r) => r.name),
      ),
    })
  }
  return { ok: true, value: out }
}

/**
 * The memory's facts: each one as the store would keep it (`checkFact`: one line, no credential,
 * no card number, not over the caps, not the same fact twice) and an id of the store's shape, once.
 */
export const checkFacts = (value: unknown): Part<Fact[]> => {
  const parsed = FactsSchema.safeParse(value)
  if (!parsed.success) return fail
  const out: Fact[] = []
  for (const fact of parsed.data) {
    if (!FACT_ID.test(fact.id) || out.some((f) => f.id === fact.id)) return fail
    const checked = checkFact(fact.text, out)
    if (!checked.ok || checked.text !== fact.text) return fail
    out.push({
      id: fact.id,
      text: checked.text,
      at: fact.at,
      ...(fact.edited !== undefined ? { edited: fact.edited } : {}),
      by: fact.by,
    })
  }
  return { ok: true, value: out }
}

/**
 * The assistant's lessons: each one exactly as the lesson store keeps it (`checkLesson` gives it
 * back unchanged: a name the core takes, one clean line of "when", steps within the sizes, no
 * credential anywhere, an origin of the store's shape), each name once, at most the notebook's
 * cap.
 */
export const checkLessons = (value: unknown): Part<BackupLesson[]> => {
  const parsed = LessonsSchema.safeParse(value)
  if (!parsed.success || parsed.data.length > LESSON_LIMITS.maxLessons) return fail
  const names = new Set<string>()
  for (const lesson of parsed.data) {
    if (names.has(lesson.name)) return fail
    names.add(lesson.name)
    const checked = checkLesson(lesson)
    if (!checked.ok || JSON.stringify(checked.lesson) !== JSON.stringify(lesson)) return fail
  }
  return { ok: true, value: parsed.data }
}

/**
 * The workspace's index: each path one the workspace can hold (`isStoredPath`: never `..` or a
 * relative one - such an index is nobody's), each file under one number, the numbers the
 * archive's `files/<n>` entries, the sizes in the caps. A file whose path a restore does not
 * write (`usablePath`: a control or text-direction character, too long - refused, not repaired)
 * is left out alone and counted. A type's parameters are dropped (`fitMime`).
 */
export const checkFiles = (
  value: unknown,
  entries: ReadonlySet<number>,
): Part<BackupFileInfo[]> => {
  const parsed = FilesSchema.safeParse(value)
  if (!parsed.success) return fail
  const paths = new Set<string>()
  const numbers = new Set<number>()
  const out: BackupFileInfo[] = []
  let total = 0
  for (const file of parsed.data) {
    if (!isStoredPath(file.path)) return fail
    if (paths.has(file.path) || numbers.has(file.n) || !entries.has(file.n)) return fail
    paths.add(file.path)
    numbers.add(file.n)
    total += file.size
    if (usablePath(file.path)) out.push({ ...file, mimeType: fitMime(file.mimeType, file.path) })
  }
  if (numbers.size !== entries.size || total > ZIP_LIMITS.maxTotalBytes) return fail
  return taken(out, parsed.data.length - out.length)
}

/** A field a provider's stored connection may have now (or had, for the one "Local server"). */
const fieldOf = (id: string, name: string): ProviderDef['fields'][number] | undefined => {
  // A backup from before several servers holds its one "Local server" as `local` - with
  // "Speech on another server" (`voiceUrl`) among its fields; moved when the app starts again.
  const legacy = id === 'local'
  if (!legacy && !isProviderId(id)) return undefined
  const def = legacy ? LEGACY_DEF : PROVIDERS[id as ProviderId]
  // A server's window of a backup from before the fine settings: moved when the app starts.
  return (
    def.fields.find((f) => f.name === name) ??
    (name === LOCAL_WINDOW_FIELD.name && (legacy || isServerProvider(id as ProviderId))
      ? LOCAL_WINDOW_FIELD
      : undefined)
  )
}

export const isCredentialField = (id: string, name: string): boolean =>
  fieldOf(id, name) !== undefined

export interface CheckedKeys {
  providers: Partial<Record<ProviderId, Credential>>
  mcpHeaders: Record<string, Record<string, string>>
  /** The headers of the sites with keys, by host; absent: none. */
  siteHeaders?: Record<string, Record<string, string>>
}

/**
 * What the passphrase opened, checked: credentials only of providers the app has, with exactly
 * their fields (a region one of the provider's); header values only for servers of the
 * backup's list that send headers, under exactly the names the record has; a site's likewise,
 * for a site of the backup's settings (`sites`).
 */
export const checkKeys = (
  plain: KeysPlain,
  servers: readonly McpServerRecord[],
  sites: readonly SiteKeyRecord[] = [],
): CheckedKeys => {
  const damaged = () => new KeysError('damaged', 'the keys do not fit this backup')
  const providers: CheckedKeys['providers'] = {}
  for (const [id, fields] of Object.entries(plain.providers)) {
    const legacy = id === 'local'
    if (!legacy && !isProviderId(id)) throw damaged()
    const def = legacy ? LEGACY_DEF : PROVIDERS[id as ProviderId]
    // "Chat on this device" holds no key: its connection IS the models downloaded to THAT device,
    // which no backup carries - restored, it would claim models this device does not have.
    if (def.onDevice) continue
    const credential: Credential = {}
    for (const [name, value] of Object.entries(fields)) {
      const field = fieldOf(id, name)
      if (!field || typeof value !== 'string' || value !== value.trim() || !value) throw damaged()
      // `headers` is a server's whole set as one JSON text: each of its values is held to the
      // cap below (`localHeadersOf`), not their sum.
      // eslint-disable-next-line no-control-regex
      if (/[\u0000-\u001f\u007f]/.test(value) || (name !== 'headers' && value.length > 4096))
        throw damaged()
      if (field.options && !field.options.some((o) => o.value === value)) throw damaged()
      credential[name] = value
    }
    for (const f of def.fields) {
      if (!f.required || credential[f.name]) continue
      // A field the app has added since the connection was stored (or the backup made) takes its
      // default; one without a default has to be there.
      if (!f.defaultValue) throw damaged()
      credential[f.name] = f.defaultValue
    }
    // A server's extra headers: each name and value by the rules every request is held to.
    if (credential.headers !== undefined) {
      try {
        localHeadersOf(credential)
      } catch {
        throw damaged()
      }
    }
    providers[id as ProviderId] = credential
  }
  const mcpHeaders: CheckedKeys['mcpHeaders'] = {}
  for (const [id, headers] of Object.entries(plain.mcpHeaders)) {
    const record = servers.find((r) => r.id === id && r.auth === 'headers')
    if (!record) throw damaged()
    const names = Object.keys(headers)
    if (
      names.length !== record.headerNames.length ||
      !record.headerNames.every((n) => names.includes(n)) ||
      !Object.values(headers).every((v) => typeof v === 'string' && isHeaderValue(v))
    )
      throw damaged()
    mcpHeaders[id] = { ...headers }
  }
  const siteHeaders: NonNullable<CheckedKeys['siteHeaders']> = {}
  for (const [host, headers] of Object.entries(plain.siteHeaders ?? {})) {
    const record = sites.find((s) => s.host === host)
    if (!record) throw damaged()
    const names = Object.keys(headers)
    if (
      names.length !== record.headers.length ||
      !record.headers.every((n) => names.includes(n)) ||
      !Object.values(headers).every(isSiteValue)
    )
      throw damaged()
    siteHeaders[host] = { ...headers }
  }
  return {
    providers,
    mcpHeaders,
    ...(Object.keys(siteHeaders).length ? { siteHeaders } : {}),
  }
}

// ── the file ─────────────────────────────────────────────────────────────────

const unzipProblem = (err: unknown): BackupError => {
  if (err instanceof UnzipError) {
    if (err.code === 'not-zip') return new BackupError('not-backup', err.message)
    if (err.code === 'too-large' || err.code === 'too-many')
      return new BackupError('too-large', err.message)
    return new BackupError('damaged', err.message)
  }
  return new BackupError('damaged', err instanceof Error ? err.message : String(err))
}

/**
 * Whether the archive names `manifest.json` in a header of its own, looked for in the bytes: the
 * directory is refused as a whole, so it cannot say. A ZIP without one (the desktop app's own
 * download, say, with symbolic links in it) is not a damaged backup, it is no backup.
 */
const namesManifest = (a: Uint8Array): boolean => {
  const name = new TextEncoder().encode(ENTRY.manifest)
  const view = new DataView(a.buffer, a.byteOffset, a.byteLength)
  // A local header (30 bytes, the name's length at 26) and a directory record (46, at 28).
  for (const [size, lengthAt, sig] of [
    [30, 26, 0x04034b50],
    [46, 28, 0x02014b50],
  ] as const)
    for (let i = a.indexOf(0x50); i >= 0 && i + size + name.length <= a.length;) {
      if (
        view.getUint32(i, true) === sig &&
        view.getUint16(i + lengthAt, true) === name.length &&
        name.every((b, k) => a[i + size + k] === b)
      )
        return true
      i = a.indexOf(0x50, i + 1)
    }
  return false
}

/** Before a byte is read: a file larger than any backup can be is refused by its size. */
export const checkBackupSize = (size: number): void => {
  if (size > BACKUP_UNZIP_LIMITS.maxArchiveBytes)
    throw new BackupError('too-large', `more than ${BACKUP_UNZIP_LIMITS.maxArchiveBytes} bytes`)
}

/** Each file of the workspace unpacked once (the reader's caps, its CRC), its size and text checked. */
const checkFileEntries = async (
  archive: Uint8Array,
  part: Part<BackupFileInfo[]>,
): Promise<Part<BackupFileInfo[]>> => {
  if (!part.ok || part.value.length === 0) return part
  const byEntry = new Map(part.value.map((f) => [fileEntry(f.n), f]))
  try {
    for await (const file of unzipEach(archive, {
      limits: BACKUP_UNZIP_LIMITS,
      accept: (name) => byEntry.has(name),
    })) {
      const info = byEntry.get(file.name)
      if (
        !info ||
        file.bytes.length !== info.size ||
        file.bytes.length > FILE_LIMITS.maxFileBytes ||
        (info.text && textOf(file.bytes) === undefined)
      )
        return fail
    }
  } catch (err) {
    throw unzipProblem(err)
  }
  return part
}

/**
 * Read a backup: the directory, the manifest (another format, or a newer version, refused in
 * words), the parts. Every file of the workspace is unpacked once here and checked (its size,
 * its CRC-32, text that is text) and dropped: it is unpacked again when it is written.
 */
export const openBackup = async (
  archive: Uint8Array,
  options: { builtinSkills: readonly string[] },
): Promise<OpenedBackup> => {
  checkBackupSize(archive.length)
  const limits = BACKUP_UNZIP_LIMITS
  let names: string[]
  try {
    names = listZip(archive, limits).map((e) => (e.directory ? `${e.name}/` : e.name))
  } catch (err) {
    const problem = unzipProblem(err)
    if (problem.code === 'damaged' && !namesManifest(archive))
      throw new BackupError('not-backup', problem.message)
    throw problem
  }
  if (!names.includes(ENTRY.manifest)) throw new BackupError('not-backup', 'no manifest')
  // The manifest first: a file of a newer version is said to be one - it may have entries this
  // version does not know - before anything else of it is read.
  let manifestBytes: Uint8Array | undefined
  try {
    for await (const file of unzipEach(archive, {
      limits,
      accept: (name) => name === ENTRY.manifest,
    }))
      manifestBytes = file.bytes
  } catch (err) {
    throw unzipProblem(err)
  }
  const head = jsonOf(manifestBytes)
  if (
    head.ok &&
    typeof head.value === 'object' &&
    head.value !== null &&
    (head.value as Record<string, unknown>).format === FLUTTER_BACKUP_FORMAT
  )
    return openFlutterBackup(archive, names, head.value as Record<string, unknown>, options)
  const headParsed = head.ok ? ManifestHeadSchema.safeParse(head.value) : undefined
  if (!headParsed?.success) throw new BackupError('not-backup', 'no manifest of a backup')
  if (headParsed.data.version > BACKUP_VERSION)
    throw new BackupError('newer', `version ${headParsed.data.version}`)
  // Every entry is one a backup of this version has: anything else, and this is not a backup of
  // this app.
  const kinds = names.map(entryKind)
  if (kinds.some((k) => !k)) throw new BackupError('not-backup', 'not a backup of this app')

  const json = new Map<string, Uint8Array>()
  try {
    for await (const file of unzipEach(archive, {
      limits,
      accept: (name) => entryKind(name)?.kind !== 'file' && name !== ENTRY.manifest,
    }))
      json.set(file.name, file.bytes)
  } catch (err) {
    throw unzipProblem(err)
  }

  const parsedManifest = ManifestSchema.safeParse(head.ok ? head.value : undefined)
  if (!parsedManifest.success) throw new BackupError('damaged', 'the manifest does not fit')
  const manifest = parsedManifest.data
  const { contents } = manifest

  // What the manifest says is what the archive has.
  const chatNumbers = kinds.flatMap((k) => (k?.kind === 'chat' ? [k.n] : []))
  const fileNumbers = new Set(kinds.flatMap((k) => (k?.kind === 'file' ? [k.n] : [])))
  const hasAll = (count: number, entry: (n: number) => string) =>
    Array.from({ length: count }, (_, i) => entry(i + 1)).every((name) => names.includes(name))
  if (
    chatNumbers.length !== contents.chats ||
    !hasAll(contents.chats, chatEntry) ||
    fileNumbers.size !== contents.files ||
    !hasAll(contents.files, fileEntry) ||
    names.includes(ENTRY.settings) !== contents.settings ||
    names.includes(ENTRY.keys) !== contents.keys ||
    (contents.files > 0 && !names.includes(ENTRY.files)) ||
    (contents.models > 0 && !names.includes(ENTRY.models)) ||
    (contents.skills > 0 && !names.includes(ENTRY.skills)) ||
    (contents.mcp > 0 && !names.includes(ENTRY.mcp)) ||
    ((contents.facts ?? 0) > 0 && !names.includes(ENTRY.facts)) ||
    (manifest.version < 2 && names.includes(ENTRY.facts)) ||
    ((contents.lessons ?? 0) > 0 && !names.includes(ENTRY.lessons)) ||
    (manifest.version < 3 && (names.includes(ENTRY.lessons) || contents.lessons !== undefined))
  )
    throw new BackupError('damaged', 'the manifest does not say what is in the archive')

  const opened: OpenedBackup = { manifest, archive }

  if (contents.chats > 0) {
    opened.chats = checkChats(
      Array.from({ length: contents.chats }, (_, i) => {
        const read = jsonOf(json.get(chatEntry(i + 1)))
        return read.ok ? read.value : undefined
      }),
    )
  }
  if (contents.settings) {
    const read = jsonOf(json.get(ENTRY.settings))
    opened.settings = read.ok ? checkSettings(read.value) : fail
    if (read.ok && opened.settings.ok)
      opened.settingsRecord = migrateSettings(read.value as Record<string, unknown>)
  }
  if (names.includes(ENTRY.models)) {
    const read = jsonOf(json.get(ENTRY.models))
    opened.models = counted(read.ok ? checkModels(read.value) : fail, contents.models)
  }
  if (names.includes(ENTRY.skills)) {
    const read = jsonOf(json.get(ENTRY.skills))
    opened.skills = counted(
      read.ok ? checkOwnSkills(read.value, options.builtinSkills) : fail,
      contents.skills,
    )
  }
  if (names.includes(ENTRY.mcp)) {
    const read = jsonOf(json.get(ENTRY.mcp))
    opened.mcp = counted(read.ok ? checkMcp(read.value) : fail, contents.mcp)
  }
  if (names.includes(ENTRY.facts)) {
    const read = jsonOf(json.get(ENTRY.facts))
    opened.facts = counted(read.ok ? checkFacts(read.value) : fail, contents.facts ?? 0)
  }
  if (names.includes(ENTRY.lessons)) {
    const read = jsonOf(json.get(ENTRY.lessons))
    opened.lessons = counted(read.ok ? checkLessons(read.value) : fail, contents.lessons ?? 0)
  }
  if (names.includes(ENTRY.files)) {
    const read = jsonOf(json.get(ENTRY.files))
    opened.files = await checkFileEntries(
      archive,
      counted(read.ok ? checkFiles(read.value, fileNumbers) : fail, contents.files),
    )
  }
  if (contents.keys) {
    const read = jsonOf(json.get(ENTRY.keys))
    try {
      opened.keys = read.ok ? { ok: true, value: parseKeysEnvelope(read.value) } : fail
    } catch {
      opened.keys = fail
    }
  }
  return opened
}

/**
 * A backup of the Flutter app: the same entries as this app's, its manifest and its parts the
 * Flutter app's shapes (`flutter.ts`). The manifest is checked as the Flutter app checks it, its
 * counts against the entries both ways; each part is mapped to this app's shape and then checked
 * by this app's own check, as a part of this app's backup is - a part that fails is left out whole.
 */
const openFlutterBackup = async (
  archive: Uint8Array,
  names: string[],
  head: Record<string, unknown>,
  options: { builtinSkills: readonly string[] },
): Promise<OpenedBackup> => {
  const { version } = head
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1)
    throw new BackupError('not-backup', 'no manifest of a backup')
  if (version > FLUTTER_BACKUP_VERSION) throw new BackupError('newer', `version ${version}`)
  const kinds = names.map(entryKind)
  if (kinds.some((k) => !k)) throw new BackupError('not-backup', 'not a backup of this app')
  const checked = checkFlutterManifest(head)
  if (!checked) throw new BackupError('damaged', 'the manifest does not fit')
  const { manifest, counts } = checked
  const json = new Map<string, Uint8Array>()
  try {
    for await (const file of unzipEach(archive, {
      limits: BACKUP_UNZIP_LIMITS,
      accept: (name) => entryKind(name)?.kind !== 'file' && name !== ENTRY.manifest,
    }))
      json.set(file.name, file.bytes)
  } catch (err) {
    throw unzipProblem(err)
  }
  // What the manifest says is what the archive has - both ways, as the Flutter app reads it.
  const chatNumbers = kinds.flatMap((k) => (k?.kind === 'chat' ? [k.n] : []))
  const fileNumbers = new Set(kinds.flatMap((k) => (k?.kind === 'file' ? [k.n] : [])))
  const hasAll = (count: number, entry: (n: number) => string) =>
    Array.from({ length: count }, (_, i) => entry(i + 1)).every((name) => names.includes(name))
  const both = (count: number, entry: string) => count > 0 === names.includes(entry)
  if (
    chatNumbers.length !== counts.chats ||
    !hasAll(counts.chats, chatEntry) ||
    fileNumbers.size !== counts.files ||
    !hasAll(counts.files, fileEntry) ||
    names.includes(ENTRY.settings) !== manifest.contents.settings ||
    names.includes(ENTRY.keys) !== manifest.contents.keys ||
    !both(counts.files, ENTRY.files) ||
    !both(counts.models, ENTRY.models) ||
    !both(counts.skills, ENTRY.skills) ||
    !both(counts.mcp, ENTRY.mcp) ||
    !both(counts.facts, ENTRY.facts) ||
    !both(counts.lessons, ENTRY.lessons)
  )
    throw new BackupError('damaged', 'the manifest does not say what is in the archive')

  const notes = flutterNotes()
  const opened: OpenedBackup = { manifest, archive, flutter: notes }
  const read = (entry: string) => jsonOf(json.get(entry))
  /** A list part as read: an array of exactly the manifest's count, or undefined. */
  const list = (entry: string, count: number): unknown[] | undefined => {
    const r = read(entry)
    return r.ok && Array.isArray(r.value) && r.value.length === count ? r.value : undefined
  }

  if (counts.chats > 0) {
    opened.chats = checkChats(
      Array.from({ length: counts.chats }, (_, i) => {
        const r = read(chatEntry(i + 1))
        return r.ok ? flutterChat(r.value, notes) : undefined
      }),
    )
  }
  const skills = counts.skills > 0 ? list(ENTRY.skills, counts.skills) : []
  const keptSkills = skills ? flutterSkills(skills, options.builtinSkills, notes) : undefined
  if (counts.skills > 0) {
    opened.skills = keptSkills ? checkSkills(keptSkills, options.builtinSkills) : fail
    if (keptSkills) manifest.contents.skills = keptSkills.length
  }
  // The model choice is read with the settings (this app's chat provider, its image model): a
  // list that does not fit fails the settings whole.
  const models = counts.models > 0 ? list(ENTRY.models, counts.models) : []
  if (manifest.contents.settings) {
    const r = read(ENTRY.settings)
    // The person's skills of the backup that come back (never a name of a built-in skill here:
    // "off" there must not switch this app's built-in off).
    const skillNames = (keptSkills ?? []).flatMap((v) =>
      typeof v === 'object' && v !== null && typeof (v as { name?: unknown }).name === 'string'
        ? [(v as { name: string }).name]
        : [],
    )
    const mapped = r.ok && models ? flutterSettings(r.value, models, skillNames, notes) : undefined
    opened.settings = mapped ? checkSettings(mapped) : fail
    if (opened.settings.ok && mapped) opened.settingsRecord = mapped
    if (opened.settings.ok && r.ok) {
      const choices = flutterModels(r.value)
      if (choices.length > 0) {
        opened.models = checkModels(choices)
        manifest.contents.models = choices.length
      }
    }
  }
  if (counts.mcp > 0) {
    const raw = list(ENTRY.mcp, counts.mcp)
    const mapped = raw ? flutterMcp(raw, notes) : undefined
    opened.mcp = mapped ? checkMcp(mapped) : fail
    manifest.contents.mcp = mapped?.length ?? counts.mcp
  }
  if (counts.facts > 0) {
    const r = read(ENTRY.facts)
    opened.facts = counted(r.ok ? checkFacts(r.value) : fail, counts.facts)
  }
  if (counts.lessons > 0) {
    const r = read(ENTRY.lessons)
    opened.lessons = counted(r.ok ? checkLessons(r.value) : fail, counts.lessons)
  }
  if (counts.files > 0) {
    const r = read(ENTRY.files)
    opened.files = await checkFileEntries(
      archive,
      counted(r.ok ? checkFiles(r.value, fileNumbers) : fail, counts.files),
    )
  }
  if (manifest.contents.keys) {
    const r = read(ENTRY.keys)
    try {
      opened.keys = r.ok
        ? { ok: true, value: parseKeysEnvelope(r.value, FLUTTER_BACKUP_FORMAT) }
        : fail
    } catch {
      opened.keys = fail
    }
  }
  return opened
}

/** The workspace's files of a backup, unpacked one at a time as they are written. */
export async function* backupFiles(
  opened: OpenedBackup,
): AsyncGenerator<{ info: BackupFileInfo; bytes: Uint8Array }> {
  if (!opened.files?.ok) return
  const byEntry = new Map(opened.files.value.map((f) => [fileEntry(f.n), f]))
  for await (const file of unzipEach(opened.archive, {
    limits: BACKUP_UNZIP_LIMITS,
    accept: (name) => byEntry.has(name),
  })) {
    const info = byEntry.get(file.name)
    if (info) yield { info, bytes: file.bytes }
  }
}

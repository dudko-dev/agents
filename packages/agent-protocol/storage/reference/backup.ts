// The backup file, read and written (spec/backup.schema.json; README "Backup"). The reference
// reader takes three formats - the shared one (`agent.dudko.dev/backup`) and the two the apps
// wrote before it (the web app's `app-backup` 1-3, the Flutter app's `flutter-demo-backup` 1) -
// and says what is in any of them in ONE logical shape; the writer writes only the shared one.
//
// Reading is reading somebody else's bytes (`reference/zip.ts` holds the container's guards):
// every part is checked whole before anything is used, and a part that fails is LEFT OUT whole -
// the rest is read, and the result says which part and why. Only a file that is no backup of ours
// (`not_backup`), a newer one (`newer`), a damaged manifest or a manifest that says what the
// archive does not have (`damaged`), or one beyond the limits (`too_large`) is refused whole.
// Every guard has a name (`BackupFault`) that switches it off in a mutant of the reader, and a
// damaged archive in fixtures/backup that only that guard refuses (tests/backup.test.ts).
import { createCipheriv, createDecipheriv, createHash, pbkdf2Sync, randomBytes } from 'node:crypto'
import { legacyId } from '../src/contract.ts'
import {
  BACKUP_FORMAT,
  BACKUP_LIMITS,
  BACKUP_SCHEMA,
  BACKUP_VERSION,
  FLUTTER_FORMAT,
  WEB_FORMAT,
  createBackupValidators,
  keysFormatOf,
  type BackupDef,
  type IBackupLimits,
} from '../src/backup-spec.ts'
import {
  ZIP_FAULTS,
  ZipError,
  listZip,
  unzipEach,
  writeZip,
  type IZipLimits,
  type ZipFault,
} from './zip.ts'

export type BackupErrorCode =
  'not_backup' | 'too_large' | 'damaged' | 'newer' | 'passphrase' | 'invalid'

// Every guard of the reader above the container, one name each (a `ZipFault` is the container's).
export type BackupFault =
  | ZipFault
  | 'noManifest'
  | 'headFormat'
  | 'newer'
  | 'foreignEntry'
  | 'manifestShape'
  | 'entryCounts'
  | 'partReadable'
  | 'partShape'
  | 'partUnique'
  | 'partCap'
  | 'partCount'
  | 'skillFilePaths'
  | 'fileIndex'
  | 'filePath'
  | 'fileSize'
  | 'fileCap'
  | 'fileText'
  | 'filesTotal'
  | 'keysShape'
  | 'keysIterations'
  | 'keysSizes'
  | 'keysAad'
  | LegacyFault

// What a reader does for an OLD backup so that nothing the old app's own reader took is lost
// (README "Backup"): each is a leniency, and its fault turns it OFF - a mutant of the reader that
// loses what the old reader took (or, for a repeated id, what any reader was given). Not guards:
// they are not in `BACKUP_ONLY_FAULTS`.
export type LegacyFault =
  'messageIdGenerate' | 'messageIdMap' | 'messageIdRepeat' | 'nameNormalise' | 'mcpKeys'
export const LEGACY_FAULTS: LegacyFault[] = [
  'messageIdGenerate',
  'messageIdMap',
  'messageIdRepeat',
  'nameNormalise',
  'mcpKeys',
]

export const BACKUP_ONLY_FAULTS: BackupFault[] = [
  'noManifest',
  'headFormat',
  'newer',
  'foreignEntry',
  'manifestShape',
  'entryCounts',
  'partReadable',
  'partShape',
  'partUnique',
  'partCap',
  'partCount',
  'skillFilePaths',
  'fileIndex',
  'filePath',
  'fileSize',
  'fileCap',
  'fileText',
  'filesTotal',
  'keysShape',
  'keysIterations',
  'keysSizes',
  'keysAad',
]
export const BACKUP_FAULTS: BackupFault[] = [...ZIP_FAULTS, ...BACKUP_ONLY_FAULTS]

export class BackupError extends Error {
  readonly code: BackupErrorCode
  // The guard that refused it (the `BackupFault` that switches that guard off).
  readonly guard: BackupFault | undefined
  constructor(code: BackupErrorCode, message: string, guard?: BackupFault) {
    super(message)
    this.name = 'BackupError'
    this.code = code
    this.guard = guard
  }
}

// ---- the logical backup

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
export type JsonObject = { [key: string]: Json }

export interface IBackupChat {
  id: string
  title: string
  createdAt: number
  contentAt: number
  usage?: JsonObject
  source?: string
  messages: JsonObject[]
  // The original key of a message whose id is the encoding of one (`legacyId`), by that id.
  legacyKeys?: Record<string, string>
}

// An app's own document (the settings, the model choice): only that app reads `data`.
export interface IAppSection {
  app: string
  data: Json
}

export interface IBackupFile {
  n: number
  path: string
  mimeType: string
  text: boolean
  size: number
  updatedAt: number
  bytes: Uint8Array
}

export interface IKeysEnvelope {
  format: string
  version: 1
  kdf: { name: 'PBKDF2'; hash: 'SHA-256'; iterations: number; salt: string }
  cipher: { name: 'AES-GCM'; length: 256; iv: string }
  data: string
}

export interface IKeysPlain {
  providers: Record<string, Record<string, string>>
  mcpHeaders: Record<string, Record<string, string>>
}

// The web app's own, from its version 4: also the headers of the sites with keys, by host. The
// shared format has no place for them.
export interface IWebKeysPlain extends IKeysPlain {
  siteHeaders?: Record<string, Record<string, string>>
}

export interface IManifestOut {
  format: string
  version: number
  id: string
  created: string
  // The app that made it: the name a section is marked with; `version` is null where the format
  // does not say (the Flutter app's own old one).
  app: { name: string; version: string | null }
  contents: {
    chats: number
    settings: boolean
    models: boolean
    skills: number
    mcp: number
    facts: number
    lessons: number
    files: number
    keys: boolean
  }
}

export type Part<T> = { ok: true; value: T } | { ok: false; reason: BackupFault; detail: string }

export type PartName =
  'chats' | 'settings' | 'models' | 'skills' | 'mcp' | 'facts' | 'lessons' | 'files' | 'keys'

export interface IBackupRead {
  manifest: IManifestOut
  chats?: Part<IBackupChat[]>
  settings?: Part<IAppSection>
  models?: Part<IAppSection>
  skills?: Part<JsonObject[]>
  mcp?: Part<JsonObject[]>
  facts?: Part<JsonObject[]>
  lessons?: Part<JsonObject[]>
  files?: Part<IBackupFile[]>
  keys?: Part<IKeysEnvelope>
  // Sections of ANOTHER app that were not read (the reader names its own app).
  skipped: { part: 'settings' | 'models'; app: string }[]
  // Said in words for a person or a log: `chat_field_dropped:<chat>:<field>`.
  notes: string[]
}

export interface IReadOptions {
  // The app that reads: a settings or model section of another app is skipped (and said).
  app?: string
  limits?: Partial<IBackupLimits>
  faults?: readonly BackupFault[]
}

const has = (faults: readonly BackupFault[], f: BackupFault): boolean => faults.includes(f)
const validators = createBackupValidators()

// ---- entries

const FIXED = {
  manifest: 'manifest.json',
  settings: 'settings.json',
  models: 'models.json',
  skills: 'skills.json',
  mcp: 'mcp.json',
  facts: 'memory.json',
  lessons: 'lessons.json',
  files: 'files.json',
  keys: 'keys.enc.json',
} as const
const FIXED_NAMES: string[] = Object.values(FIXED)
export const chatEntry = (n: number): string => `chats/${n}.json`
export const fileEntry = (n: number): string => `files/${n}`
const CHAT_ENTRY = /^chats\/([1-9]\d{0,5})\.json$/
const FILE_ENTRY = /^files\/([1-9]\d{0,5})$/

type EntryKind = 'fixed' | 'chat' | 'file'
const entryKind = (name: string): { kind: EntryKind; n: number } | undefined => {
  if (FIXED_NAMES.includes(name)) return { kind: 'fixed', n: 0 }
  const chat = CHAT_ENTRY.exec(name)
  if (chat) return { kind: 'chat', n: Number(chat[1]) }
  const file = FILE_ENTRY.exec(name)
  if (file) return { kind: 'file', n: Number(file[1]) }
  return undefined
}

// The container's limits: an entry of the archive that is not a workspace file may be as large as
// `maxEntryBytes` (a chat with its pictures); a workspace file only `maxFileBytes`.
const zipLimitsOf = (limits: IBackupLimits): IZipLimits => ({
  ...limits,
  maxFileBytes: Math.max(limits.maxEntryBytes, limits.maxFileBytes),
})

const limitsOf = (o: Partial<IBackupLimits> | undefined): IBackupLimits => ({
  ...BACKUP_LIMITS,
  ...o,
})

// What a failed container read is, said in the backup's words.
const zipProblem = (err: unknown): BackupError => {
  if (err instanceof ZipError) {
    const code: BackupErrorCode =
      err.code === 'not_zip'
        ? 'not_backup'
        : err.code === 'too_large' || err.code === 'too_many'
          ? 'too_large'
          : 'damaged'
    return new BackupError(code, err.message, err.guard)
  }
  return new BackupError('damaged', err instanceof Error ? err.message : String(err))
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const textOf = (bytes: Uint8Array): string | undefined => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return undefined
  }
}

const jsonOf = (bytes: Uint8Array | undefined): { ok: true; value: unknown } | { ok: false } => {
  if (!bytes) return { ok: false }
  const text = textOf(bytes)
  if (text === undefined) return { ok: false }
  try {
    return { ok: true, value: JSON.parse(text) as unknown }
  } catch {
    return { ok: false }
  }
}

const UNSAFE_PATH = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/

// Why this is not a path of the workspace as the apps keep it (null: it is). The workspace's own
// rule, said once: absolute, no control or text-direction character, no backslash, no empty, `.`
// or `..` segment, a segment of at most `maxSegmentChars`, at most `maxPathChars` in all.
export const pathProblem = (
  path: string,
  limits: Pick<IBackupLimits, 'maxPathChars' | 'maxSegmentChars'> = BACKUP_LIMITS,
): string | null => {
  if (!path.startsWith('/')) return 'it is not absolute'
  if (UNSAFE_PATH.test(path)) return 'it has a control or text-direction character'
  if (path.includes('\\')) return 'it has a backslash'
  if (path.length > limits.maxPathChars) return 'it is too long'
  for (const segment of path.slice(1).split('/')) {
    if (!segment) return 'it has an empty segment'
    if (segment === '.' || segment === '..') return 'it has a "." or ".." segment'
    if (segment.length > limits.maxSegmentChars) return 'a part of it is too long'
  }
  return null
}

// ---- what an old backup needs to be read whole

// A key that breaks the rules of an id (spec "Legacy keys"): empty, or with a control character.
// The old formats took such a message id (a tab, a line feed, a carriage return, or nothing).
const BREAKS_ID = /[\u0000-\u001f\u007f]/
export const breaksIdRules = (key: string): boolean => key === '' || BREAKS_ID.test(key)

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567'
// RFC 4648 base32, lower case, no padding.
export const base32 = (bytes: Uint8Array): string => {
  let out = ''
  let bits = 0
  let value = 0
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
    value &= (1 << bits) - 1
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31]
  return out
}

// The id of a message of an old chat that has none: the same chat and place give the same id.
export const generatedMessageId = (chatId: string, index: number): string =>
  `legacy-${base32(createHash('sha256').update(`${chatId}\n${index}`, 'utf8').digest())}`

// `<id>~<k>`, of at most `MESSAGE_ID_MAX` characters (code points, as the schema counts them): an id
// that would be longer is cut first.
export const MESSAGE_ID_MAX = 1024
const withSuffix = (id: string, k: number): string => {
  const suffix = `~${k}`
  return `${[...id].slice(0, MESSAGE_ID_MAX - suffix.length).join('')}${suffix}`
}

// The ids of one chat's messages made different, nothing dropped: the first message of an id keeps
// it; each later one takes `<id>~<k>` for the smallest k >= 2 that no message of the chat has as
// its id (the ids as given count, and the ones taken so far). The same chat gives the same ids.
export const uniqueMessageIds = (ids: readonly string[]): string[] => {
  const given = new Set(ids)
  const taken = new Set<string>()
  return ids.map((id) => {
    let own = id
    for (let k = 2; taken.has(own); k += 1) {
      own = withSuffix(id, k)
      if (given.has(own)) own = id
    }
    taken.add(own)
    return own
  })
}

// The messages of a chat as the shared chat holds them, nothing of what the reader was given left
// out: in an OLD chat an id that breaks the rules of an id is its `legacyId` and the original is
// kept (`legacyKeys`), a message with no id gets a made one; in any chat a message whose id an
// earlier one has takes `<id>~<k>` (`uniqueMessageIds`).
const fixMessageIds = (
  chatId: string,
  messages: JsonObject[],
  given: Record<string, string> | undefined,
  old: boolean,
  faults: readonly BackupFault[],
): {
  messages: JsonObject[]
  legacyKeys: Record<string, string> | undefined
  mapped: boolean
  generated: boolean
  repeated: boolean
} => {
  let mapped = false
  let generated = false
  const originals: (string | undefined)[] = []
  const ids = messages.map((m, index) => {
    let id = typeof m.id === 'string' ? m.id : undefined
    let original: string | undefined
    if (old && id !== undefined && breaksIdRules(id) && !has(faults, 'messageIdMap')) {
      original = id
      id = legacyId(id)
      mapped = true
    }
    if (old && id === undefined && !has(faults, 'messageIdGenerate')) {
      id = generatedMessageId(chatId, index)
      generated = true
    }
    originals.push(original)
    return id
  })
  const unique =
    !has(faults, 'messageIdRepeat') && ids.every((id) => id !== undefined)
      ? uniqueMessageIds(ids as string[])
      : ids
  const repeated = unique.some((id, i) => id !== ids[i])
  const legacyKeys: Record<string, string> = { ...given }
  originals.forEach((original, i) => {
    if (original !== undefined) legacyKeys[unique[i]!] = original
  })
  return {
    messages: messages.map((m, i) =>
      unique[i] === undefined || unique[i] === m.id ? m : { ...m, id: unique[i] },
    ),
    legacyKeys: Object.keys(legacyKeys).length > 0 ? legacyKeys : undefined,
    mapped,
    generated,
    repeated,
  }
}

// The web app's old backups name a tool's rule by the tool (`show`); the shared format, as the
// Flutter app, by the server and the tool (`maps__show`).
const mcpKeysOfWeb = (value: unknown, faults: readonly BackupFault[]): unknown => {
  if (has(faults, 'mcpKeys') || !Array.isArray(value)) return value
  return value.map((item: unknown) => {
    if (!isObject(item) || typeof item.name !== 'string' || !isObject(item.toolPermissions))
      return item
    const rules: Record<string, unknown> = {}
    for (const [tool, permission] of Object.entries(item.toolPermissions))
      rules[`${item.name}__${tool}`] = permission
    return { ...item, toolPermissions: rules }
  })
}

// ---- the checks of the parts (the reader's and the writer's)

const fail = (
  reason: BackupFault,
  detail: string,
): { ok: false; reason: BackupFault; detail: string } => ({
  ok: false,
  reason,
  detail,
})

const shape = (
  faults: readonly BackupFault[],
  def: BackupDef,
  value: unknown,
): string | undefined => {
  if (has(faults, 'partShape')) return undefined
  const problems = validators.check(def, value)
  return problems.length > 0 ? problems[0] : undefined
}

const MAX_LIST = { skills: 1000, mcp: 50, facts: 1000, lessons: 1000 } as const

// A list part (skills, MCP servers, facts, lessons): each item of its shape, the key of each once.
const checkList = (
  name: 'skills' | 'mcp' | 'facts' | 'lessons',
  value: unknown,
  expected: number,
  faults: readonly BackupFault[],
  kind: IHead['kind'] = 'shared',
): Part<JsonObject[]> => {
  const def: BackupDef = {
    skills: 'SkillRecord',
    mcp: 'McpRecord',
    facts: 'FactRecord',
    lessons: 'LessonRecord',
  }[name] as BackupDef
  const key = { skills: 'name', mcp: 'name', facts: 'id', lessons: 'name' }[name]
  if (!Array.isArray(value) && !has(faults, 'partShape'))
    return fail('partShape', `${name} is not a list`)
  const list = value as unknown[]
  if (list.length > MAX_LIST[name] && !has(faults, 'partCap'))
    return fail('partCap', `more than ${MAX_LIST[name]} ${name}`)
  const seen = new Set<string>()
  for (const item of list) {
    const bad = shape(faults, def, item)
    if (bad) return fail('partShape', bad)
    const id = String((item as Record<string, unknown>)[key])
    if (seen.has(id) && !has(faults, 'partUnique')) return fail('partUnique', `${id} twice`)
    seen.add(id)
    // A tool's rule is under `<server>__<tool>` (the Flutter app's own old backups are as that app
    // wrote them: it does not check the key).
    if (name === 'mcp' && kind !== 'flutter' && !has(faults, 'partShape')) {
      const prefix = `${id}__`
      for (const rule of Object.keys((item as { toolPermissions?: object }).toolPermissions ?? {}))
        if (!rule.startsWith(prefix) || rule.length === prefix.length)
          return fail('partShape', `${id}: the rule "${rule}" is not under <server>__<tool>`)
    }
    if (name === 'skills' && !has(faults, 'skillFilePaths')) {
      const paths = new Set<string>()
      for (const f of (item as { files: { path: string }[] }).files) {
        if (paths.has(f.path)) return fail('skillFilePaths', `${id}: ${f.path} twice`)
        paths.add(f.path)
      }
    }
  }
  if (list.length !== expected && !has(faults, 'partCount'))
    return fail('partCount', `${list.length} where the manifest says ${expected}`)
  return { ok: true, value: list as JsonObject[] }
}

// Whether `id` is what an original key that breaks the rules of an id comes to in a backup: its
// `legacyId`, or that made different from another message's (`<legacyId>~<k>`, the start of it when
// it was cut to make room).
const idOfKey = (id: string, original: string): boolean => {
  if (!breaksIdRules(original)) return false
  const encoded = legacyId(original)
  if (id === encoded) return true
  const base = id.replace(/~[0-9]+$/, '')
  return base !== id && encoded.startsWith(base)
}

// The ids of a chat's messages: each once (a reader has made them so), and the original keys it names
// are of ids it has.
const messageKeysProblem = (
  chat: IBackupChat,
  faults: readonly BackupFault[],
): { ok: false; reason: BackupFault; detail: string } | undefined => {
  const ids = new Set<string>()
  for (const m of chat.messages) {
    const id = String(m.id)
    if (ids.has(id) && !has(faults, 'partUnique'))
      return fail('partUnique', `${chat.id}: the message ${id} twice`)
    ids.add(id)
  }
  if (has(faults, 'partShape')) return undefined
  for (const [id, original] of Object.entries(chat.legacyKeys ?? {}))
    if (!ids.has(id) || !idOfKey(id, original))
      return fail('partShape', `${chat.id}: ${id} is not the id of the original key given`)
  return undefined
}

// `reading`: a reader makes what it was given whole (a repeated message id, an old chat's); the
// writer refuses it.
const checkChatList = (
  values: unknown[],
  def: 'ChatRecord' | 'OldChatRecord',
  faults: readonly BackupFault[],
  notes: string[],
  reading = false,
): Part<IBackupChat[]> => {
  const out: IBackupChat[] = []
  const ids = new Set<string>()
  for (const raw of values) {
    let value = raw
    if (def === 'OldChatRecord' && isObject(raw)) {
      // The old writers' chat records kept fields a later one added (the web app's schema is
      // loose): the ones this shape does not know are dropped, and said.
      const known = new Set([
        'id',
        'title',
        'createdAt',
        'updatedAt',
        'totalUsage',
        'source',
        'messages',
      ])
      const kept: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(raw)) {
        if (known.has(k)) kept[k] = v
        else notes.push(`chat_field_dropped:${String(raw.id)}:${k}`)
      }
      value = kept
    }
    const bad = shape(faults, def, value)
    if (bad) return fail('partShape', bad)
    const v = value as Record<string, unknown>
    const old = def === 'OldChatRecord'
    let messages = v.messages as JsonObject[]
    let legacyKeys = v.legacyKeys as Record<string, string> | undefined
    if (reading) {
      const fixed = fixMessageIds(v.id as string, messages, legacyKeys, old, faults)
      messages = fixed.messages
      legacyKeys = fixed.legacyKeys
      if (fixed.mapped) notes.push(`message_id_mapped:${String(v.id)}`)
      if (fixed.generated) notes.push(`message_id_generated:${String(v.id)}`)
      if (fixed.repeated) notes.push(`message_id_repeated:${String(v.id)}`)
    }
    const chat: IBackupChat = {
      id: v.id as string,
      title: v.title as string,
      createdAt: v.createdAt as number,
      contentAt: (old ? v.updatedAt : v.contentAt) as number,
      ...(old
        ? v.totalUsage !== undefined
          ? { usage: v.totalUsage as JsonObject }
          : {}
        : v.usage !== undefined
          ? { usage: v.usage as JsonObject }
          : {}),
      ...(v.source !== undefined ? { source: v.source as string } : {}),
      messages,
      ...(legacyKeys ? { legacyKeys } : {}),
    }
    // An old chat is now a shared one: held to the shared chat's rules, all of them.
    if (old) {
      const again = shape(faults, 'ChatRecord', chat)
      if (again) return fail('partShape', again)
    }
    const problem = messageKeysProblem(chat, faults)
    if (problem) return problem
    if (ids.has(chat.id) && !has(faults, 'partUnique'))
      return fail('partUnique', `${chat.id} twice`)
    ids.add(chat.id)
    out.push(chat)
  }
  return { ok: true, value: out }
}

const checkFileIndex = (
  value: unknown,
  entries: ReadonlySet<number>,
  expected: number,
  limits: IBackupLimits,
  faults: readonly BackupFault[],
): Part<Omit<IBackupFile, 'bytes'>[]> => {
  if (!Array.isArray(value) && !has(faults, 'partShape'))
    return fail('partShape', 'files is not a list')
  const paths = new Set<string>()
  const numbers = new Set<number>()
  let total = 0
  const out: Omit<IBackupFile, 'bytes'>[] = []
  for (const item of value as unknown[]) {
    const bad = shape(faults, 'FileEntry', item)
    if (bad) return fail('partShape', bad)
    const f = item as Omit<IBackupFile, 'bytes'>
    const why = pathProblem(f.path, limits)
    if (why && !has(faults, 'filePath')) return fail('filePath', `${f.path}: ${why}`)
    if ((paths.has(f.path) || numbers.has(f.n) || !entries.has(f.n)) && !has(faults, 'fileIndex'))
      return fail('fileIndex', `${f.path}: its number or its path is not one of an entry`)
    paths.add(f.path)
    numbers.add(f.n)
    total += f.size
    out.push(f)
  }
  if (numbers.size !== entries.size && !has(faults, 'fileIndex'))
    return fail('fileIndex', 'a file entry that is in no index')
  if (total > limits.maxTotalBytes && !has(faults, 'filesTotal'))
    return fail('filesTotal', `more than ${limits.maxTotalBytes} bytes of files`)
  if (out.length !== expected && !has(faults, 'partCount'))
    return fail('partCount', `${out.length} files where the manifest says ${expected}`)
  return { ok: true, value: out }
}

const SALT_BYTES = 16
const IV_BYTES = 12

const checkKeysEnvelope = (
  value: unknown,
  backupFormat: string,
  faults: readonly BackupFault[],
): Part<IKeysEnvelope> => {
  // The rounds asked for are bounded by the schema; a mutant that does not check them hands the
  // schema the minimum instead.
  const probe =
    has(faults, 'keysIterations') && isObject(value) && isObject(value.kdf)
      ? { ...value, kdf: { ...value.kdf, iterations: 600_000 } }
      : value
  if (isObject(value) && isObject(value.kdf) && !has(faults, 'keysIterations')) {
    const rounds = value.kdf.iterations
    if (typeof rounds === 'number' && (rounds < 600_000 || rounds > 6_000_000))
      return fail('keysIterations', `${rounds} rounds of the key derivation`)
  }
  const bad = has(faults, 'keysShape') ? undefined : shape(faults, 'KeysEnvelope', probe)
  if (bad) return fail('keysShape', bad)
  const e = value as IKeysEnvelope
  if (e.format !== keysFormatOf(backupFormat) && !has(faults, 'keysShape'))
    return fail('keysShape', `the keys are those of ${e.format}`)
  const b64 = (s: string): number => Buffer.from(s, 'base64').length
  if (
    !has(faults, 'keysSizes') &&
    (b64(e.kdf.salt) !== SALT_BYTES || b64(e.cipher.iv) !== IV_BYTES || b64(e.data) < 16)
  )
    return fail('keysSizes', 'a salt, an IV or a ciphertext of the wrong size')
  return { ok: true, value: e }
}

// ---- reading

interface IHead {
  format: string
  version: number
  kind: 'shared' | 'web' | 'flutter'
  app?: string
}

const readable = BACKUP_SCHEMA['x-readable']

interface ICounts {
  chats: number
  skills: number
  mcp: number
  facts: number
  lessons: number
  files: number
  models: number
}

const manifestOf = (
  head: IHead,
  value: unknown,
): { manifest: IManifestOut; counts: ICounts; present: Record<string, boolean> } | undefined => {
  const def: BackupDef =
    head.kind === 'shared' ? 'Manifest' : head.kind === 'web' ? 'WebManifest' : 'FlutterManifest'
  if (validators.check(def, value).length > 0) return undefined
  const m = value as Record<string, any>
  if (Number.isNaN(Date.parse(m.created as string))) return undefined
  const c = m.contents as Record<string, number | boolean | undefined>
  const flag = (v: number | boolean | undefined): boolean =>
    typeof v === 'boolean' ? v : (v ?? 0) > 0
  const counts = {
    chats: c.chats as number,
    skills: c.skills as number,
    mcp: c.mcp as number,
    facts: (c.facts as number | undefined) ?? 0,
    lessons: (c.lessons as number | undefined) ?? 0,
    files: c.files as number,
    models: typeof c.models === 'boolean' ? (c.models ? 1 : 0) : (c.models as number),
  }
  const manifest: IManifestOut = {
    format: m.format as string,
    version: m.version as number,
    id: m.id as string,
    created: m.created as string,
    app:
      head.kind === 'shared'
        ? { name: m.app.name as string, version: m.app.version as string }
        : head.kind === 'web'
          ? { name: 'web', version: m.app.version as string }
          : { name: 'flutter', version: null },
    contents: {
      ...counts,
      models: counts.models > 0,
      settings: flag(c.settings),
      keys: flag(c.keys),
    },
  }
  return {
    manifest,
    counts,
    present: { settings: flag(c.settings), keys: flag(c.keys) },
  }
}

// Whether the manifest says what the archive has. The shared and the Flutter formats say it both
// ways (a part is in the archive exactly when its count is above 0); the web app's old one only
// "what it counts is there" (and what its version does not have is not).
const countsAgree = (
  head: IHead,
  contents: IManifestOut['contents'] & Record<string, any>,
  modelsCount: number,
  raw: Record<string, any>,
  names: Set<string>,
  chatNumbers: number[],
  fileNumbers: Set<number>,
): boolean => {
  const all = (count: number, entry: (n: number) => string): boolean =>
    Array.from({ length: count }, (_, i) => i + 1).every((n) => names.has(entry(n)))
  if (
    chatNumbers.length !== contents.chats ||
    !all(contents.chats, chatEntry) ||
    fileNumbers.size !== contents.files ||
    !all(contents.files, fileEntry) ||
    names.has(FIXED.settings) !== contents.settings ||
    names.has(FIXED.keys) !== contents.keys
  )
    return false
  if (head.kind === 'web') {
    const rawContents = raw.contents as Record<string, number | undefined>
    return !(
      (contents.files > 0 && !names.has(FIXED.files)) ||
      (modelsCount > 0 && !names.has(FIXED.models)) ||
      (contents.skills > 0 && !names.has(FIXED.skills)) ||
      (contents.mcp > 0 && !names.has(FIXED.mcp)) ||
      (contents.facts > 0 && !names.has(FIXED.facts)) ||
      (head.version < 2 && names.has(FIXED.facts)) ||
      (contents.lessons > 0 && !names.has(FIXED.lessons)) ||
      (head.version < 3 && (names.has(FIXED.lessons) || rawContents.lessons !== undefined))
    )
  }
  const both = (count: number, entry: string): boolean => count > 0 === names.has(entry)
  return (
    both(contents.files, FIXED.files) &&
    both(modelsCount, FIXED.models) &&
    both(contents.skills, FIXED.skills) &&
    both(contents.mcp, FIXED.mcp) &&
    both(contents.facts, FIXED.facts) &&
    both(contents.lessons, FIXED.lessons)
  )
}

// Read a backup. Every part is checked whole; the files are unpacked once, checked, and kept in
// the result (a real reader hands them on one at a time).
export const readBackup = (archive: Uint8Array, o: IReadOptions = {}): IBackupRead => {
  const limits = limitsOf(o.limits)
  const faults = o.faults ?? []
  const zipFaults = faults.filter((f): f is ZipFault => (ZIP_FAULTS as string[]).includes(f))
  const zipLimits = zipLimitsOf(limits)
  const unzip = (accept: (name: string) => boolean): Map<string, Uint8Array> => {
    const out = new Map<string, Uint8Array>()
    try {
      for (const f of unzipEach(archive, {
        limits: zipLimits,
        faults: zipFaults,
        accept,
        normalise: true,
      }))
        out.set(f.name, f.bytes)
    } catch (err) {
      throw zipProblem(err)
    }
    return out
  }

  // A name that is not in normal form is read as its normal form for now: whether that is allowed
  // depends on the format, and the manifest says which it is.
  let names: Set<string>
  let renamed: string[]
  try {
    const listing = listZip(archive, zipLimits, zipFaults, { normalise: true })
    names = new Set(listing.map((e) => (e.directory ? `${e.name}/` : e.name)))
    renamed = listing.filter((e) => e.normalized).map((e) => e.name)
  } catch (err) {
    throw zipProblem(err)
  }
  if (!names.has(FIXED.manifest) && !has(faults, 'noManifest'))
    throw new BackupError('not_backup', 'no manifest', 'noManifest')
  // The manifest first: a file of a newer version is said to be one - it may have entries this
  // version does not know - before anything else of it is read.
  const manifestBytes = unzip((n) => n === FIXED.manifest).get(FIXED.manifest)
  const headJson = jsonOf(manifestBytes)
  const raw = headJson.ok && isObject(headJson.value) ? headJson.value : undefined
  const known = readable.find((r) => r.format === raw?.format)
  if (
    (!raw ||
      !known ||
      typeof raw.version !== 'number' ||
      !Number.isInteger(raw.version) ||
      raw.version < 1) &&
    !has(faults, 'headFormat')
  )
    throw new BackupError('not_backup', 'no manifest of a backup', 'headFormat')
  const head: IHead = {
    format: known!.format,
    version: raw!.version as number,
    kind: known!.kind,
    ...(known!.app ? { app: known!.app } : {}),
  }
  if (head.version > Math.max(...known!.versions) && !has(faults, 'newer'))
    throw new BackupError('newer', `version ${head.version}`, 'newer')
  // The shared format is strict about it (as the writer is); the old ones are read as the web app
  // reads them, the name as its normal form. That changes nothing of what is read: every name a
  // backup has is ASCII, so the normal form of a name that was not is not one either, and such an
  // archive is refused as a foreign entry below (the web app's reader does the same) - it only
  // decides which guard says so.
  if (
    renamed.length > 0 &&
    (head.kind === 'shared' || has(faults, 'nameNormalise')) &&
    !has(faults, 'nameNotNfc')
  )
    throw new BackupError(
      'damaged',
      'a name in the archive is not in normal form (NFC)',
      'nameNotNfc',
    )
  const kinds = [...names].map(entryKind)
  if (kinds.some((k) => !k) && !has(faults, 'foreignEntry'))
    throw new BackupError('not_backup', 'not a backup of ours', 'foreignEntry')

  const json = unzip((n) => entryKind(n)?.kind !== 'file' && n !== FIXED.manifest)

  const checked = manifestOf(head, raw)
  if (!checked && !has(faults, 'manifestShape'))
    throw new BackupError('damaged', 'the manifest does not fit', 'manifestShape')
  const { manifest, counts } = checked!
  const chatNumbers = kinds.flatMap((k) => (k?.kind === 'chat' ? [k.n] : []))
  const fileNumbers = new Set(kinds.flatMap((k) => (k?.kind === 'file' ? [k.n] : [])))
  if (
    !countsAgree(head, manifest.contents, counts.models, raw!, names, chatNumbers, fileNumbers) &&
    !has(faults, 'entryCounts')
  )
    throw new BackupError(
      'damaged',
      'the manifest does not say what is in the archive',
      'entryCounts',
    )

  const out: IBackupRead = { manifest, skipped: [], notes: [] }
  // A part that is not JSON (or not UTF-8) is left out; a reader without that guard reads it as null.
  const read = (name: string): { ok: true; value: unknown } | { ok: false } => {
    const r = jsonOf(json.get(name))
    return !r.ok && has(faults, 'partReadable') ? { ok: true, value: null } : r
  }
  const unreadable = fail('partReadable', 'not JSON')

  if (manifest.contents.chats > 0) {
    const values: unknown[] = []
    let ok = true
    for (let n = 1; n <= manifest.contents.chats && ok; n += 1) {
      const r = read(chatEntry(n))
      if (r.ok) values.push(r.value)
      else ok = false
    }
    out.chats = ok
      ? checkChatList(
          values,
          head.kind === 'shared' ? 'ChatRecord' : 'OldChatRecord',
          faults,
          out.notes,
          true,
        )
      : unreadable
  }
  // A section marked by its app (old formats: the app that wrote the format).
  const section = (name: 'settings' | 'models'): Part<IAppSection> | undefined => {
    if (!names.has(FIXED[name])) return undefined
    const r = read(FIXED[name])
    if (!r.ok) return unreadable
    if (head.kind === 'shared') {
      const bad = shape(faults, 'AppSection', r.value)
      return bad ? fail('partShape', bad) : { ok: true, value: r.value as IAppSection }
    }
    if (name === 'settings' ? !isObject(r.value) : !Array.isArray(r.value))
      return fail('partShape', `${name} is not what the app wrote`)
    if (
      name === 'models' &&
      (r.value as unknown[]).length !== counts.models &&
      !has(faults, 'partCount')
    )
      return fail('partCount', 'the models are not as many as the manifest says')
    return { ok: true, value: { app: head.app!, data: r.value as Json } }
  }
  for (const name of ['settings', 'models'] as const) {
    const part = section(name)
    if (!part) continue
    if (part.ok && o.app !== undefined && part.value.app !== o.app) {
      out.skipped.push({ part: name, app: part.value.app })
      continue
    }
    out[name] = part
  }
  for (const name of ['skills', 'mcp', 'facts', 'lessons'] as const) {
    if (!names.has(FIXED[name])) continue
    const r = read(FIXED[name])
    out[name] = r.ok
      ? checkList(
          name,
          name === 'mcp' && head.kind === 'web' ? mcpKeysOfWeb(r.value, faults) : r.value,
          counts[name],
          faults,
          head.kind,
        )
      : unreadable
  }
  if (names.has(FIXED.files)) {
    const r = read(FIXED.files)
    const index = r.ok
      ? checkFileIndex(r.value, fileNumbers, counts.files, limits, faults)
      : unreadable
    out.files = index.ok ? unpackFiles(index.value, unzip, limits, faults) : index
  }
  if (manifest.contents.keys) {
    const r = read(FIXED.keys)
    out.keys = r.ok ? checkKeysEnvelope(r.value, manifest.format, faults) : unreadable
  }
  return out
}

// The files of the workspace, each unpacked once and checked: its size, its cap, text that is text.
const unpackFiles = (
  index: Omit<IBackupFile, 'bytes'>[],
  unzip: (accept: (name: string) => boolean) => Map<string, Uint8Array>,
  limits: IBackupLimits,
  faults: readonly BackupFault[],
): Part<IBackupFile[]> => {
  if (index.length === 0) return { ok: true, value: [] }
  const byEntry = new Map(index.map((f) => [fileEntry(f.n), f]))
  const bytes = unzip((n) => byEntry.has(n))
  const out: IBackupFile[] = []
  for (const info of index) {
    const data = bytes.get(fileEntry(info.n))!
    if (data.length !== info.size && !has(faults, 'fileSize'))
      return fail('fileSize', `${info.path} is not the size the index says`)
    if (data.length > limits.maxFileBytes && !has(faults, 'fileCap'))
      return fail('fileCap', `${info.path} is over ${limits.maxFileBytes} bytes`)
    if (info.text && textOf(data) === undefined && !has(faults, 'fileText'))
      return fail('fileText', `${info.path} is not text`)
    out.push({ ...info, bytes: data })
  }
  return { ok: true, value: out }
}

// ---- the keys

export const KEYS = {
  iterations: 600_000,
  passphraseMinChars: 12,
} as const

const aad = (format: string, id: string, faults: readonly BackupFault[]): Buffer =>
  Buffer.from(`${keysFormatOf(format)}/1/${has(faults, 'keysAad') ? '' : id}`, 'utf8')

const deriveKey = (passphrase: string, salt: Buffer, iterations: number): Buffer =>
  pbkdf2Sync(Buffer.from(passphrase.normalize('NFC'), 'utf8'), salt, iterations, 32, 'sha256')

// The random values an envelope draws. Only the fixtures and the tests fix them (so an archive
// made again is the same bytes), through the `...FixedForTests` functions below; the public
// functions always draw fresh ones.
export interface IFixedSeal {
  salt: Uint8Array
  iv: Uint8Array
}

const sealWith = (
  plain: IKeysPlain,
  passphrase: string,
  o: { backupFormat: string; backupId: string; iterations?: number },
  fixed?: IFixedSeal,
): IKeysEnvelope => {
  if ([...passphrase].length < KEYS.passphraseMinChars)
    throw new BackupError('passphrase', 'the passphrase is too short')
  const salt = Buffer.from(fixed?.salt ?? randomBytes(SALT_BYTES))
  const iv = Buffer.from(fixed?.iv ?? randomBytes(IV_BYTES))
  const iterations = o.iterations ?? KEYS.iterations
  const cipher = createCipheriv('aes-256-gcm', deriveKey(passphrase, salt, iterations), iv)
  cipher.setAAD(aad(o.backupFormat, o.backupId, []))
  const data = Buffer.concat([
    cipher.update(JSON.stringify(plain), 'utf8'),
    cipher.final(),
    cipher.getAuthTag(),
  ])
  return {
    format: keysFormatOf(o.backupFormat),
    version: 1,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations, salt: salt.toString('base64') },
    cipher: { name: 'AES-GCM', length: 256, iv: iv.toString('base64') },
    data: data.toString('base64'),
  }
}

// The keys under a passphrase, bound to the backup (its format and its id). The salt and the IV
// are drawn at random every time: a caller cannot choose them (a repeated IV under one key breaks
// AES-GCM).
export const sealKeys = (
  plain: IKeysPlain,
  passphrase: string,
  o: { backupFormat: string; backupId: string; iterations?: number },
): IKeysEnvelope => sealWith(plain, passphrase, o)

// TEST-ONLY: the same with the salt and the IV given - for the fixtures and for tests that must
// know them. Never for a backup a person keeps.
export const sealKeysFixedForTests = (
  plain: IKeysPlain,
  passphrase: string,
  o: { backupFormat: string; backupId: string; iterations?: number },
  fixed: IFixedSeal,
): IKeysEnvelope => sealWith(plain, passphrase, o, fixed)

// The keys back. A wrong passphrase, a changed byte and keys of another backup are ONE refusal
// (`passphrase`): AES-GCM's tag cannot tell them apart and nothing is opened either way.
export const openKeys = (
  read: IBackupRead,
  passphrase: string,
  faults: readonly BackupFault[] = [],
): IWebKeysPlain => {
  if (!read.keys?.ok) throw new BackupError('damaged', 'there are no keys in this backup')
  const e = read.keys.value
  const data = Buffer.from(e.data, 'base64')
  let plain: Buffer
  try {
    const decipher = createDecipheriv(
      'aes-256-gcm',
      deriveKey(passphrase, Buffer.from(e.kdf.salt, 'base64'), e.kdf.iterations),
      Buffer.from(e.cipher.iv, 'base64'),
    )
    decipher.setAAD(aad(read.manifest.format, read.manifest.id, faults))
    decipher.setAuthTag(data.subarray(data.length - 16))
    plain = Buffer.concat([decipher.update(data.subarray(0, data.length - 16)), decipher.final()])
  } catch {
    throw new BackupError('passphrase', 'the passphrase does not open these keys')
  }
  const value = jsonOf(plain)
  const { format } = read.manifest
  const def = format === WEB_FORMAT || format === FLUTTER_FORMAT ? 'WebKeysPlain' : 'KeysPlain'
  if (!value.ok || validators.check(def, value.value).length > 0)
    throw new BackupError('damaged', 'not the keys of a backup')
  return value.value as IWebKeysPlain
}

// ---- writing

export interface IBackupContent {
  chats?: IBackupChat[]
  settings?: IAppSection
  models?: IAppSection
  skills?: JsonObject[]
  mcp?: JsonObject[]
  facts?: JsonObject[]
  lessons?: JsonObject[]
  files?: Omit<IBackupFile, 'n' | 'size'>[]
  // Under a passphrase only: without one, no key material is written at all.
  keys?: { plain: IKeysPlain; passphrase: string }
}

export interface IWriteOptions {
  app: { name: string; version: string }
  id: string
  created: string
  limits?: Partial<IBackupLimits>
}

const bytesOfJson = (v: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(v))

// A backup in the shared format. The content is held to the checks a reader makes (a part a reader
// would leave out is refused here, `invalid`): a file the app made is one the app can read.
export const writeBackup = (content: IBackupContent, o: IWriteOptions): Uint8Array =>
  writeWith(content, o)

// TEST-ONLY: the same with the keys' salt and IV given (the fixtures are the same bytes every time
// they are written).
export const writeBackupFixedForTests = (
  content: IBackupContent,
  o: IWriteOptions,
  fixed: IFixedSeal,
): Uint8Array => writeWith(content, o, fixed)

const writeWith = (content: IBackupContent, o: IWriteOptions, fixed?: IFixedSeal): Uint8Array => {
  const limits = limitsOf(o.limits)
  const invalid = (what: string, why: string): BackupError =>
    new BackupError('invalid', `${what}: ${why}`)
  const entries: { name: string; bytes: Uint8Array }[] = []
  const chats = content.chats ?? []
  const lists = ['skills', 'mcp', 'facts', 'lessons'] as const
  const files = content.files ?? []
  for (const section of ['settings', 'models'] as const) {
    const s = content[section]
    if (s) {
      const bad = validators.check('AppSection', s)[0]
      if (bad) throw invalid(section, bad)
      if (s.app !== o.app.name)
        throw invalid(section, 'a section is marked by the app that writes it')
    }
  }
  const chatsPart = checkChatList(chats, 'ChatRecord', [], [])
  if (!chatsPart.ok) throw invalid('chats', chatsPart.detail)
  for (const name of lists) {
    const list = content[name] ?? []
    const part = checkList(name, list, list.length, [])
    if (!part.ok) throw invalid(name, part.detail)
  }
  const index: Omit<IBackupFile, 'bytes'>[] = files.map((f, i) => ({
    n: i + 1,
    path: f.path,
    mimeType: f.mimeType,
    text: f.text,
    size: f.bytes.length,
    updatedAt: f.updatedAt,
  }))
  const filePart = checkFileIndex(index, new Set(index.map((f) => f.n)), index.length, limits, [])
  if (!filePart.ok) throw invalid('files', filePart.detail)
  for (const f of files) {
    if (f.bytes.length > limits.maxFileBytes) throw invalid('files', `${f.path} is too large`)
    if (f.text && textOf(f.bytes) === undefined) throw invalid('files', `${f.path} is not text`)
  }

  const manifest = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    id: o.id,
    created: o.created,
    app: { name: o.app.name, version: o.app.version },
    contents: {
      chats: chats.length,
      settings: content.settings !== undefined,
      models: content.models !== undefined,
      skills: (content.skills ?? []).length,
      mcp: (content.mcp ?? []).length,
      facts: (content.facts ?? []).length,
      lessons: (content.lessons ?? []).length,
      files: files.length,
      keys: content.keys !== undefined,
    },
  }
  const bad = validators.check('Manifest', manifest)[0]
  if (bad) throw invalid('manifest', bad)
  entries.push({ name: FIXED.manifest, bytes: bytesOfJson(manifest) })
  chats.forEach((c, i) => entries.push({ name: chatEntry(i + 1), bytes: bytesOfJson(c) }))
  if (content.settings) entries.push({ name: FIXED.settings, bytes: bytesOfJson(content.settings) })
  if (content.models) entries.push({ name: FIXED.models, bytes: bytesOfJson(content.models) })
  for (const [name, entry] of [
    ['skills', FIXED.skills],
    ['mcp', FIXED.mcp],
    ['facts', FIXED.facts],
    ['lessons', FIXED.lessons],
  ] as const) {
    const list = content[name] ?? []
    if (list.length > 0) entries.push({ name: entry, bytes: bytesOfJson(list) })
  }
  if (files.length > 0) {
    entries.push({ name: FIXED.files, bytes: bytesOfJson(index) })
    files.forEach((f, i) => entries.push({ name: fileEntry(i + 1), bytes: f.bytes }))
  }
  if (content.keys) {
    const envelope = sealWith(
      content.keys.plain,
      content.keys.passphrase,
      { backupFormat: BACKUP_FORMAT, backupId: o.id },
      fixed,
    )
    entries.push({ name: FIXED.keys, bytes: bytesOfJson(envelope) })
  }
  try {
    return writeZip(entries, zipLimitsOf(limits))
  } catch (err) {
    if (err instanceof ZipError) throw new BackupError('too_large', err.message)
    throw err
  }
}

// What a reader of another app is told it may not use: a short stable description of a read, for
// the fixtures (the files by their SHA-256 instead of their bytes).
export const describeBackup = (read: IBackupRead): Record<string, unknown> => {
  const part = <T>(p: Part<T> | undefined, f: (v: T) => unknown): unknown =>
    p === undefined
      ? undefined
      : p.ok
        ? { ok: true, value: f(p.value) }
        : { ok: false, reason: p.reason }
  return {
    manifest: read.manifest,
    chats: part(read.chats, (v) => v),
    settings: part(read.settings, (v) => v),
    models: part(read.models, (v) => v),
    skills: part(read.skills, (v) => v),
    mcp: part(read.mcp, (v) => v),
    facts: part(read.facts, (v) => v),
    lessons: part(read.lessons, (v) => v),
    files: part(read.files, (v) =>
      v.map((f) => ({
        n: f.n,
        path: f.path,
        mimeType: f.mimeType,
        text: f.text,
        size: f.size,
        updatedAt: f.updatedAt,
        sha256: createHash('sha256').update(f.bytes).digest('hex'),
      })),
    ),
    keys: part(read.keys, (v) => v),
    skipped: read.skipped,
    notes: read.notes,
  }
}

export { BACKUP_FORMAT, BACKUP_VERSION, FLUTTER_FORMAT, WEB_FORMAT }

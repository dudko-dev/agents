import '../zod-config.ts'
import { mimeFromPath, normalizePath } from '@dudko.dev/agent-web'
import { z } from 'zod'
import { CHAT_SITES_MAX, EGRESS_ALLOW_MAX } from '../agent/egress.ts'
import { SITE_HEADERS_MAX, SITE_KEYS_MAX } from '../agent/site-keys.ts'
import { FILE_LIMITS } from '../files/limits.ts'
import { workspacePath } from '../files/names.ts'
import { MCP_LIMITS } from '../mcp/servers.ts'
import { UNZIP_LIMITS, type UnzipLimits } from '../files/unzip.ts'
import { ZIP_LIMITS } from '../files/zip.ts'
import { PROVIDER_IDS, isProviderId, type ProviderId } from '../providers/types.ts'
import { MAX_SERVERS } from '../providers/servers.ts'

/**
 * The backup file: ONE ZIP archive (`agent-backup-2026-11-29.zip`) made by the app's own writer
 * (`files/zip.ts`) and read back by its own reader (`files/unzip.ts`, every one of its guards).
 * Its entries, and nothing else:
 *
 * - `manifest.json` - the format and its version, when it was made, by which build, what is in
 *   it (counts), a random id (the keys are bound to it);
 * - `chats/<n>.json` - one record of the chat history store each, as the store holds it;
 * - `settings.json` - the settings as stored (versioned: `migrateSettings` reads any version);
 * - `models.json` - the person's model choices per provider (never the listings: re-read);
 * - `skills.json` - the person's own skills (never the built-in ones);
 * - `mcp.json` - the MCP server list: records only, which hold no secret;
 * - `memory.json` - the assistant's notes (Settings → Memory), as data: like the chats they came
 *   from, NOT under the passphrase - no credential or card number is ever kept in memory
 *   (`memory/facts.ts`), and a backup without a passphrase must still bring the memory back.
 *   Since version 2;
 * - `lessons.json` - the assistant's lessons (its notebook, `memory/lessons.ts`), as data the same
 *   way and for the same reasons: no credential is ever kept in one (the core's scan, and
 *   `checkLesson` again). Since version 3;
 * - `files.json` + `files/<n>` - the workspace, when the person asked for it: an index (the
 *   path, the type, text or bytes) and each file's bytes under a number, so no name of the
 *   workspace is ever a name in the archive;
 * - `keys.enc.json` - ONLY with a passphrase: the providers' credentials and the MCP header
 *   values, encrypted (`keys.ts`). Without one, the file holds no key material at all.
 *
 * Reading one is reading somebody else's bytes (anyone can hand a person a file): `read.ts`
 * checks every part with the schemas here and the app's own guards before anything is written.
 */
export const BACKUP_FORMAT = 'agent.dudko.dev/app-backup'
/**
 * The version this app writes, and the newest it reads (a newer one is refused in words).
 * 2: `memory.json` (`contents.facts`); a version-1 file has none, and is read as it was.
 * 3: `lessons.json` (`contents.lessons`); a version-1 or -2 file has none. A new entry needs a new
 * version: an older app reads only the entries it knows, and says "made by a newer version" of
 * a file with one more - rather than "damaged".
 * 4: the headers of sites with keys (`siteHeaders` under the passphrase): a new field there, so
 * an older app says "newer" of it too. Written only by a backup that holds such values - every
 * other one is still 3, and read by the older app and the Flutter app as before.
 */
export const BACKUP_VERSION = 4
/** What a backup without sites' headers is written as. */
export const BACKUP_VERSION_NO_SITES = 3

export const ENTRY = {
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

/** The numbered entries: a chat, a file of the workspace (`1`, `2`, … - never a name of theirs). */
export const chatEntry = (n: number): string => `chats/${n}.json`
export const fileEntry = (n: number): string => `files/${n}`
const CHAT_ENTRY = /^chats\/([1-9]\d{0,5})\.json$/
const FILE_ENTRY = /^files\/([1-9]\d{0,5})$/

export type EntryKind =
  { kind: keyof typeof ENTRY } | { kind: 'chat'; n: number } | { kind: 'file'; n: number }

/** What an entry of an archive is in a backup; undefined: it is not one of a backup's. */
export const entryKind = (name: string): EntryKind | undefined => {
  for (const [kind, entry] of Object.entries(ENTRY))
    if (name === entry) return { kind: kind as keyof typeof ENTRY }
  const chat = CHAT_ENTRY.exec(name)
  if (chat) return { kind: 'chat', n: Number(chat[1]) }
  const file = FILE_ENTRY.exec(name)
  if (file) return { kind: 'file', n: Number(file[1]) }
  return undefined
}

export const BACKUP_LIMITS = {
  /** One entry of the archive that is not a workspace file (a chat with its pictures, a list). */
  maxEntryBytes: 64 * 1024 * 1024,
  /** Everything together, unpacked: the cap of "Download all" (`ZIP_LIMITS`). */
  maxTotalBytes: ZIP_LIMITS.maxTotalBytes,
  /** Entries: the classic ZIP format's count (no ZIP64 here). */
  maxEntries: ZIP_LIMITS.maxEntries,
  /** The longest name the writer gives an entry (`chats/123456.json`). */
  maxNameBytes: 32,
} as const

/**
 * The reader's caps for a backup: everything the writer can make, and nothing more - the
 * archive at most the files' bytes plus each entry's headers and name, stored. The ratio guard
 * against a zip bomb stays as it is: the writer STORES an entry that would pack tighter than the
 * reader takes (`packFor`), so a backup of a very repetitive file is still read back.
 */
export const BACKUP_UNZIP_LIMITS: UnzipLimits = {
  maxArchiveBytes:
    BACKUP_LIMITS.maxTotalBytes +
    BACKUP_LIMITS.maxEntries * (30 + 46 + 2 * BACKUP_LIMITS.maxNameBytes) +
    22,
  maxEntries: BACKUP_LIMITS.maxEntries,
  maxFileBytes: Math.max(BACKUP_LIMITS.maxEntryBytes, FILE_LIMITS.maxFileBytes),
  maxTotalBytes: BACKUP_LIMITS.maxTotalBytes,
  maxRatio: UNZIP_LIMITS.maxRatio,
  ratioFloorBytes: UNZIP_LIMITS.ratioFloorBytes,
}

/** `agent-backup-2026-11-29.zip`: the day it was made, in the device's own calendar. */
export const backupName = (now: Date = new Date()): string => {
  const two = (n: number) => String(n).padStart(2, '0')
  return `agent-backup-${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}.zip`
}

/** Why a backup was not made or read (each said in the catalog's words). */
export class BackupError extends Error {
  override readonly name = 'BackupError'
  readonly code: 'files-too-large' | 'too-large' | 'not-backup' | 'damaged' | 'newer' | 'failed'
  constructor(code: BackupError['code'], message: string) {
    super(message)
    this.code = code
  }
}

// ── what the writer and the reader agree on ─────────────────────────────────

/** A chat's title as a backup carries it: repaired, never refused (a title is what was typed). */
export const cleanTitle = (title: string): string =>
  title.replace(new RegExp(CONTROL, 'g'), '').slice(0, 1000)

/**
 * A path the workspace can hold at all: the core's own form of it (`normalizePath`). Anything
 * else (relative, `..`, `.`, a backslash, `//`) was never written by an app.
 */
export const isStoredPath = (path: string): boolean => {
  try {
    return normalizePath(path) === path
  } catch {
    return false
  }
}

/** A stored path a backup takes: not too long, no control or text-direction character. */
export const usablePath = (path: string): boolean => {
  try {
    return workspacePath(path) === path
  } catch {
    return false
  }
}

/** A workspace file's type: `type/subtype`, nothing else (it becomes the file's MIME type). */
const MIME = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9!#$&^_.+-]{1,63}$/i

/**
 * The type a backup carries for a file: the stored one without its parameters; when that is no
 * MIME type at all (the model may name any), the one of the file's name.
 */
export const fitMime = (mimeType: string, path: string): string => {
  const base = mimeType.split(';', 1)[0]!.trim()
  if (MIME.test(base)) return base
  const guessed = mimeFromPath(path)
  return MIME.test(guessed) ? guessed : 'application/octet-stream'
}

// ── the schemas ──────────────────────────────────────────────────────────────

// C0 controls (but tab, line feed and carriage return), DEL: never in a name or an id.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/
const count = z.number().int().min(0).max(BACKUP_LIMITS.maxEntries)

/** A time as ms since the epoch: what `Date` can hold, never negative. */
const time = z.number().finite().min(0).max(8.64e15)
const tokens = z.number().finite().min(0)
const label = (max: number) =>
  z
    .string()
    .max(max)
    .refine((s) => !CONTROL.test(s), 'a control character')

export const ManifestSchema = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  version: z.union([
    z.literal(1),
    z.literal(2),
    z.literal(BACKUP_VERSION_NO_SITES),
    z.literal(BACKUP_VERSION),
  ]),
  /** Random: the encrypted keys are bound to it (one backup's keys do not open in another). */
  id: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
  created: z.iso.datetime(),
  app: z.strictObject({ version: label(64), settings: z.number().int().min(0).max(1000) }),
  contents: z.strictObject({
    chats: count,
    settings: z.boolean(),
    models: count,
    skills: count,
    mcp: count,
    /** The assistant's notes (version 2 on; absent in a version-1 file: none). */
    facts: count.optional(),
    /** The assistant's lessons (version 3 on; absent before: none). */
    lessons: count.optional(),
    files: count,
    keys: z.boolean(),
  }),
})
export type Manifest = z.infer<typeof ManifestSchema>

/** What every reader of any version can tell: the format, and which version it is. */
export const ManifestHeadSchema = z.looseObject({
  format: z.literal(BACKUP_FORMAT),
  version: z.number().int().min(1),
})

// A chat record, to the shape the React package's history store holds and its components draw:
// every text a string (drawn as text - the app's Markdown has no raw HTML), every list a list,
// every number a number. Fields the package adds later are kept as they are (`looseObject`).
const Usage = z.looseObject({
  inputTokens: tokens,
  outputTokens: tokens,
  totalTokens: tokens,
  reasoningTokens: tokens.optional(),
  cachedInputTokens: tokens.optional(),
  cacheWriteTokens: tokens.optional(),
})
const By = z.looseObject({ id: z.string(), name: z.string(), role: z.string().optional() })
/** An image's data URL: a picture (`<img>` only), base64 - nothing else is ever drawn from one. */
const IMAGE_DATA_URL = /^data:image\/[a-z0-9.+-]{1,40};base64,[A-Za-z0-9+/]*={0,2}$/i
const Attachment = z.looseObject({
  name: z.string().max(1000),
  mediaType: label(200),
  dataUrl: z
    .string()
    .refine((s) => IMAGE_DATA_URL.test(s), 'an image data URL')
    .optional(),
  path: z.string().max(FILE_LIMITS.maxPathChars).optional(),
  size: tokens.optional(),
  /** A voice message's length as recorded (milliseconds, under a day). */
  durationMs: z.number().nonnegative().max(86_400_000).optional(),
})
const Media = z.looseObject({
  kind: z.enum(['image', 'speech']),
  path: z.string(),
  mediaType: z.string(),
  bytes: tokens,
  model: z.string(),
  stepId: z.string().optional(),
})
const ToolCall = z.looseObject({
  name: z.string(),
  input: z.unknown(),
  output: z.unknown().optional(),
  ok: z.boolean().optional(),
  status: z.enum(['calling', 'done']),
  startedAt: time.optional(),
  durationMs: tokens.optional(),
  inputTokens: tokens.optional(),
  outputTokens: tokens.optional(),
  attempt: tokens.optional(),
  replayed: z.boolean().optional(),
  app: z.string().optional(),
})
const PlanStep = z.looseObject({
  id: z.string(),
  description: z.string(),
  expectedOutcome: z.string().optional(),
  suggestedTools: z.array(z.string()).optional(),
  requiresTools: z.boolean().optional(),
  complexity: z.string().optional(),
})
const Step = z.looseObject({
  id: z.string(),
  index: tokens,
  total: tokens,
  step: PlanStep,
  text: z.string(),
  reasoning: z.string(),
  toolCalls: z.array(ToolCall),
  status: z.enum(['running', 'done']),
  summary: z.string().optional(),
  blocked: z.boolean(),
  tier: z.string().optional(),
  model: z.string().optional(),
  tierReason: z.string().optional(),
  escalations: z
    .array(
      z.looseObject({
        from: z.string(),
        to: z.string(),
        reason: z.string(),
        model: z.string().optional(),
        text: z.string().optional(),
      }),
    )
    .optional(),
  replanFailed: z.string().optional(),
  decisions: z
    .array(
      z.looseObject({
        point: z.string(),
        accepted: z.boolean(),
        threshold: tokens,
        durationMs: tokens,
        choice: z.string().optional(),
        confidence: tokens.optional(),
        reason: z.string().optional(),
        model: z.string().optional(),
      }),
    )
    .optional(),
  media: z.array(Media).optional(),
})
const Approval = z.looseObject({
  id: z.string(),
  name: z.string(),
  input: z.unknown(),
  readOnly: z.boolean(),
  status: z.enum(['pending', 'approved', 'denied']),
  stepId: z.string().optional(),
  reason: z.string().optional(),
  automatic: z.boolean().optional(),
})
const Subagent = z.looseObject({
  id: z.string(),
  name: z.string(),
  task: z.string(),
  depth: tokens,
  status: z.enum(['running', 'done', 'error', 'stopped']),
  activity: z.string(),
  steps: tokens,
  toolCalls: tokens,
  text: z.string(),
  usage: Usage,
  parentId: z.string().optional(),
  role: z.string().optional(),
  tools: z.array(z.string()).optional(),
  model: z.string().optional(),
  error: z.string().optional(),
})
const Message = z.looseObject({
  id: label(200),
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  pending: z.boolean(),
  /** When the run of its turn began (the React package's merge of two tabs' saves orders by it). */
  startedAt: time.optional(),
  attachments: z.array(Attachment).optional(),
  steps: z.array(Step).optional(),
  approvals: z.array(Approval).optional(),
  subagents: z.array(Subagent).optional(),
  notes: z
    .array(
      z.looseObject({
        id: z.string(),
        text: z.string(),
        at: z.enum(['round', 'step', 'final']),
        stepId: z.string().optional(),
      }),
    )
    .optional(),
  reasoning: z.string().optional(),
  usage: Usage.optional(),
  durationMs: tokens.optional(),
  skills: z.array(z.string()).optional(),
  learned: z.array(z.string()).optional(),
  fetches: z
    .array(
      z.looseObject({
        url: z.string(),
        allowed: z.boolean(),
        status: tokens.optional(),
        reason: z.string().optional(),
      }),
    )
    .optional(),
  media: z.array(Media).optional(),
  transcripts: z
    .array(
      z.looseObject({
        source: z.enum(['attachment', 'tool']),
        name: z.string(),
        text: z.string(),
        model: z.string(),
        language: z.string().optional(),
        durationInSeconds: tokens.optional(),
      }),
    )
    .optional(),
  writtenFiles: z
    .array(
      z.looseObject({
        path: z.string(),
        mediaType: z.string(),
        bytes: tokens,
        writes: tokens,
        stepId: z.string().optional(),
        by: By.optional(),
      }),
    )
    .optional(),
  apps: z
    .array(
      z.looseObject({
        id: z.string(),
        server: z.string(),
        tool: z.string(),
        toolName: z.string(),
        resourceUri: z.string(),
        input: z.record(z.string(), z.unknown()),
      }),
    )
    .optional(),
  error: z.boolean().optional(),
})

/** A chat's id is also the agent's memory session: letters, digits and `._:-` only. */
export const CHAT_ID = /^[A-Za-z0-9._:-]{1,128}$/

export const ChatSchema = z.looseObject({
  id: z.string().regex(CHAT_ID),
  title: z.string().transform(cleanTitle),
  createdAt: time,
  updatedAt: time,
  messages: z.array(Message),
  totalUsage: Usage.optional(),
})

/** The settings as stored: any version (each field, where it is there, of its type). */
export const SettingsSchema = z.looseObject({
  v: z.number().int().min(0).max(1000).optional(),
  operator: z.string().max(64).optional(),
  language: z.string().max(32).optional(),
  roles: z.record(z.string().max(32), z.string().max(64)).optional(),
  approvalMode: z.string().max(32).optional(),
  imageGeneration: z.boolean().optional(),
  // Versions 2 and 3: one id per provider; version 4: `{ provider, id }` (each a string too).
  chatModel: z.record(z.string().max(64), z.string().max(200)).optional(),
  // Version 4: a role's `{ provider, id }` of any provider, and "Auto across providers".
  roleModels: z
    .record(
      z.string().max(16),
      z.looseObject({ provider: z.string().max(64), id: z.string().max(200) }),
    )
    .optional(),
  autoAcross: z.boolean().optional(),
  skillsOff: z.array(z.string().max(64)).max(200).optional(),
  // Added without a version: the assistant changing settings, and what of it is off; absent = on.
  selfSettings: z.boolean().optional(),
  selfSettingsOff: z.array(z.string().max(64)).max(50).optional(),
  memory: z.boolean().optional(),
  // Added without a version: helper agents (Settings → Models); absent = on.
  subagents: z.boolean().optional(),
  // Added without a version: the tools of Settings → Tools; absent = on.
  runJs: z.boolean().optional(),
  runSql: z.boolean().optional(),
  workspace: z.boolean().optional(),
  // Added without a version: reading the web, and the hosts it may read; absent = the defaults.
  egress: z.boolean().optional(),
  egressAllow: z.string().max(EGRESS_ALLOW_MAX).optional(),
  // Added without a version: which of those hosts a chat added; absent = none.
  egressFromChat: z.array(z.string().max(253)).max(CHAT_SITES_MAX).optional(),
  // Added without a version: the sites with keys - never a value; absent = none.
  siteKeys: z
    .array(
      z.looseObject({
        host: z.string().max(253),
        headers: z.array(z.string().max(100)).max(SITE_HEADERS_MAX),
        bearer: z.boolean().optional(),
        write: z.boolean().optional(),
      }),
    )
    .max(SITE_KEYS_MAX)
    .optional(),
  // Added without a version: questions to the person (`ask_user`); absent = on.
  askUser: z.boolean().optional(),
  // Added without a version: the chat's thinking level (the composer's chip); absent = 'auto'.
  // Read through `parseSettings` (`parseChatThinking`): an unknown level is absent.
  thinking: z.string().max(16).optional(),
  // Added without a version: the voice conversation (Settings → Voice); absent = off and its
  // defaults. Read through `parseSettings`.
  voiceChat: z.boolean().optional(),
  voiceChatWay: z.string().max(16).optional(),
  voiceChatName: z.string().max(200).optional(),
  voiceChatSilenceMinutes: z.number().optional(),
  voiceChatMaxMinutes: z.number().optional(),
  voiceChatStrict: z.boolean().optional(),
  voiceChatAutopilot: z.boolean().optional(),
  voiceChatAutopilotSeenVersion: z.number().optional(),
  voiceChatConsent: z.array(z.string().max(64)).max(40).optional(),
  voiceChatTasks: z.boolean().optional(),
  voiceChatTaskTokens: z.number().optional(),
  // The switch stays a boolean: releases before the choice read this file, and refuse the whole
  // part for any other kind. The choice itself is read through `parseSettings`.
  voiceTurnsBargeIn: z.boolean().optional(),
  voiceTurnsBargeInMode: z.string().max(16).optional(),
})

export const modelId = label(200).min(1)
export const ModelsSchema = z
  .array(
    z.strictObject({
      // A built-in provider, one of the person's servers (`local:<id>`), or - a backup from
      // before several servers - its one `local`, restored as the first server.
      provider: z
        .string()
        .max(64)
        .refine((p) => isProviderId(p) || p === 'local')
        .transform((p) => p as ProviderId),
      overrides: z.strictObject({
        smart: modelId.optional(),
        medium: modelId.optional(),
        cheap: modelId.optional(),
      }),
      imageModel: modelId.optional(),
    }),
  )
  .max(PROVIDER_IDS.length + MAX_SERVERS + 1)
export type ModelChoices = z.infer<typeof ModelsSchema>[number]

export const SkillsSchema = z.array(
  z.strictObject({
    name: z.string().max(200),
    description: z.string().max(10_000),
    content: z.string(),
    files: z.array(
      z.strictObject({ path: z.string().max(FILE_LIMITS.maxPathChars), content: z.string() }),
    ),
  }),
)
export type BackupSkill = z.infer<typeof SkillsSchema>[number]

export const McpSchema = z.array(
  z.strictObject({
    id: z.string(),
    name: z.string(),
    url: z.string(),
    auth: z.enum(['none', 'headers', 'oauth']),
    headerNames: z.array(z.string()),
    enabled: z.boolean(),
    // Added after the first backups: one made before it has none (= off, as the list reads it).
    skills: z.boolean().default(false),
    apps: z.boolean().default(false),
    // Added later still (the per-tool permissions): none = every tool "By mode". Each name and
    // value is checked again when the list is read (`parseToolPermissions`).
    toolPermissions: z
      .record(z.string().min(1).max(MCP_LIMITS.maxToolNameChars), z.enum(['allow', 'ask', 'deny']))
      .refine((o) => Object.keys(o).length <= MCP_LIMITS.maxToolPermissions)
      .default({}),
  }),
)

/**
 * The assistant's notes, as the store keeps them: each read again by the store's own checks when
 * it is restored (`checkFact`: no credential, no card number, the caps, a note twice).
 */
export const FactsSchema = z
  .array(
    z.strictObject({
      id: z.string().max(40),
      text: z.string().max(2_000),
      at: time,
      edited: time.optional(),
      by: z.enum(['assistant', 'person']),
    }),
  )
  .max(1_000)
export type BackupFact = z.infer<typeof FactsSchema>[number]

/**
 * The assistant's lessons, as the lesson store keeps them (the core's skill shape with its
 * origin): each read again by `checkLesson` - exactly as kept - when it is restored.
 */
export const LessonsSchema = z
  .array(
    z.strictObject({
      name: z.string().max(64),
      description: z.string().max(2_000),
      content: z.string().max(20_000),
      origin: z.strictObject({
        kind: z.literal('learned'),
        at: time,
        revision: z.number().int().min(1).max(1_000_000),
        runId: z.string().max(128).optional(),
        sources: z.array(z.string().max(300)).max(5).optional(),
        fetched: z.array(z.string().max(300)).max(10).optional(),
      }),
    }),
  )
  .max(1_000)
export type BackupLesson = z.infer<typeof LessonsSchema>[number]

/** The index of the files. A path's and a type's own rules are `checkFiles`'. */
export const FilesSchema = z.array(
  z.strictObject({
    /** The file's entry in the archive: `files/<n>`. */
    n: z.number().int().min(1).max(BACKUP_LIMITS.maxEntries),
    path: z.string(),
    mimeType: z.string(),
    /** Kept as text in the workspace (UTF-8), or as bytes. */
    text: z.boolean(),
    size: z.number().int().min(0).max(FILE_LIMITS.maxFileBytes),
    updatedAt: time,
  }),
)
export type BackupFileInfo = z.infer<typeof FilesSchema>[number]

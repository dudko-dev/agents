import { checkGatewayUrl, checkLocalUrl } from '../providers/local-url.ts'
import { KIMI_REGIONS } from '../providers/kimi.ts'
import { QWEN_REGIONS } from '../providers/qwen.ts'
import type { Region } from '../providers/def.ts'
import { MCP_LIMITS, serverNameOf, type McpServerRecord } from '../mcp/servers.ts'
import { APPEARANCES, type Appearance } from '../state/settings.ts'
import type { SiteKeyRecord } from '../agent/site-keys.ts'
import { EGRESS_ALLOW_MAX } from '../agent/egress.ts'
import { DECISION_MODELS } from '../agent/decision-models.ts'
import { BOUNDS } from '../agent/tuning.ts'
import {
  cleanServerName,
  MAX_SERVER_NAME,
  MAX_SERVERS,
  parseModelUse,
  type ModelUse,
} from '../providers/servers.ts'
import { SERVER_ID, type ProviderId } from '../providers/types.ts'
import { BACKUP_FORMAT, BACKUP_LIMITS, type Manifest } from './format.ts'
import { checkKeys, type CheckedKeys } from './read.ts'
import { KeysError, type KeysPlain } from './keys.ts'

/**
 * A backup of the FLUTTER app (`apps/app-flutter`, "AI Agent by dudko.dev"), restored here. Its
 * format is its own (`agent.dudko.dev/flutter-demo-backup`, version 1: `lib/backup/format.dart`
 * there) with the same entries as this app's; what it holds is the Flutter app's shapes. Each part
 * is MAPPED here to this app's shape and then checked whole by this app's own checks in `read.ts`
 * (`checkChats`, `checkSettings`, `checkModels`, `checkSkills`, `checkMcp`, `checkFacts`,
 * `checkLessons`, `checkFiles`, `checkKeys`) - a part that fails is left out whole, as a part of
 * this app's own backup is. Its keys are the Flutter app's scheme, which is this app's (PBKDF2-
 * SHA-256, AES-GCM), bound to ITS format and the backup's id (`keys.ts`, `keysFormatOf`).
 *
 * The mapping is the reverse of the Flutter app's restore of this app's backups
 * (`apps/app-flutter/lib/backup/web.dart`): a field mapped one way maps back the other way. What
 * this app does not have is left out and counted (`FlutterNotes.leftOut`), and the restore's
 * preview says it in words.
 */
export const FLUTTER_BACKUP_FORMAT = 'agent.dudko.dev/flutter-demo-backup'
/** The Flutter app's backup version this app reads (a newer one is refused in words). */
export const FLUTTER_BACKUP_VERSION = 1
/** The Flutter app's settings record versions (`settingsVersion` there). */
const FLUTTER_SETTINGS_VERSIONS = [1, 2]

/** The id the one "Your server" of an earlier Flutter version gets here (`local:flutter`). */
export const FLUTTER_SERVER_ID = 'flutter'

/** What of a Flutter backup does not come back here, by kind (each said in the preview). */
export type FlutterLeftOut =
  | 'chatSource'
  | 'skillBuiltin'
  | 'sse'
  | 'deviceChat'
  | 'backend'
  | 'look'
  | 'server'
  | 'serverInsecure'
  | 'serverInvalid'
  | 'gateway'
  | 'settings'

export interface FlutterNotes {
  leftOut: Partial<Record<FlutterLeftOut, number>>
  /**
   * The one "Your server" address of an earlier Flutter version (its model choice): with its key it
   * is a server here.
   */
  ownServerUrl?: string
  /**
   * The Flutter app's own servers this app may call, by their ids: the form of each as this app's
   * credential keeps it, without the secrets (those are in the keys).
   */
  servers?: Map<string, Record<string, string>>
  /**
   * The Flutter app's Cloudflare AI Gateway, when this app may call its address: as this app's
   * credential keeps it, without the secrets (those are in the keys).
   */
  gateway?: Record<string, string>
  /** The Flutter app's server names, as this app's record ids. */
  serverIds: Record<string, string>
  /** Its servers left out here (over SSE): their header values are left out with them. */
  sseServers: Set<string>
  /**
   * The settings of the mapping that the file does not set itself (the Flutter app's default of a
   * model its choice needs): a restore takes one only where this device has none.
   */
  defaulted: string[]
  /** The person's skills the file's list of switched-on skills is about. */
  skillNames: string[]
}

export const flutterNotes = (): FlutterNotes => ({
  leftOut: {},
  serverIds: {},
  sseServers: new Set(),
  defaulted: [],
  skillNames: [],
})

const note = (notes: FlutterNotes, kind: FlutterLeftOut, n = 1) => {
  if (n > 0) notes.leftOut[kind] = (notes.leftOut[kind] ?? 0) + n
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** Exactly these fields (and some of `optional`), no other. */
const exactly = (
  v: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean =>
  required.every((k) => Object.hasOwn(v, k)) &&
  Object.keys(v).every((k) => required.includes(k) || optional.includes(k))

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const COUNTED = ['chats', 'models', 'skills', 'mcp', 'facts', 'lessons', 'files'] as const
const isCount = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= BACKUP_LIMITS.maxEntries

export type FlutterCounts = Record<(typeof COUNTED)[number], number>

/**
 * The Flutter manifest, checked as the Flutter app checks it (`checkManifest`): exactly its
 * fields, each of its kind, at most one model choice - as this app's manifest, with the Flutter
 * counts (the entries are held to them), or undefined.
 */
export const checkFlutterManifest = (
  value: unknown,
): { manifest: Manifest; counts: FlutterCounts } | undefined => {
  if (!isRecord(value) || !exactly(value, ['format', 'version', 'id', 'created', 'contents']))
    return undefined
  const { id, created, contents } = value
  if (value.format !== FLUTTER_BACKUP_FORMAT || value.version !== FLUTTER_BACKUP_VERSION)
    return undefined
  if (typeof id !== 'string' || !UUID.test(id)) return undefined
  if (typeof created !== 'string' || created.length > 40 || Number.isNaN(Date.parse(created)))
    return undefined
  if (!isRecord(contents) || !exactly(contents, [...COUNTED, 'settings', 'keys'])) return undefined
  if (!COUNTED.every((k) => isCount(contents[k]))) return undefined
  if (typeof contents.settings !== 'boolean' || typeof contents.keys !== 'boolean') return undefined
  if ((contents.models as number) > 1) return undefined
  const counts = Object.fromEntries(COUNTED.map((k) => [k, contents[k] as number])) as FlutterCounts
  const manifest: Manifest = {
    format: BACKUP_FORMAT,
    version: 3,
    id,
    created: new Date(created).toISOString(),
    app: { version: 'flutter', settings: 5 },
    contents: {
      chats: contents.chats as number,
      settings: contents.settings,
      // The Flutter model choice is this app's chat provider (in the settings), and its image
      // model a choice here: counted when the settings make one (`flutterModels`).
      models: 0,
      skills: contents.skills as number,
      mcp: contents.mcp as number,
      facts: contents.facts as number,
      lessons: contents.lessons as number,
      files: contents.files as number,
      keys: contents.keys,
    },
  }
  return { manifest, counts }
}

// ── chats ─────────────────────────────────────────────────────────────────────────────────────

/** The fields of a message this app's chat keeps (`format.ts`' `Message`): the rest dropped. */
const MESSAGE_FIELDS = [
  'id',
  'role',
  'content',
  'pending',
  'startedAt',
  'attachments',
  'steps',
  'approvals',
  'subagents',
  'notes',
  'reasoning',
  'usage',
  'durationMs',
  'skills',
  'learned',
  'fetches',
  'media',
  'transcripts',
  'writtenFiles',
  'apps',
  'error',
  // Of a turn saved while it was answered.
  'interrupted',
  'queued',
]

/**
 * A Flutter chat record as this app's (`ChatSchema`): the fields this app keeps, the rest
 * dropped - the Flutter app's agent server's session (`source`: such a chat comes back as a plain
 * chat, counted). Anything else is left as it is, for `checkChats` to refuse.
 */
export const flutterChat = (value: unknown, notes: FlutterNotes): unknown => {
  if (!isRecord(value) || !Array.isArray(value.messages)) return value
  if (value.source !== undefined) note(notes, 'chatSource')
  return {
    ...Object.fromEntries(
      ['id', 'title', 'createdAt', 'updatedAt', 'totalUsage']
        .filter((k) => Object.hasOwn(value, k))
        .map((k) => [k, value[k]]),
    ),
    messages: value.messages.map((m) =>
      isRecord(m)
        ? Object.fromEntries(Object.entries(m).filter(([k]) => MESSAGE_FIELDS.includes(k)))
        : m,
    ),
  }
}

// ── settings and models ───────────────────────────────────────────────────────────────────────

/** The Flutter app's looks (`app/look.dart`): the same four as this app's. */
const LOOKS: Record<Appearance, { preset: string; skin: string; theme: string }> = {
  standard: { preset: 'default', skin: 'default', theme: 'dark' },
  glass: { preset: 'default', skin: 'glass', theme: 'dark' },
  paper: { preset: 'paper', skin: 'default', theme: 'light' },
  contrast: { preset: 'contrast', skin: 'default', theme: 'light' },
}

/** The Flutter app's defaults of what decides a mapping (`baseSettings` there). */
const FLUTTER_DEFAULTS: Record<string, unknown> = {
  thinking: 'off',
  skin: 'glass',
  preset: 'default',
  theme: 'dark',
  deviceImageModel: 'lcm-dreamshaper-v7',
  readModel: 'kokoro-82m-en',
  decisionBy: 'google',
  decisionModel: '',
}

/** The gateway's provider id in both apps, and the names its two secrets are kept under there. */
const GATEWAY = 'cloudflare-gateway'
const GATEWAY_ACCESS = 'cloudflare-gateway-access'

/** The cloud providers both apps have, by the same id. */
const CLOUD = ['google', 'anthropic', 'openai', 'openrouter', 'deepseek', 'qwen', 'kimi']

/** The kinds of the Flutter settings this mapping reads: another kind fails the part whole. */
const KINDS: Record<string, 'string' | 'boolean' | 'choice' | 'int' | 'strings' | 'hosts'> = {
  egress: 'boolean',
  egressAllow: 'hosts',
  egressFromChat: 'strings',
  askUser: 'boolean',
  autoCompact: 'boolean',
  deviceImageModel: 'string',
  decision: 'boolean',
  decisionBy: 'string',
  decisionModel: 'string',
  approvalMode: 'string',
  thinking: 'string',
  lang: 'string',
  helpers: 'boolean',
  learning: 'boolean',
  imageGeneration: 'boolean',
  webSearch: 'boolean',
  dictation: 'boolean',
  voiceMessages: 'boolean',
  readAloud: 'boolean',
  localSearch: 'boolean',
  runJs: 'boolean',
  runSql: 'boolean',
  workspace: 'boolean',
  selfSettings: 'boolean',
  selfSettingsOff: 'strings',
  semanticSearch: 'boolean',
  pictures: 'string',
  searchProvider: 'string',
  searchModel: 'string',
  sttProvider: 'string',
  sttModel: 'string',
  ttsProvider: 'string',
  ttsModel: 'string',
  ttsVoice: 'string',
  imageProvider: 'string',
  imageModel: 'string',
  dictationEngine: 'string',
  sttEngine: 'string',
  deviceSttModel: 'string',
  readAloudEngine: 'string',
  readModel: 'string',
  readModelVoice: 'string',
  semanticProvider: 'string',
  semanticModel: 'string',
  maxIterations: 'int',
  maxToolCalls: 'int',
  maxTotalTokens: 'int',
  skin: 'string',
  preset: 'string',
  theme: 'string',
  enabledSkills: 'strings',
  voiceChat: 'boolean',
  voiceChatWay: 'string',
  voiceChatName: 'string',
  voiceChatSilenceMinutes: 'int',
  voiceChatMaxMinutes: 'int',
  voiceChatStrict: 'boolean',
  voiceChatAutopilot: 'boolean',
  voiceChatAutopilotSeenVersion: 'int',
  voiceChatConsent: 'strings',
  voiceChatTasks: 'boolean',
  voiceChatTaskTokens: 'int',
  voiceTurnsBargeIn: 'choice',
}

/**
 * A conversation by voice: the same setting names and way ids in both apps. A cloud provider's
 * permission for its sound means the same here (`provider:<id>` there); a server's is bound to its
 * address there and is asked again.
 */
const flutterVoiceChat = (s: Record<string, unknown>, out: Record<string, unknown>): void => {
  for (const k of [
    'voiceChat',
    'voiceChatName',
    'voiceChatSilenceMinutes',
    'voiceChatMaxMinutes',
    'voiceChatStrict',
    'voiceChatAutopilot',
    'voiceChatAutopilotSeenVersion',
    'voiceChatTasks',
    'voiceChatTaskTokens',
    'voiceTurnsBargeIn',
  ])
    if (Object.hasOwn(s, k)) out[k] = s[k]
  // Empty there is its default: nothing was chosen.
  if (s.voiceChatWay) out.voiceChatWay = s.voiceChatWay
  const agreed = s.voiceChatConsent
  if (Array.isArray(agreed))
    out.voiceChatConsent = CLOUD.filter((id) => agreed.includes(`provider:${id}`))
}

const ofKind = (kind: (typeof KINDS)[string], v: unknown): boolean => {
  switch (kind) {
    case 'string':
      return typeof v === 'string' && v.length <= 300
    case 'boolean':
      return typeof v === 'boolean'
    // A setting that was a switch and is a choice now.
    case 'choice':
      return typeof v === 'boolean' || (typeof v === 'string' && v.length <= 16)
    case 'int':
      return typeof v === 'number' && Number.isInteger(v)
    case 'strings':
      return Array.isArray(v) && v.length <= 200 && v.every((s) => typeof s === 'string')
    case 'hosts':
      return typeof v === 'string' && v.length <= EGRESS_ALLOW_MAX
  }
}

/** One server of the Flutter model choice (`OwnServer.toStored()`). */
interface FlutterServer {
  id: string
  name: string
  /** As this app's credential keeps it: the address and the form, no secret. */
  form: Record<string, string>
  /** Which of its models the app may use: kept in this app's settings entry of the server. */
  models?: ModelUse
}

/** The Flutter model choice (`ModelChoice.toStored()`), read for what this mapping needs. */
interface FlutterModel {
  id: string
  ownServerUrl: string
  backend: string
  servers: FlutterServer[]
  gateway?: FlutterGateway
}

/** The gateway of the Flutter model choice (`GatewayConnection.toStored()`). */
interface FlutterGateway {
  /** As this app's credential keeps it: the address and the picture model, no secret. */
  form: Record<string, string>
  /** Which of its models the app may use: kept in this app's settings. */
  models?: ModelUse
}

/** The gateway, exactly of its record's shape; undefined: none; null: not one (the part fails). */
const flutterGateway = (value: unknown): FlutterGateway | undefined | null => {
  if (value === undefined) return undefined
  if (!isRecord(value)) return null
  const { models, ...fields } = value
  if (!exactly(fields, ['baseUrl'], ['imageModel'])) return null
  if (!Object.values(fields).every((x) => typeof x === 'string' && x.length <= 2048)) return null
  const use = parseModelUse(models)
  if (models !== undefined && !use) return null
  const r = fields as Record<string, string>
  const imageModel = r.imageModel?.trim()
  return {
    form: { baseUrl: r.baseUrl!, ...(imageModel ? { imageModel } : {}) },
    ...(use ? { models: use } : {}),
  }
}

const SERVER_FIELDS = ['id', 'name', 'baseUrl']
const SERVER_OPTIONAL = [
  'tools',
  'images',
  'window',
  'imageModel',
  'imageEdits',
  'speechModel',
  'model',
]

/** The Flutter app's servers, each exactly of its record's shape; null: one is not (the part fails). */
const flutterServers = (value: unknown): FlutterServer[] | null => {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MAX_SERVERS) return null
  const out: FlutterServer[] = []
  for (const v of value) {
    if (!isRecord(v)) return null
    // The choice of its models is the one field that is not a text.
    const { models, ...fields } = v
    if (!exactly(fields, SERVER_FIELDS, SERVER_OPTIONAL)) return null
    if (!Object.values(fields).every((x) => typeof x === 'string' && x.length <= 2048)) return null
    const use = parseModelUse(models)
    if (models !== undefined && !use) return null
    const r = fields as Record<string, string>
    const id = r.id!
    if (!SERVER_ID.test(id) || out.some((s) => s.id === id)) return null
    if (r.tools !== undefined && r.tools !== 'native') return null
    if (r.images !== undefined && r.images !== 'yes') return null
    if (r.imageEdits !== undefined && r.imageEdits !== 'yes') return null
    if (r.window !== undefined && !/^\d{1,8}$/.test(r.window)) return null
    const form: Record<string, string> = {
      baseUrl: r.baseUrl!,
      tools: r.tools ?? 'prompted',
      images: r.images ?? 'no',
      imageEdits: r.imageEdits ?? 'no',
    }
    for (const k of ['window', 'imageModel', 'speechModel']) {
      const text = r[k]?.trim()
      if (text) form[k] = text
    }
    out.push({ id, name: cleanServerName(r.name!) || id, form, ...(use ? { models: use } : {}) })
  }
  return out
}

/** The one model choice, or null when there is one that is not of its shape (the part fails). */
const flutterModel = (models: readonly unknown[]): FlutterModel | undefined | null => {
  if (models.length === 0) return undefined
  const m = models[0]
  if (!isRecord(m) || typeof m.id !== 'string' || m.id.length > 64) return null
  for (const k of ['ownServerUrl', 'backend'])
    if (m[k] !== undefined && (typeof m[k] !== 'string' || (m[k] as string).length > 2048))
      return null
  const servers = flutterServers(m.servers)
  if (!servers) return null
  const gateway = flutterGateway(m.gateway)
  if (gateway === null) return null
  return {
    id: m.id,
    ownServerUrl: typeof m.ownServerUrl === 'string' ? m.ownServerUrl : '',
    backend: typeof m.backend === 'string' ? m.backend : '',
    servers,
    ...(gateway ? { gateway } : {}),
  }
}

/** The host of an address, for a server's name here (the Flutter app gives it none). */
const hostOf = (url: string): string => {
  try {
    return new URL(url).host.slice(0, MAX_SERVER_NAME)
  } catch {
    return 'Flutter'
  }
}

/**
 * The Flutter settings record (`{ v, set }`) and its model choice (`models.json`) as this app's
 * settings (version 5), for `checkSettings`. `skillNames`: the person's skills of the backup.
 * Undefined: not the Flutter app's settings (another shape, a newer version, a field of another
 * kind) - the part fails.
 *
 * The result NAMES what the file sets, and nothing else: a restore writes those settings and
 * leaves the others as they are on the device (`restore.ts`). A name with `undefined` is a choice
 * of "none" there.
 */
export const flutterSettings = (
  raw: unknown,
  models: readonly unknown[],
  skillNames: readonly string[],
  notes: FlutterNotes,
): Record<string, unknown> | undefined => {
  if (!isRecord(raw) || !exactly(raw, ['v', 'set']) || !isRecord(raw.set)) return undefined
  if (!FLUTTER_SETTINGS_VERSIONS.includes(raw.v as number)) return undefined
  const s = raw.set
  for (const [key, kind] of Object.entries(KINDS))
    if (Object.hasOwn(s, key) && !ofKind(kind, s[key])) return undefined
  const text = (k: string): string | undefined =>
    typeof s[k] === 'string' && s[k] !== '' ? (s[k] as string) : undefined
  const flag = (k: string): boolean | undefined =>
    typeof s[k] === 'boolean' ? (s[k] as boolean) : undefined
  const out: Record<string, unknown> = { v: 5 }
  const roles: Record<string, string> = {}

  // The chat's provider: the Flutter model choice.
  const model = flutterModel(models)
  if (model === null) return undefined
  const servers: { id: string; name: string; models?: ModelUse }[] = []
  if (model) {
    // A server: only an address this app may call (`checkLocalUrl`, exactly as written) is a
    // server here - its secrets come back with it (`checkFlutterKeys`); another is left out, said.
    const callable = (url: string): boolean => {
      const checked = checkLocalUrl(url)
      if (checked.ok && checked.url === url) return true
      note(
        notes,
        !checked.ok && checked.problem === 'insecure-host' ? 'serverInsecure' : 'serverInvalid',
      )
      return false
    }
    notes.servers = new Map()
    for (const s of model.servers) {
      if (!callable(s.form.baseUrl!)) continue
      notes.servers.set(s.id, s.form)
      servers.push({ id: s.id, name: s.name, ...(s.models ? { models: s.models } : {}) })
      note(notes, 'server')
    }
    // The one "Your server" of an earlier version.
    let server = false
    if (model.ownServerUrl && servers.length < MAX_SERVERS && callable(model.ownServerUrl)) {
      server = true
      notes.ownServerUrl = model.ownServerUrl
      servers.push({ id: FLUTTER_SERVER_ID, name: hostOf(model.ownServerUrl) })
      note(notes, 'server')
    }
    // The gateway: only an address this app may call, exactly as written; with its keys it is
    // connected here. Its choice of models is in this app's settings.
    if (model.gateway) {
      const url = model.gateway.form.baseUrl!
      const checked = checkGatewayUrl(url)
      if (checked.ok && checked.url === url) {
        notes.gateway = model.gateway.form
        if (model.gateway.models) out.modelUse = { [GATEWAY]: model.gateway.models }
        note(notes, 'gateway')
      } else {
        note(
          notes,
          !checked.ok && checked.problem === 'insecure-host' ? 'serverInsecure' : 'serverInvalid',
        )
      }
    }
    if (CLOUD.includes(model.id)) roles.chat = model.id
    else if (model.id === GATEWAY && notes.gateway) roles.chat = GATEWAY
    else if (model.id === 'own-server' && server) roles.chat = `local:${FLUTTER_SERVER_ID}`
    else if (servers.some((s) => `local:${s.id}` === model.id)) roles.chat = model.id
    else if (model.id === 'device') note(notes, 'deviceChat')
    else if (model.id === 'backend') note(notes, 'backend')
    if (model.backend && model.id !== 'backend') note(notes, 'backend')
  }
  if (servers.length) out.servers = servers

  if (text('approvalMode')) out.approvalMode = text('approvalMode')
  // The chat's thinking: the Flutter `off` is the provider's default (absent here), its `none` no
  // thinking (`off` here).
  const thinking = text('thinking')
  if (thinking)
    out.thinking = thinking === 'none' ? 'off' : thinking === 'off' ? undefined : thinking
  if (Object.hasOwn(s, 'lang')) out.language = text('lang') ?? 'auto'
  for (const k of [
    'imageGeneration',
    'webSearch',
    'dictation',
    'readAloud',
    'localSearch',
    'runJs',
    'runSql',
    'workspace',
    'egress',
    'askUser',
    'selfSettings',
  ]) {
    const v = flag(k)
    if (v !== undefined) out[k] = v
  }
  // Empty is a choice too: any public host.
  if (typeof s.egressAllow === 'string') out.egressAllow = s.egressAllow
  if (Array.isArray(s.egressFromChat)) out.egressFromChat = s.egressFromChat
  // The sites with keys: the same record (`checkSettings` holds it to this app's rules).
  if (Array.isArray(s.siteKeys) && s.siteKeys.length) out.siteKeys = s.siteKeys
  if (Array.isArray(s.selfSettingsOff)) out.selfSettingsOff = s.selfSettingsOff
  flutterVoiceChat(s, out)
  if (flag('helpers') !== undefined) out.subagents = flag('helpers')
  if (flag('learning') !== undefined) out.memory = flag('learning')
  if (text('pictures')) out.pictures = text('pictures')

  // A capability's provider and model: this app's role and its `{ provider, id }`.
  const capability = (providerKey: string, modelKey: string, role: string, modelOut: string) => {
    const provider = text(providerKey)
    if (!provider) return
    roles[role] = provider
    const id = text(modelKey)
    if (id) out[modelOut] = { provider, id }
  }
  capability('searchProvider', 'searchModel', 'search', 'searchModel')
  capability('sttProvider', 'sttModel', 'transcription', 'transcriptionModel')
  capability('ttsProvider', 'ttsModel', 'speech', 'speechModel')
  if (text('ttsVoice')) out.speechVoice = text('ttsVoice')
  // Pictures from the model on the device are a choice of their own here, not a provider.
  // A model the choice needs and the file does not name: the Flutter app's default, for a device
  // that has none of its own.
  const orDefault = (key: 'deviceImageModel' | 'readModel') => {
    const own = text(key)
    if (!own) notes.defaulted.push(key)
    out[key] = own ?? (FLUTTER_DEFAULTS[key] as string)
  }
  if (text('imageProvider') === 'device') {
    out.imageEngine = 'device'
    orDefault('deviceImageModel')
  } else {
    if (text('imageProvider')) {
      out.imageEngine = 'provider'
      roles.image = text('imageProvider') as string
    }
    if (text('deviceImageModel')) out.deviceImageModel = text('deviceImageModel')
  }

  const dictation = text('dictationEngine')
  if (dictation) out.dictationEngine = dictation === 'platform' ? 'browser' : dictation
  for (const k of ['sttEngine', 'deviceSttModel', 'readAloudEngine', 'readModel', 'readModelVoice'])
    if (text(k)) out[k] = text(k)
  if (text('readAloudEngine') === 'model') orDefault('readModel')

  // Search by meaning: its provider (or the device) and model, on or off.
  const semantic = text('semanticProvider')
  if (semantic === 'device') out.semanticEngine = 'device'
  else if (semantic) {
    out.semanticEngine = 'provider'
    roles.embeddings = semantic
    const id = text('semanticModel')
    if (id) out.embeddingModel = { provider: semantic, id }
  }
  if (semantic && flag('semanticSearch') !== undefined) out.semanticSearch = flag('semanticSearch')
  /** A model of its choices, when its provider is here. */
  const choice = (v: unknown): { provider: string; id: string } | undefined => {
    if (!isRecord(v) || typeof v.provider !== 'string' || typeof v.id !== 'string') return undefined
    const { provider, id } = v
    const here =
      CLOUD.includes(provider) ||
      (provider === GATEWAY && !!notes.gateway) ||
      servers.some((x) => `local:${x.id}` === provider)
    return here && id && id.length <= 200 ? { provider, id } : undefined
  }
  // The fine settings of a run (`agentPrefs`), within this app's bounds; 0 is "no cap" for the
  // tool calls and the tokens there, and none for the revisions and the helpers.
  const prefs: Record<string, number | false | { provider: string; id: string }> = {}
  for (const k of ['maxIterations', 'maxToolCalls', 'maxTotalTokens'] as const) {
    const n = s[k]
    if (typeof n === 'number' && n > 0)
      prefs[k] = Math.min(BOUNDS[k].max, Math.max(BOUNDS[k].min, n))
  }
  for (const k of ['maxPlanSteps', 'maxRevisions', 'helpersPerRun', 'stepTimeoutSec'] as const) {
    const n = s[k]
    if (typeof n === 'number') prefs[k] = Math.min(BOUNDS[k].max, Math.max(BOUNDS[k].min, n))
  }
  if (typeof s.compactionThreshold === 'number')
    prefs.threshold = Math.min(
      BOUNDS.threshold.max,
      Math.max(BOUNDS.threshold.min, s.compactionThreshold),
    )
  const summariser = choice(s.summariser)
  if (summariser) prefs.summariser = summariser
  if (flag('autoCompact') === false) prefs.compaction = false
  // On there is Auto here: named without a value.
  const compacts = flag('autoCompact') === true ? { compaction: undefined } : {}
  // Its '' is the Auto summariser, named the same way.
  const answers = s.summariser === '' ? { summariser: undefined } : {}
  const named = { ...prefs, ...compacts, ...answers }
  if (Object.keys(named).length) out.agentPrefs = named
  // The look: one of the Flutter app's four is one of this app's four; any other stays standard.
  const parts = ['preset', 'skin', 'theme'] as const
  if (parts.some((k) => text(k))) {
    const look = Object.fromEntries(parts.map((k) => [k, text(k) ?? FLUTTER_DEFAULTS[k]]))
    const appearance = APPEARANCES.find((a) => parts.every((k) => LOOKS[a][k] === look[k]))
    if (appearance) out.appearance = appearance
    else note(notes, 'look')
  }
  // The person's own skills that are switched off there are off here.
  const enabled = Array.isArray(s.enabledSkills) ? (s.enabledSkills as string[]) : undefined
  if (enabled) out.skillsOff = skillNames.filter((n) => !enabled.includes(n))
  notes.skillNames = [...skillNames]
  out.roles = roles
  // The picker's pinned and recent models.
  for (const key of ['pinnedModels', 'recentModels'] as const) {
    const list = s[key]
    if (Array.isArray(list)) out[key] = list.flatMap((m) => choice(m) ?? [])
  }
  // The role choices (its `modelRoles`, from version 0.0.8): of the providers that are here.
  if (isRecord(s.modelRoles)) {
    const { roles: tiers, across, chat } = s.modelRoles
    const roleModels: Record<string, { provider: string; id: string }> = {}
    for (const tier of ['smart', 'medium', 'cheap']) {
      const model = choice(isRecord(tiers) ? tiers[tier] : undefined)
      if (model) roleModels[tier] = model
    }
    if (Object.keys(roleModels).length) out.roleModels = roleModels
    if (typeof across === 'boolean') out.autoAcross = across
    const one = choice(chat)
    if (one) out.chatModel = one
  }
  // Decisions: off by default in both apps. Carried only where the switch was set there: who
  // answers, picked without it, switches nothing on or off. A cloud provider with its decision
  // model, a server of the backup with the model chosen there, or the device.
  if (Object.hasOwn(s, 'decision')) {
    const by = (text('decisionBy') ?? FLUTTER_DEFAULTS.decisionBy) as string
    const id = servers.some((x) => `local:${x.id}` === by)
      ? text('decisionModel')
      : DECISION_MODELS[by as ProviderId]?.model
    if (!flag('decision')) out.decisionRole = undefined
    else if (by === 'device') out.decisionRole = { engine: 'device' }
    else if (id) out.decisionRole = { engine: 'provider', model: { provider: by, id } }
  }
  // The roles' thinking levels: the same name and shape (`parseSettings` checks them).
  if (isRecord(s.roleTuning)) out.roleTuning = s.roleTuning
  // The models' fine settings (`modelTunings`): the same shape, under the providers as here.
  if (isRecord(s.modelTunings)) {
    const tunings: Record<string, unknown> = {}
    for (const [key, tuning] of Object.entries(s.modelTunings)) {
      const at = key.indexOf('|')
      const provider = key.slice(0, at)
      const here =
        CLOUD.includes(provider) ||
        (provider === GATEWAY && !!notes.gateway) ||
        servers.some((x) => `local:${x.id}` === provider)
      if (at > 0 && here) tunings[key] = tuning
    }
    if (Object.keys(tunings).length) out.modelTuning = tunings
  }
  note(notes, 'settings')
  return out
}

/**
 * The model choices this app keeps from a Flutter backup: the image model of the image provider
 * (the Flutter app keeps it in its settings), for `checkModels`.
 */
export const flutterModels = (settings: unknown): unknown[] => {
  if (!isRecord(settings) || !isRecord(settings.set)) return []
  const { imageProvider, imageModel } = settings.set
  if (typeof imageProvider !== 'string' || !imageProvider || imageProvider === 'device') return []
  if (typeof imageModel !== 'string' || !imageModel) return []
  return [{ provider: imageProvider, overrides: {}, imageModel }]
}

// ── skills, MCP servers ───────────────────────────────────────────────────────────────────────

/** The Flutter skills (this app's shape): one named as a built-in skill here is left out. */
export const flutterSkills = (
  value: readonly unknown[],
  builtin: readonly string[],
  notes: FlutterNotes,
): unknown[] => {
  return value.filter((v) => {
    if (isRecord(v) && builtin.includes(v.name as string)) {
      note(notes, 'skillBuiltin')
      return false
    }
    return true
  })
}

const FLUTTER_SERVER_FIELDS = ['name', 'url', 'protocol', 'auth', 'enabled', 'toolPermissions']
const FLUTTER_SERVER_OPTIONAL = ['transport', 'skills', 'skillsDynamic', 'apps', 'headerNames']

/**
 * The Flutter MCP list as this app's records, for `checkMcp`: exactly the Flutter record's
 * fields; a tool's rule under the server's name there (`<server>__<tool>`) is kept under what
 * follows it, and moves to the server's own name for the tool when the server is listed
 * (`adoptKeyChoices`); a rule for another server's tool: the part fails; a server over the older
 * HTTP+SSE transport (this app has none) left out, counted. Undefined: the part fails. Sets
 * `notes.serverIds`.
 */
export const flutterMcp = (value: unknown, notes: FlutterNotes): unknown[] | undefined => {
  if (!Array.isArray(value) || value.length > MCP_LIMITS.maxServers + 8) return undefined
  const out: McpServerRecord[] = []
  for (const [i, v] of value.entries()) {
    if (!isRecord(v) || !exactly(v, FLUTTER_SERVER_FIELDS, FLUTTER_SERVER_OPTIONAL))
      return undefined
    const { name, url, auth, enabled, toolPermissions } = v
    if (typeof name !== 'string' || typeof url !== 'string' || typeof enabled !== 'boolean')
      return undefined
    if (auth !== 'none' && auth !== 'headers' && auth !== 'oauth') return undefined
    if (v.transport !== undefined && v.transport !== 'sse' && v.transport !== 'streamable-http')
      return undefined
    for (const k of ['skills', 'skillsDynamic', 'apps'])
      if (v[k] !== undefined && typeof v[k] !== 'boolean') return undefined
    if (!isRecord(toolPermissions)) return undefined
    const rules: Record<string, unknown> = {}
    for (const [key, permission] of Object.entries(toolPermissions)) {
      const prefix = `${name}__`
      const tool = key.startsWith(prefix) ? key.slice(prefix.length) : ''
      if (!tool) return undefined
      // Its value: `checkMcp` (this app's `parseRecords`) refuses anything but allow / ask / deny.
      rules[tool] = permission as string
    }
    const headerNames = v.headerNames ?? []
    if (!Array.isArray(headerNames)) return undefined
    if (v.transport === 'sse') {
      note(notes, 'sse')
      notes.sseServers.add(name)
      continue
    }
    const id = `flutter-mcp-${i + 1}`
    const record = {
      id,
      name: serverNameOf(
        name,
        url,
        out.map((r) => r.name),
        true,
      ),
      url,
      auth,
      headerNames,
      enabled,
      skills: v.skills === true,
      apps: v.apps === true,
      toolPermissions: rules,
    } as McpServerRecord
    notes.serverIds[name] = id
    out.push(record)
  }
  return out
}

// ── keys ──────────────────────────────────────────────────────────────────────────────────────

/** Where the Flutter app binds each cloud key (`providerOrigins`, the OpenRouter base there). */
const ORIGINS: Record<string, string> = {
  google: 'https://generativelanguage.googleapis.com',
  anthropic: 'https://api.anthropic.com',
  openai: 'https://api.openai.com',
  deepseek: 'https://api.deepseek.com',
}
const OPENROUTER_ORIGIN = 'https://openrouter.ai'
const REGIONS: Record<string, readonly Region[]> = { qwen: QWEN_REGIONS, kimi: KIMI_REGIONS }
const originOf = (url: string): string | undefined => {
  try {
    return new URL(url).origin
  } catch {
    return undefined
  }
}
/** A vault ref of the Flutter app's (`checkKeys` there). */
const REF = /^[A-Za-z0-9._-]{1,64}$/
/** The refs of a server's key and of its extra headers there (`server_secrets.dart`). */
const SERVER_REF = /^server-([a-z0-9]{1,24})(-headers)?$/

/** The Flutter app's Access service token, as its vault holds it (`accessTokenJson`). */
const accessOf = (text: string): Record<string, string> | undefined => {
  try {
    const value: unknown = JSON.parse(text)
    if (!isRecord(value) || !exactly(value, ['id', 'secret'])) return undefined
    const { id, secret } = value
    if (typeof id !== 'string' || !id || typeof secret !== 'string' || !secret) return undefined
    return { accessClientId: id, accessClientSecret: secret }
  } catch {
    return undefined
  }
}

/**
 * What the passphrase opened in a Flutter backup, mapped to this app's keys and checked by
 * `checkKeys` (exactly a provider's fields, a region one of the provider's, header values only for
 * a server of the backup that sends headers, under exactly its names). Each key must be bound to
 * where this app sends it: a cloud key to its provider's address, Qwen's and Kimi's to one of
 * their regions' (that region here), a server's key and extra headers to that server's address in
 * the backup's model choice. A key this app has no provider for (the agent server's, a server's
 * left out here) is left out and counted. Anything that does not fit: `KeysError('damaged')`, and
 * nothing of the keys is restored.
 */
export const checkFlutterKeys = (
  plain: KeysPlain,
  servers: readonly McpServerRecord[],
  notes: FlutterNotes,
  sites: readonly SiteKeyRecord[] = [],
): { keys: CheckedKeys; leftOut: number } => {
  const damaged = () => new KeysError('damaged', 'the keys do not fit this backup')
  const providers: KeysPlain['providers'] = {}
  let leftOut = 0
  for (const [ref, fields] of Object.entries(plain.providers)) {
    const names = Object.keys(fields)
    const { provider, origin, key } = fields
    if (!REF.test(ref) || names.length !== 3 || !provider || !origin || !key) throw damaged()
    const own = provider === 'openai-compatible' ? SERVER_REF.exec(ref) : null
    if (own) {
      const url = notes.servers?.get(own[1]!)?.baseUrl
      if (!url) {
        leftOut += 1
        continue
      }
      if (originOf(url) !== origin) throw damaged()
      const id = `local:${own[1]}`
      providers[id] = { ...providers[id], [own[2] ? 'headers' : 'apiKey']: key }
    } else if (ORIGINS[provider] !== undefined) {
      if (ref !== provider || origin !== ORIGINS[provider]) throw damaged()
      providers[provider] = { apiKey: key }
    } else if (REGIONS[provider]) {
      const region = REGIONS[provider].find((r) => originOf(r.baseUrl) === origin)
      if (ref !== provider || !region) throw damaged()
      providers[provider] = { apiKey: key, region: region.value }
    } else if (provider === 'openai-compatible' && ref === 'openrouter') {
      if (origin !== OPENROUTER_ORIGIN) throw damaged()
      providers.openrouter = { apiKey: key }
    } else if (provider === GATEWAY) {
      // The gateway's token, or its Access service token (one JSON text there), bound to its
      // address.
      if (ref !== GATEWAY && ref !== GATEWAY_ACCESS) throw damaged()
      const url = notes.gateway?.baseUrl
      if (!url) {
        leftOut += 1
        continue
      }
      if (originOf(url) !== origin) throw damaged()
      const secrets = ref === GATEWAY ? { apiKey: key } : accessOf(key)
      if (!secrets) throw damaged()
      providers[GATEWAY] = { ...providers[GATEWAY], ...secrets }
    } else if (provider === 'openai-compatible' && ref === 'openai-compatible') {
      // "Your server": its address is the model choice's, and the key is bound to it.
      const url = notes.ownServerUrl
      if (!url) {
        leftOut += 1
        continue
      }
      if (originOf(url) !== origin) throw damaged()
      providers[`local:${FLUTTER_SERVER_ID}`] = { apiKey: key }
    } else {
      leftOut += 1
    }
  }
  // A server comes back with the keys even without a secret of its own (a server on this
  // computer often has none): its address and its form.
  for (const [id, form] of notes.servers ?? [])
    providers[`local:${id}`] = { ...form, ...providers[`local:${id}`] }
  // The gateway likewise comes back with the keys, even one that asks for none.
  if (notes.gateway) providers[GATEWAY] = { ...notes.gateway, ...providers[GATEWAY] }
  // The one "Your server" of an earlier version: this app's defaults for the rest of its form.
  const url = notes.ownServerUrl
  if (url) {
    // Set only for an address `checkLocalUrl` gives back as it is (`flutterSettings`); held again.
    const checked = checkLocalUrl(url)
    if (!checked.ok || checked.url !== url) throw damaged()
    providers[`local:${FLUTTER_SERVER_ID}`] = {
      baseUrl: url,
      ...providers[`local:${FLUTTER_SERVER_ID}`],
      tools: 'prompted',
      images: 'no',
      imageEdits: 'no',
    }
  }
  const mcpHeaders: KeysPlain['mcpHeaders'] = {}
  for (const [name, headers] of Object.entries(plain.mcpHeaders)) {
    if (notes.sseServers.has(name)) continue
    const id = notes.serverIds[name]
    if (!id) throw damaged()
    mcpHeaders[id] = headers
  }
  const { siteHeaders } = plain
  return { keys: checkKeys({ providers, mcpHeaders, siteHeaders }, servers, sites), leftOut }
}

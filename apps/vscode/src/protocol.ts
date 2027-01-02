// The messages between the chat's webview and the extension host. The chat in the webview is
// `<dd-agent-chat>` in its "agent on a server" mode (`backend`): it speaks the swarm gateway's HTTP
// API. Here that API is not on the network: the element's `backendFetch` hands every request to
// the host as a message (`fetch`), and the host answers with the response's head (`response`), its
// body in pieces (`chunk` - the event stream is long-lived), and its end (`end` / `fail`). Nothing
// leaves the machine on this path; the base URL is a name that never resolves.
//
// Pure: no `vscode`, no DOM, no Node - both sides import it (the webview's bundle and the host's).
// Each side checks what it RECEIVES (`webviewMessageOf` in the host, `hostMessageOf` in the
// webview): a message is plain data of a known shape and within bounds, or it is dropped.
import {
  MODEL_ID,
  MODEL_ROLES,
  PROVIDERS,
  SPEAK_MAX_CHARS,
  VOICE_BARGE_IN,
  isProvider,
  prefValueOf,
  type ModelRole,
  type ProviderId,
  type RoleModel,
  type SetupState,
  type VoiceBargeIn,
} from './setup-names.ts'

/** The gateway's base URL as the webview sees it: `.invalid` never resolves (RFC 2606). */
export const BRIDGE_BASE_URL = 'https://agent.vscode.invalid'

/** Bounds of a request from the webview (the chat sends short JSON bodies). */
export const BRIDGE_LIMITS = {
  /** Characters of a request body (a message of the person, an answer). */
  bodyChars: 256 * 1024,
  /** Headers of a request, and characters of each name / value. */
  headers: 32,
  headerChars: 4096,
  /** Characters of the URL. */
  urlChars: 2048,
  /** Requests open at once (the event stream and a few POSTs). */
  inFlight: 16,
  /** Characters of one `chunk` from the host. */
  chunkChars: 64 * 1024,
} as const

export type BridgeMethod = 'GET' | 'POST'
export type HeaderList = [string, string][]

/** What the webview sends. */
export type WebviewMessage =
  | { type: 'ready' }
  | {
      type: 'fetch'
      id: string
      method: BridgeMethod
      /** The path under the base URL, with its query (`/sessions/abc/events?after=1:1:1`). */
      path: string
      headers: HeaderList
      body?: string
    }
  | { type: 'abort'; id: string }
  /** The chat's gateway session changed (kept by the host, handed back when the view reloads). */
  | { type: 'session'; sessionId: string | null }
  | { type: 'command'; command: ViewCommand }
  /**
   * The setup card's Save: the key goes to the host ONCE (it keeps it in SecretStorage; the
   * webview clears its field) - with the server's address for an OpenAI-compatible one.
   */
  | { type: 'setup-key'; provider: ProviderId; key: string; baseUrl?: string }
  | { type: 'remove-key'; provider: ProviderId }
  /** The provider's models, for the settings panel (`fresh`: read the listing again). */
  | { type: 'list-models'; provider: ProviderId; fresh?: boolean }
  /** A role's model ('' for the planner / the answer: the main model). */
  | { type: 'set-model'; role: ModelRole; provider: ProviderId; model: string }
  /** One of the settings panel's switches (`PREF_GROUPS`). */
  | { type: 'set-pref'; key: string; value: boolean | string }
  /** The list of past chats; one opened again; one deleted. */
  | { type: 'list-chats' }
  | { type: 'open-chat'; id: string }
  | { type: 'delete-chat'; id: string }
  /**
   * Read a piece of an answer with the provider's voice (`speech.ts`: the settings decide which),
   * and stop making it.
   */
  | { type: 'speak'; id: string; text: string; voice?: true }
  | { type: 'speak-cancel'; id: string }
  /**
   * Voice in the chat (`native-audio.ts`): open the microphone and the loudspeaker for this view,
   * and let them go. `voice: true` on a `speak` asks for the voice mode's own provider. Each
   * opening is a `session` with an id of its own, in every message about it both ways; what is
   * about another session is not taken.
   */
  | { type: 'voice-open'; session: string }
  | { type: 'voice-close'; session: string }
  /** The page still has the session; without it for a few seconds the microphone is let go. */
  | { type: 'voice-alive'; session: string }
  /** A piece of clip `clip` to play: 16-bit little-endian mono at `rate`, base64. */
  | { type: 'voice-play'; session: string; clip: number; rate: number; pcm: string }
  /** Stop what sounds, at once or dying away over `fadeMs`. */
  | { type: 'voice-silence'; session: string; fadeMs?: number }
  /** Write down one utterance (a WAV, base64), and give it up. */
  | { type: 'transcribe'; id: string; audio: string; lang?: string }
  | { type: 'transcribe-cancel'; id: string }
  /** A closed question about what a conversation heard: was it said to the assistant? */
  | ({ type: 'voice-decide'; id: string } & ClosedQuestion)
  | { type: 'voice-decide-cancel'; id: string }
  /** An MCP server switched on / off (its `enabled`), or signed in (OAuth). */
  | { type: 'mcp-enable'; name: string; enabled: boolean }
  | { type: 'mcp-sign-in'; name: string }

/** What the chat may ask the host to open (never anything else). */
export const VIEW_COMMANDS = [
  'setApiKey',
  'openSettings',
  'editMcpServers',
  'editSkillFolders',
] as const
export type ViewCommand = (typeof VIEW_COMMANDS)[number]

/** A saved chat as the list shows it (`chat-history.ts`'s `ChatSummary`). */
export interface ChatItem {
  id: string
  title: string
  updatedAt: number
  turns: number
}
/** An MCP server as the panel shows it (no URL secret, no env value: what it runs, its state). */
export interface McpItem {
  name: string
  kind: 'stdio' | 'http'
  enabled: boolean
  /** What it runs / where it is (the command line or the URL), as the consent question showed. */
  label: string
  consent: 'allowed' | 'refused' | 'ask'
  oauth: boolean
  /** Tools it gave the last agent (absent: not connected yet). */
  tools?: number
  /** A project's server: the file it is read from, relative to its folder (absent: settings). */
  file?: string
  /** Why it did not start the last time (a variable not set, an input not given). */
  problem?: string
}
const MCP_NAME = /^[A-Za-z0-9_-]{1,40}$/

/** Characters of the audio of one piece read aloud (base64: some 6 minutes of uncompressed sound). */
export const SPEECH_AUDIO_MAX_CHARS = 24 * 1024 * 1024

/** Characters of one `voice-play` piece (base64: some 4 s of 24 kHz sound). */
export const VOICE_PLAY_MAX_CHARS = 256 * 1024
/** Characters of one `voice-frame` (base64 of a 20 ms frame). */
export const VOICE_FRAME_MAX_CHARS = 1024
/** Characters of one utterance to write down (base64 of `transcribe.ts`'s 8 MB). */
export const TRANSCRIBE_AUDIO_MAX_CHARS = 11_200_000
/** Characters of what was heard in one utterance. */
export const TRANSCRIPT_MAX_CHARS = 20_000

/** A question with a few answers, asked of a quick model (`decide.ts`). */
export interface ClosedQuestion {
  question: string
  options: { id: string; description?: string }[]
  /** What it is asked about: data. */
  context: string
}
export const DECIDE_QUESTION_MAX_CHARS = 4000
export const DECIDE_CONTEXT_MAX_CHARS = 30_000
export const DECIDE_OPTIONS_MAX = 8
const CHOICE = /^[a-z][a-z-]{0,30}$/

/**
 * Whether voice can run in this window, and with what (`extension.ts` decides). Not available with
 * a `reason`: a button that says it. Without one there is nothing the person could do in the chat
 * (this build has no audio module for the system, voice is switched off): no voice button at all.
 */
export interface VoiceInfo {
  available: boolean
  /** Why not, in words. */
  reason?: string
  /** Who writes down what is said, and who reads (providers' names). */
  recognition?: string
  speech?: string
  bargeIn: VoiceBargeIn
}

/** Characters of a key the webview may send (as `keys.ts`'s `KEY_MAX_CHARS`). */
export const SETUP_KEY_CHARS = 4096
/** Models of one `models` message. */
export const MODELS_MAX = 500

/**
 * The keys an editor context may carry (`editor-context.ts` decides which, by the switches; the
 * runner takes the values from the host again, never from the webview).
 */
export const CONTEXT_MESSAGE_KEYS = [
  'file',
  'language',
  'selection',
  'selectedLines',
  'cursor',
  'diagnostics',
  'openEditors',
  'workspace',
] as const
/** Characters of one context value. */
export const CONTEXT_VALUE_CHARS = 2000

/** What the host sends. */
export type HostMessage =
  | { type: 'init'; sessionId?: string; lang: string }
  /** The editor's context now (the switches on): what the next message shares. */
  | { type: 'context'; context: Record<string, string> }
  /** Start a new chat: the webview forgets its session. */
  | { type: 'new-chat' }
  /** "Agent: Review Changes": the chat sends `/review` (a turn of its own, read-only). */
  | { type: 'review' }
  /** Open the chat's settings panel (the "Agent: Set API Key…" command). */
  | { type: 'show-settings' }
  /** The setup now: what the setup card and the settings panel show. */
  | { type: 'setup'; state: SetupState }
  /** A provider's models (for the settings panel); `suggested`: the default pick; `error`: why none. */
  | {
      type: 'models'
      provider: ProviderId
      models: { id: string; label: string }[]
      suggested?: string
      error?: string
    }
  /** The past chats, newest first. */
  | { type: 'chats'; items: ChatItem[] }
  /** Show this chat (a past one, brought back). */
  | { type: 'open-chat'; sessionId: string }
  /** The MCP servers (and what of the setting was skipped, said why). */
  | { type: 'mcp'; servers: McpItem[]; skipped: string[] }
  /** The audio of a `speak` (base64), or `error`: why there is none, in words. */
  | { type: 'speech'; id: string; audio?: string; mediaType?: string; error?: string }
  /** Voice in this window: whether it can run, and with whom. */
  | ({ type: 'voice' } & VoiceInfo)
  /** The microphone and the loudspeaker of this view: opened, lost, let go. */
  | {
      type: 'voice-state'
      session: string
      state: 'started' | 'device-changed' | 'stopped' | 'failed'
      kind?: string
      error?: string
      input?: string
      output?: string
    }
  /** 20 ms of the microphone (16 kHz mono, 16-bit little-endian, base64), echo taken out. */
  | { type: 'voice-frame'; session: string; pcm: string }
  /** How far clip `clip` is (ms played of it, ms still waiting). */
  | {
      type: 'voice-position'
      session: string
      clip: number
      playedMs: number
      queuedMs: number
    }
  /** What a `transcribe` heard, or `error`: why nothing, in words. */
  | { type: 'transcript'; id: string; text?: string; error?: string }
  /** The option of a `voice-decide` chosen; none: it could not be told. */
  | { type: 'voice-decided'; id: string; choice?: string }
  /** What a setup action did (`error`: in words, for the card). */
  | { type: 'setup-result'; action: SetupAction; ok: boolean; error?: string }
  | { type: 'response'; id: string; status: number; headers: HeaderList }
  | { type: 'chunk'; id: string; data: string }
  | { type: 'end'; id: string }
  | { type: 'fail'; id: string; message: string }

const ID = /^[A-Za-z0-9_-]{1,64}$/
const isId = (v: unknown): v is string => typeof v === 'string' && ID.test(v)
const SESSION = /^[A-Za-z0-9_-]{1,128}$/
// A path under the gateway's base: `/sessions`, then segments of URL-safe characters, an
// optional query. No `..`, no `//`, no scheme, no backslash.
const PATH = /^\/sessions(?:\/[A-Za-z0-9_%.:-]+)*(?:\?[A-Za-z0-9_%.:=&-]*)?$/
const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/
const base64Of = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v.length > 0 && v.length <= max && BASE64.test(v) ? v : undefined
const intOf = (v: unknown, min: number, max: number): number | undefined =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : undefined
const msOf = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 86_400_000 ? v : undefined

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

export const SETUP_ACTIONS = ['key', 'remove-key', 'model', 'pref'] as const
export type SetupAction = (typeof SETUP_ACTIONS)[number]

const isRole = (v: unknown): v is ModelRole =>
  typeof v === 'string' && (MODEL_ROLES as readonly string[]).includes(v)
const textOf = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v.length <= max && !/[\r\n\0]/.test(v) ? v : undefined

/** The same, of more than one line. */
const proseOf = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v.length <= max && !v.includes('\0') ? v : undefined

const roleModelOf = (v: unknown): RoleModel | undefined | null => {
  if (v === undefined) return undefined
  if (!isRecord(v) || !isProvider(v.provider)) return null
  if (typeof v.model !== 'string' || !MODEL_ID.test(v.model)) return null
  return { provider: v.provider, model: v.model }
}

/** A setup state from the host, checked: every field known and bounded, no key in it. */
export const setupStateOf = (raw: unknown): SetupState | undefined => {
  if (!isRecord(raw) || !isRecord(raw.keys) || !isRecord(raw.prefs)) return undefined
  if (typeof raw.ready !== 'boolean') return undefined
  const keys = {} as Record<ProviderId, boolean>
  for (const p of PROVIDERS) keys[p] = raw.keys[p] === true
  for (const k of Object.keys(raw.keys)) if (!isProvider(k)) return undefined
  const prefs: Record<string, boolean | string> = {}
  for (const [k, v] of Object.entries(raw.prefs)) {
    const value = prefValueOf(k, v)
    if (value === undefined) return undefined
    prefs[k] = value
  }
  const out: SetupState = { keys, ready: raw.ready, prefs }
  for (const role of ['main', 'planner', 'synthesizer'] as const) {
    const m = roleModelOf(raw[role])
    if (m === null) return undefined
    if (m) out[role] = m
  }
  if (raw.baseUrl !== undefined) {
    const u = textOf(raw.baseUrl, 2048)
    if (u === undefined) return undefined
    out.baseUrl = u
  }
  if (raw.addressNotUsed !== undefined) {
    const roles = raw.addressNotUsed
    if (!Array.isArray(roles) || roles.length > MODEL_ROLES.length) return undefined
    if (!roles.every(isRole)) return undefined
    out.addressNotUsed = roles
  }
  if (raw.missing !== undefined) {
    if (raw.missing !== 'provider' && raw.missing !== 'key' && raw.missing !== 'model') {
      return undefined
    }
    out.missing = raw.missing
  }
  return out
}

/** The path of a gateway URL under {@link BRIDGE_BASE_URL}, or `undefined` for any other URL. */
export const bridgePathOf = (url: string): string | undefined => {
  if (typeof url !== 'string' || url.length > BRIDGE_LIMITS.urlChars) return undefined
  if (!url.startsWith(`${BRIDGE_BASE_URL}/`)) return undefined
  const path = url.slice(BRIDGE_BASE_URL.length)
  if (!PATH.test(path) || path.split('/').some((s) => s === '..' || s === '.')) return undefined
  return path
}

const headersOf = (raw: unknown): HeaderList | undefined => {
  if (!Array.isArray(raw) || raw.length > BRIDGE_LIMITS.headers) return undefined
  const out: HeaderList = []
  for (const pair of raw) {
    if (!Array.isArray(pair) || pair.length !== 2) return undefined
    const [name, value] = pair as unknown[]
    if (typeof name !== 'string' || !HEADER_NAME.test(name)) return undefined
    if (typeof value !== 'string' || value.length > BRIDGE_LIMITS.headerChars) return undefined
    if (/[\r\n\0]/.test(value)) return undefined
    out.push([name.toLowerCase(), value])
  }
  return out
}

/** A message from the webview, checked; `undefined` when it is not one (dropped). */
export const webviewMessageOf = (raw: unknown): WebviewMessage | undefined => {
  if (!isRecord(raw) || typeof raw.type !== 'string') return undefined
  switch (raw.type) {
    case 'ready':
      return { type: 'ready' }
    case 'fetch': {
      if (typeof raw.id !== 'string' || !ID.test(raw.id)) return undefined
      if (raw.method !== 'GET' && raw.method !== 'POST') return undefined
      if (typeof raw.path !== 'string') return undefined
      const path = bridgePathOf(`${BRIDGE_BASE_URL}${raw.path}`)
      if (path === undefined) return undefined
      const headers = headersOf(raw.headers)
      if (!headers) return undefined
      if (raw.body !== undefined) {
        if (typeof raw.body !== 'string' || raw.body.length > BRIDGE_LIMITS.bodyChars) {
          return undefined
        }
        if (raw.method === 'GET') return undefined
      }
      return {
        type: 'fetch',
        id: raw.id,
        method: raw.method,
        path,
        headers,
        ...(raw.body !== undefined ? { body: raw.body as string } : {}),
      }
    }
    case 'abort':
      return typeof raw.id === 'string' && ID.test(raw.id)
        ? { type: 'abort', id: raw.id }
        : undefined
    case 'session':
      if (raw.sessionId === null) return { type: 'session', sessionId: null }
      return typeof raw.sessionId === 'string' && SESSION.test(raw.sessionId)
        ? { type: 'session', sessionId: raw.sessionId }
        : undefined
    case 'command':
      return (VIEW_COMMANDS as readonly unknown[]).includes(raw.command)
        ? { type: 'command', command: raw.command as ViewCommand }
        : undefined
    case 'list-chats':
      return { type: 'list-chats' }
    case 'open-chat':
    case 'delete-chat':
      return typeof raw.id === 'string' && SESSION.test(raw.id)
        ? { type: raw.type, id: raw.id }
        : undefined
    case 'mcp-enable':
      return typeof raw.name === 'string' &&
        MCP_NAME.test(raw.name) &&
        typeof raw.enabled === 'boolean'
        ? { type: 'mcp-enable', name: raw.name, enabled: raw.enabled }
        : undefined
    case 'mcp-sign-in':
      return typeof raw.name === 'string' && MCP_NAME.test(raw.name)
        ? { type: 'mcp-sign-in', name: raw.name }
        : undefined
    case 'setup-key': {
      if (!isProvider(raw.provider)) return undefined
      const key = textOf(raw.key, SETUP_KEY_CHARS)
      if (key === undefined) return undefined
      if (raw.baseUrl !== undefined) {
        const baseUrl = textOf(raw.baseUrl, 2048)
        if (baseUrl === undefined) return undefined
        return { type: 'setup-key', provider: raw.provider, key, baseUrl }
      }
      return { type: 'setup-key', provider: raw.provider, key }
    }
    case 'remove-key':
      return isProvider(raw.provider) ? { type: 'remove-key', provider: raw.provider } : undefined
    case 'list-models':
      if (!isProvider(raw.provider)) return undefined
      return raw.fresh === true
        ? { type: 'list-models', provider: raw.provider, fresh: true }
        : { type: 'list-models', provider: raw.provider }
    case 'set-model':
      if (!isRole(raw.role) || !isProvider(raw.provider) || typeof raw.model !== 'string') {
        return undefined
      }
      if (!(raw.model === '' ? raw.role !== 'main' : MODEL_ID.test(raw.model))) return undefined
      return { type: 'set-model', role: raw.role, provider: raw.provider, model: raw.model }
    case 'speak':
      return typeof raw.id === 'string' &&
        ID.test(raw.id) &&
        typeof raw.text === 'string' &&
        raw.text.length > 0 &&
        raw.text.length <= SPEAK_MAX_CHARS &&
        !raw.text.includes('\0')
        ? {
            type: 'speak',
            id: raw.id,
            text: raw.text,
            ...(raw.voice === true ? { voice: true } : {}),
          }
        : undefined
    case 'voice-open':
    case 'voice-close':
    case 'voice-alive':
      return isId(raw.session) ? { type: raw.type, session: raw.session } : undefined
    case 'voice-play': {
      if (!isId(raw.session)) return undefined
      const clip = intOf(raw.clip, 0, 1_000_000_000)
      const rate = intOf(raw.rate, 8000, 48_000)
      const pcm = base64Of(raw.pcm, VOICE_PLAY_MAX_CHARS)
      return clip === undefined || rate === undefined || pcm === undefined
        ? undefined
        : { type: 'voice-play', session: raw.session, clip, rate, pcm }
    }
    case 'voice-silence': {
      if (!isId(raw.session)) return undefined
      const { session } = raw
      if (raw.fadeMs === undefined) return { type: 'voice-silence', session }
      const fadeMs = intOf(raw.fadeMs, 0, 2000)
      return fadeMs === undefined ? undefined : { type: 'voice-silence', session, fadeMs }
    }
    case 'transcribe': {
      if (typeof raw.id !== 'string' || !ID.test(raw.id)) return undefined
      const audio = base64Of(raw.audio, TRANSCRIBE_AUDIO_MAX_CHARS)
      if (audio === undefined) return undefined
      if (raw.lang === undefined) return { type: 'transcribe', id: raw.id, audio }
      return typeof raw.lang === 'string' &&
        /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/.test(raw.lang)
        ? { type: 'transcribe', id: raw.id, audio, lang: raw.lang }
        : undefined
    }
    case 'transcribe-cancel':
      return typeof raw.id === 'string' && ID.test(raw.id)
        ? { type: 'transcribe-cancel', id: raw.id }
        : undefined
    case 'voice-decide': {
      const question = proseOf(raw.question, DECIDE_QUESTION_MAX_CHARS)
      const context = proseOf(raw.context, DECIDE_CONTEXT_MAX_CHARS)
      if (!isId(raw.id) || !question || context === undefined) return undefined
      if (!Array.isArray(raw.options)) return undefined
      if (raw.options.length < 2 || raw.options.length > DECIDE_OPTIONS_MAX) return undefined
      const options: ClosedQuestion['options'] = []
      for (const option of raw.options as unknown[]) {
        const { id, description } = (option ?? {}) as { id?: unknown; description?: unknown }
        if (typeof id !== 'string' || !CHOICE.test(id)) return undefined
        if (options.some((o) => o.id === id)) return undefined
        if (description === undefined) options.push({ id })
        else {
          const text = proseOf(description, 500)
          if (text === undefined) return undefined
          options.push({ id, description: text })
        }
      }
      return { type: 'voice-decide', id: raw.id, question, options, context }
    }
    case 'voice-decide-cancel':
      return isId(raw.id) ? { type: 'voice-decide-cancel', id: raw.id } : undefined
    case 'speak-cancel':
      return typeof raw.id === 'string' && ID.test(raw.id)
        ? { type: 'speak-cancel', id: raw.id }
        : undefined
    case 'set-pref': {
      const value = prefValueOf(raw.key, raw.value)
      return value === undefined ? undefined : { type: 'set-pref', key: raw.key as string, value }
    }
    default:
      return undefined
  }
}

/** A message from the host, checked; `undefined` when it is not one (dropped). */
export const hostMessageOf = (raw: unknown): HostMessage | undefined => {
  if (!isRecord(raw) || typeof raw.type !== 'string') return undefined
  switch (raw.type) {
    case 'init': {
      if (typeof raw.lang !== 'string' || raw.lang.length > 35) return undefined
      if (raw.sessionId !== undefined) {
        if (typeof raw.sessionId !== 'string' || !SESSION.test(raw.sessionId)) return undefined
        return { type: 'init', lang: raw.lang, sessionId: raw.sessionId }
      }
      return { type: 'init', lang: raw.lang }
    }
    case 'new-chat':
      return { type: 'new-chat' }
    case 'show-settings':
      return { type: 'show-settings' }
    case 'chats': {
      if (!Array.isArray(raw.items) || raw.items.length > 200) return undefined
      const items: ChatItem[] = []
      for (const c of raw.items) {
        if (!isRecord(c) || typeof c.id !== 'string' || !SESSION.test(c.id)) return undefined
        const title = textOf(c.title, 200)
        if (title === undefined || typeof c.updatedAt !== 'number' || typeof c.turns !== 'number') {
          return undefined
        }
        items.push({ id: c.id, title, updatedAt: c.updatedAt, turns: c.turns })
      }
      return { type: 'chats', items }
    }
    case 'open-chat':
      return typeof raw.sessionId === 'string' && SESSION.test(raw.sessionId)
        ? { type: 'open-chat', sessionId: raw.sessionId }
        : undefined
    case 'mcp': {
      if (!Array.isArray(raw.servers) || raw.servers.length > 50) return undefined
      if (!Array.isArray(raw.skipped) || raw.skipped.length > 50) return undefined
      const servers: McpItem[] = []
      for (const m of raw.servers) {
        if (!isRecord(m) || typeof m.name !== 'string' || !MCP_NAME.test(m.name)) return undefined
        if (m.kind !== 'stdio' && m.kind !== 'http') return undefined
        if (m.consent !== 'allowed' && m.consent !== 'refused' && m.consent !== 'ask')
          return undefined
        const label = textOf(m.label, 4000)
        if (label === undefined || typeof m.enabled !== 'boolean' || typeof m.oauth !== 'boolean') {
          return undefined
        }
        if (m.tools !== undefined && typeof m.tools !== 'number') return undefined
        const file = m.file === undefined ? undefined : textOf(m.file, 500)
        const problem = m.problem === undefined ? undefined : textOf(m.problem, 500)
        if (
          (m.file !== undefined && file === undefined) ||
          (m.problem !== undefined && problem === undefined)
        )
          return undefined
        servers.push({
          name: m.name,
          kind: m.kind,
          enabled: m.enabled,
          label,
          consent: m.consent,
          oauth: m.oauth,
          ...(typeof m.tools === 'number' ? { tools: m.tools } : {}),
          ...(file !== undefined ? { file } : {}),
          ...(problem !== undefined ? { problem } : {}),
        })
      }
      const skipped = raw.skipped
        .filter((x): x is string => typeof x === 'string')
        .map((x) => x.slice(0, 300))
      return { type: 'mcp', servers, skipped }
    }
    case 'setup': {
      const state = setupStateOf(raw.state)
      return state ? { type: 'setup', state } : undefined
    }
    case 'models': {
      if (!isProvider(raw.provider) || !Array.isArray(raw.models)) return undefined
      if (raw.models.length > MODELS_MAX) return undefined
      const models: { id: string; label: string }[] = []
      for (const m of raw.models) {
        if (!isRecord(m) || typeof m.id !== 'string' || !MODEL_ID.test(m.id)) return undefined
        const label = textOf(m.label, 200)
        if (label === undefined) return undefined
        models.push({ id: m.id, label })
      }
      const out: HostMessage = { type: 'models', provider: raw.provider, models }
      if (raw.suggested !== undefined) {
        if (typeof raw.suggested !== 'string' || !MODEL_ID.test(raw.suggested)) return undefined
        out.suggested = raw.suggested
      }
      if (raw.error !== undefined) {
        if (typeof raw.error !== 'string') return undefined
        out.error = raw.error.slice(0, 500)
      }
      return out
    }
    case 'setup-result': {
      if (!(SETUP_ACTIONS as readonly string[]).includes(raw.action as string)) return undefined
      if (typeof raw.ok !== 'boolean') return undefined
      if (raw.error !== undefined && typeof raw.error !== 'string') return undefined
      return {
        type: 'setup-result',
        action: raw.action as SetupAction,
        ok: raw.ok,
        ...(typeof raw.error === 'string' ? { error: raw.error.slice(0, 500) } : {}),
      }
    }
    case 'speech': {
      if (typeof raw.id !== 'string' || !ID.test(raw.id)) return undefined
      if (typeof raw.error === 'string') {
        return { type: 'speech', id: raw.id, error: raw.error.slice(0, 500) }
      }
      const { audio, mediaType } = raw
      return typeof audio === 'string' &&
        audio.length <= SPEECH_AUDIO_MAX_CHARS &&
        /^[A-Za-z0-9+/]+={0,2}$/.test(audio) &&
        typeof mediaType === 'string' &&
        /^audio\/[a-z0-9.+-]{1,40}$/.test(mediaType)
        ? { type: 'speech', id: raw.id, audio, mediaType }
        : undefined
    }
    case 'voice': {
      if (typeof raw.available !== 'boolean') return undefined
      if (!(VOICE_BARGE_IN as readonly unknown[]).includes(raw.bargeIn)) return undefined
      const out: HostMessage = {
        type: 'voice',
        available: raw.available,
        bargeIn: raw.bargeIn as VoiceBargeIn,
      }
      for (const k of ['reason', 'recognition', 'speech'] as const) {
        if (raw[k] === undefined) continue
        const text = textOf(raw[k], 500)
        if (text === undefined) return undefined
        out[k] = text
      }
      return out
    }
    case 'voice-state': {
      const { state } = raw
      if (
        state !== 'started' &&
        state !== 'device-changed' &&
        state !== 'stopped' &&
        state !== 'failed'
      )
        return undefined
      if (!isId(raw.session)) return undefined
      const out: HostMessage = { type: 'voice-state', session: raw.session, state }
      for (const k of ['kind', 'error', 'input', 'output'] as const) {
        if (raw[k] === undefined) continue
        const text = textOf(raw[k], 500)
        if (text === undefined) return undefined
        out[k] = text
      }
      return out
    }
    case 'voice-frame': {
      const pcm = base64Of(raw.pcm, VOICE_FRAME_MAX_CHARS)
      return pcm === undefined || !isId(raw.session)
        ? undefined
        : { type: 'voice-frame', session: raw.session, pcm }
    }
    case 'voice-position': {
      const clip = intOf(raw.clip, 0, 1_000_000_000)
      const playedMs = msOf(raw.playedMs)
      const queuedMs = msOf(raw.queuedMs)
      return !isId(raw.session) ||
        clip === undefined ||
        playedMs === undefined ||
        queuedMs === undefined
        ? undefined
        : { type: 'voice-position', session: raw.session, clip, playedMs, queuedMs }
    }
    case 'voice-decided':
      if (!isId(raw.id)) return undefined
      if (raw.choice === undefined) return { type: 'voice-decided', id: raw.id }
      return typeof raw.choice === 'string' && CHOICE.test(raw.choice)
        ? { type: 'voice-decided', id: raw.id, choice: raw.choice }
        : undefined
    case 'transcript': {
      if (typeof raw.id !== 'string' || !ID.test(raw.id)) return undefined
      if (typeof raw.error === 'string') {
        return { type: 'transcript', id: raw.id, error: raw.error.slice(0, 500) }
      }
      return typeof raw.text === 'string' &&
        raw.text.length <= TRANSCRIPT_MAX_CHARS &&
        !raw.text.includes('\0')
        ? { type: 'transcript', id: raw.id, text: raw.text }
        : undefined
    }
    case 'review':
      return { type: 'review' }
    case 'context': {
      if (!isRecord(raw.context)) return undefined
      const context: Record<string, string> = {}
      for (const [k, v] of Object.entries(raw.context)) {
        if (!(CONTEXT_MESSAGE_KEYS as readonly string[]).includes(k)) return undefined
        if (typeof v !== 'string' || v.length > CONTEXT_VALUE_CHARS) return undefined
        context[k] = v
      }
      return { type: 'context', context }
    }
    case 'response': {
      if (typeof raw.id !== 'string' || !ID.test(raw.id)) return undefined
      if (typeof raw.status !== 'number' || !Number.isInteger(raw.status)) return undefined
      if (raw.status < 200 || raw.status > 599) return undefined
      const headers = headersOf(raw.headers)
      return headers ? { type: 'response', id: raw.id, status: raw.status, headers } : undefined
    }
    case 'chunk':
      return typeof raw.id === 'string' &&
        ID.test(raw.id) &&
        typeof raw.data === 'string' &&
        raw.data.length <= BRIDGE_LIMITS.chunkChars
        ? { type: 'chunk', id: raw.id, data: raw.data }
        : undefined
    case 'end':
      return typeof raw.id === 'string' && ID.test(raw.id) ? { type: 'end', id: raw.id } : undefined
    case 'fail':
      return typeof raw.id === 'string' && ID.test(raw.id) && typeof raw.message === 'string'
        ? { type: 'fail', id: raw.id, message: raw.message.slice(0, 500) }
        : undefined
    default:
      return undefined
  }
}

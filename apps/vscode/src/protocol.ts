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
import { isWorkMode, type WorkMode } from './mode-names.ts'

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
  | { type: 'command'; command: 'setApiKey' | 'openSettings' }
  /** The person picked the chat's mode (the header's picker, `/mode`). */
  | { type: 'mode'; mode: WorkMode }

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
  /** The chat's mode now (the picker shows it). */
  | { type: 'mode'; mode: WorkMode }
  | { type: 'response'; id: string; status: number; headers: HeaderList }
  | { type: 'chunk'; id: string; data: string }
  | { type: 'end'; id: string }
  | { type: 'fail'; id: string; message: string }

const ID = /^[A-Za-z0-9_-]{1,64}$/
const SESSION = /^[A-Za-z0-9_-]{1,128}$/
// A path under the gateway's base: `/sessions`, then segments of URL-safe characters, an
// optional query. No `..`, no `//`, no scheme, no backslash.
const PATH = /^\/sessions(?:\/[A-Za-z0-9_%.:-]+)*(?:\?[A-Za-z0-9_%.:=&-]*)?$/
const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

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
      return raw.command === 'setApiKey' || raw.command === 'openSettings'
        ? { type: 'command', command: raw.command }
        : undefined
    case 'mode':
      return isWorkMode(raw.mode) ? { type: 'mode', mode: raw.mode } : undefined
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
    case 'mode':
      return isWorkMode(raw.mode) ? { type: 'mode', mode: raw.mode } : undefined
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

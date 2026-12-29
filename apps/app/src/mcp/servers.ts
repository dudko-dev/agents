import type { MessageKey } from '../i18n/en.ts'

/**
 * A person's own MCP servers, as the app remembers them - and the checks on everything a person
 * types into the form. Pure (no storage, no network): `store.ts` keeps the list, `manager.ts`
 * connects. The record holds NO secret: a header's value lives in the vault only (by the
 * server's id), an OAuth token in the core's own vault records.
 */
export type McpAuth = 'none' | 'headers' | 'oauth'

export interface McpServerRecord {
  /** Random, never shown: what the server's secrets are filed under. */
  id: string
  /** Shown, and the prefix of its tools: `<name>__<tool>`. */
  name: string
  /** The Streamable HTTP endpoint, as checked by `checkServerUrl`. */
  url: string
  auth: McpAuth
  /** With `headers`: the names of the headers sent (their values are in the vault). */
  headerNames: string[]
  /** Off: not connected, and its tools are not the assistant's. */
  enabled: boolean
  /**
   * The server's skills (the MCP Skills extension, experimental): offered to the assistant, each
   * one's text read only after the person allowed it in the chat. Off by default (absent = off):
   * the extension is asked for, and the connection speaks the 2026-07-28 revision it needs, only
   * when the person turns it on for THIS server.
   */
  skills: boolean
  /**
   * MCP Apps: a tool's own interface, drawn in the chat in a sandboxed frame on another origin
   * (`APP_SANDBOX`). Off by default (absent = off): the extension is declared to THIS server only
   * when the person turns it on.
   */
  apps: boolean
  /**
   * The person's permission for each of this server's tools (Settings → MCP servers), by the
   * tool's OWN name on the server - absent = "By mode" (no rule). Filed under this record, so it
   * goes with the record's id: a server removed and another added under the same name inherits
   * nothing. Turned into the agent's rules by `mcp/permissions.ts` (exact `server__tool` names,
   * this server's listed tools only); a tool the server no longer lists loses its "Always allow"
   * at the next listing and keeps its "Always ask" / "Block" (`pruneToolPermissions`). Per tool
   * only: a group's choice on the card is written on each of its tools, never as a group.
   */
  toolPermissions: Record<string, McpToolPermission>
}

/** "Always allow", "Always ask", "Block": the core's `ToolPermission` values. */
export type McpToolPermission = 'allow' | 'ask' | 'deny'
export const MCP_TOOL_PERMISSIONS: readonly McpToolPermission[] = ['allow', 'ask', 'deny']

export const MCP_LIMITS = {
  maxServers: 12,
  maxHeaders: 8,
  maxHeaderValueChars: 4096,
  maxUrlChars: 2048,
  maxNameChars: 24,
  /**
   * Tool permissions kept per server - so that "All tools" covers a server of hundreds (the
   * owner's decision of 2026-11-30; 256 before) - and the length of a tool's name (MCP's 128).
   * The stored list at its worst (`records.ts` writes it as JSON to `localStorage`; measured
   * 2026-11-30): 12 servers x 1,024 choices of 128-character names, every other field at its cap,
   * is 1,741,237 UTF-16 code units with names MCP allows (letters, digits, `_-.`), 3,263,933 with
   * names of quotes (2 in JSON), 9,293,277 with names of lone surrogates (6 in JSON: a hostile
   * server). Chromium 153 takes 5,242,880 units per origin (one more throws QuotaExceededError):
   * the first two fit (33 % and 62 %), the third does not - a write that fails is refused in
   * words and the list stays as stored (`writeRecords` answers false; `McpManager.commit`).
   * The backup's `McpSchema` refines on this same constant.
   */
  maxToolPermissions: 1024,
  maxToolNameChars: 128,
  /** Connecting and listing the tools, per server. */
  connectTimeoutMs: 20_000,
} as const

export type McpProblem = { key: MessageKey; params?: Record<string, string | number> }

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

/** Whether a URL is a loopback address (where plain http is not mixed content). */
export const isLoopback = (url: URL): boolean => LOOPBACK.has(url.hostname)

/**
 * A server's address as it may be used: an absolute `https:` URL - or `http:` on a loopback
 * host, the one place a page served over https may still call (anything else is mixed content,
 * refused here in words before the browser refuses it without any). No user name or password in
 * it (the record is not encrypted), no fragment.
 */
export const checkServerUrl = (input: string): { url: string } | { problem: McpProblem } => {
  const text = input.trim()
  if (!text || text.length > MCP_LIMITS.maxUrlChars) return { problem: { key: 'mcp.err.url' } }
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return { problem: { key: 'mcp.err.url' } }
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    return { problem: { key: 'mcp.err.url' } }
  // Parsed, never matched as text: `http://localhost.example.com` is not localhost.
  if (url.protocol === 'http:' && !isLoopback(url)) return { problem: { key: 'mcp.err.insecure' } }
  if (url.username || url.password) return { problem: { key: 'mcp.err.url' } }
  if (!url.hostname) return { problem: { key: 'mcp.err.url' } }
  url.hash = ''
  return { url: url.href }
}

/**
 * The names the app keeps for its built-in card ("App settings") and its tools: no server of the
 * person's is given one, whatever the case or the separators.
 */
const RESERVED_NAMES = new Set(['appsettings', 'getappsettings', 'setappsetting', 'runappaction'])
export const isReservedServerName = (name: string): boolean =>
  RESERVED_NAMES.has(name.toLowerCase().replace(/[^a-z0-9]/g, ''))

/**
 * A name for a server, from what was typed or from its host: letters, digits, `_` and `-` (what
 * every provider takes in a tool's name, which the server's name starts), and not one taken.
 * `reserve`: for a name being made, not one of the app's own either (`isReservedServerName`);
 * without it a name already stored is only checked for its form.
 */
export const serverNameOf = (
  typed: string,
  url: string,
  taken: readonly string[],
  reserve = false,
): string => {
  const host = (() => {
    try {
      return new URL(url).hostname.replace(/^(www|mcp|api)\./, '').split('.')[0]
    } catch {
      return ''
    }
  })()
  const clean = (s: string) =>
    s
      .normalize('NFKD')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/_{2,}/g, '_')
      .replace(/^[_-]+|[_-]+$/g, '')
      .slice(0, MCP_LIMITS.maxNameChars)
      .replace(/[_-]+$/, '')
  const base = clean(typed) || clean(host) || 'server'
  const used = (name: string) => taken.includes(name) || (reserve && isReservedServerName(name))
  if (!used(base)) return base
  for (let n = 2; ; n++) {
    // A cut that ends at `_` would give `__`, which parts a server's name from its tool's.
    const name = `${base.slice(0, MCP_LIMITS.maxNameChars - 3).replace(/_+$/, '')}_${n}`
    if (!used(name)) return name
  }
}

// RFC 9110 `token`.
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,64}$/
/**
 * Headers a page cannot set (the browser drops them silently) or that the connection itself
 * owns: a person who typed one would believe it is sent.
 */
const FORBIDDEN_HEADERS = new Set([
  'accept-charset',
  'accept-encoding',
  'access-control-request-headers',
  'access-control-request-method',
  'connection',
  'content-length',
  'content-type',
  'cookie',
  'cookie2',
  'date',
  'dnt',
  'expect',
  'host',
  'keep-alive',
  'origin',
  'referer',
  'set-cookie',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'user-agent',
  'via',
  'accept',
  'mcp-session-id',
  'mcp-protocol-version',
  'mcp-method',
  'mcp-name',
  'last-event-id',
])

export const isHeaderName = (name: string): boolean =>
  HEADER_NAME.test(name) &&
  !FORBIDDEN_HEADERS.has(name.toLowerCase()) &&
  !/^(proxy-|sec-)/i.test(name)

/** A header's value: something, on one line, with no control character, of bounded length. */
export const isHeaderValue = (value: string): boolean =>
  value.length > 0 &&
  value.length <= MCP_LIMITS.maxHeaderValueChars &&
  // eslint-disable-next-line no-control-regex
  !/[\u0000-\u0008\u000a-\u001f\u007f]/.test(value) &&
  value === value.trim()

export interface HeaderInput {
  name: string
  value: string
}

/** The headers of the form, checked: by name (one each, whatever the letters' case), with values. */
export const checkHeaders = (
  input: readonly HeaderInput[],
): { headers: Record<string, string> } | { problem: McpProblem } => {
  const rows = input
    .map((h) => ({ name: h.name.trim(), value: h.value.trim() }))
    .filter((h) => h.name || h.value)
  if (rows.length === 0) return { problem: { key: 'mcp.err.header' } }
  if (rows.length > MCP_LIMITS.maxHeaders) return { problem: { key: 'mcp.err.header' } }
  const headers: Record<string, string> = {}
  const seen = new Set<string>()
  for (const { name, value } of rows) {
    if (!isHeaderName(name) || seen.has(name.toLowerCase()))
      return { problem: { key: 'mcp.err.header' } }
    if (!isHeaderValue(value)) return { problem: { key: 'mcp.err.header' } }
    seen.add(name.toLowerCase())
    headers[name] = value
  }
  return { headers }
}

const isAuth = (v: unknown): v is McpAuth => v === 'none' || v === 'headers' || v === 'oauth'

const isToolPermission = (v: unknown): v is McpToolPermission =>
  MCP_TOOL_PERMISSIONS.includes(v as McpToolPermission)

/** A tool name a choice can be kept for: what MCP allows (1-128 characters, no control one). */
export const isStorableToolName = (name: string): boolean =>
  name.length > 0 &&
  name.length <= MCP_LIMITS.maxToolNameChars &&
  // eslint-disable-next-line no-control-regex
  !/[\u0000-\u001f\u007f]/.test(name)

/**
 * The stored permissions of a record, checked as any read: own keys only (never the prototype's
 * - `__proto__` is a plain key here), a tool name a choice can be kept for
 * (`isStorableToolName`), one of the three values, at most `maxToolPermissions`. Anything else is
 * dropped: a dropped choice is "By mode".
 */
export const parseToolPermissions = (value: unknown): Record<string, McpToolPermission> => {
  const out: Record<string, McpToolPermission> = Object.create(null) as Record<
    string,
    McpToolPermission
  >
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...out }
  let n = 0
  for (const [name, permission] of Object.entries(value as Record<string, unknown>)) {
    if (n >= MCP_LIMITS.maxToolPermissions) break
    if (!isStorableToolName(name)) continue
    if (!isToolPermission(permission)) continue
    out[name] = permission
    n += 1
  }
  return Object.fromEntries(Object.entries(out)) as Record<string, McpToolPermission>
}

/**
 * Why this choice for this tool cannot be kept - the very checks `parseToolPermissions` applies
 * on every read, applied before it is written, so a choice is never taken and then dropped at
 * the next read -, or `undefined`. Setting a tool back to "By mode" (`undefined`) is always
 * possible; a name the list cannot keep never gets a choice; a new one is refused once the
 * server has `maxToolPermissions` (changing one it has is not).
 */
export const toolPermissionProblem = (
  choices: Readonly<Record<string, McpToolPermission>>,
  name: string,
  permission: McpToolPermission | undefined,
): McpProblem | undefined => {
  if (permission === undefined) return undefined
  if (!isToolPermission(permission)) return { key: 'mcp.perm.badName' }
  if (!isStorableToolName(name)) return { key: 'mcp.perm.badName' }
  if (!Object.hasOwn(choices, name) && Object.keys(choices).length >= MCP_LIMITS.maxToolPermissions)
    return { key: 'mcp.perm.full', params: { max: MCP_LIMITS.maxToolPermissions } }
  return undefined
}

/**
 * Several tools' choices at once - a group's picker, or "All tools" (Settings → MCP servers) -, by
 * each tool's own name: `undefined` = "By mode".
 */
export type ToolPermissionChanges = ReadonlyMap<string, McpToolPermission | undefined>

/**
 * Why this batch of choices cannot be kept - the checks `toolPermissionProblem` applies to one
 * choice, applied to each of them (the name, the value) and to what the record would hold after
 * ALL of them (the cap) -, or `undefined`. A batch is kept or refused whole: never part of it.
 * Setting tools back to "By mode" is always possible.
 */
export const toolPermissionsProblem = (
  choices: Readonly<Record<string, McpToolPermission>>,
  changes: ToolPermissionChanges,
): McpProblem | undefined => {
  for (const [name, permission] of changes) {
    if (permission === undefined) continue
    if (!isToolPermission(permission) || !isStorableToolName(name))
      return { key: 'mcp.perm.batchBadName' }
  }
  const after = new Set(Object.keys(choices))
  for (const [name, permission] of changes) {
    if (permission === undefined) after.delete(name)
    else after.add(name)
  }
  if (after.size > MCP_LIMITS.maxToolPermissions)
    return {
      key: 'mcp.perm.batchFull',
      params: { max: MCP_LIMITS.maxToolPermissions, count: after.size },
    }
  return undefined
}

/**
 * The choices with the changes made: the others as they were, a choice set back to "By mode"
 * gone, a new one after them - each defined as data (a tool named `__proto__` is a key of its
 * own, never the prototype).
 */
export const withToolPermissions = (
  choices: Readonly<Record<string, McpToolPermission>>,
  changes: ToolPermissionChanges,
): Record<string, McpToolPermission> => {
  const next: Record<string, McpToolPermission> = {}
  const put = (name: string, value: McpToolPermission) =>
    Object.defineProperty(next, name, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    })
  for (const [name, value] of Object.entries(choices)) {
    if (!changes.has(name)) put(name, value)
    else {
      const changed = changes.get(name)
      if (changed) put(name, changed)
    }
  }
  for (const [name, value] of changes) if (value && !Object.hasOwn(choices, name)) put(name, value)
  return next
}

/**
 * The stored list, every field checked again: the list is read from `localStorage`, which any
 * script of the origin can write - a record whose address would not pass the form is dropped,
 * never connected to.
 */
export const parseRecords = (raw: string | null): McpServerRecord[] => {
  let list: unknown
  try {
    list = raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
  if (!Array.isArray(list)) return []
  const out: McpServerRecord[] = []
  const names = new Set<string>()
  const ids = new Set<string>()
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const r = item as Record<string, unknown>
    if (typeof r.id !== 'string' || !/^[a-zA-Z0-9-]{8,64}$/.test(r.id) || ids.has(r.id)) continue
    if (typeof r.name !== 'string' || !/^[a-zA-Z0-9_-]{1,24}$/.test(r.name) || names.has(r.name))
      continue
    if (typeof r.url !== 'string' || !isAuth(r.auth)) continue
    const checked = checkServerUrl(r.url)
    if ('problem' in checked || checked.url !== r.url) continue
    const headerNames =
      r.auth === 'headers' && Array.isArray(r.headerNames)
        ? r.headerNames.filter((n): n is string => typeof n === 'string' && isHeaderName(n))
        : []
    ids.add(r.id)
    names.add(r.name)
    out.push({
      id: r.id,
      name: r.name,
      url: r.url,
      auth: r.auth,
      headerNames: headerNames.slice(0, MCP_LIMITS.maxHeaders),
      enabled: r.enabled !== false,
      // Only a stored `true` turns it on: anything else (an older list, a stray value) is off.
      skills: r.skills === true,
      apps: r.apps === true,
      toolPermissions: parseToolPermissions(r.toolPermissions),
    })
    if (out.length >= MCP_LIMITS.maxServers) break
  }
  return out
}

/** What the form gives. */
export interface NewServerInput {
  name: string
  url: string
  auth: McpAuth
  headers: readonly HeaderInput[]
}

/** A new record (and its header values, for the vault), or why not. */
export const newServer = (
  input: NewServerInput,
  existing: readonly McpServerRecord[],
  id: string,
): { record: McpServerRecord; headers?: Record<string, string> } | { problem: McpProblem } => {
  if (existing.length >= MCP_LIMITS.maxServers) return { problem: { key: 'mcp.err.limit' } }
  const checked = checkServerUrl(input.url)
  if ('problem' in checked) return checked
  if (existing.some((r) => r.url === checked.url)) return { problem: { key: 'mcp.err.duplicate' } }
  if (!isAuth(input.auth)) return { problem: { key: 'mcp.err.url' } }
  let headers: Record<string, string> | undefined
  if (input.auth === 'headers') {
    const h = checkHeaders(input.headers)
    if ('problem' in h) return h
    headers = h.headers
  }
  const record: McpServerRecord = {
    id,
    name: serverNameOf(
      input.name,
      checked.url,
      existing.map((r) => r.name),
      true,
    ),
    url: checked.url,
    auth: input.auth,
    headerNames: headers ? Object.keys(headers) : [],
    enabled: true,
    skills: false,
    apps: false,
    toolPermissions: {},
  }
  return headers ? { record, headers } : { record }
}

/**
 * The app's one name to an MCP server: in `initialize` (clientInfo.name), in a dynamic
 * registration (client_name) and in `public/oauth/client.json` (a test holds the three equal).
 * The agent's own `clientName` (its OpenAI-compatible provider's name, its prompt-cache key) is
 * an id, not this, and stays `agent.dudko.dev/app`.
 */
export const MCP_CLIENT_NAME = 'Agent (agent.dudko.dev)'

/** The page the authorization server sends the person back to: the app itself, nothing after it. */
export const oauthRedirectUrl = (origin: string, base: string): string => `${origin}${base}`

/**
 * The app's OAuth client as a document (CIMD), where the page's address is in it: on
 * agent.dudko.dev the app signs in as `public/oauth/client.json` to a server that takes such
 * documents, and registers nothing; anywhere else (a preview, the tests) it registers itself.
 */
export const APP_ORIGIN = 'https://agent.dudko.dev'
export const APP_CLIENT_METADATA_URL = `${APP_ORIGIN}/app/oauth/client.json`
export const clientMetadataUrlFor = (origin: string, base: string): string | undefined =>
  origin === APP_ORIGIN && base === '/app/' ? APP_CLIENT_METADATA_URL : undefined

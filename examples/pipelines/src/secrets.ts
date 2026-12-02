// The executor's secrets store, and the one place a node uses a secret: the headers of an MCP
// server it mounts.
//
// STORE: Worker secrets named `PIPELINE_SECRET_<NAME>` (`wrangler secret put
// PIPELINE_SECRET_DOCS_KEY`; `.dev.vars` locally). A secret's VALUE never crosses the API - there
// is no route that writes or reads one; the API and Studio see the NAMES only
// (`/v1/capabilities`'s `secrets`). A name is the format's `SECRET_NAME`; an empty value is no secret.
//
// USE: a node's `settings.mcpHeaders` - `{ "<server>": { "<Header-Name>": { "$secret": "NAME" } } }`.
// At run time each becomes a request header of that server's connection, for that node's agent
// only. The rules (each refused at the run's start, by name - never a value):
// - only `{ "$secret": NAME }` values (a plain header belongs in MCP_SERVERS, with the server);
// - the server is one the node mounts (`mcpServers`, or a tool `<server>__<tool>`) and the
//   executor has;
// - NAME is in the node's `secrets` (what a node may use is listed where a reviewer sees it) and in
//   the store;
// - a header name is a plain token, not one the transport owns (`host`, `content-*`, `accept`,
//   `mcp-*`, `connection`, `transfer-encoding`, ...);
// - the secret is bound to that server (`PIPELINE_SECRETS_SCOPE`), and the server is https (or
//   http on this machine);
// - a value is visible ASCII, spaces and tabs (no line break: header injection);
// - one header once per server, case-insensitively; it REPLACES the server's own of that name;
// - a `$secret` anywhere else in a node's settings is refused (`strayingSecrets`).
// The values are not logged, not in an event, a snapshot or the run's record: they are in the
// node's agent config only, which is built for each visit and never stored.
import {
  documentToDefinition,
  SECRET_NAME,
  type PipelineDocument,
} from '@dudko.dev/agent-web-ui/pipeline-format'

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

export const SECRET_ENV_PREFIX = 'PIPELINE_SECRET_'
export const MCP_HEADERS_KEY = 'mcpHeaders'

/** Which MCP servers each secret may be sent to: `{ "DOCS_KEY": ["docs"] }` (a plain var). */
export const SECRET_SCOPE_ENV = 'PIPELINE_SECRETS_SCOPE'

export interface ISecretStore {
  /** The names held (sorted). */
  names: string[]
  get: (name: string) => string | undefined
  /** The servers a secret may go to (none: it goes nowhere). */
  servers: (name: string) => readonly string[]
}

const parseScope = (raw: unknown): Map<string, string[]> => {
  const out = new Map<string, string[]>()
  if (typeof raw !== 'string' || !raw.trim()) return out
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return out // unreadable: no secret goes anywhere
  }
  if (!isRecord(parsed)) return out
  for (const [name, list] of Object.entries(parsed)) {
    if (SECRET_NAME.test(name) && Array.isArray(list))
      out.set(
        name,
        list.filter((s): s is string => typeof s === 'string'),
      )
  }
  return out
}

/**
 * The store from the Worker's env: `PIPELINE_SECRET_<NAME>` strings that are not empty, each
 * bound to the servers `PIPELINE_SECRETS_SCOPE` names for it - a secret meant for one server is
 * never sent to another a definition names.
 */
export const secretStoreOf = (env: object): ISecretStore => {
  const values = new Map<string, string>()
  const vars = env as Record<string, unknown>
  for (const [key, value] of Object.entries(vars)) {
    if (!key.startsWith(SECRET_ENV_PREFIX) || typeof value !== 'string' || !value) continue
    const name = key.slice(SECRET_ENV_PREFIX.length)
    if (SECRET_NAME.test(name)) values.set(name, value)
  }
  const scope = parseScope(vars[SECRET_SCOPE_ENV])
  return {
    names: [...values.keys()].sort(),
    get: (name) => values.get(name),
    servers: (name) => scope.get(name) ?? [],
  }
}

const HEADER_NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/
/** A header value: visible ASCII, spaces and tabs (no line break, no control, nothing over 0x7e). */
const HEADER_VALUE = /^[\x20-\x7e\t]+$/

/** A secret travels only over https, or http to this machine. */
export const isSafeTransport = (url: string): boolean => {
  try {
    const u = new URL(url)
    if (u.protocol === 'https:') return true
    return u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
  } catch {
    return false
  }
}
const OWNED_HEADERS = new Set([
  'host',
  'accept',
  'accept-encoding',
  'connection',
  'content-length',
  'content-type',
  'content-encoding',
  'transfer-encoding',
  'te',
  'trailer',
  'upgrade',
  'cookie',
  'last-event-id',
  'origin',
  'referer',
])

export const isAllowedHeaderName = (name: string): boolean => {
  if (!HEADER_NAME.test(name)) return false
  const lower = name.toLowerCase()
  return !OWNED_HEADERS.has(lower) && !lower.startsWith('mcp-') && !lower.startsWith('content-')
}

interface INodeLike {
  id: string
  mcpServers?: string[]
  tools?: string[]
  secrets?: string[]
  settings?: Record<string, unknown>
}

/** The servers a node mounts: whole ones and those of its `<server>__<tool>` tools. */
const mountedServers = (node: INodeLike): Set<string> => {
  const out = new Set(node.mcpServers ?? [])
  for (const t of node.tools ?? []) {
    const at = t.indexOf('__')
    if (at > 0) out.add(t.slice(0, at))
  }
  return out
}

export interface INodeHeaders {
  /** server -> header -> value (the secret's). */
  headers: Record<string, Record<string, string>>
  /** What is wrong, by name only. */
  problems: string[]
}

/** A node's `settings.mcpHeaders` resolved against the store, or what is wrong with it. */
export const nodeMcpHeaders = (
  node: INodeLike,
  store: ISecretStore,
  /** The executor's MCP servers: name -> URL. */
  servers: Readonly<Record<string, string>>,
): INodeHeaders => {
  const headers: Record<string, Record<string, string>> = {}
  const problems: string[] = []
  const raw = node.settings?.[MCP_HEADERS_KEY]
  if (raw === undefined) return { headers, problems }
  const at = `node "${node.id}": settings.${MCP_HEADERS_KEY}`
  if (!isRecord(raw)) return { headers, problems: [`${at} must be an object of servers`] }
  const mounted = mountedServers(node)
  const allowed = new Set(node.secrets ?? [])
  for (const [server, list] of Object.entries(raw)) {
    const url = servers[server]
    if (url === undefined) {
      problems.push(`${at}: "${server}" is not an MCP server of this executor`)
      continue
    }
    if (!mounted.has(server)) {
      problems.push(`${at}: the node does not mount "${server}"`)
      continue
    }
    if (!isRecord(list)) {
      problems.push(`${at}.${server} must be an object of headers`)
      continue
    }
    if (!isSafeTransport(url)) {
      problems.push(
        `${at}: "${server}" is not https (or http on this machine): no secret goes to it`,
      )
      continue
    }
    const seen = new Set<string>()
    for (const [header, ref] of Object.entries(list)) {
      const where = `${at}.${server}.${header}`
      if (!isAllowedHeaderName(header)) {
        problems.push(`${where}: not a header a node may set`)
        continue
      }
      if (seen.has(header.toLowerCase())) {
        problems.push(`${where}: the same header twice (names are case-insensitive)`)
        continue
      }
      seen.add(header.toLowerCase())
      const name =
        isRecord(ref) && Object.keys(ref).length === 1 && typeof ref.$secret === 'string'
          ? ref.$secret
          : undefined
      if (name === undefined) {
        problems.push(`${where}: only { "$secret": "NAME" } (a plain header goes in MCP_SERVERS)`)
        continue
      }
      if (!allowed.has(name)) {
        problems.push(`${where}: secret "${name}" is not in the node's secrets`)
        continue
      }
      const value = store.get(name)
      if (value === undefined) {
        problems.push(`${where}: secret "${name}" is not in this executor's store`)
        continue
      }
      if (!store.servers(name).includes(server)) {
        problems.push(`${where}: secret "${name}" may not go to "${server}" (${SECRET_SCOPE_ENV})`)
        continue
      }
      if (!HEADER_VALUE.test(value)) {
        problems.push(
          `${where}: secret "${name}" is not a header value (visible ASCII, spaces and tabs only)`,
        )
        continue
      }
      ;(headers[server] ??= {})[header] = value
    }
  }
  return { headers, problems }
}

type FetchLike = (url: string | URL, init?: RequestInit) => Promise<Response>

/**
 * A fetch that follows no redirect: a server given a secret header must not pass it on to a host
 * it names (`redirect: 'error'` is not in workerd, so `manual` and a 3xx refused here).
 */
export const noRedirectFetch =
  (base?: FetchLike): FetchLike =>
  async (url, init) => {
    const res = await (base ?? ((u, i) => fetch(u, i)))(url, { ...init, redirect: 'manual' })
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => {})
      throw new Error(
        `an MCP server given a secret header answered a redirect (${res.status}): not followed`,
      )
    }
    return res
  }

/**
 * The node's MCP servers with its secret headers added (the server's own headers kept), each such
 * server with a fetch that follows no redirect (`noRedirectFetch`).
 */
export const withMcpHeaders = <C extends { mcpServers?: Record<string, unknown> }>(
  config: C,
  headers: Record<string, Record<string, string>>,
): C => {
  if (!Object.keys(headers).length || !config.mcpServers) return config
  const servers: Record<string, unknown> = { ...config.mcpServers }
  for (const [server, add] of Object.entries(headers)) {
    const own = servers[server]
    if (!isRecord(own) || typeof own.url !== 'string') continue
    // The node's header REPLACES the server's own of the same name, whatever its case (two
    // spellings would be sent as one header, joined: the operator's value and the secret).
    const replaced = new Set(Object.keys(add).map((h) => h.toLowerCase()))
    const kept = Object.entries(
      isRecord(own.headers) ? (own.headers as Record<string, string>) : {},
    ).filter(([h]) => !replaced.has(h.toLowerCase()))
    servers[server] = {
      ...own,
      headers: { ...Object.fromEntries(kept), ...add },
      fetch: noRedirectFetch(
        typeof own.fetch === 'function' ? (own.fetch as FetchLike) : undefined,
      ),
    }
  }
  return { ...config, mcpServers: servers }
}

/**
 * The definition a run stores and its visits read: the engine's (`documentToDefinition`), with each
 * node's `secrets` - the list `settings.mcpHeaders` is checked against at every visit - kept on it
 * (the engine's node has no such field and the converter leaves it out; the engine ignores it).
 */
export const runDefinitionOf = (doc: PipelineDocument): ReturnType<typeof documentToDefinition> => {
  const def = documentToDefinition(doc)
  const secrets = new Map(doc.nodes.map((n) => [n.id, n.secrets]))
  return {
    ...def,
    nodes: def.nodes.map((n) => {
      const list = secrets.get(n.id)
      return list?.length ? { ...n, secrets: [...list] } : n
    }),
  }
}

/** `{ "$secret": … }` anywhere in a node's settings but `mcpHeaders`: a use this executor has not. */
export const strayingSecrets = (settings: Record<string, unknown> | undefined): string[] => {
  const out: string[] = []
  const walk = (v: unknown, path: string, depth: number): void => {
    if (depth > 16) {
      // Deeper than any setting goes: not walked, so not cleared either - named as a problem.
      if (Array.isArray(v) || isRecord(v)) out.push(`${path} (nested too deep to check)`)
      return
    }
    if (Array.isArray(v)) return v.forEach((x, i) => walk(x, `${path}/${i}`, depth + 1))
    if (!isRecord(v)) return
    if (typeof v.$secret === 'string') return void out.push(path)
    for (const [k, x] of Object.entries(v)) walk(x, `${path}/${k}`, depth + 1)
  }
  for (const [k, v] of Object.entries(settings ?? {}))
    if (k !== MCP_HEADERS_KEY) walk(v, `settings/${k}`, 0)
  return out
}

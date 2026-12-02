// The person's MCP servers (`dudkoAgent.mcp.servers`, a USER setting only - a workspace's
// `.vscode/settings.json` can neither add a server nor change one): read and checked here, and
// turned into the core's `mcpServers` - for a server the person allowed, in a trusted workspace.
// No `vscode` here: tested in Node (`tests/mcp-config.test.ts`).
//
// A SECURITY BOUNDARY. A stdio server is a program run on this machine with the person's rights;
// an HTTP server receives what the model sends it. So:
// - nothing in an untrusted workspace (the runner never asks for them there);
// - each server is asked about ONCE for what it is (`fingerprintOf`: the command, its arguments,
//   its environment's names and values, its folder - or the URL): a changed definition is a new
//   server and is asked again; a refusal is remembered too;
// - an HTTP server: `https://` (or `http://` on this machine); no credentials in the URL; OAuth when
//   `oauth: true` (tokens in SecretStorage);
// - a server's tools are the core's MCP tools: not read-only, so every call is asked in the chat.
import { createHash } from 'node:crypto'
import path from 'node:path'

export const MCP_LIMITS = {
  servers: 20,
  nameChars: 40,
  commandChars: 1000,
  args: 64,
  argChars: 4000,
  envVars: 32,
  envChars: 4000,
  urlChars: 2048,
} as const

const NAME = /^[A-Za-z0-9_-]{1,40}$/
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

export interface McpStdioServer {
  name: string
  kind: 'stdio'
  enabled: boolean
  command: string
  args: string[]
  env: Record<string, string>
  cwd?: string
}
export interface McpHttpServer {
  name: string
  kind: 'http'
  enabled: boolean
  url: string
  oauth: boolean
}
export type McpServer = McpStdioServer | McpHttpServer

export interface ReadServers {
  servers: McpServer[]
  /** What was left out, and why (shown in the panel and the report). */
  skipped: string[]
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const plain = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v.length <= max && !/[\0\r\n]/.test(v) ? v : undefined

/** An HTTP server's URL: https, or http on this machine; no credentials. */
export const checkMcpUrl = (raw: unknown): string | undefined => {
  const value = plain(raw, MCP_LIMITS.urlChars)?.trim()
  if (!value) return undefined
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return undefined
  }
  if (url.username || url.password) return undefined
  if (url.protocol === 'https:') return url.toString()
  if (url.protocol === 'http:' && LOOPBACK.has(url.hostname)) return url.toString()
  return undefined
}

/** The setting's value → the servers, each checked; anything out of shape skipped, said why. */
export const readMcpServers = (raw: unknown): ReadServers => {
  const out: ReadServers = { servers: [], skipped: [] }
  if (raw === undefined || raw === null) return out
  if (!isRecord(raw)) {
    out.skipped.push('dudkoAgent.mcp.servers is not an object of servers')
    return out
  }
  for (const [name, def] of Object.entries(raw)) {
    if (out.servers.length >= MCP_LIMITS.servers) {
      out.skipped.push(`${name}: over the limit of ${MCP_LIMITS.servers} servers`)
      continue
    }
    if (!NAME.test(name)) {
      out.skipped.push(`${name.slice(0, 60)}: a name is letters, digits, "-" and "_"`)
      continue
    }
    if (!isRecord(def)) {
      out.skipped.push(`${name}: not a server definition`)
      continue
    }
    const enabled = def.enabled !== false
    if (def.url !== undefined || def.type === 'http') {
      const url = checkMcpUrl(def.url)
      if (!url) {
        out.skipped.push(
          `${name}: the URL must be https:// (or http://localhost), without credentials`,
        )
        continue
      }
      if (def.headers !== undefined) {
        out.skipped.push(
          `${name}: "headers" are not read from settings (a secret does not belong there) - use "oauth": true`,
        )
        continue
      }
      out.servers.push({ name, kind: 'http', enabled, url, oauth: def.oauth === true })
      continue
    }
    const command = plain(def.command, MCP_LIMITS.commandChars)?.trim()
    if (!command) {
      out.skipped.push(`${name}: needs "command" (a program to run) or "url"`)
      continue
    }
    const args: string[] = []
    if (def.args !== undefined) {
      if (!Array.isArray(def.args) || def.args.length > MCP_LIMITS.args) {
        out.skipped.push(`${name}: "args" must be a list of at most ${MCP_LIMITS.args} strings`)
        continue
      }
      const bad = def.args.some((a) => plain(a, MCP_LIMITS.argChars) === undefined)
      if (bad) {
        out.skipped.push(`${name}: every argument must be one line of text`)
        continue
      }
      args.push(...(def.args as string[]))
    }
    const env: Record<string, string> = {}
    if (def.env !== undefined) {
      if (!isRecord(def.env) || Object.keys(def.env).length > MCP_LIMITS.envVars) {
        out.skipped.push(
          `${name}: "env" must be an object of at most ${MCP_LIMITS.envVars} variables`,
        )
        continue
      }
      let bad = false
      for (const [k, v] of Object.entries(def.env)) {
        const value = plain(v, MCP_LIMITS.envChars)
        if (!ENV_NAME.test(k) || value === undefined) bad = true
        else env[k] = value
      }
      if (bad) {
        out.skipped.push(`${name}: an "env" variable is not NAME: "one line of text"`)
        continue
      }
    }
    let cwd: string | undefined
    if (def.cwd !== undefined) {
      const c = plain(def.cwd, MCP_LIMITS.commandChars)
      if (!c || !path.isAbsolute(c)) {
        out.skipped.push(`${name}: "cwd" must be an absolute path`)
        continue
      }
      cwd = c
    }
    out.servers.push({
      name,
      kind: 'stdio',
      enabled,
      command,
      args,
      env,
      ...(cwd ? { cwd } : {}),
    })
  }
  return out
}

/**
 * What the person is asked about: everything that decides what runs or where data goes. Any
 * change to it is a new server (asked again). The values of `env` count too (a changed token
 * points the server elsewhere); the hash keeps them out of the stored answers.
 */
export const fingerprintOf = (s: McpServer): string => {
  const what =
    s.kind === 'http'
      ? ['http', s.url, s.oauth ? 'oauth' : '']
      : [
          'stdio',
          s.command,
          ...s.args,
          '\0env',
          ...Object.entries(s.env)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, v]) => `${k}=${v}`),
          '\0cwd',
          s.cwd ?? '',
        ]
  return createHash('sha256')
    .update(`${s.name}\0${what.join('\0')}`)
    .digest('hex')
}

/** How the consent question shows a server (the command as it runs, or the URL). */
export const describeServer = (s: McpServer): string =>
  s.kind === 'http'
    ? `${s.url}${s.oauth ? ' (signs in with OAuth)' : ''}`
    : [s.command, ...s.args.map((a) => (/\s|^$/.test(a) ? JSON.stringify(a) : a))].join(' ') +
      (Object.keys(s.env).length ? `  (env: ${Object.keys(s.env).join(', ')})` : '') +
      (s.cwd ? `  (in ${s.cwd})` : '')

/** The person's answers, by fingerprint. */
export type McpConsent = Record<string, 'allowed' | 'refused'>

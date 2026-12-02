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
//   `oauth: true` (tokens in SecretStorage); Streamable HTTP, or the old HTTP+SSE (`type: "sse"`);
//   headers in the setting only as `${env:NAME}` references (no secret in settings.json);
// - the PROJECT's servers (`.mcp.json` - Claude Code's format - and `.vscode/mcp.json` - VS Code's,
//   with its `inputs`): read as configuration only, every one OFF until the person switches it on
//   in the panel (and is shown what it runs); a changed definition is off again. Variables
//   (`${env:X}`, `${X}`, `${X:-default}`, `${workspaceFolder}`, `${userHome}`, `${input:id}`) are
//   expanded only when it starts (only a project's: the person's setting expands a header's
//   `${env:NAME}` and nothing else), and the URL is checked again after that; a project's server
//   is reached (variables, a connection, a sign-in) only in a trusted workspace, switched on and
//   allowed (`mayReachMcpServer`); its `${input:id}` values are kept per server (`mcpInputKey`);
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
  headers: 32,
  headerChars: 4000,
  inputs: 32,
  projectFileBytes: 256 * 1024,
} as const

const NAME = /^[A-Za-z0-9_-]{1,40}$/
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])
const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/
const INPUT_ID = /^[A-Za-z0-9_.-]{1,64}$/

/** Where a project's server was read from (absent: the person's own setting). */
export interface McpProjectOrigin {
  /** The file, as an absolute path. */
  file: string
  /** The workspace folder it belongs to (`${workspaceFolder}`, a relative `cwd`). */
  folder: string
}

/** A `promptString` input of `.vscode/mcp.json`: asked once, kept in SecretStorage. */
export interface McpInput {
  id: string
  description: string
  password: boolean
}

export interface McpStdioServer {
  name: string
  kind: 'stdio'
  enabled: boolean
  command: string
  args: string[]
  env: Record<string, string>
  cwd?: string
  project?: McpProjectOrigin
  /** The inputs its definition names (`${input:id}`), as its file declares them. */
  inputs?: McpInput[]
}
export interface McpHttpServer {
  name: string
  kind: 'http'
  enabled: boolean
  url: string
  oauth: boolean
  /** The deprecated HTTP+SSE transport (absent: Streamable HTTP). */
  transport?: 'sse'
  /** As written (variables not expanded yet). */
  headers?: Record<string, string>
  project?: McpProjectOrigin
  inputs?: McpInput[]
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

type Source = { project?: McpProjectOrigin; inputs?: Record<string, McpInput> }

const VARIABLE = /\$\{([^}]*)\}/g
const hasVariable = (v: string): boolean => /\$\{[^}]*\}/.test(v)
const inputIdsIn = (values: string[]): string[] => {
  const ids = new Set<string>()
  for (const v of values) {
    for (const m of v.matchAll(VARIABLE)) {
      const inner = m[1]!
      if (inner.startsWith('input:')) ids.add(inner.slice(6))
    }
  }
  return [...ids]
}

/**
 * A URL as written: checked now when it has no variable; with one, the scheme and the host must be
 * written out (https, or http on this machine) - a variable may fill a path, never decide where the
 * request goes - and it is checked again once expanded.
 */
const checkWrittenUrl = (raw: unknown): string | undefined => {
  const value = plain(raw, MCP_LIMITS.urlChars)?.trim()
  if (!value) return undefined
  if (!hasVariable(value)) return checkMcpUrl(value)
  const m = /^(https?):\/\/([^/?#$]+)(?=[/?#]|$)/.exec(value)
  if (!m) return undefined
  const probe = checkMcpUrl(`${m[1]}://${m[2]}/`)
  return probe ? value : undefined
}

/** One server's definition → the server, or why not (the reason is said in the panel). */
const readOne = (name: string, def: unknown, src: Source): McpServer | string => {
  if (!NAME.test(name)) return `${name.slice(0, 60)}: a name is letters, digits, "-" and "_"`
  if (!isRecord(def)) return `${name}: not a server definition`
  // Only the person's own setting may say "enabled": a project's server is off until switched on.
  const enabled = src.project ? false : def.enabled !== false
  const type = typeof def.type === 'string' ? def.type : undefined
  const httpType =
    type === 'http' || type === 'streamable-http' || type === 'streamableHttp' || type === 'sse'
  if (type !== undefined && type !== 'stdio' && !httpType) {
    return `${name}: "type" must be "stdio", "http" or "sse"`
  }
  const inputs = (values: string[]): McpInput[] | string => {
    const out: McpInput[] = []
    for (const id of inputIdsIn(values)) {
      const declared = src.inputs?.[id]
      if (!declared) return `${name}: \${input:${id}} is not one of its file's "inputs"`
      out.push(declared)
    }
    return out
  }
  if (def.url !== undefined || httpType) {
    const url = checkWrittenUrl(def.url)
    if (!url) {
      return `${name}: the URL must be https:// (or http://localhost), without credentials`
    }
    let headers: Record<string, string> | undefined
    if (def.headers !== undefined) {
      if (!isRecord(def.headers) || Object.keys(def.headers).length > MCP_LIMITS.headers) {
        return `${name}: "headers" must be an object of at most ${MCP_LIMITS.headers} headers`
      }
      headers = {}
      for (const [k, v] of Object.entries(def.headers)) {
        const value = plain(v, MCP_LIMITS.headerChars)
        if (!HEADER_NAME.test(k) || value === undefined) {
          return `${name}: a header is not NAME: "one line of text"`
        }
        // settings.json is synced and shown: a secret does not belong there, a reference does.
        if (!src.project && !/\$\{env:[A-Za-z_][A-Za-z0-9_]*\}/.test(value)) {
          return `${name}: a header in settings must take its secret from the environment - "${k}": "Bearer \${env:MY_TOKEN}" - or use "oauth": true`
        }
        headers[k] = value
      }
    }
    const named = inputs([url, ...Object.values(headers ?? {})])
    if (typeof named === 'string') return named
    const hasAuthorization = Object.keys(headers ?? {}).some(
      (k) => k.toLowerCase() === 'authorization',
    )
    return {
      name,
      kind: 'http',
      enabled,
      url,
      // A project's file has no OAuth switch (Claude Code and VS Code sign in when the server
      // asks): without an Authorization header of its own, it may sign in.
      oauth: src.project ? !hasAuthorization : def.oauth === true,
      ...(type === 'sse' ? { transport: 'sse' as const } : {}),
      ...(headers && Object.keys(headers).length ? { headers } : {}),
      ...(src.project ? { project: src.project } : {}),
      ...(named.length ? { inputs: named } : {}),
    }
  }
  const command = plain(def.command, MCP_LIMITS.commandChars)?.trim()
  if (!command) return `${name}: needs "command" (a program to run) or "url"`
  const args: string[] = []
  if (def.args !== undefined) {
    if (!Array.isArray(def.args) || def.args.length > MCP_LIMITS.args) {
      return `${name}: "args" must be a list of at most ${MCP_LIMITS.args} strings`
    }
    if (def.args.some((a) => plain(a, MCP_LIMITS.argChars) === undefined)) {
      return `${name}: every argument must be one line of text`
    }
    args.push(...(def.args as string[]))
  }
  const env: Record<string, string> = {}
  if (def.env !== undefined) {
    if (!isRecord(def.env) || Object.keys(def.env).length > MCP_LIMITS.envVars) {
      return `${name}: "env" must be an object of at most ${MCP_LIMITS.envVars} variables`
    }
    for (const [k, v] of Object.entries(def.env)) {
      const value = plain(v, MCP_LIMITS.envChars)
      if (!ENV_NAME.test(k) || value === undefined) {
        return `${name}: an "env" variable is not NAME: "one line of text"`
      }
      env[k] = value
    }
  }
  if (def.envFile !== undefined)
    return `${name}: "envFile" is not read - put the variables in "env"`
  let cwd: string | undefined
  if (def.cwd !== undefined) {
    const c = plain(def.cwd, MCP_LIMITS.commandChars)
    // A project's server may name its folder relative to the workspace folder (or by a variable).
    if (!c || (!path.isAbsolute(c) && !src.project)) {
      return `${name}: "cwd" must be an absolute path`
    }
    cwd = c
  }
  const named = inputs([command, ...args, ...Object.values(env), cwd ?? ''])
  if (typeof named === 'string') return named
  return {
    name,
    kind: 'stdio',
    enabled,
    command,
    args,
    env,
    ...(cwd ? { cwd } : {}),
    ...(src.project ? { project: src.project } : {}),
    ...(named.length ? { inputs: named } : {}),
  } satisfies McpStdioServer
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
    const one = readOne(name, def, {})
    if (typeof one === 'string') out.skipped.push(one)
    else out.servers.push(one)
  }
  return out
}

/** JSON with comments and trailing commas (`.vscode/mcp.json` is JSONC), parsed - or undefined. */
export const parseJsonc = (text: string): unknown => {
  let out = ''
  let i = 0
  while (i < text.length) {
    const c = text[i]!
    if (c === '"') {
      let j = i + 1
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1
      out += text.slice(i, j + 1)
      i = j + 1
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end < 0 ? text.length : end + 2
    } else {
      out += c
      i++
    }
  }
  try {
    return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'))
  } catch {
    return undefined
  }
}

/** A project's MCP file as read: `.mcp.json` (`mcpServers`) or `.vscode/mcp.json` (`servers`). */
export interface McpProjectFile {
  file: string
  folder: string
  text: string
  /** `claude`: `.mcp.json` (`mcpServers`); `vscode`: `.vscode/mcp.json` (`servers`, `inputs`). */
  kind: 'claude' | 'vscode'
}

/**
 * The project's servers - every one OFF (`enabled: false`): the panel switches them on. A name the
 * person's setting already has, or an earlier file had, is left out and said; so is anything out
 * of shape.
 */
export const readProjectMcpServers = (
  files: McpProjectFile[],
  taken: ReadonlySet<string> = new Set(),
): ReadServers => {
  const out: ReadServers = { servers: [], skipped: [] }
  const seen = new Map<string, string>()
  for (const f of files) {
    const label = path.relative(f.folder, f.file) || f.file
    if (Buffer.byteLength(f.text) > MCP_LIMITS.projectFileBytes) {
      out.skipped.push(`${label}: larger than ${MCP_LIMITS.projectFileBytes / 1024} KB, not read`)
      continue
    }
    const doc = parseJsonc(f.text)
    const list = isRecord(doc) ? doc[f.kind === 'claude' ? 'mcpServers' : 'servers'] : undefined
    if (!isRecord(list)) {
      out.skipped.push(
        `${label}: not read - it needs an object "${f.kind === 'claude' ? 'mcpServers' : 'servers'}"`,
      )
      continue
    }
    const inputs: Record<string, McpInput> = {}
    if (f.kind === 'vscode' && Array.isArray(isRecord(doc) ? doc.inputs : undefined)) {
      for (const raw of ((doc as Record<string, unknown>).inputs as unknown[]).slice(
        0,
        MCP_LIMITS.inputs,
      )) {
        if (!isRecord(raw) || raw.type !== 'promptString') continue
        const id = typeof raw.id === 'string' && INPUT_ID.test(raw.id) ? raw.id : undefined
        if (!id) continue
        inputs[id] = {
          id,
          description: plain(raw.description, 300) ?? id,
          password: raw.password === true,
        }
      }
    }
    for (const [name, def] of Object.entries(list)) {
      if (out.servers.length >= MCP_LIMITS.servers) {
        out.skipped.push(`${label} ${name}: over the limit of ${MCP_LIMITS.servers} servers`)
        continue
      }
      if (taken.has(name)) {
        out.skipped.push(
          `${label} ${name}: your settings have a server of that name - yours is used`,
        )
        continue
      }
      const before = seen.get(name)
      if (before) {
        out.skipped.push(`${label} ${name}: ${before} already has a server of that name`)
        continue
      }
      const one = readOne(name, def, { project: { file: f.file, folder: f.folder }, inputs })
      if (typeof one === 'string') {
        out.skipped.push(`${label} ${one}`)
        continue
      }
      seen.set(name, label)
      out.servers.push(one)
    }
  }
  return out
}

/** What the variables are filled from when a server starts. */
export interface McpVariables {
  env: Readonly<Record<string, string | undefined>>
  userHome?: string
  /** The values of the `${input:id}` the person gave (SecretStorage). */
  inputs?: Readonly<Record<string, string | undefined>>
}

/** A value with its variables filled in, or what is missing. */
export const expandMcpValue = (
  value: string,
  vars: McpVariables,
  folder?: string,
): { value: string; missing: string[] } => {
  const missing: string[] = []
  const out = value.replace(VARIABLE, (whole, inner: string) => {
    let got: string | undefined
    if (inner === 'workspaceFolder') got = folder
    else if (inner === 'userHome') got = vars.userHome
    else if (inner.startsWith('env:')) got = vars.env[inner.slice(4)]
    else if (inner.startsWith('input:')) got = vars.inputs?.[inner.slice(6)]
    else {
      const m = /^([A-Za-z_][A-Za-z0-9_]*)(?::-(.*))?$/s.exec(inner)
      if (m) got = vars.env[m[1]!] ?? m[2]
    }
    if (got === undefined) {
      missing.push(whole)
      return whole
    }
    return got
  })
  if (/[\0\r\n]/.test(out)) missing.push('a value with a line break')
  return { value: out, missing }
}

/**
 * A server ready to start: every variable filled in, the URL checked again, a project's relative
 * `cwd` resolved against its folder - or why it cannot start (said in the panel, never sent).
 */
export const resolveMcpServer = (
  s: McpServer,
  vars: McpVariables,
): { server: McpServer } | { problem: string } => {
  // The person's own setting: only what its README documents - a header's `${env:NAME}`. Its
  // command, arguments, env and URL are taken as written (a literal `${foo}` stays literal).
  if (!s.project) {
    if (s.kind !== 'http' || !s.headers) return { server: s }
    const missing: string[] = []
    const headers = Object.fromEntries(
      Object.entries(s.headers).map(([k, v]) => [
        k,
        v.replace(/\$\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, (whole, n: string) => {
          const got = vars.env[n]
          if (got === undefined) missing.push(whole)
          return got ?? whole
        }),
      ]),
    )
    if (Object.values(headers).some((v) => /[\0\r\n]/.test(v))) {
      missing.push('a value with a line break')
    }
    if (missing.length) return { problem: `needs ${[...new Set(missing)].join(', ')}` }
    return { server: { ...s, headers } }
  }
  const folder = s.project.folder
  const missing: string[] = []
  const x = (v: string): string => {
    const r = expandMcpValue(v, vars, folder)
    missing.push(...r.missing)
    return r.value
  }
  if (s.kind === 'http') {
    const url = x(s.url)
    const headers = s.headers
      ? Object.fromEntries(Object.entries(s.headers).map(([k, v]) => [k, x(v)]))
      : undefined
    if (missing.length) return { problem: `needs ${[...new Set(missing)].join(', ')}` }
    const checked = checkMcpUrl(url)
    if (!checked) return { problem: 'its URL, filled in, is not https:// (or http://localhost)' }
    return { server: { ...s, url: checked, ...(headers ? { headers } : {}) } }
  }
  const command = x(s.command)
  const args = s.args.map(x)
  const env = Object.fromEntries(Object.entries(s.env).map(([k, v]) => [k, x(v)]))
  let cwd = s.cwd !== undefined ? x(s.cwd) : folder
  if (missing.length) return { problem: `needs ${[...new Set(missing)].join(', ')}` }
  if (cwd !== undefined && !path.isAbsolute(cwd)) {
    if (!folder) return { problem: '"cwd" must be an absolute path' }
    cwd = path.resolve(folder, cwd)
  }
  return { server: { ...s, command, args, env, ...(cwd ? { cwd } : {}) } }
}

/**
 * What the person is asked about: everything that decides what runs or where data goes. Any
 * change to it is a new server (asked again). The values of `env` count too (a changed token
 * points the server elsewhere); the hash keeps them out of the stored answers.
 */
export const fingerprintOf = (s: McpServer): string => {
  const what =
    s.kind === 'http'
      ? [
          'http',
          s.url,
          s.oauth ? 'oauth' : '',
          // Only when present, so a server of the setting keeps the answer it was given before.
          ...(s.transport ? ['\0transport', s.transport] : []),
          ...(s.headers
            ? [
                '\0headers',
                ...Object.entries(s.headers)
                  .sort(([a], [b]) => a.localeCompare(b))
                  .map(([k, v]) => `${k}=${v}`),
              ]
            : []),
        ]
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
  if (s.project) what.push('\0project', s.project.file)
  return createHash('sha256')
    .update(`${s.name}\0${what.join('\0')}`)
    .digest('hex')
}

const AUTH_SCHEME = /^(Bearer|Basic|Token|Digest|ApiKey|Api-Key)(\s+)/i
/**
 * A header's or an env variable's value as written, its literal text masked: a variable stays
 * readable (`${env:OPENAI_API_KEY}`: the person sees WHAT is sent), a literal does not (it may be a
 * secret - `Bearer ••••`), an auth scheme's word kept.
 */
export const maskMcpValue = (value: string): string => {
  let rest = value
  let out = ''
  const scheme = AUTH_SCHEME.exec(rest)
  if (scheme) {
    out = scheme[0]
    rest = rest.slice(scheme[0].length)
  }
  let last = 0
  const literal = (t: string) => t.replace(/\S+/g, '••••')
  for (const m of rest.matchAll(VARIABLE)) {
    out += literal(rest.slice(last, m.index)) + m[0]
    last = m.index! + m[0].length
  }
  return out + literal(rest.slice(last))
}

/** Every `${…}` its definition reads (the environment, inputs, folders), in order, once each. */
export const variablesOf = (s: McpServer): string[] => {
  const values =
    s.kind === 'http'
      ? [s.url, ...Object.values(s.headers ?? {})]
      : [s.command, ...s.args, ...Object.values(s.env), s.cwd ?? '']
  const seen = new Set<string>()
  for (const v of values) for (const m of v.matchAll(VARIABLE)) seen.add(m[0])
  return [...seen]
}

/**
 * How the consent question shows a server: the command as it runs, or the URL; each header and
 * env variable with its value as written (literals masked); every variable it reads.
 */
export const describeServer = (s: McpServer): string => {
  const reads = variablesOf(s)
  const tail = reads.length ? `  (reads ${reads.join(', ')})` : ''
  const pairs = (r: Record<string, string>, sep: string) =>
    Object.entries(r)
      .map(([k, v]) => `${k}${sep}${maskMcpValue(v)}`)
      .join('; ')
  return s.kind === 'http'
    ? `${s.url}${s.transport === 'sse' ? ' (HTTP+SSE)' : ''}${
        s.headers ? `  (headers: ${pairs(s.headers, ': ')})` : ''
      }${s.oauth ? (s.project ? ' (signs in with OAuth if it asks)' : ' (signs in with OAuth)') : ''}${tail}`
    : [s.command, ...s.args.map((a) => (/\s|^$/.test(a) ? JSON.stringify(a) : a))].join(' ') +
        (Object.keys(s.env).length ? `  (env: ${pairs(s.env, '=')})` : '') +
        (s.cwd ? `  (in ${s.cwd})` : '') +
        tail
}

/** The file a project's server was read from, relative to its folder (absent: the settings). */
export const originOf = (s: McpServer): string | undefined =>
  s.project ? path.relative(s.project.folder, s.project.file) || s.project.file : undefined

/** The modal before a server first starts (or is connected to): what, from where, the button. */
export const consentQuestion = (
  s: McpServer,
  project: 'start' | 'switch-on' = 'start',
): { message: string; detail: string; allow: string } => {
  const from = originOf(s)
  const where = from ? `Read from ${from} in this project. ` : ''
  const trust = from ? 'Switch on only a server you trust.' : 'Allow only a server you trust.'
  return {
    message:
      from && project === 'switch-on'
        ? `Agent: switch on the project's MCP server "${s.name}"?`
        : `Agent: ${s.kind === 'stdio' ? 'start' : 'connect to'} the${from ? " project's" : ''} MCP server "${s.name}"${from ? ` (${from})` : ''}?`,
    detail:
      s.kind === 'stdio'
        ? `${where}It runs on this computer with your rights:\n\n${describeServer(s)}\n\nIts tools are offered to the agent, and every call is asked in the chat. ${trust}`
        : `${where}The agent will connect to:\n\n${describeServer(s)}\n\nWhat the agent sends its tools goes there; every call is asked in the chat.`,
    allow: s.kind === 'stdio' ? 'Allow and start' : 'Allow and connect',
  }
}

/**
 * May the agent reach this server now - fill in its variables, connect, sign in? A project's server
 * only in a trusted workspace, switched on (for this definition) and allowed in the switch-on
 * modal; the person's own (a user setting) when it is on and not refused.
 */
export const mayReachMcpServer = (
  s: McpServer,
  ctx: { trusted: boolean; consent: McpConsent },
): boolean => {
  const answer = ctx.consent[fingerprintOf(s)]
  if (s.project) return ctx.trusted && s.enabled && answer === 'allowed'
  return s.enabled && answer !== 'refused'
}

/**
 * Where a server's `${input:id}` value is kept (SecretStorage): per server AND definition (its
 * fingerprint: the file, the name, where it connects) - a token typed for one server is never
 * sent to another server of the same file, nor to the same name pointed elsewhere.
 */
export const mcpInputKey = (s: McpServer, id: string): string =>
  `dudkoAgent.mcpInput.${fingerprintOf(s).slice(0, 32)}.${id}`

/** The person's answers, by fingerprint. */
export type McpConsent = Record<string, 'allowed' | 'refused'>

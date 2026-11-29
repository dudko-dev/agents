// zod comes in with the MCP SDK: jitless first (its `new Function` probe is a CSP violation). This
// chunk can be the first to load it - on the way back from a sign-in, before the chat.
import '../zod-config.ts'
import { IndexedDBVault, type AgentToolSet } from '@dudko.dev/agent-web'
import {
  BrowserOAuthProvider,
  UnauthorizedError,
  VaultOAuthStorage,
  connectMcpHttp,
  finishMcpOAuth,
  type ConnectedMcp,
} from '@dudko.dev/agent-web/mcp'
import { STORAGE, mcpHeadersRef, onOtherTabChange } from '../storage.ts'
import { connectProblem, createServerFetch, newTrace, type FetchTrace } from './fetch.ts'
import { clearPending, takeOAuthReturn, writePending, type OAuthReturn } from './oauth-return.ts'
import { onRecordsChange, readRecords, writeRecords } from './records.ts'
import {
  MCP_LIMITS,
  clientMetadataUrlFor,
  isLoopback,
  newServer,
  oauthRedirectUrl,
  type McpProblem,
  type McpServerRecord,
  type NewServerInput,
} from './servers.ts'

export type McpStatus = 'off' | 'connecting' | 'connected' | 'needs-authorization' | 'error'

export interface McpToolView {
  /** As the assistant sees it: `<server>__<tool>`. */
  name: string
  description: string
  /** The server marked it read-only: under "ask before changes" it runs without a card. */
  readOnly: boolean
}

export interface McpServerView {
  record: McpServerRecord
  status: McpStatus
  problem?: McpProblem
  tools: McpToolView[]
}

export interface McpSnapshot {
  servers: McpServerView[]
  /** The tools of every connected server, for the agent's config. */
  tools: AgentToolSet
  /** Changes when `tools` does: what the agent is rebuilt on. */
  version: number
}

interface Live {
  epoch: number
  connection?: ConnectedMcp
  provider?: BrowserOAuthProvider
  tools?: AgentToolSet
}

const CLIENT_NAME = 'agent.dudko.dev/app'

/**
 * The person's MCP servers, live: the one owner of the list (`records.ts` stores it), of each
 * server's connection (the core's Streamable HTTP connector, one connection per server so that
 * one failing leaves the others alone) and of what the UI shows of them. A module-level single
 * instance: Settings and the chat see the same connections, which outlive both screens.
 *
 * Secrets: a header's values are written to the core's vault when the server is added and read
 * from it at the moment of connecting (`getHeaders`) - they are never in this object's state,
 * the list, a URL or a log. OAuth tokens are the core's (`VaultOAuthStorage` on the app's vault).
 * Every request of a connection goes through `createServerFetch`: to that server (and, with
 * OAuth, its authorization server) and nowhere else, redirects refused.
 */
export class McpManager {
  private records: McpServerRecord[]
  private readonly views = new Map<string, Omit<McpServerView, 'record'>>()
  private readonly live = new Map<string, Live>()
  private readonly listeners = new Set<() => void>()
  private readonly vault = new IndexedDBVault({ dbName: STORAGE.core })
  private version = 0
  private snapshot: McpSnapshot
  private started: Promise<void> | undefined

  constructor() {
    this.records = readRecords()
    this.snapshot = this.build()
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = (): McpSnapshot => this.snapshot

  private build(): McpSnapshot {
    const tools: AgentToolSet = {}
    for (const record of this.records) {
      const own = this.live.get(record.id)?.tools
      if (own) Object.assign(tools, own)
    }
    return {
      servers: this.records.map((record) => ({
        record,
        ...(this.views.get(record.id) ?? { status: 'off' as const, tools: [] }),
      })),
      tools,
      version: this.version,
    }
  }

  private publish(toolsChanged = false): void {
    if (toolsChanged) this.version += 1
    this.snapshot = this.build()
    for (const listener of [...this.listeners]) listener()
  }

  private setView(id: string, view: Omit<McpServerView, 'record'>): void {
    this.views.set(id, view)
    this.publish()
  }

  private liveOf(id: string): Live {
    let l = this.live.get(id)
    if (!l) {
      l = { epoch: 0 }
      this.live.set(id, l)
    }
    return l
  }

  /**
   * Once per page: finish a sign-in that has just come back (`?code=…`, taken from the address
   * before anything else ran: `records.ts`), then connect every server that is on - and from
   * then on follow what another tab changes (`followOtherTabs`).
   */
  start(): Promise<void> {
    return (this.started ??= (async () => {
      this.followOtherTabs()
      const back = takeOAuthReturn()
      if (back) await this.finishSignIn(back)
      await Promise.all(
        this.records
          .filter((r) => r.enabled && r.id !== back?.serverId)
          .map((r) => this.connect(r.id)),
      )
    })())
  }

  /**
   * Another tab of the app changed the list - a server added, removed, switched on or off - or
   * signed in to a server: this tab follows. The list is read again from its storage and checked
   * as any read (`readRecords`); a header's values are read from the vault only to connect, as
   * always (nothing of them is in the list or the event). A server removed there is closed here:
   * its secrets are already gone (that tab removed them), and nothing here writes them back.
   */
  private followOtherTabs(): void {
    onRecordsChange(() => this.sync())
    // Signed in there: a server here that waits for a sign-in (or failed) connects with it.
    onOtherTabChange('oauth', () => {
      for (const record of this.records) {
        const status = this.views.get(record.id)?.status
        if (
          record.enabled &&
          record.auth === 'oauth' &&
          status !== 'connected' &&
          status !== 'connecting'
        )
          void this.connect(record.id)
      }
    })
  }

  /**
   * The list as stored now (another tab's change included), with this tab's connections made
   * to match it: a server that left the list is closed and forgotten here, a new one connected
   * when it is on, a switched one connected or closed. Every change of the list starts with it,
   * so a tab never writes back an older list than the stored one.
   */
  private sync(): void {
    const stored = readRecords()
    if (JSON.stringify(stored) === JSON.stringify(this.records)) return
    const before = new Map(this.records.map((r) => [r.id, r]))
    const now = new Set(stored.map((r) => r.id))
    this.records = stored
    for (const id of before.keys()) {
      if (now.has(id)) continue
      void this.close(id)
      this.live.delete(id)
      this.views.delete(id)
    }
    for (const record of stored) {
      const was = before.get(record.id)
      if (was && JSON.stringify(was) === JSON.stringify(record)) continue
      if (record.enabled) void this.connect(record.id)
      else if (was) {
        void this.close(record.id)
        this.views.set(record.id, { status: 'off', tools: [] })
      }
    }
    this.publish()
  }

  private provider(record: McpServerRecord): BrowserOAuthProvider {
    const base = import.meta.env.BASE_URL
    const clientMetadataUrl = clientMetadataUrlFor(window.location.origin, base)
    return new BrowserOAuthProvider({
      serverUrl: record.url,
      redirectUrl: oauthRedirectUrl(window.location.origin, base),
      clientName: 'Agent (agent.dudko.dev)',
      storage: new VaultOAuthStorage({ dbName: STORAGE.core }),
      ...(clientMetadataUrl ? { clientMetadataUrl } : {}),
    })
  }

  private async finishSignIn(back: OAuthReturn): Promise<void> {
    const record = this.records.find((r) => r.id === back.serverId && r.auth === 'oauth')
    if (!record) return
    const trace = newTrace()
    if (back.callback.error) {
      this.setView(record.id, {
        status: 'needs-authorization',
        tools: [],
        problem: { key: 'mcp.err.oauth' },
      })
      return
    }
    this.setView(record.id, { status: 'connecting', tools: [] })
    try {
      await finishMcpOAuth(this.provider(record), back.callback, {
        fetch: createServerFetch(record.url, 'oauth', trace),
      })
    } catch {
      this.setView(record.id, {
        status: 'needs-authorization',
        tools: [],
        problem:
          trace.unanswered > 0
            ? { key: 'mcp.err.noAnswer', params: { origin: window.location.origin } }
            : { key: 'mcp.err.oauth' },
      })
      return
    }
    await this.connect(record.id)
  }

  private async close(id: string): Promise<void> {
    const l = this.live.get(id)
    if (!l) return
    l.epoch += 1
    const open = l.connection
    const had = Boolean(l.tools)
    l.connection = undefined
    l.tools = undefined
    if (had) this.publish(true)
    if (open) await open.close().catch(() => {})
  }

  /** Connect (again) one server of the list. */
  async connect(id: string): Promise<void> {
    const record = this.records.find((r) => r.id === id)
    if (!record) return
    await this.close(id)
    const l = this.liveOf(id)
    const epoch = ++l.epoch
    const current = () => l.epoch === epoch && this.records.some((r) => r.id === id)
    this.setView(id, { status: 'connecting', tools: [] })
    const trace = newTrace()
    const fail = (problem: McpProblem) => {
      if (current()) this.setView(id, { status: 'error', tools: [], problem })
    }
    try {
      const provider = record.auth === 'oauth' ? this.provider(record) : undefined
      l.provider = provider
      let headers: Record<string, string> | undefined
      if (record.auth === 'headers') {
        headers = await this.readHeaders(record)
        // The values are gone (another window removed them, the vault was cleared): said, not sent without.
        if (!headers) return fail({ key: 'mcp.err.failed' })
      }
      const connection = await connectMcpHttp(
        {
          [record.name]: {
            url: record.url,
            ...(headers ? { getHeaders: () => headers } : {}),
            ...(provider ? { authProvider: provider } : {}),
            fetch: createServerFetch(record.url, record.auth, trace),
            connectTimeoutMs: MCP_LIMITS.connectTimeoutMs,
          },
        },
        // Nothing of a connection is logged: an address may carry what a person pasted into it.
        { clientName: CLIENT_NAME, onLog: () => {} },
      )
      if (!current()) {
        await connection.close().catch(() => {})
        return
      }
      const result = connection.results[0]
      if (!result?.connected) {
        await connection.close().catch(() => {})
        if (result?.needsAuthorization && provider?.authorizationUrl) {
          this.setView(id, { status: 'needs-authorization', tools: [] })
          return
        }
        return fail(
          this.problemOf(record, trace, result?.needsAuthorization === true, result?.error),
        )
      }
      l.connection = connection
      l.tools = this.watch(connection.tools, id)
      this.views.set(id, {
        status: 'connected',
        tools: connection.catalog.map((t) => ({
          name: t.name,
          description: t.description,
          readOnly: t.readOnly === true,
        })),
      })
      this.publish(true)
    } catch (err) {
      fail(this.problemOf(record, trace, false, err instanceof Error ? err.message : String(err)))
    }
  }

  private problemOf(
    record: McpServerRecord,
    trace: FetchTrace,
    needsAuthorization: boolean,
    message?: string,
  ): McpProblem {
    return connectProblem({
      trace,
      auth: record.auth,
      needsAuthorization,
      message,
      online: typeof navigator === 'undefined' || navigator.onLine !== false,
      origin: window.location.origin,
    })
  }

  /**
   * The tools as the agent gets them: a call the server refuses for want of authorization (a
   * token that was revoked) shows on the server's row instead of leaving it "connected".
   */
  private watch(tools: AgentToolSet, id: string): AgentToolSet {
    const onUnauthorized = () => {
      const record = this.records.find((r) => r.id === id)
      if (!record || this.views.get(id)?.status !== 'connected') return
      void this.close(id).then(() =>
        this.setView(
          id,
          record.auth === 'oauth'
            ? { status: 'needs-authorization', tools: [] }
            : {
                status: 'error',
                tools: [],
                problem: { key: 'mcp.err.unauthorized', params: { status: 401 } },
              },
        ),
      )
    }
    const out: Record<string, unknown> = {}
    for (const [name, value] of Object.entries(tools as Record<string, unknown>)) {
      const tool = value as { execute?: (args: unknown, options: unknown) => unknown }
      if (typeof tool.execute !== 'function') {
        out[name] = value
        continue
      }
      const execute = tool.execute.bind(tool)
      // Not an async function: the AI SDK looks at what `execute` returns synchronously.
      const watched = (args: unknown, options: unknown): unknown => {
        const seen = (err: unknown): never => {
          if (err instanceof UnauthorizedError) onUnauthorized()
          throw err
        }
        try {
          const result = execute(args, options)
          return result && typeof (result as Promise<unknown>).then === 'function'
            ? (result as Promise<unknown>).then(undefined, seen)
            : result
        } catch (err) {
          return seen(err)
        }
      }
      out[name] = { ...(value as object), execute: watched }
    }
    return out as AgentToolSet
  }

  private async readHeaders(record: McpServerRecord): Promise<Record<string, string> | undefined> {
    const stored = await this.vault.getSecret(mcpHeadersRef(record.id)).catch(() => undefined)
    if (!stored) return undefined
    try {
      const parsed = JSON.parse(stored) as Record<string, unknown>
      const headers: Record<string, string> = {}
      for (const name of record.headerNames)
        if (typeof parsed[name] === 'string') headers[name] = parsed[name]
      return Object.keys(headers).length === record.headerNames.length ? headers : undefined
    } catch {
      return undefined
    }
  }

  /** Add a server and connect it. The header values go to the vault here, and nowhere else. */
  async add(input: NewServerInput): Promise<{ id: string } | { problem: McpProblem }> {
    this.sync()
    const made = newServer(input, this.records, crypto.randomUUID())
    if ('problem' in made) return made
    if (made.headers)
      await this.vault.setSecret(mcpHeadersRef(made.record.id), JSON.stringify(made.headers))
    this.records = [...this.records, made.record]
    writeRecords(this.records)
    this.publish()
    await this.connect(made.record.id)
    return { id: made.record.id }
  }

  /** On: connected, its tools the assistant's. Off: neither, with everything of it kept. */
  async setEnabled(id: string, enabled: boolean): Promise<void> {
    this.sync()
    this.records = this.records.map((r) => (r.id === id ? { ...r, enabled } : r))
    writeRecords(this.records)
    if (enabled) return this.connect(id)
    await this.close(id)
    this.setView(id, { status: 'off', tools: [] })
  }

  /** Forget a server: its connection, its header values and its sign-in, all of it. */
  async remove(id: string): Promise<void> {
    this.sync()
    const record = this.records.find((r) => r.id === id)
    if (!record) return
    await this.close(id)
    await this.forgetSecrets(record)
    this.live.delete(id)
    this.views.delete(id)
    this.records = readRecords().filter((r) => r.id !== id)
    writeRecords(this.records)
    this.publish()
  }

  private async forgetSecrets(record: McpServerRecord): Promise<void> {
    await this.vault.deleteSecret(mcpHeadersRef(record.id)).catch(() => {})
    if (record.auth !== 'oauth') return
    // The core's records for this server's address: tokens, the client, the verifier.
    await (this.live.get(record.id)?.provider ?? this.provider(record)).reset().catch(() => {})
    clearPending(record.id)
  }

  /**
   * Send the person to the server's sign-in page (from a click). Which server it is for is
   * remembered first: the way back is a new load of the app.
   */
  signIn(id: string): void {
    const record = this.records.find((r) => r.id === id)
    const target = this.live.get(id)?.provider?.authorizationUrl
    if (!record || !target) return
    const url = new URL(String(target))
    // An authorization page is https (or this machine): nothing else is navigated to.
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopback(url))) {
      this.setView(id, { status: 'error', tools: [], problem: { key: 'mcp.err.oauth' } })
      return
    }
    writePending(id)
    window.location.assign(url.href)
  }

  /** Drop a server's sign-in (tokens and registration); it stays in the list, asking again. */
  async signOut(id: string): Promise<void> {
    const record = this.records.find((r) => r.id === id)
    if (!record) return
    await this.close(id)
    await this.forgetSecrets(record)
    await this.connect(id)
  }
}

let manager: McpManager | undefined

/** The app's one manager; `start()` connects what is on. */
export const getMcpManager = (): McpManager => (manager ??= new McpManager())

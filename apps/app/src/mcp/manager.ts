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
  type McpElicitationOptions,
  type McpElicitationResult,
} from '@dudko.dev/agent-web/mcp'
// The React package's queue of a server's questions (pure: no React, no SDK) - the one its own
// hooks hand the core as `onElicitation`, for a host that connects by itself.
import { createElicitationQueue, mcpAppsRouter } from '@dudko.dev/agent-web-react/mcp'
import type { McpAppsConnectionLike } from '@dudko.dev/agent-web-react'
import { appRuns, routedQuestions, type RunQuestion } from '../agent/runs.ts'
import { STORAGE, mcpHeadersRef, onOtherTabChange } from '../storage.ts'
import { connectProblem, createServerFetch, newTrace, type FetchTrace } from './fetch.ts'
import {
  clearPending,
  hostedOAuthReturn,
  signInFinished,
  takeOAuthReturn,
  writePending,
  type OAuthReturn,
} from './oauth-return.ts'
import { host } from '#app-host'
import { onRecordsChange, readRecords, writeRecords } from './records.ts'
import { CONSENT_RULES } from '../agent/consent.ts'
import {
  guardAppCalls,
  mcpToolRules,
  choicesAfterListing,
  sameConnection,
  unlistedChoices,
  withoutBlocked,
  type ListedTool,
  type ToolOutcome,
} from './permissions.ts'
import {
  MCP_CLIENT_NAME,
  MCP_LIMITS,
  clientMetadataUrlFor,
  isLoopback,
  newServer,
  oauthRedirectUrl,
  toolPermissionProblem,
  toolPermissionsProblem,
  withToolPermissions,
  type McpProblem,
  type McpServerRecord,
  type McpToolPermission,
  type NewServerInput,
  type ToolPermissionChanges,
} from './servers.ts'

export type McpStatus = 'off' | 'connecting' | 'connected' | 'needs-authorization' | 'error'

/**
 * One tool the server listed (`tools/list`, every page) - offered to the model or not (for its
 * app only): the core's `McpListedTool`. Text is the server's, shown as text.
 */
export interface McpListedView extends ListedTool {
  title?: string
  description: string
  /** The MCP App (`ui://…`) it declares - shown only when the server's apps are on. */
  app?: string
}

/**
 * A listed tool with what it gets of the person's choices NOW - the rule the agent is built with
 * and whether its app's calls are refused (`mcpToolRules`), not the stored choice: what the
 * settings row says.
 */
export interface McpToolView extends McpListedView, ToolOutcome {}

export interface McpServerView {
  record: McpServerRecord
  status: McpStatus
  problem?: McpProblem
  tools: McpToolView[]
  /**
   * The tools the server does not list now that keep a choice of the person's ("Always ask" or
   * "Block": an "Always allow" goes with its tool) - they apply again if it lists them.
   */
  unlisted: string[]
}

type ServerState = Omit<McpServerView, 'record' | 'tools' | 'unlisted'> & {
  tools: McpListedView[]
}

export interface McpSnapshot {
  servers: McpServerView[]
  /**
   * Questions a server asks the PERSON during a tool call (MCP elicitation), oldest first: the
   * server's text only, never an answer. The chat shows them; `answerElicitation` answers.
   */
  elicitations: RunQuestion[]
  /**
   * MCP Apps of the servers whose apps are on (`record.apps`), for the chat's frames: absent when
   * none is - and then the chat draws no app. Every read and call names its server and goes to
   * that server's live connection; one whose apps are off has none to give (the router refuses).
   */
  apps?: McpAppsConnectionLike
  /** The tools of every connected server, for the agent's config - a blocked one left out. */
  tools: AgentToolSet
  /**
   * The person's per-tool permissions as the core's `toolApproval.rules`: exact `server__tool`
   * names of the servers' own listed tools only (`mcp/permissions.ts`). The agent spreads the
   * app's `CONSENT_RULES` over them.
   */
  rules: Record<string, McpToolPermission>
  /** Changes when `tools` does: what the agent is rebuilt on. */
  version: number
}

interface Live {
  epoch: number
  /** The name it was connected under: what its questions name as their server. */
  server?: string
  connection?: ConnectedMcp
  provider?: BrowserOAuthProvider
  tools?: AgentToolSet
  /** Every tool of its listing (`ConnectedMcp.listed`), while it is connected. */
  listed?: McpListedView[]
  /** When it was last tried, how many tries in a row failed, and the next one (`retryLater`). */
  triedAt?: number
  failures?: number
  retry?: ReturnType<typeof setTimeout>
}

/** The wait before a server that could not be reached is tried again: longer each time. */
export const MCP_RETRY_MS = [5_000, 15_000, 60_000, 300_000] as const

/** The app's own tools a server's rule may never name (exact names; servers' carry `__`). */
const RESERVED = new Set(Object.keys(CONSENT_RULES))

/** What the manager keeps of one listed tool. */
const toolViewOf = (t: {
  name: string
  key: string
  mounted: boolean
  title?: string
  description: string
  readOnly: boolean
  destructive: boolean
  app?: string
  appCallable: boolean
}): McpListedView => ({
  name: t.name,
  key: t.key,
  mounted: t.mounted,
  ...(t.title ? { title: t.title } : {}),
  description: t.description,
  readOnly: t.readOnly,
  destructive: t.destructive,
  ...(t.app ? { app: t.app } : {}),
  appCallable: t.appCallable,
})

/**
 * MCP elicitation, on for every server (no switch): a server may ask the person a question in the
 * middle of a tool call, as a FORM shown in the chat. The person answers, declines or cancels -
 * the answer goes to that server only, never to the model, an event, a log or a saved chat (the
 * core's rules; the queue holds no answer). Without it such a tool call simply fails, so asking
 * adds a choice for the person and takes none away. Forms only: URL mode (a page the server
 * names, opened from the chat) is not declared - the app opens no page a server picks. The
 * core's defaults otherwise: 5 minutes a question, 5 a tool call, 20 a run, none from a helper.
 */
export const MCP_ELICITATION: Readonly<McpElicitationOptions> = Object.freeze({
  // No `url` key: the core's default, forms only (pinned by tests/mcp.test.ts).
})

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
  private readonly views = new Map<string, ServerState>()
  private readonly live = new Map<string, Live>()
  private readonly listeners = new Set<() => void>()
  private readonly vault = new IndexedDBVault({ dbName: STORAGE.core })
  private version = 0
  private readonly questions = createElicitationQueue({ onChange: () => this.publish() })
  /** Every connection's questions: into the one queue, marked with the asking run's chat. */
  private readonly ask = routedQuestions(this.questions.handler, appRuns.sessionOf)
  /** One router for the page's life: a frame keeps it while connections come and go. */
  private readonly appsRouter = mcpAppsRouter(
    (server) => {
      const record = this.records.find((r) => r.name === server)
      const connection = record?.apps ? this.live.get(record.id)?.connection : undefined
      // A tool the person blocked is not the app's either: unknown to it, its calls refused here.
      return connection?.apps
        ? {
            ...connection,
            apps: guardAppCalls(connection.apps, (s, name) =>
              Boolean(this.toolRules().blockedForApps.get(s)?.has(name)),
            ),
          }
        : connection
    },
    (listener) => this.subscribe(listener),
  )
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

  /**
   * The person's answer to a server's question, straight to the core (and on to that server):
   * not kept here, not published. False when the question is no longer waiting.
   */
  answerElicitation = (id: string, result: McpElicitationResult): boolean =>
    this.questions.answer(id, result)

  /** The rules of the records' choices over the live listings (`mcp/permissions.ts`). */
  private toolRules() {
    return mcpToolRules(
      this.records.map((record) => ({ record, tools: this.live.get(record.id)?.listed })),
      RESERVED,
    )
  }

  private build(): McpSnapshot {
    const all: AgentToolSet = {}
    for (const record of this.records) {
      const own = this.live.get(record.id)?.tools
      if (own) Object.assign(all, own)
    }
    const { rules, blocked, outcomes } = this.toolRules()
    // "Block": the model is not offered it at all (and the rule refuses a helper's or an app's call).
    const tools = withoutBlocked(all as Record<string, unknown>, blocked) as AgentToolSet
    return {
      servers: this.records.map((record) => {
        const view = this.views.get(record.id) ?? { status: 'off' as const, tools: [] }
        const own = outcomes.get(record.id)
        const listed = this.live.get(record.id)?.listed
        return {
          record,
          ...view,
          // What each tool gets NOW: the row says it, never the stored choice alone.
          tools: view.tools.map((t) => ({
            ...t,
            ...(own?.get(t.name) ?? { appBlocked: false, shared: false }),
          })),
          unlisted: listed ? unlistedChoices(record.toolPermissions, listed) : [],
        }
      }),
      elicitations: this.questions.pending(),
      ...(this.records.some((r) => r.apps && r.enabled) ? { apps: this.appsRouter } : {}),
      tools,
      rules,
      version: this.version,
    }
  }

  private publish(toolsChanged = false): void {
    if (toolsChanged) this.version += 1
    this.snapshot = this.build()
    for (const listener of [...this.listeners]) listener()
  }

  private setView(id: string, view: ServerState): void {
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
      this.retryWhenBack()
      const back = takeOAuthReturn()
      if (back) await this.finishSignIn(back).finally(signInFinished)
      await Promise.all(
        this.records
          .filter((r) => r.enabled && r.id !== back?.serverId)
          .map((r) => this.connect(r.id)),
      )
    })())
  }

  /**
   * A server that could not be reached is tried again by itself: soon after, then less and less
   * often while the page is on screen, and at once when the device is online again or the person
   * comes back to the page. (One that waits for a sign-in is the person's to connect.)
   */
  private retryWhenBack(): void {
    if (typeof document === 'undefined') return
    const now = () => {
      if (document.visibilityState === 'visible') this.retryFailed()
    }
    window.addEventListener('online', now)
    document.addEventListener('visibilitychange', now)
  }

  /** Every server that is on and could not be reached, tried again now. */
  retryFailed(): void {
    for (const record of this.records)
      if (record.enabled && this.views.get(record.id)?.status === 'error') {
        const l = this.liveOf(record.id)
        // Not a storm: a server tried less than this ago keeps its own next try.
        if (Date.now() - (l.triedAt ?? 0) < MCP_RETRY_MS[0]) continue
        void this.connect(record.id)
      }
  }

  private retryLater(id: string): void {
    const l = this.liveOf(id)
    const wait = MCP_RETRY_MS[Math.min(l.failures ?? 0, MCP_RETRY_MS.length - 1)]
    l.failures = (l.failures ?? 0) + 1
    const epoch = l.epoch
    l.retry = setTimeout(() => {
      if (l.epoch !== epoch || this.views.get(id)?.status !== 'error') return
      // Out of sight: tried when the person comes back (`retryWhenBack`).
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
      if (this.records.find((r) => r.id === id)?.enabled) void this.connect(id)
    }, wait)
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
    let permissionsChanged = false
    for (const record of stored) {
      const was = before.get(record.id)
      if (was && JSON.stringify(was) === JSON.stringify(record)) continue
      // Only its tools' permissions changed (here or in another tab): the agent is built again
      // with them, the connection stays as it is.
      if (was && sameConnection(was, record)) {
        permissionsChanged = true
        continue
      }
      if (record.enabled) void this.connect(record.id)
      else if (was) {
        void this.close(record.id)
        this.views.set(record.id, { status: 'off', tools: [] })
      }
    }
    this.publish(permissionsChanged)
  }

  private provider(record: McpServerRecord): BrowserOAuthProvider {
    const base = import.meta.env.BASE_URL
    // A host with its own flow names its own document (or none); the app's only on its own page.
    const clientMetadataUrl = host.oauth
      ? host.oauth.clientMetadataUrl?.()
      : clientMetadataUrlFor(window.location.origin, base)
    return new BrowserOAuthProvider({
      serverUrl: record.url,
      // A host with its own flow (the Chrome extension: chrome.identity's chromiumapp.org
      // address) names the redirect; else the app's own address.
      redirectUrl: host.oauth?.redirectUrl() ?? oauthRedirectUrl(window.location.origin, base),
      clientName: MCP_CLIENT_NAME,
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
    // A question of this server that still waits is cancelled: nobody can answer it any more.
    const l = this.live.get(id)
    if (!l) return
    const server = l.server
    if (server) this.questions.cancel((q) => q.server === server)
    l.epoch += 1
    clearTimeout(l.retry)
    const open = l.connection
    const had = Boolean(l.tools)
    l.connection = undefined
    l.tools = undefined
    l.listed = undefined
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
    l.triedAt = Date.now()
    const current = () => l.epoch === epoch && this.records.some((r) => r.id === id)
    this.setView(id, { status: 'connecting', tools: [] })
    const trace = newTrace()
    const fail = (problem: McpProblem) => {
      if (!current()) return
      this.setView(id, { status: 'error', tools: [], problem })
      this.retryLater(id)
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
            // Its skills only when the person turned them on for this server. The extension is
            // written against 2026-07-28: only then is that revision offered (`'auto'`: the
            // server's answer decides, a 2025 server still works). Off: the wire as it always was.
            ...(record.skills ? { skills: true, protocol: 'auto' as const } : {}),
          },
        },
        {
          clientName: MCP_CLIENT_NAME,
          // Nothing of a connection is logged: an address may carry what a person pasted into it.
          onLog: () => {},
          // A server's questions to the person (forms only): `MCP_ELICITATION`.
          onElicitation: this.ask,
          elicitation: { ...MCP_ELICITATION },
          // Its apps only when the person turned them on for this server: the extension declared,
          // `_meta.ui` read, its app-only tools kept for its frame. Off: the wire as before.
          ...(record.apps ? { apps: true } : {}),
        },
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
      l.failures = 0
      l.connection = connection
      l.server = record.name
      this.takeListing(id, connection)
      this.publish(true)
    } catch (err) {
      fail(this.problemOf(record, trace, false, err instanceof Error ? err.message : String(err)))
    }
  }

  /**
   * What a (re)listing of the server gives: the tools the agent gets, every tool for the card,
   * and the record's permissions after it (`choicesAfterListing`): a tool that is gone loses its
   * "Always allow" - a new tool of that name never inherits one - and keeps its "Always ask" and
   * "Block", which give no rule while it is absent and hold if it comes back.
   */
  private takeListing(id: string, connection: ConnectedMcp): void {
    const l = this.liveOf(id)
    const server = l.server
    l.tools = this.watch(connection.tools, id)
    const listed = connection.listed.filter((t) => t.server === server).map(toolViewOf)
    l.listed = listed
    this.views.set(id, { status: 'connected', tools: listed })
    const record = this.records.find((r) => r.id === id)
    if (!record || !choicesAfterListing(record.toolPermissions, listed, record.name)) return
    this.sync()
    const now = this.records.find((r) => r.id === id)
    const next = now && choicesAfterListing(now.toolPermissions, listed, now.name)
    if (!now || !next) return
    // Not stored (the browser refused): left as stored - the next listing does it again.
    this.commit(this.records.map((r) => (r.id === id ? { ...r, toolPermissions: next } : r)))
  }

  /**
   * "Refresh" on a connected server: its tools (and skills, and apps) listed again over the SAME
   * connection - no new handshake, no sign-in, a waiting question stays; the tools a running
   * chat holds keep working, and the next build of the agent takes the new list. A server that
   * cannot be listed again (gone, signed out) is connected again from scratch.
   */
  async refresh(id: string): Promise<void> {
    const l = this.live.get(id)
    const connection = l?.connection
    const server = l?.server
    if (!l || !connection || !server || this.views.get(id)?.status !== 'connected')
      return this.connect(id)
    const epoch = l.epoch
    try {
      await connection.refreshServer(server)
    } catch {
      if (l.epoch === epoch) await this.connect(id)
      return
    }
    if (l.epoch !== epoch || l.connection !== connection) return
    this.takeListing(id, connection)
    this.publish(true)
  }

  /**
   * One tool's permission (Settings → MCP servers), by the tool's own name in THIS record:
   * `undefined` = "By mode" (no rule). The connection stays; the agent is built again with it.
   * Refused - nothing written, the problem returned for the row to say - when the server does
   * not list that tool now, or when the choice could not be kept (the checks every read applies,
   * `toolPermissionProblem`: a choice the list would drop at its next read is never taken).
   */
  setToolPermission(
    id: string,
    tool: string,
    permission: McpToolPermission | undefined,
  ): McpProblem | undefined {
    this.sync()
    const record = this.records.find((r) => r.id === id)
    if (!record) return { key: 'mcp.perm.notListed' }
    // Only a tool the server lists now: nothing is filed for a name it does not have.
    if (!this.live.get(id)?.listed?.some((t) => t.name === tool))
      return { key: 'mcp.perm.notListed' }
    const problem = toolPermissionProblem(record.toolPermissions, tool, permission)
    if (problem) return problem
    // Defined as data: a tool named `__proto__` is a key of its own, never the prototype.
    return this.writeChoices(
      id,
      withToolPermissions(record.toolPermissions, new Map([[tool, permission]])),
    )
  }

  /**
   * Several tools' permissions at once - a group's picker, or "All tools" (Settings → MCP
   * servers) - as ONE write, by each tool's own name in THIS record (`undefined` = "By mode").
   * The checks of `setToolPermission`, for the whole batch: every tool one the server lists now,
   * every choice one the list can keep, and what the record would hold after all of them within
   * the cap (`toolPermissionsProblem`). A batch that fails any of them is refused WHOLE - nothing
   * written, the problem returned for the card to say. The list is read again first (`sync`), so
   * another tab's change is kept, and that tab follows this write as any other (a change of
   * permissions only: the agent is built again, the connection stays). Nothing of a group is
   * stored: a tool the server lists later starts "By mode".
   */
  setToolPermissions(id: string, changes: ToolPermissionChanges): McpProblem | undefined {
    this.sync()
    const record = this.records.find((r) => r.id === id)
    const listed = this.live.get(id)?.listed
    if (!record || !listed) return { key: 'mcp.perm.batchNotListed' }
    const names = new Set(listed.map((t) => t.name))
    for (const name of changes.keys())
      if (!names.has(name)) return { key: 'mcp.perm.batchNotListed' }
    const problem = toolPermissionsProblem(record.toolPermissions, changes)
    if (problem) return problem
    const next = withToolPermissions(record.toolPermissions, changes)
    // Nothing changes (every tool holds that choice already): nothing to write.
    const before = Object.entries(record.toolPermissions)
    if (
      before.length === Object.keys(next).length &&
      before.every(([n, c]) => Object.hasOwn(next, n) && next[n] === c)
    )
      return undefined
    return this.writeChoices(id, next)
  }

  /**
   * The list made the one this tab holds - only once it is STORED. A write the browser refuses
   * (its storage for the site full, none in a private window) or a tab that may not write any more
   * changes nothing: the stored list stays the one before, and so does this tab's - never a
   * change that holds here until the next read of the list drops it without a word. False then.
   */
  private commit(next: McpServerRecord[]): boolean {
    if (!writeRecords(next)) return false
    this.records = next
    return true
  }

  /**
   * The record's tool permissions replaced in one write, and the agent built again; when the
   * write is refused, nothing changes and the card says so (`mcp.err.notSaved`).
   */
  private writeChoices(
    id: string,
    next: Record<string, McpToolPermission>,
  ): McpProblem | undefined {
    const stored = this.commit(
      this.records.map((r) => (r.id === id ? { ...r, toolPermissions: next } : r)),
    )
    if (!stored) return { key: 'mcp.err.notSaved' }
    this.publish(true)
    return undefined
  }

  /**
   * Forget the choices kept for tools the server does not list now (`McpServerView.unlisted`):
   * the person's own act - a listing never drops a "Block" or an "Always ask" by itself.
   */
  forgetUnlisted(id: string): McpProblem | undefined {
    this.sync()
    const record = this.records.find((r) => r.id === id)
    const listed = this.live.get(id)?.listed
    if (!record || !listed) return undefined
    const names = new Set(listed.map((t) => t.name))
    const next = Object.fromEntries(
      Object.entries(record.toolPermissions).filter(([name]) => names.has(name)),
    )
    if (Object.keys(next).length === Object.keys(record.toolPermissions).length) return undefined
    return this.writeChoices(id, next)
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
    // Not stored: no server added, and its header values not left in the vault.
    if (!this.commit([...this.records, made.record])) {
      await this.vault.deleteSecret(mcpHeadersRef(made.record.id)).catch(() => {})
      return { problem: { key: 'mcp.err.notSaved' } }
    }
    this.publish()
    await this.connect(made.record.id)
    return { id: made.record.id }
  }

  /**
   * On: connected, its tools the assistant's. Off: neither, with everything of it kept. As for
   * every change below: a write of the list that is refused changes nothing, and is returned for
   * the card to say (`mcp.err.notSaved`).
   */
  async setEnabled(id: string, enabled: boolean): Promise<McpProblem | undefined> {
    this.sync()
    if (!this.commit(this.records.map((r) => (r.id === id ? { ...r, enabled } : r))))
      return { key: 'mcp.err.notSaved' }
    if (enabled) await this.connect(id)
    else {
      await this.close(id)
      this.setView(id, { status: 'off', tools: [] })
    }
    return undefined
  }

  /**
   * The server's skills on or off (Settings → MCP servers): kept in its record, and the server
   * connected again when it is on - the extension is asked for in the handshake.
   */
  async setSkills(id: string, skills: boolean): Promise<McpProblem | undefined> {
    this.sync()
    if (!this.commit(this.records.map((r) => (r.id === id ? { ...r, skills } : r))))
      return { key: 'mcp.err.notSaved' }
    this.publish()
    if (this.records.find((r) => r.id === id)?.enabled) await this.connect(id)
    return undefined
  }

  /**
   * The server's apps on or off (Settings → MCP servers): kept in its record, and the server
   * connected again when it is on - the extension is declared in the handshake.
   */
  async setApps(id: string, apps: boolean): Promise<McpProblem | undefined> {
    this.sync()
    if (!this.commit(this.records.map((r) => (r.id === id ? { ...r, apps } : r))))
      return { key: 'mcp.err.notSaved' }
    this.publish()
    if (this.records.find((r) => r.id === id)?.enabled) await this.connect(id)
    return undefined
  }

  /** Forget a server: its connection, its header values and its sign-in, all of it. */
  async remove(id: string): Promise<McpProblem | undefined> {
    this.sync()
    const record = this.records.find((r) => r.id === id)
    if (!record) return undefined
    // Out of the list first: refused, it stays as it was - connected, its secrets kept.
    if (!this.commit(this.records.filter((r) => r.id !== id))) return { key: 'mcp.err.notSaved' }
    await this.close(id)
    await this.forgetSecrets(record)
    this.live.delete(id)
    this.views.delete(id)
    this.publish()
    return undefined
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
    // The host's own flow (an extension page cannot be sent back to): the answer is checked
    // (`hostedOAuthReturn`) and finished here, without a page load.
    const hosted = host.oauth
    if (hosted) {
      void (async () => {
        const returned = await hosted.launch(url.href).catch(() => undefined)
        const callback = hostedOAuthReturn(returned, hosted.redirectUrl(), url.href)
        if (!callback) {
          this.setView(id, {
            status: 'needs-authorization',
            tools: [],
            problem: { key: 'mcp.err.oauth' },
          })
          return
        }
        await this.finishSignIn({ serverId: id, callback })
      })()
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

import type { McpToolPermission, McpServerRecord } from './servers.ts'

/**
 * The person's per-tool permissions for their MCP servers (Settings → MCP servers), turned into
 * what the agent takes: the core's `toolApproval.rules` and the tools left out of what the model
 * is offered. Pure (no storage, no network, no React): `manager.ts` calls it with the records and
 * each server's live listing, the settings card with one tool. A consent boundary: every rule
 * here has a test in `tests/mcp-permissions.test.ts` and a mutation check.
 */

/** The approval modes, as the core names them (`ToolApprovalMode`). */
export type ApprovalMode = 'autopilot' | 'ask-writes' | 'ask-all' | 'read-only'

/** One tool of a server's listing, as the manager holds it (the core's `McpListedTool`). */
export interface ListedTool {
  /** The server's own name for it: what a choice is filed under. */
  name: string
  /** What the rules match: `server__tool` (mounted, or the name it would have). */
  key: string
  /** Offered to the model. */
  mounted: boolean
  readOnly: boolean
  destructive: boolean
  /** An app of this server may call it. */
  appCallable: boolean
}

export interface ServerListing {
  record: McpServerRecord
  /** The live listing of THIS server's own connection; absent when it is not connected. */
  tools?: readonly ListedTool[]
}

export interface McpToolRules {
  /** Exact names (`server__tool`) only: the core's rules. */
  rules: Record<string, McpToolPermission>
  /** The keys of the blocked tools that are mounted: left out of what the model is offered. */
  blocked: Set<string>
  /** Per server name, the server's own names of its blocked tools: an app's call is refused. */
  blockedForApps: Map<string, Set<string>>
}

/** A rule key is ONE tool: no glob, and of this server (`<name>__…`, the core's prefix). */
const isOwnKey = (key: string, server: string): boolean =>
  key.startsWith(`${server}__`) && key.length > server.length + 2 && !key.includes('*')

/**
 * The rules of the servers' choices: for each server that is on and connected, each tool of ITS
 * listing with a stored choice gives `rules[tool.key] = choice` - an exact name, never a glob.
 * Nothing else ever gets a rule: not a name the server does not list now (a choice for a tool
 * that is gone gives no rule, and a new tool of that name later starts at "By mode" because the
 * manager prunes the record at the next listing), not a key outside the server's own prefix,
 * not one of `reserved` (the app's own tools: `CONSENT_RULES`, `fs_*`, `run_js`, …), and not a
 * key two servers both claim (neither gets it).
 */
export const mcpToolRules = (
  servers: readonly ServerListing[],
  reserved: ReadonlySet<string>,
): McpToolRules => {
  const claims = new Map<string, number>()
  for (const { record, tools } of servers) {
    if (!record.enabled || !tools) continue
    for (const tool of tools) claims.set(tool.key, (claims.get(tool.key) ?? 0) + 1)
  }
  const rules: Record<string, McpToolPermission> = {}
  const blocked = new Set<string>()
  const blockedForApps = new Map<string, Set<string>>()
  for (const { record, tools } of servers) {
    if (!record.enabled || !tools) continue
    const choices = record.toolPermissions
    for (const tool of tools) {
      if (!Object.hasOwn(choices, tool.name)) continue
      const choice = choices[tool.name]
      if (choice !== 'allow' && choice !== 'ask' && choice !== 'deny') continue
      if (!isOwnKey(tool.key, record.name)) continue
      if (reserved.has(tool.key) || claims.get(tool.key) !== 1) continue
      rules[tool.key] = choice
      if (choice === 'deny') {
        if (tool.mounted) blocked.add(tool.key)
        let own = blockedForApps.get(record.name)
        if (!own) blockedForApps.set(record.name, (own = new Set()))
        own.add(tool.name)
      }
    }
  }
  return { rules, blocked, blockedForApps }
}

/** The tool set without the blocked tools: the model is not offered them at all. */
export const withoutBlocked = <T extends Record<string, unknown>>(
  tools: T,
  blocked: ReadonlySet<string>,
): T => {
  if (blocked.size === 0) return tools
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(tools)) if (!blocked.has(key)) out[key] = value
  return out as T
}

/**
 * A stored choice for each tool the listing still has, and none for a tool it no longer lists:
 * `undefined` when nothing changes (nothing to write).
 */
export const pruneToolPermissions = (
  choices: Readonly<Record<string, McpToolPermission>>,
  listed: readonly { name: string }[],
): Record<string, McpToolPermission> | undefined => {
  const names = new Set(listed.map((t) => t.name))
  const kept = Object.entries(choices).filter(([name]) => names.has(name))
  return kept.length === Object.keys(choices).length ? undefined : Object.fromEntries(kept)
}

/** What a call does: runs without a card, asks first, or is refused. */
export type ToolEffect = 'runs' | 'asks' | 'blocked'

const effectOf = (
  permission: McpToolPermission | undefined,
  readOnly: boolean,
  mode: ApprovalMode,
): ToolEffect => {
  if (permission === 'allow') return 'runs'
  if (permission === 'ask') return 'asks'
  if (permission === 'deny') return 'blocked'
  switch (mode) {
    case 'autopilot':
      return 'runs'
    case 'read-only':
      return readOnly ? 'runs' : 'blocked'
    case 'ask-writes':
      return readOnly ? 'runs' : 'asks'
    case 'ask-all':
      return 'asks'
  }
}

/**
 * What happens now to a call of this tool, under the chat's mode and the person's choice - the
 * core's own order (`decideToolPermission`: a rule wins over the mode): for the assistant's
 * calls, and for its app's (`approveAppToolCall`: the same rules, with 'autopilot' raised to
 * 'ask-writes' - an app never writes silently). `tests/mcp-permissions.test.ts` checks it
 * against the core's function, mode by mode. `model` is absent when the model is never offered
 * the tool, `app` when no app can call it.
 */
export const toolEffects = (
  tool: Pick<ListedTool, 'mounted' | 'readOnly' | 'appCallable'>,
  permission: McpToolPermission | undefined,
  mode: ApprovalMode,
): { model?: ToolEffect; app?: ToolEffect } => ({
  ...(tool.mounted ? { model: effectOf(permission, tool.readOnly, mode) } : {}),
  ...(tool.appCallable
    ? {
        app: effectOf(permission, tool.readOnly, mode === 'autopilot' ? 'ask-writes' : mode),
      }
    : {}),
})

/** Whether "Always allow" needs the warning first: a tool that may destroy data. */
export const allowNeedsWarning = (tool: Pick<ListedTool, 'destructive'>): boolean =>
  tool.destructive

/** The parts of the core's `McpAppsConnection` an app's frame uses (structural). */
export interface AppsConnectionLike {
  appTool: (server: string, name: string) => unknown
  callAppTool: (
    server: string,
    name: string,
    args: Record<string, unknown>,
    options?: { signal?: AbortSignal },
  ) => Promise<unknown>
}

/**
 * An app's connection with the server's blocked tools taken away: `appTool` knows none of them
 * and a call to one is refused before anything is sent - whatever agent the chat holds. The
 * agent's 'deny' rule refuses it too (`approveAppToolCall`); this holds while a running chat
 * still has the agent built before the choice.
 */
export const guardAppCalls = <T extends AppsConnectionLike>(
  apps: T,
  isBlocked: (server: string, name: string) => boolean,
): T => ({
  ...apps,
  appTool: (server: string, name: string) =>
    isBlocked(server, name) ? undefined : apps.appTool(server, name),
  callAppTool: (
    server: string,
    name: string,
    args: Record<string, unknown>,
    options?: { signal?: AbortSignal },
  ) =>
    isBlocked(server, name)
      ? Promise.reject(new Error(`the tool “${name}” is blocked in Settings`))
      : apps.callAppTool(server, name, args, options),
})

/**
 * Two records that differ in nothing a connection is made of - their tools' permissions apart:
 * such a change (here or in another tab) rebuilds the agent and leaves the connection alone.
 */
export const sameConnection = (a: McpServerRecord, b: McpServerRecord): boolean =>
  JSON.stringify({ ...a, toolPermissions: undefined }) ===
  JSON.stringify({ ...b, toolPermissions: undefined })

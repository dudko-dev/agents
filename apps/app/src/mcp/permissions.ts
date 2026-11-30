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
  /** What the rules match: `server__tool` (mounted, or a key of its own when it is not). */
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

/** What one listed tool gets of the person's choices, as the gate and the router apply them. */
export interface ToolOutcome {
  /** The rule its key gets (absent: none - the mode decides). */
  rule?: McpToolPermission
  /** Its app's calls are refused before anything is sent (the person blocked it, by its name). */
  appBlocked: boolean
  /** Another listed tool has the same key: the stricter of their choices is the rule. */
  shared: boolean
}

export interface McpToolRules {
  /** Exact names (`server__tool`) only: the core's rules. */
  rules: Record<string, McpToolPermission>
  /** The keys of the blocked tools that are mounted: left out of what the model is offered. */
  blocked: Set<string>
  /** Per server name, the server's own names of its blocked tools: an app's call is refused. */
  blockedForApps: Map<string, Set<string>>
  /** Per record id, per tool name: what the tool gets (the settings row says it). */
  outcomes: Map<string, Map<string, ToolOutcome>>
}

/** A rule key is ONE tool: no glob, and of this server (`<name>__…`, the core's prefix). */
const isOwnKey = (key: string, server: string): boolean =>
  key.startsWith(`${server}__`) && key.length > server.length + 2 && !key.includes('*')

const isPermission = (v: unknown): v is McpToolPermission =>
  v === 'allow' || v === 'ask' || v === 'deny'

/** The person's choice for a tool of this record: own keys only, one of the three. */
const choiceOf = (record: McpServerRecord, name: string): McpToolPermission | undefined => {
  if (!Object.hasOwn(record.toolPermissions, name)) return undefined
  const choice = record.toolPermissions[name]
  return isPermission(choice) ? choice : undefined
}

/**
 * The rule of a key several tools claim: the strictest of their choices - "Block" over "Always
 * ask"; "Always allow" only when EVERY one of them chose it ("By mode" is stricter than allow:
 * an allow given to one tool never loosens another).
 */
export const strictestOf = (
  choices: readonly (McpToolPermission | undefined)[],
): McpToolPermission | undefined => {
  if (choices.includes('deny')) return 'deny'
  if (choices.includes('ask')) return 'ask'
  return choices.length > 0 && choices.every((c) => c === 'allow') ? 'allow' : undefined
}

/**
 * The rules of the servers' choices: for each server that is on and connected, each tool of ITS
 * listing with a stored choice gives `rules[tool.key] = choice` - an exact name, never a glob.
 * Nothing else ever gets a rule: not a name the server does not list now (a choice kept for a
 * tool that is gone gives no rule), not a key outside the server's own prefix, not one of
 * `reserved` (the app's own tools: `CONSENT_RULES`, `fs_*`, `run_js`, …). A key that several
 * listed tools claim (the core gives each tool a key of its own; a list written by hand could
 * still make two meet) gets the strictest of their choices, never none. "Block" refuses an
 * app's call by the tool's OWN name, whatever its key.
 */
export const mcpToolRules = (
  servers: readonly ServerListing[],
  reserved: ReadonlySet<string>,
): McpToolRules => {
  const rules: Record<string, McpToolPermission> = {}
  const blocked = new Set<string>()
  const blockedForApps = new Map<string, Set<string>>()
  const outcomes = new Map<string, Map<string, ToolOutcome>>()
  type Claim = { record: McpServerRecord; tool: ListedTool; choice?: McpToolPermission }
  const claims = new Map<string, Claim[]>()
  for (const { record, tools } of servers) {
    if (!record.enabled || !tools) continue
    const own = new Map<string, ToolOutcome>()
    outcomes.set(record.id, own)
    for (const tool of tools) {
      const choice = choiceOf(record, tool.name)
      // An app's call is refused by the server's own name for the tool: no key can widen it.
      if (choice === 'deny') {
        let names = blockedForApps.get(record.name)
        if (!names) blockedForApps.set(record.name, (names = new Set()))
        names.add(tool.name)
      }
      own.set(tool.name, { appBlocked: choice === 'deny', shared: false })
      const list = claims.get(tool.key)
      const claim: Claim = { record, tool, ...(choice ? { choice } : {}) }
      if (list) list.push(claim)
      else claims.set(tool.key, [claim])
    }
  }
  for (const [key, list] of claims) {
    const shared = list.length > 1
    // Only the claimants' own key, never a glob, never a reserved name: else no rule at all.
    const ownKey = list.every((c) => isOwnKey(key, c.record.name)) && !reserved.has(key)
    const rule = ownKey ? strictestOf(list.map((c) => c.choice)) : undefined
    if (rule) rules[key] = rule
    for (const { record, tool } of list) {
      const outcome = outcomes.get(record.id)?.get(tool.name)
      if (outcome) {
        if (rule) outcome.rule = rule
        outcome.shared = shared
      }
      if (rule === 'deny' && tool.mounted) blocked.add(key)
    }
  }
  return { rules, blocked, blockedForApps, outcomes }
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
 * The stored choices after a listing: a tool the listing no longer has keeps its "Always ask" and
 * its "Block" (they give no rule while it is absent, and hold if it comes back - a server cannot
 * shed a Block by leaving the tool out once) but loses its "Always allow" (a new tool of that name
 * never inherits one). `undefined` when nothing changes (nothing to write).
 */
export const pruneToolPermissions = (
  choices: Readonly<Record<string, McpToolPermission>>,
  listed: readonly { name: string }[],
): Record<string, McpToolPermission> | undefined => {
  const names = new Set(listed.map((t) => t.name))
  const kept = Object.entries(choices).filter(
    ([name, choice]) => names.has(name) || choice !== 'allow',
  )
  return kept.length === Object.keys(choices).length ? undefined : Object.fromEntries(kept)
}

/** The stored choices of tools the listing does not have now (kept "Always ask" / "Block"). */
export const unlistedChoices = (
  choices: Readonly<Record<string, McpToolPermission>>,
  listed: readonly { name: string }[],
): string[] => {
  const names = new Set(listed.map((t) => t.name))
  return Object.keys(choices).filter((name) => !names.has(name))
}

/** What a call does: runs without a card, asks first, or is refused. */
export type ToolEffect = 'runs' | 'asks' | 'blocked'

const effectOf = (
  rule: McpToolPermission | undefined,
  readOnly: boolean,
  mode: ApprovalMode,
): ToolEffect => {
  if (rule === 'allow') return 'runs'
  if (rule === 'ask') return 'asks'
  if (rule === 'deny') return 'blocked'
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
 * What happens now to a call of this tool, under the chat's mode and what the tool gets of the
 * person's choices (`ToolOutcome`: the rule its key has, as the agent is built with it - not the
 * stored choice) - the core's own order (`decideToolPermission`: a rule wins over the mode): for
 * the assistant's calls, and for its app's (refused by name when blocked - `guardAppCalls` -,
 * else `approveAppToolCall`: the same mode and rules - Auto asks nothing, apps included, the
 * owner's decision of 2026-11-30; an 'ask' or 'deny' rule still wins). `tests/mcp-permissions.
 * test.ts` checks it against the core's gate - a real agent's `approveAppToolCall` for the app -
 * mode by mode. `model` is absent when the model is never offered the tool, `app` when no app can
 * call it. (An app's "Always allow" is not here: the app's own `APP_TOOL_GRANTS`, forgotten when
 * a tool is set to "Always ask" - `newlyAsked`.)
 */
export const toolEffects = (
  tool: Pick<ListedTool, 'mounted' | 'readOnly' | 'appCallable'>,
  outcome: Pick<ToolOutcome, 'rule' | 'appBlocked'>,
  mode: ApprovalMode,
): { model?: ToolEffect; app?: ToolEffect } => ({
  ...(tool.mounted ? { model: effectOf(outcome.rule, tool.readOnly, mode) } : {}),
  ...(tool.appCallable
    ? {
        app: outcome.appBlocked ? 'blocked' : effectOf(outcome.rule, tool.readOnly, mode),
      }
    : {}),
})

/**
 * A tool that may destroy data - MCP's `destructiveHint`, which means something only for a tool
 * that is not read-only (the core already reads it so; a read-only tool is never one here).
 */
export const isDestructive = (tool: Pick<ListedTool, 'destructive' | 'readOnly'>): boolean =>
  tool.destructive && !tool.readOnly

/** Whether "Always allow" needs the warning first: a tool that may destroy data. */
export const allowNeedsWarning = (tool: Pick<ListedTool, 'destructive' | 'readOnly'>): boolean =>
  isDestructive(tool)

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

/**
 * Whether a change of a record's choices sets a tool to "Always ask" that was not: then every
 * "Always allow" given to an app on this page is forgotten (`forgetAppGrants`). The core answers
 * an 'ask' rule with an app's grant ("Always allow" was the answer to that question), but a grant
 * given BEFORE the rule answered the mode's question, not the person's "ask every time".
 */
export const newlyAsked = (
  before: Readonly<Record<string, McpToolPermission>> | undefined,
  after: Readonly<Record<string, McpToolPermission>>,
): boolean =>
  Object.entries(after).some(
    ([name, choice]) =>
      choice === 'ask' && !(before && Object.hasOwn(before, name) && before[name] === 'ask'),
  )

/**
 * Whether a consent card may offer "Always allow" for this tool: not when the person chose
 * "Always ask" for it - a remembered grant wins over a rule in the core's gate, so the card would
 * undo their choice for the agent's life. `rules` are the agent's (`McpSnapshot.rules`).
 */
export const mayRemember = (rules: Readonly<Record<string, McpToolPermission>>, tool: string) =>
  !(Object.hasOwn(rules, tool) && rules[tool] === 'ask')

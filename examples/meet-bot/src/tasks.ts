import {
  createAgent,
  createTaskBoard,
  createTaskDispatcher,
  decideToolPermission,
  type AgentModel,
  type IAgentConfig,
  type IToolApprovalConfig,
  type IToolCatalogEntry,
  type TaskBoard,
  type TaskDispatcher,
} from '@dudko.dev/agent'
import type { Config } from './config.ts'

/** The agent of ONE call: its own connections, its own board; nothing of it is shared. */
export interface CallTasks {
  board: TaskBoard
  dispatcher: TaskDispatcher
  tools: readonly IToolCatalogEntry[]
  close(): Promise<void>
}

/** Say what is about to happen and wait: false when somebody objected. */
export type Announce = (tool: string, input: unknown, signal: AbortSignal) => Promise<boolean>

/** What a program that starts the server itself may give besides the config. */
export interface AgentSeams {
  /** The tasks' model, in place of the config's. */
  model?: AgentModel
  /** The core's `tools`: functions of the host's own. */
  tools?: IAgentConfig['tools']
}

/**
 * The core's own permissions, on autopilot. A 'deny' refuses and an 'allow' runs, both in the core
 * and before this is asked. What is left comes here, as the core's `ask-writes` asks about it:
 *
 * - no rule, and not marked read-only: it may be impossible to undo, so it is announced first;
 * - a rule 'ask', a skill of a server, code on a server's skill: a person would have to decide, and
 *   nobody in a call can: refused.
 */
export const onAutopilot = (
  rules: IToolApprovalConfig['rules'],
  announce: Announce,
): IToolApprovalConfig => ({
  mode: 'ask-writes',
  rules,
  // The announcement and its pause have limits of their own.
  timeoutMs: 0,
  onRequest: async ({ toolName, input, rule, skill, mcpSkills }, { signal }) => {
    if (rule !== undefined || skill || mcpSkills?.length) {
      return { approved: false, reason: 'nobody can approve anything in a call: not done' }
    }
    if (await announce(toolName, input, signal)) return true
    return {
      approved: false,
      reason: 'somebody in the call cancelled it, or it could not be announced',
    }
  },
})

const base = (config: Config, { model, tools }: AgentSeams): IAgentConfig => ({
  clientName: 'meet-bot',
  ...(config.agentSettings ?? { model: '' }),
  ...(model && { model }),
  ...(tools && { tools }),
  mcpServers: config.servers,
  maxIterations: 20,
  maxStepsPerTask: 20,
  logLevel: 'none',
})

/** For the log at the start: what the calls will have, and what the rules make of it. */
export const describeTools = async (config: Config, seams: AgentSeams): Promise<string[]> => {
  if (!config.agent) return ['tools in calls: none (no "agent" in the config)']
  const agent = await createAgent(base(config, seams))
  try {
    const { rules } = config.toolApproval
    const names: Record<string, string[]> = {
      reads: [],
      allow: [],
      announced: [],
      deny: [],
      ask: [],
    }
    for (const { name, readOnly = false } of agent.listTools()) {
      const { permission, source } = decideToolPermission({
        name,
        readOnly,
        mode: 'autopilot',
        rules,
      })
      names[
        permission !== 'allow'
          ? permission
          : readOnly
            ? 'reads'
            : source === 'rule'
              ? 'allow'
              : 'announced'
      ]!.push(name)
    }
    const line = (words: string, key: string): string[] =>
      names[key]!.length ? [`tools ${words}: ${names[key]!.join(', ')}`] : []
    const lines = [
      ...line('that read', 'reads'),
      ...line('that MAY CHANGE SOMETHING, announced first', 'announced'),
      ...line('that MAY CHANGE SOMETHING, run at once (a rule "allow")', 'allow'),
      ...line('refused (a rule "deny")', 'deny'),
      ...line('refused, since nobody can be asked in a call (a rule "ask")', 'ask'),
    ]
    // The core goes on without a server it cannot reach.
    const missing = Object.keys(config.servers).filter(
      (server) => !agent.listTools().some((t) => t.name.startsWith(`${server}__`)),
    )
    if (missing.length) lines.push(`NO TOOLS from: ${missing.join(', ')} (is it reachable?)`)
    return lines.length ? lines : ['tools in calls: none']
  } finally {
    await agent.close()
  }
}

export const openTasks = async (
  config: Config,
  name: string,
  announce: Announce,
  seams: AgentSeams,
): Promise<CallTasks | undefined> => {
  if (!config.agent) return undefined
  const agent = await createAgent({
    ...base(config, seams),
    planning: 'auto',
    synthesize: 'auto',
    // A helper has no more than its task: the same tools, the same permissions.
    subagents: { dynamic: true },
    limits: { maxTotalTokens: config.agent.maxTokensPerTask },
    toolApproval: onAutopilot(config.toolApproval.rules, announce),
  })
  const board = createTaskBoard({ agent, maxConcurrent: config.agent.maxTasksAtOnce })
  return {
    board,
    dispatcher: createTaskDispatcher({ board, tools: () => agent.listTools(), agentName: name }),
    tools: agent.listTools(),
    async close() {
      board.stopAll()
      await agent.close()
    },
  }
}

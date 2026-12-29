/**
 * The consent mode of each run that is going.
 *
 * One agent may answer several chats at once, and the mode is chosen in one of them. A STRICTER
 * choice holds for every run at once; a LOOSER one only for the run it is given to, and for the
 * runs started after it: choosing autopilot in one chat never runs another chat's next call
 * unseen. Only the mode is a run's own - the rules, the handler, "always allow" and the skill
 * grants stay the agent's, shared by all.
 *
 * "Stricter" is judged for reads and for writes apart (`ask-all` asks about a read that
 * `read-only` allows), so a run keeps every mode that was chosen for it and judges each call by
 * the strictest of them for that kind of call.
 */
import { decideToolPermission, type ApprovalState, type ToolApprovalMode } from './approval.js'

const STRICTNESS = { allow: 0, ask: 1, deny: 2 } as const

const strictest = (modes: readonly ToolApprovalMode[], readOnly: boolean): ToolApprovalMode => {
  const of = (mode: ToolApprovalMode): number =>
    STRICTNESS[decideToolPermission({ toolName: '', readOnly, mode })]
  return modes.reduce((a, b) => (of(b) > of(a) ? b : a))
}

export interface RunApproval {
  /** What the run's gate reads: the agent's consent state, in the run's own mode. */
  readonly state: ApprovalState
  /** The run has its session and goes: from here a looser choice can be its own. */
  start(runId: string, signal: AbortSignal | undefined): void
  /** The run is over. */
  end(): void
}

interface Run {
  runId: string | undefined
  signal: AbortSignal | undefined
  started: boolean
  /** What was chosen for it; empty while it waits with no choice of its own. */
  modes: ToolApprovalMode[]
}

/** The runs of one agent, over its consent state (whose `mode` is what a new run starts with). */
export const createRunApprovals = (agent: ApprovalState) => {
  const runs = new Set<Run>()
  return {
    /** A run that was asked for, with a mode of its own (`RunOptions.toolApprovalMode`) or none. */
    open(own: ToolApprovalMode | undefined, runId: string | undefined): RunApproval {
      const run: Run = { runId, signal: undefined, started: false, modes: own ? [own] : [] }
      runs.add(run)
      const mode = (readOnly: boolean): ToolApprovalMode =>
        strictest(run.modes.length ? run.modes : [agent.mode], readOnly)
      return {
        state: {
          get mode() {
            return mode(false)
          },
          get readMode() {
            return mode(true)
          },
          config: agent.config,
          timeoutMs: agent.timeoutMs,
          remembered: agent.remembered,
          mcpSkillGrants: agent.mcpSkillGrants,
        },
        start(id, signal) {
          run.runId = id
          run.signal = signal
          run.started = true
          if (!run.modes.length) run.modes = [agent.mode]
        },
        end() {
          runs.delete(run)
        },
      }
    },

    /** `Agent.setToolApprovalMode`: see there for which run a looser mode reaches. */
    choose(next: ToolApprovalMode, to: { runId?: string | undefined } | undefined): void {
      const going = [...runs].filter((r) => r.started && !r.signal?.aborted)
      const given = to
        ? [...runs].filter((r) => to.runId !== undefined && r.runId === to.runId)
        : going.length === 1
          ? going
          : []
      agent.mode = next
      for (const run of runs) {
        if (given.includes(run)) run.modes = [next]
        else if (run.modes.length && !run.modes.includes(next)) run.modes.push(next)
      }
    },
  }
}

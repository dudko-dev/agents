/**
 * The consent mode of each run that is going.
 *
 * One agent may answer several chats at once, and the mode is chosen in one of them. A STRICTER
 * choice holds for everything at once; a LOOSER one only for the run it is given to: choosing
 * autopilot in one chat never runs another chat's next call unseen. Only the mode is a run's own -
 * the rules, the handler, "always allow" and the skill grants stay the agent's, shared by all.
 *
 * The agent's own mode is what a run with no mode of its own begins with. A choice that names no
 * run sets it; one that names a run only ever tightens it. A call of no run (an MCP App's) that
 * names none is judged by it too, and there any choice made for one chat - a run of it, or the
 * chat with no run - only ever tightens.
 *
 * "Stricter" is judged for reads and for writes apart (`ask-all` asks about a read that
 * `read-only` allows), against both the agent's mode and the mode of the run the choice was made
 * for: one that loosens either of them, or repeats it, changes nothing for the others.
 */
import { decideToolPermission, type ApprovalState, type ToolApprovalMode } from './approval.js'

const STRICTNESS = { allow: 0, ask: 1, deny: 2 } as const

const rank = (mode: ToolApprovalMode, readOnly: boolean): number =>
  STRICTNESS[decideToolPermission({ toolName: '', readOnly, mode })]

/** The stricter of two for a kind of call; of two that decide alike, the later one. */
const stricter = (a: ToolApprovalMode, b: ToolApprovalMode, readOnly: boolean): ToolApprovalMode =>
  rank(b, readOnly) >= rank(a, readOnly) ? b : a

/** What writes are judged by, and what reads are. */
interface Modes {
  write: ToolApprovalMode
  read: ToolApprovalMode
}

const both = (mode: ToolApprovalMode): Modes => ({ write: mode, read: mode })

/** What a choice made elsewhere changes here: only what it raises over `before`. */
const tighten = (modes: Modes, before: Modes, next: ToolApprovalMode): Modes => {
  const writes = rank(next, false) - rank(before.write, false)
  const reads = rank(next, true) - rank(before.read, true)
  const raised = writes > 0 || reads > 0
  return {
    write: raised && writes >= 0 ? stricter(modes.write, next, false) : modes.write,
    read: raised && reads >= 0 ? stricter(modes.read, next, true) : modes.read,
  }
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
  modes: Modes
}

/** The runs of one agent, over its consent state (whose `mode` is what a new run writes in). */
export const createRunApprovals = (agent: ApprovalState) => {
  const runs = new Set<Run>()
  // The agent's own mode, for a run that brings none and for a call of no run that names none.
  // The two are apart only after a looser choice made in a chat that has no run.
  let fresh = both(agent.mode)
  let own = both(agent.mode)
  return {
    /** A run that was asked for, with a mode of its own (`RunOptions.toolApprovalMode`) or none. */
    open(
      mode: ToolApprovalMode | undefined,
      runId: string | undefined,
      signal: AbortSignal | undefined,
    ): RunApproval {
      // The mode it was asked for with is kept while it waits for its session: a looser one
      // chosen meanwhile is for another run, unless it names this one.
      const run: Run = { runId, signal, started: false, modes: mode ? both(mode) : { ...fresh } }
      runs.add(run)
      return {
        state: {
          get mode() {
            return run.modes.write
          },
          get readMode() {
            return run.modes.read
          },
          config: agent.config,
          timeoutMs: agent.timeoutMs,
          remembered: agent.remembered,
          mcpSkillGrants: agent.mcpSkillGrants,
        },
        start(id, going) {
          run.runId = id
          run.signal = going
          run.started = true
        },
        end() {
          runs.delete(run)
        },
      }
    },

    /** `Agent.toolApprovalModeOf`. */
    modeOf(runId: string, readOnly: boolean): ToolApprovalMode | undefined {
      let found: ToolApprovalMode | undefined
      for (const run of runs) {
        if (run.runId !== runId) continue
        const mode = readOnly ? run.modes.read : run.modes.write
        found = found === undefined ? mode : stricter(found, mode, readOnly)
      }
      return found
    },

    /** The agent's own mode for a read or a write: what a call of no run is judged by. */
    ownMode: (readOnly: boolean): ToolApprovalMode => (readOnly ? own.read : own.write),

    /** `Agent.setToolApprovalMode`: see there for which run a looser mode reaches. */
    choose(next: ToolApprovalMode, to: { runId?: string | undefined } | undefined): void {
      const live = [...runs].filter((r) => !r.signal?.aborted)
      const going = live.filter((r) => r.started)
      // With no run named: the one that is going - none going, the one waiting to - if just one.
      const only = going.length ? going : live
      const given = to
        ? [...runs].filter((r) => to.runId !== undefined && r.runId === to.runId)
        : only.length === 1
          ? only
          : []
      // What the choice is compared with: the agent's mode, or where it was made if stricter.
      const before = given.reduce(
        (b, r) => ({
          write: stricter(b.write, r.modes.write, false),
          read: stricter(b.read, r.modes.read, true),
        }),
        fresh,
      )
      fresh = to?.runId === undefined ? both(next) : tighten(fresh, before, next)
      agent.mode = fresh.write
      own = to ? tighten(own, before, next) : both(next)
      for (const run of runs) {
        run.modes = given.includes(run) ? both(next) : tighten(run.modes, before, next)
      }
    },
  }
}

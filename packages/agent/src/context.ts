import { AsyncLocalStorage } from 'node:async_hooks'
import type { IApprovalController } from './approval.ts'
import type { RunControlPort } from './control.ts'
import type { IRunState } from './internal.ts'
import type { IJournalScope } from './journal.ts'
import type { ISharedLimits } from './shared-limits.ts'
import type { SiteRun } from './site-consent.ts'
import type { EventHandler, IPlanStep } from './types.ts'

export interface IRunContext {
  runId: string
  startedAt: number
  // Absolute path to this run's sandbox subdirectory. Created lazily by the
  // first tool that needs to spill binary content; consumers can probe it
  // via getCurrentRunSandbox() and write into it directly.
  sandboxDir: string
  // The run that owns `sandboxDir` and whether it has ended (and removed it). A run inside another
  // one (a helper, a graph node, a subagent) works in the same directory, so that what it wrote is
  // still there for its caller; only the owner removes it.
  sandboxOwner?: { ended: boolean }
  // The run's event sink (tags runId, accumulates usage). Set by the runner
  // once the run starts; tool wrappers (approval gate, find_tools, skills,
  // subagents) emit through it so their events land in the right run.
  emit?: EventHandler
  // The plan step currently executing, for events emitted from inside tools.
  currentStep?: IPlanStep
  // Mutable per-run state shared with the tool wrappers (usage, tool-call
  // count, discovered tools, active skills).
  state?: IRunState
  // The run's control, when the host passed one: subagents register here so they
  // can be listed and stopped.
  control?: RunControlPort
  // The run the HOST started: this run's own id, or - for a run started inside another run (a
  // helper, an in-process subagent) - that run's root. What config.sharedLimits is told.
  rootRunId?: string
  // The sharedLimits hook in force for the model calls of this run: its agent's own, else the
  // one of the run it runs inside (shared-limits.ts).
  sharedLimits?: ISharedLimits
  // persistence.journal: where this run's calls are recorded and replayed from (journal.ts). The
  // run the host started has the root scope; a run started inside one of its tool calls (a helper,
  // an in-process subagent) a scope of its own in the same journal.
  journal?: IJournalScope
  // The answers about sites (`egress.ask`) of the run the host started: a run started inside it
  // (a helper, a graph node, an in-process subagent) has the same ones.
  sites?: SiteRun
  // The approval gate of this run's agent: what a write made on the run's behalf, by a tool it
  // lent to a subagent, is judged by.
  approval?: IApprovalController
}

// Per-run context. Propagates through awaits, so any code reachable from
// runAgentLoop (planner, executor, MCP tool execute, retry sleeps, ...) can
// read the current runId without it being threaded through every function.
//
// Multi-session safety: each agent.run() call wraps its body in
// runContext.run(...), so concurrent runs on the same agent see different
// stores even when their async tasks interleave on the event loop.
export const runContext = new AsyncLocalStorage<IRunContext>()

export const getCurrentRunId = (): string | undefined => runContext.getStore()?.runId

// Absolute path to the active run's sandbox directory. Returns undefined
// when called outside of an agent.run() (e.g. setup code) - tools that need
// the path should treat undefined as "no sandbox, store in memory".
export const getCurrentRunSandbox = (): string | undefined => runContext.getStore()?.sandboxDir

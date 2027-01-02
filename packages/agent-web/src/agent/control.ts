import { copyPageContext, type PageContext } from '../page-context-shared.js'
import type { AgentEvent } from '../events.js'
import type { SharedRunBudget } from '../limits.js'
import type { TaskUndoJournal } from './task-undo-shared.js'

/**
 * Steering a run that is already going.
 *
 * `run()` takes one goal and returns when the run is over, so a host that wants to
 * say something mid-run — "actually use the staging database" — or stop one
 * subagent out of several has nothing to call. A `RunControl` is the handle: create
 * one, pass it as `run(goal, { control })`, and use it from anywhere while the run
 * is in flight.
 *
 * A message is not interrupt. The run never cuts a tool call short (it may be a
 * write): the message is held until the next boundary — the next tool-calling round
 * inside a step, or the end of the step — and is then shown to the model. At a step
 * boundary it also forces the replanner to look at the plan again, because a plan
 * made before the user spoke may no longer be the right one.
 */

/** One running subagent, as the host sees it. */
export interface SubagentInfo {
  id: string
  /** The subagent tool's `name`. */
  name: string
  task: string
  /** The profile the parent chose for this call, when it chose one. */
  profile?: string
  startedAt: number
  /** The subagent that started it; absent when the run itself did. */
  parentId?: string
  /** 1 for the run's own subagents, 2 for theirs, ... (set for helpers the model started). */
  depth?: number
  /** Set for a helper the model started with spawn_subagent: the role it was given, if any. */
  dynamic?: true
  role?: string
}

export interface RunControl {
  /**
   * Queue a message for the run. `false` when there is nothing to deliver it to — the text
   * is empty, or the run has already finished (send it as a new run instead).
   *
   * Accepted does not mean delivered: a message that arrives after the last boundary
   * (while the answer is being written) comes back in `RunResult.undelivered`, so the
   * host can send it next.
   *
   * `options.context`: what the user is looking at as they send it (see `run(goal, { context })`);
   * it replaces the run's context when the message is delivered.
   */
  send(text: string, options?: RunControlSendOptions): boolean
  /**
   * Messages sent and not yet delivered. Once the run is over: the ones it never got to show
   * a model, a graph's node included (the same list as `RunResult.undelivered`, which a run that threw cannot return).
   */
  pending(): string[]
  /** The subagents running under this run right now (a snapshot; `subagent.*` events are the stream). */
  subagents(): SubagentInfo[]
  /**
   * Stop ONE running subagent. Its delegation fails with a message the parent model can
   * route around, and the run carries on — unlike aborting the run, which stops everything.
   * `false` when no subagent with that id is running.
   */
  stopSubagent(id: string): boolean
}

export interface RunControlSendOptions {
  /** The page context sent with the message: replaces the run's when the message is delivered. */
  context?: PageContext
}

export interface QueuedMessage {
  id: string
  text: string
  /** The page context sent with it, as given (the run cleans it against its config). */
  context?: PageContext
  /** Set when another tab of the site sent it (the session relay), not this tab's host. */
  origin?: 'another-tab'
  /** The nodes of the graph that read it while it waits here for the wave's boundary (`steerOf`). */
  told?: string[]
  /** Tools that change something, called with success by such a node after it read this. */
  acted?: Record<string, string[]>
}

/** What the runner and the subagent tool use; deliberately not part of the public surface. */
export interface RunControlPort {
  /**
   * The run starts reading: from now on `send` announces itself. `restored`: the messages the
   * checkpoint of a resumed run still had queued, put before the ones sent since.
   */
  attach(emit: (event: AgentEvent) => void, restored?: readonly Omit<QueuedMessage, 'id'>[]): void
  /**
   * The run is over: whatever is still queued is returned, for the host to send as a
   * follow-up. It stays readable through `pending()` until the control serves another run.
   */
  detach(): string[]
  /** Take every queued message, oldest first; with `only`, those of them that are still queued. */
  drain(only?: readonly QueuedMessage[]): QueuedMessage[]
  /**
   * The messages still queued, left in the queue: what a node at work is told (`seed.steer`), and
   * what the graph editor is asked about (they leave the queue once its decision is on record).
   */
  peek(): readonly QueuedMessage[]
  /** The budget the run shares with others (a task board's), checked with its own limits. */
  budget?: SharedRunBudget
  /** The journal of the task the run is (a task board's with `undo`): its helpers write to it too. */
  undo?: TaskUndoJournal
  /** A subagent started under this run; returns what unregisters it. */
  registerSubagent(info: SubagentInfo, stop: () => void): () => void
  /** `send`, for a message another tab sent (the session relay): marked as such on its events. */
  sendFrom(text: string, origin: 'another-tab'): boolean
}

const ports = new WeakMap<RunControl, RunControlPort>()

const queuedEvent = (m: QueuedMessage): AgentEvent => ({
  type: 'message.queued',
  id: m.id,
  text: m.text,
  ...(m.origin ? { origin: m.origin } : {}),
})

/**
 * The internals of a control. Only ones made by `createRunControl()` have any: a hand-rolled
 * object that merely has the right methods would silently never be read, so it is refused.
 */
export const portOf = (control: RunControl | undefined): RunControlPort | undefined => {
  if (!control) return undefined
  const port = ports.get(control)
  if (!port) throw new TypeError('`control` must be created with createRunControl()')
  return port
}

export const createRunControl = (): RunControl => {
  let seq = 0
  let queue: QueuedMessage[] = []
  let emit: ((event: AgentEvent) => void) | undefined
  // Set when the run that read this control is over; a new run clears it.
  let ended = false
  const children = new Map<string, { info: SubagentInfo; stop: () => void }>()

  const queueMessage = (text: unknown, origin?: 'another-tab', raw?: unknown): boolean => {
    const clean = typeof text === 'string' ? text.trim() : ''
    if (!clean || ended) return false
    // Another tab's message carries no context: the relay never sends one.
    const context = origin ? undefined : copyPageContext(raw)
    const message: QueuedMessage = {
      id: `msg-${(seq += 1)}`,
      text: clean,
      ...(origin ? { origin } : {}),
      ...(context ? { context } : {}),
    }
    queue.push(message)
    emit?.(queuedEvent(message))
    return true
  }
  const control: RunControl = {
    send: (text, options) => queueMessage(text, undefined, options?.context),
    pending: () => queue.map((m) => m.text),
    subagents: () =>
      [...children.values()].map((c) => c.info).sort((a, b) => a.startedAt - b.startedAt),
    stopSubagent(id) {
      const child = children.get(id)
      if (!child) return false
      child.stop()
      return true
    },
  }

  ports.set(control, {
    attach(next, restored) {
      // A control that already served a run starts clean: what that run never delivered went
      // back to the host, and must not be announced again for this one.
      if (ended) {
        queue = []
        children.clear()
      }
      if (restored?.length)
        queue = [...restored.map((m) => ({ ...m, id: `msg-${(seq += 1)}` })), ...queue]
      emit = next
      ended = false
      // Said before the run started reading: announce them now, in order.
      for (const m of queue) next(queuedEvent(m))
    },
    detach() {
      emit = undefined
      ended = true
      children.clear()
      // One that a node read is not undelivered, though the run ended before its wave did.
      queue = queue.filter((m) => !m.told?.length)
      return queue.map((m) => m.text)
    },
    drain(only) {
      const out = only ? queue.filter((m) => only.includes(m)) : queue
      queue = only ? queue.filter((m) => !only.includes(m)) : []
      return out
    },
    peek: () => [...queue],
    sendFrom: (text, origin) => queueMessage(text, origin),
    registerSubagent(info, stop) {
      children.set(info.id, { info, stop })
      return () => {
        children.delete(info.id)
      }
    },
  })
  return control
}

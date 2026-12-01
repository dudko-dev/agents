// `@dudko.dev/agent-web-svelte`: the in-browser agent as a Svelte store. A THIN binding of
// `@dudko.dev/agent-web-ui/controller`'s `createAgentController` - it adds the store contract, the
// lifecycle (the controller made for the first subscriber, disposed after the last) and derived
// stores; everything the agent does is the controller's. No `.svelte` file, no rune, no import of
// `svelte` at run time: plain ESM that Svelte 4 and Svelte 5 read through the store contract.
import type { Agent, BrowserAgentConfig } from '@dudko.dev/agent-web'
import type { ApprovalView, ChatMessage, PendingQuestion } from '@dudko.dev/agent-web-ui'
import {
  createAgentController,
  createInitialAgentSnapshot,
  type AgentController,
  type AgentControllerActions,
  type AgentControllerOptions,
  type AgentControllerSnapshot,
} from '@dudko.dev/agent-web-ui/controller'

export type {
  AgentControllerActions,
  AgentControllerOptions,
  AgentControllerSnapshot,
  AppToolCall,
  ApproveOptions,
  RunGoalOptions,
} from '@dudko.dev/agent-web-ui/controller'
import { createPageContextCollector } from '@dudko.dev/agent-web-ui/controller'

// What `pageContextCollector` answers before there is a controller: it shares nothing.
const noPageContext = createPageContextCollector(() => undefined)

export type { PendingQuestion } from '@dudko.dev/agent-web-ui'

/**
 * Svelte's store contract (`svelte/store`'s `Readable`, the same in Svelte 4 and 5): `subscribe`
 * calls `run` at once with the current value, then after every change, and returns the
 * unsubscribe. `invalidate` (what `svelte/store`'s `derived` passes) is called before `run`.
 */
export interface Readable<T> {
  subscribe: (run: (value: T) => void, invalidate?: () => void) => () => void
}

/**
 * The controller's options (`autoStart`, `onEvent`, `maxEvents`, `appToolGrants`, `approvals`,
 * `questions`, `followUp`, `watch`): see `AgentControllerOptions` in
 * `@dudko.dev/agent-web-ui/controller`. Each is read where it is used.
 */
export type CreateAgentOptions = AgentControllerOptions

/**
 * What `createAgent` returns: a readable store of the controller's snapshot (`$agent`), the
 * controller's methods (plain functions: destructure them freely), derived stores, `select`,
 * `update` and `destroy`.
 */
export interface AgentStore extends Readable<AgentControllerSnapshot>, AgentControllerActions {
  /** The agent is built and nothing runs. */
  readonly isReady: Readable<boolean>
  /** A run is in flight (this tab's, or this conversation's in another tab). */
  readonly isRunning: Readable<boolean>
  /** The transcript. */
  readonly messages: Readable<ChatMessage[]>
  /** Tool calls waiting for the person's consent (`approve` / `deny`). */
  readonly pendingApprovals: Readable<ApprovalView[]>
  /** The model's questions waiting for the person (`answerQuestion`). */
  readonly pendingQuestions: Readable<PendingQuestion[]>
  /** `idle` | `initializing` | `ready` | `running` | `error`. */
  readonly status: Readable<AgentControllerSnapshot['status']>
  /**
   * A store of one part of the snapshot: `run` is called only when `pick`'s result changes
   * (`Object.is`; an array is the same when its items are).
   */
  select: <T>(pick: (snapshot: AgentControllerSnapshot) => T) => Readable<T>
  /**
   * Take a new config (and, when given, new options - they replace the old ones whole). A NEW
   * config object builds a new agent (the transcript stays); the same object only applies the
   * options. Call it with the latest config whenever it may have changed (`$effect`, `$:`).
   * Without a live controller, the next one is made from it.
   */
  update: (config: BrowserAgentConfig, options?: CreateAgentOptions) => void
  /**
   * End the store for good: the controller disposed now (the run aborted, its requests answered,
   * the other-tab channels closed), subscribers let go, every method a no-op. For a store that
   * lives outside components; one a component reads ends with its last subscriber on its own.
   */
  destroy: () => void
  /** The built agent, once ready (`undefined` without a live controller). */
  readonly agent: Agent | undefined
  /** Whether `destroy` was called. */
  readonly destroyed: boolean
}

type Listener = {
  run: (value: AgentControllerSnapshot) => void
  invalidate?: (next: AgentControllerSnapshot) => void
  /** The last value this subscriber was given (so it never hears the same one twice). */
  seen?: AgentControllerSnapshot
}

/** `Object.is`, and arrays with the same items are the same. */
const same = (a: unknown, b: unknown): boolean =>
  Object.is(a, b) ||
  (Array.isArray(a) &&
    Array.isArray(b) &&
    a.length === b.length &&
    a.every((item, i) => Object.is(item, b[i])))

/** A listener's throw must not keep the others from hearing of the change (as the controller). */
const safely = (fn: () => void): void => {
  try {
    fn()
  } catch (err) {
    queueMicrotask(() => {
      throw err
    })
  }
}

/**
 * The agent as a Svelte store. `$agent` is the controller's snapshot (`messages`, `status`,
 * `isReady`, `isRunning`, `pendingApprovals`, `pendingQuestions`, the plan, the steps, usage, …);
 * the controller's methods are on the store.
 *
 * Lifecycle: nothing is built until the store has a subscriber. The controller (the agent, its
 * other-tab channels) is made a microtask after the first subscriber arrives, and disposed a
 * microtask after the last one leaves - so a component that reads `$agent` owns it: mounted, the
 * agent is built; unmounted, the run is aborted and nothing is left. A server render subscribes
 * and unsubscribes in one tick, so it never makes one. `destroy()` ends the store at once.
 *
 * ```svelte
 * <script>
 *   import { createAgent } from '@dudko.dev/agent-web-svelte'
 *   const agent = createAgent({ model, credentials, toolApproval: { mode: 'ask-writes' } })
 * </script>
 * {#each $agent.messages as m (m.id)}<p>{m.content}</p>{/each}
 * <button disabled={!$agent.isReady} onclick={() => agent.run('Hello')}>Run</button>
 * ```
 */
export const createAgent = (
  config: BrowserAgentConfig,
  options: CreateAgentOptions = {},
): AgentStore => {
  let latestConfig = config
  let latestOptions = options
  let controller: AgentController | undefined
  let unlisten: (() => void) | undefined
  let destroyed = false
  let value: AgentControllerSnapshot = createInitialAgentSnapshot(config)
  const listeners = new Set<Listener>()
  // Calls that change the view or the agent to come, made while there is no controller (between
  // a subscriber's arrival and the controller's making - an `onMount` runs there): they reach
  // the next controller, in order.
  const early: ((made: AgentController) => void)[] = []

  const set = (next: AgentControllerSnapshot): void => {
    if (next === value) return
    value = next
    const now = [...listeners]
    for (const l of now) if (l.invalidate) safely(() => l.invalidate?.(next))
    for (const l of now) {
      // Gone meanwhile, or already given this value (a subscriber changed the store again).
      if (!listeners.has(l) || l.seen === value) continue
      l.seen = value
      const given = value
      safely(() => l.run(given))
    }
  }

  // ── the controller's life: made for the first subscriber, disposed after the last ──
  const make = (): void => {
    const made = createAgentController(latestConfig, latestOptions)
    controller = made
    unlisten = made.subscribe(() => set(made.getSnapshot()))
    for (const call of early.splice(0)) call(made)
    set(made.getSnapshot())
  }
  const teardown = (): void => {
    const made = controller
    if (!made) return
    unlisten?.()
    unlisten = undefined
    controller = undefined
    made.dispose()
  }
  // One reconcile a microtask after the subscribers changed: a leave and a return in the same
  // tick (a `{#key}` block, `get(agent)`) keep the controller; a server render makes none.
  let ticket = 0
  const reconcile = (): void => {
    const mine = (ticket += 1)
    queueMicrotask(() => {
      if (mine !== ticket || destroyed) return
      if (listeners.size > 0 && !controller) make()
      else if (listeners.size === 0 && controller) {
        teardown()
        // Without a controller the store is what a new one starts from.
        value = createInitialAgentSnapshot(latestConfig)
      }
    })
  }

  const listen = (listener: Listener): (() => void) => {
    if (destroyed) {
      listener.run(value)
      return () => {}
    }
    listeners.add(listener)
    listener.seen = value
    listener.run(value)
    if (listeners.size === 1 || !controller) reconcile()
    let on = true
    return () => {
      if (!on) return
      on = false
      listeners.delete(listener)
      if (listeners.size === 0) reconcile()
    }
  }

  const subscribe: AgentStore['subscribe'] = (run, invalidate) =>
    listen({ run, ...(invalidate ? { invalidate: () => invalidate() } : {}) })

  const select = <T>(pick: (snapshot: AgentControllerSnapshot) => T): Readable<T> => ({
    subscribe: (run, invalidate) => {
      let last: T
      let has = false
      return listen({
        run: (snapshot) => {
          const next = pick(snapshot)
          if (has && same(next, last)) return
          has = true
          last = next
          run(next)
        },
        // `derived` counts an invalidate as a change to wait for: only when there will be one.
        ...(invalidate
          ? {
              invalidate: (next: AgentControllerSnapshot) => {
                if (!has || !same(pick(next), last)) invalidate()
              },
            }
          : {}),
      })
    },
  })

  // ── the methods: the controller's, reached through whichever one is live ──
  const live = (): AgentController | undefined => controller
  const later = (call: (made: AgentController) => void): void => {
    if (destroyed) return
    if (controller) call(controller)
    else early.push(call)
  }
  const needed = (): AgentController => {
    if (!controller) throw new Error('The agent is not ready')
    return controller
  }
  const actions: AgentControllerActions = {
    run: async (goal, runOptions) => live()?.run(goal, runOptions),
    stop: () => live()?.stop(),
    stopRemote: () => live()?.stopRemote(),
    send: (text, sendOptions) => live()?.send(text, sendOptions) ?? false,
    previewPageContext: () => live()?.previewPageContext(),
    pageContextCollector: () => live()?.pageContextCollector() ?? noPageContext,
    sendRemote: (text) => live()?.sendRemote(text) ?? false,
    stopSubagent: (id) => live()?.stopSubagent(id) ?? false,
    forgetSkill: async (name) => (await live()?.forgetSkill(name)) ?? false,
    sendUndelivered: () => live()?.sendUndelivered(),
    discardUndelivered: () => later((made) => made.discardUndelivered()),
    reset: () => later((made) => made.reset()),
    reload: () => later((made) => made.reload()),
    approve: (id, approveOptions) => live()?.approve(id, approveOptions),
    deny: (id, reason) => live()?.deny(id, reason),
    answerQuestion: (id, answer) => live()?.answerQuestion(id, answer) ?? false,
    setApprovalMode: (mode) => later((made) => made.setApprovalMode(mode)),
    approveAppToolCall: async (call, signal) => needed().approveAppToolCall(call, signal),
    sampleForApp: async (request, approve, signal) =>
      needed().sampleForApp(request, approve, signal),
    compact: async () => live()?.compact(),
    loadChat: (chat) => later((made) => made.loadChat(chat)),
  }

  const update: AgentStore['update'] = (nextConfig, nextOptions) => {
    if (destroyed) return
    const rebuild = nextConfig !== latestConfig
    latestConfig = nextConfig
    if (nextOptions) latestOptions = nextOptions
    if (controller) controller.update(nextConfig, { options: latestOptions, rebuild })
    else if (rebuild) set(createInitialAgentSnapshot(nextConfig))
  }

  const destroy = (): void => {
    if (destroyed) return
    destroyed = true
    ticket += 1
    early.length = 0
    teardown()
    listeners.clear()
  }

  return {
    subscribe,
    ...actions,
    isReady: select((s) => s.isReady),
    isRunning: select((s) => s.isRunning),
    messages: select((s) => s.messages),
    pendingApprovals: select((s) => s.pendingApprovals),
    pendingQuestions: select((s) => s.pendingQuestions),
    status: select((s) => s.status),
    select,
    update,
    destroy,
    get agent() {
      return controller?.agent
    },
    get destroyed() {
      return destroyed
    },
  }
}

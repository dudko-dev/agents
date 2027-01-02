// `@dudko.dev/agent-web-svelte`: the in-browser agent as a Svelte store. A THIN binding of
// `@dudko.dev/agent-web-ui/controller`'s `createAgentController` - it adds the store contract, the
// lifecycle (the controller made for the first subscriber, disposed after the last) and derived
// stores; everything the agent does is the controller's. No `.svelte` file, no rune, no import of
// `svelte` at run time: plain ESM that Svelte 4 and Svelte 5 read through the store contract.
import type { Agent, BrowserAgentConfig } from '@dudko.dev/agent-web'
import type {
  ApprovalView,
  ChatMessage,
  PendingQuestion,
  ThinkingChoice,
} from '@dudko.dev/agent-web-ui'
import {
  createAgentController,
  createInitialAgentSnapshot,
  type AgentController,
  type AgentControllerMethods,
  type AgentControllerOptions,
  type AgentControllerSnapshot,
  type HiddenChatFollower,
} from '@dudko.dev/agent-web-ui/controller'

export type {
  AgentController,
  AgentControllerActions,
  AgentControllerMethods,
  AgentControllerOptions,
  AgentControllerSnapshot,
  AgentRunInfo,
  AgentRunOutcome,
  AppToolCall,
  ForgetSessionOptions,
  ApproveOptions,
  ChatActivity,
  ChatExchange,
  HiddenChatFollower,
  RunGoalOptions,
  RunRefusal,
} from '@dudko.dev/agent-web-ui/controller'
export type { ChatView } from '@dudko.dev/agent-web-ui'
import { createPageContextCollector } from '@dudko.dev/agent-web-ui/controller'

// What `pageContextCollector` answers before there is a controller: it shares nothing.
const noPageContext = createPageContextCollector(() => undefined)

export type { PendingQuestion } from '@dudko.dev/agent-web-ui'

import { controllerStore, type Readable } from './store.js'

export type { Readable } from './store.js'

/**
 * The controller's options (`autoStart`, `onEvent`, `onRunEvent`, `onRunEnd`, `maxEvents`,
 * `appToolGrants`, `approvals`, `questions`, `followUp`, `watch`): see `AgentControllerOptions` in
 * `@dudko.dev/agent-web-ui/controller`. Each is read where it is used.
 */
export type CreateAgentOptions = AgentControllerOptions

/**
 * What `createAgent` returns: a readable store of the controller's snapshot (`$agent`), the
 * controller's methods (plain functions: destructure them freely), derived stores, `select`,
 * `update` and `destroy`.
 */
export interface AgentStore extends Readable<AgentControllerSnapshot>, AgentControllerMethods {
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
   * The thinking level for the NEXT run (`setThinking`): `'auto'` (nothing sent: the agent's
   * config decides; the default), `'off'`, `'low'`, `'medium'`, `'high'`.
   */
  readonly thinking: Readable<ThinkingChoice>
  /**
   * The levels offered (the `thinkingLevels` option; default all). `setThinkingLevels` offers
   * others on the live chat: a level no longer offered becomes `'auto'`, nothing is rebuilt.
   */
  readonly thinkingLevels: Readable<ThinkingChoice[]>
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
  /**
   * The live controller underneath (`undefined` without one). For what the store and its methods
   * do not cover: a voice conversation's `askAboutWrites`, `record`, `showSpoken`, `markHeard`
   * and `decide`.
   * Read it where it is used: a new one is made after the last subscriber left. `dispose` is the
   * store's to call.
   */
  readonly controller: AgentController | undefined
  /** Whether `destroy` was called. */
  readonly destroyed: boolean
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
 * With `backgroundRuns` a chat goes on answering after another is opened: `$agent.chats` marks
 * it, `runRefusal()` asks whether a run may start, `followHiddenChats` hands those chats to
 * whoever saves them.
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
  // Who follows the chats answered unseen, and how to leave the controller there is now: each
  // controller the store makes is followed by all of them.
  const followers = new Map<HiddenChatFollower, () => void>()
  const store = controllerStore<AgentControllerSnapshot, AgentController>(
    () => {
      const made = createAgentController(latestConfig, latestOptions)
      for (const follower of followers.keys())
        followers.set(follower, made.followHiddenChats(follower))
      return made
    },
    () => createInitialAgentSnapshot(latestConfig, latestOptions),
  )
  const { select, set, later } = store
  const live = store.live

  // ── the methods: the controller's, reached through whichever one is live ──
  const needed = (): AgentController => {
    const controller = live()
    if (!controller) throw new Error('The agent is not ready')
    return controller
  }
  const actions: AgentControllerMethods = {
    run: async (goal, runOptions) => live()?.run(goal, runOptions),
    stop: () => live()?.stop(),
    stopAll: () => live()?.stopAll(),
    stopChat: (sessionId) => live()?.stopChat(sessionId),
    runRefusal: (of) => live()?.runRefusal(of),
    followHiddenChats: (follower) => {
      if (store.destroyed) return () => {}
      followers.get(follower)?.()
      followers.set(follower, live()?.followHiddenChats(follower) ?? (() => {}))
      return () => {
        followers.get(follower)?.()
        followers.delete(follower)
      }
    },
    stopRemote: () => live()?.stopRemote(),
    send: (text, sendOptions) => live()?.send(text, sendOptions) ?? false,
    previewPageContext: () => live()?.previewPageContext(),
    pageContextCollector: () => live()?.pageContextCollector() ?? noPageContext,
    sendRemote: (text) => live()?.sendRemote(text) ?? false,
    stopSubagent: (id) => live()?.stopSubagent(id) ?? false,
    forgetSkill: async (name) => (await live()?.forgetSkill(name)) ?? false,
    // The chat in view's own language: there is none before there is a controller.
    getChatLanguage: (sessionId) => live()?.getChatLanguage(sessionId) ?? 'app',
    setChatLanguage: (language, sessionId) => live()?.setChatLanguage(language, sessionId) ?? false,
    sendUndelivered: () => live()?.sendUndelivered(),
    discardUndelivered: () => later((made) => made.discardUndelivered()),
    reset: () => later((made) => made.reset()),
    // Before there is a controller: asked of it once it is made.
    forgetSession: (sessionId, forgetting) =>
      new Promise((resolve, reject) =>
        later((made) => made.forgetSession(sessionId, forgetting).then(resolve, reject)),
      ),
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
    // Kept in the options too: a controller made again (a new first subscriber) starts with it.
    setThinking: (level) => {
      if (store.destroyed) return false
      const controller = live()
      const taken = controller
        ? controller.setThinking(level)
        : createInitialAgentSnapshot(latestConfig, latestOptions).thinkingLevels.includes(level)
      if (!taken) return false
      latestOptions = { ...latestOptions, thinking: level }
      if (!controller) set(createInitialAgentSnapshot(latestConfig, latestOptions))
      return true
    },
    // Kept in the options too, with the level they leave: a controller made again starts with them.
    setThinkingLevels: (levels) => {
      if (store.destroyed) return
      const controller = live()
      latestOptions = { ...latestOptions, thinkingLevels: [...levels] }
      if (controller) {
        controller.setThinkingLevels(levels)
        latestOptions = { ...latestOptions, thinking: controller.getSnapshot().thinking }
      } else set(createInitialAgentSnapshot(latestConfig, latestOptions))
    },
  }

  const update: AgentStore['update'] = (nextConfig, nextOptions) => {
    if (store.destroyed) return
    const rebuild = nextConfig !== latestConfig
    latestConfig = nextConfig
    if (nextOptions) latestOptions = nextOptions
    const controller = live()
    if (controller) controller.update(nextConfig, { options: latestOptions, rebuild })
    else if (rebuild || nextOptions) set(createInitialAgentSnapshot(nextConfig, latestOptions))
  }

  return {
    subscribe: store.subscribe,
    ...actions,
    isReady: select((s) => s.isReady),
    isRunning: select((s) => s.isRunning),
    messages: select((s) => s.messages),
    pendingApprovals: select((s) => s.pendingApprovals),
    pendingQuestions: select((s) => s.pendingQuestions),
    status: select((s) => s.status),
    thinking: select((s) => s.thinking),
    thinkingLevels: select((s) => s.thinkingLevels),
    select,
    update,
    destroy: store.destroy,
    get agent() {
      return live()?.agent
    },
    get controller() {
      return live()
    },
    get destroyed() {
      return store.destroyed
    },
  }
}

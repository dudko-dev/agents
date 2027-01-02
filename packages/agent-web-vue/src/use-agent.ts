// `useAgent` for Vue 3: `@dudko.dev/agent-web-ui/controller`'s `createAgentController` and Vue's
// reactivity - nothing else. The controller is the agent (its build, its events folded into a
// snapshot, run / stop / steer, consent, questions, other tabs); this file only creates it at the
// right moment, mirrors its snapshot into a `shallowRef`, hands it the latest config and options,
// and disposes it with the scope. A change to what the agent does is made in the controller.
import {
  computed,
  getCurrentInstance,
  getCurrentScope,
  onBeforeMount,
  onScopeDispose,
  shallowReadonly,
  shallowRef,
  toRaw,
  toValue,
  watch,
  type ComputedRef,
  type MaybeRefOrGetter,
  type ShallowRef,
} from 'vue'
import type { Agent, BrowserAgentConfig, ToolApprovalMode } from '@dudko.dev/agent-web'
import type { ApprovalView, ChatMessage, ThinkingChoice } from '@dudko.dev/agent-web-ui'
import {
  createAgentController,
  createInitialAgentSnapshot,
  type AgentController,
  type AgentControllerMethods,
  type AgentControllerOptions,
  type AgentControllerSnapshot,
} from '@dudko.dev/agent-web-ui/controller'
import { createPageContextCollector } from '@dudko.dev/agent-web-ui/controller'

// What `pageContextCollector` answers before there is a controller: it shares nothing.
const noPageContext = createPageContextCollector(() => undefined)

/** `useAgent`'s options: the controller's (`onEvent`, `autoStart`, `approvals`, …). */
export type UseAgentOptions = AgentControllerOptions

/** What `useAgent` returns: the agent's state as refs, and the controller's methods. */
export interface UseAgentReturn extends AgentControllerMethods {
  /**
   * Everything a view renders (the controller's snapshot: `AgentUiState` plus `isRunning`,
   * `isReady`, `pendingApprovals`, `pendingQuestions`, `approvalMode`, `sessionId`; with
   * `backgroundRuns`, `chats` says what goes on in the chats not shown). Read-only; a
   * new frozen object on every change, the same object (and no update) while nothing changes.
   */
  state: Readonly<ShallowRef<AgentControllerSnapshot>>
  /** `state.status`: `'idle' | 'initializing' | 'ready' | 'running' | 'error'`. */
  status: ComputedRef<AgentControllerSnapshot['status']>
  /** The agent is built and nothing runs. */
  isReady: ComputedRef<boolean>
  /** A run of this tab, or of this conversation in another tab, is going on. */
  isRunning: ComputedRef<boolean>
  /** The transcript. */
  messages: ComputedRef<ChatMessage[]>
  /** Tool calls waiting for the person's consent: answer with `approve` / `deny`. */
  pendingApprovals: ComputedRef<ApprovalView[]>
  /** The model's questions waiting for the person: answer with `answerQuestion`. */
  pendingQuestions: ComputedRef<AgentControllerSnapshot['pendingQuestions']>
  /** The consent policy in effect (`setApprovalMode` changes it). */
  approvalMode: ComputedRef<ToolApprovalMode>
  /**
   * The thinking level for the NEXT run (`setThinking` changes it): `'auto'` - nothing sent, the
   * agent's config decides; the default -, `'off'`, `'low'`, `'medium'`, `'high'`.
   */
  thinking: ComputedRef<ThinkingChoice>
  /**
   * The levels offered (the `thinkingLevels` option; default all). `setThinkingLevels` - or a new
   * `thinkingLevels` in `options` - offers others on the live chat: a level no longer offered
   * becomes `'auto'`, nothing is rebuilt.
   */
  thinkingLevels: ComputedRef<ThinkingChoice[]>
  /** The built agent, once ready (`undefined` before, while rebuilding, after a failure). */
  agent: Readonly<ShallowRef<Agent | undefined>>
  /**
   * The controller underneath, once made (`undefined` before the mount and on the server). For
   * what the refs and methods do not cover: a voice conversation's `askAboutWrites`, `record`,
   * `showSpoken`, `markHeard` and `decide`. `dispose` is the scope's to call.
   */
  controller: Readonly<ShallowRef<AgentController | undefined>>
}

/** Whether this runs where there is no page: a server render, a test without a DOM. */
const noPage = (): boolean => typeof window === 'undefined'

/**
 * The in-browser agent as Vue 3 state. Call it in a component's `setup` (or `<script setup>`) or
 * inside an `effectScope`:
 *
 * - `config` - a value, a `Ref` or a getter (`MaybeRefOrGetter`). A NEW object builds a new
 *   agent (the transcript stays); the same object never does. Keep it stable: a `shallowRef` you
 *   replace, a `computed`, or a constant.
 * - `options` - a value, a `Ref` or a getter: a new value is handed over live, without a rebuild
 *   (a changed `autoStart` rebuilds). With `backgroundRuns` a chat goes on answering after
 *   another is opened: `state.chats` marks it, `runRefusal` asks whether a run may start.
 *
 * The controller is created in `onBeforeMount` in a component (Vue never runs it on the server)
 * and at once in an `effectScope` (only where there is a `window`); until then the state is
 * `createInitialAgentSnapshot(config)`. It is disposed in `onScopeDispose`: the component
 * unmounting, or `scope.stop()`.
 */
export const useAgent = (
  config: MaybeRefOrGetter<BrowserAgentConfig>,
  options: MaybeRefOrGetter<UseAgentOptions | undefined> = undefined,
): UseAgentReturn => {
  if (!getCurrentScope())
    throw new Error(
      'useAgent() needs a component setup() or an effectScope(): it is disposed with it',
    )
  const configOf = (): BrowserAgentConfig => toRaw(toValue(config))
  const optionsOf = (): UseAgentOptions => toRaw(toValue(options)) ?? {}

  const state = shallowRef<AgentControllerSnapshot>(
    createInitialAgentSnapshot(configOf(), optionsOf()),
  )
  const agent = shallowRef<Agent | undefined>(undefined)
  const controllerRef = shallowRef<AgentController | undefined>(undefined)
  let controller: AgentController | undefined
  let disposed = false
  let unsubscribe = (): void => {}
  // Calls that change the view or the agent to come, made before the controller exists (in
  // `setup`, before the mount): replayed on it in order, as React's `useAgent` does.
  const early: ((made: AgentController) => void)[] = []

  const start = (): void => {
    if (disposed || controller) return
    const made = createAgentController(configOf(), optionsOf())
    controller = made
    const read = (): void => {
      // A shallowRef set to the same object triggers nothing: no update without a change.
      state.value = made.getSnapshot()
      agent.value = made.agent
    }
    unsubscribe = made.subscribe(read)
    read()
    for (const call of early.splice(0)) call(made)
    controllerRef.value = made
  }

  // A new config object: a new agent. The same object (a getter that returns it again) never.
  watch(
    configOf,
    (next) => {
      if (controller) controller.update(next)
      else state.value = createInitialAgentSnapshot(next, optionsOf())
    },
    { flush: 'sync' },
  )
  // New options: handed over live, the agent kept.
  watch(optionsOf, (next) => controller?.update(configOf(), { options: next, rebuild: false }), {
    flush: 'sync',
  })

  if (getCurrentInstance()) onBeforeMount(start)
  else if (!noPage()) start()

  onScopeDispose(() => {
    disposed = true
    early.length = 0
    unsubscribe()
    controller?.dispose()
  })

  const c = (): AgentController | undefined => controller
  const later = (call: (made: AgentController) => void): void => {
    if (disposed) return
    if (controller) call(controller)
    else early.push(call)
  }
  const notReady = (): never => {
    throw new Error('The agent is not ready')
  }
  const actions: AgentControllerMethods = {
    run: async (goal, runOptions) => c()?.run(goal, runOptions),
    stop: () => c()?.stop(),
    stopAll: () => c()?.stopAll(),
    stopChat: (sessionId) => c()?.stopChat(sessionId),
    runRefusal: (of) => c()?.runRefusal(of),
    // Before there is a controller: followed once it is made.
    followHiddenChats: (follower) => {
      let off: (() => void) | undefined
      let left = false
      later((made) => {
        if (!left) off = made.followHiddenChats(follower)
      })
      return () => {
        left = true
        off?.()
      }
    },
    stopRemote: () => c()?.stopRemote(),
    send: (text, sendOptions) => c()?.send(text, sendOptions) ?? false,
    previewPageContext: () => c()?.previewPageContext(),
    pageContextCollector: () => c()?.pageContextCollector() ?? noPageContext,
    sendRemote: (text) => c()?.sendRemote(text) ?? false,
    stopSubagent: (id) => c()?.stopSubagent(id) ?? false,
    forgetSkill: async (name) => (await c()?.forgetSkill(name)) ?? false,
    // The chat in view's own language: there is none before there is a controller.
    getChatLanguage: (sessionId) => c()?.getChatLanguage(sessionId) ?? 'app',
    setChatLanguage: (language, sessionId) => c()?.setChatLanguage(language, sessionId) ?? false,
    sendUndelivered: () => c()?.sendUndelivered(),
    discardUndelivered: () => later((made) => made.discardUndelivered()),
    reset: () => later((made) => made.reset()),
    // Before there is a controller: asked of it once it is made.
    forgetSession: (sessionId, forgetting) =>
      new Promise((resolve, reject) =>
        later((made) => made.forgetSession(sessionId, forgetting).then(resolve, reject)),
      ),
    reload: () => later((made) => made.reload()),
    approve: (id, opts) => c()?.approve(id, opts),
    deny: (id, reason) => c()?.deny(id, reason),
    answerQuestion: (id, answer) => c()?.answerQuestion(id, answer) ?? false,
    setApprovalMode: (mode) => later((made) => made.setApprovalMode(mode)),
    approveAppToolCall: async (call, signal) =>
      (c() ?? notReady()).approveAppToolCall(call, signal),
    sampleForApp: async (request, approve, signal) =>
      (c() ?? notReady()).sampleForApp(request, approve, signal),
    compact: async () => c()?.compact(),
    loadChat: (chat) => later((made) => made.loadChat(chat)),
    // Before the controller: taken when the level is offered, and handed to it once it is made.
    setThinking: (level) => {
      if (disposed) return false
      if (controller) return controller.setThinking(level)
      if (!state.value.thinkingLevels.includes(level)) return false
      early.push((made) => made.setThinking(level))
      return true
    },
    // Before the controller: shown at once, and handed to it once it is made.
    setThinkingLevels: (levels) => {
      if (disposed) return
      if (controller) return controller.setThinkingLevels(levels)
      const now = state.value
      state.value = createInitialAgentSnapshot(configOf(), {
        ...optionsOf(),
        thinking: now.thinking,
        thinkingLevels: levels,
      })
      early.push((made) => made.setThinkingLevels(levels))
    },
  }

  return {
    state: shallowReadonly(state) as Readonly<ShallowRef<AgentControllerSnapshot>>,
    status: computed(() => state.value.status),
    isReady: computed(() => state.value.isReady),
    isRunning: computed(() => state.value.isRunning),
    messages: computed(() => state.value.messages),
    pendingApprovals: computed(() => state.value.pendingApprovals),
    pendingQuestions: computed(() => state.value.pendingQuestions),
    approvalMode: computed(() => state.value.approvalMode),
    thinking: computed(() => state.value.thinking),
    thinkingLevels: computed(() => state.value.thinkingLevels),
    agent: shallowReadonly(agent) as Readonly<ShallowRef<Agent | undefined>>,
    controller: shallowReadonly(controllerRef) as Readonly<ShallowRef<AgentController | undefined>>,
    ...actions,
  }
}

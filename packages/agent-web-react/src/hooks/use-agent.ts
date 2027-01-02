import { createPageContextCollector } from '@dudko.dev/agent-web-ui'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { DependencyList } from 'react'
import type { Agent, BrowserAgentConfig } from '@dudko.dev/agent-web'
import {
  createAgentController,
  createInitialAgentSnapshot,
  type AgentController,
  type AgentControllerMethods,
  type AgentControllerOptions,
  type AgentControllerSnapshot,
} from '@dudko.dev/agent-web-ui/controller'
import { createHiddenRelay } from './hidden-chats.js'

export type {
  AgentRunInfo,
  AgentRunOutcome,
  AppToolCall,
  ApproveOptions,
  ChatActivity,
  HiddenChatFollower,
  RunGoalOptions,
  RunRefusal,
} from '@dudko.dev/agent-web-ui/controller'
export type { ChatView } from '@dudko.dev/agent-web-ui'

/**
 * The controller's options (`@dudko.dev/agent-web-ui/controller`'s `AgentControllerOptions`:
 * `onEvent`, `onRunEvent`, `onRunEnd`, `autoStart`, `maxEvents`, `appToolGrants`, `approvals`,
 * `questions`, `followUp`, `watch`, `thinking`, `thinkingLevels`, `backgroundRuns`,
 * `onApprovalModeChosen`, `runsHeld`), plus
 * `deps`. Each is read where it is used, so a new value takes effect without a rebuild (`autoStart` rebuilds): a new
 * `thinkingLevels` is offered on the live chat (the controller's `setThinkingLevels`; the agent,
 * the session and the composer's draft stay).
 */
// What `pageContextCollector` answers before there is a controller: it shares nothing.
const noPageContext = createPageContextCollector(() => undefined)

export interface UseAgentOptions extends AgentControllerOptions {
  /**
   * Rebuild the agent when any of these values change — compared like a
   * `useEffect` dependency array (so it must keep a stable length across
   * renders). Default: build once on mount. Bump this when you switch
   * model/provider so a fresh agent is constructed with the new config.
   *
   * Keep dynamic config (`tools`, `describeState`) referentially stable across
   * renders (e.g. via `useRef`/`useCallback`) so it survives without a rebuild.
   */
  deps?: DependencyList
}

/** The controller's methods as the hook hands them out, and `getSnapshot`. */
export interface UseAgentMethods extends AgentControllerMethods {
  /** The controller's snapshot as it is now, also before the render that shows it. */
  getSnapshot: () => AgentControllerSnapshot
}

/**
 * What `useAgent` returns: the controller's snapshot (the `AgentUiState`, `isRunning`, `isReady`,
 * `pendingApprovals`, `pendingQuestions`, `approvalMode`, `sessionId`, `thinking`,
 * `thinkingLevels`, `chats`, `backgroundRuns`), its methods (each stable
 * for the component's life) and the built `agent`. Documented field by field on
 * `AgentControllerSnapshot` / `AgentControllerActions` / `AgentController`. A follower of
 * `followHiddenChats` is also told of the chats that ended while nobody followed.
 */
export interface UseAgentReturn extends AgentControllerSnapshot, UseAgentMethods {
  /** The built agent, once ready. */
  agent: Agent | undefined
  /**
   * The controller itself (`@dudko.dev/agent-web-ui/controller`), once the component has mounted:
   * for what drives the same chat beside the component, e.g. `createVoiceChat`.
   */
  agentController?: AgentController
}

/**
 * The primary React binding for `@dudko.dev/agent-web`. Builds the agent from a
 * {@link BrowserAgentConfig}, streams its typed events into a renderable
 * {@link AgentUiState} (plan, steps, tool calls, thoughts, consent requests,
 * subagents, streamed final answer, token usage, model-load progress and a chat
 * transcript), and exposes `run` / `stop` / `reset` / `reload` plus consent
 * (`approve` / `deny` / `setApprovalMode`) and `compact`.
 *
 * It is `@dudko.dev/agent-web-ui/controller`'s `createAgentController` and React: the controller
 * is created when the component mounts, given the latest config and options after every render,
 * told to rebuild when `deps` change, read through `useSyncExternalStore`, and disposed when the
 * component unmounts (StrictMode's second mount gets a new one).
 *
 * ```tsx
 * const agent = useAgent({
 *   model: { providerType: 'openai', model: 'gpt-4o-mini', credentialRef: 'openai' },
 *   credentials,
 *   tools,
 *   toolApproval: { mode: 'ask-writes' }, // requests land in agent.pendingApprovals
 * })
 * // <button disabled={!agent.isReady} onClick={() => agent.run(text)}>Run</button>
 * ```
 */
export const useAgent = (
  config: BrowserAgentConfig,
  options: UseAgentOptions = {},
): UseAgentReturn => {
  // The latest config and options, for the controller made in an effect.
  const configRef = useRef(config)
  configRef.current = config
  const optionsRef = useRef(options)
  optionsRef.current = options
  const [initial] = useState(() => createInitialAgentSnapshot(config, options))
  const { controller, snapshot, actions } = useControllerStore(
    () => createAgentController(configRef.current, optionsRef.current),
    initial,
  )

  // After every render: the latest config and options (no rebuild; a new mode, other-tab
  // channels and `autoStart` are applied).
  useEffect(() => {
    controller?.update(config, { options, rebuild: false })
  })

  // `deps` changed: a new agent. Not for the deps the controller was just made with.
  const builtWith = useRef<AgentController | undefined>(undefined)
  useEffect(
    () => {
      if (!controller) return
      if (builtWith.current !== controller) {
        builtWith.current = controller
        return
      }
      controller.update(configRef.current)
    },
    // `config` is intentionally excluded: rebuilds are driven only by `deps` / reload(), so a new
    // config object every render doesn't churn the agent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [controller, ...(options.deps ?? [])],
  )

  return { ...snapshot, ...actions, agent: controller?.agent, agentController: controller }
}

/**
 * A controller as React state - what `useAgent` and `useRemoteAgent` share: made by `make` in a
 * mount effect (never in render) and disposed in its cleanup - made again when `deps` change -,
 * read through `useSyncExternalStore` (`initial` until there is one), and its methods of a stable
 * identity for the component's life that reach the current controller.
 * @internal
 */
export const useControllerStore = (
  make: () => AgentController,
  initial: AgentControllerSnapshot,
  deps: DependencyList = [],
): {
  controller: AgentController | undefined
  snapshot: AgentControllerSnapshot
  actions: UseAgentMethods
} => {
  const makeRef = useRef(make)
  makeRef.current = make
  const [controller, setController] = useState<AgentController | undefined>(undefined)
  // The controller the methods reach (set at once, not at the next render).
  const current = useRef<AgentController | undefined>(undefined)
  // Calls made before there is one - a child's mount effects run before this component's -, in
  // order: they reach it as soon as it is made, as they reached the hook's state before.
  const early = useRef<((made: AgentController) => void)[]>([])
  const [relay] = useState(createHiddenRelay)
  // The last of a controller that is gone: what is asked after (a save still waiting its turn at
  // unmount) sees the chat as it was, not an empty one.
  const gone = useRef<AgentControllerSnapshot | undefined>(undefined)
  useEffect(() => {
    const made = makeRef.current()
    current.current = made
    // Followed from the start: nothing said of a chat answered unseen is missed.
    const unfollow = made.followHiddenChats(relay.source)
    for (const call of early.current.splice(0)) call(made)
    setController(made)
    return () => {
      gone.current = made.getSnapshot()
      // (`dispose` tells the last of each chat first.)
      made.dispose()
      unfollow()
      relay.clear()
      if (current.current === made) current.current = undefined
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  const subscribe = useCallback(
    (listener: () => void) => (controller ? controller.subscribe(listener) : () => {}),
    [controller],
  )
  const read = (): AgentControllerSnapshot => controller?.getSnapshot() ?? initial
  const snapshot = useSyncExternalStore(subscribe, read, read)

  // The methods keep their identity for the component's life, whichever controller is current.
  // Before there is one, what changes the view or the agent to come waits for it (`later`); what
  // needs a run or an agent answers as the hook did with none (`false`, `undefined`, a throw).
  const [actions] = useState((): UseAgentMethods => {
    const c = () => current.current
    const later = (call: (made: AgentController) => void): void => {
      const made = c()
      if (made) call(made)
      else early.current.push(call)
    }
    return {
      run: async (goal, runOptions) => c()?.run(goal, runOptions),
      stop: () => c()?.stop(),
      stopAll: () => c()?.stopAll(),
      stopChat: (sessionId) => c()?.stopChat(sessionId),
      // Before there is a controller nothing runs: no limit refuses.
      runRefusal: (of) => c()?.runRefusal(of),
      followHiddenChats: (follower) => {
        // Each as it is now, not as the relay was last told: the controller tells again. Before
        // the new follower is added, so that it is told once.
        c()?.followHiddenChats(relay.source)
        return relay.follow(follower)
      },
      getSnapshot: () => c()?.getSnapshot() ?? gone.current ?? initial,
      stopRemote: () => c()?.stopRemote(),
      send: (text, sendOptions) => c()?.send(text, sendOptions) ?? false,
      previewPageContext: () => c()?.previewPageContext(),
      // Before a controller exists: one that shares nothing (stable, so a chat's tracker effect
      // runs once for it).
      pageContextCollector: () => c()?.pageContextCollector() ?? noPageContext,
      sendRemote: (text) => c()?.sendRemote(text) ?? false,
      stopSubagent: (id) => c()?.stopSubagent(id) ?? false,
      // The chat in view's own language: there is none before there is a controller.
      getChatLanguage: (sessionId) => c()?.getChatLanguage(sessionId) ?? 'app',
      setChatLanguage: (language, sessionId) => c()?.setChatLanguage(language, sessionId) ?? false,
      forgetSkill: async (name) => (await c()?.forgetSkill(name)) ?? false,
      sendUndelivered: () => c()?.sendUndelivered(),
      discardUndelivered: () => later((made) => made.discardUndelivered()),
      reset: () => later((made) => made.reset()),
      // Before there is a controller: asked of it once it is made.
      forgetSession: (sessionId, forgetting) =>
        new Promise((resolve, reject) =>
          later((made) => {
            made.forgetSession(sessionId, forgetting).then(resolve, reject)
            relay.forget(sessionId)
          }),
        ),
      reload: () => later((made) => made.reload()),
      approve: (id, opts) => c()?.approve(id, opts),
      deny: (id, reason) => c()?.deny(id, reason),
      answerQuestion: (id, answer) => c()?.answerQuestion(id, answer) ?? false,
      setApprovalMode: (mode) => later((made) => made.setApprovalMode(mode)),
      approveAppToolCall: async (call, signal) => {
        const made = c()
        if (!made) throw new Error('The agent is not ready')
        return made.approveAppToolCall(call, signal)
      },
      sampleForApp: async (request, approve, signal) => {
        const made = c()
        if (!made) throw new Error('The agent is not ready')
        return made.sampleForApp(request, approve, signal)
      },
      compact: async () => c()?.compact(),
      loadChat: (chat) => later((made) => made.loadChat(chat)),
      // Before there is a controller: taken when the level is one the chat offers, and given to
      // the controller once it is made.
      setThinking: (level) => {
        const made = c()
        if (made) return made.setThinking(level)
        if (!initial.thinkingLevels.includes(level)) return false
        early.current.push((m) => m.setThinking(level))
        return true
      },
      // Before there is a controller: given to it once it is made.
      setThinkingLevels: (levels) => later((made) => made.setThinkingLevels(levels)),
    }
  })

  return { controller, snapshot, actions }
}

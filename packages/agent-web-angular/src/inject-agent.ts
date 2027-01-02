// `injectAgent`: the agent's controller (`@dudko.dev/agent-web-ui/controller`) and Angular - the
// snapshot as a signal, a few computed signals over it, the controller's methods, and its life tied
// to the injector it was made in. Nothing else: building the agent, folding its events, consent,
// questions, steering, other tabs are the controller's, never re-implemented here.
//
// Plain functions over `@angular/core` (`inject`, `signal`, `computed`, `effect`, `DestroyRef`,
// `PLATFORM_ID`): no decorator, no component, no `@Injectable` - nothing for the Angular compiler,
// so the package ships as plain ESM / CJS and needs no ng-packagr or partial compilation.
import {
  DestroyRef,
  Injector,
  PLATFORM_ID,
  assertInInjectionContext,
  computed,
  effect,
  inject,
  isSignal,
  runInInjectionContext,
  signal,
  untracked,
  type Signal,
} from '@angular/core'
import type { Agent, BrowserAgentConfig, ToolApprovalMode } from '@dudko.dev/agent-web'
import {
  createAgentController,
  createInitialAgentSnapshot,
  type AgentController,
  type AgentControllerMethods,
  type AgentControllerOptions,
  type AgentControllerSnapshot,
} from '@dudko.dev/agent-web-ui/controller'
import { createPageContextCollector } from '@dudko.dev/agent-web-ui/controller'
import type { ThinkingChoice } from '@dudko.dev/agent-web-ui/controller'

// What `pageContextCollector` answers before there is a controller: it shares nothing.
const noPageContext = createPageContextCollector(() => undefined)

/** The controller's options, plus the injector to use outside an injection context. */
export interface InjectAgentOptions extends AgentControllerOptions {
  /**
   * The injector whose life the agent shares (its `DestroyRef`, its `PLATFORM_ID`). Pass it to
   * call `injectAgent` outside an injection context - as Angular's own `toSignal` / `effect` take
   * one. Default: the current injection context's.
   */
  injector?: Injector
}

/**
 * What `injectAgent` returns: the agent's state as signals, the controller's methods (each keeps
 * its identity) and the controller itself.
 */
export interface InjectedAgent extends AgentControllerMethods {
  /**
   * The whole snapshot (`AgentControllerSnapshot`: the `AgentUiState`, `isRunning`, `isReady`,
   * `pendingApprovals`, `pendingQuestions`, `approvalMode`, `sessionId`; with `backgroundRuns`,
   * `chats` says what goes on in the chats not shown). Set from the
   * controller's `subscribe`: a new value exactly when the controller has a new snapshot, never
   * the same one twice.
   */
  state: Signal<AgentControllerSnapshot>
  /** The agent is built and nothing runs (here or, for this conversation, in another tab). */
  isReady: Signal<boolean>
  /** This tab's run, or the conversation's run in another tab followed here. */
  isRunning: Signal<boolean>
  /** 'idle' | 'initializing' | 'ready' | 'running' | 'error'. */
  status: Signal<AgentControllerSnapshot['status']>
  /** The transcript. */
  messages: Signal<AgentControllerSnapshot['messages']>
  /** Tool calls waiting for the person's consent: `approve(id)` / `deny(id)`. */
  pendingApprovals: Signal<AgentControllerSnapshot['pendingApprovals']>
  /** The model's questions waiting for the person: `answerQuestion(id, answer)`. */
  pendingQuestions: Signal<AgentControllerSnapshot['pendingQuestions']>
  /** The consent policy in effect: `setApprovalMode(mode)`. */
  approvalMode: Signal<ToolApprovalMode>
  /**
   * The thinking level for the NEXT run: `setThinking(level)`. `'auto'` (nothing sent: the
   * agent's config decides; the default), `'off'`, `'low'`, `'medium'`, `'high'`.
   */
  thinking: Signal<ThinkingChoice>
  /**
   * The levels offered (the `thinkingLevels` option; default all): `setThinkingLevels(levels)`
   * offers others on the live chat (a level no longer offered becomes `'auto'`; nothing rebuilt).
   */
  thinkingLevels: Signal<ThinkingChoice[]>
  /** The built agent, once ready (`undefined` while building, after a failure, on the server). */
  agent: Signal<Agent | undefined>
  /**
   * The controller underneath (`undefined` on the server, where none is made). For what the
   * signals do not cover; `dispose` is the injector's to call.
   */
  controller: AgentController | undefined
}

/** The methods when there is no controller (the server): what needs an agent answers "none". */
const inertActions = (): AgentControllerMethods => {
  const notReady = async (): Promise<never> => {
    throw new Error('The agent is not ready')
  }
  return {
    run: async () => undefined,
    stop: () => {},
    stopAll: () => {},
    stopChat: () => {},
    runRefusal: () => undefined,
    followHiddenChats: () => () => {},
    stopRemote: () => {},
    send: () => false,
    previewPageContext: () => undefined,
    pageContextCollector: () => noPageContext,
    sendRemote: () => false,
    stopSubagent: () => false,
    forgetSkill: async () => false,
    sendUndelivered: () => {},
    discardUndelivered: () => {},
    reset: () => {},
    forgetSession: async () => {},
    reload: () => {},
    approve: () => {},
    deny: () => {},
    answerQuestion: () => false,
    setApprovalMode: () => {},
    setThinking: () => false,
    setThinkingLevels: () => {},
    // There is no chat before there is a controller.
    getChatLanguage: () => 'app',
    setChatLanguage: () => false,
    approveAppToolCall: notReady,
    sampleForApp: notReady,
    compact: async () => undefined,
    loadChat: () => {},
  }
}

/** The controller's methods, as they are (each keeps its identity for the controller's life). */
const actionsOf = (c: AgentController): AgentControllerMethods => ({
  run: c.run,
  stop: c.stop,
  stopAll: c.stopAll,
  stopChat: c.stopChat,
  runRefusal: c.runRefusal,
  followHiddenChats: c.followHiddenChats,
  stopRemote: c.stopRemote,
  send: c.send,
  previewPageContext: c.previewPageContext,
  pageContextCollector: c.pageContextCollector,
  sendRemote: c.sendRemote,
  stopSubagent: c.stopSubagent,
  forgetSkill: c.forgetSkill,
  sendUndelivered: c.sendUndelivered,
  discardUndelivered: c.discardUndelivered,
  reset: c.reset,
  forgetSession: c.forgetSession,
  reload: c.reload,
  approve: c.approve,
  deny: c.deny,
  answerQuestion: c.answerQuestion,
  setApprovalMode: c.setApprovalMode,
  setThinking: c.setThinking,
  setThinkingLevels: c.setThinkingLevels,
  getChatLanguage: c.getChatLanguage,
  setChatLanguage: c.setChatLanguage,
  approveAppToolCall: c.approveAppToolCall,
  sampleForApp: c.sampleForApp,
  compact: c.compact,
  loadChat: c.loadChat,
})

/**
 * The in-browser agent for an Angular component or service: `@dudko.dev/agent-web-ui`'s
 * `createAgentController` with its snapshot as signals.
 *
 * Call it in an injection context (a field initializer or the constructor of a component,
 * directive or service, or `runInInjectionContext`), or pass `options.injector`.
 *
 * - The controller is made at once in the browser, never on the server (`PLATFORM_ID`): there the
 *   signals hold `createInitialAgentSnapshot(config)` and the methods do nothing.
 * - `config` is a value or a `Signal`. A Signal's NEW object rebuilds the agent (the transcript is
 *   kept); the same object never does. Applied by an `effect`, i.e. when Angular runs effects.
 * - With `backgroundRuns` a chat goes on answering after another is opened: `state().chats`
 *   marks it, `runRefusal()` asks whether a run may start.
 * - The injector's destruction (the component's) disposes the controller: the run aborted, its
 *   consent requests and questions answered, the other-tab channels closed, the listeners gone.
 *
 * ```ts
 * readonly agent = injectAgent({ model, credentials, toolApproval: { mode: 'ask-writes' } })
 * // template: @for (m of agent.messages(); track m.id) { … }  <button (click)="agent.run(text)">
 * ```
 */
export const injectAgent = (
  config: BrowserAgentConfig | Signal<BrowserAgentConfig>,
  options: InjectAgentOptions = {},
): InjectedAgent => {
  const { injector: given, ...controllerOptions } = options
  if (!given) assertInInjectionContext(injectAgent)
  const injector = given ?? inject(Injector)
  return runInInjectionContext(injector, () => {
    const configOf = (): BrowserAgentConfig => (isSignal(config) ? untracked(config) : config)
    const first = configOf()
    const browser = inject(PLATFORM_ID) === 'browser'
    const controller = browser ? createAgentController(first, controllerOptions) : undefined

    const snapshot = signal<AgentControllerSnapshot>(
      controller ? controller.getSnapshot() : createInitialAgentSnapshot(first, controllerOptions),
    )
    if (controller) {
      // `set` skips a value equal to the current one (`Object.is`): the controller hands back the
      // same object until something changed, so the signal changes exactly when the state does.
      // `untracked`: a method called inside a reactive context (a computed) may still write.
      const unsubscribe = controller.subscribe(() =>
        untracked(() => snapshot.set(controller.getSnapshot())),
      )
      inject(DestroyRef).onDestroy(() => {
        unsubscribe()
        controller.dispose()
      })

      // A config that is a Signal: a new object rebuilds; the object the controller was made
      // with, or the same one again, does not. The effect dies with the injector.
      if (isSignal(config)) {
        let current = first
        effect(() => {
          const next = config()
          if (next === current) return
          current = next
          untracked(() => controller.update(next))
        })
      }
    }

    const state = snapshot.asReadonly()
    return {
      state,
      isReady: computed(() => state().isReady),
      isRunning: computed(() => state().isRunning),
      status: computed(() => state().status),
      messages: computed(() => state().messages),
      pendingApprovals: computed(() => state().pendingApprovals),
      pendingQuestions: computed(() => state().pendingQuestions),
      approvalMode: computed(() => state().approvalMode),
      thinking: computed(() => state().thinking),
      thinkingLevels: computed(() => state().thinkingLevels),
      // The agent arrives (and is replaced) with a new snapshot: `status` goes to 'ready'.
      agent: computed(() => (state(), controller?.agent)),
      ...(controller ? actionsOf(controller) : inertActions()),
      controller,
    }
  })
}

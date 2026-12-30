// The agent's controller: everything `useAgent` did that is not React, as a store any front end
// can wrap - build the agent, fold its events into `AgentUiState`, run / stop / steer it, the
// consent and question queues, other tabs, usage. A binding (React's `useAgent`, a web component,
// Vue / Angular / Svelte) creates one, subscribes to it, renders its snapshot and calls its
// methods: it never re-implements any of this.
//
// Its own entry (`./controller`). It uses the core at run time (`createAgent`, `createRunControl`,
// `watchSession`) only through `loadAgentCore` - a dynamic import, taken when an agent is built
// here: the remote controller beside it, in the same entry, then carries nothing of the core.
import {
  createPageContextCollector,
  withoutAskOnSend,
  type PageContext,
  type PageContextCollector,
  type PageContextOptions,
} from './page-context.js'

import type {
  IUsage,
  Agent,
  AgentEvent,
  AgentEventHandler,
  AppSamplingRequest,
  AppSamplingResult,
  AppSamplingView,
  AppToolCallRequest,
  AskUserAnswer,
  BrowserAgentConfig,
  CompactResult,
  RunControl,
  RunFile,
  RunResult,
  SessionWatch,
  ToolApprovalContext,
  ToolApprovalDecision,
  ToolApprovalMode,
  ToolApprovalRequest,
} from '@dudko.dev/agent-web'
import { createApprovalQueue } from './approval-queue.js'
import { newChatId } from './chat-history.js'
import {
  askUserWith,
  createQuestionQueue,
  questionTimeoutOf,
  type PendingQuestion,
} from './questions.js'
import {
  agentStateReducer,
  agentStatusOf,
  createInitialAgentState,
  lessonsOf,
  pendingApprovalsOf,
  type AgentAction,
} from './state.js'
import type { AgentUiState, ApprovalView, ChatAttachment, ChatMessage } from './types.js'
import { agentCoreIfLoaded, loadAgentCore, type AgentCoreModule } from './core-later.js'
import { errMessage, followOtherTabs, remoteAnswerOf } from './util.js'
import {
  createThinkingChoice,
  initialThinkingOf,
  thinkingLevelsOf,
  sameThinkingLevels as sameLevels,
  type ThinkingChoice,
} from './thinking.js'

// ── options ──────────────────────────────────────────────────────────────

/** Which run of the controller an event or an end is of. */
export interface AgentRunInfo {
  /**
   * The run's id (`run.start`'s `runId`), made before the run begins, so that a run stopped while
   * it only waited has one too. Absent only where the page has no `crypto` (Web Crypto), and there
   * only until the run starts: the core then names it, and the id is here from its `run.start` on.
   * Such a run that never started ends without one.
   */
  runId?: string | undefined
  /** The session the run writes: the chat it was started in, shown or not. */
  sessionId: string
}

/** How a controller behaves. `useAgent`'s options are these plus `deps`. */
export interface AgentControllerOptions {
  /** Invoked for every raw agent event, after the internal reducer folds it. */
  onEvent?: AgentEventHandler
  /**
   * The events of the runs this controller starts, each with the run it is of; after `onEvent`.
   */
  onRunEvent?: (event: AgentEvent, run: AgentRunInfo) => void
  /**
   * A run this controller started is over, however it ended: the place to drop what the host
   * keeps for that run. Called before a follow-up of the same run begins.
   */
  onRunEnd?: (run: AgentRunInfo) => void
  /**
   * Build the agent as soon as the controller is created (default `true`). With `false` it waits
   * for `reload()`.
   */
  autoStart?: boolean
  /** Cap the retained raw event log length (default 200; 0 = unbounded). */
  maxEvents?: number
  /**
   * Where "Always allow" given to an MCP App's tool is kept (the core's `appGrantKey`: the
   * server's identity on its connection, the tool, the app's resource): handed to the core's
   * `approveAppToolCall`, so a new agent - an `update`, a new controller - keeps the grant. A new
   * connection (the server removed and added again, reconnected, another server under the same
   * name) starts with none, and a rule's 'deny' or 'read-only' still refuses. Default: one set for
   * the page's life (this module's, shared by every controller of the page - and so by every
   * `useAgent`); a reload forgets it, as sampling's "Always for this app" is forgotten. Pass your
   * own set to scope it differently.
   */
  appToolGrants?: Set<string>
  /**
   * Route tool-consent requests into the controller (`pendingApprovals`, `approve`, `deny`) when
   * the config has no `toolApproval.onRequest` of its own (default true).
   */
  approvals?: boolean
  /**
   * Route the model's questions (`ask_user`) into the controller (`pendingQuestions`,
   * `answerQuestion`) when the config turns `askUser` on without an `onQuestion` of its own
   * (`askUser: true`, or `{ timeoutMs, maxPerRun }`; default true). A host's own `onQuestion` wins;
   * `askUser` off stays off.
   */
  questions?: boolean
  /**
   * What the run never showed the agent — a message sent while the answer was being
   * written — is sent as the next message, once the run has ended (default true).
   * A run the user stopped never does this: those messages stay in `undelivered`
   * for the UI to offer (`sendUndelivered` / `discardUndelivered`).
   */
  followUp?: boolean
  /**
   * Follow a run of the current conversation that goes on in ANOTHER tab of the site (default
   * true; needs a `memory` the tabs share - `IndexedDBStore` - and `sessionLock` not `'off'`): its
   * steps and answer show here live (`remote`) and `isRunning` is true meanwhile. Writing to it or
   * stopping it is explicit: `sendRemote` / `stopRemote`. Consent requests stay in that tab.
   */
  watch?: boolean
  /**
   * What the person is looking at, read at SEND time and passed with each message (the core's
   * `run(goal, { context })` / `control.send(text, { context })`): which collectors (ALL off by
   * default), the host's `extra`, `include` / `exclude`, `maxChars`. See `page-context.ts` and the
   * React package's docs/chat.md, "Page context". Untrusted data for the agent, never policy.
   */
  pageContext?: PageContextOptions
  /**
   * The thinking (reasoning effort) the chat starts with, for the NEXT run: `'auto'` (the default,
   * `undefined` too) sends nothing - the config's `thinking` decides; `'off'` turns thinking off
   * for the run (the core's `'none'`); `'low'` / `'medium'` / `'high'`. Changed by `setThinking`;
   * a run gets it as `RunOptions.thinking` (a stage with its own `stageThinking` entry keeps it).
   * A level not in `thinkingLevels` starts as `'auto'` (or the first level offered).
   */
  thinking?: ThinkingChoice
  /**
   * The levels the chat offers (the composer's thinking chip, `setThinking`): any of
   * `THINKING_CHOICES` (`'auto'`, `'off'`, `'low'`, `'medium'`, `'high'` - all by default), shown
   * in that order. `setThinking` refuses a level not offered. Changed live by
   * `setThinkingLevels` (or a new value through `update`'s `options`): no new controller.
   */
  thinkingLevels?: readonly ThinkingChoice[]
}

export interface ApproveOptions {
  /** Also allow this tool for the rest of the agent's life ("always allow"). */
  remember?: boolean
}

export interface RunGoalOptions {
  /**
   * What the transcript shows for this turn when it differs from what the
   * agent receives — e.g. the typed text without the attached files' contents.
   * `''` with `attachments`: a message of attachments only - the transcript shows them, no text.
   */
  label?: string
  /** Images sent to the model with the goal (vision models; see `agent.capabilities`). */
  images?: RunFile[]
  /** PDFs / files / URLs sent to the model with the goal. */
  files?: RunFile[]
  /** What the transcript shows as attached to this turn (thumbnails, chips). */
  attachments?: ChatAttachment[]
  /**
   * The page context for this message: given (the composer collected it), `false` (the person
   * turned sharing off for this message), or absent - collected now from `options.pageContext`.
   */
  context?: PageContext | false
  /**
   * This run in another mode than the config's: `'orchestrator'` lays the work out as a graph of
   * agents (the core's `run(goal, { mode })`; the app's `/orchestrate`).
   */
  mode?: 'plan' | 'orchestrator' | 'auto'
}

/** An exchange no run made, as `record` takes it: what was said, and what was answered aloud. */
export interface ChatExchange {
  user?: string
  assistant?: string
  /** Added under the answer in the agent's MEMORY only, never shown ("no tool ran for this"). */
  note?: string
}

/** `send`'s options. */
export interface SendOptions {
  /** As `RunGoalOptions.context`; absent = collected now (the location only if already known). */
  context?: PageContext | false
}

/**
 * A tool call an MCP App asks for, as `approveAppToolCall` takes it: the core's request, plus
 * `frame` - the host's id of the frame that asked (`AppView.id`), put on the request's `app`.
 */
export type AppToolCall = AppToolCallRequest & { frame?: string }

/** What `update` does besides taking the new config. */
export interface AgentControllerUpdate {
  /** New options (replace the old ones whole). Omitted: the options stay. */
  options?: AgentControllerOptions
  /**
   * Build a new agent from the config (default `true`): what a `deps` change does in `useAgent`.
   * `false` only takes the config (and options) as the latest - read by the next build, the next
   * run, `reset` - and applies what is live: a new `toolApproval.mode`, another `memory` /
   * `sessionLock` / `learning.store` to follow other tabs through. A changed `autoStart` rebuilds
   * either way.
   */
  rebuild?: boolean
}

// ── the snapshot ─────────────────────────────────────────────────────────

/** Everything a view renders, at one moment. Immutable: a new object on every change. */
export interface AgentControllerSnapshot extends AgentUiState {
  /** The memory session runs use (config.sessionId until switched). */
  sessionId: string
  /** This tab's run, or the conversation's run in another tab followed here. */
  isRunning: boolean
  /** The agent is built and nothing runs (here or, for this conversation, in another tab). */
  isReady: boolean
  /** Tool calls waiting for the user's consent (another tab's are answered there, never here). */
  pendingApprovals: ApprovalView[]
  /**
   * The model's questions waiting for the person in THIS tab (`ask_user`, when the controller
   * answers them - see `AgentControllerOptions.questions`), oldest first, each with `expiresAt`
   * when the core stops waiting. Another tab's questions are in `questions` (marked `remote`),
   * never here.
   */
  pendingQuestions: PendingQuestion[]
  /** The consent policy in effect. */
  approvalMode: ToolApprovalMode
  /**
   * The thinking the NEXT run asks for (`setThinking`; `'auto'`: nothing - the agent's config
   * decides). A run already going keeps what it started with.
   */
  thinking: ThinkingChoice
  /** The thinking levels offered (`thinkingLevels`), in menu order. */
  thinkingLevels: ThinkingChoice[]
  /**
   * A conversation is being read back (an agent on a server: the session's stream replaying what
   * was said): its transcript is on the way, so a view shows a placeholder - not the empty state.
   * Absent (false) for an agent in the page, whose saved chats say so themselves.
   */
  restoring?: boolean
}

// ── the methods ──────────────────────────────────────────────────────────

/** How `forgetSession` judges its second clear. */
export interface ForgetSessionOptions {
  /**
   * Is the chat still deleted? Asked after a run or a compaction of it is over, right before the
   * second clear: `false` - it was put back, by another window say - keeps the memory, and so
   * does a check that fails. Without it the memory is cleared.
   */
  stillGone?: () => boolean | Promise<boolean>
}

/** What a view calls. Each keeps its identity for the controller's life. */
export interface AgentControllerActions {
  /**
   * Run a goal. Resolves with the RunResult, or `undefined` if it couldn't start. When the
   * conversation is running in another tab, the run waits for it (`sessionBusy`; the core's
   * `sessionLock`) and then goes, with that run's turn in its memory.
   */
  run: (goal: string, options?: RunGoalOptions) => Promise<RunResult | undefined>
  /**
   * Abort the in-flight run of THIS tab (observed between phases and mid-stream), going or waiting
   * for the session. A run followed from another tab is stopped only by `stopRemote`.
   */
  stop: () => void
  /**
   * Stop the conversation's run in another tab (`remote`), when that tab allows it (the core's
   * `sessionRelay`). A no-op when none is followed.
   */
  stopRemote: () => void
  /**
   * Say something to the conversation's run in another tab (`remote`): it reaches that run's
   * model at its next boundary, marked as from another tab. `false` when no such run is followed
   * or the text is empty. Until that tab answers, the text is in `queued` marked
   * `sentTo: 'another-tab'` (shown "waiting for the other tab to pick it up") - with no time
   * limit: a tab the browser froze answers when it wakes. Taken, that run's own entry takes its
   * place; refused, or that run ended without it, it comes back in `undelivered`.
   */
  sendRemote: (text: string) => boolean
  /**
   * Say something to the agent while it works. It is shown to the model at the next
   * boundary (between tool calls, or when the step ends — where the replanner then
   * re-checks the plan), never cutting a tool call short. `false` when no run is in
   * flight or the text is empty — then use `run`. Watch `queued` / `notes`. Only this tab's run:
   * for the conversation's run in another tab, `sendRemote`.
   */
  send: (text: string, options?: SendOptions) => boolean
  /**
   * What the next message would share (`options.pageContext`), read now without asking anything:
   * for the composer's chip. A location not known yet is `PAGE_CONTEXT_ASK_ON_SEND`. `undefined`
   * when the host shares nothing.
   */
  previewPageContext: () => PageContext | undefined
  /**
   * The controller's page-context collector (`options.pageContext`): a chat gives it a focus
   * tracker (`setTracker(trackPageFocus(...))`) so the focus and selection are read outside it.
   */
  pageContextCollector: () => PageContextCollector
  /** Stop ONE running subagent (`SubagentView.id`); the run and its siblings go on. */
  stopSubagent: (id: string) => boolean
  /**
   * Delete one of the agent's own lessons (`learned`), e.g. one gone stale. Resolves false when
   * there is no such lesson (or no agent yet). Needs `config.learning`.
   */
  forgetSkill: (name: string) => Promise<boolean>
  /** Send the `undelivered` messages (a stopped run's leftovers) as a new message. */
  sendUndelivered: () => void | Promise<unknown>
  /** Drop the `undelivered` messages. */
  discardUndelivered: () => void
  /**
   * Clear the whole conversation — transcript, current run, and the agent's memory. This is not a
   * new saved chat: an agent in the page keeps its session id, so what is sent afterwards is saved
   * into the chat that was shown - a host that saves chats starts a new one with the history's
   * `newChat()` (`loadChat` of a new id). An agent on a server forgets the session.
   */
  reset: () => void
  /**
   * Clear the agent's memory of one conversation (`memory` of the config), open or not: a chat
   * that was deleted. A run or a compaction of it under way here writes the memory as it ends, so
   * it is cleared once more after that - unless `stillGone` says otherwise by then. Rejects when
   * the memory could not be cleared. Nothing is shown or stopped by it.
   */
  forgetSession: (sessionId: string, options?: ForgetSessionOptions) => Promise<void>
  /** Rebuild the agent now (e.g. after the user stores a new API key). */
  reload: () => void
  /** Let a pending call run (`remember` → never ask for this tool again). */
  approve: (id: string, options?: ApproveOptions) => void
  /** Refuse a pending call; the model is told and works around it. */
  deny: (id: string, reason?: string) => void
  /**
   * Answer one of `pendingQuestions`: `{ choice: [label] }` (labels as offered; several only when
   * `multiple`), `{ other: text }` (only when `allowOther`) or `{ declined: true }`. False when no
   * such question is waiting (answered, expired, stopped). The answer goes to the core and is not
   * kept here.
   */
  answerQuestion: (id: string, answer: AskUserAnswer) => boolean
  /** Switch the consent policy live — the "autopilot" toggle. */
  setApprovalMode: (mode: ToolApprovalMode) => void
  /**
   * The thinking of the NEXT run (and every one after it, until changed): one of
   * `thinkingLevels`. `false` - nothing changed - for a level not offered. A run going now keeps
   * its own.
   */
  setThinking: (level: ThinkingChoice) => boolean
  /**
   * Offer other thinking levels on a LIVE chat (a model or a provider changed): the snapshot's
   * `thinkingLevels` become these (the rule of the `thinkingLevels` option: in menu order, unknown
   * entries left out, none = all). When the current `thinking` is no longer offered it becomes
   * `'auto'` (or the first level offered, without `'auto'`) - the snapshot only: nothing is sent
   * until the next message. Nothing else changes: no new agent, no new session, a draft kept.
   */
  setThinkingLevels: (levels: readonly ThinkingChoice[]) => void
  /**
   * Ask the agent's consent gate about a tool call an MCP App wants to make (the core's
   * `Agent.approveAppToolCall`: the same rules and modes as the model's calls - 'autopilot' asks
   * nothing -, "always allow" kept apart from the model's and for the page's life, not the
   * agent's: `appToolGrants`). The request joins `pendingApprovals` with `app` set,
   * and waits across runs - a run ending or `stop()` does not answer it; `signal` does (the
   * app's frame going away). `call.frame` (the frame's `AppView.id`) is put on the request's
   * `app`, so it is drawn with THAT frame; `call.serverId` (`McpAppTool.serverId`) scopes the
   * grant to the server's connection. Resolves when the call may go; throws when it may not.
   */
  approveAppToolCall: (call: AppToolCall, signal?: AbortSignal) => Promise<void>
  /**
   * Answer a completion an MCP App asks for (its `sampling/createMessage`) with the agent's model:
   * the core's `Agent.sampleForApp` - checked, rate-limited per app, put to `approve` (shown
   * exactly what the model gets), then sent with no tools and none of the conversation. The
   * tokens count in `totalUsage` (a `usage` event of phase `'app'`, never the run's); the answer
   * is returned to the caller and never reaches the transcript, the memory or the model's context.
   * Throws the core's `AppSamplingError` (its `rpcCode` is what the app is told).
   */
  sampleForApp: (
    request: AppSamplingRequest,
    approve: (view: AppSamplingView) => Promise<boolean>,
    signal?: AbortSignal,
  ) => Promise<AppSamplingResult>
  /** Summarise the stored transcript now (needs `config.memory`). */
  compact: () => Promise<CompactResult | undefined>
  /**
   * Switch to another conversation: its id becomes the memory session of the
   * next runs, and its saved transcript (chat history) is shown.
   */
  loadChat: (chat: { sessionId: string; messages?: ChatMessage[]; totalUsage?: IUsage }) => void
}

/**
 * The agent as a store: `getSnapshot` + `subscribe` (React's `useSyncExternalStore` contract),
 * the methods a view calls, `update` and `dispose`.
 */
export interface AgentController extends AgentControllerActions {
  /** The current snapshot: the same object until something changes, then a new one. */
  getSnapshot: () => AgentControllerSnapshot
  /**
   * Call `listener` after every change (never at once on subscribing). Returns the unsubscribe.
   * After `dispose` nothing is called and subscribing does nothing.
   */
  subscribe: (listener: () => void) => () => void
  /** Take a new config (and options): see {@link AgentControllerUpdate}. */
  update: (config: BrowserAgentConfig, how?: AgentControllerUpdate) => void
  /**
   * Tear everything down: the in-flight run aborted, its consent requests and questions answered
   * (denied / declined: "the view was closed"), the build in progress dropped, the other-tab
   * channels closed, pending timers cleared, every listener dropped. The snapshot stays as it was;
   * every method is then a no-op (`run` resolves `undefined`). Idempotent.
   */
  dispose: () => void
  /**
   * While held, a run of this chat started from now on asks about every write, also when the
   * chat's mode is `'autopilot'` (a stricter mode stays as it is): for a view that answers the
   * requests itself, a voice conversation. `approvalMode` does not change. Returns the release.
   * A core without a mode per run (`RunOptions.toolApprovalMode`) refuses such a run.
   * `undefined`: this controller cannot be made to ask (an agent on a server, whose policy
   * raises the requests), so the view does not decide any by itself.
   */
  askAboutWrites: () => (() => void) | undefined
  /**
   * An exchange no run made (a live voice model answered by itself): added to the transcript and
   * to the agent's memory of the conversation, so the next run knows of it. It waits for whatever
   * writes that memory (a run, a compaction). A conversation that has left the view (`sessionId`)
   * gets it in its memory only. `false`: nothing was taken (empty, disposed, an agent on a server).
   */
  record: (exchange: ChatExchange, sessionId?: string) => boolean
  /**
   * The voice was cut on this answer and did not go back to it: the message shows `spoken` (its
   * beginning), the whole answer stays on it (`written`). Nothing changes while the answer is
   * being written, or when `spoken` is not a proper beginning of it.
   */
  showSpoken: (messageId: string, spoken: string) => void
  /** The built agent, once ready (`undefined` while building, after a failure or `dispose`). */
  readonly agent: Agent | undefined
  /** Whether `dispose` was called. */
  readonly disposed: boolean
}

// ── helpers ──────────────────────────────────────────────────────────────

/** The database a store says it lives in (the core's IndexedDB stores do). */
const dbNameOf = (store: unknown): string | undefined => {
  const name = (store as { dbName?: unknown } | null | undefined)?.dbName
  return typeof name === 'string' && name ? name : undefined
}

const modeOf = (config: BrowserAgentConfig): ToolApprovalMode =>
  config.toolApproval?.mode ?? 'autopilot'

/** "Always allow" given to MCP Apps' tools, for the page's life (`appToolGrants`). */
const pageAppToolGrants = new Set<string>()

const snapshotOf = (
  state: AgentUiState,
  extra: {
    sessionId: string
    pendingQuestions: PendingQuestion[]
    approvalMode: ToolApprovalMode
    thinking: ThinkingChoice
    thinkingLevels: ThinkingChoice[]
  },
): AgentControllerSnapshot => {
  // Another tab's run of this conversation counts as running here: the composer steers it, Stop
  // stops it, and nothing else starts the session meanwhile.
  const remoteRunning = state.remote?.running === true
  return Object.freeze({
    ...state,
    // `running` over ready / idle only: a build in progress or an error stays visible.
    status: agentStatusOf(state),
    isRunning: state.status === 'running' || remoteRunning,
    isReady: state.status === 'ready' && !remoteRunning,
    // Another tab's consent requests are answered there, never here.
    pendingApprovals: pendingApprovalsOf(state),
    pendingQuestions: extra.pendingQuestions,
    approvalMode: extra.approvalMode,
    thinking: extra.thinking,
    thinkingLevels: extra.thinkingLevels,
    sessionId: extra.sessionId,
  })
}

/**
 * What a controller's snapshot is before anything happened: what a view renders before it has a
 * controller (React's first render, which must not create one; a server render).
 */
export const createInitialAgentSnapshot = (
  config: BrowserAgentConfig,
  options: Pick<AgentControllerOptions, 'thinking' | 'thinkingLevels'> = {},
): AgentControllerSnapshot => {
  const thinkingLevels = thinkingLevelsOf(options.thinkingLevels)
  return snapshotOf(createInitialAgentState(), {
    sessionId: config.sessionId ?? 'default',
    pendingQuestions: [],
    approvalMode: modeOf(config),
    thinking: initialThinkingOf(options.thinking, thinkingLevels),
    thinkingLevels,
  })
}

// ── the controller ───────────────────────────────────────────────────────

/**
 * Build the agent from `config` and keep its UI state: see {@link AgentController}. The agent is
 * built at once (unless `autoStart: false` or the config has no `model` yet), and other tabs are
 * followed from now on - so create it when the view appears and `dispose` it when the view goes.
 *
 * ```js
 * const chat = createAgentController({ model, credentials, toolApproval: { mode: 'ask-writes' } })
 * const off = chat.subscribe(() => render(chat.getSnapshot()))
 * button.onclick = () => chat.run(input.value)
 * // later: off(); chat.dispose()
 * ```
 */
export const createAgentController = (
  initialConfig: BrowserAgentConfig,
  initialOptions: AgentControllerOptions = {},
): AgentController => {
  let config = initialConfig
  let options = initialOptions
  // The page context's collectors: one per controller (it keeps the location the person gave, and
  // a refusal), the switches read at every send.
  const pageContexts = createPageContextCollector(() => options.pageContext)
  let disposed = false

  // ── the store ──
  let state = createInitialAgentState()
  let pendingQuestions: PendingQuestion[] = []
  // The memory session runs go to; a chat-history switch changes it.
  let sessionId = initialConfig.sessionId ?? 'default'
  let approvalMode: ToolApprovalMode = modeOf(initialConfig)
  let snapshot: AgentControllerSnapshot | undefined
  const listeners = new Set<() => void>()
  // The thinking of the next run (`setThinking`), told as a change of the snapshot.
  const thinking = createThinkingChoice(initialOptions, () => {
    if (!disposed) changed()
  })

  const changed = (): void => {
    snapshot = undefined
    for (const listener of [...listeners]) {
      // A listener that throws must not keep the others from hearing of the change.
      try {
        listener()
      } catch (err) {
        queueMicrotask(() => {
          throw err
        })
      }
    }
  }
  const dispatch = (action: AgentAction): void => {
    if (disposed) return
    const next = agentStateReducer(state, action)
    if (next === state) return
    state = next
    changed()
  }

  // ── the agent and its run ──
  let agent: Agent | undefined
  let abort: AbortController | undefined
  // The in-flight run's control: how `send` and `stopSubagent` reach it.
  let control: RunControl | undefined
  let generation = 0
  // The chat in view, counted up by `loadChat` / `reset`: a run of an earlier one says nothing
  // into this one's state.
  let views = 0
  // The run under way: the session it writes, and whether `reset` dropped that conversation.
  let live: { session: string; dropped: boolean } | undefined
  // What the person told a run that was stopped by `loadChat` and never took, by session: offered
  // in `undelivered` whenever that chat is in view, until they send or discard it.
  const owed = new Map<string, string[]>()
  const offerOwed = (): void => {
    const have = [...state.undelivered]
    // (What the chat's saved record offered already is not offered twice.)
    const more = (owed.get(sessionId) ?? []).filter((text) => {
      const at = have.indexOf(text)
      if (at < 0) return true
      have.splice(at, 1)
      return false
    })
    if (more.length === 0) return
    dispatch({ type: 'undelivered', texts: [...state.undelivered, ...more], keepQueued: true })
  }

  // Consent requests waiting for approve()/deny(), by request id. One the core stops waiting
  // for (its timeoutMs ran out, the run stopped) leaves its queue by its signal. An MCP App's are
  // kept in a queue of their own: they are not the run's, so a run ending (or stopped) does not
  // answer them.
  const approvals = createApprovalQueue()
  const appApprovals = createApprovalQueue()
  // The model's questions waiting for the person (ask_user), by id. One the core stops waiting
  // for (its timeoutMs ran out, the run stopped) leaves by its signal; a run's end takes the rest
  // down. The timeout is read from the latest config, when a question arrives.
  const questionQueue = createQuestionQueue({
    timeoutMs: () => questionTimeoutOf(config.askUser),
    onChange: (pending) => {
      if (disposed) return
      pendingQuestions = pending
      changed()
    },
  })
  const uiOnRequest = (req: ToolApprovalRequest, ctx?: ToolApprovalContext) =>
    (req.app ? appApprovals : approvals).handler(req, ctx)
  const settleAll = (decision: ToolApprovalDecision): void => approvals.settleAll(decision)

  // The mode the agent runs with: switched live, and taken by every new agent.
  let mode: ToolApprovalMode = approvalMode
  // The config's mode is the source of truth when IT changes; applied live.
  let configMode: ToolApprovalMode = approvalMode

  const setApprovalMode = (next: ToolApprovalMode): void => {
    if (disposed) return
    mode = next
    agent?.setToolApprovalMode(next)
    if (approvalMode === next) return
    approvalMode = next
    changed()
  }

  // The build's own status. A rebuild while a run is in flight (a setting changed mid-run) must
  // not flip the view out of 'running': the run keeps the agent it started with, and the new one
  // takes the next run.
  type BuildStatus = { status: 'idle' | 'initializing' | 'ready' | 'error'; error?: string }
  let buildStatus: BuildStatus = { status: 'idle' }
  const setBuildStatus = (next: BuildStatus): void => {
    buildStatus = next
    if (!abort) dispatch({ type: 'status', ...next })
  }

  // Build (and rebuild) the agent. Model resolution is async (dynamic provider imports, vault key
  // fetch, WebLLM weight download). A newer build (or dispose) makes an older one's result moot.
  let cancelBuild: (() => void) | undefined
  const build = (): void => {
    cancelBuild?.()
    cancelBuild = undefined
    // Any rebuild invalidates the current agent first.
    agent = undefined
    const cfg = config
    // Skip building until we're asked to (autoStart / reload) and actually have a model — a local
    // WebGPU model may still be downloading (config.model undefined), in which case we sit idle
    // rather than build a broken agent.
    const shouldBuild = (options.autoStart !== false || generation > 0) && Boolean(cfg.model)
    if (!shouldBuild) {
      setBuildStatus({ status: 'idle' })
      return
    }
    // Consent requests come to the controller unless the host handles them itself.
    const routeApprovals = options.approvals !== false && !cfg.toolApproval?.onRequest
    // ...and so do the model's questions, when askUser is on without a handler of the host's.
    const askUser =
      options.questions !== false ? askUserWith(cfg.askUser, questionQueue.handler) : cfg.askUser
    const built: BrowserAgentConfig = {
      ...cfg,
      ...(routeApprovals
        ? { toolApproval: { ...cfg.toolApproval, mode, onRequest: uiOnRequest } }
        : {}),
      ...(askUser !== cfg.askUser ? { askUser } : {}),
    }
    let cancelled = false
    cancelBuild = () => {
      cancelled = true
    }
    setBuildStatus({ status: 'initializing' })
    loadAgentCore()
      .then((core) => core.createAgent(built))
      .then((next) => {
        if (cancelled) return
        next.setToolApprovalMode(mode)
        agent = next
        // The notebook belongs to the agent just built: what its store brought back (or nothing).
        dispatch({ type: 'notebook', lessons: lessonsOf(next.listLearnedSkills()) })
        setBuildStatus({ status: 'ready' })
      })
      .catch((err) => {
        if (cancelled) return
        setBuildStatus({ status: 'error', error: errMessage(err) })
      })
  }

  // ── other tabs ──
  // Another tab's run of this conversation: followed here, steered and stopped through the core's
  // watchSession. The session's memory must be one the tabs share (its database names the
  // channel); with `sessionLock: 'off'` nobody relays.
  let watch: SessionWatch | undefined
  // What the watch was opened for (`undefined` db: none opened).
  let watched: { db: string | undefined; sessionId: string } | undefined
  // A run of this tab has started (its `run.start`): it holds the session. While it only WAITS for
  // the session, the other tab's run is still followed.
  let started = false
  const closeWatch = (): void => {
    watch?.close()
    watch = undefined
  }
  const syncWatch = (): void => {
    const db =
      options.watch !== false && config.sessionLock !== 'off' ? dbNameOf(config.memory) : undefined
    if (watched && watched.db === db && watched.sessionId === sessionId) return
    const core = agentCoreIfLoaded()
    if (db && !core) {
      // The core is not loaded yet: watch once it is (whatever the config is by then).
      loadAgentCore().then(
        () => {
          if (!disposed) syncWatch()
        },
        () => {},
      )
      return
    }
    closeWatch()
    watched = { db, sessionId }
    const watchSession = (core as { watchSession?: unknown } | undefined)?.watchSession as
      AgentCoreModule['watchSession'] | undefined
    if (!db || typeof watchSession !== 'function') return
    watch = watchSession({
      dbName: db,
      sessionId,
      onEvent: (event) => {
        // A run of this tab holds the session: a late message of the one before it is not ours.
        if (started) return
        dispatch({
          type: 'event',
          event,
          remote: true,
          maxEvents: options.maxEvents,
          at: Date.now(),
        })
      },
      onState: (s) => {
        if (started && s.running) return
        dispatch({
          type: 'remote',
          remote: {
            running: s.running,
            ...(s.runId ? { runId: s.runId } : {}),
            ...(s.ended ? { ended: s.ended } : {}),
          },
        })
      },
    })
  }

  // The notebook in another tab changed (its store announces `skills`): read it again.
  let skillsDb: { db: string | undefined } | undefined
  let unfollowSkills: (() => void) | undefined
  const syncSkills = (): void => {
    const db = dbNameOf(typeof config.learning === 'object' ? config.learning.store : undefined)
    if (skillsDb && skillsDb.db === db) return
    unfollowSkills?.()
    skillsDb = { db }
    unfollowSkills = followOtherTabs(
      loadAgentCore,
      db,
      (change) => change.kind === 'skills',
      () => {
        const current = agent
        if (disposed || !current || typeof current.reloadLearnedSkills !== 'function') return
        void current
          .reloadLearnedSkills()
          .then((skills) => dispatch({ type: 'notebook', lessons: lessonsOf(skills) }))
          .catch(() => {})
      },
    )
  }

  // What is under way that writes a session's memory - a run (its turn, as it ends), a
  // compaction - and the session it writes.
  const writing = new Map<Promise<unknown>, string>()

  // How many views answer the consent requests themselves (`askAboutWrites`).
  let asking = 0
  const askAboutWrites = (): (() => void) => {
    let held = true
    asking += 1
    return () => {
      if (held) asking -= 1
      held = false
    }
  }

  // Exchanges no run made, written one after another; which of `writing` they are.
  let recording: Promise<unknown> = Promise.resolve()
  const records = new Set<Promise<unknown>>()
  // Bumped when a conversation is dropped (`reset`, `forgetSession`): what waited for it goes too.
  const dropped = new Map<string, number>()
  const drop = (id: string): void => void dropped.set(id, (dropped.get(id) ?? 0) + 1)
  // Exchanges of a chat that was not in view: shown when it is again, for its writer to save.
  const unshown = new Map<string, { user: string; assistant: string; at: number }[]>()

  const record = (exchange: ChatExchange, of: string = sessionId): boolean => {
    const user = exchange.user?.trim() ?? ''
    const assistant = exchange.assistant?.trim() ?? ''
    if (disposed || (!user && !assistant)) return false
    const generation = dropped.get(of) ?? 0
    const at = Date.now()
    const runs = () =>
      [...writing].filter(([work, s]) => s === of && !records.has(work)).map(([work]) => work)
    const work = recording.then(async () => {
      // After the run or compaction under way (and a follow-up run it starts).
      for (let busy = runs(); busy.length; busy = runs()) await Promise.allSettled(busy)
      if ((dropped.get(of) ?? 0) !== generation) return
      if (of === sessionId) dispatch({ type: 'exchange', user, assistant, at })
      else unshown.set(of, [...(unshown.get(of) ?? []), { user, assistant, at }])
      const memory = config.memory
      if (!memory) return
      // Only the runner writes a "[done: ...]": a model's look-alike is made harmless.
      const { neutralizeActionRecords: plain } = await loadAgentCore()
      if (user) await memory.append(of, { role: 'user', content: plain(user) })
      if (assistant) {
        const kept = plain(assistant)
        const content = exchange.note ? `${kept}\n${exchange.note}` : kept
        await memory.append(of, { role: 'assistant', content })
      }
    })
    // A memory that fails is warned about, as a run's failure to write it is.
    const done: Promise<void> = work
      .catch((err) => console.warn('the exchange was not kept in memory:', errMessage(err)))
      .finally(() => {
        records.delete(done)
        writing.delete(done)
      })
    recording = done
    records.add(done)
    writing.set(done, of)
    return true
  }

  const showSpoken = (messageId: string, spoken: string): void =>
    dispatch({ type: 'spoken', id: messageId, spoken })

  // ── the methods ──
  const run = async (goal: string, runOptions?: RunGoalOptions): Promise<RunResult | undefined> => {
    const current = agent
    // An agent was built: the core is loaded.
    const core = agentCoreIfLoaded()
    if (disposed || !current || abort || !core) return undefined // not ready, or already running
    const mustAsk = asking > 0 && mode === 'autopilot'
    // A core without a mode per run would run the writes unseen: refused rather than let through.
    if (mustAsk && typeof current.toolApprovalModeOf !== 'function') {
      const error = 'This version of @dudko.dev/agent-web cannot ask about one run’s writes'
      dispatch({ type: 'event', event: { type: 'error', phase: 'run', error } })
      return undefined
    }
    const controller = new AbortController()
    abort = controller
    const runControl = core.createRunControl()
    control = runControl
    // What the run never showed the agent; read once it is over.
    let left: string[] = []
    // Stopped - here, or from another tab (the run's own result says so).
    let stopped = false
    // Whether it began (its run.start): a run stopped while it only waited began nothing.
    let began = false
    const shownGoal = runOptions?.label ?? goal
    // Named before it begins, so that a chat saved while it waits already says whose turn it is.
    const runId = globalThis.crypto ? newChatId() : undefined
    const view = views
    const mine = { session: sessionId, dropped: false }
    live = mine
    const say = (action: AgentAction): void => {
      if (view === views) dispatch(action)
    }
    dispatch({ type: 'status', status: 'running' })
    // Shown at once: the run's own turn (`run.start`) comes once it has the session.
    // A message of attachments only has no text to show (`label: ''`): its attachments are it.
    const shownAtAll = Boolean(shownGoal.trim() || runOptions?.attachments?.length)
    if (shownAtAll) {
      say({
        type: 'submitted',
        goal: shownGoal,
        ...(runId ? { runId } : {}),
        ...(runOptions?.attachments?.length ? { attachments: runOptions.attachments } : {}),
      })
    }
    const session = sessionId
    const info: AgentRunInfo = { runId, sessionId: session }
    let over = () => {}
    const written = new Promise<void>((resolve) => (over = resolve))
    writing.set(written, session)
    try {
      // Read at send time: the location may ask the browser now (its own prompt).
      const context =
        runOptions?.context === false
          ? undefined
          : (runOptions?.context ?? (await pageContexts.collect({ ask: true })))
      const result = await current.run(goal, {
        signal: controller.signal,
        control: runControl,
        sessionId: session,
        ...(runId ? { runId } : {}),
        ...(context && Object.keys(context).length ? { context } : {}),
        ...(runOptions?.images?.length ? { images: runOptions.images } : {}),
        ...(runOptions?.files?.length ? { files: runOptions.files } : {}),
        ...(runOptions?.mode ? { mode: runOptions.mode } : {}),
        // The person's pick for this run (`setThinking`); 'auto' sends nothing.
        ...(thinking.runLevel() ? { thinking: thinking.runLevel() } : {}),
        // Somebody answers the requests (`askAboutWrites`): this run's own mode, not the chat's.
        ...(mustAsk ? { toolApprovalMode: 'ask-writes' as const } : {}),
        onEvent: (event) => {
          const start = event.type === 'run.start'
          // Without WebCrypto the core names the run.
          if (event.type === 'run.start') info.runId ??= event.runId
          // From here the session is this run's: whatever the run before it still sends is late.
          // (Of a chat that has left the view, a start heard only now is nothing that chat saw.)
          if (start && view === views) {
            started = true
            began = true
          }
          const shown =
            start && runOptions?.label !== undefined ? { ...event, goal: runOptions.label } : event
          say({
            type: 'event',
            event: shown,
            maxEvents: options.maxEvents,
            at: Date.now(),
            // What the user sent waits with the run: shown as queued meanwhile.
            ...(event.type === 'session.busy' && shownAtAll
              ? {
                  goal:
                    shownGoal.trim() ||
                    (runOptions?.attachments ?? []).map((a) => a.name).join(', '),
                }
              : {}),
            ...(start && runOptions?.attachments?.length
              ? { attachments: runOptions.attachments }
              : {}),
          })
          try {
            options.onEvent?.(event)
          } catch {
            /* a bad host handler must not break the run */
          }
          try {
            options.onRunEvent?.(event, info)
          } catch {
            /* a bad host handler must not break the run */
          }
        },
      })
      left = result.undelivered ?? []
      stopped = result.stopped
      return result
    } catch (err) {
      left = runControl.pending()
      say({
        type: 'event',
        event: { type: 'error', phase: 'run', error: errMessage(err) },
        maxEvents: options.maxEvents,
      })
      return undefined
    } finally {
      writing.delete(written)
      over()
      abort = undefined
      started = false
      control = undefined
      settleAll({ approved: false, reason: 'the run ended' })
      // A question the core still had open is no one's now (the core stopped waiting already).
      questionQueue.cancel()
      // Whatever the agent did meanwhile: rebuilt, still building, or gone.
      dispatch({ type: 'status', ...buildStatus })
      if (live === mine) live = undefined
      try {
        options.onRunEnd?.(info)
      } catch {
        /* a bad host handler must not break the run */
      }
      const gone = view !== views
      // Stopped while it waited for the session: what the user sent goes back to them.
      if ((stopped || gone) && !began && shownGoal.trim()) left = [shownGoal, ...left]
      if (gone) {
        // Its chat left the view: what that chat was told and the run never took stays that
        // chat's. (`reset` drops the conversation, these words with it.)
        if (left.length > 0 && !mine.dropped) {
          owed.set(session, [...(owed.get(session) ?? []), ...left])
          if (session === sessionId) offerOwed()
        }
      } else if (left.length > 0) {
        if (!controller.signal.aborted && !stopped && options.followUp !== false) {
          // Said too late for this run: just send it next.
          dispatch({ type: 'undelivered', texts: [], settle: true })
          void run(left.join('\n\n'))
        } else {
          dispatch({ type: 'undelivered', texts: left })
        }
      } else {
        dispatch({ type: 'undelivered', texts: [] })
      }
    }
  }

  const send = (text: string, sendOptions?: SendOptions): boolean => {
    if (!control) return false
    const context =
      sendOptions?.context === false
        ? undefined
        : (sendOptions?.context ?? withoutAskOnSend(pageContexts.preview()))
    return context && Object.keys(context).length
      ? control.send(text, { context })
      : control.send(text)
  }
  const previewPageContext = (): PageContext | undefined => pageContexts.preview()
  // Ids of what this tab sent to another tab's run, while it waits for that tab's answer.
  let remoteSends = 0
  const sendRemote = (text: string): boolean => {
    const current = watch
    const clean = typeof text === 'string' ? text.trim() : ''
    if (!current?.state.running || !clean) return false
    // Shown as waiting for that tab until it answers - however long: a tab the browser froze in
    // the background answers when it wakes. Taken there, that run's own `message.queued` (marked
    // from another tab) takes the entry's place. Refused, or that run ended without it: the text
    // comes back here, to be sent again or dropped - and only then, so a message never has two
    // runs. The watch closed (another conversation in view, or the view gone): nothing to offer
    // here, and that tab may still take it.
    const id = `to-other-tab-${(remoteSends += 1)}`
    dispatch({ type: 'remote-send', id, text: clean })
    void current.send(clean).then((ok) => {
      const answer = remoteAnswerOf(ok, watch === current)
      dispatch({ type: 'remote-answer', id, text: clean, answer })
    })
    return true
  }
  const stopRemote = (): void => {
    if (watch?.state.running) void watch.stop()
  }
  const stopSubagent = (id: string): boolean => control?.stopSubagent(id) ?? false
  const sendUndelivered = (): void | Promise<unknown> => {
    const texts = state.undelivered
    // (A run that is under way or still winding down takes no other: the words stay offered.)
    if (disposed || abort || texts.length === 0) return
    owed.delete(sessionId)
    dispatch({ type: 'undelivered', texts: [], settle: true })
    return run(texts.join('\n\n'))
  }
  const discardUndelivered = (): void => {
    owed.delete(sessionId)
    dispatch({ type: 'undelivered', texts: [], settle: true })
  }

  const stop = (): void => {
    // The run's signal first: the core ends a question's wait as stopped, then nobody is asked.
    abort?.abort()
    settleAll({ approved: false, reason: 'stopped by the user' })
    questionQueue.cancel()
  }

  const answerQuestion = (id: string, answer: AskUserAnswer): boolean =>
    questionQueue.answer(id, answer)

  // The view is taken from the run under way: it is stopped, since nobody could answer or stop
  // it from here on, and nothing more is said to it.
  const leaveView = (): void => {
    abort?.abort()
    views += 1
    control = undefined
    started = false
  }

  const reset = (): void => {
    if (disposed) return
    if (live?.session === sessionId) live.dropped = true
    owed.delete(sessionId)
    unshown.delete(sessionId)
    drop(sessionId)
    leaveView()
    dispatch({ type: 'reset' })
    // "New conversation" means the agent forgets it too, not just the view.
    void config.memory?.clear(sessionId).catch(() => {})
  }

  const forgetSession = async (id: string, options?: ForgetSessionOptions): Promise<void> => {
    drop(id)
    unshown.delete(id)
    const memory = config.memory
    if (!memory) return
    const under = [...writing].filter(([, of]) => of === id).map(([work]) => work)
    const cleared = memory.clear(id)
    if (under.length === 0) return cleared
    // Cleared now - the page may be closed before that is over - and once more after it.
    const failed = await cleared.then(
      () => undefined,
      (error: unknown) => ({ error }),
    )
    await Promise.allSettled(under)
    if (options?.stillGone) {
      let gone: boolean | undefined
      try {
        gone = await options.stillGone()
      } catch {
        gone = undefined
      }
      // Back since: what its memory holds now is that chat's.
      if (gone === false) return
      // Nobody can say: kept. A clear that failed is still said.
      if (gone === undefined) {
        if (failed) throw failed.error
        return
      }
    }
    // Right after the answer, with nothing awaited between.
    await memory.clear(id)
  }

  const reload = (): void => {
    if (disposed) return
    generation += 1
    build()
  }

  const loadChat = (chat: {
    sessionId: string
    messages?: ChatMessage[]
    totalUsage?: IUsage
  }): void => {
    if (disposed) return
    leaveView()
    const switched = chat.sessionId !== sessionId
    sessionId = chat.sessionId
    if (switched) snapshot = undefined
    const before = state
    dispatch({ type: 'load', messages: chat.messages ?? [], totalUsage: chat.totalUsage })
    // The session is part of the snapshot: a switch is a change even when the view is not.
    if (switched && state === before) changed()
    for (const exchange of unshown.get(sessionId) ?? []) dispatch({ type: 'exchange', ...exchange })
    unshown.delete(sessionId)
    offerOwed()
    syncWatch()
  }

  const forgetSkill = async (name: string): Promise<boolean> => {
    const current = agent
    if (disposed || !current) return false
    return current.forgetSkill(name, (event) =>
      dispatch({ type: 'event', event, maxEvents: options.maxEvents, at: Date.now() }),
    )
  }

  // The waiting request with this id - the run's or an app's.
  const approve = (id: string, opts?: ApproveOptions): void => {
    if (!approvals.approve(id, { remember: opts?.remember })) {
      appApprovals.approve(id, { remember: opts?.remember })
    }
  }

  const deny = (id: string, reason?: string): void => {
    if (!approvals.deny(id, reason)) appApprovals.deny(id, reason)
  }

  const approveAppToolCall = async (
    { frame, ...call }: AppToolCall,
    signal?: AbortSignal,
  ): Promise<void> => {
    const current = agent
    if (!current) throw new Error('The agent is not ready')
    // An older core has no gate for apps: refuse rather than let the call through.
    if (typeof current.approveAppToolCall !== 'function') {
      throw new Error('This version of @dudko.dev/agent-web cannot ask about an app’s calls')
    }
    await current.approveAppToolCall(
      call,
      (event) => {
        // Decided (or given up on): nothing waits on the answer any more. The queue drops a
        // request whose signal aborted; this also covers a core that sends no signal.
        if (event.type === 'tool.approval-resolved') appApprovals.deny(event.id, 'no longer asked')
        dispatch({
          type: 'event',
          // The frame that asked rides on the request's `app`: drawn with that frame.
          event:
            frame !== undefined && event.type === 'tool.approval-requested' && event.app
              ? ({ ...event, app: { ...event.app, frame } } as AgentEvent)
              : event,
          maxEvents: options.maxEvents,
          at: Date.now(),
        })
      },
      signal,
      { remembered: options.appToolGrants ?? pageAppToolGrants },
    )
  }

  const sampleForApp = async (
    request: AppSamplingRequest,
    approveView: (view: AppSamplingView) => Promise<boolean>,
    signal?: AbortSignal,
  ): Promise<AppSamplingResult> => {
    const current = agent
    if (!current) throw new Error('The agent is not ready')
    // An older core cannot: refuse rather than answer without the core's checks.
    if (typeof current.sampleForApp !== 'function') {
      throw new Error('This version of @dudko.dev/agent-web cannot answer an app’s sampling')
    }
    return current.sampleForApp(request, {
      approve: approveView,
      ...(signal ? { signal } : {}),
      sessionId,
      // The only event: its tokens (phase 'app'). The answer is never dispatched.
      onEvent: (event) =>
        dispatch({ type: 'event', event, maxEvents: options.maxEvents, at: Date.now() }),
    })
  }

  const compact = async (): Promise<CompactResult | undefined> => {
    const current = agent
    if (disposed || !current) return undefined
    const work = current.compact({ sessionId })
    writing.set(work, sessionId)
    const result = await work.finally(() => writing.delete(work))
    if (result.compacted) {
      dispatch({
        type: 'event',
        event: {
          type: 'context.compacted',
          scope: 'history',
          beforeTokens: result.beforeTokens,
          afterTokens: result.afterTokens,
        },
        maxEvents: options.maxEvents,
        at: Date.now(),
      })
    }
    return result
  }

  // ── update and dispose ──
  const update = (next: BrowserAgentConfig, how: AgentControllerUpdate = {}): void => {
    if (disposed) return
    const autoStartBefore = options.autoStart
    config = next
    if (how.options) {
      const before = options
      options = how.options
      // Other levels offered: the current one stays when it is still among them. Only when the
      // option itself changed - so a `setThinkingLevels` stays until the host's option changes.
      if (!sameLevels(before.thinkingLevels, options.thinkingLevels)) thinking.offer(options)
    }
    // In the order `useAgent`'s effects ran: the mode, the build, the other tabs.
    const nextMode = modeOf(next)
    if (nextMode !== configMode) {
      configMode = nextMode
      if (nextMode !== mode) setApprovalMode(nextMode)
    }
    if (how.rebuild !== false || !Object.is(options.autoStart, autoStartBefore)) build()
    syncWatch()
    syncSkills()
  }

  const dispose = (): void => {
    if (disposed) return
    // Abort any in-flight run, and release waiting consent requests and questions.
    abort?.abort()
    settleAll({ approved: false, reason: 'the view was closed' })
    appApprovals.settleAll({ approved: false, reason: 'the view was closed' })
    questionQueue.dispose()
    disposed = true
    cancelBuild?.()
    cancelBuild = undefined
    agent = undefined
    closeWatch()
    unfollowSkills?.()
    unfollowSkills = undefined
    listeners.clear()
  }

  // ── start ──
  build()
  syncWatch()
  syncSkills()

  return {
    getSnapshot: () =>
      (snapshot ??= snapshotOf(state, {
        sessionId,
        pendingQuestions,
        approvalMode,
        thinking: thinking.current,
        thinkingLevels: thinking.levels,
      })),
    subscribe: (listener) => {
      if (disposed) return () => {}
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    update,
    dispose,
    get agent() {
      return agent
    },
    get disposed() {
      return disposed
    },
    run,
    stop,
    stopRemote,
    send,
    previewPageContext,
    pageContextCollector: () => pageContexts,
    sendRemote,
    stopSubagent,
    forgetSkill,
    sendUndelivered,
    discardUndelivered,
    reset,
    forgetSession,
    reload,
    approve,
    deny,
    answerQuestion,
    setApprovalMode,
    setThinking: (level) => !disposed && thinking.set(level),
    setThinkingLevels: (levels) => {
      if (!disposed) thinking.offer({ thinkingLevels: levels })
    },
    approveAppToolCall,
    sampleForApp,
    compact,
    loadChat,
    askAboutWrites,
    record,
    showSpoken,
  }
}

// The thinking levels a chat offers (pure helpers, for bindings that import this entry only).
export * from './thinking.js'

// The agent on a server (the swarm's gateway): the same snapshot and methods, no agent here.
export * from './remote-controller.js'

// The page context's collector, for bindings that import this entry only (one that shares nothing
// stands in before a controller exists).
export {
  createPageContextCollector,
  trackPageFocus,
  type PageContext,
  type PageContextCollector,
  type PageContextOptions,
} from './page-context.js'

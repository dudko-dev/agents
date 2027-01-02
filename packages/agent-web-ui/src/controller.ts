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
  AskUserContext,
  AskUserHandler,
  AskUserRequest,
  AppSamplingRequest,
  AppSamplingResult,
  AppSamplingView,
  AppToolCallRequest,
  AskUserAnswer,
  BrowserAgentConfig,
  CompactResult,
  IClosedQuestion,
  RunControl,
  RunFile,
  RunOptions,
  RunResult,
  SessionWatch,
  ToolApprovalContext,
  ToolApprovalMode,
  ToolApprovalRequest,
} from '@dudko.dev/agent-web'
import { createApprovalQueue, type ApprovalQueue } from './approval-queue.js'
import { newChatId } from './chat-history.js'
import { heardTail } from './voice/read-position.js'
import {
  askUserWith,
  createQuestionQueue,
  questionTimeoutOf,
  type PendingQuestion,
  type QuestionQueue,
} from './questions.js'
import {
  chatViewOf,
  createHiddenFeed,
  waitsForPerson,
  type ChatActivity,
  type HiddenChatFollower,
} from './hidden-chats.js'
import {
  agentStateReducer,
  agentStatusOf,
  createInitialAgentState,
  lessonsOf,
  pendingApprovalsOf,
  type AgentAction,
  chatLanguageOf,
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

/** How a run of the controller ended. */
export interface AgentRunOutcome {
  /** It was stopped, here or from another tab. */
  stopped: boolean
  /** Why it failed, when it did. */
  error?: string
}

/** How a controller behaves. `useAgent`'s options are these plus `deps`. */
export interface AgentControllerOptions {
  /**
   * Invoked for every raw agent event, after the internal reducer folds it. With `backgroundRuns`
   * also for those of the chats not shown: `onRunEvent` says which run an event is of.
   */
  onEvent?: AgentEventHandler
  /**
   * The events of the runs this controller starts, each with the run it is of; after `onEvent`.
   */
  onRunEvent?: (event: AgentEvent, run: AgentRunInfo) => void
  /**
   * A run this controller started is over, however it ended (`outcome` says how): the place to
   * drop what the host keeps for that run. Called before a follow-up of the same run begins.
   */
  onRunEnd?: (run: AgentRunInfo, outcome: AgentRunOutcome) => void
  /**
   * Build the agent as soon as the controller is created (default `true`). With `false` it waits
   * for `reload()`.
   */
  autoStart?: boolean
  /** Cap the retained raw event log length (default 200; 0 = unbounded). */
  maxEvents?: number
  /**
   * The app's interface language (BCP-47), asked as each turn begins: what a chat that has none of
   * its own speaks, and what its messages keep (`ChatMessage.lang`). Without it a chat has a
   * language only once one is set (`setChatLanguage`).
   */
  appLanguage?: () => string | undefined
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
  /**
   * A chat goes on answering after another one is opened (default off: leaving a chat stops its
   * run). At most `maxRuns` chats are answered at once (default 3; one that waits for the person
   * counts), and only one of them by a model on this device. A run over a limit is refused, not
   * queued (`RunGoalOptions.onRefused`, `runRefusal`). `loadChat` of a chat that is being answered
   * shows it as it is; the others are in the snapshot's `chats`. A host that saves chats hands the
   * hidden ones to its saver with `followHiddenChats`; to delete one, it calls the saver's `forget`
   * and then `forgetSession`, which stops its run (`stopChat` first, so that nothing of it runs
   * while the delete is under way).
   */
  backgroundRuns?: boolean | { maxRuns?: number }
  /**
   * The person picked a consent mode (`setApprovalMode`: the composer's menu and commands): the
   * place to keep the choice. Not told of a change that came otherwise - a new config, or another
   * chat shown, whose run has a mode of its own.
   */
  onApprovalModeChosen?: (mode: ToolApprovalMode) => void
  /**
   * While it answers `true`, no run starts: `run` is refused (`{ reason: 'not-ready' }`). For a
   * host that is ending the runs before it changes what they run on. Asked at each run.
   */
  runsHeld?: () => boolean
}

/** Why a run (or a compaction) was refused. */
export type RunRefusal =
  /** `limit` chats are being answered already. */
  | { reason: 'too-many-chats'; limit: number }
  /** Another chat is being answered by the model on this device. */
  | { reason: 'device-busy' }
  /**
   * The agent takes no run now: it is being built again, the chat's run began meanwhile, or the
   * host holds runs (`runsHeld`).
   */
  | { reason: 'not-ready' }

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
   * The words were recognized from the person's voice: the message keeps it, and the agent is told
   * that this is their spoken request, which speech to text may have misheard.
   */
  byVoice?: boolean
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
  /**
   * Told when the run is refused (a limit of `backgroundRuns`, or an agent that takes none now),
   * before `run` returns: nothing was sent, and nothing of it is shown.
   */
  onRefused?: (refusal: RunRefusal) => void
  /**
   * What must be done before the agent is given this message (the chat's history fitted to a
   * smaller window, say). The message is shown in its chat meanwhile and the run is that chat's,
   * whichever chat is open by then. Stop ends the wait and gives the message back. An agent on a
   * server (`createRemoteAgentController`) has its own history: not called there.
   */
  before?: () => Promise<unknown>
}

/**
 * What runs of this agent that are not the chat's - background tasks - need of the chat they
 * belong to (`createVoiceChat`'s tasks). Only an agent in the page has it.
 */
export interface ChatTaskHost {
  /** The core and the config of the agent in use; undefined while there is none. */
  current: () => { core: AgentCoreModule; agent: Agent; config: BrowserAgentConfig } | undefined
  /**
   * A task asks the person: `event` announced the request or the question `id`, and has not
   * reached the controller's handler yet. It joins `pendingApprovals` / `pendingQuestions` of
   * whatever chat is shown, is answered with `approve` / `deny` / `answerQuestion`, and the end of
   * the chat's own run, its Stop or another chat do not answer it. Returns what takes it back.
   */
  hold: (id: string, event: AgentEvent) => () => void
  /** Aborted when that conversation is cleared or deleted, or the controller disposed. */
  signal: (sessionId: string) => AbortSignal
  /**
   * A task of that chat goes: left for another one, the chat is kept until this is taken back (the
   * function returned), so that what is recorded in it meanwhile is saved then, not when it is
   * opened again.
   */
  keep: (sessionId: string) => () => void
  /** The chats a task goes in now. */
  chats: () => string[]
  /**
   * That chat was deleted by somebody else (another tab): its tasks end and nothing of them is
   * kept, as after `forgetSession`. Its own run is not touched.
   */
  deleted: (sessionId: string) => void
  /** What a run that is not the chat's spent, counted in that chat's `totalUsage`. */
  spent: (sessionId: string, usage: IUsage) => void
  /** The host's own question, in `pendingQuestions` until it is answered or `signal` aborts. */
  ask: (request: AskUserRequest, signal: AbortSignal) => Promise<AskUserAnswer>
}

/** An exchange no run made, as `record` takes it: what was said, and what was answered aloud. */
export interface ChatExchange {
  user?: string
  assistant?: string
  /** Added under the answer in the agent's MEMORY only, never shown ("no tool ran for this"). */
  note?: string
  /** For the agent alone: kept in its memory, and not shown in the transcript. */
  unseen?: boolean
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
  /** The language of the chat shown (BCP-47), or `'app'`: it has none of its own. */
  chatLanguage: string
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
  /**
   * The chats that are not shown and have something to say in a list of chats, by id
   * (`backgroundRuns`; empty without it).
   */
  chats: Readonly<Record<string, ChatActivity>>
  /**
   * Opening another chat leaves the run of this one going (`backgroundRuns`, with a core that can
   * gate each run by itself): a view offers its chats while one is answered.
   */
  backgroundRuns: boolean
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
   * Abort the shown chat's run of THIS tab (observed between phases and mid-stream), going or
   * waiting for the session. A run followed from another tab is stopped only by `stopRemote`.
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
  /** Abort the run of every chat of this tab, shown or not (the page is being frozen, say). */
  stopAll: () => void
  /** Abort the run of the chat `sessionId`, shown or not: before it is deleted, say. */
  stopChat: (sessionId: string) => void
  /**
   * Why a limit would refuse a run of the shown chat now (`backgroundRuns`): ask before clearing
   * what the person typed. `'compact'` / `'sampling'`: why `compact` or `sampleForApp` would be
   * refused. `undefined`: no limit does.
   */
  runRefusal: (of?: 'run' | 'compact' | 'sampling') => RunRefusal | undefined
  /**
   * Tell `follower` of the chats that are answered while another is shown (`backgroundRuns`), so
   * that they are saved: a `ChatSaver` is one, whose host's `screen()` reads `getSnapshot()`. It
   * is told at once of those there are. Returns the unsubscribe.
   */
  followHiddenChats: (follower: HiddenChatFollower) => () => void
  /**
   * Tell `follower` of a `run` refused without an `onRefused` of its own - a command, a
   * suggestion, a button of the host's - with the words it would have shown (`label`, else the
   * goal), before `run` returns. Not of one refused because the chat is being answered already.
   * `<AgentComposer>` puts the words back into its box and says why. Returns the unsubscribe.
   */
  followRefusals: (follower: (refusal: RunRefusal, words: string) => void) => () => void
  /**
   * Call `listener` after every change (never at once on subscribing). Returns the unsubscribe.
   * After `dispose` nothing is called and subscribing does nothing.
   */
  subscribe: (listener: () => void) => () => void
  /** For background tasks beside the chat's runs; absent with an agent on a server. */
  readonly taskHost?: ChatTaskHost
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
   * While held, a run of the chat shown now (when taken) started from then on asks about every
   * write, also when the chat's mode is `'autopilot'` (a stricter mode stays as it is), and keeps
   * asking until it is over, also with another chat shown (`backgroundRuns`): for a view that
   * answers the requests itself, a voice conversation. No other chat's run is touched, and
   * `approvalMode` does not change. Returns the release.
   * A core without a mode per run (`RunOptions.toolApprovalMode`) refuses such a run.
   * `undefined`: this controller cannot be made to ask (an agent on a server, whose policy
   * raises the requests), so the view does not decide any by itself.
   */
  askAboutWrites: () => (() => void) | undefined
  /**
   * An exchange no run made (a live voice model answered by itself): added to the transcript and
   * to the agent's memory of the conversation, so the next run knows of it. It waits for whatever
   * writes that memory (a run, a compaction). `sessionId` (default: the chat shown) names the
   * conversation: one that is neither shown nor answering gets the messages when it is shown
   * again. `false`: nothing was taken (empty, disposed, an agent on a server).
   */
  record: (exchange: ChatExchange, sessionId?: string) => boolean
  /**
   * The voice was cut on this answer and did not go back to it: the message shows `spoken` (its
   * beginning), the whole answer stays on it (`written`). Nothing changes while the answer is
   * being written, or when `spoken` is not a proper beginning of it. `sessionId`: the chat the
   * message is of (default: the one shown).
   */
  showSpoken: (messageId: string, spoken: string, sessionId?: string) => void
  /**
   * The language a chat speaks (BCP-47, or `'app'`: the app's), from now on: what recognition
   * and reading aloud are to use. That chat's alone - the app's and other chats' stay. The answer
   * being written takes it, what was written keeps its own. `sessionId`: the chat (default: the
   * one shown). `false`: not a language tag, or disposed.
   */
  setChatLanguage: (language: string, sessionId?: string) => boolean
  /**
   * The language a chat speaks (`'app'`: none of its own), of one not in view too while a run of
   * it is held. The snapshot's `chatLanguage` is the shown one's.
   */
  getChatLanguage: (sessionId?: string) => string
  /**
   * Reading this answer aloud was stopped at `offset` of its text, or (`undefined`) no longer is:
   * the message shows it (`ChatMessage.heardUpTo`), and the run after it is told how far the
   * person heard. `sessionId`: the chat the message is of (default: the one shown).
   */
  markHeard: (messageId: string, offset: number | undefined, sessionId?: string) => void
  /**
   * A closed question to a quick model of the agent's (`Agent.decide`), outside any run: nothing of
   * it is a message or memory; its tokens count in the conversation's total. Resolves with the id
   * of the chosen option, or undefined: no answer in time, or an agent that cannot be asked (a
   * server's, an older core).
   */
  decide: (
    question: IClosedQuestion,
    how?: { signal?: AbortSignal; timeoutMs?: number },
  ) => Promise<string | undefined>
  /** The built agent, once ready (`undefined` while building, after a failure or `dispose`). */
  readonly agent: Agent | undefined
  /** Whether `dispose` was called. */
  readonly disposed: boolean
}

/**
 * Every method a binding forwards to its caller: the actions, and what runs in several chats add.
 * A binding typed by it does not compile while one is missing. What a voice conversation needs
 * (`askAboutWrites`, `record`, `showSpoken`, `markHeard`, `decide`) is not among them: it drives
 * the controller itself.
 */
export type AgentControllerMethods = Omit<
  AgentController,
  | 'getSnapshot'
  | 'subscribe'
  | 'update'
  | 'dispose'
  | 'agent'
  | 'disposed'
  | 'askAboutWrites'
  | 'record'
  | 'showSpoken'
  | 'markHeard'
  | 'decide'
  | 'followRefusals'
>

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

const MAX_BACKGROUND_RUNS = 3

/** A run under way in a lane. */
interface LaneRun {
  /** The agent it started with: a rebuild does not take it. */
  readonly agent: Agent
  readonly abort: AbortController
  readonly control: RunControl
  readonly info: AgentRunInfo
  /** Its agent gates each run in a mode of its own, so it may go on while another chat is shown. */
  readonly perRunMode: boolean
  /** A model on this device answers in it. */
  readonly device: boolean
  /** Its chat's consent mode; what gates it is `gateOf`. */
  mode: ToolApprovalMode
  /** A view answers its requests (`askAboutWrites`), for the whole of its life. */
  readonly asks: boolean
  /** The thinking it was asked with. */
  thinking: RunOptions['thinking']
  /** Its `run.start` was heard: the session is its own. */
  started: boolean
  /** Its conversation was cleared or deleted: nothing of it is kept, sent or saved. */
  dropped: boolean
  failed: boolean
  error?: string | undefined
  /** The consent requests and questions it announced. */
  readonly asked: Set<string>
}

/** The mode a run is gated by: its chat's, but never 'autopilot' while a view answers it. */
const gateOf = (run: Pick<LaneRun, 'mode' | 'asks'>): ToolApprovalMode =>
  run.asks && run.mode === 'autopilot' ? 'ask-writes' : run.mode

/** One chat as the controller holds it: the one shown, and each with a run. */
interface Lane {
  readonly sessionId: string
  state: AgentUiState
  readonly approvals: ApprovalQueue
  readonly questions: QuestionQueue
  pendingQuestions: PendingQuestion[]
  run?: LaneRun | undefined
  /** No chat's view any more: it is here only until its stopped run has wound down. */
  detached: boolean
}

/** The id of the consent request or question an event announces, also a helper's. */
const requestIdOf = (event: AgentEvent): string | undefined => {
  let of = event
  while (of.type === 'subagent.event') of = of.event
  return of.type === 'tool.approval-requested' || of.type === 'user.question-asked'
    ? of.id
    : undefined
}

const STRICTNESS = { allow: 0, ask: 1, deny: 2 } as const

/** `next` when it is no looser than `now` (writes first), by the core's own rule; else `now`. */
const stricterMode = (now: ToolApprovalMode, next: ToolApprovalMode): ToolApprovalMode => {
  const decide = agentCoreIfLoaded()?.decideToolPermission
  if (!decide) return next
  const rank = (mode: ToolApprovalMode, readOnly: boolean): number =>
    STRICTNESS[decide({ toolName: '', readOnly, mode })]
  const change = rank(next, false) - rank(now, false) || rank(next, true) - rank(now, true)
  return change >= 0 ? next : now
}

const snapshotOf = (
  state: AgentUiState,
  extra: {
    sessionId: string
    pendingQuestions: PendingQuestion[]
    /** Of background tasks. */
    taskApprovals?: ApprovalView[]
    approvalMode: ToolApprovalMode
    thinking: ThinkingChoice
    thinkingLevels: ThinkingChoice[]
    chats: Readonly<Record<string, ChatActivity>>
    backgroundRuns: boolean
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
    pendingApprovals: [...pendingApprovalsOf(state), ...(extra.taskApprovals ?? [])],
    pendingQuestions: extra.pendingQuestions,
    approvalMode: extra.approvalMode,
    thinking: extra.thinking,
    thinkingLevels: extra.thinkingLevels,
    sessionId: extra.sessionId,
    chatLanguage: chatLanguageOf(state) ?? 'app',
    chats: extra.chats,
    backgroundRuns: extra.backgroundRuns,
  })
}

/**
 * What a controller's snapshot is before anything happened: what a view renders before it has a
 * controller (React's first render, which must not create one; a server render).
 */
export const createInitialAgentSnapshot = (
  config: BrowserAgentConfig,
  options: Pick<AgentControllerOptions, 'thinking' | 'thinkingLevels' | 'backgroundRuns'> = {},
): AgentControllerSnapshot => {
  const thinkingLevels = thinkingLevelsOf(options.thinkingLevels)
  return snapshotOf(createInitialAgentState(), {
    sessionId: config.sessionId ?? 'default',
    pendingQuestions: [],
    approvalMode: modeOf(config),
    thinking: initialThinkingOf(options.thinking, thinkingLevels),
    thinkingLevels,
    chats: Object.freeze({}),
    backgroundRuns: Boolean(options.backgroundRuns),
  })
}

// ── the controller ───────────────────────────────────────────────────────

/** `work`, or an earlier abort of `signal` (what `work` then does is nobody's to wait for). */
const unlessAborted = (work: Promise<unknown>, signal: AbortSignal): Promise<unknown> =>
  new Promise((resolve, reject) => {
    const stop = () => resolve(undefined)
    if (signal.aborted) stop()
    else signal.addEventListener('abort', stop, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop))
  })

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
  // The mode the agent runs with: switched live, and taken by every new agent and run.
  let mode: ToolApprovalMode = modeOf(initialConfig)
  // The config's mode is the source of truth when IT changes; applied live.
  let configMode: ToolApprovalMode = mode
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

  // ── the lanes ──
  // The chat shown, and every chat with a run. Without `backgroundRuns` a chat that was left is
  // only here until its stopped run has wound down.
  const lanes = new Set<Lane>()
  const newLane = (sessionId: string, state: AgentUiState): Lane => {
    // Consent requests and the model's questions (ask_user) wait here for the person, by id. One
    // the core stops waiting for (its timeoutMs ran out, the run stopped) leaves by its signal; a
    // run's end takes the rest down. The questions' timeout is read from the latest config.
    const lane: Lane = {
      sessionId,
      state,
      approvals: createApprovalQueue(),
      questions: createQuestionQueue({
        timeoutMs: () => questionTimeoutOf(config.askUser),
        onChange: (pending) => {
          if (disposed) return
          lane.pendingQuestions = pending
          if (lane === shown) changed()
        },
      }),
      pendingQuestions: [],
      detached: false,
    }
    lanes.add(lane)
    return lane
  }
  // The memory session runs go to is the shown lane's; a chat-history switch changes it.
  let shown: Lane = newLane(initialConfig.sessionId ?? 'default', createInitialAgentState())
  // An MCP App's requests are kept in a queue of their own: they are not a run's, so a run ending
  // (or stopped) does not answer them.
  const appApprovals = createApprovalQueue()

  // ── background tasks (`taskHost`) ──
  // Runs of the agent that are not a chat's: what they ask waits in queues of their own, so no
  // chat's run, Stop or switch answers it.
  const taskApprovals = createApprovalQueue()
  const taskQuestions = createQuestionQueue({
    timeoutMs: () => questionTimeoutOf(config.askUser),
    onChange: () => {
      if (!disposed) changed()
    },
  })
  /** The host's own (`ask`): the core has no time limit for them. */
  const hostQuestions = createQuestionQueue({
    onChange: () => {
      if (!disposed) changed()
    },
  })
  const taskHeld = new Map<string, ApprovalView | undefined>()
  /** The chats a task goes in, with how many (`keep`): one that is left stays a lane. */
  const working = new Map<string, number>()
  const taskSignals = new Map<string, AbortController>()
  const endTasksOf = (session: string): void => {
    taskSignals.get(session)?.abort()
    taskSignals.delete(session)
    working.delete(session)
    letLaneGo(session)
  }
  /** The lane of a chat that was left, and that no run and no task needs. */
  // (With nobody to save it a chat left is let go of: what is recorded shows when it is back.)
  const keeps = (session: string): boolean => feed.followed() && working.has(session)
  const letLaneGo = (session: string): void => {
    for (const lane of lanes) {
      if (lane.sessionId !== session || lane === shown || lane.run || lane.detached) continue
      lanes.delete(lane)
      feed.release(session)
    }
  }

  // How the chats that were answered unseen ended, until they are shown or deleted.
  const unseen = new Map<string, 'unseen' | 'failed'>()
  let chats: Readonly<Record<string, ChatActivity>> = Object.freeze({})
  const feed = createHiddenFeed()
  /** The marks of the chats not shown, anew: whether one changed. */
  const syncMarks = (): boolean => {
    const next = new Map<string, ChatActivity>(unseen)
    for (const lane of lanes) {
      // (One kept for its tasks is answered by nobody: no mark.)
      if (lane === shown || lane.detached || (!lane.run && keeps(lane.sessionId))) continue
      next.set(lane.sessionId, waitsForPerson(lane.state) ? 'waiting' : 'working')
    }
    const same =
      next.size === Object.keys(chats).length && [...next].every(([id, mark]) => chats[id] === mark)
    if (!same) chats = Object.freeze(Object.fromEntries(next))
    return !same
  }

  const dispatchTo = (lane: Lane, action: AgentAction): void => {
    if (disposed) return
    const before = lane.state
    const next = agentStateReducer(before, action)
    if (next === before) return
    lane.state = next
    if (lane === shown) changed()
    else if (!lane.detached) {
      // A hidden chat folds its events silently: listeners hear of a change of its mark only.
      feed.tell(chatViewOf(lane.sessionId, next))
      if (syncMarks()) changed()
    }
    // The notebook is the agent's, not a chat's: what one chat learnt the others show too.
    if (next.learned !== before.learned && action.type !== 'notebook') {
      for (const other of lanes) {
        if (other !== lane) dispatchTo(other, { type: 'notebook', lessons: next.learned })
      }
    }
  }
  const dispatch = (action: AgentAction): void => dispatchTo(shown, action)

  // ── the agent and its runs ──
  let agent: Agent | undefined
  let generation = 0
  // The model that writes an agent's summaries, when the config names one.
  const summaryModels = new WeakMap<Agent, unknown>()
  // How often each conversation was cleared or deleted: an answer asked before says nothing after.
  const cleared = new Map<string, number>()
  const clearedNow = (session: string): void => {
    cleared.set(session, (cleared.get(session) ?? 0) + 1)
    endTasksOf(session)
  }
  // What the person told a run whose chat was left and never took, by session: offered in
  // `undelivered` whenever that chat is in view, until they send or discard it.
  const owed = new Map<string, string[]>()
  const owe = (session: string, texts: string[]): void => {
    if (texts.length > 0) owed.set(session, [...(owed.get(session) ?? []), ...texts])
  }
  const offerOwed = (): void => {
    const offered = shown.state.undelivered
    const have = [...offered]
    // (What the chat's saved record offered already is not offered twice.)
    const more = (owed.get(shown.sessionId) ?? []).filter((text) => {
      const at = have.indexOf(text)
      if (at < 0) return true
      have.splice(at, 1)
      return false
    })
    if (more.length === 0) return
    dispatch({ type: 'undelivered', texts: [...offered, ...more], keepQueued: true })
  }

  // ── several chats at once (`backgroundRuns`) ──
  const background = (): boolean => Boolean(options.backgroundRuns)
  /** What the snapshot says: an older core cannot gate a run by itself, so one left is stopped. */
  const inBackground = (): boolean =>
    background() && (!agent || typeof agent.toolApprovalModeOf === 'function')
  const maxRuns = (): number => {
    const set = options.backgroundRuns
    if (!set) return 1
    const max = typeof set === 'object' ? set.maxRuns : undefined
    return typeof max === 'number' && max >= 1 ? Math.floor(max) : MAX_BACKGROUND_RUNS
  }
  /** `lane`'s run goes on when its chat is left. */
  const goesOn = (lane: Lane): boolean =>
    background() && Boolean(lane.run?.perRunMode && !lane.run.dropped)

  /** A model that runs on this device (WebLLM, the browser's own): it answers one at a time. */
  const onDevice = (model: unknown): boolean =>
    typeof model === 'object' &&
    model !== null &&
    agentCoreIfLoaded()?.selectToolMode?.(model as Agent['models']['executor']) === 'prompted'
  const summaryModelOf = (of: Agent): unknown => summaryModels.get(of) ?? of.models?.synthesizer
  const runsOnDevice = (of: Agent): boolean => {
    const { planner, executor, synthesizer, tiers } = of.models ?? {}
    const stages = [planner, executor, synthesizer, ...Object.values(tiers ?? {})]
    return [...stages, summaryModelOf(of)].some(onDevice)
  }
  const deviceHeldByAnother = (session: string): boolean =>
    [...lanes].some((l) => l.sessionId !== session && l.run?.device)

  // A chat takes no other run while one of its own is under way or winding down - and, without
  // `backgroundRuns`, none while a run of a chat that was left winds down.
  const occupied = (session: string): boolean =>
    [...lanes].some((l) => l.run && (l.sessionId === session || (!background() && l.detached)))
  const refusalFollowers = new Set<(refusal: RunRefusal, words: string) => void>()
  const followRefusals = (follower: (refusal: RunRefusal, words: string) => void) => {
    if (disposed) return () => {}
    refusalFollowers.add(follower)
    return () => void refusalFollowers.delete(follower)
  }
  // A refused run is said to whoever asked for it, else to the views that follow refusals.
  const refused = (
    refusal: RunRefusal,
    goal: string,
    runOptions: RunGoalOptions | undefined,
    quiet = false,
  ): void => {
    if (disposed) return
    if (runOptions?.onRefused) return runOptions.onRefused(refusal)
    if (quiet) return
    for (const follower of refusalFollowers) {
      try {
        follower(refusal, runOptions?.label ?? goal)
      } catch {
        /* a bad view must not break the others */
      }
    }
  }
  /** What refuses a run of `session` by `of` now: the host holding runs, or a limit. */
  const refusalOf = (session: string, of: Agent): RunRefusal | undefined => {
    if (options.runsHeld?.()) return { reason: 'not-ready' }
    const others = [...lanes].filter((l) => l.run && l.sessionId !== session)
    const limit = maxRuns()
    if (others.length >= limit) return { reason: 'too-many-chats', limit }
    if (others.some((l) => l.run?.device) && runsOnDevice(of)) return { reason: 'device-busy' }
    return undefined
  }
  const runRefusal = (of: 'run' | 'compact' | 'sampling' = 'run'): RunRefusal | undefined => {
    const current = agent
    if (disposed || !current) return undefined
    const session = shown.sessionId
    if (of === 'run') return occupied(session) ? undefined : refusalOf(session, current)
    const model = of === 'sampling' ? current.models?.synthesizer : summaryModelOf(current)
    return background() && deviceHeldByAnother(session) && onDevice(model)
      ? { reason: 'device-busy' }
      : undefined
  }

  // What is asked of a chat and answers later lands in that chat while it is held, not in whichever
  // chat is shown by then. (Without `backgroundRuns`: in the one shown.)
  const pinned = (): ((action: AgentAction) => void) => {
    const session = shown.sessionId
    const before = cleared.get(session)
    return (action) => {
      if (!background()) return dispatch(action)
      if (cleared.get(session) !== before) return
      const lane = [...lanes].find((l) => l.sessionId === session && !l.detached)
      if (lane) dispatchTo(lane, action)
    }
  }

  // A request reaches its own chat: the run that announced it. One of no run of this controller's
  // (the host ran the agent itself) is the shown chat's.
  const askerOf = (id: string): Lane => [...lanes].find((l) => l.run?.asked.has(id)) ?? shown
  const uiOnRequest = (req: ToolApprovalRequest, ctx?: ToolApprovalContext) =>
    (req.app
      ? appApprovals
      : taskHeld.has(req.id)
        ? taskApprovals
        : askerOf(req.id).approvals
    ).handler(req, ctx)
  const uiOnQuestion: AskUserHandler = (request, ctx) =>
    (taskHeld.has(request.id) ? taskQuestions : askerOf(request.id).questions).handler(request, ctx)

  const settle = (lane: Lane, reason: string): void => {
    lane.approvals.settleAll({ approved: false, reason })
    lane.questions.cancel()
  }
  const halt = (lane: Lane, reason: string): void => {
    // The run's signal first: the core ends a question's wait as stopped, then nobody is asked.
    lane.run?.abort.abort()
    settle(lane, reason)
  }

  // The consent mode in effect for the chat shown: its run's, while that has one of its own.
  const policy = (): ToolApprovalMode =>
    background() && shown.run?.perRunMode ? shown.run.mode : mode

  // A looser choice is for the chat's run: a lone background task, whose changes a voice announces,
  // would take it for its own (`choose` in the core: no run named, one going).
  const tellAgent = (next: ToolApprovalMode): void => {
    const tasks = taskSignals.size > 0 || taskHeld.size > 0
    agent?.setToolApprovalMode(next, tasks ? { runId: shown.run?.info.runId } : undefined)
  }

  const applyApprovalMode = (next: ToolApprovalMode): void => {
    if (disposed) return
    const before = policy()
    mode = next
    // A run a view answers is not loosened to 'autopilot': that choice is for the runs to come.
    const keeps = next === 'autopilot' && Boolean(shown.run?.asks)
    // What the core does with the choice: the shown chat's run takes it as it is, every other
    // only when it is stricter.
    const agents = new Set(agent ? [agent] : [])
    const tightened: LaneRun[] = []
    for (const lane of lanes) {
      if (!lane.run) continue
      const was = lane.run.mode
      lane.run.mode = lane === shown ? next : stricterMode(was, next)
      if (lane !== shown && lane.run.mode !== was) tightened.push(lane.run)
      agents.add(lane.run.agent)
    }
    if (background()) {
      const named = keeps ? undefined : shown.run?.info.runId
      for (const of of agents) of.setToolApprovalMode(next, { runId: named })
      // Named one by one: the core tightens other runs only by a choice stricter than its own mode,
      // and a run loosened by its own choice may be looser than that.
      for (const { agent: of, info } of tightened) {
        if (info.runId) of.setToolApprovalMode(next, { runId: info.runId })
      }
      // (Else the agent hears of it when that run is over: `runIn`.)
    } else if (!keeps) tellAgent(next)
    if (policy() !== before) changed()
  }

  // The build's own status. A rebuild while a run is in flight (a setting changed mid-run) must
  // not flip the view out of 'running': the run keeps the agent it started with, and the new one
  // takes the next run.
  type BuildStatus = { status: 'idle' | 'initializing' | 'ready' | 'error'; error?: string }
  let buildStatus: BuildStatus = { status: 'idle' }
  const setBuildStatus = (next: BuildStatus): void => {
    buildStatus = next
    if (!occupied(shown.sessionId)) dispatch({ type: 'status', ...next })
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
      options.questions !== false ? askUserWith(cfg.askUser, uiOnQuestion) : cfg.askUser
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
        summaryModels.set(next, built.compaction?.model)
        agent = next
        // The notebook belongs to the agent just built: what its store brought back (or nothing).
        const lessons = lessonsOf(next.listLearnedSkills())
        for (const lane of lanes) dispatchTo(lane, { type: 'notebook', lessons })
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
  const closeWatch = (): void => {
    watch?.close()
    watch = undefined
  }
  const syncWatch = (): void => {
    const db =
      options.watch !== false && config.sessionLock !== 'off' ? dbNameOf(config.memory) : undefined
    const sessionId = shown.sessionId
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
        // (`run.started`: its `run.start` was heard. While it only WAITS for the session, the
        // other tab's run is still followed.)
        if (shown.run?.started) return
        dispatch({
          type: 'event',
          event,
          remote: true,
          maxEvents: options.maxEvents,
          at: Date.now(),
        })
      },
      onState: (s) => {
        if (shown.run?.started && s.running) return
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
          .then((skills) => {
            const lessons = lessonsOf(skills)
            for (const lane of lanes) dispatchTo(lane, { type: 'notebook', lessons })
          })
          .catch(() => {})
      },
    )
  }

  // What is under way that writes a session's memory - a run (its turn, as it ends), a
  // compaction - and the session it writes.
  const writing = new Map<Promise<unknown>, string>()

  // The chats whose consent requests a view answers itself (`askAboutWrites`), with how many do.
  const held = new Map<string, number>()
  const askAboutWrites = (): (() => void) => {
    const session = shown.sessionId
    held.set(session, (held.get(session) ?? 0) + 1)
    let holds = true
    return () => {
      if (!holds) return
      holds = false
      const left = (held.get(session) ?? 1) - 1
      if (left > 0) held.set(session, left)
      else held.delete(session)
    }
  }

  // Exchanges no run made, written one after another; which of `writing` they are.
  let recording: Promise<unknown> = Promise.resolve()
  const records = new Set<Promise<unknown>>()
  // What was said of a chat that is not held: it lands when that chat is shown again, for its
  // writer to save.
  const unshown = new Map<string, AgentAction[]>()
  // What no run says of a chat lands in that chat, whichever is shown by then.
  const landIn = (session: string, action: AgentAction): void => {
    if (disposed) return
    const lane =
      session === shown.sessionId
        ? shown
        : [...lanes].find((l) => l.sessionId === session && !l.detached)
    if (lane) dispatchTo(lane, action)
    else unshown.set(session, [...(unshown.get(session) ?? []), action])
  }

  const setChatLanguage = (language: string, of: string = shown.sessionId): boolean => {
    if (disposed) return false
    if (language !== 'app' && !/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(language)) return false
    const lang = language === 'app' ? options.appLanguage?.() : language
    landIn(of, { type: 'chat-language', lang })
    return true
  }

  const getChatLanguage = (of: string = shown.sessionId): string => {
    const lane =
      of === shown.sessionId ? shown : [...lanes].find((l) => l.sessionId === of && !l.detached)
    if (lane) return chatLanguageOf(lane.state) ?? 'app'
    // Of a chat not held: what was set of it and waits for it to be shown.
    for (const action of [...(unshown.get(of) ?? [])].reverse())
      if (action.type === 'chat-language') return action.lang ?? 'app'
    return 'app'
  }

  // The language of a turn that begins in the chat of `lane`.
  const languageFor = (state: AgentUiState): { lang?: string } => {
    const lang = chatLanguageOf(state) ?? options.appLanguage?.()
    return lang ? { lang } : {}
  }

  const record = (exchange: ChatExchange, of: string = shown.sessionId): boolean => {
    const user = exchange.user?.trim() ?? ''
    const assistant = exchange.assistant?.trim() ?? ''
    if (disposed || (!user && !assistant)) return false
    const generation = cleared.get(of) ?? 0
    const at = Date.now()
    const runs = () =>
      [...writing].filter(([work, s]) => s === of && !records.has(work)).map(([work]) => work)
    const work = recording.then(async () => {
      // After the run or compaction under way (and a follow-up run it starts).
      for (let busy = runs(); busy.length; busy = runs()) await Promise.allSettled(busy)
      // Cleared or deleted meanwhile (`reset`, `forgetSession`).
      if ((cleared.get(of) ?? 0) !== generation) return
      if (!exchange.unseen) {
        const lane =
          of === shown.sessionId ? shown : [...lanes].find((l) => l.sessionId === of && !l.detached)
        const language = lane ? languageFor(lane.state) : {}
        landIn(of, { type: 'exchange', user, assistant, at, ...language })
      }
      const memory = config.memory
      if (!memory) return
      // Only the runner writes a "[done: ...]": a model's look-alike is made harmless.
      const { neutralizeActionRecords: plain } = await loadAgentCore()
      if (user) await memory.append(of, { role: 'user', content: plain(user) })
      if (assistant) {
        const kept = plain(assistant)
        // (A note may quote what the model wrote.)
        const content = exchange.note ? `${kept}\n${plain(exchange.note)}` : kept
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

  const showSpoken = (messageId: string, spoken: string, session: string = shown.sessionId): void =>
    landIn(session, { type: 'spoken', id: messageId, spoken })

  const markHeard: AgentController['markHeard'] = (messageId, offset, session = shown.sessionId) =>
    landIn(session, { type: 'heard', id: messageId, offset })

  /**
   * What the last answer of a chat was heard up to, when it was not heard to its end: its reading
   * was stopped, or the person spoke over it in a conversation (the message shows what was said,
   * the agent's memory has all of it).
   */
  const heardOf = (messages: readonly ChatMessage[]): string | undefined => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i]!
      if (m.role !== 'assistant') continue
      if (m.heardUpTo !== undefined) return heardTail(m.content, m.heardUpTo)
      if (m.written !== undefined) return heardTail(m.content, m.content.length)
      return m.unheard ? '' : undefined
    }
    return undefined
  }

  // ── the methods ──
  /** A lane not shown whose run is over is let go of: the saved chat is what is left of it. */
  const retire = (lane: Lane, ended: LaneRun): void => {
    // (Unless a task of it goes: `keep`.)
    const kept = !lane.detached && keeps(lane.sessionId)
    if (!kept) lanes.delete(lane)
    if (!lane.detached) {
      unseen.set(lane.sessionId, ended.failed ? 'failed' : 'unseen')
      if (!kept) feed.release(lane.sessionId)
    }
    if (syncMarks()) changed()
  }

  const runIn = async (
    lane: Lane,
    goal: string,
    runOptions?: RunGoalOptions,
    // A follow-up of a chat not shown goes on as the run before it did.
    carried?: Pick<LaneRun, 'mode' | 'thinking' | 'asks'>,
  ): Promise<RunResult | undefined> => {
    const current = agent
    // An agent was built: the core is loaded.
    const core = agentCoreIfLoaded()
    const session = lane.sessionId
    // Not ready, or already running (the answer shows that: no view is told).
    if (disposed || !current || !core || occupied(session)) {
      refused({ reason: 'not-ready' }, goal, runOptions, occupied(session))
      return undefined
    }
    const no = refusalOf(session, current)
    if (no) {
      refused(no, goal, runOptions)
      return undefined
    }
    // A view answers this chat's requests (`askAboutWrites`), or did when the run that this one
    // follows was asked for.
    const asks = Boolean(carried?.asks) || held.has(session)
    const chosen = carried?.mode ?? mode
    // A core without a mode per run would run the writes unseen: refused rather than let through.
    if (asks && chosen === 'autopilot' && typeof current.toolApprovalModeOf !== 'function') {
      const error = 'This version of @dudko.dev/agent-web cannot ask about one run’s writes'
      dispatchTo(lane, { type: 'event', event: { type: 'error', phase: 'run', error } })
      return undefined
    }
    const controller = new AbortController()
    const runControl = core.createRunControl()
    // Named before it begins, so that a chat saved while it waits already says whose turn it is.
    const runId = globalThis.crypto ? newChatId() : undefined
    const info: AgentRunInfo = { runId, sessionId: session }
    const running: LaneRun = {
      agent: current,
      abort: controller,
      control: runControl,
      info,
      perRunMode: typeof current.toolApprovalModeOf === 'function',
      device: runsOnDevice(current),
      mode: chosen,
      asks,
      thinking: undefined,
      started: false,
      dropped: false,
      failed: false,
      asked: new Set(),
    }
    lane.run = running
    // What the run never showed the agent; read once it is over.
    let left: string[] = []
    // Stopped - here, or from another tab (the run's own result says so).
    let stopped = false
    // Whether it began (its run.start): a run stopped while it only waited began nothing.
    let began = false
    const shownGoal = runOptions?.label ?? goal
    // (Read before this message's turn is there.)
    const cut = heardOf(lane.state.messages)
    // A chat that was left without its run going on hears nothing more.
    const say = (action: AgentAction): void => {
      if (!lane.detached) dispatchTo(lane, action)
    }
    say({ type: 'status', status: 'running' })
    // Shown at once: the run's own turn (`run.start`) comes once it has the session.
    // A message of attachments only has no text to show (`label: ''`): its attachments are it.
    const shownAtAll = Boolean(shownGoal.trim() || runOptions?.attachments?.length)
    if (shownAtAll) {
      say({
        type: 'submitted',
        goal: shownGoal,
        ...(runId ? { runId } : {}),
        ...(runOptions?.attachments?.length ? { attachments: runOptions.attachments } : {}),
        ...(runOptions?.byVoice ? { byVoice: true } : {}),
        ...languageFor(lane.state),
      })
    }
    let over = () => {}
    const written = new Promise<void>((resolve) => (over = resolve))
    writing.set(written, session)
    try {
      // Read at send time: the location may ask the browser now (its own prompt).
      const context =
        runOptions?.context === false
          ? undefined
          : (runOptions?.context ?? (await pageContexts.collect({ ask: true })))
      // The person's pick for this run (`setThinking`); 'auto' sends nothing.
      running.thinking = carried ? carried.thinking : thinking.runLevel()
      const heard = (event: AgentEvent): void => {
        const start = event.type === 'run.start'
        // Without WebCrypto the core names the run.
        if (event.type === 'run.start') info.runId ??= event.runId
        const asked = requestIdOf(event)
        if (asked !== undefined) running.asked.add(asked)
        if (event.type === 'error' && event.phase === 'run') {
          running.failed = true
          running.error = event.error
        }
        // From here the session is this run's: whatever the run before it still sends is late.
        // (Of a chat that has left the view, a start heard only now is nothing that chat saw.)
        if (start && !lane.detached) {
          running.started = true
          began = true
        }
        const seen =
          start && runOptions?.label !== undefined ? { ...event, goal: runOptions.label } : event
        say({
          type: 'event',
          event: seen,
          maxEvents: options.maxEvents,
          at: Date.now(),
          // What the user sent waits with the run: shown as queued meanwhile.
          ...(event.type === 'session.busy' && shownAtAll
            ? {
                goal:
                  shownGoal.trim() || (runOptions?.attachments ?? []).map((a) => a.name).join(', '),
              }
            : {}),
          ...(start && runOptions?.attachments?.length
            ? { attachments: runOptions.attachments }
            : {}),
          ...(start && runOptions?.byVoice ? { byVoice: true } : {}),
          ...(start ? languageFor(lane.state) : {}),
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
      }
      if (runOptions?.before) {
        await unlessAborted(runOptions.before(), controller.signal)
        // Stopped (or its chat let go of) while it waited: the run never began.
        if (controller.signal.aborted) {
          heard({ type: 'stopped' })
          left = runControl.pending()
          stopped = true
          return undefined
        }
      }
      const result = await current.run(goal, {
        signal: controller.signal,
        control: runControl,
        sessionId: session,
        ...(runId ? { runId } : {}),
        ...(context && Object.keys(context).length ? { context } : {}),
        ...(runOptions?.images?.length ? { images: runOptions.images } : {}),
        ...(runOptions?.files?.length ? { files: runOptions.files } : {}),
        ...(runOptions?.mode ? { mode: runOptions.mode } : {}),
        ...(runOptions?.byVoice ? { byVoice: true } : {}),
        ...(cut === undefined ? {} : { readAloudUpTo: cut }),
        ...(running.thinking ? { thinking: running.thinking } : {}),
        // Its chat's mode among several; a run a view answers never begins on 'autopilot'.
        // With tasks beside the chat the agent's own mode only ever gets stricter (`tellAgent`).
        ...((background() || asks || taskSignals.size > 0) && running.perRunMode
          ? { toolApprovalMode: gateOf(running) }
          : {}),
        onEvent: heard,
      })
      left = result.undelivered ?? []
      stopped = result.stopped
      return result
    } catch (err) {
      left = runControl.pending()
      running.failed = true
      running.error = errMessage(err)
      say({
        type: 'event',
        event: { type: 'error', phase: 'run', error: running.error },
        maxEvents: options.maxEvents,
      })
      return undefined
    } finally {
      writing.delete(written)
      over()
      lane.run = undefined
      settle(lane, 'the run ended')
      // The 'autopilot' the agent was not told of while this run went. Without `backgroundRuns`
      // only: there no other run goes, which a choice with no run named would loosen.
      if (asks && !background() && mode === 'autopilot') tellAgent(mode)
      // Whatever the agent did meanwhile: rebuilt, still building, or gone.
      if (!lane.detached) say({ type: 'status', ...buildStatus })
      else if (!shown.run) dispatch({ type: 'status', ...buildStatus })
      try {
        options.onRunEnd?.(info, {
          stopped,
          ...(running.error !== undefined ? { error: running.error } : {}),
        })
      } catch {
        /* a bad host handler must not break the run */
      }
      const gone = lane.detached
      let next: string | undefined
      if (running.dropped) {
        // (`reset`, a delete: the conversation is gone, these words with it.)
        say({ type: 'undelivered', texts: [] })
      } else {
        // Stopped while it waited for the session: what the user sent goes back to them.
        if ((stopped || gone) && !began && shownGoal.trim()) left = [shownGoal, ...left]
        if (gone) {
          // Its chat left the view: what that chat was told and the run never took stays that
          // chat's.
          owe(session, left)
          if (session === shown.sessionId) offerOwed()
        } else if (left.length > 0) {
          const current = agent
          if (
            !controller.signal.aborted &&
            !stopped &&
            options.followUp !== false &&
            current &&
            !occupied(session) &&
            !refusalOf(session, current)
          ) {
            // Said too late for this run: just send it next.
            say({ type: 'undelivered', texts: [], settle: true })
            next = left.join('\n\n')
          } else {
            say({ type: 'undelivered', texts: left })
            // Of a chat not shown: offered when it is.
            if (lane !== shown) owe(session, left)
          }
        } else {
          say({ type: 'undelivered', texts: [] })
        }
      }
      if (next !== undefined) {
        // Of a chat not shown: as the run it follows, and with nothing of what the person looks at
        // now - that is another chat's page.
        if (lane === shown) void runIn(lane, next)
        else void runIn(lane, next, { context: false }, running)
      }
      if (lane !== shown && !lane.run) retire(lane, running)
    }
  }
  const run = (goal: string, runOptions?: RunGoalOptions) => runIn(shown, goal, runOptions)

  const send = (text: string, sendOptions?: SendOptions): boolean => {
    // How `send` and `stopSubagent` reach the shown chat's run.
    const control = shown.run?.control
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
  const stopSubagent = (id: string): boolean => shown.run?.control.stopSubagent(id) ?? false
  const sendUndelivered = (): void | Promise<unknown> => {
    const texts = shown.state.undelivered
    // A run under way or still winding down takes no other, and one over a limit is refused: the
    // words stay offered (`runRefusal` says why).
    // (With no agent - it is being built - they stay offered too.)
    if (disposed || texts.length === 0 || occupied(shown.sessionId) || !agent) return
    if (refusalOf(shown.sessionId, agent)) return
    owed.delete(shown.sessionId)
    dispatch({ type: 'undelivered', texts: [], settle: true })
    return run(texts.join('\n\n'))
  }
  const discardUndelivered = (): void => {
    owed.delete(shown.sessionId)
    dispatch({ type: 'undelivered', texts: [], settle: true })
  }

  const stop = (): void => halt(shown, 'stopped by the user')
  const stopAll = (): void => {
    for (const lane of lanes) halt(lane, 'stopped by the user')
  }
  const stopChat = (sessionId: string): void => {
    for (const lane of lanes) {
      if (lane.sessionId === sessionId) halt(lane, 'stopped by the user')
    }
  }

  const answerQuestion = (id: string, answer: AskUserAnswer): boolean =>
    taskQuestions.answer(id, answer) ||
    hostQuestions.answer(id, answer) ||
    [...lanes].some((lane) => lane.questions.answer(id, answer))

  // The shown chat is about to give way. With `backgroundRuns` its run goes on; else it is
  // stopped, since nobody could answer or stop it from here on, and nothing more is said to it.
  const leave = (): void => {
    if (goesOn(shown) || (!shown.run && keeps(shown.sessionId))) return
    shown.run?.abort.abort()
    shown.detached = true
  }

  /** `next` is the chat shown from now on. */
  const show = (next: Lane): void => {
    const left = shown
    shown = next
    snapshot = undefined
    unseen.delete(next.sessionId)
    const kept = !left.detached && keeps(left.sessionId) && left.sessionId !== next.sessionId
    if (left !== next && !left.run && !kept) lanes.delete(left)
    syncMarks()
    if (left === next) return
    feed.release(next.sessionId)
    // (A lane that is not detached goes on.)
    if (!left.detached) feed.tell(chatViewOf(left.sessionId, left.state))
  }

  const reset = (): void => {
    if (disposed) return
    const session = shown.sessionId
    for (const lane of lanes) if (lane.sessionId === session && lane.run) lane.run.dropped = true
    owed.delete(session)
    clearedNow(session)
    shown.run?.abort.abort()
    shown.detached = true
    show(newLane(session, agentStateReducer(shown.state, { type: 'reset' })))
    changed()
    // "New conversation" means the agent forgets it too, not just the view.
    void config.memory?.clear(session).catch(() => {})
  }

  // A deleted chat answering with `backgroundRuns` is stopped, and nothing of it is kept, sent or
  // told from here on.
  const dropRuns = (id: string): void => {
    clearedNow(id)
    for (const lane of lanes) {
      if (lane.sessionId !== id || !lane.run) continue
      lane.run.dropped = true
      if (lane !== shown) lane.detached = true
      halt(lane, 'the chat was deleted')
    }
    feed.release(id)
    owed.delete(id)
    unseen.delete(id)
    if (syncMarks()) changed()
  }

  const forgetSession = async (id: string, options?: ForgetSessionOptions): Promise<void> => {
    clearedNow(id)
    unshown.delete(id)
    // (Also of a chat still answered unseen since before the option was turned off.)
    const several =
      background() ||
      unseen.has(id) ||
      [...lanes].some((l) => l !== shown && l.sessionId === id && l.run && !l.detached)
    if (several) dropRuns(id)
    const under = [...writing].filter(([, of]) => of === id).map(([work]) => work)
    const memory = config.memory
    if (!memory) {
      // Its run's end is waited for all the same: the caller deletes the saved chat next.
      if (several) await Promise.allSettled(under)
      return
    }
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
    // A chat that is being answered is shown as it is: what was stored of it is older.
    const live = [...lanes].find(
      (l) =>
        l.sessionId === chat.sessionId &&
        !l.detached &&
        (l.run ? l !== shown || goesOn(l) : l !== shown),
    )
    leave()
    if (live) show(live)
    else {
      const next = newLane(
        chat.sessionId,
        agentStateReducer(shown.state, {
          type: 'load',
          messages: chat.messages ?? [],
          totalUsage: chat.totalUsage,
        }),
      )
      // The status came along from the chat that was left, whose run may go on.
      if (background() && !occupied(next.sessionId)) {
        next.state = agentStateReducer(next.state, { type: 'status', ...buildStatus })
      }
      show(next)
    }
    // The session is part of the snapshot: a switch is a change even when the view is not.
    changed()
    for (const action of unshown.get(chat.sessionId) ?? []) dispatch(action)
    unshown.delete(chat.sessionId)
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

  // The waiting request with this id - a run's or an app's.
  const consentQueues = (): ApprovalQueue[] => [
    ...[...lanes].map((lane) => lane.approvals),
    appApprovals,
    taskApprovals,
  ]
  const approve = (id: string, opts?: ApproveOptions): void => {
    consentQueues().some((queue) => queue.approve(id, { remember: opts?.remember }))
  }

  const deny = (id: string, reason?: string): void => {
    consentQueues().some((queue) => queue.deny(id, reason))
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
    const land = pinned()
    await current.approveAppToolCall(
      call,
      (event) => {
        // Decided (or given up on): nothing waits on the answer any more. The queue drops a
        // request whose signal aborted; this also covers a core that sends no signal.
        if (event.type === 'tool.approval-resolved') appApprovals.deny(event.id, 'no longer asked')
        land({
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
      {
        remembered: options.appToolGrants ?? pageAppToolGrants,
        // Judged by the mode of the chat the app is shown in.
        ...(background() || taskSignals.size > 0
          ? { runId: shown.run?.info.runId, mode: shown.run?.mode ?? mode }
          : {}),
      },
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
    if (runRefusal('sampling')) {
      // The app is told this, in the core's own kind of error.
      const message = 'The model on this device is answering another chat'
      const Refused = agentCoreIfLoaded()?.AppSamplingError
      throw Refused ? new Refused('rate-limited', message) : new Error(message)
    }
    const land = pinned()
    return current.sampleForApp(request, {
      approve: approveView,
      ...(signal ? { signal } : {}),
      sessionId: shown.sessionId,
      // The only event: its tokens (phase 'app'). The answer is never dispatched.
      onEvent: (event) =>
        land({ type: 'event', event, maxEvents: options.maxEvents, at: Date.now() }),
    })
  }

  const decide: AgentController['decide'] = async (question, how = {}) => {
    // (A disposed controller has no agent.)
    const current = agent
    if (typeof current?.decide !== 'function') return undefined
    const land = pinned()
    return current.decide(question, {
      ...how,
      sessionId: shown.sessionId,
      // The only events: what it cost.
      onEvent: (event) =>
        land({ type: 'event', event, maxEvents: options.maxEvents, at: Date.now() }),
    })
  }

  const compact = async (): Promise<CompactResult | undefined> => {
    const current = agent
    if (disposed || !current || runRefusal('compact')) return undefined
    const sessionId = shown.sessionId
    const land = pinned()
    const work = current.compact({ sessionId })
    writing.set(work, sessionId)
    const result = await work.finally(() => writing.delete(work))
    if (result.compacted) {
      land({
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
      const offered = inBackground()
      options = how.options
      if (inBackground() !== offered) changed()
      // Other levels offered: the current one stays when it is still among them. Only when the
      // option itself changed - so a `setThinkingLevels` stays until the host's option changes.
      if (!sameLevels(before.thinkingLevels, options.thinkingLevels)) thinking.offer(options)
    }
    // In the order `useAgent`'s effects ran: the mode, the build, the other tabs.
    const nextMode = modeOf(next)
    if (nextMode !== configMode) {
      configMode = nextMode
      if (nextMode !== mode) applyApprovalMode(nextMode)
    }
    if (how.rebuild !== false || !Object.is(options.autoStart, autoStartBefore)) build()
    syncWatch()
    syncSkills()
  }

  const dispose = (): void => {
    if (disposed) return
    feed.close()
    // Abort the runs, and release waiting consent requests and questions.
    for (const lane of lanes) {
      lane.run?.abort.abort()
      lane.approvals.settleAll({ approved: false, reason: 'the view was closed' })
      lane.questions.dispose()
    }
    appApprovals.settleAll({ approved: false, reason: 'the view was closed' })
    for (const session of [...taskSignals.keys()]) endTasksOf(session)
    taskApprovals.settleAll({ approved: false, reason: 'the view was closed' })
    taskQuestions.dispose()
    hostQuestions.dispose()
    disposed = true
    cancelBuild?.()
    cancelBuild = undefined
    agent = undefined
    closeWatch()
    unfollowSkills?.()
    unfollowSkills = undefined
    listeners.clear()
    refusalFollowers.clear()
  }

  const taskHost: ChatTaskHost = {
    current: () => {
      const core = agentCoreIfLoaded()
      return !disposed && agent && core ? { core, agent, config } : undefined
    },
    hold: (id, event) => {
      taskHeld.set(
        id,
        pendingApprovalsOf(
          agentStateReducer(createInitialAgentState(), { type: 'event', event }),
        )[0],
      )
      if (!disposed) changed()
      return () => {
        if (taskHeld.delete(id) && !disposed) changed()
      }
    },
    signal: (session) => {
      const controller = taskSignals.get(session) ?? new AbortController()
      if (disposed) controller.abort()
      else taskSignals.set(session, controller)
      return controller.signal
    },
    keep: (session) => {
      working.set(session, (working.get(session) ?? 0) + 1)
      const { signal } = taskSignals.get(session) ?? new AbortController()
      let held = true
      return () => {
        if (!held) return
        held = false
        // What was recorded last lands first. (Of a cleared chat nothing is left to let go of.)
        void recording.then(() => {
          const left = (working.get(session) ?? 0) - 1
          if (signal.aborted || disposed) return
          if (left > 0) return void working.set(session, left)
          working.delete(session)
          letLaneGo(session)
        })
      }
    },
    chats: () => [...working.keys()],
    deleted: (session) => {
      if (!disposed) clearedNow(session)
    },
    spent: (session, usage) =>
      landIn(session, {
        type: 'event',
        event: { type: 'usage', phase: 'app', usage },
        maxEvents: options.maxEvents,
        at: Date.now(),
      }),
    ask: (request, signal) => hostQuestions.handler(request, { signal } as AskUserContext),
  }

  // ── start ──
  build()
  syncWatch()
  syncSkills()

  return {
    getSnapshot: () =>
      (snapshot ??= snapshotOf(shown.state, {
        sessionId: shown.sessionId,
        pendingQuestions:
          taskQuestions.pending().length || hostQuestions.pending().length
            ? [...shown.pendingQuestions, ...taskQuestions.pending(), ...hostQuestions.pending()]
            : shown.pendingQuestions,
        taskApprovals: [...taskHeld.values()].flatMap((view) => view ?? []),
        approvalMode: policy(),
        thinking: thinking.current,
        thinkingLevels: thinking.levels,
        chats,
        backgroundRuns: inBackground(),
      })),
    subscribe: (listener) => {
      if (disposed) return () => {}
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    followHiddenChats: (follower) => {
      if (disposed) return () => {}
      const hidden = [...lanes].filter((l) => l !== shown && !l.detached)
      return feed.follow(
        follower,
        hidden.map((l) => chatViewOf(l.sessionId, l.state)),
      )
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
    runRefusal,
    followRefusals,
    stop,
    stopAll,
    stopChat,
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
    setApprovalMode: (next) => {
      if (disposed) return
      applyApprovalMode(next)
      try {
        options.onApprovalModeChosen?.(next)
      } catch {
        /* a bad host handler must not undo the choice */
      }
    },
    setThinking: (level) => !disposed && thinking.set(level),
    setThinkingLevels: (levels) => {
      if (!disposed) thinking.offer({ thinkingLevels: levels })
    },
    approveAppToolCall,
    decide,
    sampleForApp,
    compact,
    loadChat,
    askAboutWrites,
    record,
    showSpoken,
    markHeard,
    setChatLanguage,
    getChatLanguage,
    taskHost,
  }
}

export type { ChatActivity, HiddenChatFollower } from './hidden-chats.js'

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

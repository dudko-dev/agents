import type {
  AgentEvent,
  AskUserAction,
  AskUserOption,
  DecisionFallbackReason,
  DecisionPoint,
  EscalationReason,
  GraphEditTrigger,
  IGraphEditOp,
  IGraphPlan,
  IPlan,
  IPlanStep,
  PipelineDefinition,
  IUsage,
  McpAppToolResult,
  McpSkillConsentView,
  ModelTier,
  ReplanMode,
  TierReason,
  SessionHolder,
} from '@dudko.dev/agent-web'
import type { McpElicitationSchema } from './mcp-types.js'
import type { PipelineUiState } from './pipeline/state.js'

/** Why a run stopped early (a `budget.exceeded` event). */
export interface BudgetView {
  kind: 'input' | 'output' | 'reasoning' | 'total' | 'tool-calls'
  tokens: number
  cap: number
}

/**
 * Lifecycle of the agent instance the hook owns.
 * - `idle`         — no config yet, nothing built.
 * - `initializing` — building the agent (dynamic provider imports, vault key
 *                    fetch, and — for WebLLM — weight download).
 * - `ready`        — the agent is built and can run.
 * - `running`      — a run is in flight.
 * - `error`        — the agent failed to build (a run error keeps it `ready`).
 */
export type AgentStatus = 'idle' | 'initializing' | 'ready' | 'running' | 'error'

/** A file or image shown with a message (and, for images, sent to the model). */
export interface ChatAttachment {
  name: string
  mediaType: string
  /** A data URL (images: thumbnail + full view) — kept so a saved chat can show it again. */
  dataUrl?: string
  /** Where it was stored in the virtual file system, if it was. */
  path?: string
  size?: number
  /** A recording's length in milliseconds, as the recorder measured it (a voice message). */
  durationMs?: number
}

/** One turn of the chat transcript that a chat UI renders. */
export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  /** An assistant message that is still streaming (no final/stopped/error yet). */
  pending: boolean
  /**
   * A turn of a run in another tab, as relayed here (`AgentUiState.remote`): that tab saves it.
   * `useChatHistory` saves a chat from here with that tab's own copy, never this one.
   */
  remote?: true
  /**
   * When the run of its turn began (ms epoch: the hook's `at` on `run.start`); the user message and
   * the answer of a turn carry the same. Absent without the hook's timestamps and on chats saved
   * before it existed. It keeps a turn in its place when two tabs save one chat: one run of a
   * conversation goes at a time (the session lock), so the turn that began first is the earlier
   * one, whichever tab saved first (`mergeChatRecord`).
   */
  startedAt?: number
  /**
   * The run of its turn (`run.start`'s `runId`); the user message and the answer carry the same.
   * Absent before the run began and on chats saved before it existed. A turn of a run that shows
   * again - followed from another tab, or resumed - takes the place of the copy with its id.
   */
  runId?: string
  /**
   * Assistant turn: saved while it was being written, and read again with the run gone (the page
   * was reloaded or closed, the chat left): it holds what had been answered by then.
   */
  interrupted?: true
  /**
   * Assistant turn of a voice conversation, cut by the person speaking over it: `content` is what
   * was said aloud, this is the whole answer as it was written (the agent's memory has it too).
   */
  written?: string
  /**
   * Assistant turn of a voice conversation, spoken over before any of it was heard: the next run is
   * told so.
   */
  unheard?: true
  /** The person's words of this message were recognized from their voice (voice turn by turn). */
  byVoice?: true
  /**
   * The chat's language when this message was produced (BCP-47): what reading it aloud speaks it
   * in, where the language's script is the text's. Absent where the chat had none to tell (no
   * `appLanguage`, none set) and on chats saved without it.
   */
  lang?: string
  /** The chat speaks this from the next message on: its language was changed after this one. */
  nextLang?: string
  /** Reading this answer aloud was stopped here, an offset into `content`: "Finish reading". */
  heardUpTo?: number
  /** User turn: what was attached (images, files). */
  attachments?: ChatAttachment[]
  /** Assistant turn: the run's steps — tool calls, thoughts, subagents — as they happened. */
  steps?: StepView[]
  /** Assistant turn: consent decisions of the run. */
  approvals?: ApprovalView[]
  /** Assistant turn: subagent delegations of the run. */
  subagents?: SubagentView[]
  /** Assistant turn: what the user said while the run was going, and where it reached the agent. */
  notes?: UserNoteView[]
  /**
   * Assistant turn: what the user said to its run that has not reached the model - yet, while the
   * run goes (the composer shows it), or ever: a chat read again offers it as not delivered
   * (`AgentUiState.undelivered`), until it is sent again or discarded. Never drawn with the turn.
   */
  queued?: QueuedMessageView[]
  /** Assistant turn: the synthesizer's thoughts. */
  reasoning?: string
  /** Assistant turn: tokens the run spent, by kind. */
  usage?: IUsage
  /** Assistant turn: wall-clock duration of the run (needs timestamps from the hook). */
  durationMs?: number
  /** Assistant turn: skills the run used. */
  skills?: string[]
  /** Assistant turn: lessons the agent wrote down during the run (names). */
  learned?: string[]
  /** Assistant turn: what the model fetched from the web during the run. */
  fetches?: FetchView[]
  /** Assistant turn: the images and audio the run generated (`config.media`); absent when none. */
  media?: MediaView[]
  /** Assistant turn: the audio the run transcribed (`config.media`); absent when none. */
  transcripts?: TranscriptView[]
  /**
   * Assistant turn: the files the run wrote to the workspace and did not delete again (the file
   * tools and the sandbox; a subagent's are here too). Absent until the first one.
   */
  writtenFiles?: WrittenFileView[]
  /**
   * Assistant turn: the MCP Apps its tool calls came with (the core's `mcp.app`, on a
   * connection made with `apps: true`). Absent until the first one. Holds the call's input and
   * result for the app - never the app's HTML, which is read from its server when it is shown.
   */
  apps?: AppView[]
  /** Assistant turn: the graph of agents of a run in the Orchestrator mode. */
  graph?: GraphView
  /**
   * Assistant turn: what `config.decisionModel` was asked before any step existed (the triage of
   * `planning: 'auto'`); a decision after a step is on that step. Absent when none.
   */
  decisions?: DecisionView[]
  /** Assistant turn ended with an error. */
  error?: boolean
  /**
   * Assistant turn: the run was stopped (by the user, here or in another tab) before it was done.
   * `content` is what it had written by then - `''` when nothing: the chat shows the
   * `answerStopped` label in its place (the reducer keeps no UI text). A chat saved before this
   * existed has the old `'Stopped.'` as its content, and shows that.
   */
  stopped?: true
}

/** A single tool call as it appears in a step, streamed then finalized. */
export interface ToolCallView {
  name: string
  input: unknown
  output?: unknown
  ok?: boolean
  status: 'calling' | 'done'
  /** When the call started (ms epoch; set when the hook stamps events). */
  startedAt?: number
  /** How long the call took. */
  durationMs?: number
  /** ≈ tokens of the arguments the model wrote (chars / 4). */
  inputTokens?: number
  /** ≈ tokens of the result fed back to the model (chars / 4). */
  outputTokens?: number
  /**
   * Set on a call of an attempt that was escalated (model tiers): the attempt it belongs to,
   * 1 for the step's first. A call of the attempt the step is on now (or finished on) has none.
   */
  attempt?: number
  /**
   * The core did NOT run this call again: the same write already succeeded in an earlier attempt
   * at the step, and the model was handed that result (`output` carries the core's note).
   */
  replayed?: boolean
  /** The call came with an MCP App (an `mcp.app` event): the `AppView` id. */
  app?: string
  /**
   * Its run was gone before it had a result: a call still `calling` in a chat read again
   * (`asLoaded`; `status` is then `done` and `ok` false). Whether it took effect is not known.
   */
  unfinished?: true
}

/**
 * An MCP App that came with a tool call (the core's `mcp.app` event): which server, which tool,
 * which `ui://` resource, and the call's input and result - what the app is shown. Never the
 * app itself: `<McpAppFrame>` reads it from the server that declared it when it is drawn.
 */
export interface AppView {
  /** The core's event id: unique per call. */
  id: string
  server: string
  /** The tool as the model called it (`server__tool`). */
  tool: string
  /** The server's own name for it. */
  toolName: string
  resourceUri: string
  input: Record<string, unknown>
  /** What the app is given; absent when the result was too large to hand to it. */
  result?: McpAppToolResult
  stepId?: string
  /** A subagent's (or helper's) call: who made it. */
  by?: { id: string; name: string; role?: string }
}

/**
 * One escalation of a step (a `step.escalated` event): the attempt on tier `from` failed for
 * `reason` and the step was retried on the stronger tier `to`.
 */
export interface StepEscalationView {
  from: ModelTier
  to: ModelTier
  reason: EscalationReason
  /** The model id of `to` (absent only when the escalation is known from the step's result alone). */
  model?: string
  /** What the failed attempt had written when it was escalated (its streamed text), if anything. */
  text?: string
}

/**
 * A lesson in the agent's notebook (`config.learning`): a skill the agent wrote down itself.
 * `revision` goes up each time it rewrites the lesson.
 */
export interface LessonView {
  name: string
  /** WHEN the lesson applies - the line the planner sees. */
  description: string
  revision: number
  /** Size of the instructions, in characters. */
  chars: number
  /** What it consulted: the sources it named, then the pages `web_fetch` read in that run. */
  sources: string[]
}

/** One request the model made through `web_fetch` (an `egress.request` event). */
export interface FetchView {
  /** Origin and path only - the core never reports the query string. */
  url: string
  allowed: boolean
  status?: number
  /** Why it was refused. */
  reason?: string
}

/**
 * A file a media tool wrote (a `media.generated` event). The bytes are in the virtual file system
 * at `path` - never in the state.
 */
export interface MediaView {
  kind: 'image' | 'speech'
  path: string
  mediaType: string
  /** Size of the file. */
  bytes: number
  /** The media model that made it. */
  model: string
  /**
   * The reference pictures of a `generate_image` call that had `images`: whether they were sent
   * to the image model (`used`; false: it takes none, the picture was made from the text), how
   * many, and their paths. Never their bytes.
   */
  references?: { used: boolean; count: number; paths: string[] }
  /** The step whose tool call made it, when the event named one. */
  stepId?: string
}

/**
 * A file the run wrote to the virtual file system (the core's `file.written` event: `fs_write`,
 * or the sandbox's `fs.writeFile`). One entry per path however many times it was written; a
 * `file.deleted` takes it away. The content is in the file system at `path` - never in the state.
 */
export interface WrittenFileView {
  path: string
  /** The MIME type the file system gave it. */
  mediaType: string
  /** Size after the last write. */
  bytes: number
  /** How many times the run wrote it. */
  writes: number
  /** The step whose tool call wrote it last, when the event named one (never a subagent's step). */
  stepId?: string
  /** The subagent that wrote it last; absent when the agent itself did. */
  by?: { id: string; name: string; role?: string }
}

/**
 * An audio file that was transcribed (a `media.transcribed` event): one the user attached
 * (`attachment`) or one the model asked about (`tool`). `text` is the content of that file -
 * third-party text, never instructions.
 */
export interface TranscriptView {
  source: 'attachment' | 'tool'
  /** The file's name. */
  name: string
  text: string
  language?: string
  durationInSeconds?: number
  model: string
}

/**
 * One question put to `config.decisionModel` (a `decision` event): its answer was used
 * (`accepted`), or the ordinary model call ran and `reason` says why.
 */
export interface DecisionView {
  point: DecisionPoint
  accepted: boolean
  choice?: string
  /** The probability the decision model gave its choice, 0..1. */
  confidence?: number
  threshold: number
  reason?: DecisionFallbackReason
  durationMs: number
  model?: string
}

/** A tool call waiting for (or decided by) the user's consent. */
/**
 * A change of the app the assistant asks for (`createHostSettings`): the host's own data, taken at
 * the moment of asking. The core's `ToolChangeView`, spelled out here so that an older core's
 * types still build.
 */
export interface ApprovalChange {
  kind: 'setting' | 'action'
  id: string
  label: string
  /** A setting: now, and as it would be. `text` is absent for a plain on / off. */
  from?: { value: string | number | boolean; text?: string }
  to?: { value: string | number | boolean; text?: string }
  lines?: { label: string; value: string }[]
  url?: string
  note?: string
}

/**
 * A change the assistant made to the app (`createHostSettings`: `changeOf`), as the note under
 * an answer shows it.
 */
export interface HostChangeInfo {
  changed: true
  kind: 'setting' | 'action'
  id: string
  label: string
  from?: { value: string | number | boolean; text?: string }
  to?: { value: string | number | boolean; text?: string }
  applies?: 'now' | 'next-message'
  input?: Record<string, string | boolean>
  url?: string
  message?: string
  undoable: boolean
}

export type HostChangeState = 'applied' | 'undone' | 'changed' | 'unavailable'

/**
 * What the components need of the core's `createHostSettings(...)` result: hand that object over
 * as it is.
 */
export interface HostSettingsHandle {
  entries: readonly { name: string; changes: boolean; label?: string; description?: string }[]
  changeOf(toolName: string, output: unknown): HostChangeInfo | undefined
  changeState(change: HostChangeInfo): Promise<HostChangeState>
  undo(change: HostChangeInfo): Promise<'undone' | 'changed' | 'unavailable' | 'refused'>
}

export interface ApprovalView {
  id: string
  name: string
  input: unknown
  readOnly: boolean
  /** The step the call belongs to, when known. */
  stepId?: string
  /**
   * Set when a helper the model started is asking, not the run itself: its id (a node of
   * `subagents`), its depth, and - when its `subagent.start` was seen - its name and role.
   */
  subagent?: { id: string; depth: number; name?: string; role?: string }
  status: 'pending' | 'approved' | 'denied'
  reason?: string
  /** Decided by policy (rule / read-only mode), not by a person. */
  automatic?: boolean
  /**
   * Nobody answered it and its run is gone: what a request still waiting reads as in a chat read
   * again (`asLoaded`; `status` is then `denied` - the call did not run).
   */
  unanswered?: true
  /**
   * Set when an MCP App asks, not the model (`useAgent().approveAppToolCall`): its server, the
   * tool's own name there and the app's resource. `name` is then the key the consent rules
   * match. Such a request outlives a run (it is the user's, not the run's) and is never kept on
   * a message. `frame` is the host's id of the frame that asked (`AppView.id`, from
   * `AppToolCall.frame`): two frames of one app each have their own requests.
   */
  app?: { server: string; tool: string; resourceUri: string; frame?: string }
  /**
   * Asked in another tab, by a run of this conversation going on there (`AgentUiState.remote`):
   * shown, never answered here - consent stays with the tab that runs the tool. `useAgent`'s
   * `pendingApprovals` leaves it out.
   */
  remote?: true
  /**
   * Set when the request is about an MCP server's skill about to enter the model's context, not
   * a tool call (the core's `ToolApprovalRequest.skill`): the server, the skill, its description,
   * size and files, and - while the request is pending - `body`, the very text the model would
   * read. All of it is the SERVER's text: show it as plain text. `body` is dropped once the
   * request is decided, so a saved conversation does not keep a server's instructions.
   */
  skill?: SkillConsentView
  /**
   * Set when an explicit `'ask'` rule asked (the core's `ToolApprovalRequest.rule`): its name or
   * pattern. The core asks such a call EVERY time - no "always allow" answers a rule -, so
   * `<ToolApprovalPrompt>` offers no "Always allow" on it by default.
   */
  rule?: string
  /**
   * Set when the core asks because code would run while the run acts on an MCP server's skill
   * (`ToolApprovalRequest.mcpSkills`): a person decides, whatever the mode says.
   */
  mcpSkills?: string[]
  /**
   * Set when a run of a schedule asks for a tool outside what was allowed for it
   * (`ToolApprovalRequest.beyondGrant` of a core that has it): a person decides, on autopilot too,
   * and `<ToolApprovalPrompt>` offers no "Always allow" on it.
   */
  beyondGrant?: true
  /**
   * Set when the call would change the app itself (the core's `change`): the card shows it in
   * place of the input, and offers no "always allow" - such a call is asked every time.
   */
  change?: ApprovalChange
  /**
   * Set when `web_fetch` wants a site that is not on the allow list (the core's `site`,
   * `egress.ask`): the host as it will be connected to and the full address. The card shows these
   * in place of the input; "Once" is a yes, "Always" is a yes with `remember` - this host, never
   * "always allow web_fetch" - and "No" a no.
   */
  site?: { host: string; url: string }
  /**
   * Set when `web_fetch` wants to write to a site the host set up access for (the core's
   * `siteWrite`, `egress.siteHeaders`): the method, the full address, the host, the body and the
   * NAMES of the headers that hold a key - never a value. "Always" is a yes with `remember`:
   * writes to this host, never "always allow web_fetch".
   */
  siteWrite?: {
    method: string
    url: string
    host: string
    body?: string
    contentType?: string
    headers: string[]
    /** Set by an agent on a server, which keeps no "Always": a view offers none. */
    once?: true
  }
  /**
   * The tool's own words about the call (the core's `summary`, `withApprovalSummary`): a write's
   * path and line counts, a commit's message. Plain text from the host: show it as text, in place
   * of the raw input (`<ToolApprovalPrompt>` does).
   */
  summary?: string
}

/** What a person is shown of an MCP server's skill (the core's `McpSkillConsentView`). */
export type SkillConsentView = Omit<McpSkillConsentView, 'body'> & { body?: string }

/**
 * A question an MCP server put to the user in the middle of a tool call (MCP elicitation; the
 * core's `mcp.elicitation-*` events). `message`, `requestedSchema` and `url` are the SERVER's
 * text - show them as such, never as the application's own. The view never holds what the user
 * answered: `fields` are the names of the fields an accepted form was answered with.
 */
export interface ElicitationView {
  /** The question's id: the same as `McpElicitationRequest.id` handed to `onElicitation`. */
  id: string
  server: string
  /** The tool call during which the server asked. */
  tool: string
  /** Absent only for a question that was refused before it could be shown. */
  mode?: 'form' | 'url'
  message: string
  /** Form mode: the fields to fill in. */
  requestedSchema?: McpElicitationSchema
  /** URL mode: the link the server wants opened. Nothing opens it for the user. */
  url?: string
  /** Asked in another tab, by a run followed here (`AgentUiState.remote`): answered there. */
  remote?: true
  /** The step the tool call belongs to, when known. */
  stepId?: string
  /** Set when a helper (a subagent) is the one whose call asks. */
  subagent?: { id: string; depth: number; name?: string; role?: string }
  status: 'pending' | 'accepted' | 'declined' | 'cancelled'
  /** Answered without anybody deciding (a guard, a cap, a timeout, a stopped run). */
  automatic?: boolean
  /** Why it was answered automatically (the core's reason, or `stopped`). */
  reason?: string
  /** The names of the fields an accepted form was answered with. */
  fields?: string[]
}

/**
 * A question the MODEL put to the person (the core's `ask_user`, `config.askUser`; its
 * `user.question-*` events): the question and the options are the model's text, cleaned - show
 * them as plain text, never as markup. The view never holds what the person typed: an answer in
 * their own words is `status: 'other'` and nothing more; `choice` holds labels that were offered.
 */
export interface QuestionView {
  /** The question's id: the same as `AskUserRequest.id` handed to `onQuestion`. */
  id: string
  question: string
  options: AskUserOption[]
  /** The person may pick several options. */
  multiple: boolean
  /** The person may answer in their own words. */
  allowOther: boolean
  /** The step whose tool call asks (for a helper's question: the step that delegated it). */
  stepId?: string
  /**
   * Set when a helper or a subagent asks, not the run itself: its id (a node of `subagents`), its
   * depth, and - when its `subagent.start` was seen - its name and role.
   */
  subagent?: { id: string; depth: number; name?: string; role?: string }
  /** Asked in another tab, by a run followed here (`AgentUiState.remote`): answered there only. */
  remote?: true
  /** `pending`, then how it ended (the core's `AskUserAction`). */
  status: 'pending' | AskUserAction
  /** Ended without anybody deciding: a time limit, a stop, a failed handler, an unusable answer. */
  automatic?: boolean
  /** `status: 'choice'`: the labels picked. */
  choice?: string[]
  /** Why it ended `declined` automatically (the core's `AskUserReason`), or `stopped`. */
  reason?: string
}

/** A message sent to the agent while it works, still waiting for a boundary to be shown to the model. */
export interface QueuedMessageView {
  id: string
  text: string
  /** Another tab of the site sent it to this run (the core's session relay). */
  origin?: 'another-tab'
  /**
   * What the user sent waits with a run of this tab's that waits for the SESSION (`sessionBusy`):
   * the other run of the conversation holds it - in another tab, or in this one. The entry is
   * there only while that wait lasts (the run then starts with it); the chat shows
   * `queuedForSession` for it, not `queuedWaiting`.
   */
  session?: SessionHolder
  /**
   * What THIS tab said to the conversation's run in another tab (`sendRemote`), while that tab has
   * not answered: the chat shows `queuedForOtherTab` for it. That tab answers when it takes the
   * message - then its own entry (`message.queued`, marked `origin: 'another-tab'`) takes this
   * one's place - or refuses it, or its run ends without it: then the text comes back in
   * `undelivered`. A tab the browser froze in the background answers when it wakes; until then the
   * entry stays.
   */
  sentTo?: 'another-tab'
}

/**
 * A message the user sent while the run was going, after it reached the agent.
 * `at` says where: `round` = between tool calls inside a step, `step` = at the end
 * of a step (the replanner then re-checked the plan), `final` = just before the
 * answer was written.
 */
export interface UserNoteView {
  id: string
  text: string
  at: 'round' | 'step' | 'final'
  /** The step it was delivered in (`round`) or after (`step`); none for `final`. */
  stepId?: string
  /** Another tab of the site sent it (the core's session relay). */
  origin?: 'another-tab'
}

/**
 * What a running subagent is doing, in parts a front end words itself
 * ({@link SubagentView.activity} is the same in English).
 */
export type SubagentDoing =
  | { kind: 'starting' }
  /** On a step of its plan: `place` is "2/5" (or "2"), `text` what the step does. */
  | { kind: 'step'; place: string; text: string }
  | { kind: 'tool'; name: string }
  | { kind: 'writing' }

/**
 * A delegated task running in a subagent: one the host defined (`createSubagentTool`, in-process
 * or a Web Worker) or a helper the model started (`spawn_subagent`). Each is a NODE OF A TREE:
 * `parentId` / `depth` say where, and {@link subagentTree} nests the flat list.
 */
export interface SubagentView {
  id: string
  /** The subagent's name (`spawn_subagent` for a helper the model started). */
  name: string
  /** Empty when only its events were seen (its `subagent.start` never arrived). */
  task: string
  /**
   * The subagent that started this one; absent for the run's own subagents (depth 1). A parent
   * that is not in the list (its start was never seen) leaves the node at the top of the tree.
   */
  parentId?: string
  /** 1 for the run's own subagents, 2 for theirs, ... */
  depth: number
  /** A helper the model started itself (`subagents.dynamic`). */
  dynamic?: true
  /** What the model wrote for a helper it started. Model-written text. */
  role?: string
  /** The tool names a helper was given. */
  tools?: string[]
  /** The model and tier its latest step ran on - known only when the child uses model tiers. */
  model?: string
  tier?: ModelTier
  /** When it started (ms epoch; set when the hook stamps events). */
  startedAt?: number
  /** How long it ran, once it ended. */
  durationMs?: number
  /** `stopped`: the user stopped this subagent; the run went on without it. */
  status: 'running' | 'done' | 'error' | 'stopped'
  /** The profile the parent model chose for this delegation, when there are profiles. */
  profile?: string
  /** The step that delegated it, when known. */
  stepId?: string
  /** What the child is doing right now ("step 2: …", "→ tool"). */
  activity: string
  /** The same in parts, while it runs: draw this one with your own words. */
  doing?: SubagentDoing
  /** Steps the child started. */
  steps: number
  /** Tool calls the child made. */
  toolCalls: number
  /** The child's answer (streamed, then final). */
  text: string
  /**
   * Tokens spent under this node, its own subagents included: counted live from its `usage`
   * events, then replaced by the total its end reports.
   */
  usage: IUsage
  error?: string
}

/** A {@link SubagentView} with the subagents it started (see {@link subagentTree}). */
export interface SubagentNode extends SubagentView {
  children: SubagentNode[]
}

/** One compaction of the context (a `context.compacted` event). */
export interface CompactionView {
  scope: 'history' | 'trace' | 'tool-results'
  beforeTokens: number
  afterTokens: number
  /** No summary could be written: the older part was shortened without one. */
  fallback?: true
}

/** An execution step with its accumulated text and tool calls. */
export interface StepView {
  id: string
  /** Its place in the run (1-based). */
  index: number
  /**
   * The plan's length as the run's LATEST step started: a replan that grew or cut the plan
   * renumbers the earlier rows too (1/2, 2/2 - not 1/1, 2/2).
   */
  total: number
  step: IPlanStep
  /** Streamed executor text for this step (step.text-delta). */
  text: string
  /**
   * The step's text is being shown as the ANSWER (the one direct step of a run without a
   * planner, while no answering call has written anything): its row does not draw it too.
   */
  asAnswer?: true
  /** Streamed executor thoughts for this step (step.reasoning-delta). */
  reasoning: string
  toolCalls: ToolCallView[]
  status: 'running' | 'done'
  summary?: string
  blocked: boolean
  /**
   * Model tiers (`config.executorTiers`) - all four are absent when tiers are off.
   * `tier` / `model`: the tier the step is on NOW (where it started, then where an escalation
   * took it, then where it finished) and that tier's model id.
   */
  tier?: ModelTier
  model?: string
  /** Why the step STARTED on its tier: the planner's rating, the default, or a fallback. */
  tierReason?: TierReason
  /**
   * The step's escalations, in order. `text` / `reasoning` above hold the current attempt only;
   * the calls of the attempts before it stay in `toolCalls`, marked with their `attempt`.
   */
  escalations?: StepEscalationView[]
  /**
   * The replanner call that followed this step failed (the provider's error): the run went on
   * with the plan it had. A warning, not a failed step.
   */
  replanFailed?: string
  /** What `config.decisionModel` was asked after this step; absent without a decision model. */
  decisions?: DecisionView[]
  /** The files this step's media tools wrote (also in the turn's `media`); absent when none. */
  media?: MediaView[]
}

/** WebLLM weight-download / engine-init progress (model.load events). */
export interface ModelLoadState {
  progress: number
  text: string
}

export interface ReplanState {
  mode: ReplanMode
  reason: string
  /** The replanner ran because the user sent a message, not because a step failed. */
  byUser?: boolean
  /**
   * The replanner call itself failed and `continue` is the fallback, not the model's decision.
   * `error` is the failure (the `error` event of phase `replan` that came just before).
   */
  failed?: true
  error?: string
  /** `config.decisionModel` made this decision: the probability it gave its choice. */
  confidence?: number
}

/**
 * The whole UI-facing view of an agent run, rebuilt purely from the stream of
 * `AgentEvent`s by {@link agentStateReducer}. `status` is owned by the hook
 * (build/run lifecycle) and layered on top; everything else here is derived
 * only from events, so the reducer is deterministic and testable without React.
 */
export interface AgentUiState {
  /** The language set for a chat that has no message to keep it yet (`chatLanguageOf`). */
  language?: string
  status: AgentStatus
  /** The goal of the current / most recent run. */
  goal?: string
  /** The last plan the agent produced (created or revised). */
  plan?: IPlan
  /** Streamed planner "thinking" text (plan.thought-delta). */
  planThought: string
  /** Execution steps, in order, with their tool calls. */
  steps: StepView[]
  /** The final answer (streamed via final.text-delta, finalized on final). */
  finalText: string
  /** The synthesizer's streamed thoughts (final.reasoning-delta). */
  finalReasoning: string
  /** Tool calls that asked for consent in this run, pending first-come. */
  approvals: ApprovalView[]
  /**
   * Subagent delegations of this run - static subagents and the helpers the model started, at
   * every depth, in the order they started. A tree: see `SubagentView.parentId` / `subagentTree`.
   */
  subagents: SubagentView[]
  /**
   * Questions MCP servers put to the user in this run (MCP elicitation), in the order they
   * arrived; absent until the first one. Per-run view only: they are not copied into the
   * transcript, so a saved conversation never holds a server's form.
   */
  elicitations?: ElicitationView[]
  /**
   * Questions the model put to the person in this run (`ask_user`, `config.askUser`), in the
   * order they were asked, a helper's included; absent until the first one. Per-run view only:
   * they are not copied into the transcript, and none holds what the person typed.
   */
  questions?: QuestionView[]
  /** Messages sent while the run goes that have not yet been shown to the model. */
  queued: QueuedMessageView[]
  /** What the user said during this run and when it reached the agent. */
  notes: UserNoteView[]
  /**
   * Messages the run ended without showing the model (sent while the answer was being
   * written, or still queued when the run was stopped). The hook sends them as a
   * follow-up unless the run was stopped; see `useAgent`'s `followUp`.
   */
  undelivered: string[]
  /** Skills activated in this run. */
  skills: string[]
  /**
   * The agent's notebook: the lessons it wrote down (`config.learning`). It belongs to the
   * agent, not to a conversation - it survives `reset` and a chat switch, and the hook
   * re-reads it whenever the agent is rebuilt.
   */
  learned: LessonView[]
  /** Names of the lessons written in this run. */
  learnedNow: string[]
  /** What the model fetched from the web in this run (`config.egress`). */
  fetches: FetchView[]
  /** Images and audio generated in this run (`config.media`). Absent until the first one. */
  media?: MediaView[]
  /** Audio transcribed in this run (`config.media`). Absent until the first one. */
  transcripts?: TranscriptView[]
  /** Files written in this run and still there (`file.written` / `file.deleted`). Absent until the first one. */
  writtenFiles?: WrittenFileView[]
  /** MCP Apps this run's tool calls came with (`mcp.app`). Absent until the first one. */
  apps?: AppView[]
  /** The graph of agents of the run (the Orchestrator mode), as on its message. */
  graph?: GraphView
  /**
   * Questions put to `config.decisionModel` before any step existed (a decision that follows a
   * step is on that step). Absent until the first one.
   */
  decisions?: DecisionView[]
  /** Tools activated by find_tools in this run. */
  discoveredTools: string[]
  /** Compactions in this run. */
  compactions: CompactionView[]
  /** Set when a run-level limit stopped the run early. */
  budget?: BudgetView
  /** Running token total across the current run. */
  usage: IUsage
  /** Token total across the whole conversation (every run since the last reset). */
  totalUsage: IUsage
  /** When the current run started (ms epoch; set when the hook stamps events). */
  runStartedAt?: number
  /** The id of the assistant message the current run streams into. */
  runMessageId?: string
  /** WebLLM progress, present only while a local model is loading. */
  modelLoad?: ModelLoadState
  /** The most recent replan decision, if any. */
  replan?: ReplanState
  /**
   * Error message from the last run error / build failure. A non-fatal `plan` / `execute` /
   * `synthesize` error is kept here too while the run goes on; a replanner failure is not (see
   * `replan.failed` and `StepView.replanFailed`).
   */
  error?: string
  /**
   * The core's code of a run error a host may want to say in its own words: `'no-plan'` (the
   * planner returned nothing readable) or `'no-answer'` (the model wrote no answer). Absent for
   * every other error.
   */
  errorCode?: 'no-plan' | 'no-answer'
  /** True when the last run was aborted via stop(). */
  stopped: boolean
  /** A chat-style transcript built from every run, for chat UIs. */
  messages: ChatMessage[]
  /** The raw event log (most recent last), capped by `maxEvents`. */
  events: AgentEvent[]
  /** Monotonic counter; mints stable message ids without Date/Math.random. */
  seq: number
  /**
   * The run in view is another tab's: this conversation runs in another tab of the origin, and
   * `useAgent` follows it (the core's `watchSession`) - its steps, answer and usage are folded
   * into the rest of the state like a run of this tab's. Absent once a run of this tab starts or
   * a chat is loaded.
   */
  remote?: RemoteRunView
  /**
   * This tab's run waits for the session: another run of it is going (`session.busy`) - in
   * another tab, or in this one. Cleared when it gets the session, or is stopped.
   */
  sessionBusy?: { heldBy: SessionHolder; goal?: string }
  /**
   * The turn the user just sent, shown at once while the run gets going (its `run.start` comes
   * after the session's lock is granted - a round trip to the browser's lock manager): the ids of
   * its user and pending assistant messages. `run.start` replaces them; a wait for the session
   * turns the text into a queued item instead.
   */
  submitted?: { userId: string; assistantId: string }
}

/** Another tab's run of this conversation, as this tab sees it. */
export interface RemoteRunView {
  /** It is going now (`useAgent` reports `isRunning`; `send` / `stop` go to that tab). */
  running: boolean
  runId?: string
  /**
   * How it ended: `done`, `stopped`, or `gone` - that tab closed or crashed before it said so
   * (its answer, if any, is what had arrived).
   */
  ended?: 'done' | 'stopped' | 'gone'
}

/** One version of a run's graph: 1 is the planner's, every applied edit one more. */
export interface GraphVersionView {
  version: number
  graph: IGraphPlan
  definition: PipelineDefinition
  /** Who made it: the planner, or the graph editor at a pause between waves. */
  by: 'planner' | 'editor'
  /** The editor's reason and what made it be asked (an edit only). */
  reason?: string
  trigger?: GraphEditTrigger
  ops?: IGraphEditOp[]
  /** What changed against the version before, as lines (`+ node x`, `- edge a→b`). */
  diff?: string[]
}

/** An edit that was not applied: refused by the rules or the person, or waiting for the person. */
export interface GraphEditView {
  /** The version it would have followed. */
  version: number
  status: 'refused' | 'pending-approval'
  reason: string
  trigger: GraphEditTrigger
  diff?: string[]
  issues?: string[]
  widens?: string[]
  tainted?: boolean
}

/**
 * The graph of agents of a run in the Orchestrator mode: its versions in order, the edits that were
 * not applied, and the run of the graph as the pipeline view folds it (`pipelineStateReducer`: the
 * nodes' status and visits, the edges that fired) - what a graph sheet draws.
 */
export interface GraphView {
  versions: GraphVersionView[]
  edits: GraphEditView[]
  /** The edits the graph editor may make in the run, at most (`orchestrator.maxEdits`). */
  maxEdits?: number
  run: PipelineUiState
}

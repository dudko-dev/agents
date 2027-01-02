import type { AgentEvent, IUsage, Skill } from '@dudko.dev/agent-web'
import { isReplayedOutput } from './core-copies.js'
import type {
  AppView,
  WrittenFileView,
  AgentUiState,
  ApprovalChange,
  ApprovalView,
  ElicitationView,
  GraphView,
  QuestionView,
  ChatAttachment,
  ChatMessage,
  DecisionView,
  LessonView,
  MediaView,
  QueuedMessageView,
  RemoteRunView,
  StepView,
  SubagentNode,
  SubagentView,
  ToolCallView,
  TranscriptView,
} from './types.js'
import { withoutOwnWords } from './questions.js'
import { createInitialPipelineState, pipelineStateReducer } from './pipeline/state.js'
import { graphVersionDiff, renderGraphVersionDiff } from './pipeline/graph-diff.js'

/**
 * The reducer that turns the agent's `AgentEvent` stream into a renderable
 * {@link AgentUiState}. It is a pure function of (state, action) with no React,
 * no clock and no randomness (ids come from a monotonic `seq`; times come in on
 * the action as `at`), so it can be unit-tested in isolation and reused to
 * build a fully custom UI.
 */
export type AgentAction =
  /** Clear the whole conversation (transcript + current run), keeping status. */
  | { type: 'reset' }
  /** Set the lifecycle status (owned by the hook). */
  | { type: 'status'; status: AgentUiState['status']; error?: string }
  /**
   * Fold one streamed agent event into the view. `at` (ms epoch, from the
   * hook) times runs and tool calls; `attachments` decorate the user turn a
   * `run.start` opens.
   */
  | {
      type: 'event'
      event: AgentEvent
      maxEvents?: number
      at?: number
      attachments?: ChatAttachment[]
      /** With the run's own `run.start`: its words were recognized from the person's voice. */
      byVoice?: boolean
      /** With `run.start`: the chat's language, kept on the turn's messages. */
      lang?: string
      /** The event is another tab's run of this conversation (`watchSession`), relayed here. */
      remote?: boolean
      /** With `session.busy`: the goal that waits (shown as queued until the run starts). */
      goal?: string
    }
  /**
   * Another tab's run of this conversation, as `watchSession` reports it (or `undefined`: none
   * in view). Ended `gone` - that tab closed before it said so - finishes the answer it left.
   */
  | { type: 'remote'; remote: RemoteRunView | undefined }
  /**
   * The agent's notebook as it is now (the hook sends it when the agent is built: lessons a
   * persistent store brought back). Later `skill.learned` / `skill.forgotten` events keep it current.
   */
  | { type: 'notebook'; lessons: LessonView[] }
  /** Replace the transcript with a saved conversation (chat history). */
  | { type: 'load'; messages: ChatMessage[]; totalUsage?: IUsage }
  /** Words said and answered that no run made (a live voice model): two finished messages. */
  | { type: 'exchange'; user?: string; assistant?: string; at: number; lang?: string }
  /**
   * The chat's language was changed (`undefined`: nothing said of it). The answer being written
   * takes it; what is written keeps its own.
   */
  | { type: 'chat-language'; lang: string | undefined }
  /** The voice was cut on this answer: show `spoken`, keep the whole in `written`. */
  | { type: 'spoken'; id: string; spoken: string }
  /**
   * The run is over and these messages never reached the model (`RunResult.undelivered`,
   * or what was still queued when it was stopped). Clears the queue. An empty list
   * clears `undelivered` too (the follow-up was sent, or the user discarded them).
   * `settle`: they are dealt with - sent again, discarded, or taken by a follow-up run - and are no
   * longer kept with the turn they were said to (`ChatMessage.queued`).
   */
  | { type: 'undelivered'; texts: string[]; keepQueued?: boolean; settle?: true }
  /**
   * `sendRemote`: the text went to the conversation's run in another tab, which has not answered
   * yet - shown in `queued`, marked `sentTo: 'another-tab'`, until `remote-answer` with this `id`
   * (or that run's own `message.queued` for it, which takes its place).
   */
  | { type: 'remote-send'; id: string; text: string }
  /**
   * That tab's answer to `remote-send` `id`: `taken` (its run has it), `refused` (refused, or its
   * run ended without taking it - the text comes back in `undelivered`, to send again or drop), or
   * `unknown` (the watch that sent it was closed - another conversation is in view: nothing is
   * offered, as that tab may still take it). Either way the waiting entry goes.
   */
  | { type: 'remote-answer'; id: string; text: string; answer: 'taken' | 'refused' | 'unknown' }
  /**
   * The user sent a goal and this tab's run is getting going: its turn is shown at once (a
   * user message and a pending answer), until the run's `run.start` takes its place.
   */
  | {
      type: 'submitted'
      goal: string
      runId?: string
      attachments?: ChatAttachment[]
      byVoice?: boolean
      lang?: string
    }
  /**
   * Reading this answer aloud was stopped at `offset` of its text (`undefined`: it is not, any
   * more): kept on the message, for the view to show and to read on from.
   */
  | { type: 'heard'; id: string; offset: number | undefined }

interface EventContext {
  at?: number
  attachments?: ChatAttachment[]
  byVoice?: boolean
  lang?: string
  remote?: boolean
  /** With `session.busy`: what the user sent, waiting with the run. */
  goal?: string
}

/** ≈ tokens of a value as the model sees it (chars / 4). */
const approxTokens = (value: unknown): number => {
  if (value === undefined) return 0
  let text: string
  try {
    text = typeof value === 'string' ? value : (JSON.stringify(value) ?? '')
  } catch {
    text = String(value)
  }
  return Math.ceil(text.length / 4)
}

const emptyUsage = (): IUsage => ({
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  reasoningTokens: 0,
  cachedInputTokens: 0,
  cacheWriteTokens: 0,
})

// What a usage record counts besides tokens: calls to the media models and to the decision
// model. Absent until there is one, so a run without them keeps the six-field shape.
const USAGE_COUNTS = [
  'mediaCalls',
  'imagesGenerated',
  'speechCharacters',
  'transcriptionSeconds',
  'decisionCalls',
] as const

const addUsage = (a: IUsage, b: IUsage): IUsage => {
  const sum: IUsage = {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    totalTokens: a.totalTokens + b.totalTokens,
    reasoningTokens: (a.reasoningTokens ?? 0) + (b.reasoningTokens ?? 0),
    cachedInputTokens: (a.cachedInputTokens ?? 0) + (b.cachedInputTokens ?? 0),
    cacheWriteTokens: (a.cacheWriteTokens ?? 0) + (b.cacheWriteTokens ?? 0),
  }
  for (const key of USAGE_COUNTS) {
    const n = (a[key] ?? 0) + (b[key] ?? 0)
    if (n) sum[key] = n
  }
  return sum
}

/**
 * The notebook view of the agent's own skills (`agent.listLearnedSkills()`): what the core stored
 * about each lesson, in the shape the UI keeps current from `skill.learned` events.
 */
export const lessonsOf = (skills: Skill[]): LessonView[] =>
  skills
    .filter((s) => s.origin?.kind === 'learned')
    .map((s) => ({
      name: s.name,
      description: s.description,
      revision: s.origin?.revision ?? 1,
      chars: s.content.length,
      sources: [...(s.origin?.sources ?? []), ...(s.origin?.fetched ?? [])],
    }))

/**
 * The language of the chat in view (BCP-47), as its messages keep it; `undefined`: it has none of
 * its own, the app's is spoken.
 */
export const chatLanguageOf = (
  state: Pick<AgentUiState, 'messages' | 'language'>,
): string | undefined => {
  for (let i = state.messages.length - 1; i >= 0; i--) {
    const lang = state.messages[i].nextLang ?? state.messages[i].lang
    if (lang) return lang
  }
  return state.language
}

/** A fresh, empty view. */
export const createInitialAgentState = (): AgentUiState => ({
  status: 'idle',
  goal: undefined,
  plan: undefined,
  planThought: '',
  steps: [],
  finalText: '',
  finalReasoning: '',
  totalUsage: emptyUsage(),
  runStartedAt: undefined,
  runMessageId: undefined,
  approvals: [],
  subagents: [],
  queued: [],
  notes: [],
  undelivered: [],
  skills: [],
  learned: [],
  learnedNow: [],
  fetches: [],
  discoveredTools: [],
  compactions: [],
  budget: undefined,
  usage: emptyUsage(),
  modelLoad: undefined,
  replan: undefined,
  error: undefined,
  stopped: false,
  messages: [],
  events: [],
  seq: 0,
})

/** Clear only the per-run view; keep the transcript, totals, status and seq counter. */
/** The core's sentinel for a step the executor could not complete (its `BLOCKER`). */
const BLOCKER_MARK = '[BLOCKER]'

const resetRun = (state: AgentUiState): AgentUiState => ({
  ...createInitialAgentState(),
  status: state.status,
  messages: state.messages,
  totalUsage: state.totalUsage,
  seq: state.seq,
  learned: state.learned,
  // An MCP App's request is the user's, not the run's: it waits across runs.
  approvals: state.approvals.filter((a) => a.app && a.status === 'pending'),
  // So is what this tab sent to another tab's run, until that tab answers (a replay that opens
  // with the run's start is not an answer).
  queued: sentToOtherTab(state.queued),
})

/** The entries of what this tab sent to another tab's run and is still waiting on. */
const sentToOtherTab = (queued: QueuedMessageView[]): QueuedMessageView[] =>
  queued.filter((q) => q.sentTo === 'another-tab')

/**
 * The entry of what this tab sent to another tab's run that a `message.queued` of that run is
 * (the oldest waiting one with the same text), or -1. By TEXT, because nothing else is shared:
 * the run there numbers its messages itself (`msg-<n>`) and the request id of `watchSession`
 * never reaches an event. Its own text, trimmed as here, or a copy the relay clipped (ending in
 * `…`, a prefix of this one). The order holds: that tab takes one tab's messages in the order
 * they were sent. A third tab sending the same words at once could be taken for this one - the
 * view only: what this tab offers back (`undelivered`) follows its own answer, never this match.
 */
const sentEntryOf = (queued: QueuedMessageView[], text: string): number =>
  queued.findIndex(
    (q) =>
      q.sentTo === 'another-tab' &&
      (q.text === text ||
        (text.endsWith('…') &&
          q.text.length > text.length &&
          q.text.startsWith(text.slice(0, -1)))),
  )

/** Apply `fn` to the step whose id matches, leaving the rest untouched. */
const patchStep = (steps: StepView[], id: string, fn: (s: StepView) => StepView): StepView[] =>
  steps.map((s) => (s.id === id ? fn(s) : s))

/**
 * A decided request about an MCP server's skill keeps who and what - not the server's text: the
 * preview was for the decision, and a saved conversation must not hold a server's instructions.
 */
/** A tool's summary of a call (the core's `summary`): text, capped - shown as plain text. */
const summaryOf = (summary: unknown): { summary?: string } =>
  typeof summary === 'string' && summary.trim() ? { summary: summary.slice(0, 4000) } : {}

/** A change of the app a request is about (the core's `change`): only one that is whole. */
const changeOf = (event: object): { change?: ApprovalChange } => {
  const c = (event as { change?: Partial<ApprovalChange> }).change
  const whole =
    !!c &&
    (c.kind === 'setting' || c.kind === 'action') &&
    typeof c.id === 'string' &&
    typeof c.label === 'string'
  return whole ? { change: c as ApprovalChange } : {}
}

// The core's `beyondGrant`: read as data, for the cores whose event does not declare it.
const beyondGrantOf = (event: object): Pick<ApprovalView, 'beyondGrant'> =>
  (event as { beyondGrant?: unknown }).beyondGrant === true ? { beyondGrant: true } : {}

// The core's `site` (`egress.ask`): taken whole or not at all.
const siteOf = (event: object): { site?: { host: string; url: string } } => {
  const s = (event as { site?: { host?: unknown; url?: unknown } }).site
  return typeof s?.host === 'string' && typeof s.url === 'string'
    ? { site: { host: s.host, url: s.url } }
    : {}
}

// The core's `siteWrite` (`egress.siteHeaders`): taken whole or not at all.
const siteWriteOf = (event: object): Pick<ApprovalView, 'siteWrite'> => {
  const w = (event as { siteWrite?: Partial<NonNullable<ApprovalView['siteWrite']>> }).siteWrite
  const whole =
    typeof w?.method === 'string' &&
    typeof w.url === 'string' &&
    typeof w.host === 'string' &&
    Array.isArray(w.headers) &&
    w.headers.every((h) => typeof h === 'string') &&
    (w.body === undefined || typeof w.body === 'string') &&
    (w.contentType === undefined || typeof w.contentType === 'string')
  return whole ? { siteWrite: w as NonNullable<ApprovalView['siteWrite']> } : {}
}

const withoutSkillBody = (a: ApprovalView): ApprovalView => {
  if (!a.skill || a.skill.body === undefined) return a
  const { body: _body, ...skill } = a.skill
  return { ...a, skill }
}

// A request still waiting is kept with its turn, without what `withoutSkillBody` takes out; the
// same object for the same request, so that the turn changes only when the request does.
const bodiless = new WeakMap<ApprovalView, ApprovalView>()
const keptApproval = (a: ApprovalView): ApprovalView => {
  if (!a.skill || a.skill.body === undefined) return a
  let kept = bodiless.get(a)
  if (!kept) bodiless.set(a, (kept = withoutSkillBody(a)))
  return kept
}

/**
 * The messages with what the person has dealt with - sent again, discarded, or taken by a follow-up
 * run - no longer kept as waiting: all of the last run's, and elsewhere what was offered back.
 */
const withoutQueued = (state: AgentUiState): ChatMessage[] => {
  const offered = new Set(state.undelivered)
  return mapped(state.messages, (m) => {
    if (!m.queued || m.remote) return m
    const left =
      m.id === state.runMessageId && !m.pending ? [] : m.queued.filter((q) => !offered.has(q.text))
    if (left.length === m.queued.length) return m
    const { queued: _settled, ...rest } = m
    void _settled
    return left.length ? { ...rest, queued: left } : rest
  })
}

const patchApproval = (
  approvals: ApprovalView[],
  id: string,
  fn: (a: ApprovalView) => ApprovalView,
): ApprovalView[] => approvals.map((a) => (a.id === id ? fn(a) : a))

const STATUS_OF_ACTION = {
  accept: 'accepted',
  decline: 'declined',
  cancel: 'cancelled',
} as const

/** A server's question (MCP elicitation) joins the run's view, once. */
const addElicitation = (
  state: AgentUiState,
  event: Extract<AgentEvent, { type: 'mcp.elicitation-requested' }>,
  extra: Pick<ElicitationView, 'stepId' | 'subagent' | 'remote'>,
): AgentUiState =>
  state.elicitations?.some((e) => e.id === event.id)
    ? state
    : {
        ...state,
        elicitations: [
          ...(state.elicitations ?? []),
          {
            id: event.id,
            server: event.server,
            tool: event.tool,
            mode: event.mode,
            message: event.message,
            ...(event.requestedSchema ? { requestedSchema: event.requestedSchema } : {}),
            ...(event.url ? { url: event.url } : {}),
            ...(extra.stepId ? { stepId: extra.stepId } : {}),
            ...(extra.subagent ? { subagent: extra.subagent } : {}),
            ...(extra.remote ? { remote: true as const } : {}),
            status: 'pending',
          },
        ],
      }

/** The question was answered; one that was refused before it could be shown is recorded too. */
const answerElicitation = (
  state: AgentUiState,
  event: Extract<AgentEvent, { type: 'mcp.elicitation-answered' }>,
  stepId: string | undefined,
): AgentUiState => {
  const answered = (e: ElicitationView): ElicitationView => ({
    ...e,
    status: STATUS_OF_ACTION[event.action],
    automatic: event.automatic,
    ...(event.reason ? { reason: event.reason } : {}),
    ...(event.fields ? { fields: event.fields } : {}),
  })
  const list = state.elicitations ?? []
  return {
    ...state,
    elicitations: list.some((e) => e.id === event.id)
      ? list.map((e) => (e.id === event.id ? answered(e) : e))
      : [
          ...list,
          answered({
            id: event.id,
            server: event.server,
            tool: event.tool,
            message: '',
            ...(stepId ? { stepId } : {}),
            status: 'pending',
          }),
        ],
  }
}

/** A question the model put to the person (`ask_user`) joins the run's view, once. */
const addQuestion = (
  state: AgentUiState,
  event: Extract<AgentEvent, { type: 'user.question-asked' }>,
  extra: Pick<QuestionView, 'stepId' | 'subagent' | 'remote'>,
): AgentUiState =>
  state.questions?.some((q) => q.id === event.id)
    ? state
    : {
        ...state,
        questions: [
          ...(state.questions ?? []),
          {
            id: event.id,
            question: event.question,
            options: event.options.map((o) => ({ ...o })),
            multiple: event.multiple,
            allowOther: event.allowOther,
            ...(extra.stepId ? { stepId: extra.stepId } : {}),
            ...(extra.subagent ? { subagent: extra.subagent } : {}),
            ...(extra.remote ? { remote: true as const } : {}),
            status: 'pending',
          },
        ],
      }

/**
 * How the question ended. Only what the event says: the labels of a choice, never anything typed
 * (the core's event never carries it). An answer to a question this view never saw is not kept:
 * there is nothing to show of it.
 */
const answerQuestion = (
  state: AgentUiState,
  event: Extract<AgentEvent, { type: 'user.question-answered' }>,
): AgentUiState =>
  state.questions?.some((q) => q.id === event.id)
    ? {
        ...state,
        questions: state.questions.map((q) =>
          q.id === event.id
            ? {
                ...q,
                status: event.action,
                automatic: event.automatic,
                ...(event.action === 'choice' && event.choice ? { choice: [...event.choice] } : {}),
                ...(event.reason ? { reason: event.reason } : {}),
              }
            : q,
        ),
      }
    : state

const patchSubagent = (
  subagents: SubagentView[],
  id: string,
  fn: (s: SubagentView) => SubagentView,
): SubagentView[] => subagents.map((s) => (s.id === id ? fn(s) : s))

/** The step currently executing (the last one still running). */
const runningStepId = (steps: StepView[]): string | undefined =>
  [...steps].reverse().find((s) => s.status === 'running')?.id

/** Fold one of a subagent's own events into its compact view. */
// The step's place in an activity line: "2/3" from both cores (a 1-based `index` and the plan's
// `total`). An event from an older Node core (a server not yet updated, or a log it wrote) has a
// 0-based `index` and no `total`: its position alone, "2" - never "0/undefined".
const stepPlace = (index: unknown, total: unknown): string => {
  const whole = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n)
  if (whole(index) && whole(total) && index >= 1 && total >= index) return `${index}/${total}`
  if (whole(index) && index >= 0 && total === undefined) return String(index + 1)
  if (whole(index) && index >= 1) return String(index)
  return '?'
}

const applySubagentEvent = (view: SubagentView, event: AgentEvent): SubagentView => {
  switch (event.type) {
    case 'step.start':
      return {
        ...view,
        steps: view.steps + 1,
        activity: `step ${stepPlace(event.index, event.total)}: ${event.step.description}`,
        doing: {
          kind: 'step',
          place: stepPlace(event.index, event.total),
          text: event.step.description,
        },
        // Known only when the child runs with model tiers.
        ...(event.model !== undefined ? { model: event.model } : {}),
        ...(event.tier !== undefined ? { tier: event.tier } : {}),
      }
    case 'step.escalated':
      return { ...view, tier: event.to, ...(event.model ? { model: event.model } : {}) }
    case 'step.tool-call':
      return {
        ...view,
        toolCalls: view.toolCalls + 1,
        activity: `→ ${event.name}`,
        doing: { kind: 'tool', name: event.name },
      }
    case 'final.text-delta':
      return {
        ...view,
        text: view.text + event.delta,
        activity: 'writing the answer',
        doing: { kind: 'writing' },
      }
    case 'final':
      return { ...view, text: event.text }
    case 'usage':
      return { ...view, usage: addUsage(view.usage, event.usage) }
    default:
      return view
  }
}

/** A subagent an event came through on its way up (a `subagent.event` envelope). */
interface Ancestor {
  id: string
}

type SubagentStart = Extract<AgentEvent, { type: 'subagent.start' }>

/**
 * The node `id`, created when it is not there yet. An event can arrive for a subagent whose
 * `subagent.start` was never seen (a capped log replayed, a host that joined late): it gets a
 * node from what the envelope says - its name, and where in the tree it is.
 */
const ensureSubagent = (
  state: AgentUiState,
  id: string,
  name: string,
  ancestors: Ancestor[],
  ctx: EventContext,
): AgentUiState => {
  if (state.subagents.some((s) => s.id === id)) return state
  const parentId = ancestors[ancestors.length - 1]?.id
  const parent = parentId ? state.subagents.find((s) => s.id === parentId) : undefined
  const stepId = parent ? parent.stepId : runningStepId(state.steps)
  const node: SubagentView = {
    id,
    name,
    task: '',
    ...(parentId ? { parentId } : {}),
    depth: ancestors.length + 1,
    status: 'running',
    ...(stepId ? { stepId } : {}),
    ...(ctx.at !== undefined ? { startedAt: ctx.at } : {}),
    activity: 'starting',
    doing: { kind: 'starting' },
    steps: 0,
    toolCalls: 0,
    text: '',
    usage: emptyUsage(),
  }
  return { ...state, subagents: [...state.subagents, node] }
}

/** What a `subagent.start` says about its node (everything but the counters). */
const startSubagent = (
  state: AgentUiState,
  event: SubagentStart,
  ancestors: Ancestor[],
  ctx: EventContext,
): AgentUiState => {
  // The envelopes around an event are its ancestry; a start that came bare says it itself
  // (`parentId` is then a subagent only below depth 1 - at depth 1 it is the run's id).
  const depth = Math.max(event.depth ?? 1, ancestors.length + 1)
  const parentId = ancestors[ancestors.length - 1]?.id ?? (depth > 1 ? event.parentId : undefined)
  const told = {
    name: event.name,
    task: event.task,
    depth,
    ...(parentId ? { parentId } : {}),
    ...(event.profile ? { profile: event.profile } : {}),
    ...(event.dynamic ? { dynamic: true as const } : {}),
    ...(event.role ? { role: event.role } : {}),
    ...(event.tools ? { tools: event.tools } : {}),
  }
  // Already there (its events arrived first): the start fills in what they could not say.
  if (state.subagents.some((s) => s.id === event.id)) {
    return {
      ...state,
      subagents: patchSubagent(state.subagents, event.id, (s) => ({ ...s, ...told })),
    }
  }
  const parent = parentId ? state.subagents.find((s) => s.id === parentId) : undefined
  // A nested one belongs to the step that delegated its top-most ancestor.
  const stepId = parent ? parent.stepId : runningStepId(state.steps)
  const node: SubagentView = {
    id: event.id,
    ...told,
    status: 'running',
    stepId,
    ...(ctx.at !== undefined ? { startedAt: ctx.at } : {}),
    activity: 'starting',
    doing: { kind: 'starting' },
    steps: 0,
    toolCalls: 0,
    text: '',
    usage: emptyUsage(),
  }
  return { ...state, subagents: [...state.subagents, node] }
}

/** How long a subagent ran, when both ends were stamped. */
const subagentDuration = (s: SubagentView, at?: number): Partial<SubagentView> =>
  at !== undefined && s.startedAt !== undefined ? { durationMs: Math.max(0, at - s.startedAt) } : {}

const addMedia = (state: AgentUiState, view: MediaView): AgentUiState => ({
  ...state,
  media: [...(state.media ?? []), view],
  ...(view.stepId
    ? {
        steps: patchStep(state.steps, view.stepId, (s) => ({
          ...s,
          media: [...(s.media ?? []), view],
        })),
      }
    : {}),
})

const mediaOf = (
  event: Extract<AgentEvent, { type: 'media.generated' }>,
  withStep: boolean,
): MediaView => ({
  kind: event.kind,
  path: event.path,
  mediaType: event.mediaType,
  bytes: event.bytes,
  model: event.model,
  ...(event.references
    ? {
        references: {
          used: event.references.used === true,
          count: event.references.count,
          paths: [...event.references.paths],
        },
      }
    : {}),
  ...(withStep && event.step ? { stepId: event.step.id } : {}),
})

type McpAppEvent = Extract<AgentEvent, { type: 'mcp.app' }>

/**
 * An MCP App joins the run's view, once, and the tool call it came with is tagged. `by` is the
 * subagent the call came through (its step ids are its own: no step then).
 */
const addApp = (state: AgentUiState, event: McpAppEvent, by?: AppView['by']): AgentUiState => {
  if (state.apps?.some((a) => a.id === event.id)) return state
  const view: AppView = {
    id: event.id,
    server: event.server,
    tool: event.tool,
    toolName: event.toolName,
    resourceUri: event.resourceUri,
    input: event.input,
    ...(event.result ? { result: event.result } : {}),
    ...(!by && event.step ? { stepId: event.step.id } : {}),
    ...(by ? { by } : {}),
  }
  const steps =
    !by && event.step
      ? patchStep(state.steps, event.step.id, (s) => {
          // The event comes while its call is still running: the newest untagged call of it.
          let i = s.toolCalls.length - 1
          while (i >= 0 && !(s.toolCalls[i].name === event.tool && !s.toolCalls[i].app)) i -= 1
          if (i < 0) return s
          const toolCalls = s.toolCalls.slice()
          toolCalls[i] = { ...toolCalls[i], app: event.id }
          return { ...s, toolCalls }
        })
      : state.steps
  return { ...state, steps, apps: [...(state.apps ?? []), view] }
}

type FileWritten = Extract<AgentEvent, { type: 'file.written' }>

/**
 * A file the run wrote: one entry per path (a second write updates it in place), newest size
 * and type. `by` is the subagent it came through; its step ids are its own, so no step then.
 */
const fileWritten = (
  state: AgentUiState,
  event: FileWritten,
  by?: WrittenFileView['by'],
): AgentUiState => {
  const files = state.writtenFiles ?? []
  const i = files.findIndex((f) => f.path === event.path)
  const view: WrittenFileView = {
    path: event.path,
    mediaType: event.mediaType,
    bytes: event.bytes,
    writes: (i >= 0 ? files[i].writes : 0) + 1,
    ...(!by && event.step ? { stepId: event.step.id } : {}),
    ...(by ? { by } : {}),
  }
  return {
    ...state,
    writtenFiles: i >= 0 ? files.map((f, k) => (k === i ? view : f)) : [...files, view],
  }
}

/** A file deleted later in the run is not one of its files any more. */
const fileDeleted = (state: AgentUiState, path: string): AgentUiState =>
  state.writtenFiles?.some((f) => f.path === path)
    ? { ...state, writtenFiles: state.writtenFiles.filter((f) => f.path !== path) }
    : state

const transcriptOf = (
  event: Extract<AgentEvent, { type: 'media.transcribed' }>,
): TranscriptView => ({
  source: event.source,
  name: event.name,
  text: event.text,
  ...(event.language ? { language: event.language } : {}),
  ...(event.durationInSeconds !== undefined ? { durationInSeconds: event.durationInSeconds } : {}),
  model: event.model,
})

/**
 * Fold a `subagent.*` event into the tree. `ancestors` are the subagents it came up through
 * (outermost first): a subagent's own subagents arrive nested,
 * `subagent.event{ A, subagent.event{ G, event } }`, and each level lands on its own node.
 */
const applySubagent = (
  state: AgentUiState,
  event: Extract<
    AgentEvent,
    { type: 'subagent.start' | 'subagent.event' | 'subagent.complete' | 'subagent.error' }
  >,
  ancestors: Ancestor[],
  ctx: EventContext,
): AgentUiState => {
  switch (event.type) {
    case 'subagent.start':
      return startSubagent(state, event, ancestors, ctx)

    case 'subagent.event': {
      const known = ensureSubagent(state, event.id, event.name, ancestors, ctx)
      const inner = event.event
      switch (inner.type) {
        case 'subagent.start':
        case 'subagent.event':
        case 'subagent.complete':
        case 'subagent.error':
          return applySubagent(known, inner, [...ancestors, { id: event.id }], ctx)

        // A helper the model started asks through the run's own consent gate (the event says
        // which helper): its request is the user's to answer, like the run's. A subagent with
        // a gate of its own (no `subagent` on the event) is its host's business.
        case 'tool.approval-requested': {
          if (!inner.subagent || known.approvals.some((a) => a.id === inner.id)) return known
          const node = known.subagents.find((s) => s.id === inner.subagent!.id)
          return {
            ...known,
            approvals: [
              ...known.approvals,
              {
                id: inner.id,
                name: inner.name,
                input: inner.input,
                readOnly: inner.readOnly,
                // The helper's own step ids mean nothing here: the step that delegated it does.
                stepId: node?.stepId,
                subagent: {
                  id: inner.subagent.id,
                  depth: inner.subagent.depth,
                  ...(node ? { name: node.name } : {}),
                  ...(node?.role ? { role: node.role } : {}),
                },
                ...(inner.skill ? { skill: inner.skill } : {}),
                ...(inner.rule ? { rule: inner.rule } : {}),
                ...(inner.mcpSkills?.length ? { mcpSkills: inner.mcpSkills } : {}),
                ...beyondGrantOf(inner),
                ...summaryOf(inner.summary),
                ...siteOf(inner),
                ...siteWriteOf(inner),
                ...(ctx.remote ? { remote: true as const } : {}),
                status: 'pending',
              },
            ],
          }
        }
        case 'tool.approval-resolved':
          return known.approvals.some((a) => a.id === inner.id)
            ? {
                ...known,
                approvals: patchApproval(known.approvals, inner.id, (a) =>
                  withoutSkillBody({
                    ...a,
                    status: inner.approved ? 'approved' : 'denied',
                    reason: inner.reason,
                    automatic: inner.automatic,
                  }),
                ),
              }
            : known

        // A server asks the user during a subagent's tool call (the connection lets helpers
        // ask): the question is the user's to answer, like the run's own.
        case 'mcp.elicitation-requested': {
          const node = inner.subagent
            ? known.subagents.find((s) => s.id === inner.subagent!.id)
            : undefined
          return addElicitation(known, inner, {
            ...(ctx.remote ? { remote: true as const } : {}),
            // The subagent's own step ids mean nothing here: the step that delegated it does.
            stepId: (node ?? known.subagents.find((s) => s.id === event.id))?.stepId,
            ...(inner.subagent
              ? {
                  subagent: {
                    id: inner.subagent.id,
                    depth: inner.subagent.depth,
                    ...(node ? { name: node.name } : {}),
                    ...(node?.role ? { role: node.role } : {}),
                  },
                }
              : {}),
          })
        }
        case 'mcp.elicitation-answered':
          return answerElicitation(
            known,
            inner,
            known.subagents.find((s) => s.id === event.id)?.stepId,
          )

        // A helper (or a subagent the host defined) asks the person through the run's handler:
        // the question is the person's to answer, like the run's own, marked with who asks.
        case 'user.question-asked': {
          const asker = inner.subagent ?? { id: event.id, depth: ancestors.length + 1 }
          const node = known.subagents.find((s) => s.id === asker.id)
          return addQuestion(known, inner, {
            ...(ctx.remote ? { remote: true as const } : {}),
            // The helper's own step ids mean nothing here: the step that delegated it does.
            stepId: (node ?? known.subagents.find((s) => s.id === event.id))?.stepId,
            subagent: {
              id: asker.id,
              depth: asker.depth,
              ...(node ? { name: node.name } : {}),
              ...(node?.role ? { role: node.role } : {}),
            },
          })
        }
        case 'user.question-answered':
          return answerQuestion(known, inner)

        // What a subagent generated is in the same workspace: it shows in the turn (its step
        // ids are its own, so it is tied to no step here).
        case 'media.generated':
          return addMedia(known, mediaOf(inner, false))
        case 'media.transcribed':
          return { ...known, transcripts: [...(known.transcripts ?? []), transcriptOf(inner)] }

        // A subagent works in the same workspace: what it wrote belongs to the turn, and says
        // who wrote it.
        case 'file.written': {
          const node = known.subagents.find((s) => s.id === event.id)
          return fileWritten(known, inner, {
            id: event.id,
            name: node?.name ?? event.name,
            ...(node?.role ? { role: node.role } : {}),
          })
        }
        case 'file.deleted':
          return fileDeleted(known, inner.path)
        // An app a subagent's call came with is shown in the turn too, and says whose call it was.
        case 'mcp.app': {
          // Another tab's app is that tab's: a frame here would run it a second time.
          if (ctx.remote) return known
          const node = known.subagents.find((s) => s.id === event.id)
          return addApp(known, inner, {
            id: event.id,
            name: node?.name ?? event.name,
            ...(node?.role ? { role: node.role } : {}),
          })
        }

        default:
          return {
            ...known,
            subagents: patchSubagent(known.subagents, event.id, (s) =>
              applySubagentEvent(s, inner),
            ),
          }
      }
    }

    case 'subagent.complete': {
      const known = ensureSubagent(state, event.id, event.name, ancestors, ctx)
      return {
        ...known,
        subagents: patchSubagent(known.subagents, event.id, ({ doing: _, ...s }) => ({
          ...s,
          status: 'done',
          activity: 'done',
          text: event.text,
          usage: event.usage,
          ...subagentDuration(s, ctx.at),
        })),
      }
    }

    case 'subagent.error': {
      const known = ensureSubagent(state, event.id, event.name, ancestors, ctx)
      return {
        ...known,
        subagents: patchSubagent(known.subagents, event.id, ({ doing: _, ...s }) => ({
          ...s,
          status: event.stopped ? 'stopped' : 'error',
          activity: event.stopped ? 'stopped' : 'failed',
          error: event.error,
          // A helper says what it had spent when it ended; a static subagent does not.
          ...(event.usage ? { usage: event.usage } : {}),
          ...subagentDuration(s, ctx.at),
        })),
      }
    }
  }
}

/**
 * The flat `subagents` list as a tree: each node with the subagents it started, in the order
 * they started. A node whose parent is not in the list (its start was never seen) is a root.
 */
export const subagentTree = (subagents: SubagentView[]): SubagentNode[] => {
  const nodes = new Map<string, SubagentNode>()
  for (const s of subagents) nodes.set(s.id, { ...s, children: [] })
  // A parent chain that comes back to the node is not a tree: such a node is a root.
  const loops = (node: SubagentNode): boolean => {
    let up = node.parentId
    for (let i = 0; up !== undefined && i <= nodes.size; i++) {
      if (up === node.id) return true
      up = nodes.get(up)?.parentId
    }
    return false
  }
  const roots: SubagentNode[] = []
  for (const node of nodes.values()) {
    const parent =
      node.parentId !== undefined && !loops(node) ? nodes.get(node.parentId) : undefined
    if (parent) parent.children.push(node)
    else roots.push(node)
  }
  return roots
}

/** Finalize the trailing pending assistant message with the given content. */
const finalizeAssistant = (
  messages: ChatMessage[],
  content: string,
  extra: Partial<ChatMessage> = {},
): ChatMessage[] => {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role === 'assistant' && m.pending) {
      const next = messages.slice()
      next[i] = { ...m, content: content || m.content, pending: false, ...extra }
      return next
    }
  }
  return messages
}

/** `list` through `fn`; the very list when nothing changed. */
const mapped = <T>(list: T[], fn: (item: T) => T): T[] => {
  const out = list.map(fn)
  return out.some((item, i) => item !== list[i]) ? out : list
}

const settledCall = (c: ToolCallView): ToolCallView =>
  c.status === 'calling' ? { ...c, status: 'done', ok: false, unfinished: true } : c

const settledStep = (s: StepView): StepView => {
  const toolCalls = s.toolCalls && mapped(s.toolCalls, settledCall)
  const running = s.status === 'running'
  if (!running && toolCalls === s.toolCalls) return s
  return { ...s, toolCalls, ...(running ? { status: 'done' as const, blocked: true } : {}) }
}

const settledSubagent = (s: SubagentView): SubagentView =>
  s.status === 'running' ? { ...s, status: 'stopped' } : s

const settledApproval = (a: ApprovalView): ApprovalView =>
  a.status === 'pending' ? { ...a, status: 'denied', automatic: true, unanswered: true } : a

const sameValue = (a: unknown, b: unknown): boolean => {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false
  const x = a as Record<string, unknown>
  const y = b as Record<string, unknown>
  const keys = Object.keys(x)
  return keys.length === Object.keys(y).length && keys.every((k) => sameValue(x[k], y[k]))
}

/** Whether a request can be about this row's call: what both say of it is the same. */
const asksAbout = (c: ToolCallView, a: ApprovalView): boolean => {
  if (c.status !== 'calling' || c.name !== a.name) return false
  const said = c.input as Record<string, unknown> | null
  const asked = a.input as Record<string, unknown> | null
  if (typeof said !== 'object' || typeof asked !== 'object' || !said || !asked) {
    return sameValue(said, asked)
  }
  // A tool's schema may drop or add a name between the two (a model on the device writes its own).
  return Object.keys(asked).every((k) => !(k in said) || sameValue(said[k], asked[k]))
}

/**
 * The steps without the rows of calls still waiting to be allowed: those had not begun. The row and
 * the request are told apart, so a chat saved as the request came may or may not hold the row, and
 * read again it said "not finished" beside "not answered". A request made from inside a call that
 * was running (a skill it reads, a file a program writes: another name, or other arguments) leaves
 * that call's row, and a helper's or an app's calls have no rows here.
 */
const withoutUnbegun = (steps: StepView[], approvals: ApprovalView[]): StepView[] =>
  approvals.reduce((all, a) => {
    if (a.status !== 'pending' || a.app || a.skill || a.subagent) return all
    return mapped(all, (s) => {
      if (s.id !== a.stepId || !s.toolCalls) return s
      let at = s.toolCalls.length - 1
      while (at >= 0 && !asksAbout(s.toolCalls[at], a)) at -= 1
      return at < 0 ? s : { ...s, toolCalls: s.toolCalls.filter((_, i) => i !== at) }
    })
  }, steps)

/**
 * A message as a saved chat is shown: nothing of its run goes on. An answer saved while it was
 * being written was interrupted; a step still running did not finish, a helper was stopped, a tool
 * call has no result and a request for consent was not answered - nor had the call it was for
 * begun. A message with nothing of that kind as it is (the very object).
 */
export const asLoaded = (m: ChatMessage): ChatMessage => {
  if (m.role !== 'assistant') return m.pending ? { ...m, pending: false } : m
  const steps = m.steps && mapped(withoutUnbegun(m.steps, m.approvals ?? []), settledStep)
  const subagents = m.subagents && mapped(m.subagents, settledSubagent)
  const approvals = m.approvals && mapped(m.approvals, settledApproval)
  if (!m.pending && steps === m.steps && subagents === m.subagents && approvals === m.approvals) {
    return m
  }
  return {
    ...m,
    ...(m.pending ? { pending: false, interrupted: true as const } : {}),
    ...(steps ? { steps } : {}),
    ...(subagents ? { subagents } : {}),
    ...(approvals ? { approvals } : {}),
  }
}

/** Duration of the current run at `at`, when both ends are known. */
const runDuration = (state: AgentUiState, at?: number): Partial<ChatMessage> =>
  at !== undefined && state.runStartedAt !== undefined
    ? { durationMs: Math.max(0, at - state.runStartedAt) }
    : {}

/** A step whose words are no longer standing in for the answer. */
const notAsAnswer = (s: StepView): StepView => {
  if (!s.asAnswer) return s
  const rest = { ...s }
  delete rest.asAnswer
  return rest
}

/** Update the trailing pending assistant message's streaming content. */
const streamAssistant = (messages: ChatMessage[], content: string): ChatMessage[] => {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role === 'assistant' && m.pending) {
      const next = messages.slice()
      next[i] = { ...m, content }
      return next
    }
  }
  return messages
}

/** The queue entry of a goal that waits for the session (`session.busy`). */
const WAITING_ID = 'waiting-for-session'

/** The state without a wait for the session (the run got it, or will not wait any more). */
const withoutBusy = (state: AgentUiState): AgentUiState => {
  if (!state.sessionBusy) return state
  const { sessionBusy: _over, ...rest } = state
  void _over
  return { ...rest, queued: rest.queued.filter((q) => q.id !== WAITING_ID) }
}

/** The state without the turn shown at submit (`submitted`): the run's own turn replaces it. */
const withoutSubmitted = (state: AgentUiState): AgentUiState => {
  if (!state.submitted) return state
  const { submitted, ...rest } = state
  const ids = new Set([submitted.userId, submitted.assistantId])
  return { ...rest, messages: rest.messages.filter((m) => !ids.has(m.id)) }
}

/** Keep the turn shown at submit, as the run's (it ended before its `run.start`, with an error). */
const keepSubmitted = (state: AgentUiState): AgentUiState => {
  if (!state.submitted) return state
  const { submitted: _kept, ...rest } = state
  void _kept
  return rest
}

// The Orchestrator mode: the graph's versions and edits, and its run as the pipeline view folds it.
// A node's agent speaks as a helper (`subagent.event` with `nodeId`): its inner event is the
// pipeline view's, the envelope (and the helper's start / end) the transcript's as ever.
const applyGraphEvent = (
  graph: GraphView | undefined,
  event: AgentEvent,
  at: number | undefined,
): GraphView | undefined => {
  if (event.type === 'orchestrator.graph') {
    const first = {
      version: event.version,
      graph: event.graph,
      definition: event.definition,
      by: 'planner' as const,
    }
    // Announced again on a resume: the versions so far stay.
    if (graph?.versions.length) return graph
    return {
      versions: [first],
      edits: [],
      ...(typeof event.maxEdits === 'number' ? { maxEdits: event.maxEdits } : {}),
      run: pipelineStateReducer(createInitialPipelineState(), { type: 'run.start', input: '' }),
    }
  }
  if (!graph) return undefined
  if (event.type === 'orchestrator.edit') {
    if (event.status === 'applied' && event.mode === 'edit' && event.graph && event.definition) {
      if (graph.versions.some((v) => v.version === event.version)) return graph
      const before = graph.versions[graph.versions.length - 1]
      const diff =
        event.diff ??
        (before
          ? renderGraphVersionDiff(graphVersionDiff(before.definition, event.definition))
          : [])
      return {
        ...graph,
        versions: [
          ...graph.versions,
          {
            version: event.version,
            graph: event.graph,
            definition: event.definition,
            by: 'editor',
            reason: event.reason,
            trigger: event.trigger,
            ops: event.ops,
            diff,
          },
        ],
        // The edit that waited is not waiting any more.
        edits: graph.edits.filter((e) => e.status !== 'pending-approval'),
      }
    }
    if (event.status === 'refused' || event.status === 'pending-approval') {
      const edits = graph.edits.filter((e) => e.status !== 'pending-approval')
      return {
        ...graph,
        edits: [
          ...edits,
          {
            version: event.version,
            status: event.status,
            reason: event.reason,
            trigger: event.trigger,
            ...(event.diff ? { diff: event.diff } : {}),
            ...(event.issues ? { issues: event.issues } : {}),
            ...(event.widens ? { widens: event.widens } : {}),
            ...(event.tainted ? { tainted: true } : {}),
          },
        ],
      }
    }
    return graph
  }
  // The run is over, and its graph's run with it: a graph still "running" when its run ended is
  // settled - failed at the visit that failed, stopped, or done (an older core does not say a
  // failure that ended the graph at a pause between waves as one). A view never shows a graph
  // at work after its run.
  if (
    graph.run.status === 'running' &&
    (event.type === 'final' ||
      event.type === 'stopped' ||
      (event.type === 'error' && event.phase === 'run'))
  ) {
    const failedVisit = [...graph.run.visits].reverse().find((v) => v.status === 'failed')
    const run =
      event.type === 'stopped'
        ? pipelineStateReducer(graph.run, {
            type: 'event',
            event: { type: 'pipeline.finished', stoppedBy: 'aborted', runs: graph.run.runs },
          })
        : failedVisit
          ? pipelineStateReducer(graph.run, {
              type: 'run.error',
              error: failedVisit.error ?? (event.type === 'error' ? event.error : ''),
              nodeId: failedVisit.nodeId,
            })
          : event.type === 'error'
            ? pipelineStateReducer(graph.run, { type: 'run.error', error: event.error })
            : pipelineStateReducer(graph.run, {
                type: 'event',
                event: { type: 'pipeline.finished', runs: graph.run.runs },
              })
    return { ...graph, run }
  }
  let inner: AgentEvent | undefined
  if (event.type.startsWith('pipeline.')) inner = event
  else if (event.type === 'subagent.event' && event.nodeId !== undefined) {
    inner = { ...event.event, nodeId: event.nodeId, visit: event.visit } as AgentEvent
  }
  if (!inner) return graph
  const run = pipelineStateReducer(graph.run, {
    type: 'event',
    event: inner,
    ...(at !== undefined ? { at } : {}),
  })
  return run === graph.run ? graph : { ...graph, run }
}

const applyEvent = (state: AgentUiState, event: AgentEvent, ctx: EventContext): AgentUiState => {
  const graph = applyGraphEvent(state.graph, event, ctx.at)
  if (graph !== state.graph) state = { ...state, ...(graph ? { graph } : {}) }
  if (event.type === 'orchestrator.graph' || event.type === 'orchestrator.edit') return state
  switch (event.type) {
    case 'run.start': {
      // Start a new run: clear the previous run's view but keep the transcript,
      // then push the user turn and a pending assistant turn to stream into (in place of the
      // turn shown when it was sent).
      // The turn shown at submit IS this run's turn: its two messages keep their ids (and their
      // place), so the person's message is never taken out of the transcript and drawn again -
      // for an agent on a server the run starts seconds after the send, and the message the person
      // was looking at was replaced by a copy (the transcript's node removed and made again).
      const own = !ctx.remote ? state.submitted : undefined
      const kept =
        own &&
        state.messages.some((m) => m.id === own.userId) &&
        state.messages.some((m) => m.id === own.assistantId)
          ? own
          : undefined
      const base = resetRun(ctx.remote || kept ? state : withoutSubmitted(state))
      const userId = kept ? kept.userId : `msg-${base.seq}`
      const assistantId = kept ? kept.assistantId : `msg-${base.seq + 1}`
      // When the turn began: what places it among another tab's turns when both save the chat.
      const began = ctx.at !== undefined ? { startedAt: ctx.at } : {}
      const of = event.runId ? { runId: event.runId } : {}
      // A copy of this run's turn already in view (read from a saved chat while the run goes on in
      // another tab, or the interrupted turn a resume takes up again) gives way to this one.
      const transcript = event.runId
        ? base.messages.filter(
            (m) => m.runId !== event.runId || m.id === userId || m.id === assistantId,
          )
        : base.messages
      const user: ChatMessage = {
        id: userId,
        role: 'user',
        content: event.goal,
        pending: false,
        ...(ctx.remote ? { remote: true as const } : {}),
        ...began,
        ...of,
        ...(ctx.attachments?.length ? { attachments: ctx.attachments } : {}),
        ...(ctx.byVoice ? { byVoice: true as const } : {}),
        ...(ctx.lang ? { lang: ctx.lang } : {}),
      }
      const assistant: ChatMessage = {
        id: assistantId,
        role: 'assistant',
        content: '',
        pending: true,
        ...(ctx.remote ? { remote: true as const } : {}),
        ...began,
        ...of,
        ...(ctx.lang ? { lang: ctx.lang } : {}),
      }
      return {
        ...base,
        // Another tab's run keeps the view of it; a run of this tab's ends it (and any wait).
        ...(ctx.remote && state.remote ? { remote: state.remote } : {}),
        // ...and this tab's sent turn, still waiting for its own run.start (or a session.busy).
        ...(ctx.remote && state.submitted ? { submitted: state.submitted } : {}),
        goal: event.goal,
        runStartedAt: ctx.at,
        runMessageId: assistantId,
        messages: kept
          ? transcript.map((m) =>
              m.id === userId
                ? {
                    ...user,
                    ...(!user.attachments && m.attachments ? { attachments: m.attachments } : {}),
                    ...(m.byVoice ? { byVoice: true as const } : {}),
                    // Said in the language of when it was sent.
                    ...(m.lang ? { lang: m.lang } : {}),
                  }
                : m.id === assistantId
                  ? { ...assistant, ...(m.lang ? { lang: m.lang } : {}) }
                  : m,
            )
          : [...transcript, user, assistant],
        seq: kept ? base.seq : base.seq + 2,
      }
    }

    case 'model.load':
      return { ...state, modelLoad: { progress: event.progress, text: event.text } }

    case 'plan.thought-delta':
      return { ...state, planThought: state.planThought + event.delta }

    case 'plan.created':
      return {
        ...state,
        plan: event.plan,
        // A run without a planner (the cores' `planning: false`) announces a plan of one
        // `direct` step, whose `thought` is the runner's own note - no model thought to show.
        planThought:
          state.planThought || (event.plan.steps[0]?.direct === true ? '' : event.plan.thought),
      }

    case 'plan.revised':
      return {
        ...state,
        plan: event.plan,
        // `replan.decision` came first: keep its "because the user spoke" flag.
        replan: {
          mode: 'revise',
          reason: event.reason,
          ...(state.replan?.byUser ? { byUser: true } : {}),
        },
      }

    case 'plan.step-added':
      // Execution is tracked from step.* events; the plan itself already
      // arrived via plan.created. Nothing to fold here.
      return state

    case 'step.start': {
      const view: StepView = {
        id: event.step.id,
        index: event.index,
        total: event.total,
        step: event.step,
        text: '',
        reasoning: '',
        toolCalls: [],
        status: 'running',
        blocked: false,
        // Only with `config.executorTiers`: without it the view is what it always was.
        ...(event.tier !== undefined ? { tier: event.tier } : {}),
        ...(event.model !== undefined ? { model: event.model } : {}),
        ...(event.tierReason !== undefined ? { tierReason: event.tierReason } : {}),
      }
      // `total` is the plan's length as this step starts - a replan may have grown or cut it
      // since the earlier steps started: they show the same, so the rows read 1/2, 2/2, not
      // 1/1, 2/2.
      const steps = state.steps.map((s) =>
        s.total === event.total ? s : { ...s, total: event.total },
      )
      return { ...state, steps: [...steps, view] }
    }

    case 'step.escalated':
      // The attempt on `from` is over and the step CONTINUES on `to`. What the failed attempt
      // wrote is not the next attempt's text: it moves onto the escalation. Its tool calls
      // happened (the core keeps them in the step's result and shows them to the stronger
      // model), so they stay, marked with the attempt they belong to.
      return {
        ...state,
        steps: patchStep(state.steps, event.step.id, (s) => {
          const attempt = (s.escalations?.length ?? 0) + 1
          return {
            ...s,
            tier: event.to,
            ...(event.model ? { model: event.model } : {}),
            text: '',
            reasoning: '',
            toolCalls: s.toolCalls.map((c) => (c.attempt === undefined ? { ...c, attempt } : c)),
            escalations: [
              ...(s.escalations ?? []),
              {
                from: event.from,
                to: event.to,
                reason: event.reason,
                ...(event.model ? { model: event.model } : {}),
                ...(s.text.trim() ? { text: s.text } : {}),
              },
            ],
          }
        }),
      }

    case 'step.reasoning-delta':
      return {
        ...state,
        steps: patchStep(state.steps, event.step.id, (s) => ({
          ...s,
          reasoning: s.reasoning + event.delta,
        })),
      }

    case 'step.text-delta': {
      // The one direct step of a run without a planner was asked for the answer itself: its
      // words are shown as the answer while they arrive (until an answering call, if there is
      // one, writes its own), and not in the step's row as well.
      const asAnswer = event.step.direct === true && state.finalText === ''
      const steps = patchStep(state.steps, event.step.id, (s) => ({
        ...s,
        // "[BLOCKER]" is the executor's signal to the core that a step cannot be completed (the
        // core strips it from the step's summary): never a word for the user. Stripped from the
        // text as it accumulates, so a marker split across two deltas goes too.
        text: (s.text + event.delta).split(BLOCKER_MARK).join(''),
        ...(asAnswer ? { asAnswer: true as const } : {}),
      }))
      const said = asAnswer ? steps.find((s) => s.id === event.step.id)?.text : undefined
      return {
        ...state,
        steps,
        ...(said !== undefined ? { messages: streamAssistant(state.messages, said) } : {}),
      }
    }

    case 'step.tool-call': {
      // An app can be told before its call is (the tool runs while the stream is read): the
      // call then takes the app of this step and tool that no call has yet.
      const tagged = new Set(
        state.steps.flatMap((s) => s.toolCalls.map((c) => c.app).filter(Boolean)),
      )
      const early = state.apps?.find(
        (a) => a.stepId === event.step.id && a.tool === event.name && !tagged.has(a.id),
      )
      const call: ToolCallView = {
        name: event.name,
        input: event.input,
        status: 'calling',
        inputTokens: approxTokens(event.input),
        ...(ctx.at !== undefined ? { startedAt: ctx.at } : {}),
        ...(early ? { app: early.id } : {}),
      }
      return {
        ...state,
        steps: patchStep(state.steps, event.step.id, (s) => ({
          ...s,
          toolCalls: [...s.toolCalls, call],
        })),
      }
    }

    case 'step.tool-result':
      return {
        ...state,
        steps: patchStep(state.steps, event.step.id, (s) => {
          // Match the last still-calling entry for this tool name.
          let done = false
          const toolCalls = s.toolCalls
            .slice()
            .reverse()
            .map((c) => {
              if (!done && c.status === 'calling' && c.name === event.name) {
                done = true
                return {
                  ...c,
                  output: event.output,
                  ok: event.ok,
                  status: 'done' as const,
                  outputTokens: approxTokens(event.output),
                  ...(isReplayedOutput(event.output) ? { replayed: true } : {}),
                  ...(ctx.at !== undefined && c.startedAt !== undefined
                    ? { durationMs: Math.max(0, ctx.at - c.startedAt) }
                    : {}),
                }
              }
              return c
            })
            .reverse()
          return { ...s, toolCalls }
        }),
      }

    case 'step.complete':
      return {
        ...state,
        steps: patchStep(state.steps, event.step.id, (s) => ({
          ...s,
          status: 'done',
          summary: event.result.summary,
          // With tiers: where the step finished and how it got there. The result's list is the
          // authority; an escalation seen live keeps what only the event told (model, text).
          ...(event.result.tier !== undefined ? { tier: event.result.tier } : {}),
          ...(event.result.model !== undefined ? { model: event.result.model } : {}),
          ...(event.result.escalations?.length
            ? {
                escalations: event.result.escalations.map((e, i) => {
                  const live = s.escalations?.[i]
                  return live && live.from === e.from && live.to === e.to
                    ? { ...live, reason: e.reason }
                    : { from: e.from, to: e.to, reason: e.reason }
                }),
              }
            : {}),
          blocked: event.result.blocked,
          // The result carries the authoritative, ordered tool-call list; keep
          // the timing the streamed calls measured (matched in order per name).
          toolCalls: (() => {
            const seen = new Map<string, number>()
            return event.result.toolCalls.map((c) => {
              const nth = seen.get(c.name) ?? 0
              seen.set(c.name, nth + 1)
              const streamed = s.toolCalls.filter((t) => t.name === c.name)[nth]
              return {
                name: c.name,
                input: c.input,
                output: c.output,
                ok: c.ok,
                status: 'done' as const,
                inputTokens: approxTokens(c.input),
                outputTokens: approxTokens(c.output),
                ...(streamed?.startedAt !== undefined ? { startedAt: streamed.startedAt } : {}),
                ...(streamed?.durationMs !== undefined ? { durationMs: streamed.durationMs } : {}),
                // With tiers the list holds every attempt's calls, in the order they were made.
                ...(streamed?.attempt !== undefined ? { attempt: streamed.attempt } : {}),
                ...(isReplayedOutput(c.output) ? { replayed: true } : {}),
                // The MCP App the call came with (only the stream told it).
                ...(streamed?.app !== undefined ? { app: streamed.app } : {}),
              }
            })
          })(),
        })),
      }

    case 'replan.decision': {
      if (!event.failed) {
        return {
          ...state,
          replan: {
            mode: event.mode,
            reason: event.reason,
            ...(event.byUser ? { byUser: true } : {}),
            ...(event.confidence !== undefined ? { confidence: event.confidence } : {}),
          },
        }
      }
      // The replanner could not decide: `continue` is the fallback and the run goes on. The
      // failure itself came as the `error` event (phase 'replan') just before; it is pinned to
      // the step the replanner ran after, so the warning stays in that turn's activity.
      const error = state.replan?.failed ? state.replan.error : undefined
      const last = state.steps[state.steps.length - 1]
      return {
        ...state,
        replan: {
          mode: event.mode,
          reason: event.reason,
          ...(event.byUser ? { byUser: true } : {}),
          failed: true,
          ...(error ? { error } : {}),
        },
        steps: last
          ? patchStep(state.steps, last.id, (s) => ({
              ...s,
              replanFailed: error ?? event.reason,
            }))
          : state.steps,
      }
    }

    case 'decision': {
      // The decision model is asked after a step (continue / finish): the note belongs to it.
      const view: DecisionView = {
        point: event.point,
        accepted: event.accepted,
        ...(event.choice !== undefined ? { choice: event.choice } : {}),
        ...(event.confidence !== undefined ? { confidence: event.confidence } : {}),
        threshold: event.threshold,
        ...(event.reason ? { reason: event.reason } : {}),
        durationMs: event.durationMs,
        ...(event.model ? { model: event.model } : {}),
      }
      const last = state.steps[state.steps.length - 1]
      return last
        ? {
            ...state,
            steps: patchStep(state.steps, last.id, (s) => ({
              ...s,
              decisions: [...(s.decisions ?? []), view],
            })),
          }
        : { ...state, decisions: [...(state.decisions ?? []), view] }
    }

    case 'media.generated':
      return addMedia(state, mediaOf(event, true))

    case 'media.transcribed':
      return { ...state, transcripts: [...(state.transcripts ?? []), transcriptOf(event)] }

    case 'file.written':
      return fileWritten(state, event)

    case 'file.deleted':
      return fileDeleted(state, event.path)

    case 'mcp.app':
      // Another tab's app is that tab's: a frame here would load it and run its calls again.
      return ctx.remote ? state : addApp(state, event)

    case 'message.queued': {
      if (state.queued.some((q) => q.id === event.id)) return state
      const entry: QueuedMessageView = {
        id: event.id,
        text: event.text,
        ...(event.origin ? { origin: event.origin } : {}),
      }
      // Another tab's run took what THIS tab sent it: its entry takes the place of the one that
      // waited for that tab - shown once, not twice.
      const mine =
        ctx.remote && event.origin === 'another-tab' ? sentEntryOf(state.queued, event.text) : -1
      if (mine < 0) return { ...state, queued: [...state.queued, entry] }
      return { ...state, queued: state.queued.map((q, i) => (i === mine ? entry : q)) }
    }

    case 'message.delivered': {
      // Anchored where it landed: inside the executing step (between tool calls),
      // after the step that just ended (a step boundary), or at the end (the answer).
      const anchor =
        event.at === 'round'
          ? runningStepId(state.steps)
          : event.at === 'step'
            ? state.steps[state.steps.length - 1]?.id
            : undefined
      return {
        ...state,
        queued: state.queued.filter((q) => q.id !== event.id),
        notes: [
          ...state.notes,
          {
            id: event.id,
            text: event.text,
            at: event.at,
            ...(anchor ? { stepId: anchor } : {}),
            ...(event.origin ? { origin: event.origin } : {}),
          },
        ],
      }
    }

    case 'final.text-delta': {
      const finalText = state.finalText + event.delta
      return {
        ...state,
        // An answering call writes the answer after all: a step whose words stood in for it
        // has them back in its row.
        ...(state.steps.some((s) => s.asAnswer) ? { steps: state.steps.map(notAsAnswer) } : {}),
        finalText,
        messages: streamAssistant(state.messages, finalText),
      }
    }

    case 'final': {
      // An answer made of the steps' own words (a run without a synthesizer - the cores'
      // `synthesize: false` -, or one whose synthesizer failed) is not shown twice: a step whose
      // words are in the answer as they are keeps its row and its tool calls, not its text.
      const repeats = (s: StepView): boolean =>
        Boolean(s.text.trim()) && event.text.includes(s.text.trim())
      return {
        ...state,
        ...(state.steps.some((s) => repeats(s) || s.asAnswer)
          ? { steps: state.steps.map((s) => notAsAnswer(repeats(s) ? { ...s, text: '' } : s)) }
          : {}),
        finalText: event.text,
        messages: finalizeAssistant(state.messages, event.text, runDuration(state, ctx.at)),
      }
    }

    case 'final.reasoning-delta':
      return { ...state, finalReasoning: state.finalReasoning + event.delta }

    case 'usage':
      // An app's sampling is no run's: it counts in the conversation's total only, never in a
      // run's usage (nor, through it, on an answer).
      if (event.phase === 'app') {
        return { ...state, totalUsage: addUsage(state.totalUsage, event.usage) }
      }
      return {
        ...state,
        usage: addUsage(state.usage, event.usage),
        totalUsage: addUsage(state.totalUsage, event.usage),
      }

    case 'mcp.elicitation-requested':
      return addElicitation(state, event, {
        // Asked in the tab that runs the tool call: shown here, answered there.
        ...(ctx.remote ? { remote: true as const } : {}),
        stepId: event.step?.id,
        ...(event.subagent ? { subagent: event.subagent } : {}),
      })

    case 'mcp.elicitation-answered':
      return answerElicitation(state, event, runningStepId(state.steps))

    case 'user.question-asked':
      return addQuestion(state, event, {
        // Asked in the tab that runs the agent: shown here, answered there only.
        ...(ctx.remote ? { remote: true as const } : {}),
        stepId: event.step?.id,
        ...(event.subagent ? { subagent: event.subagent } : {}),
      })

    case 'user.question-answered':
      return answerQuestion(state, event)

    case 'tool.approval-requested':
      // Once per id: a run that resumes after a park asks the same request again (an agent on a
      // server: the resumed attempt replays the call up to its answer) - one card, not two.
      if (state.approvals.some((a) => a.id === event.id)) return state
      return {
        ...state,
        approvals: [
          ...state.approvals,
          {
            id: event.id,
            name: event.name,
            input: event.input,
            readOnly: event.readOnly,
            stepId: event.step?.id,
            ...(event.subagent ? { subagent: event.subagent } : {}),
            ...(event.app ? { app: event.app } : {}),
            ...(event.skill ? { skill: event.skill } : {}),
            ...(event.rule ? { rule: event.rule } : {}),
            ...(event.mcpSkills?.length ? { mcpSkills: event.mcpSkills } : {}),
            ...beyondGrantOf(event),
            ...summaryOf(event.summary),
            ...changeOf(event),
            ...siteOf(event),
            ...siteWriteOf(event),
            // Asked in the tab that runs the tool: shown here, answered there.
            ...(ctx.remote ? { remote: true as const } : {}),
            status: 'pending',
          },
        ],
      }

    case 'tool.approval-resolved': {
      const known = state.approvals.some((a) => a.id === event.id)
      const decided = (a: ApprovalView): ApprovalView =>
        withoutSkillBody({
          ...a,
          status: event.approved ? 'approved' : 'denied',
          reason: event.reason,
          automatic: event.automatic,
        })
      return {
        ...state,
        approvals: known
          ? patchApproval(state.approvals, event.id, decided)
          : // A policy denial arrives without a request: record it too.
            [
              ...state.approvals,
              decided({
                id: event.id,
                name: event.name,
                input: undefined,
                readOnly: false,
                stepId: runningStepId(state.steps),
                status: 'pending',
              }),
            ],
      }
    }

    case 'subagent.start':
    case 'subagent.event':
    case 'subagent.complete':
    case 'subagent.error':
      return applySubagent(state, event, [], ctx)

    case 'skill.activated':
      return state.skills.includes(event.name)
        ? state
        : { ...state, skills: [...state.skills, event.name] }

    case 'skill.learned': {
      const before = state.learned.find((l) => l.name === event.name)
      const lesson: LessonView = {
        name: event.name,
        description: event.description,
        // A rewrite of a lesson we know goes up one; a lesson we never saw (an event for a store
        // loaded before this view existed) starts at 2 when the core says it is an update.
        revision: event.update ? (before?.revision ?? 1) + 1 : 1,
        chars: event.chars,
        sources: event.sources,
      }
      return {
        ...state,
        learned: before
          ? state.learned.map((l) => (l.name === event.name ? lesson : l))
          : [...state.learned, lesson],
        learnedNow: state.learnedNow.includes(event.name)
          ? state.learnedNow
          : [...state.learnedNow, event.name],
      }
    }

    case 'skill.forgotten':
      return { ...state, learned: state.learned.filter((l) => l.name !== event.name) }

    case 'egress.request':
      return {
        ...state,
        fetches: [
          ...state.fetches,
          {
            url: event.url,
            allowed: event.allowed,
            ...(event.status !== undefined ? { status: event.status } : {}),
            ...(event.reason ? { reason: event.reason } : {}),
          },
        ],
      }

    case 'tools.discovered':
      return {
        ...state,
        discoveredTools: [...new Set([...state.discoveredTools, ...event.names])],
      }

    case 'context.compacted':
      return {
        ...state,
        compactions: [
          ...state.compactions,
          {
            scope: event.scope,
            beforeTokens: event.beforeTokens,
            afterTokens: event.afterTokens,
            ...(event.fallback ? { fallback: true as const } : {}),
          },
        ],
      }

    case 'budget.exceeded':
      return { ...state, budget: { kind: event.kind, tokens: event.tokens, cap: event.cap } }

    case 'session.busy':
      // What was shown as sent waits now: a queued item, not a turn of the transcript.
      state = withoutSubmitted(state)
      return {
        ...state,
        sessionBusy: { heldBy: event.heldBy, ...(ctx.goal ? { goal: ctx.goal } : {}) },
        // What the user sent waits with the run: shown as queued, not lost.
        ...(ctx.goal
          ? {
              queued: [
                ...state.queued.filter((q) => q.id !== WAITING_ID),
                { id: WAITING_ID, text: ctx.goal, session: event.heldBy },
              ],
            }
          : {}),
      }

    case 'session.acquired':
      return withoutBusy(state)

    case 'stopped':
      // A run of this tab stopped while it only waited for the session: nothing of it began, and
      // the run in view (another tab's, followed here) is not the one that stopped.
      if (!ctx.remote && state.sessionBusy) return withoutBusy(state)
      // Stopped before it began: the turn shown at submit goes (the text goes back to the user).
      if (!ctx.remote && state.submitted) return withoutSubmitted(state)
      return {
        ...withoutBusy(state),
        stopped: true,
        // Nothing of the run is waiting any more once it has stopped (an app's request is not
        // the run's).
        approvals: state.approvals.map((a) =>
          a.status === 'pending' && !a.app
            ? withoutSkillBody({ ...a, status: 'denied' as const, reason: 'stopped' })
            : a,
        ),
        ...(state.elicitations
          ? {
              elicitations: state.elicitations.map((e) =>
                e.status === 'pending'
                  ? { ...e, status: 'cancelled' as const, automatic: true, reason: 'stopped' }
                  : e,
              ),
            }
          : {}),
        // Nobody is asked any more once the run has stopped.
        ...(state.questions
          ? {
              questions: state.questions.map((q) =>
                q.status === 'pending'
                  ? { ...q, status: 'stopped' as const, automatic: true, reason: 'stopped' }
                  : q,
              ),
            }
          : {}),
        // What it had written, or nothing - the chat says "stopped" through its labels.
        messages: finalizeAssistant(state.messages, state.finalText, {
          ...runDuration(state, ctx.at),
          stopped: true,
        }),
      }

    case 'error':
      // A per-step ('execute'/'plan'/...) error does not end the run — only a
      // top-level 'run' error does, and it arrives with no trailing `final`.
      // A replanner that failed is not an error of the run at all: the run continues with its
      // plan. It is held for the `replan.decision { failed }` that follows, never in `error`.
      if (event.phase === 'replan') {
        return {
          ...state,
          replan: { mode: 'continue', reason: '', failed: true, error: event.error },
        }
      }
      return event.phase === 'run'
        ? {
            ...withoutBusy(keepSubmitted(state)),
            error: event.error,
            errorCode: event.code,
            messages: finalizeAssistant(
              state.messages,
              state.finalText || `Error: ${event.error}`,
              { ...runDuration(state, ctx.at), error: true },
            ),
          }
        : { ...state, error: event.error }

    case 'retry':
      return state

    default:
      return state
  }
}

/**
 * Mirror the current run's activity onto its assistant message, so every turn
 * of the transcript keeps its own tool calls, thoughts, subagents and usage
 * after the next run starts. Only copies what changed (cheap on every event).
 */
const syncRunMessage = (state: AgentUiState, said = false): AgentUiState => {
  const id = state.runMessageId
  if (!id) return state
  const i = state.messages.findIndex((m) => m.id === id)
  if (i < 0) return state
  const m = state.messages[i]
  // An app's requests are not the run's decisions: they are never kept on its message. A request
  // still waiting is: a chat saved meanwhile says what was asked.
  const asked = state.approvals.filter((a) => !a.app).map(keptApproval)
  const patch: Partial<ChatMessage> = {}
  if (m.steps !== state.steps) patch.steps = state.steps
  if (m.subagents !== state.subagents) patch.subagents = state.subagents
  if (state.notes.length > 0 && m.notes !== state.notes) patch.notes = state.notes
  if (m.usage !== state.usage) patch.usage = state.usage
  if ((m.reasoning ?? '') !== state.finalReasoning) patch.reasoning = state.finalReasoning
  if (m.skills !== state.skills) patch.skills = state.skills
  if (state.learnedNow.length > 0 && m.learned !== state.learnedNow)
    patch.learned = state.learnedNow
  if (state.fetches.length > 0 && m.fetches !== state.fetches) patch.fetches = state.fetches
  if (state.media && m.media !== state.media) patch.media = state.media
  if (state.transcripts && m.transcripts !== state.transcripts)
    patch.transcripts = state.transcripts
  if (state.writtenFiles && m.writtenFiles !== state.writtenFiles)
    patch.writtenFiles = state.writtenFiles
  if (state.apps && m.apps !== state.apps) patch.apps = state.apps
  if (state.graph && m.graph !== state.graph) patch.graph = state.graph
  if (state.decisions && m.decisions !== state.decisions) patch.decisions = state.decisions
  if ((m.approvals?.length ?? 0) !== asked.length || asked.some((a, k) => m.approvals?.[k] !== a)) {
    patch.approvals = asked
  }
  // What was said to the run and has not reached it: kept with the turn while the run goes (and
  // when said as it ends), so that a chat saved meanwhile holds it.
  if (m.pending || said) {
    const waiting = state.queued.filter((q) => !q.sentTo && !q.session)
    if ((m.queued?.length ?? 0) !== waiting.length || waiting.some((q, k) => m.queued?.[k] !== q)) {
      patch.queued = waiting
    }
  }
  if (Object.keys(patch).length === 0) return state
  const messages = state.messages.slice()
  const next = { ...m, ...patch }
  if (next.queued?.length === 0) delete next.queued
  messages[i] = next
  return { ...state, messages }
}

/**
 * The consent requests THIS tab can answer: pending, and not asked in another tab (a run of the
 * conversation going on there - those are shown, and answered only there). What `useAgent`
 * returns as `pendingApprovals`.
 */
export const pendingApprovalsOf = (state: Pick<AgentUiState, 'approvals'>): ApprovalView[] =>
  state.approvals.filter((a) => a.status === 'pending' && !a.remote)

/**
 * The status to show: `running` while another tab runs this conversation (`remote`) and this
 * tab is otherwise ready or idle - never over `initializing` or `error`, which the host must see.
 */
export const agentStatusOf = (
  state: Pick<AgentUiState, 'status' | 'remote'>,
): AgentUiState['status'] =>
  state.remote?.running && (state.status === 'ready' || state.status === 'idle')
    ? 'running'
    : state.status

export const agentStateReducer = (state: AgentUiState, action: AgentAction): AgentUiState => {
  switch (action.type) {
    case 'reset':
      // A full "new conversation" clear — unlike run.start, this also drops the
      // transcript. Keep status (the agent is still built) and the seq counter
      // (so ids stay unique across resets).
      return {
        ...createInitialAgentState(),
        status: state.status,
        seq: state.seq,
        learned: state.learned,
      }
    case 'notebook':
      return { ...state, learned: action.lessons }
    case 'submitted': {
      if (state.submitted) return state
      const userId = `msg-${state.seq}`
      const assistantId = `msg-${state.seq + 1}`
      const of = action.runId ? { runId: action.runId } : {}
      return {
        ...state,
        submitted: { userId, assistantId },
        messages: [
          ...state.messages,
          {
            id: userId,
            role: 'user',
            content: action.goal,
            pending: false,
            ...of,
            ...(action.attachments?.length ? { attachments: action.attachments } : {}),
            ...(action.byVoice ? { byVoice: true as const } : {}),
            ...(action.lang ? { lang: action.lang } : {}),
          },
          {
            id: assistantId,
            role: 'assistant',
            content: '',
            pending: true,
            ...of,
            ...(action.lang ? { lang: action.lang } : {}),
          },
        ],
        seq: state.seq + 2,
      }
    }
    case 'status':
      return {
        ...state,
        status: action.status,
        error: action.status === 'error' ? action.error : undefined,
        errorCode: undefined,
      }
    case 'remote': {
      const remote = action.remote
      if (!remote) {
        const { remote: _gone, ...rest } = state
        void _gone
        return rest
      }
      // That tab went away mid-run: the answer is what had arrived, marked as cut short.
      if (remote.ended === 'gone' && state.remote?.running) {
        return syncRunMessage({
          ...state,
          remote,
          messages: finalizeAssistant(state.messages, state.finalText, { error: true }),
        })
      }
      return { ...state, remote }
    }
    case 'event': {
      // The person's own words (an ask_user answer) reached the model; they are not kept here -
      // not in the steps, the saved transcript or the event log.
      const event = withoutOwnWords(action.event)
      const next = syncRunMessage(
        applyEvent(state, event, {
          at: action.at,
          attachments: action.attachments,
          ...(action.byVoice ? { byVoice: true } : {}),
          ...(action.lang ? { lang: action.lang } : {}),
          ...(action.remote ? { remote: true } : {}),
          ...(action.goal ? { goal: action.goal } : {}),
        }),
        event.type === 'message.queued',
      )
      const cap = action.maxEvents ?? 200
      const events = cap > 0 ? [...state.events, event].slice(-cap) : [...state.events, event]
      return { ...next, events }
    }
    case 'undelivered':
      // `keepQueued`: a message another tab refused - the run's queue there is not this one's.
      // What this tab sent to another tab's run waits for that tab, not for this run.
      return {
        ...state,
        queued: action.keepQueued ? state.queued : sentToOtherTab(state.queued),
        undelivered: action.texts,
        ...(action.settle ? { messages: withoutQueued(state) } : {}),
      }
    case 'remote-send':
      return state.queued.some((q) => q.id === action.id)
        ? state
        : {
            ...state,
            queued: [
              ...state.queued,
              { id: action.id, text: action.text, sentTo: 'another-tab' as const },
            ],
          }
    case 'remote-answer': {
      const queued = state.queued.filter((q) => q.id !== action.id)
      // Refused, or that run ended without it: offered back. Taken: that run shows it (its own
      // `message.queued`, then where it arrived). Unknown: not this view's to offer.
      return action.answer === 'refused'
        ? { ...state, queued, undelivered: [...state.undelivered, action.text] }
        : { ...state, queued }
    }
    case 'load': {
      // Ids of the loaded messages must not collide with ones minted later.
      const maxSeq = action.messages.reduce((n, m) => {
        const k = Number(/^msg-(\d+)$/.exec(m.id)?.[1] ?? -1)
        return Math.max(n, k + 1)
      }, state.seq)
      const messages = action.messages.map(asLoaded)
      // Said to the last turn's run, which never took it: offered back, as at that run's end.
      const last = [...messages].reverse().find((m) => m.role === 'assistant' && !m.remote)
      return {
        ...createInitialAgentState(),
        status: state.status,
        messages,
        undelivered: last?.queued?.map((q) => q.text) ?? [],
        totalUsage: action.totalUsage ?? emptyUsage(),
        seq: maxSeq,
        learned: state.learned,
      }
    }
    case 'chat-language': {
      const last = state.messages.at(-1)
      const { language: _had, ...bare } = state
      void _had
      if (!last) return action.lang ? { ...bare, language: action.lang } : bare
      // The answer still being written is produced in the new one.
      if (last.role === 'assistant' && last.pending) {
        const { lang: _was, nextLang: _next, ...rest } = last
        void _was
        void _next
        const changed = action.lang ? { ...rest, lang: action.lang } : rest
        return { ...bare, messages: [...state.messages.slice(0, -1), changed] }
      }
      // What is written stays in its own: the language after it is kept beside.
      const { nextLang: _next, ...rest } = last
      void _next
      const changed =
        action.lang && action.lang !== last.lang ? { ...rest, nextLang: action.lang } : rest
      return { ...bare, messages: [...state.messages.slice(0, -1), changed] }
    }
    case 'exchange': {
      let seq = state.seq
      const said = (role: ChatMessage['role'], content: string): ChatMessage[] =>
        content
          ? [
              {
                id: `msg-${seq++}`,
                role,
                content,
                pending: false,
                startedAt: action.at,
                ...(action.lang ? { lang: action.lang } : {}),
              },
            ]
          : []
      const added = [
        ...said('user', action.user ?? ''),
        ...said('assistant', action.assistant ?? ''),
      ]
      return added.length ? { ...state, messages: [...state.messages, ...added], seq } : state
    }
    case 'heard': {
      const messages = mapped(state.messages, (m) => {
        if (m.id !== action.id || m.role !== 'assistant' || m.pending) return m
        const at =
          action.offset === undefined
            ? undefined
            : Math.max(0, Math.min(Math.floor(action.offset), m.content.length))
        if (m.heardUpTo === at) return m
        const { heardUpTo: _was, ...rest } = m
        void _was
        return at === undefined ? rest : { ...rest, heardUpTo: at }
      })
      return messages === state.messages ? state : { ...state, messages }
    }
    case 'spoken': {
      const messages = mapped(state.messages, (m): ChatMessage => {
        if (m.id !== action.id || m.role !== 'assistant' || m.pending) return m
        // Nothing of it was heard: it stays as it is, not an empty message, and the agent is told.
        if (!action.spoken)
          return m.unheard || m.written !== undefined ? m : { ...m, unheard: true }
        if (
          !action.spoken.trim() ||
          action.spoken.length >= m.content.length ||
          !m.content.startsWith(action.spoken)
        )
          return m
        const { unheard: _, ...rest } = m
        return { ...rest, content: action.spoken, written: m.written ?? m.content }
      })
      return messages === state.messages ? state : { ...state, messages }
    }
    default:
      return state
  }
}

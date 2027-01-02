// The controller of an agent that runs on a SERVER: the swarm's gateway (examples/swarm-shared's
// HTTP API - examples/swarm, examples/swarm-cloudflare, -gcp, -aws). The same snapshot and the
// same methods as `createAgentController`, so a view - `<AgentChat>`, `<dd-agent-chat>`, a Vue /
// Angular / Svelte binding - draws it unchanged; nothing of the agent is in the page (no model, no
// key, no tool): the page sends the person's messages and answers, and folds the gateway's event
// stream (the core's events, as the server's agent emitted them, plus the swarm's turn markers)
// through the same reducer.
//
//   POST /sessions                         the first message starts the session
//   POST /sessions/:id/messages            every later one: a turn of its own, or - sent while a
//                                          turn runs (`send`) - `steer: true`, INTO that turn
//   POST /sessions/:id/answers/:requestId  a parked approval: { approved, reason? }; a question
//                                          (`ask_user`): { output: <the answer> }
//   POST /sessions/:id/stop                Stop
//   GET  /sessions/:id/events              SSE, resumed with Last-Event-ID after a drop
//
// Transport-agnostic auth: `headers` (a function, called before every request - a signed visitor
// token, a bearer) and/or `credentials: 'include'` (a cookie). Nothing is kept by this module but
// the session's id, which the host is told of (`onSessionId`) to keep where it likes.
//
// The protocol's version (packages/agent-protocol): every answer of the gateway names it
// (`agent-protocol-version`); a MAJOR version this module does not know is refused with a clear
// error - nothing of such a server is folded or sent again. A server that names none is taken
// as version 1 (the gateways before the header).
import type { AgentEvent, AskUserAnswer, IUsage, RunResult } from '@dudko.dev/agent-web'
import {
  agentStateReducer,
  createInitialAgentState,
  type AgentAction,
  chatLanguageOf,
} from './state.js'
import type { AgentUiState } from './types.js'
import { errMessage } from './util.js'
import {
  createThinkingChoice,
  initialThinkingOf,
  thinkingLevelsOf,
  type ThinkingChoice,
} from './thinking.js'
import {
  createPageContextCollector,
  withoutAskOnSend,
  type PageContext,
  type PageContextOptions,
} from './page-context.js'
import type { PendingQuestion } from './questions.js'
import type {
  AgentController,
  SendOptions,
  AgentControllerSnapshot,
  ApproveOptions,
  RunGoalOptions,
} from './controller.js'

// ── options ──────────────────────────────────────────────────────────────

/** Headers for every request to the gateway, or a function that returns them (called each time). */
export type RemoteAgentHeaders =
  HeadersInit | (() => HeadersInit | undefined | Promise<HeadersInit | undefined>)

/** How `createRemoteAgentController` reaches the gateway. */
export interface RemoteAgentOptions {
  /**
   * The gateway's base URL - the routes are appended to it (`<baseUrl>/sessions`, …). Absolute,
   * or relative to the page.
   */
  baseUrl: string
  /**
   * A session to continue (one `onSessionId` gave before - e.g. kept in `sessionStorage`): its
   * stream is replayed from the start, so the transcript comes back. Without it, the first message
   * starts a new session. A session the gateway no longer knows (404) is forgotten.
   */
  sessionId?: string
  /**
   * Headers for every request (`Authorization: Bearer …`, a signed visitor token): an object, or a
   * function called before each request - so a token can be refreshed. Nothing else is added but
   * `content-type` / `accept` / `last-event-id`.
   */
  headers?: RemoteAgentHeaders
  /** `fetch`'s `credentials` (default `'same-origin'`; `'include'` sends a cookie cross-site). */
  credentials?: RequestCredentials
  /** The `fetch` to use (default the global one). */
  fetch?: typeof fetch
  /**
   * Told the session's id when it changes: a new session started (the first message), one given
   * that the gateway no longer knows (`undefined`), `reset` (`undefined`), `loadChat`.
   */
  onSessionId?: (sessionId: string | undefined) => void
  /**
   * Every event, after the reducer folded it: the server agent's, a turn's start as the core's
   * `run.start` and its end as `final` / `stopped` / `error` (as a local run's), the swarm's
   * `turn.started` / `turn.ended` markers as they came. A run's `tool.approval-resolved` that only
   * says it parked is not told. `info` says whether it is LIVE - see {@link RemoteEventInfo}.
   */
  onEvent?: (event: AgentEvent, info: RemoteEventInfo) => void
  /** Cap the retained raw event log (default 200; 0 = unbounded). */
  maxEvents?: number
  /**
   * The wait before the stream is opened again after a drop: from `minMs` (default 1000, or the
   * gateway's `retry:` if larger) doubled up to `maxMs` (default 30 000); reset by a frame.
   */
  reconnect?: { minMs?: number; maxMs?: number }
  /**
   * What the person is looking at, read at send time and POSTed with each message as `context`
   * (ALL collectors off by default: nothing is sent without them). The gateway keeps only the
   * keys its operator allows (`contextKeys`) and checks them; see `page-context.ts`.
   */
  pageContext?: PageContextOptions
  /**
   * The thinking the chat starts with, for the NEXT turn - as the local controller's
   * (`AgentControllerOptions.thinking`): POSTed with each message as `thinking` (`'off'` as
   * `'none'`), nothing for `'auto'` (the server's config decides). Changed by `setThinking`.
   */
  thinking?: ThinkingChoice
  /**
   * The levels offered (default all of `THINKING_CHOICES`); `setThinking` refuses the rest.
   * Changed live by `setThinkingLevels`: no new controller, the session and its stream kept.
   */
  thinkingLevels?: readonly ThinkingChoice[]
}

/**
 * What `onEvent` is told with an event. `live`: the event belongs to a turn that a message sent
 * THROUGH THIS CONTROLLER started (`run` / `send`), as it happens - not a turn replayed from the
 * session's log (a reload, `loadChat`, a session given at start), nor one another tab or client
 * started on the same session. An event of the controller's own (a request that failed) is live.
 * `id`: the event's cursor on the gateway's stream (`<turn>:<attempt>:<seq>`), unique in the
 * session; absent for the controller's own events.
 */
export interface RemoteEventInfo {
  live: boolean
  id?: string
}

// ── the event stream ─────────────────────────────────────────────────────

/** One frame of the gateway's stream: `id:` (the cursor) and the JSON of `data:`. */
export interface RemoteFrame {
  id?: string
  data: string
}

/**
 * An SSE parser fed chunk by chunk (`text/event-stream`): frames end at a blank line, `data:` lines
 * are joined by `\n`, a `:` line is a comment, `retry:` is reported. Lines may end in `\n`, `\r\n`
 * or `\r`, and a chunk may end anywhere - inside a line, inside a CRLF.
 */
export const createSseParser = (
  onFrame: (frame: RemoteFrame) => void,
  onRetry?: (ms: number) => void,
) => {
  let buffer = ''
  let data: string[] = []
  let id: string | undefined
  let sawCr = false
  const line = (text: string): void => {
    if (text === '') {
      if (data.length > 0) onFrame({ ...(id !== undefined ? { id } : {}), data: data.join('\n') })
      data = []
      id = undefined
      return
    }
    if (text.startsWith(':')) return
    const colon = text.indexOf(':')
    const field = colon < 0 ? text : text.slice(0, colon)
    let value = colon < 0 ? '' : text.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'data') data.push(value)
    else if (field === 'id' && !value.includes('\0')) id = value
    else if (field === 'retry' && /^\d+$/.test(value)) onRetry?.(Number(value))
  }
  return {
    push: (chunk: string): void => {
      let text = buffer + chunk
      buffer = ''
      // A CRLF split across two chunks: the LF is not a second line end.
      if (sawCr && text.startsWith('\n')) text = text.slice(1)
      sawCr = false
      let start = 0
      for (let i = 0; i < text.length; i += 1) {
        const c = text[i]
        if (c !== '\n' && c !== '\r') continue
        line(text.slice(start, i))
        if (c === '\r') {
          if (i + 1 === text.length) sawCr = true
          else if (text[i + 1] === '\n') i += 1
        }
        start = i + 1
      }
      buffer = text.slice(start)
    },
  }
}

/** A cursor (`<turn>:<attempt>:<seq>`) as numbers; `undefined` when it is not one. */
export const parseRemoteCursor = (
  raw: string | undefined,
): { turn: number; attempt: number; seq: number } | undefined => {
  const m = typeof raw === 'string' ? /^(\d+):(\d+):(\d+)$/.exec(raw.trim()) : null
  return m ? { turn: Number(m[1]), attempt: Number(m[2]), seq: Number(m[3]) } : undefined
}

const compareCursors = (
  a: { turn: number; attempt: number; seq: number },
  b: { turn: number; attempt: number; seq: number },
): number => a.turn - b.turn || a.attempt - b.attempt || a.seq - b.seq

// ── the protocol's version ───────────────────────────────────────────────

/** The protocol version this controller speaks (packages/agent-protocol). */
export const REMOTE_PROTOCOL_VERSION = '1'
/** The header every answer of the gateway names it in. */
export const REMOTE_PROTOCOL_HEADER = 'agent-protocol-version'

/**
 * Why a server's protocol version cannot be spoken here - or undefined when it can: none named
 * (a gateway before the header: taken as 1), or the same MAJOR version (`1`, `1.2`). Anything
 * else - another major, or not a version at all - is refused.
 */
export const remoteProtocolProblem = (named: string | null | undefined): string | undefined => {
  if (named === null || named === undefined || named.trim() === '') return undefined
  const major = /^\s*(\d+)(?:\.\d+)*\s*$/.exec(named)?.[1]
  if (major === REMOTE_PROTOCOL_VERSION) return undefined
  return `the agent's server speaks protocol version ${JSON.stringify(named.trim().slice(0, 32))}; this chat speaks version ${REMOTE_PROTOCOL_VERSION} - update the chat (or point it at a server of version ${REMOTE_PROTOCOL_VERSION})`
}

/** A server whose protocol version this controller does not speak. */
export class RemoteProtocolError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RemoteProtocolError'
  }
}

/**
 * What a part of the view an event writes into, so the copy a LATER attempt of the turn writes
 * again replaces the earlier one (delivery is at-least-once: a step a crash interrupted runs again
 * under the next attempt, and a resumed turn opens the step it parked in again). `undefined`: an
 * event that is never written twice (a marker, an approval, usage).
 */
export const remoteEventScope = (event: { type: string; step?: unknown }): string | undefined => {
  const step = (event.step as { id?: unknown } | undefined)?.id
  if (event.type.startsWith('step.') && typeof step === 'string') return `step:${step}`
  if (event.type === 'final' || event.type.startsWith('final.')) return 'final'
  if (event.type.startsWith('plan.') || event.type === 'replan.decision') return 'plan'
  return undefined
}

/**
 * A server event as the browser's reducer reads it: the Node core's `error` carries an Error,
 * which the stream stores as `{ name, message }` - the reducer wants its text.
 */
export const remoteEventOf = (event: Record<string, unknown>): AgentEvent => {
  // A message steered into the running turn: the run's control names it with an id of its own,
  // the gateway adds the message's (`messageId`) - the one this controller sent and shows queued.
  if (
    (event.type === 'message.queued' || event.type === 'message.delivered') &&
    typeof event.messageId === 'string'
  ) {
    return { ...event, id: event.messageId } as unknown as AgentEvent
  }
  if (event.type === 'error' && typeof event.error !== 'string') {
    const err = event.error as { message?: unknown } | undefined
    return {
      ...event,
      error: typeof err?.message === 'string' ? err.message : 'error',
    } as unknown as AgentEvent
  }
  return event as unknown as AgentEvent
}

// ── the controller ───────────────────────────────────────────────────────

const emptyUsage = (): IUsage => ({ inputTokens: 0, outputTokens: 0, totalTokens: 0 })

/** A message id the gateway takes (`[A-Za-z0-9_-]{1,64}`): a retried POST is then harmless. */
const newMessageId = (): string =>
  globalThis.crypto?.randomUUID?.() ??
  `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`

class GatewayError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    message: string,
    /** The host's headers the request went with, as one string. */
    readonly sent?: string,
  ) {
    super(message)
    this.name = 'GatewayError'
  }
}

/** The replay of a session given is in once its stream has been quiet this long (ms). */
export const REPLAY_QUIET_MS = 150
/** …and at the latest this long after it opened (ms): a view never waits on a placeholder. */
export const REPLAY_MAX_MS = 5000
/**
 * …or this long after its first piece came (ms): a turn under way keeps the stream busy, and what
 * was read by then is shown, the rest as it arrives.
 */
export const REPLAY_HOLD_MS = 1200

/** The snapshot of a remote controller before anything happened (what a view shows first). */
export const createInitialRemoteSnapshot = (
  options: Pick<RemoteAgentOptions, 'sessionId' | 'thinking' | 'thinkingLevels'> = {},
): AgentControllerSnapshot => {
  const levels = thinkingLevelsOf(options.thinkingLevels)
  return snapshotOf(
    { ...createInitialAgentState(), status: 'ready' },
    options.sessionId ?? '',
    new Set(),
    { current: initialThinkingOf(options.thinking, levels), levels },
    Boolean(options.sessionId?.trim()),
  )
}

/** The model's questions the person may answer here: asked, not answered, not answered here yet. */
const pendingQuestionsOf = (
  state: AgentUiState,
  answering: ReadonlySet<string>,
): PendingQuestion[] =>
  (state.questions ?? [])
    .filter((q) => q.status === 'pending' && !q.remote && !q.subagent && !answering.has(q.id))
    .map((q) => ({
      id: q.id,
      question: q.question,
      options: q.options.map((o) => ({ ...o })),
      multiple: q.multiple,
      allowOther: q.allowOther,
    }))

const NO_CHATS: AgentControllerSnapshot['chats'] = Object.freeze({})

const snapshotOf = (
  state: AgentUiState,
  sessionId: string,
  answering: ReadonlySet<string>,
  thinking: { current: ThinkingChoice; levels: ThinkingChoice[] },
  restoring = false,
): AgentControllerSnapshot =>
  Object.freeze({
    ...state,
    isRunning: state.status === 'running',
    isReady: state.status === 'ready',
    // A request answered here waits for the stream to say so: not offered twice meanwhile.
    pendingApprovals: state.approvals
      .filter((a) => a.status === 'pending' && !a.remote && !answering.has(a.id))
      // A server keeps no "Always" (`approve`): a write's card must not offer one.
      .map((a) => (a.siteWrite ? { ...a, siteWrite: { ...a.siteWrite, once: true as const } } : a)),
    // The model's questions (`ask_user`): its turn parks on them; `answerQuestion` posts the answer.
    pendingQuestions: pendingQuestionsOf(state, answering),
    chatLanguage: chatLanguageOf(state) ?? 'app',
    // The server's policy decides; a view hides the switch for a remote agent.
    approvalMode: 'ask-writes' as const,
    thinking: thinking.current,
    thinkingLevels: thinking.levels,
    sessionId,
    restoring,
    // Leaving a chat only closes its stream (the server goes on): nothing is followed here.
    chats: NO_CHATS,
    backgroundRuns: false,
  })

/** One action of the turn in view, kept so the turn can be folded again without an old copy. */
interface TurnEntry {
  action: AgentAction
  attempt: number
  scope?: string
}

/**
 * The agent on a server, as a controller: see the module's header. The stream of a session given
 * as `sessionId` is opened at once; otherwise the first `run` starts a session. `dispose` closes
 * the stream and lets everything go.
 *
 * ```js
 * const chat = createRemoteAgentController({
 *   baseUrl: 'https://support.example.com/agent',
 *   headers: async () => ({ authorization: `Bearer ${await visitorToken()}` }),
 *   sessionId: sessionStorage.getItem('chat') ?? undefined,
 *   onSessionId: (id) => (id ? sessionStorage.setItem('chat', id) : sessionStorage.removeItem('chat')),
 * })
 * ```
 *
 * What a server agent does not have answers as "not available", as the local controller does
 * before its agent exists: `agent` is `undefined`; `stopSubagent`, `sendRemote`
 * and `forgetSkill` answer `false`; `compact` resolves `undefined`; `approveAppToolCall` and
 * `sampleForApp` throw; `decide` resolves `undefined`; `setApprovalMode`, `stopRemote` and `reload`
 * do nothing (`reload` opens the stream again). `run` takes text only (images or files: refused,
 * said as an error). A run's result is the turn's: its answer, `stopped`, its usage.
 */
export const createRemoteAgentController = (options: RemoteAgentOptions): AgentController => {
  const base = options.baseUrl.replace(/(?<!\/)\/+$/, '')
  // One collector for the chat: it keeps the location the person gave, and a refusal.
  const pageContexts = createPageContextCollector(() => options.pageContext)
  const doFetch: typeof fetch = options.fetch ?? ((...args) => globalThis.fetch(...args))
  const minWait = Math.max(0, options.reconnect?.minMs ?? 1000)
  const maxWait = Math.max(minWait, options.reconnect?.maxMs ?? 30_000)
  const maxEvents = options.maxEvents

  let disposed = false
  let sessionId: string | undefined = options.sessionId?.trim() || undefined
  let state: AgentUiState = { ...createInitialAgentState(), status: 'ready' }
  let snapshot: AgentControllerSnapshot | undefined
  const listeners = new Set<() => void>()
  // The thinking of the next turn (`setThinking`): the view is told at once, even while a session
  // is read back (it is the person's own pick, not the stream's).
  const thinking = createThinkingChoice(options, () => {
    if (!disposed) notify()
  })
  // Approvals answered here, until the stream says they were decided (or the POST failed).
  const answering = new Set<string>()
  // A session given (`sessionId`, `loadChat`) is read back from its stream: until the replay has
  // come in - the stream quiet for `REPLAY_QUIET_MS` after it opened or after its last piece, or
  // ended, failed, forgotten; at most `REPLAY_MAX_MS` - the view shows a placeholder, never the
  // empty state that flashed before the transcript. And the view is HELD for that time: the
  // replay is folded into the state piece by piece, but a host is told once, when it is in - a
  // long conversation drawn message by message jumped as it grew (reported by the owner).
  let restoring = Boolean(sessionId)
  let quietTimer: ReturnType<typeof setTimeout> | undefined
  let maxTimer: ReturnType<typeof setTimeout> | undefined
  let holdTimer: ReturnType<typeof setTimeout> | undefined
  const clearReplayTimers = (): void => {
    if (quietTimer !== undefined) clearTimeout(quietTimer)
    if (maxTimer !== undefined) clearTimeout(maxTimer)
    if (holdTimer !== undefined) clearTimeout(holdTimer)
    quietTimer = maxTimer = holdTimer = undefined
  }
  const restored = (): void => {
    clearReplayTimers()
    if (!restoring) return
    restoring = false
    changed()
  }
  /** `piece`: a piece of the stream was read (not only its opening). */
  const quietSoon = (piece = false): void => {
    if (!restoring) return
    if (quietTimer !== undefined) clearTimeout(quietTimer)
    quietTimer = setTimeout(restored, REPLAY_QUIET_MS)
    maxTimer ??= setTimeout(restored, REPLAY_MAX_MS)
    if (piece) holdTimer ??= setTimeout(restored, REPLAY_HOLD_MS)
  }

  // What the view shows while a session is read back: the state the restore began with.
  let held: AgentUiState = state
  const changed = (): void => {
    // While a session is read back, the view stays what it was (`restored` tells it all at once).
    if (restoring) return
    notify()
  }
  const notify = (): void => {
    snapshot = undefined
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch (err) {
        queueMicrotask(() => {
          throw err
        })
      }
    }
  }
  const apply = (action: AgentAction): void => {
    if (disposed) return
    const next = agentStateReducer(state, action)
    if (next === state) return
    state = next
    changed()
  }

  // ── the turn in view ──
  // The state before the turn's start (`turn.started`) and every action of the turn since: a
  // later attempt writing a part again folds the turn once more without the earlier copy.
  // `parts`: the lowest attempt that wrote each part, so no event is checked against them all.
  let turn:
    | { number: number; start: AgentUiState; entries: TurnEntry[]; parts: Map<string, number> }
    | undefined
  // The message ids of the turn in view, and what it has shown (an answer).
  let turnIds: string[] = []
  let turnFinal = false
  // Messages sent here that no turn has taken yet (in order): shown as queued.
  let waiting: { id: string; text: string }[] = []
  // The ids of the messages sent through this controller: a turn that takes one of them is live.
  const sentHere = new Set<string>()
  // The frame being folded, and whether its turn is live (else: the controller's own event).
  let frameInfo: RemoteEventInfo | undefined
  const turnIsOurs = (): boolean => turnIds.some((id) => sentHere.has(id))
  // `run` calls waiting for their turn's end, by message id.
  const runs = new Map<string, (result: RunResult | undefined) => void>()
  // The chat in view, counted up by `reset` / `loadChat`: a request made for an earlier one
  // must not write into this one.
  let views = 0

  const fold = (action: AgentAction, attempt = 0, scope?: string): void => {
    if (turn) {
      if (scope !== undefined) {
        const first = turn.parts.get(scope) ?? attempt
        if (first < attempt) {
          // A later attempt writes this part again: the earlier copy goes, the turn is folded anew.
          turn.entries = turn.entries.filter((e) => !(e.scope === scope && e.attempt < attempt))
          let s = turn.start
          for (const e of turn.entries) s = agentStateReducer(s, e.action)
          state = s
          changed()
        }
        turn.parts.set(scope, first < attempt ? attempt : Math.min(first, attempt))
      }
      turn.entries.push({ action, attempt, ...(scope !== undefined ? { scope } : {}) })
    }
    apply(action)
    if (action.type === 'event' && !disposed) tell(action.event)
  }
  // The host's `onEvent`: every event as the reducer took it (a turn's start as `run.start`, its
  // end as `final` / `stopped` / `error`), and the swarm's markers as they came.
  const tell = (e: AgentEvent): void => {
    try {
      options.onEvent?.(e, frameInfo ?? { live: true })
    } catch {
      /* a bad host handler must not break the stream */
    }
  }
  const event = (e: AgentEvent): AgentAction => ({
    type: 'event',
    event: e,
    maxEvents,
    at: Date.now(),
  })
  const queueShown = (): void => {
    for (const w of waiting) fold(event({ type: 'message.queued', id: w.id, text: w.text }))
  }

  const endTurn = (body: Record<string, unknown>): void => {
    const status = body.status
    const text = typeof body.text === 'string' ? body.text : ''
    if (status === 'completed') {
      if (!turnFinal && text) fold(event({ type: 'final', text }))
    } else if (status === 'stopped') {
      fold(event({ type: 'stopped' }))
    } else if (status === 'failed') {
      const error = typeof body.error === 'string' && body.error ? body.error : 'the turn failed'
      fold(event({ type: 'error', phase: 'run', error }))
    }
    const result: RunResult | undefined =
      status === 'failed'
        ? undefined
        : {
            runId: typeof body.runId === 'string' ? body.runId : '',
            goal: state.goal ?? '',
            final: state.finalText || text,
            plan: state.plan ?? { thought: '', steps: [] },
            trace: [],
            steps: state.steps.length,
            applied: 0,
            stopped: status === 'stopped',
            usage: (body.usage as IUsage | undefined) ?? state.usage ?? emptyUsage(),
            skills: [],
          }
    for (const id of turnIds) {
      const done = runs.get(id)
      runs.delete(id)
      done?.(result)
    }
    turn = undefined
    turnIds = []
    turnFinal = false
    answering.clear()
    // Still running while a message sent here waits for its turn.
    apply({ type: 'status', status: waiting.length > 0 ? 'running' : 'ready' })
  }

  const onFrame = (frame: RemoteFrame): void => {
    let parsed: { event?: Record<string, unknown> }
    try {
      parsed = JSON.parse(frame.data) as { event?: Record<string, unknown> }
    } catch {
      return
    }
    const raw = parsed?.event
    if (!raw || typeof raw !== 'object' || typeof raw.type !== 'string') return
    try {
      foldFrame(frame, raw)
    } finally {
      frameInfo = undefined
    }
  }
  const foldFrame = (frame: RemoteFrame, raw: Record<string, unknown>): void => {
    const cursor = parseRemoteCursor(frame.id)
    // Live while the turn in view is one of this controller's messages (taken again at its start).
    const info = (): RemoteEventInfo => ({
      live: turnIsOurs(),
      ...(frame.id !== undefined ? { id: frame.id } : {}),
    })
    frameInfo = info()
    const attempt = cursor?.attempt ?? 0
    const shown = remoteEventOf(raw)
    if (raw.type === 'turn.started') {
      const ids = Array.isArray(raw.messageIds)
        ? raw.messageIds.filter((x): x is string => typeof x === 'string')
        : []
      waiting = waiting.filter((w) => !ids.includes(w.id))
      turnIds = ids
      frameInfo = info()
      turnFinal = false
      apply({ type: 'status', status: 'running' })
      turn = { number: cursor?.turn ?? 0, start: state, entries: [], parts: new Map() }
      const goal = typeof raw.input === 'string' ? raw.input : ''
      fold(event({ type: 'run.start', goal }))
      queueShown()
    } else if (raw.type === 'turn.ended') {
      // What the turn took in while it ran is no turn of its own.
      const steered = Array.isArray(raw.steered) ? raw.steered : []
      if (steered.length) waiting = waiting.filter((w) => !steered.includes(w.id))
      endTurn(raw)
    } else if (raw.type === 'tool.approval-resolved' && raw.parked === true) {
      // The run parked on the question: it is still the person's to answer, not refused.
    } else {
      if (raw.type === 'tool.approval-resolved' && typeof raw.id === 'string') {
        answering.delete(raw.id)
      }
      if (raw.type === 'final') turnFinal = true
      // A message steered into this turn reached it: it waits for no turn of its own.
      if (raw.type === 'message.delivered' && typeof raw.messageId === 'string') {
        waiting = waiting.filter((w) => w.id !== raw.messageId)
      }
      if (raw.type === 'user.question-answered' && typeof raw.id === 'string') {
        answering.delete(raw.id)
      }
      fold(event(shown), attempt, remoteEventScope(raw as { type: string; step?: unknown }))
    }
    if (raw.type === 'turn.started' || raw.type === 'turn.ended') tell(shown)
  }

  // ── requests ──
  /** A request's headers, and the host's own of them as one string (to tell them from others). */
  const headersFor = async (
    extra: Record<string, string>,
  ): Promise<{ headers: Headers; given: string }> => {
    const host = typeof options.headers === 'function' ? await options.headers() : options.headers
    const headers = new Headers(host ?? {})
    const given = JSON.stringify([...headers])
    for (const [k, v] of Object.entries(extra)) headers.set(k, v)
    return { headers, given }
  }
  const request = async (
    path: string,
    init: { method: 'GET' | 'POST'; body?: unknown; headers?: Record<string, string> },
    signal?: AbortSignal,
  ): Promise<Response> => {
    const { headers, given } = await headersFor({
      ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...init.headers,
    })
    const res = await doFetch(`${base}${path}`, {
      method: init.method,
      headers,
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      credentials: options.credentials ?? 'same-origin',
      ...(signal ? { signal } : {}),
    })
    const versionProblem = remoteProtocolProblem(res.headers.get(REMOTE_PROTOCOL_HEADER))
    if (versionProblem) {
      refused = versionProblem
      void res.body?.cancel().catch(() => {})
      throw new RemoteProtocolError(versionProblem)
    }
    if (!res.ok) {
      let code: string | undefined
      let message = `the agent's server answered ${res.status}`
      try {
        const body = (await res.json()) as { error?: { code?: unknown; message?: unknown } }
        if (typeof body?.error?.code === 'string') code = body.error.code
        if (typeof body?.error?.message === 'string') message = body.error.message
      } catch {
        /* no JSON body */
      }
      throw new GatewayError(res.status, code, message, given)
    }
    return res
  }
  const post = async (path: string, body: unknown): Promise<unknown> => {
    const res = await request(path, { method: 'POST', body })
    // A request is taken again: a stream that was refused may be too.
    if (denied !== undefined) reopen()
    try {
      return await res.json()
    } catch {
      return undefined
    }
  }

  // Set once a server named a protocol version this controller does not speak: nothing more is
  // sent to it, and its stream is not opened again.
  let refused: string | undefined
  const sayError = (err: unknown): void =>
    fold(event({ type: 'error', phase: 'execute', error: errMessage(err) }))

  // ── the stream ──
  let streamAbort: AbortController | undefined
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let cursor: string | undefined
  let lastCursor: { turn: number; attempt: number; seq: number } | undefined
  let wait = minWait
  let serverRetry = 0
  // Which open: a newer one (another session, dispose) makes an older one's frames moot.
  let streamGeneration = 0
  // The host's headers the stream was refused with (400 / 401 / 403): not asked for with the same.
  let denied: string | undefined

  const closeStream = (): void => {
    denied = undefined
    streamGeneration += 1
    streamAbort?.abort()
    streamAbort = undefined
    if (retryTimer !== undefined) clearTimeout(retryTimer)
    retryTimer = undefined
  }
  const scheduleReconnect = (generation: number): void => {
    if (disposed || generation !== streamGeneration || retryTimer !== undefined) return
    const delay = Math.min(maxWait, Math.max(wait, serverRetry))
    wait = Math.min(maxWait, Math.max(minWait, wait * 2) || minWait)
    retryTimer = setTimeout(async () => {
      retryTimer = undefined
      if (denied !== undefined) {
        const now = await headersFor({}).then(
          (h) => h.given,
          () => denied,
        )
        if (now === denied) return scheduleReconnect(generation)
      }
      if (generation === streamGeneration) void openStream(generation)
    }, delay)
  }
  /** Ask for the stream at once, whatever was waited for (nothing when one is open). */
  const reopen = (): void => {
    if (disposed || !sessionId) return
    if (retryTimer !== undefined) clearTimeout(retryTimer)
    retryTimer = undefined
    wait = minWait
    void openStream()
  }
  const openStream = async (generation = streamGeneration): Promise<void> => {
    const sid = sessionId
    if (disposed || refused || !sid || generation !== streamGeneration || streamAbort) return
    const ac = new AbortController()
    streamAbort = ac
    const decoder = new TextDecoder()
    // Closing the stream cancels its BODY too, not only the fetch's signal: a host's `fetch` need
    // not tie the body to the signal (a wrapper, a test's handler; undici's `Request` follows an
    // init signal only while the Request lives), and a read in flight would hold the stream open.
    let cancelBody: (() => void) | undefined
    try {
      const res = await request(
        `/sessions/${encodeURIComponent(sid)}/events`,
        {
          method: 'GET',
          headers: { accept: 'text/event-stream', ...(cursor ? { 'last-event-id': cursor } : {}) },
        },
        ac.signal,
      )
      const reader = res.body?.getReader()
      if (!reader) throw new Error('the event stream has no body')
      denied = undefined
      quietSoon()
      cancelBody = () => void reader.cancel().catch(() => {})
      if (ac.signal.aborted) cancelBody()
      else ac.signal.addEventListener('abort', cancelBody, { once: true })
      const parser = createSseParser(
        (frame) => {
          if (generation !== streamGeneration) return
          const at = parseRemoteCursor(frame.id)
          // Seen already (a replay after a reconnect without the cursor): skipped.
          if (at && lastCursor && compareCursors(at, lastCursor) <= 0) return
          if (at) lastCursor = at
          if (frame.id) cursor = frame.id
          wait = minWait
          onFrame(frame)
        },
        (ms) => {
          serverRetry = ms
        },
      )
      for (;;) {
        const { done, value } = await reader.read()
        if (done || generation !== streamGeneration) break
        parser.push(decoder.decode(value, { stream: true }))
        quietSoon(true)
      }
    } catch (err) {
      if (generation === streamGeneration && !disposed) {
        if (err instanceof RemoteProtocolError) {
          sayError(err)
          if (streamAbort === ac) streamAbort = undefined
          restored()
          return
        }
        if (err instanceof GatewayError && err.status === 404) {
          // The gateway does not know the session (any more): a new one starts with the next
          // message.
          loseSession()
          return
        }
        if (
          err instanceof GatewayError &&
          (err.status === 400 || err.status === 401 || err.status === 403)
        ) {
          // Said once. Asked for again when the host's headers are others, a request is taken,
          // the session is another, or at `reload()`.
          if (denied === undefined) sayError(err)
          denied = err.sent
        }
      }
    } finally {
      if (cancelBody) ac.signal.removeEventListener('abort', cancelBody)
      if (streamAbort === ac) streamAbort = undefined
      if (generation === streamGeneration) restored()
    }
    scheduleReconnect(generation)
  }

  const setSession = (next: string | undefined): void => {
    if (next === sessionId) return
    sessionId = next
    snapshot = undefined
    changed()
    try {
      options.onSessionId?.(next)
    } catch {
      /* the host's problem */
    }
  }
  const forgetSession = (): void => {
    restored()
    closeStream()
    cursor = undefined
    lastCursor = undefined
    turn = undefined
    turnIds = []
    turnFinal = false
    setSession(undefined)
  }
  // The session is gone: under a turn too, whose end will never come. It ends here - what was
  // asked of the person is closed, the words no turn took come back to be sent again.
  const loseSession = (): void => {
    const running = state.status === 'running'
    const left = waiting.map((w) => w.text)
    const view = views
    forgetSession()
    // (`onSessionId` may have reset the chat: nothing of the old one belongs to it then.)
    if (!running || view !== views) return
    waiting = []
    answering.clear()
    for (const [id, done] of runs) (runs.delete(id), done(undefined))
    fold(event({ type: 'stopped' }))
    if (left.length > 0) fold({ type: 'undelivered', texts: [...state.undelivered, ...left] })
    apply({ type: 'status', status: 'ready' })
    sayError(new Error('the agent’s server no longer knows this conversation: the turn is lost'))
  }

  // ── the methods ──
  const run = async (goal: string, runOptions?: RunGoalOptions): Promise<RunResult | undefined> => {
    if (disposed) return undefined
    // The person acts: what was read of the session so far is shown, the rest as it arrives.
    restored()
    if (state.status === 'running') return undefined
    if (refused) {
      sayError(new RemoteProtocolError(refused))
      return undefined
    }
    if (runOptions?.images?.length || runOptions?.files?.length) {
      sayError(new Error('this agent takes text only: attachments are not sent'))
      return undefined
    }
    const text = goal.trim() ? goal : (runOptions?.label ?? '')
    if (!text.trim()) return undefined
    const id = newMessageId()
    const shown = runOptions?.label?.trim() ? runOptions.label : text
    const view = views
    apply({ type: 'status', status: 'running' })
    apply({ type: 'submitted', goal: shown })
    waiting.push({ id, text })
    sentHere.add(id)
    const ended = new Promise<RunResult | undefined>((resolve) => runs.set(id, resolve))
    try {
      // Read at send time: the location may ask the browser now (its own prompt).
      const context =
        runOptions?.context === false
          ? undefined
          : (runOptions?.context ?? (await pageContexts.collect({ ask: true })))
      // `reset` / `loadChat` while the context was read: the words were for the chat that went.
      // A `stop` then has given them back already: they do not go.
      if (view === views && waiting.some((w) => w.id === id))
        await sendMessage(id, text, view, context)
    } catch (err) {
      // No longer waiting here: the chat went, a turn took the words, or they were given back
      // already (`stop`, a lost session).
      if (!waiting.some((w) => w.id === id)) return ended
      runs.delete(id)
      waiting = waiting.filter((w) => w.id !== id)
      // What was shown as sent goes; the words come back to be sent again.
      fold(event({ type: 'stopped' }))
      apply({ type: 'status', status: 'ready' })
      apply({ type: 'undelivered', texts: [...state.undelivered, text] })
      sayError(err)
      return undefined
    }
    return ended
  }

  // The message's `thinking` (agent-protocol): the person's pick, nothing for 'auto'.
  const thinkingField = (): { thinking?: string } => {
    const level = thinking.runLevel()
    return level ? { thinking: level } : {}
  }

  // A message to the session: the first starts one; a session that has ended starts a new one.
  const sendMessage = async (
    id: string,
    text: string,
    view: number,
    context?: PageContext,
  ): Promise<void> => {
    const sid = sessionId
    const withContext = {
      ...(context && Object.keys(context).length ? { context } : {}),
      ...thinkingField(),
    }
    if (sid) {
      try {
        await post(`/sessions/${encodeURIComponent(sid)}/messages`, { text, id, ...withContext })
        return
      } catch (err) {
        const gone =
          err instanceof GatewayError &&
          (err.status === 404 || (err.status === 409 && err.code === 'session_ended'))
        if (!gone || sessionId !== sid || view !== views) throw err
        forgetSession()
      }
    }
    const made = (await post('/sessions', { message: text, id, ...withContext })) as {
      sessionId?: unknown
    }
    // `reset` / `loadChat` made meanwhile: the new session is not the one in view.
    if (disposed || view !== views) return
    if (typeof made?.sessionId !== 'string')
      throw new Error('the agent’s server started no session')
    closeStream()
    cursor = undefined
    lastCursor = undefined
    wait = minWait
    setSession(made.sessionId)
    void openStream()
  }

  const send = (text: string, sendOptions?: SendOptions): boolean => {
    const clean = typeof text === 'string' ? text.trim() : ''
    if (disposed || state.status !== 'running' || !clean || !sessionId) return false
    const id = newMessageId()
    waiting.push({ id, text: clean })
    sentHere.add(id)
    fold(event({ type: 'message.queued', id, text: clean }))
    const context =
      sendOptions?.context === false
        ? undefined
        : (sendOptions?.context ?? withoutAskOnSend(pageContexts.preview()))
    const body = {
      text: clean,
      id,
      ...(context && Object.keys(context).length ? { context } : {}),
      // A turn that runs keeps its own; a message that becomes the next turn takes it.
      ...thinkingField(),
    }
    const path = `/sessions/${encodeURIComponent(sessionId)}/messages`
    // INTO the running turn (as the local controller's `send` steers its run): the gateway takes
    // it at the turn's next boundary and names it on the stream (`message.queued` /
    // `message.delivered`, `messageId`). A turn that ends first, or a gateway that only queues,
    // makes it the next turn's - it waits here until a turn takes it either way.
    void post(path, { ...body, steer: true })
      .catch((err) => {
        // A gateway that takes no message into a running turn: an ordinary one, then.
        if (err instanceof GatewayError && err.status === 400 && err.code === 'steer_not_allowed') {
          return post(path, body)
        }
        throw err
      })
      .catch((err) => {
        if (!waiting.some((w) => w.id === id)) return
        waiting = waiting.filter((w) => w.id !== id)
        fold({ type: 'undelivered', texts: [...state.undelivered, clean], keepQueued: true })
        sayError(err)
      })
    return true
  }

  const stop = (): void => {
    if (disposed || !sessionId || state.status !== 'running') return
    const sid = sessionId
    // A stop drops the messages waiting behind the turn too: they come back to be sent again.
    const left = waiting.map((w) => w.text)
    waiting = []
    for (const [id, done] of runs) if (!turnIds.includes(id)) (runs.delete(id), done(undefined))
    if (left.length > 0) fold({ type: 'undelivered', texts: [...state.undelivered, ...left] })
    // Nothing of it began here yet: the turn shown at submit goes.
    if (!turn) {
      fold(event({ type: 'stopped' }))
      apply({ type: 'status', status: 'ready' })
    }
    void post(`/sessions/${encodeURIComponent(sid)}/stop`, {}).catch(sayError)
  }

  const answer = (id: string, body: { approved: boolean; reason?: string }): void => {
    const sid = sessionId
    if (disposed || !sid || answering.has(id)) return
    if (!state.approvals.some((a) => a.id === id && a.status === 'pending')) return
    answering.add(id)
    changed()
    void post(`/sessions/${encodeURIComponent(sid)}/answers/${encodeURIComponent(id)}`, body).catch(
      (err) => {
        // Answered already (another tab, a retry): the stream will say how.
        if (err instanceof GatewayError && err.status === 409) return
        answering.delete(id)
        changed()
        sayError(err)
      },
    )
  }
  const approve = (id: string, _opts?: ApproveOptions): void => {
    // "Always allow" is not a server's: every call is decided on its own there.
    void _opts
    answer(id, { approved: true })
  }
  const deny = (id: string, reason?: string): void =>
    answer(id, { approved: false, ...(reason ? { reason: reason.slice(0, 2000) } : {}) })

  // A question of the model (`ask_user`): its turn parked on a `tool` item with the question's id,
  // answered with the person's answer as the tool's output.
  const answerQuestion = (id: string, answer: AskUserAnswer): boolean => {
    const sid = sessionId
    if (disposed || !sid || answering.has(id)) return false
    if (!pendingQuestionsOf(state, answering).some((q) => q.id === id)) return false
    if (!answer || typeof answer !== 'object') return false
    answering.add(id)
    changed()
    void post(`/sessions/${encodeURIComponent(sid)}/answers/${encodeURIComponent(id)}`, {
      output: answer,
    }).catch((err) => {
      if (err instanceof GatewayError && err.status === 409) return
      answering.delete(id)
      changed()
      sayError(err)
    })
    return true
  }

  const reset = (): void => {
    if (disposed) return
    views += 1
    for (const [id, done] of runs) (runs.delete(id), done(undefined))
    waiting = []
    answering.clear()
    forgetSession()
    apply({ type: 'reset' })
    apply({ type: 'status', status: 'ready' })
  }

  const loadChat = (chat: { sessionId: string }): void => {
    if (disposed) return
    const next = chat.sessionId?.trim()
    if (!next || next === sessionId) return
    reset()
    held = state
    restoring = true
    setSession(next)
    // The view held while this session is read back: the placeholder, from now.
    notify()
    void openStream()
  }

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    clearReplayTimers()
    closeStream()
    for (const [id, done] of runs) (runs.delete(id), done(undefined))
    listeners.clear()
  }

  // ── start ──
  if (sessionId) void openStream()

  const notAvailable = (what: string) => async (): Promise<never> => {
    throw new Error(`${what} is not available for an agent on a server`)
  }

  return {
    getSnapshot: () =>
      (snapshot ??= snapshotOf(
        restoring ? held : state,
        sessionId ?? '',
        answering,
        thinking,
        restoring,
      )),
    subscribe: (listener) => {
      if (disposed) return () => {}
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    // A server agent's configuration is the server's.
    update: () => {},
    dispose,
    get agent() {
      return undefined
    },
    get disposed() {
      return disposed
    },
    run,
    // The server says what it refuses; one chat at a time is followed here.
    runRefusal: () => undefined,
    followHiddenChats: () => () => {},
    // A server's refusal comes as the run's error.
    followRefusals: () => () => {},
    stop,
    stopAll: stop,
    stopChat: (id) => {
      if (id === sessionId) stop()
    },
    stopRemote: () => {},
    send,
    previewPageContext: () => pageContexts.preview(),
    pageContextCollector: () => pageContexts,
    sendRemote: () => false,
    stopSubagent: () => false,
    forgetSkill: async () => false,
    sendUndelivered: () => {
      const texts = state.undelivered
      if (disposed || texts.length === 0 || state.status === 'running') return
      apply({ type: 'undelivered', texts: [], settle: true })
      void run(texts.join('\n\n'))
    },
    discardUndelivered: () => apply({ type: 'undelivered', texts: [], settle: true }),
    reset,
    // The gateway holds the memory of its sessions.
    forgetSession: async () => {},
    // Opens the stream again at once (after the network came back, say).
    reload: () => {
      // Asked for by hand: a refusal is said again.
      denied = undefined
      reopen()
    },
    approve,
    deny,
    answerQuestion,
    setApprovalMode: () => {},
    setThinking: (level) => !disposed && thinking.set(level),
    // Only the snapshot changes: the level is POSTed with the next message, as `setThinking`'s.
    setThinkingLevels: (levels) => {
      if (!disposed) thinking.offer({ thinkingLevels: levels })
    },
    approveAppToolCall: notAvailable('An app’s tool call'),
    // A server agent answers no questions of the page's.
    decide: async () => undefined,
    sampleForApp: notAvailable('An app’s sampling'),
    compact: async () => undefined,
    loadChat,
    // The server's policy decides what asks, and its memory hears of nothing said here.
    askAboutWrites: () => undefined,
    record: () => false,
    showSpoken: () => {},
    // On the view alone: the server's agent is not told how far was heard.
    markHeard: (id, offset) => apply({ type: 'heard', id, offset }),
    getChatLanguage: () => chatLanguageOf(state) ?? 'app',
    // On the view alone, as `markHeard`: the server's agent is not told of it.
    setChatLanguage: (language) => {
      if (disposed || (language !== 'app' && !/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(language)))
        return false
      apply({ type: 'chat-language', lang: language === 'app' ? undefined : language })
      return true
    },
  }
}

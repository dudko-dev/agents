// The swarm gateway's HTTP API (examples/swarm-shared; what `<dd-agent-chat backend>` and the ui
// package's `createRemoteAgentController` speak), served IN the extension host as a fetch-style
// handler - nothing listens on a port. One agent in this process, sessions in memory: a session
// is a conversation (its turns and their events), a turn is one `agent.run`.
//
//   POST /sessions                         { message?, id?, thinking? } -> 201 { sessionId, messageId? }
//   POST /sessions/:id/messages            { text, id?, steer?, thinking? } -> 202 { messageId, steer? }:
//                                          `steer: true` while a turn runs = INTO that turn (its
//                                          RunControl), named on the stream by `messageId`;
//                                          `thinking`: the level the turn runs with (one of
//                                          `TURN_THINKING_LEVELS`, else 400 `invalid_thinking`)
//   POST /sessions/:id/answers/:requestId  { approved, reason? } -> 202: the person's decision on
//                                          a tool call the running turn waits for (an approval);
//                                          404 when nothing waits for that id, 409 when answered
//   POST /sessions/:id/stop                { end? }          -> 202 { stopping: true }
//   GET  /sessions/:id/events              SSE: `id: <turn>:<attempt>:<seq>`,
//                                          `data: {"cursor","turn","event"}`; Last-Event-ID / ?after=
//   GET  /sessions/:id                     -> 200 { sessionId, status, turn, protocolVersion }
//
// Every answer names the protocol version (`agent-protocol-version`, packages/agent-protocol; the
// swarm gateway's `PROTOCOL_VERSION`): the chat refuses a major version it does not know.
//
// A turn is framed by the swarm's markers: `turn.started` (cursor `<turn>:0:0`, `input`,
// `messageIds`) and `turn.ended` (cursor `<turn>:2147483647:0`, `status`: completed | stopped |
// failed, `text`, `usage`, `error`), the agent's events between them (`<turn>:<attempt>:<n>`).
//
// A turn that was stopped or failed stays in the conversation too: what the person asked, and a
// note of what was done before it ended, so that "continue" has something to go on from.

import { actionRecordOf, withActionRecord } from '@dudko.dev/agent'
import { isWriteTool } from './tools/write-tools.ts'
import { TURN_THINKING_LEVELS, turnThinkingOf, type TurnThinking } from './thinking.ts'

/** One turn of a conversation, as the agent's `history` takes it. */
export interface ConversationTurn {
  role: 'user' | 'assistant'
  content: string
}

export interface TurnInput {
  sessionId: string
  /** 1, 2, … within the session. */
  turn: number
  /** The person's messages of this turn, joined. */
  input: string
  /** The conversation before this turn. */
  history: ConversationTurn[]
  signal: AbortSignal
  /** An event of the agent (`AgentEvent`): logged and streamed. */
  emit: (event: { type: string; attempt?: number; [key: string]: unknown }) => void
  /** The page context the last message of the turn came with (unchecked: the runner checks it). */
  context?: unknown
  /**
   * The thinking the turn runs with (`agent.run({ thinking })`): the LATEST of its messages' that
   * asked for one, checked. Absent: none asked - the agent's config decides (the chat's "auto").
   */
  thinking?: TurnThinking
  /**
   * The runner hands the gateway what sends a message INTO this turn (the core's
   * `RunControl.send`): a message posted with `steer: true` while the turn runs goes there. Not
   * called: such a message waits for the next turn, as any.
   */
  setSteer?: (send: SteerSend) => void
  /**
   * Wait for the person's answer to an approval (`POST …/answers/<id>`), until `signal` aborts
   * (the gate's timeout, a stop): then it rejects.
   */
  waitForAnswer: (id: string, signal: AbortSignal) => Promise<ApprovalAnswer>
}

/** Sends a message into a running turn (`RunControl.send`): false when the run takes no more. */
export type SteerSend = (text: string, context?: unknown) => boolean

/** The protocol version this gateway speaks (the swarm gateway's: packages/agent-protocol). */
export const PROTOCOL_VERSION = '1'
export const PROTOCOL_VERSION_HEADER = 'agent-protocol-version'

/** The person's decision on one approval, checked. */
export interface ApprovalAnswer {
  approved: boolean
  reason?: string
}

/** An answer's body → the decision, or `undefined` when it is not one. */
export const approvalAnswerOf = (body: Record<string, unknown>): ApprovalAnswer | undefined => {
  if (typeof body.approved !== 'boolean') return undefined
  for (const k of Object.keys(body)) if (k !== 'approved' && k !== 'reason') return undefined
  if (body.reason !== undefined && (typeof body.reason !== 'string' || body.reason.length > 2000)) {
    return undefined
  }
  return {
    approved: body.approved,
    ...(typeof body.reason === 'string' && body.reason.trim() ? { reason: body.reason } : {}),
  }
}

export interface TurnOutput {
  text: string
  runId?: string
  usage?: unknown
  /** What goes into the history as the assistant's turn (default `text`). */
  historyText?: string
  /** The core's record of the tools the turn called (a turn stopped as it answered keeps it). */
  actionRecord?: string
}

/** Runs one turn (the agent): resolves with the answer, rejects on failure or stop. */
export type TurnRunner = (turn: TurnInput) => Promise<TurnOutput>

export const GATEWAY_LIMITS = {
  /** Sessions kept; past it the oldest idle one is forgotten (its id answers 404). */
  sessions: 32,
  /** Events kept per session; past it the oldest go (a replay starts later). */
  events: 20_000,
  /** Characters of one message. */
  messageChars: 100_000,
  /** Messages waiting for their turn. */
  queue: 16,
  /** Turns kept in the history given to the agent (the agent compacts it further). */
  historyTurns: 40,
  /** Characters kept of what was asked in a turn that did not finish (it may be what failed). */
  unfinishedChars: 20_000,
  /** Changed files named in the note of a turn that did not finish. */
  noteFiles: 20,
  /** Approvals one turn may wait on at once. */
  approvals: 16,
} as const

interface Cursor {
  turn: number
  attempt: number
  seq: number
}
interface Entry {
  cursor: Cursor
  frame: string
}
interface Stream {
  controller: ReadableStreamDefaultController<Uint8Array>
  closed: boolean
}
/** A message steered into the running turn. */
interface Steered {
  id: string
  text: string
}
interface Running {
  controller: AbortController
  turn: number
  steer?: SteerSend | undefined
  /** Sent to the run, waiting for its `message.queued` (which names the control's own id). */
  awaiting: Steered[]
  /** The control's id -> the message. */
  byControl: Map<string, Steered>
  /** Every message sent into the turn, in order, and those its run delivered. */
  sent: Steered[]
  delivered: Set<string>
}
interface Session {
  id: string
  log: Entry[]
  turn: number
  running?: Running | undefined
  queue: { id: string; text: string; context?: unknown; thinking?: TurnThinking }[]
  /** The approvals the running turn waits on, by request id; ids answered in this turn. */
  waiting: Map<string, (answer: ApprovalAnswer) => void>
  answered: Set<string>
  history: ConversationTurn[]
  ended: boolean
  streams: Set<Stream>
  touched: number
}

const LAST_ATTEMPT = 2147483647
const ID = /^[A-Za-z0-9_-]{1,128}$/

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      [PROTOCOL_VERSION_HEADER]: PROTOCOL_VERSION,
    },
  })
const problem = (status: number, code: string, message: string): Response =>
  json(status, { error: { code, message } })

// A message's `thinking` that is not one of the levels: refused, never ignored - the webview is
// not trusted, and a level the gateway let through unchecked would reach the provider's request.
const invalidThinking = (): Response =>
  problem(400, 'invalid_thinking', `"thinking" must be one of ${TURN_THINKING_LEVELS.join(', ')}`)

const cursorText = (c: Cursor): string => `${c.turn}:${c.attempt}:${c.seq}`
const isAfter = (a: Cursor, b: Cursor): boolean =>
  (a.turn - b.turn || a.attempt - b.attempt || a.seq - b.seq) > 0
const parseCursor = (raw: string | null): Cursor | undefined => {
  const m = raw ? /^(\d{1,10}):(\d{1,10}):(\d{1,10})$/.exec(raw.trim()) : null
  return m ? { turn: Number(m[1]), attempt: Number(m[2]), seq: Number(m[3]) } : undefined
}

/**
 * An event as JSON: an `Error` (the core's `error` event carries one) as `{ name, message }`,
 * which the ui package's reducer reads; a value JSON cannot hold (a function, a bigint) dropped.
 */
export const eventJson = (event: unknown): string =>
  JSON.stringify(event, (_key, value: unknown) => {
    if (value instanceof Error) return { name: value.name, message: value.message }
    if (typeof value === 'bigint') return value.toString()
    if (typeof value === 'function' || typeof value === 'symbol') return undefined
    return value
  })

// The core's `message.queued` / `message.delivered` of a message steered into the turn, named by
// the message's id (`messageId`) as the swarm's gateway names them: the chat matches them to what
// it sent. The control names a message with its own id, in the order the sends were made.
const tagSteering = (
  running: Running,
  event: { type: string; [key: string]: unknown },
): { type: string; [key: string]: unknown } => {
  if (event.type === 'message.queued' && typeof event.id === 'string') {
    const m = running.awaiting.shift()
    if (!m) return event
    running.byControl.set(event.id, m)
    return { ...event, messageId: m.id }
  }
  if (event.type === 'message.delivered' && typeof event.id === 'string') {
    const m = running.byControl.get(event.id)
    if (!m) return event
    running.delivered.add(m.id)
    return { ...event, messageId: m.id }
  }
  return event
}

const CHANGES = ['created', 'edited', 'renamed', 'deleted'] as const

/** The file a tool call changed, off a write tool's result (a helper's too). */
const changeOf = (event: { type?: unknown; [key: string]: unknown }): string | undefined => {
  if (event.type === 'subagent.event') {
    return changeOf((event.event ?? {}) as { type?: unknown })
  }
  if (event.type !== 'step.tool-result' || !isWriteTool(String(event.name))) return undefined
  const out = (event.output ?? {}) as Record<string, unknown>
  for (const how of CHANGES) {
    if (typeof out[how] !== 'string') continue
    const to = how === 'renamed' && typeof out.to === 'string' ? ` to ${out.to}` : ''
    // One line each: a file's name is not part of the note's shape.
    return `${how} ${out[how]}${to}`.replace(/[\u0000-\u001f]+/g, ' ')
  }
  return undefined
}

/** What the chat keeps in place of the answer of a turn that was stopped or failed. */
const unfinishedNote = (how: 'stopped' | 'failed', changed: readonly string[]): string => {
  const lines = [
    how === 'stopped'
      ? '(The run was stopped before it answered.)'
      : '(The run failed before it answered.)',
  ]
  if (changed.length) {
    const more = changed.length - GATEWAY_LIMITS.noteFiles
    lines.push(
      `Files changed before that: ${changed.slice(0, GATEWAY_LIMITS.noteFiles).join(', ')}${more > 0 ? `, and ${more} more` : ''}.`,
    )
  }
  return lines.join('\n')
}

const errorText = (err: unknown): string =>
  (err instanceof Error ? err.message : String(err)).slice(0, 2000) || 'the turn failed'

export interface LocalGateway {
  handle: (request: Request) => Promise<Response>
  /** Stop every turn and close every stream. */
  close: () => void
  /** Sessions held (for tests). */
  sessionIds: () => string[]
  /**
   * A saved chat brought back (the chat's list of past chats): a session with that id, its turns
   * as the agent's history and as a transcript the chat replays. No-op when it is held already.
   */
  restore: (
    id: string,
    turns: readonly { input: string; text: string; historyText?: string }[],
  ) => boolean
}

export interface LocalGatewayOptions {
  runTurn: TurnRunner
  /** Makes a session id (default `crypto.randomUUID()`). */
  newId?: () => string
  /** A turn ended, however it did (the chat's history keeps it). */
  onTurnEnded?: (
    sessionId: string,
    turn: { input: string; text: string; historyText?: string },
  ) => void
}

export const createLocalGateway = (options: LocalGatewayOptions): LocalGateway => {
  const sessions = new Map<string, Session>()
  const encoder = new TextEncoder()
  const newId = options.newId ?? (() => crypto.randomUUID())
  let closed = false
  let clock = 0

  const append = (s: Session, cursor: Cursor, event: unknown): void => {
    const id = cursorText(cursor)
    const frame = `id: ${id}\ndata: {"cursor":"${id}","turn":${cursor.turn},"event":${eventJson(event)}}\n\n`
    s.log.push({ cursor, frame })
    if (s.log.length > GATEWAY_LIMITS.events) s.log.splice(0, s.log.length - GATEWAY_LIMITS.events)
    const bytes = encoder.encode(frame)
    for (const st of s.streams) {
      if (st.closed) continue
      try {
        st.controller.enqueue(bytes)
      } catch {
        st.closed = true
        s.streams.delete(st)
      }
    }
  }

  const startNext = (s: Session): void => {
    if (closed || s.running || s.ended || s.queue.length === 0) return
    const messages = s.queue.splice(0)
    const input = messages.map((m) => m.text).join('\n\n')
    const context = messages.at(-1)?.context
    // The person's latest pick wins for the whole turn (the protocol's rule).
    const thinking = [...messages].reverse().find((m) => m.thinking)?.thinking
    s.turn += 1
    const turn = s.turn
    const controller = new AbortController()
    const running: Running = {
      controller,
      turn,
      awaiting: [],
      byControl: new Map(),
      sent: [],
      delivered: new Set(),
    }
    s.running = running
    s.touched = ++clock
    append(
      s,
      { turn, attempt: 0, seq: 0 },
      { type: 'turn.started', turn, input, messageIds: messages.map((m) => m.id) },
    )
    let seq = 0
    const history = s.history.slice(-GATEWAY_LIMITS.historyTurns)
    const changed: string[] = []
    const emit: TurnInput['emit'] = (event) => {
      if (s.running?.turn !== turn) return
      const change = changeOf(event)
      if (change) changed.push(change)
      seq += 1
      // One delivery attempt per turn: this gateway never resumes a turn. An event's own
      // `attempt` is NOT the cursor's - the core's `retry` event carries the retry's number, and
      // taken as the cursor's attempt it put every later event of the turn BEFORE the retry, so
      // the chat (which drops a frame at or before the last it saw) showed none of them: no
      // step, no tool call, no approval card - a turn waiting on a card nobody could see.
      append(s, { turn, attempt: 1, seq }, tagSteering(running, event))
    }
    const waitForAnswer: TurnInput['waitForAnswer'] = (id, signal) =>
      new Promise<ApprovalAnswer>((resolve, reject) => {
        if (s.running?.turn !== turn || !ID.test(id)) return reject(new Error('not waiting'))
        if (signal.aborted) return reject(signal.reason)
        if (s.waiting.size >= GATEWAY_LIMITS.approvals || s.waiting.has(id)) {
          return reject(new Error('too many questions at once'))
        }
        const done = () => {
          s.waiting.delete(id)
          signal.removeEventListener('abort', onAbort)
        }
        const onAbort = () => {
          done()
          reject(signal.reason)
        }
        signal.addEventListener('abort', onAbort, { once: true })
        s.waiting.set(id, (answer) => {
          done()
          resolve(answer)
        })
      })
    const end = (body: Record<string, unknown>) => {
      s.waiting.clear()
      s.answered.clear()
      running.steer = undefined
      const steered = running.sent.filter((m) => running.delivered.has(m.id))
      // What the run did not take: an ordinary message again, first in the queue (order kept) -
      // dropped with the queue when the turn was stopped.
      const left = running.sent.filter((m) => !running.delivered.has(m.id))
      if (body.status !== 'stopped' && left.length) s.queue.unshift(...left)
      append(
        s,
        { turn, attempt: LAST_ATTEMPT, seq: 0 },
        {
          type: 'turn.ended',
          turn,
          ...body,
          ...(steered.length ? { steered: steered.map((m) => m.id) } : {}),
        },
      )
      s.running = undefined
      s.touched = ++clock
      queueMicrotask(() => startNext(s))
    }
    // The turn in the conversation: the agent's history and the host's record of the chat. What
    // the person said into the turn is part of what they asked.
    const keep = (text: string, historyText?: string, max?: number) => {
      const said = running.sent.filter((m) => running.delivered.has(m.id)).map((m) => m.text)
      const asked = [input, ...said].join('\n\n').slice(0, max)
      s.history.push(
        { role: 'user', content: asked },
        { role: 'assistant', content: historyText ?? text },
      )
      try {
        options.onTurnEnded?.(s.id, {
          input: asked,
          text,
          ...(historyText !== undefined ? { historyText } : {}),
        })
      } catch {
        /* keeping the chat must not fail the turn */
      }
    }
    // Stopped or failed. The agent's history also gets `record`, the core's own account of the
    // tools it called.
    const unfinished = (how: 'stopped' | 'failed', record: string | undefined) => {
      const note = unfinishedNote(how, changed)
      const known = record ? withActionRecord(note, record) : undefined
      keep(note, known, GATEWAY_LIMITS.unfinishedChars)
    }
    Promise.resolve()
      .then(() =>
        options.runTurn({
          sessionId: s.id,
          turn,
          input,
          history,
          signal: controller.signal,
          emit,
          waitForAnswer,
          setSteer: (send) => {
            if (s.running === running) running.steer = send
          },
          ...(context !== undefined ? { context } : {}),
          ...(thinking ? { thinking } : {}),
        }),
      )
      .then(
        (out) => {
          if (controller.signal.aborted) {
            // Stopped as it was answering: the answer is not shown, what it did still counts.
            unfinished('stopped', out.actionRecord)
            return end({ status: 'stopped' })
          }
          keep(out.text, out.historyText)
          end({
            status: 'completed',
            text: out.text,
            ...(out.runId ? { runId: out.runId } : {}),
            ...(out.usage !== undefined ? { usage: out.usage } : {}),
          })
        },
        (err: unknown) => {
          const how = controller.signal.aborted ? 'stopped' : 'failed'
          unfinished(how, actionRecordOf(err))
          end(how === 'stopped' ? { status: how } : { status: how, error: errorText(err) })
        },
      )
  }

  const forgetOldest = (): void => {
    if (sessions.size < GATEWAY_LIMITS.sessions) return
    const idle = [...sessions.values()]
      .filter((s) => !s.running)
      .sort((a, b) => a.touched - b.touched)
    const victim = idle[0]
    if (!victim) return
    for (const st of victim.streams) closeStream(st)
    sessions.delete(victim.id)
  }

  const closeStream = (st: Stream): void => {
    if (st.closed) return
    st.closed = true
    try {
      st.controller.close()
    } catch {
      /* closed */
    }
  }

  const enqueue = (
    s: Session,
    text: unknown,
    rawId: unknown,
    context?: unknown,
    thinking?: TurnThinking,
  ): Response | { id: string } => {
    if (s.ended) return problem(409, 'session_ended', 'the session has ended')
    if (typeof text !== 'string' || !text.trim()) {
      return problem(400, 'invalid_message', '"text" must be a non-empty string')
    }
    if (text.length > GATEWAY_LIMITS.messageChars) {
      return problem(413, 'message_too_long', 'the message is too long')
    }
    if (s.queue.length >= GATEWAY_LIMITS.queue) {
      return problem(429, 'queue_full', 'too many messages are waiting')
    }
    const id = typeof rawId === 'string' && ID.test(rawId) ? rawId : newId()
    s.queue.push({
      id,
      text,
      ...(context !== undefined ? { context } : {}),
      ...(thinking ? { thinking } : {}),
    })
    queueMicrotask(() => startNext(s))
    return { id }
  }

  // `steer: true`: into the turn that runs now, when its runner gave a way in (`setSteer`); else
  // (nothing runs, the run takes no more) an ordinary message - `steer: false` says so.
  const steerInto = (
    s: Session,
    body: Record<string, unknown>,
    thinking: TurnThinking | undefined,
  ): Response => {
    const running = s.running
    const text = body.text
    if (!running?.steer || s.ended) {
      const queued = enqueue(s, text, body.id, body.context, thinking)
      return queued instanceof Response ? queued : json(202, { messageId: queued.id, steer: false })
    }
    if (typeof text !== 'string' || !text.trim()) {
      return problem(400, 'invalid_message', '"text" must be a non-empty string')
    }
    if (text.length > GATEWAY_LIMITS.messageChars) {
      return problem(413, 'message_too_long', 'the message is too long')
    }
    if (running.sent.length >= GATEWAY_LIMITS.queue) {
      return problem(429, 'queue_full', 'too many messages are waiting')
    }
    const id = typeof body.id === 'string' && ID.test(body.id) ? body.id : newId()
    if (running.sent.some((m) => m.id === id)) return json(202, { messageId: id, steer: true })
    const message = { id, text }
    // Before the send: a run that reads announces it inside the call.
    running.awaiting.push(message)
    let taken = false
    try {
      taken = running.steer(text, body.context)
    } catch {
      taken = false
    }
    if (!taken) {
      running.awaiting.pop()
      const queued = enqueue(s, text, id, body.context, thinking)
      return queued instanceof Response ? queued : json(202, { messageId: queued.id, steer: false })
    }
    running.sent.push(message)
    return json(202, { messageId: id, steer: true })
  }

  const events = (s: Session, request: Request, url: URL): Response => {
    const from =
      parseCursor(request.headers.get('last-event-id')) ??
      parseCursor(url.searchParams.get('after'))
    let stream: Stream | undefined
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        stream = { controller, closed: false }
        s.streams.add(stream)
        controller.enqueue(encoder.encode('retry: 1000\n\n'))
        for (const entry of s.log) {
          if (!from || isAfter(entry.cursor, from)) controller.enqueue(encoder.encode(entry.frame))
        }
      },
      cancel: () => {
        if (!stream) return
        stream.closed = true
        s.streams.delete(stream)
      },
    })
    request.signal.addEventListener('abort', () => {
      if (!stream) return
      closeStream(stream)
      s.streams.delete(stream)
    })
    return new Response(body, {
      status: 200,
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        [PROTOCOL_VERSION_HEADER]: PROTOCOL_VERSION,
      },
    })
  }

  const newSession = (id: string): Session => ({
    id,
    log: [],
    turn: 0,
    queue: [],
    history: [],
    waiting: new Map(),
    answered: new Set(),
    ended: false,
    streams: new Set(),
    touched: ++clock,
  })

  const restore: LocalGateway['restore'] = (id, turns) => {
    if (closed || !ID.test(id) || sessions.has(id)) return false
    forgetOldest()
    const s = newSession(id)
    for (const t of turns) {
      s.turn += 1
      append(
        s,
        { turn: s.turn, attempt: 0, seq: 0 },
        { type: 'turn.started', turn: s.turn, input: t.input, messageIds: [] },
      )
      append(
        s,
        { turn: s.turn, attempt: LAST_ATTEMPT, seq: 0 },
        { type: 'turn.ended', turn: s.turn, status: 'completed', text: t.text },
      )
      s.history.push(
        { role: 'user', content: t.input },
        { role: 'assistant', content: t.historyText ?? t.text },
      )
    }
    sessions.set(id, s)
    return true
  }

  const route = async (request: Request): Promise<Response> => {
    if (closed) return problem(503, 'closed', 'the agent is shutting down')
    const url = new URL(request.url)
    const path = url.pathname
    let body: Record<string, unknown> = {}
    if (request.method === 'POST') {
      const text = await request.text()
      if (text) {
        try {
          const parsed = JSON.parse(text) as unknown
          if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
            body = parsed as Record<string, unknown>
          } else return problem(400, 'invalid_json', 'the body is not a JSON object')
        } catch {
          return problem(400, 'invalid_json', 'the body is not JSON')
        }
      }
    } else if (request.method !== 'GET') {
      return problem(405, 'method_not_allowed', 'GET or POST')
    }

    if (request.method === 'POST' && path === '/sessions') {
      const asked = turnThinkingOf(body)
      if (!asked) return invalidThinking()
      forgetOldest()
      const id = newId()
      const s = newSession(id)
      sessions.set(id, s)
      if (body.message !== undefined) {
        const queued = enqueue(s, body.message, body.id, body.context, asked.thinking)
        if (queued instanceof Response) {
          sessions.delete(id)
          return queued
        }
        return json(201, { sessionId: id, messageId: queued.id })
      }
      return json(201, { sessionId: id })
    }
    const m = /^\/sessions\/([^/]+)(?:\/(messages|stop|events|answers)(?:\/([^/]+))?)?$/.exec(path)
    const s = m ? sessions.get(decodeURIComponent(m[1]!)) : undefined
    if (!m || !s) return problem(404, 'not_found', 'no such session')
    const what = m[2]
    if (request.method === 'POST' && what === 'messages' && !m[3]) {
      if (body.steer !== undefined && typeof body.steer !== 'boolean') {
        return problem(400, 'invalid_steer', '"steer" must be a boolean')
      }
      // A steered message's thinking does not change the turn that runs (the protocol's rule);
      // when it becomes a turn of its own, it is that turn's.
      const asked = turnThinkingOf(body)
      if (!asked) return invalidThinking()
      if (body.steer === true) return steerInto(s, body, asked.thinking)
      const queued = enqueue(s, body.text, body.id, body.context, asked.thinking)
      return queued instanceof Response ? queued : json(202, { messageId: queued.id })
    }
    if (request.method === 'POST' && what === 'answers' && m[3]) {
      const id = decodeURIComponent(m[3])
      if (s.answered.has(id)) return problem(409, 'answered', 'already answered')
      const waiter = s.waiting.get(id)
      if (!waiter) return problem(404, 'not_found', 'nothing waits for that answer')
      const answer = approvalAnswerOf(body)
      if (!answer) {
        return problem(
          400,
          'invalid_answer',
          'an answer is { "approved": true | false, "reason"?: "..." }',
        )
      }
      s.answered.add(id)
      waiter(answer)
      return json(202, { accepted: true })
    }
    if (request.method === 'POST' && what === 'stop' && !m[3]) {
      s.queue = []
      s.running?.controller.abort(new Error('stopped by the user'))
      if (body.end === true) s.ended = true
      return json(202, { stopping: true })
    }
    if (request.method === 'GET' && what === 'events' && !m[3]) return events(s, request, url)
    if (request.method === 'GET' && what === undefined) {
      return json(200, {
        sessionId: s.id,
        status: s.running ? 'running' : 'idle',
        turn: s.turn,
        protocolVersion: PROTOCOL_VERSION,
      })
    }
    return problem(404, 'not_found', 'no such route')
  }

  return {
    handle: (request) => route(request).catch(() => problem(500, 'internal', 'the request failed')),
    close: () => {
      closed = true
      for (const s of sessions.values()) {
        s.queue = []
        s.running?.controller.abort(new Error('the agent is shutting down'))
        for (const st of s.streams) closeStream(st)
        s.streams.clear()
      }
    },
    sessionIds: () => [...sessions.keys()],
    restore,
  }
}

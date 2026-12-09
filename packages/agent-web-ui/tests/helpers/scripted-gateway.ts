// A small scripted stand-in for the swarm's gateway (examples/swarm-shared's HTTP API) as a
// fetch-style handler: `POST /sessions`, `POST /sessions/:id/messages`, `POST
// /sessions/:id/answers/:requestId`, `POST /sessions/:id/stop`, `GET /sessions/:id/events` (SSE,
// `Last-Event-ID` / `?after=`), with the same frames (`id: <turn>:<attempt>:<seq>`, `data:
// {"cursor","turn","event"}`) and error bodies. No model: a test pushes events itself (`push`), or
// `script: true` plays a turn per message (below). Counted: every request, every open stream.
// Used by `tests/remote-controller.test.ts` (as `fetch`) and by the element's browser test
// (`packages/agent-web-element/e2e`, behind `node:http`) - keep its exports.
//
// `script: true` - a turn per message, by its text:
//   contains "approve"  the turn parks on a tool call's approval (`delete_order`, item
//                       `q-<turn>`); the answer resumes it as attempt 2: the step again, the
//                       request again (as the real gateway's resumed run asks it again), the
//                       call (or its refusal), the answer, `turn.ended`
//   contains "colour"   the turn parks on the model's question (`ask_user`, item `ask-<turn>`, a
//                       `tool` item); the answer `{ output: { choice: [label] } }` resumes it:
//                       `user.question-answered`, the answer "You chose <label>."
//   contains "wait"     the turn starts a step and waits for a message steered into it
//                       (`steer: true`): `message.queued` / `message.delivered` naming it
//                       (`messageId`), then the answer "Noted: <its text>", `turn.ended` with
//                       `steered`
//   contains "slow"     the turn starts a step and waits for a stop
//   contains "open"     a step calls the tool `open_site_page` ({ path: '/studio/' }), whose
//                       result is `{ url: 'https://agent.dudko.dev/studio/' }`, then the answer
//   anything else       an answer streamed in three deltas: "You said: <text>"
//
// A message with `steer: true` while a turn runs goes INTO it (`message.queued` with `messageId`
// at once; delivered by a "wait" turn, dropped by a stop); `steer: 'refuse'` in the options answers
// it 400 `steer_not_allowed` (a gateway that takes none). Every answer names the protocol version
// (`agent-protocol-version`, `protocolVersion` in the options: default '1', null for none).

export interface GatewayCursor {
  turn: number
  attempt: number
  seq: number
}

export interface GatewayRequest {
  method: string
  path: string
  body: unknown
  headers: Record<string, string>
}

interface Session {
  id: string
  log: { cursor: GatewayCursor; json: string }[]
  turn: number
  running: boolean
  queue: { id: string; text: string }[]
  parked?: {
    requestId: string
    turn: number
    text: string
    answered: boolean
    kind: 'approval' | 'question'
  }
  ended: boolean
  // Messages steered into the running turn, not delivered yet.
  steering?: { id: string; text: string }[]
}

interface Stream {
  session: string
  controller: ReadableStreamDefaultController<Uint8Array>
  closed: boolean
}

const cursorText = (c: GatewayCursor): string => `${c.turn}:${c.attempt}:${c.seq}`
const after = (a: GatewayCursor, b: GatewayCursor): boolean =>
  (a.turn - b.turn || a.attempt - b.attempt || a.seq - b.seq) > 0
const parseCursor = (raw: string | null): GatewayCursor | undefined => {
  const m = raw ? /^(\d+):(\d+):(\d+)$/.exec(raw.trim()) : null
  return m ? { turn: Number(m[1]), attempt: Number(m[2]), seq: Number(m[3]) } : undefined
}

const json = (status: number, body: unknown, extra: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...extra },
  })
const problem = (status: number, code: string, message: string): Response =>
  json(status, { error: { code, message } })

const STEP = { id: 's1', description: 'Look the order up' }
const usage = { inputTokens: 10, outputTokens: 5, totalTokens: 15 }

export interface ScriptedGatewayOptions {
  /** Play a turn per message (see the header). */
  script?: boolean
  /** Answer every request but these with 401 unless it carries this `authorization`. */
  token?: string
  /** CORS: the origin allowed (the gateway's `CORS_ORIGINS`). */
  corsOrigin?: string
  /** `'refuse'`: a message with `steer: true` is answered 400 `steer_not_allowed`. */
  steer?: 'refuse'
  /** The version every answer names (default '1'); null: none (a gateway before the header). */
  protocolVersion?: string | null
}

export const createScriptedGateway = (opts: ScriptedGatewayOptions = {}) => {
  const sessions = new Map<string, Session>()
  const streams = new Set<Stream>()
  const requests: GatewayRequest[] = []
  const encoder = new TextEncoder()
  let made = 0

  const frame = (entry: { cursor: GatewayCursor; json: string }): Uint8Array => {
    const id = cursorText(entry.cursor)
    return encoder.encode(
      `id: ${id}\ndata: {"cursor":"${id}","turn":${entry.cursor.turn},"event":${entry.json}}\n\n`,
    )
  }

  /** Append an event to a session's log and send it to its open streams. */
  const push = (sessionId: string, cursor: GatewayCursor, event: Record<string, unknown>): void => {
    const s = sessions.get(sessionId)
    if (!s) throw new Error(`no session ${sessionId}`)
    const entry = { cursor, json: JSON.stringify(event) }
    s.log.push(entry)
    for (const st of streams) {
      if (st.session !== sessionId || st.closed) continue
      try {
        st.controller.enqueue(frame(entry))
      } catch {
        st.closed = true
      }
    }
  }

  /** Cut every open stream (an error the reader sees, as a dropped connection). */
  const dropStreams = (): void => {
    for (const st of streams) {
      if (st.closed) continue
      st.closed = true
      try {
        st.controller.error(new Error('connection reset'))
      } catch {
        /* closed */
      }
    }
    streams.clear()
  }

  // ── the script ──
  const seqs = new Map<string, number>()
  const emit = (s: Session, turn: number, attempt: number, event: Record<string, unknown>) => {
    const key = `${s.id}/${turn}/${attempt}`
    const seq = (seqs.get(key) ?? 0) + 1
    seqs.set(key, seq)
    push(s.id, { turn, attempt, seq }, { ...event, runId: `run-${turn}`, attempt, seq })
  }
  const marker = (s: Session, turn: number, kind: 'started' | 'ended', body: object) =>
    push(
      s.id,
      { turn, attempt: kind === 'started' ? 0 : 2147483647, seq: 0 },
      { ...body, type: `turn.${kind}`, turn },
    )

  const startNext = (s: Session): void => {
    if (s.running || s.ended || s.queue.length === 0) return
    const messages = s.queue.splice(0)
    const text = messages.map((m) => m.text).join('\n\n')
    s.turn += 1
    s.running = true
    const turn = s.turn
    marker(s, turn, 'started', { input: text, messageIds: messages.map((m) => m.id) })
    if (/approve/i.test(text)) {
      emit(s, turn, 1, { type: 'step.start', step: STEP, index: 1, total: 1 })
      emit(s, turn, 1, { type: 'step.text-delta', step: STEP, delta: 'Checking the order. ' })
      const requestId = `q-${turn}`
      emit(s, turn, 1, {
        type: 'tool.approval-requested',
        id: requestId,
        name: 'delete_order',
        input: { order: 42 },
        readOnly: false,
        step: STEP,
      })
      emit(s, turn, 1, {
        type: 'tool.approval-resolved',
        id: requestId,
        name: 'delete_order',
        approved: false,
        reason: 'parked',
        automatic: false,
        parked: true,
      })
      emit(s, turn, 1, { type: 'run.parked', items: [{ id: requestId, kind: 'approval' }], at: 1 })
      s.parked = { requestId, turn, text, answered: false, kind: 'approval' }
      return
    }
    if (/colour/i.test(text)) {
      emit(s, turn, 1, { type: 'step.start', step: STEP, index: 1, total: 1 })
      const requestId = `ask-${turn}`
      const question = {
        question: 'Which colour?',
        options: [{ label: 'Red' }, { label: 'Blue' }],
      }
      emit(s, turn, 1, { type: 'step.tool-call', step: STEP, name: 'ask_user', input: question })
      emit(s, turn, 1, {
        type: 'user.question-asked',
        id: requestId,
        ...question,
        multiple: false,
        allowOther: false,
        step: STEP,
      })
      emit(s, turn, 1, {
        type: 'run.parked',
        items: [{ id: requestId, kind: 'tool', toolName: 'ask_user', input: question }],
        at: 1,
      })
      s.parked = { requestId, turn, text, answered: false, kind: 'question' }
      return
    }
    if (/wait/i.test(text)) {
      emit(s, turn, 1, { type: 'step.start', step: STEP, index: 1, total: 1 })
      s.steering = []
      return
    }
    if (/slow/i.test(text)) {
      emit(s, turn, 1, { type: 'step.start', step: STEP, index: 1, total: 1 })
      return
    }
    if (/open/i.test(text)) {
      const input = { path: '/studio/' }
      emit(s, turn, 1, { type: 'step.start', step: STEP, index: 1, total: 1 })
      emit(s, turn, 1, { type: 'step.tool-call', step: STEP, name: 'open_site_page', input })
      emit(s, turn, 1, {
        type: 'step.tool-result',
        step: STEP,
        name: 'open_site_page',
        output: { url: 'https://agent.dudko.dev/studio/' },
        ok: true,
      })
    }
    const answer = `You said: ${text}`
    const third = Math.ceil(answer.length / 3)
    for (let i = 0; i < answer.length; i += third) {
      emit(s, turn, 1, { type: 'final.text-delta', delta: answer.slice(i, i + third) })
    }
    emit(s, turn, 1, { type: 'final', text: answer })
    emit(s, turn, 1, { type: 'usage', phase: 'synthesize', usage })
    finish(s, turn, { status: 'completed', text: answer, usage })
  }
  const finish = (s: Session, turn: number, body: Record<string, unknown>): void => {
    marker(s, turn, 'ended', { runId: `run-${turn}`, ...body })
    s.running = false
    s.parked = undefined
    s.steering = undefined
    queueMicrotask(() => startNext(s))
  }
  const resumeQuestion = (s: Session, choice: string): void => {
    const p = s.parked
    if (!p) return
    const turn = p.turn
    emit(s, turn, 2, { type: 'step.start', step: STEP, index: 1, total: 1 })
    emit(s, turn, 2, {
      type: 'user.question-answered',
      id: p.requestId,
      action: 'choice',
      automatic: false,
      choice: [choice],
    })
    const answer = `You chose ${choice}.`
    emit(s, turn, 2, { type: 'final', text: answer })
    finish(s, turn, { status: 'completed', text: answer, usage })
  }
  const resume = (s: Session, approved: boolean, reason?: string): void => {
    const p = s.parked
    if (!p) return
    const turn = p.turn
    emit(s, turn, 2, { type: 'step.start', step: STEP, index: 1, total: 1 })
    emit(s, turn, 2, { type: 'step.text-delta', step: STEP, delta: 'Checking the order. ' })
    // The resumed run replays the call up to its answer: it asks the same request again.
    emit(s, turn, 2, {
      type: 'tool.approval-requested',
      id: p.requestId,
      name: 'delete_order',
      input: { order: 42 },
      readOnly: false,
      step: STEP,
    })
    emit(s, turn, 2, {
      type: 'tool.approval-resolved',
      id: p.requestId,
      name: 'delete_order',
      approved,
      ...(reason ? { reason } : {}),
      automatic: false,
    })
    if (approved) {
      emit(s, turn, 2, {
        type: 'step.tool-call',
        step: STEP,
        name: 'delete_order',
        input: { order: 42 },
      })
      emit(s, turn, 2, {
        type: 'step.tool-result',
        step: STEP,
        name: 'delete_order',
        output: 'deleted',
        ok: true,
      })
    }
    const answer = approved ? 'Order 42 is deleted.' : 'I did not delete the order.'
    emit(s, turn, 2, { type: 'final', text: answer })
    finish(s, turn, { status: 'completed', text: answer, usage })
  }

  // ── the routes ──
  const handle = async (request: Request): Promise<Response> => {
    const url = new URL(request.url)
    const path = url.pathname.replace(/^.*?(?=\/sessions)/, '')
    let body: unknown
    if (request.method === 'POST') {
      const text = await request.text()
      try {
        body = text ? JSON.parse(text) : undefined
      } catch {
        return problem(400, 'invalid_json', 'the body is not JSON')
      }
    }
    const headers: Record<string, string> = {}
    request.headers.forEach((v, k) => (headers[k] = v))
    requests.push({ method: request.method, path, body, headers })
    const cors: Record<string, string> = opts.corsOrigin
      ? { 'access-control-allow-origin': opts.corsOrigin }
      : {}
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          ...cors,
          'access-control-allow-methods': 'GET, POST, OPTIONS',
          'access-control-allow-headers': 'authorization, content-type, last-event-id',
        },
      })
    }
    const version = opts.protocolVersion === undefined ? '1' : opts.protocolVersion
    const withCors = async (res: Response | Promise<Response>): Promise<Response> => {
      const r = await res
      for (const [k, v] of Object.entries(cors)) r.headers.set(k, v)
      if (version !== null) r.headers.set('agent-protocol-version', version)
      return r
    }
    if (opts.token && headers.authorization !== `Bearer ${opts.token}`) {
      return withCors(problem(401, 'unauthorized', 'a valid bearer token is required'))
    }
    return withCors(route(request, url, path, body))
  }

  const route = (request: Request, url: URL, path: string, body: unknown): Response => {
    const b = (body ?? {}) as Record<string, unknown>
    if (request.method === 'POST' && path === '/sessions') {
      made += 1
      const id = `session-${made}`
      const s: Session = { id, log: [], turn: 0, running: false, queue: [], ended: false }
      sessions.set(id, s)
      const first = typeof b.message === 'string' ? b.message : undefined
      const messageId = typeof b.id === 'string' ? b.id : `m-${made}`
      if (first !== undefined && opts.script) {
        s.queue.push({ id: messageId, text: first })
        queueMicrotask(() => startNext(s))
      }
      return json(201, { sessionId: id, ...(first ? { messageId } : {}) })
    }
    const m = /^\/sessions\/([^/]+)(\/[^/]+)?(?:\/([^/]+))?$/.exec(path)
    const s = m ? sessions.get(decodeURIComponent(m[1]!)) : undefined
    if (!m || !s) return problem(404, 'not_found', 'no such session')
    const what = m[2]
    if (request.method === 'POST' && what === '/messages') {
      if (s.ended) return problem(409, 'session_ended', 'the session has ended')
      if (typeof b.text !== 'string' || !b.text.trim()) {
        return problem(400, 'invalid_message', '"text" must be a non-empty string')
      }
      const id = typeof b.id === 'string' ? b.id : `m-${Date.now()}`
      if (b.steer === true) {
        if (opts.steer === 'refuse') {
          return problem(
            400,
            'steer_not_allowed',
            'this gateway does not take messages into a running turn',
          )
        }
        if (s.running && !s.parked) {
          const turn = s.turn
          const text = b.text
          emit(s, turn, 1, { type: 'message.queued', id: `ctl-${id}`, messageId: id, text })
          if (s.steering) {
            // A "wait" turn takes it at once, and answers.
            emit(s, turn, 1, {
              type: 'message.delivered',
              id: `ctl-${id}`,
              messageId: id,
              text,
              at: 'round',
            })
            const answer = `Noted: ${text}`
            emit(s, turn, 1, { type: 'final', text: answer })
            queueMicrotask(() =>
              finish(s, turn, { status: 'completed', text: answer, usage, steered: [id] }),
            )
          }
          return json(202, { messageId: id, steer: true })
        }
        if (opts.script) {
          s.queue.push({ id, text: b.text })
          queueMicrotask(() => startNext(s))
        }
        return json(202, { messageId: id, steer: false })
      }
      if (opts.script) {
        s.queue.push({ id, text: b.text })
        queueMicrotask(() => startNext(s))
      }
      return json(202, { messageId: id })
    }
    if (request.method === 'POST' && what === '/answers' && m[3]) {
      const requestId = decodeURIComponent(m[3])
      const p = s.parked
      if (!p || p.requestId !== requestId) return problem(404, 'not_found', 'nothing waits')
      if (p.answered) return problem(409, 'already_answered', 'answered already')
      if (p.kind === 'question') {
        const choice = (b.output as { choice?: unknown } | undefined)?.choice
        if (
          Object.keys(b).length !== 1 ||
          !Array.isArray(choice) ||
          typeof choice[0] !== 'string'
        ) {
          return problem(400, 'invalid_answer', 'a question is answered { output: { choice } }')
        }
        p.answered = true
        queueMicrotask(() => resumeQuestion(s, choice[0] as string))
        return json(202, { requestId, kind: 'tool' })
      }
      if (typeof b.approved !== 'boolean' || 'remember' in b) {
        return problem(400, 'invalid_answer', 'an approval is { approved, reason? }')
      }
      p.answered = true
      queueMicrotask(() =>
        resume(s, b.approved as boolean, typeof b.reason === 'string' ? b.reason : undefined),
      )
      return json(202, { requestId, kind: 'approval' })
    }
    if (request.method === 'POST' && what === '/stop') {
      s.queue = []
      if (s.running) {
        const turn = s.turn
        queueMicrotask(() => finish(s, turn, { status: 'stopped' }))
      }
      if (b.end === true) s.ended = true
      return json(202, { stopping: true })
    }
    if (request.method === 'GET' && what === '/events') {
      const from =
        parseCursor(request.headers.get('last-event-id')) ??
        parseCursor(url.searchParams.get('after'))
      let stream: Stream | undefined
      const body = new ReadableStream<Uint8Array>({
        start: (controller) => {
          stream = { session: s.id, controller, closed: false }
          streams.add(stream)
          controller.enqueue(encoder.encode('retry: 0\n\n'))
          for (const entry of s.log) {
            if (!from || after(entry.cursor, from)) controller.enqueue(frame(entry))
          }
        },
        cancel: () => {
          if (stream) {
            stream.closed = true
            streams.delete(stream)
          }
        },
      })
      request.signal?.addEventListener('abort', () => {
        if (stream) {
          stream.closed = true
          streams.delete(stream)
        }
      })
      return new Response(body, {
        status: 200,
        headers: {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-store',
        },
      })
    }
    if (request.method === 'GET' && what === undefined) {
      return json(200, { sessionId: s.id, status: s.running ? 'running' : 'idle', turn: s.turn })
    }
    return problem(404, 'not_found', 'no such route')
  }

  return {
    handle,
    /** `fetch` over the handler (for a controller in Node). */
    fetch: ((input: RequestInfo | URL, init?: RequestInit) =>
      handle(new Request(input, init))) as typeof fetch,
    push,
    dropStreams,
    requests,
    sessions,
    /** Streams open right now. */
    openStreams: (): number => [...streams].filter((s) => !s.closed).length,
    /** Start a session without a message (for a test that pushes its own events). */
    createSession: (): string => {
      made += 1
      const id = `session-${made}`
      sessions.set(id, { id, log: [], turn: 0, running: false, queue: [], ended: false })
      return id
    },
  }
}

export type ScriptedGateway = ReturnType<typeof createScriptedGateway>

// The conformance runner's engine: plays a scenario (conformance/scenarios/*.json) against ANY
// gateway - a base URL and a `fetch` - while it serves the scenario's model rules on the scripted
// model the gateway's agent calls. It records every HTTP answer and every frame of the event
// stream, checks each step's expectations, the stream's cursor semantics (no frame twice, a
// reconnect resumes strictly after its cursor, a replay from the start is the same stream), and
// the scenario's expected events in order. A port in another language can read the same files
// and do the same; this one is the reference.
import { mismatch, pick, resolveVars, type Vars } from './matchers.ts'
import type { IModelScript, IScriptedModel } from './scripted-model.ts'
import { compareCursors, createSseParser, parseCursor, type ISseFrame } from './sse.ts'
import { trimSlashes } from './trim-slashes.ts'

export const PROTOCOL_VERSION = '1'
// The header every answer of a gateway names its protocol version in.
export const PROTOCOL_VERSION_HEADER = 'agent-protocol-version'

// What is wrong with an answer's protocol version (undefined: it names this one's major).
export const protocolVersionProblem = (headers: Record<string, string>): string | undefined => {
  const named = headers[PROTOCOL_VERSION_HEADER]
  if (named === undefined) return `no ${PROTOCOL_VERSION_HEADER} header`
  const major = /^(\d+)(?:\.\d+)*$/.exec(named.trim())?.[1]
  return major === PROTOCOL_VERSION
    ? undefined
    : `${PROTOCOL_VERSION_HEADER}: ${JSON.stringify(named)}, expected ${PROTOCOL_VERSION} (or ${PROTOCOL_VERSION}.x)`
}

export interface IHttpExpect {
  status?: number | number[]
  body?: unknown
}

export type ScenarioStep =
  | {
      do: 'create'
      message?: { text: string; id?: string; thinking?: string }
      body?: unknown
      expect?: IHttpExpect
    }
  | {
      do: 'message'
      text: string
      id?: string
      steer?: boolean
      thinking?: string
      expect?: IHttpExpect
    }
  | { do: 'answer'; requestId: unknown; body: unknown; expect?: IHttpExpect }
  | { do: 'stop'; body?: unknown; expect?: IHttpExpect }
  | { do: 'get'; path: string; expect?: IHttpExpect; capture?: Record<string, string> }
  // GET `path` again until its JSON body matches `until` (a state the stream cannot show: the
  // session parked, its items recorded where the answer route looks).
  | { do: 'poll'; path: string; until: unknown; status?: number; timeoutMs?: number }
  | {
      do: 'request'
      method: string
      path: string
      headers?: Record<string, string>
      body?: unknown
      raw?: string
      expect?: IHttpExpect
    }
  | {
      do: 'waitFor'
      event: unknown
      capture?: Record<string, string>
      timeoutMs?: number
    }
  | { do: 'waitForModel'; requests: number; timeoutMs?: number }
  | { do: 'releaseModel' }
  | { do: 'disconnect' }
  | { do: 'reconnect'; using: 'last-event-id' | 'after' }

export interface IScenario {
  protocolVersion: string
  name: string
  description: string
  model: IModelScript
  // Open the session's event stream right after `create` (default true).
  stream?: boolean
  steps: ScenarioStep[]
  expect?: {
    // In this order on the stream (other events may come between them).
    events?: unknown[]
    // None of these may be on the stream.
    absent?: unknown[]
  }
}

export interface IHttpRecord {
  step: number
  method: string
  path: string
  status: number
  contentType: string
  headers: Record<string, string>
  // The JSON body (undefined for an empty one or an event stream).
  body?: unknown
  stream?: boolean
}

export interface IStreamFrame {
  id?: string
  data: string
  event?: Record<string, unknown>
}

export interface IScenarioResult {
  name: string
  ok: boolean
  failures: string[]
  sessionId?: string
  http: IHttpRecord[]
  // The frames the client read live (across a reconnect), in order.
  frames: IStreamFrame[]
  // The frames a replay from the start served.
  replay: IStreamFrame[]
}

export interface IValidators {
  // Problems with one HTTP answer against the OpenAPI document (none: conforms).
  response?: (record: IHttpRecord) => string[]
  // Problems with one frame's data against events.schema.json.
  frame?: (data: unknown) => string[]
}

export interface IRunOptions {
  gateway: string
  model: IScriptedModel
  fetch?: (input: string, init?: RequestInit) => Promise<Response>
  // Every request carries these (a bearer token).
  headers?: Record<string, string>
  validators?: IValidators
  // A wait's bound (default 20 s).
  timeoutMs?: number
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

class StepFailure extends Error {}

interface IStreamHandle {
  close: () => void
  done: Promise<void>
}

export const runScenario = async (
  scenario: IScenario,
  o: IRunOptions,
): Promise<IScenarioResult> => {
  const doFetch = o.fetch ?? ((input, init) => fetch(input, init))
  const base = trimSlashes(o.gateway)
  const timeoutMs = o.timeoutMs ?? 20_000
  const failures: string[] = []
  const http: IHttpRecord[] = []
  const frames: IStreamFrame[] = []
  const vars: Vars = {}
  let sessionId: string | undefined
  let stepIndex = -1
  let mark = 0
  let live: IStreamHandle | undefined
  let lastId: string | undefined
  let reconnectFloor: string | undefined
  let newFrame: (() => void)[] = []
  const seen = new Set<string>()

  if (scenario.protocolVersion !== PROTOCOL_VERSION) {
    return {
      name: scenario.name,
      ok: false,
      failures: [
        `protocolVersion ${scenario.protocolVersion}: this runner speaks ${PROTOCOL_VERSION}`,
      ],
      http,
      frames,
      replay: [],
    }
  }
  o.model.use(scenario.model)

  const fail = (why: string): never => {
    throw new StepFailure(why)
  }
  const fill = (path: string): string =>
    path.replace(/\{(\w+)\}/g, (_m, name: string) => {
      const v = name === 'sessionId' ? sessionId : vars[name]
      if (v === undefined) fail(`${path}: nothing for {${name}}`)
      return encodeURIComponent(String(v))
    })

  const parseFrame = (f: ISseFrame): IStreamFrame => {
    let event: Record<string, unknown> | undefined
    try {
      const data = JSON.parse(f.data) as unknown
      for (const p of o.validators?.frame?.(data) ?? []) failures.push(`frame ${f.id}: ${p}`)
      const e = (data as { event?: unknown })?.event
      if (e && typeof e === 'object') event = e as Record<string, unknown>
    } catch {
      failures.push(`frame ${f.id ?? '(no id)'}: its data is not JSON`)
    }
    return {
      ...(f.id !== undefined ? { id: f.id } : {}),
      data: f.data,
      ...(event ? { event } : {}),
    }
  }

  const call = async (
    method: string,
    path: string,
    init: { body?: unknown; raw?: string; headers?: Record<string, string> } = {},
    expect?: IHttpExpect,
  ): Promise<IHttpRecord> => {
    const headers: Record<string, string> = { ...o.headers, ...init.headers }
    let body: string | undefined
    if (init.raw !== undefined) body = init.raw
    else if (init.body !== undefined) {
      body = JSON.stringify(resolveVars(init.body, vars))
      headers['content-type'] ??= 'application/json'
    }
    const res = await doFetch(`${base}${path}`, {
      method,
      headers,
      ...(body !== undefined ? { body } : {}),
    })
    const contentType = res.headers.get('content-type') ?? ''
    const text = await res.text()
    let json: unknown
    if (text && contentType.includes('application/json')) {
      try {
        json = JSON.parse(text)
      } catch {
        failures.push(`${method} ${path}: the body is not JSON`)
      }
    }
    const kept: Record<string, string> = {}
    res.headers.forEach((v, k) => {
      kept[k] = v
    })
    const record: IHttpRecord = {
      step: stepIndex,
      method,
      path,
      status: res.status,
      contentType,
      headers: kept,
      ...(json !== undefined ? { body: json } : {}),
    }
    http.push(record)
    for (const p of o.validators?.response?.(record) ?? []) failures.push(`${method} ${path}: ${p}`)
    const version = protocolVersionProblem(kept)
    if (version) failures.push(`${method} ${path}: ${version}`)
    if (expect?.status !== undefined) {
      const want = Array.isArray(expect.status) ? expect.status : [expect.status]
      if (!want.includes(res.status)) {
        fail(`${method} ${path}: status ${res.status} (${text.slice(0, 200)}), expected ${want}`)
      }
    }
    if (expect?.body !== undefined) {
      const why = mismatch(json, expect.body, vars)
      if (why) fail(`${method} ${path}: body ${why}`)
    }
    return record
  }

  // An event stream: frames pushed to `sink` as they come. Resolves `done` when it ends.
  const openStream = async (
    query: { lastEventId?: string; after?: string },
    sink: (frame: IStreamFrame) => void,
  ): Promise<IStreamHandle> => {
    const ac = new AbortController()
    const path = `/sessions/${encodeURIComponent(sessionId!)}/events${
      query.after ? `?after=${encodeURIComponent(query.after)}` : ''
    }`
    const res = await doFetch(`${base}${path}`, {
      method: 'GET',
      headers: {
        ...o.headers,
        accept: 'text/event-stream',
        ...(query.lastEventId ? { 'last-event-id': query.lastEventId } : {}),
      },
      signal: ac.signal,
    })
    const contentType = res.headers.get('content-type') ?? ''
    const kept: Record<string, string> = {}
    res.headers.forEach((v, k) => {
      kept[k] = v
    })
    const record: IHttpRecord = {
      step: stepIndex,
      method: 'GET',
      path,
      status: res.status,
      contentType,
      headers: kept,
      stream: true,
    }
    if (!res.ok) {
      try {
        record.body = JSON.parse(await res.text())
      } catch {
        // not JSON
      }
    }
    http.push(record)
    for (const p of o.validators?.response?.(record) ?? []) failures.push(`GET ${path}: ${p}`)
    const version = protocolVersionProblem(kept)
    if (version) failures.push(`GET ${path}: ${version}`)
    if (res.status !== 200 || !contentType.startsWith('text/event-stream') || !res.body) {
      fail(`GET ${path}: status ${res.status} ${contentType}, expected 200 text/event-stream`)
    }
    const reader = res.body!.getReader()
    const decoder = new TextDecoder()
    const parser = createSseParser((f) => sink(parseFrame(f)))
    const done = (async () => {
      try {
        for (;;) {
          const { done: end, value } = await reader.read()
          if (end) break
          parser.push(decoder.decode(value, { stream: true }))
        }
      } catch {
        // closed by us, or the server went away
      }
    })()
    return {
      close: () => {
        ac.abort()
        void reader.cancel().catch(() => {})
      },
      done,
    }
  }

  const onLive = (frame: IStreamFrame): void => {
    if (frame.id !== undefined) {
      if (seen.has(frame.id)) failures.push(`the stream served ${frame.id} twice`)
      seen.add(frame.id)
      const at = parseCursor(frame.id)
      if (!at) failures.push(`frame id ${frame.id} is not a cursor <turn>:<attempt>:<seq>`)
      if (at && reconnectFloor) {
        const floor = parseCursor(reconnectFloor)!
        if (compareCursors(at, floor) <= 0) {
          failures.push(`after a reconnect from ${reconnectFloor} the stream served ${frame.id}`)
        }
      }
      const last = lastId ? parseCursor(lastId) : undefined
      if (at && last && compareCursors(at, last) <= 0) {
        failures.push(`frame ${frame.id} came after ${lastId}: out of order`)
      }
      lastId = frame.id
    } else {
      failures.push('a frame without an id (a client cannot resume after it)')
    }
    frames.push(frame)
    const wake = newFrame
    newFrame = []
    for (const w of wake) w()
  }

  const waitForEvent = async (matcher: unknown, bound: number): Promise<IStreamFrame> => {
    const deadline = Date.now() + bound
    for (;;) {
      for (let i = mark; i < frames.length; i += 1) {
        const e = frames[i]!.event
        if (e && mismatch(e, matcher, vars) === undefined) {
          mark = i + 1
          return frames[i]!
        }
      }
      const left = deadline - Date.now()
      if (left <= 0) {
        const types = frames.slice(mark).map((f) => f.event?.type)
        fail(
          `no event matched ${JSON.stringify(matcher)} in ${bound} ms (after: ${types.join(', ')})`,
        )
      }
      await Promise.race([new Promise<void>((r) => newFrame.push(r)), sleep(Math.min(left, 250))])
    }
  }

  const capture = (from: unknown, what: Record<string, string> | undefined): void => {
    for (const [name, path] of Object.entries(what ?? {})) {
      const v = pick(from, path)
      if (v === undefined) fail(`nothing at ${path} to capture as "${name}"`)
      vars[name] = v
    }
  }

  try {
    for (const [i, step] of scenario.steps.entries()) {
      stepIndex = i
      switch (step.do) {
        case 'create': {
          const body =
            step.body !== undefined
              ? step.body
              : step.message
                ? {
                    message: step.message.text,
                    ...(step.message.id ? { id: step.message.id } : {}),
                    ...(step.message.thinking ? { thinking: step.message.thinking } : {}),
                  }
                : undefined
          const r = await call(
            'POST',
            '/sessions',
            body !== undefined ? { body } : {},
            step.expect ?? { status: 201 },
          )
          const id = (r.body as { sessionId?: unknown } | undefined)?.sessionId
          if (r.status === 201) {
            if (typeof id !== 'string') fail('POST /sessions: no sessionId in the 201')
            sessionId = id as string
            vars.sessionId = sessionId
            if (scenario.stream !== false) live = await openStream({}, onLive)
          }
          break
        }
        case 'message':
          await call(
            'POST',
            fill('/sessions/{sessionId}/messages'),
            {
              body: {
                text: step.text,
                ...(step.id ? { id: step.id } : {}),
                ...(step.steer !== undefined ? { steer: step.steer } : {}),
                ...(step.thinking !== undefined ? { thinking: step.thinking } : {}),
              },
            },
            step.expect ?? { status: 202 },
          )
          break
        case 'answer': {
          const requestId = resolveVars(step.requestId, vars)
          await call(
            'POST',
            `/sessions/${encodeURIComponent(sessionId!)}/answers/${encodeURIComponent(String(requestId))}`,
            { body: step.body },
            step.expect ?? { status: 202 },
          )
          break
        }
        case 'stop':
          await call(
            'POST',
            fill('/sessions/{sessionId}/stop'),
            step.body !== undefined ? { body: step.body } : {},
            step.expect ?? { status: 202 },
          )
          break
        case 'get': {
          const r = await call('GET', fill(step.path), {}, step.expect ?? { status: 200 })
          capture(r.body, step.capture)
          break
        }
        case 'poll': {
          const deadline = Date.now() + (step.timeoutMs ?? timeoutMs)
          for (;;) {
            const r = await call('GET', fill(step.path), {})
            const why =
              r.status === (step.status ?? 200)
                ? mismatch(r.body, step.until, vars)
                : `status ${r.status}`
            if (!why) break
            if (Date.now() > deadline) fail(`${step.path} never matched: ${why}`)
            await sleep(50)
          }
          break
        }
        case 'request':
          await call(
            step.method,
            fill(step.path),
            {
              ...(step.headers ? { headers: step.headers } : {}),
              ...(step.body !== undefined ? { body: step.body } : {}),
              ...(step.raw !== undefined ? { raw: step.raw } : {}),
            },
            step.expect,
          )
          break
        case 'waitFor': {
          const frame = await waitForEvent(step.event, step.timeoutMs ?? timeoutMs)
          capture(frame.event, step.capture)
          break
        }
        case 'waitForModel':
          await o.model.waitForRequests(step.requests, step.timeoutMs ?? timeoutMs)
          break
        case 'releaseModel':
          o.model.release()
          break
        case 'disconnect':
          if (!live) fail('disconnect: no stream is open')
          live!.close()
          await live!.done
          live = undefined
          break
        case 'reconnect':
          if (!lastId) fail('reconnect: no frame was read, so there is no cursor to resume from')
          reconnectFloor = lastId
          live = await openStream(
            step.using === 'after' ? { after: lastId! } : { lastEventId: lastId! },
            onLive,
          )
          break
      }
    }

    // The stream from the start, read until it reached the last frame read live: the same frames,
    // in the same order.
    const replay: IStreamFrame[] = []
    if (sessionId && scenario.stream !== false && frames.length > 0) {
      const target = frames[frames.length - 1]!.id
      let reached!: () => void
      const there = new Promise<void>((r) => (reached = r))
      const handle = await openStream({}, (f) => {
        replay.push(f)
        if (f.id === target) reached()
      })
      const outcome = await Promise.race([
        there.then(() => 'ok' as const),
        sleep(timeoutMs).then(() => 'timeout' as const),
      ])
      handle.close()
      await handle.done
      if (outcome === 'timeout') failures.push(`a replay from the start never reached ${target}`)
      const ids = (list: IStreamFrame[]) => list.map((f) => f.id).join(' ')
      const upTo = replay.slice(0, replay.findIndex((f) => f.id === target) + 1)
      if (ids(upTo) !== ids(frames)) {
        failures.push(
          `a replay from the start differs from the live stream:\n  live:   ${ids(frames)}\n  replay: ${ids(upTo)}`,
        )
      } else {
        for (let i = 0; i < frames.length; i += 1) {
          if (frames[i]!.data !== upTo[i]!.data) {
            failures.push(`frame ${frames[i]!.id}: the replay's data differs from the live one`)
            break
          }
        }
      }
    }

    // The scenario's events, in order.
    let at = 0
    const events = frames.map((f) => f.event)
    for (const want of scenario.expect?.events ?? []) {
      let found = -1
      for (let k = at; k < events.length; k += 1) {
        if (events[k] && mismatch(events[k], want, vars) === undefined) {
          found = k
          break
        }
      }
      if (found < 0) {
        failures.push(`expected event ${JSON.stringify(want)} after position ${at} of the stream`)
        break
      }
      at = found + 1
    }
    for (const never of scenario.expect?.absent ?? []) {
      const hit = events.find((e) => e && mismatch(e, never, vars) === undefined)
      if (hit) failures.push(`unexpected event ${JSON.stringify(never)}: ${JSON.stringify(hit)}`)
    }
    return {
      name: scenario.name,
      ok: failures.length === 0,
      failures,
      ...(sessionId ? { sessionId } : {}),
      http,
      frames,
      replay,
    }
  } catch (err) {
    failures.push(
      err instanceof StepFailure
        ? `step ${stepIndex + 1} (${scenario.steps[stepIndex]?.do}): ${err.message}`
        : `step ${stepIndex + 1}: ${err instanceof Error ? err.stack : String(err)}`,
    )
    return {
      name: scenario.name,
      ok: false,
      failures,
      ...(sessionId ? { sessionId } : {}),
      http,
      frames,
      replay: [],
    }
  } finally {
    live?.close()
    await live?.done
    // A held answer never outlives its scenario.
    o.model.release()
  }
}

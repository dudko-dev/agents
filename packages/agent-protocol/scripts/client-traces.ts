// conformance/client-traces/*.json - for a CLIENT in any language (the Flutter one first): the
// event stream of each conformance scenario as the reference backend served it, and the state
// the web UI reaches after each frame - `createRemoteAgentController`'s snapshot
// (@dudko.dev/agent-web-ui: the remote controller folding the stream through `agentStateReducer`),
// minus its raw event log. A client replays the frames into its own state and compares.
//
//   node --experimental-strip-types scripts/client-traces.ts           # write them
//   node --experimental-strip-types scripts/client-traces.ts --check   # fail when they are stale
//
// Made deterministic: the gateway's UUIDs (session ids, and the run ids and item ids made from
// them) are drawn from a counter while the scenarios run, the clock-valued fields of the events
// (`run.parked.at`, a step's `durationMs`) are set to 0, and the controller's clock is the frame's index.
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { createRemoteAgentController } from '@dudko.dev/agent-web-ui/controller'
import {
  PROTOCOL_VERSION,
  PROTOCOL_VERSION_HEADER,
  runScenario,
  type IStreamFrame,
} from '../src/conformance.ts'
import { loadScenarios, TRACES_DIR } from '../src/paths.ts'
import { startScriptedModel } from '../src/scripted-model.ts'
import { conformanceAgentConfig } from '../reference/agent-profile.ts'
import { createReferenceGateway } from '../reference/memory-backend.ts'

export const TRACE_EPOCH = 1_700_000_000_000

export interface IClientTrace {
  protocolVersion: string
  scenario: string
  description: string
  // The message the client sent to start the session (the controller's `run`).
  input: string
  // The state before the first frame (after the send).
  initial: unknown
  steps: { frame: { id: string; data: string }; state: unknown }[]
}

// Time-valued fields the core sets from its clock.
const VOLATILE = new Set(['at', 'durationMs', 'startedAt', 'endedAt'])

const normalizeEvent = (value: unknown, path: string[] = []): unknown => {
  if (Array.isArray(value)) return value.map((v) => normalizeEvent(v, path))
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        // `run.parked`'s `at` is the core's clock; message.delivered's `at` is a word.
        VOLATILE.has(k) && typeof v === 'number' ? 0 : normalizeEvent(v, [...path, k]),
      ]),
    )
  }
  return value
}

const normalizeFrame = (f: IStreamFrame): { id: string; data: string } => ({
  id: f.id ?? '',
  data: JSON.stringify(normalizeEvent(JSON.parse(f.data))),
})

// A counter in place of crypto.randomUUID while `fn` runs.
const withCountedUuids = async <T>(fn: () => Promise<T>): Promise<T> => {
  const c = globalThis.crypto as Crypto & { randomUUID: () => string }
  const original = c.randomUUID
  let n = 0
  Object.defineProperty(c, 'randomUUID', {
    configurable: true,
    writable: true,
    value: () => {
      n += 1
      return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
    },
  })
  try {
    return await fn()
  } finally {
    Object.defineProperty(c, 'randomUUID', {
      configurable: true,
      writable: true,
      value: original,
    })
  }
}

// The streams of every scenario that has one, from the reference backend in process.
export const recordStreams = async (): Promise<
  { name: string; description: string; input: string; frames: { id: string; data: string }[] }[]
> => {
  const model = await startScriptedModel()
  const out = []
  try {
    for (const scenario of loadScenarios()) {
      if (scenario.stream === false) continue
      const create = scenario.steps.find((s) => s.do === 'create')
      const input = create && create.do === 'create' ? (create.message?.text ?? '') : ''
      // A gateway per scenario: the counter starts again, so a trace does not depend on the
      // scenarios before it.
      const result = await withCountedUuids(async () => {
        const gateway = await createReferenceGateway({
          agentConfig: conformanceAgentConfig(model.baseURL),
        })
        try {
          return await runScenario(scenario, {
            gateway: 'http://gateway.invalid',
            model,
            fetch: (input, init) => gateway.handler.fetch(new Request(input, init)),
          })
        } finally {
          await gateway.close()
        }
      })
      if (!result.ok) {
        throw new Error(`scenario ${scenario.name} failed:\n${result.failures.join('\n')}`)
      }
      out.push({
        name: scenario.name,
        description: scenario.description,
        input,
        frames: result.frames.map(normalizeFrame),
      })
    }
  } finally {
    await model.close()
  }
  return out
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) await new Promise<void>((r) => setImmediate(r))
}

// What a client keeps of the controller's snapshot: everything but the raw event log, the
// person's settings for the next turn (`thinking`, `thinkingLevels`: the controller's options,
// not state folded from the frames; `chatLanguage`: set by the person, of no stream) and what is
// said of chats not on screen (`chats`, their marks,
// and `backgroundRuns`, whether a chat left goes on: the client's own, of no stream).
const stateOf = (snapshot: Record<string, unknown>): unknown => {
  const {
    events: _events,
    thinking: _thinking,
    thinkingLevels: _levels,
    chatLanguage: _language,
    chats: _chats,
    backgroundRuns: _backgroundRuns,
    ...rest
  } = snapshot
  void _events
  void _thinking
  void _levels
  void _language
  void _chats
  void _backgroundRuns
  return JSON.parse(JSON.stringify(rest))
}

// The remote controller fed `frames` one by one, as a live client gets them after it sent
// `input`; its snapshot after each.
export const foldTrace = async (
  input: string,
  frames: { id: string; data: string }[],
): Promise<Pick<IClientTrace, 'initial' | 'steps'>> => {
  const encoder = new TextEncoder()
  let push!: (text: string) => void
  let end!: () => void
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => {
      push = (text) => controller.enqueue(encoder.encode(text))
      end = () => controller.close()
    },
  })
  const firstId = (() => {
    const started = frames
      .map((f) => JSON.parse(f.data).event)
      .find((e) => e?.type === 'turn.started')
    return (started?.messageIds?.[0] as string | undefined) ?? 'm-1'
  })()
  const fakeFetch = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const u = String(url instanceof Request ? url.url : url)
    const method = init?.method ?? 'GET'
    if (method === 'POST' && u.endsWith('/sessions')) {
      return new Response(JSON.stringify({ sessionId: 'SESSION', messageId: firstId }), {
        status: 201,
        headers: {
          'content-type': 'application/json',
          [PROTOCOL_VERSION_HEADER]: PROTOCOL_VERSION,
        },
      })
    }
    if (method === 'GET' && u.endsWith('/events')) {
      return new Response(body, {
        status: 200,
        headers: {
          'content-type': 'text/event-stream',
          [PROTOCOL_VERSION_HEADER]: PROTOCOL_VERSION,
        },
      })
    }
    return new Response(JSON.stringify({}), {
      status: 202,
      headers: { 'content-type': 'application/json', [PROTOCOL_VERSION_HEADER]: PROTOCOL_VERSION },
    })
  }
  const realNow = Date.now
  let tick = 0
  Date.now = () => TRACE_EPOCH + tick * 1000
  const c = globalThis.crypto as Crypto & { randomUUID: () => string }
  const original = c.randomUUID
  Object.defineProperty(c, 'randomUUID', {
    configurable: true,
    writable: true,
    value: () => firstId,
  })
  try {
    const controller = createRemoteAgentController({
      baseUrl: 'http://gateway.invalid',
      fetch: fakeFetch as typeof fetch,
      reconnect: { minMs: 60_000, maxMs: 60_000 },
    })
    const run = controller.run(input)
    await settle()
    Object.defineProperty(c, 'randomUUID', { configurable: true, writable: true, value: original })
    const initial = stateOf(controller.getSnapshot() as unknown as Record<string, unknown>)
    const steps: IClientTrace['steps'] = []
    for (const frame of frames) {
      tick += 1
      push(`id: ${frame.id}\ndata: ${frame.data}\n\n`)
      await settle()
      steps.push({
        frame,
        state: stateOf(controller.getSnapshot() as unknown as Record<string, unknown>),
      })
    }
    end()
    controller.dispose()
    await run
    return { initial, steps }
  } finally {
    Date.now = realNow
    Object.defineProperty(c, 'randomUUID', { configurable: true, writable: true, value: original })
  }
}

export const generateTraces = async (): Promise<Map<string, string>> => {
  const files = new Map<string, string>()
  const streams = await recordStreams()
  for (const s of streams) {
    const folded = await foldTrace(s.input, s.frames)
    const trace: IClientTrace = {
      protocolVersion: PROTOCOL_VERSION,
      scenario: s.name,
      description: s.description,
      input: s.input,
      ...folded,
    }
    files.set(`${s.name}.json`, `${JSON.stringify(trace, null, 1)}\n`)
  }
  return files
}

// The files that differ from what a run makes now (missing, stale or extra).
export const staleTraces = async (dir = TRACES_DIR): Promise<string[]> => {
  const fresh = await generateTraces()
  const stale: string[] = []
  const present = readdirSync(dir).filter((f) => f.endsWith('.json'))
  for (const [name, text] of fresh) {
    let had: string | undefined
    try {
      had = readFileSync(join(dir, name), 'utf8')
    } catch {
      had = undefined
    }
    if (had !== text) stale.push(name)
  }
  for (const f of present) if (!fresh.has(f)) stale.push(f)
  return stale
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href
if (isMain) {
  const { values } = parseArgs({ options: { check: { type: 'boolean', default: false } } })
  if (values.check) {
    const stale = await staleTraces()
    if (stale.length) {
      console.error(
        `stale client traces: ${stale.join(', ')} - run \`pnpm --filter @dudko.dev/agent-protocol traces\``,
      )
      process.exit(1)
    }
    console.log('client traces are up to date')
  } else {
    const fresh = await generateTraces()
    for (const f of readdirSync(TRACES_DIR).filter((x) => x.endsWith('.json'))) {
      if (!fresh.has(f)) rmSync(join(TRACES_DIR, f))
    }
    for (const [name, text] of fresh) writeFileSync(join(TRACES_DIR, name), text)
    console.log(`wrote ${fresh.size} client traces to ${TRACES_DIR}`)
  }
  process.exit(0)
}

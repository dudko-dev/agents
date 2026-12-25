// A turn whose attempt dies mid-run resumes from its journal (mirrors examples/swarm's
// tests/integration/crash.test.ts): what the attempt before had done - the planner's answer, the
// executor's call of the write tool, the tool's result - is REPLAYED, not done again: the model is
// not asked again for a call on record, the write does not run twice.
//
//   (a) the attempt fails BETWEEN two steps: after the write, the provider fails the next step's
//       call (a 500, and no retries of it: the settings say 0), the run fails, the worker makes its message
//       visible again after a backoff and the next attempt resumes the run from its checkpoint -
//       the planner and the step that wrote are not asked again;
//   (b) the worker dies: its process is killed (SIGKILL) while the attempt waits for the model -
//       nobody extends its message's visibility any more, SQS (the stand-in) hands the message
//       out again, and a new worker process resumes the run from DynamoDB once the dead
//       attempt's lease stood still;
//   (c) the message is delivered TWICE while its attempt has a tool call in flight (a standard
//       queue may do that at any moment): the duplicate is told busy, the attempt goes on, the
//       tool runs once.
//
// What is assumed about the core: a run that fails BETWEEN two planned steps - (a): step `a`
// wrote and ended, step `b`'s call fails - resumes at step `b`, replaying everything before it.
// A run that fails INSIDE a step, after a tool of that same step ran, re-runs that step's tools
// today (the core's fix is PR #90): no test here depends on that case either way.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { getItem } from '../src/dynamo.ts'
import {
  api,
  planJson,
  readStream,
  roundOf,
  stageOf,
  SKIP,
  startStack,
  stepOf,
  toolResults,
  TURNS,
  until,
  userOf,
  type IChatRequest,
  type ISseEvent,
  type IStack,
} from './harness.ts'

let stack: IStack
// Per note: how many of its step-b calls fail (with AGENT_LLM_MAX_RETRIES=0 nothing retries a
// call: one failure fails the first attempt), and whether the executor's second round is slow the first time
// it is asked.
const failing = new Map<string, number>()
const slowOnce = new Set<string>()

// A tool call IN FLIGHT: a proxy in front of the test MCP server that hands a `tools/call` to the
// server at once (the tool runs: the server counts it) and holds the ANSWER back for a while -
// for the notes named here. The attempt waits for its tool's result all that time.
const slowTools = new Set<string>()
const TOOL_DELAY_MS = 7000
let proxy: Server | undefined

const startSlowToolProxy = async (target: () => string): Promise<string> => {
  proxy = createServer((req, res) => {
    void (async () => {
      const chunks: Buffer[] = []
      for await (const c of req) chunks.push(c as Buffer)
      const body = Buffer.concat(chunks)
      const text = body.toString('utf8')
      const headers = new Headers()
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === 'string' && !['host', 'connection', 'content-length'].includes(k)) {
          headers.set(k, v)
        }
      }
      const upstream = await fetch(`${target()}${req.url === '/' ? '' : (req.url ?? '')}`, {
        method: req.method,
        headers,
        ...(body.length ? { body: new Uint8Array(body) } : {}),
      })
      const answer = Buffer.from(await upstream.arrayBuffer())
      const slow = text.includes('"tools/call"') && [...slowTools].some((n) => text.includes(n))
      if (slow) await new Promise((r) => setTimeout(r, TOOL_DELAY_MS))
      const out: Record<string, string> = {}
      upstream.headers.forEach((value, name) => {
        if (!['content-length', 'content-encoding', 'transfer-encoding'].includes(name)) {
          out[name] = value
        }
      })
      res.writeHead(upstream.status, out)
      res.end(answer)
    })().catch(() => res.destroy())
  })
  await new Promise<void>((resolve) => proxy!.listen(0, '127.0.0.1', resolve))
  return `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`
}

const noteOf = (req: IChatRequest): string =>
  /note: ([a-z]+)/.exec(JSON.stringify(req.messages))?.[1] ?? '?'

before(async () => {
  if (SKIP) return
  // The proxy is told where the MCP server is once the stack has started one.
  const mcpUrl = await startSlowToolProxy(() => stack.mcp.url)
  stack = await startStack(
    (req) => {
      const stage = stageOf(req)
      if (stage === 'planner') return { text: planJson(['a', 'b']) }
      if (stage === 'replanner')
        return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
      const note = noteOf(req)
      if (stage === 'synthesizer') return { text: `final: ${userOf(req).slice(0, 4000)}` }
      if (stepOf(req) === 'b') {
        const left = failing.get(note) ?? 0
        if (left > 0) {
          failing.set(note, left - 1)
          return { status: 500, text: 'the provider is down' }
        }
        return { text: 'b done' }
      }
      if (roundOf(req) === 0) return { toolCalls: [{ name: 'docs__echo', args: { text: note } }] }
      if (slowOnce.delete(note))
        return { text: `results: ${toolResults(req).join(' | ')}`, delayMs: 8000 }
      return { text: `results: ${toolResults(req).join(' | ')}` }
    },
    { AGENT_LLM_MAX_RETRIES: '0', MCP_SERVERS: JSON.stringify({ docs: { url: mcpUrl } }) },
  )
})

after(async () => {
  await stack?.stop()
  proxy?.closeAllConnections()
  await new Promise<void>((resolve) => (proxy ? proxy.close(() => resolve()) : resolve()))
})

const ended = (turn: number) => (seen: ISseEvent[]) =>
  seen.some((e) => e.data.event.type === 'turn.ended' && e.data.turn === turn)
const echoes = (text: string): number =>
  stack.mcp.calls.filter((c) => c.name === 'echo' && (c.args as { text: string }).text === text)
    .length
const asked = (note: string, stage: string, round?: number, step = 'a'): number =>
  stack.model.requests.filter(
    (r) =>
      noteOf(r) === note &&
      stageOf(r) === stage &&
      (stage !== 'executor' || stepOf(r) === step) &&
      (round === undefined || roundOf(r) === round),
  ).length

test(
  '(a) the attempt fails after the write, between two steps: the next delivery replays the journal, nothing runs twice',
  { skip: SKIP },
  async () => {
    failing.set('alpha', 1)
    const client = api(stack)
    const { body } = await client.post('/sessions', { message: 'note: alpha' })
    const sessionId = body.sessionId as string
    const done = await readStream(
      `${stack.base}/sessions/${sessionId}/events`,
      client.headers,
      ended(1),
      120_000,
    )
    const end = done.events.at(-1)!.data.event
    assert.equal(end.status, 'completed', JSON.stringify(end))
    assert.match(String(end.text), /echo:alpha/)
    assert.equal(echoes('alpha'), 1, 'the write ran once')
    assert.equal(asked('alpha', 'planner'), 1, 'the planner was not asked again')
    assert.equal(asked('alpha', 'executor', 0), 1, 'the step that wrote was not asked again')
    assert.equal(asked('alpha', 'executor', 1), 1)
    assert.equal(asked('alpha', 'executor', undefined, 'b'), 2, 'the failed call, again, live')
    // The second attempt is in the stream, after the first.
    assert.ok(done.events.some((e) => e.data.event.attempt === 2))
    assert.equal(end.attempt, 2)
  },
)

test(
  '(b) the worker is killed mid-step: its message comes back by itself, a new worker resumes the turn and the write runs once',
  { skip: SKIP },
  async () => {
    slowOnce.add('beta')
    const client = api(stack)
    const { body } = await client.post('/sessions', { message: 'note: beta' })
    const sessionId = body.sessionId as string
    // The write ran; the attempt now waits for the model's slow answer.
    await until('the write', () => (echoes('beta') === 1 ? true : undefined))
    await until('the slow call', () => (asked('beta', 'executor', 1) === 1 ? true : undefined))
    await stack.restartWorker()
    const done = await readStream(
      `${stack.base}/sessions/${sessionId}/events`,
      client.headers,
      ended(1),
      180_000,
    )
    const end = done.events.at(-1)!.data.event
    assert.equal(end.status, 'completed', JSON.stringify(end))
    assert.equal(echoes('beta'), 1, 'the write ran once')
    assert.equal(asked('beta', 'planner'), 1, 'the planner was not asked again')
    assert.equal(asked('beta', 'executor', 0), 1, 'the call of the write was replayed')
  },
)

// A message is delivered at least once - sometimes twice, while its attempt is alive. The second
// delivery must not stop the attempt, and must not run its tool call again.
test(
  '(c) the message is delivered a second time while a TOOL CALL is in flight: the duplicate is told busy, the attempt finishes, the tool runs once',
  { skip: SKIP },
  async () => {
    slowTools.add('gamma')
    const client = api(stack)
    const { body } = await client.post('/sessions', { message: 'note: gamma' })
    const sessionId = body.sessionId as string
    // The tool is running: the MCP server has the call, its answer is still to come.
    await until('the tool call', () => (echoes('gamma') === 1 ? true : undefined))
    const before = stack.sqs.stats(TURNS).received
    // SQS hands the same message out once more (what a standard queue may do at any moment).
    assert.equal(
      stack.sqs.duplicateInFlight(TURNS, (m) => m.sessionId === sessionId),
      1,
      "the attempt's message is in flight",
    )
    // The duplicate is taken while the first attempt still waits for its tool...
    await until('the duplicate is received', () => stack.sqs.stats(TURNS).received > before)
    const done = await readStream(
      `${stack.base}/sessions/${sessionId}/events`,
      client.headers,
      ended(1),
      180_000,
    )
    const end = done.events.at(-1)!.data.event
    assert.equal(end.status, 'completed', JSON.stringify(end))
    assert.equal(end.attempt, 1, 'the one attempt finished the turn')
    assert.match(String(end.text), /echo:gamma/)
    assert.equal(echoes('gamma'), 1, 'the tool ran once')
    assert.equal(asked('gamma', 'planner'), 1)
    assert.equal(asked('gamma', 'executor', 0), 1, 'the call of the tool was made once')
    assert.equal(asked('gamma', 'executor', 1), 1)
    // ...it was told busy (it watched the lease for longer than a TTL and saw it renewed)...
    assert.match(stack.worker.output(), /could not take the run: busy/)
    // ...ONE attempt ran the turn, and nothing was fenced or superseded.
    const phase = await getItem<{ attempts: number; status: string }>(
      stack.db,
      stack.paths.phase(sessionId, 'turn:1', 0),
    )
    // (A duplicate that came back just as the attempt ended was counted when it began, ran
    // nothing and found the phase done: at most that one.)
    assert.ok(phase !== undefined && phase.attempts <= 2, `${phase?.attempts} attempts`)
    assert.equal(phase?.status, 'completed')
    const state = await client.get(`/sessions/${sessionId}`)
    const turns = state.body.turns as { status: string; runId: string }[]
    assert.equal(turns.length, 1)
    const run = await getItem<{ fence: number; attempt: number }>(
      stack.db,
      stack.paths.run(sessionId, turns[0]!.runId),
    )
    assert.deepEqual([run?.fence, run?.attempt], [0, 1])
    // Both copies of the message are gone in the end: nothing loops.
    await until(
      'the queue is empty',
      () => stack.sqs.bodies(TURNS).filter((m) => m.sessionId === sessionId).length === 0,
      30_000,
    )
  },
)

// A tool refresh starts by itself (a server's `tools/list_changed`, the end of a run), so a host
// cannot know one is in flight: `run()` and `reconnect()` that arrive meanwhile wait for it. They
// used to reject with "Agent is refreshing tools; retry shortly", which made the second of two
// runs in a row fail whenever the machine was slow enough.
//
// No sleeps and no polling here: the refresh's own `tools/list` is held at the server's `fetch` by
// a promise the test controls, so "a refresh is in flight" is a fact, not a guess about timing.
import assert from 'node:assert/strict'
import test from 'node:test'
import { startLocalMcpServer, type ILocalMcpServer } from '@dudko.dev/test-servers'
import { createAgent, type AgentEvent, type IAgent } from '../src/index.ts'
import { stageOf } from './helpers/loop.ts'
import {
  startLocalOpenAI,
  toolResults,
  type IChatRequest,
  type ILocalOpenAI,
} from './helpers/openai-server.ts'

type FetchFn = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

/** Holds the next `tools/list` once armed: `reached` says it arrived, `release` lets it through. */
const listGate = () => {
  let armed = false
  let signalReached = (): void => {}
  let signalOpen = (): void => {}
  let reached: Promise<void> = Promise.resolve()
  let open: Promise<void> = Promise.resolve()
  const isToolsList = (init?: RequestInit): boolean => {
    if (typeof init?.body !== 'string' || !init.body) return false
    try {
      return (JSON.parse(init.body) as { method?: unknown }).method === 'tools/list'
    } catch {
      return false
    }
  }
  const fetchFn: FetchFn = async (input, init) => {
    if (armed && isToolsList(init)) {
      armed = false
      signalReached()
      await open
    }
    return fetch(input, init)
  }
  return {
    fetch: fetchFn,
    arm: (): void => {
      armed = true
      reached = new Promise<void>((resolve) => {
        signalReached = resolve
      })
      open = new Promise<void>((resolve) => {
        signalOpen = resolve
      })
    },
    get reached(): Promise<void> {
      return reached
    },
    release: (): void => signalOpen(),
  }
}

interface IStack {
  agent: IAgent
  server: ILocalMcpServer
  llm: ILocalOpenAI
  gate: ReturnType<typeof listGate>
  /** Every event in order: a log as `log:<message>`, anything else as its type. */
  timeline: string[]
  /** Holds the refresh the server's notice starts; resolves once its `tools/list` is at the gate. */
  refreshInFlight: () => Promise<void>
}

const withStack = async (body: (s: IStack) => Promise<void>): Promise<void> => {
  const server = await startLocalMcpServer({ protocol: 'modern' })
  // One step that calls the tool the server adds, so a run shows which tool list it ran on.
  const llm = await startLocalOpenAI((req: IChatRequest) => {
    switch (stageOf(req)) {
      case 'planner':
        return {
          text: JSON.stringify({
            thought: 'Do it.',
            steps: [
              { id: 's1', description: 'Step s1', expectedOutcome: 'done', suggestedTools: [] },
            ],
          }),
        }
      case 'executor':
        return toolResults(req).length === 0
          ? { toolCalls: [{ name: 'wx__late', args: {} }] }
          : { text: 'Step done.' }
      case 'replanner':
        return { text: JSON.stringify({ mode: 'finish', reason: 'done' }) }
      default:
        return { text: 'Done.' }
    }
  })
  const gate = listGate()
  const timeline: string[] = []
  const agent = await createAgent(
    {
      clientName: 'tool-refresh-wait-test',
      providerType: 'openai-compatible',
      baseURL: llm.baseURL,
      apiKey: 'not-a-real-key',
      model: 'scripted',
      mcpServers: { wx: { url: server.url, protocol: 'modern', fetch: gate.fetch } },
      maxIterations: 4,
      maxStepsPerTask: 4,
      logLevel: 'info',
      llmMaxRetries: 0,
    },
    (e: AgentEvent) => timeline.push(e.type === 'log' ? `log:${e.message}` : e.type),
  )
  try {
    await body({
      agent,
      server,
      llm,
      gate,
      timeline,
      refreshInFlight: async () => {
        assert.ok(server.changeListeners() > 0, 'the agent listens for list changes')
        gate.arm()
        server.addTool('late')
        await gate.reached
      },
    })
  } finally {
    gate.release()
    await agent.close().catch(() => {})
    await llm.close()
    await server.close()
  }
}

const refreshedAt = (timeline: string[]): number =>
  timeline.findIndex((e) => /^log:\[mcp\] wx: tool list refreshed/.test(e))
const firstRunEventAt = (timeline: string[]): number =>
  timeline.findIndex((e) => !e.startsWith('log:'))

test(
  'tool refresh: a run that arrives during a refresh waits for it and runs on the refreshed tools',
  { timeout: 30_000 },
  async () => {
    await withStack(async (s) => {
      await s.refreshInFlight()
      assert.ok(!s.agent.listTools().some((t) => t.name === 'wx__late'), 'not applied yet')

      const run = s.agent.run({ input: 'call the new tool' })
      s.gate.release()
      const result = await run

      const [call] = result.trace.flatMap((step) => step.toolCalls)
      assert.equal(call.name, 'wx__late')
      assert.equal(call.ok, true, 'the tool the refresh mounted')
      assert.ok(JSON.stringify(call.output).includes('late:ok'))
      // The run's events follow the refresh. (That nothing of a run starts while the refresh is
      // still held is what the two tests with the gate left shut show.)
      assert.ok(refreshedAt(s.timeline) >= 0, 'the refresh was applied')
      assert.ok(firstRunEventAt(s.timeline) > refreshedAt(s.timeline), 'the run began after it')
    })
  },
)

test(
  'tool refresh: two runs in a row - the second waits for the refresh the first one left behind',
  { timeout: 30_000 },
  async () => {
    await withStack(async (s) => {
      // A change announced before the first run ends is applied after it, on its own.
      await s.refreshInFlight()
      s.gate.release()
      const first = await s.agent.run({ input: 'first' })
      assert.equal(first.trace.flatMap((step) => step.toolCalls)[0].ok, true)

      // The same again, with the refresh held: the next run does not fail, and no caller retries.
      s.gate.arm()
      s.server.notifyToolsChanged()
      await s.gate.reached
      const second = s.agent.run({ input: 'second' })
      s.gate.release()
      assert.equal((await second).trace.flatMap((step) => step.toolCalls)[0].ok, true)
    })
  },
)

test(
  'tool refresh: the wait ends with the caller signal - nothing of the run started',
  { timeout: 30_000 },
  async () => {
    await withStack(async (s) => {
      await s.refreshInFlight()
      const stop = new AbortController()
      const run = s.agent.run({ input: 'never starts', signal: stop.signal })
      stop.abort()
      await assert.rejects(run, { name: 'AbortError' })
      assert.equal(s.agent.activeRuns(), 0)
      assert.equal(firstRunEventAt(s.timeline), -1, 'no event of a run')
      assert.equal(s.llm.requests.length, 0, 'no model call')

      // The refresh itself is untouched: it completes, and the agent works.
      s.gate.release()
      const result = await s.agent.run({ input: 'now' })
      assert.equal(result.trace.flatMap((step) => step.toolCalls)[0].ok, true)
    })
  },
)

test(
  'tool refresh: the wait ends with close() - the run is refused as on a closed agent',
  { timeout: 30_000 },
  async () => {
    await withStack(async (s) => {
      await s.refreshInFlight()
      const run = s.agent.run({ input: 'never starts' })
      // The gate stays shut: close() itself must end the wait.
      const closed = s.agent.close()
      await assert.rejects(run, /Agent is closed/)
      await closed
      assert.equal(s.llm.requests.length, 0)
    })
  },
)

test(
  'tool refresh: reconnect() does not start behind a refresh - close() ends its wait too',
  { timeout: 30_000 },
  async () => {
    await withStack(async (s) => {
      await s.refreshInFlight()
      const reconnect = s.agent.reconnect()
      // The gate stays shut: a reconnect that did not wait would connect and resolve.
      const closed = s.agent.close()
      await assert.rejects(reconnect, /Agent is closed/)
      await closed
    })
  },
)

test(
  'tool refresh: reconnect() during a refresh waits for it too',
  { timeout: 30_000 },
  async () => {
    await withStack(async (s) => {
      await s.refreshInFlight()
      const reconnect = s.agent.reconnect()
      s.gate.release()
      await reconnect
      assert.ok(refreshedAt(s.timeline) >= 0, 'the refresh in flight was let finish first')
      assert.ok(s.agent.listTools().some((t) => t.name === 'wx__late'))
      const result = await s.agent.run({ input: 'after the reconnect' })
      assert.equal(result.trace.flatMap((step) => step.toolCalls)[0].ok, true)
    })
  },
)

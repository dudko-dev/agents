// An HTTP MCP server's tools from an attempt in the worker, a tool that declares an
// `outputSchema` included: its result is checked against the schema (mirrors
// examples/swarm-cloudflare's e2e/mcp.test.ts; on Node the core's default validator does it).
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import {
  api,
  planJson,
  readStream,
  roundOf,
  stageOf,
  SKIP,
  startStack,
  toolResults,
  type ISseEvent,
  type IStack,
} from './harness.ts'

let stack: IStack

before(async () => {
  if (SKIP) return
  stack = await startStack(
    (req) => {
      const stage = stageOf(req)
      if (stage === 'planner') return { text: planJson(['a']) }
      if (stage === 'replanner')
        return { text: JSON.stringify({ decision: 'continue', reason: 'ok' }) }
      if (stage === 'synthesizer') return { text: 'final' }
      if (roundOf(req) === 0) return { toolCalls: [{ name: 'docs__report', args: {} }] }
      return { text: `results: ${toolResults(req).join(' | ')}` }
    },
    {},
    { structuredTools: true },
  )
})

after(async () => {
  await stack?.stop()
})

test(
  'a structured MCP tool is called from the worker and its result checked against its schema',
  { skip: SKIP },
  async () => {
    const client = api(stack)
    const { body } = await client.post('/sessions', { message: 'the weather' })
    const sessionId = body.sessionId as string
    const done = await readStream(
      `${stack.base}/sessions/${sessionId}/events`,
      client.headers,
      (seen: ISseEvent[]) => seen.some((e) => e.data.event.type === 'turn.ended'),
    )
    const result = done.events.find((e) => e.data.event.type === 'step.tool-result')!.data.event
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.deepEqual(result.output, { city: 'Lisbon', temperature: 21, tags: ['mild', 'clear'] })
    assert.equal(stack.mcp.calls.filter((c) => c.name === 'report').length, 1)
  },
)

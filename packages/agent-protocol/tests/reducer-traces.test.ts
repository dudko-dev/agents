// conformance/reducer-traces: up to date with what the browser core emits for the Orchestrator
// mode's core scenarios and what the web UI's reducer makes of it (a change to either is a change
// to the traces, regenerated in the same pull request:
// `pnpm --filter @dudko.dev/agent-protocol traces:reducer`), and well formed for a client in
// another language to replay.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { PROTOCOL_VERSION } from '../src/conformance.ts'
import {
  REDUCER_TRACE_SCENARIOS,
  REDUCER_TRACES_DIR,
  staleReducerTraces,
  type IReducerTrace,
} from '../scripts/reducer-traces.ts'

const traces = (): IReducerTrace[] =>
  readdirSync(REDUCER_TRACES_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(join(REDUCER_TRACES_DIR, f), 'utf8')) as IReducerTrace)

test('a reducer trace for each of its scenarios: a graph of agents, settled at the end', () => {
  const all = traces()
  assert.deepEqual(all.map((t) => t.scenario).sort(), [...REDUCER_TRACE_SCENARIOS].sort())
  for (const t of all) {
    assert.equal(t.protocolVersion, PROTOCOL_VERSION)
    assert.ok(t.events.some((e) => (e as { type: string }).type === 'orchestrator.graph'))
    assert.equal(t.checkpoints.at(-1)?.after, t.events.length - 1)
    const last = t.checkpoints.at(-1)?.state as {
      messages: { graph?: { run: { status: string } } }[]
    }
    const graph = last.messages.at(-1)?.graph
    assert.ok(graph, t.scenario)
    assert.notEqual(graph.run.status, 'running', t.scenario)
  }
})

test('the reducer traces are what the browser core and the web reducer make now', async () => {
  assert.deepEqual(await staleReducerTraces(), [])
})

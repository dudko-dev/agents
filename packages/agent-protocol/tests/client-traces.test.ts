// conformance/client-traces: up to date with what the reference backend serves and the web UI's
// remote controller makes of it (a change to either is a change to the traces, regenerated in the
// same pull request: `pnpm --filter @dudko.dev/agent-protocol traces`), and well formed for a
// client in another language to replay.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { PROTOCOL_VERSION } from '../src/conformance.ts'
import { loadScenarios, TRACES_DIR } from '../src/paths.ts'
import { createContract } from '../src/validate.ts'
import { staleTraces, type IClientTrace } from '../scripts/client-traces.ts'

const traces = (): IClientTrace[] =>
  readdirSync(TRACES_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(join(TRACES_DIR, f), 'utf8')) as IClientTrace)

test('a trace for every scenario with a stream, each frame valid, each state a snapshot', () => {
  const contract = createContract()
  const want = loadScenarios()
    .filter((s) => s.stream !== false)
    .map((s) => s.name)
    .sort()
  const all = traces()
  assert.deepEqual(all.map((t) => t.scenario).sort(), want)
  for (const t of all) {
    assert.equal(t.protocolVersion, PROTOCOL_VERSION)
    assert.ok(t.steps.length > 0, t.scenario)
    assert.equal((t.initial as { status: string }).status, 'running', `${t.scenario}: after send`)
    for (const step of t.steps) {
      assert.deepEqual(contract.frame(JSON.parse(step.frame.data)), [], step.frame.id)
      assert.equal(JSON.parse(step.frame.data).cursor, step.frame.id)
      assert.equal(typeof (step.state as { status?: unknown }).status, 'string')
    }
    // Every turn ends with the view ready again.
    assert.equal((t.steps.at(-1)!.state as { status: string }).status, 'ready', t.scenario)
  }
})

test('the traces are what the reference backend and the remote controller make now', async () => {
  assert.deepEqual(await staleTraces(), [])
})

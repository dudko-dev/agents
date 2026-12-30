import assert from 'node:assert/strict'
import test from 'node:test'
import {
  assertWorkerSafeConfig,
  slimEvent,
  subagentWorkerUrl,
  toCloneable,
  workerExecArgv,
} from '../src/subagent.ts'
import type { AgentEvent, IAgentConfig } from '../src/types.ts'

const config = (extra: Partial<IAgentConfig> = {}): IAgentConfig => ({
  clientName: 'c',
  providerType: 'openai',
  apiKey: 'k',
  model: 'm',
  mcpServers: {},
  maxIterations: 1,
  maxStepsPerTask: 1,
  logLevel: 'none',
  ...extra,
})

test('assertWorkerSafeConfig names the first function-valued field', () => {
  assert.doesNotThrow(() => assertWorkerSafeConfig(config({ thinking: 'high' })))
  assert.throws(
    () =>
      assertWorkerSafeConfig(
        config({ mcpServers: { docs: { url: 'https://x', getHeaders: () => ({}) } } }),
      ),
    /config\.mcpServers\.docs\.getHeaders is a function/,
  )
  assert.throws(
    () =>
      assertWorkerSafeConfig(config({ toolApproval: { mode: 'ask-all', onRequest: () => true } })),
    /config\.toolApproval\.onRequest/,
  )
})

test('workerExecArgv keeps runtime flags and drops the entry-point ones', () => {
  assert.deepEqual(
    workerExecArgv([
      '--experimental-strip-types',
      '--input-type=module',
      '-e',
      'code()',
      '--disable-warning=ExperimentalWarning',
      '--input-type',
      'commonjs',
    ]),
    ['--experimental-strip-types', '--disable-warning=ExperimentalWarning'],
  )
})

test('workerExecArgv: without entry-point flags the worker inherits the options itself', () => {
  // An explicit list breaks on Node 24 under `node --test`, whose execArgv
  // carries per-process flags a worker rejects.
  assert.equal(
    workerExecArgv(['--experimental-strip-types', '--stack-trace-limit=10', '--v8-pool-size=4']),
    undefined,
  )
})

test('toCloneable / slimEvent: Errors become messages only when cloning fails; long strings clipped', () => {
  const withFn = { a: 1, f: () => 1, e: new Error('boom') }
  assert.deepEqual(toCloneable(withFn), { a: 1, e: 'boom' })
  assert.deepEqual(toCloneable({ a: [1, 'x'] }), { a: [1, 'x'] })
  const slim = slimEvent({
    type: 'step.tool-result',
    step: { id: 's', description: 'd', expectedOutcome: 'e' },
    name: 't',
    output: 'z'.repeat(10_000),
    ok: true,
  }) as { output: string }
  assert.ok(slim.output.length < 5_000)
  assert.match(slim.output, /… \[truncated 6000 chars\]$/)
  // A call whose arguments were cut says so, however deep it is.
  const call = (body: string) =>
    ({
      type: 'step.tool-call',
      step: { id: 's', description: 'd', expectedOutcome: 'e' },
      name: 't',
      input: { body },
    }) as const
  const deep = (body: string) => {
    const event = { type: 'subagent.event', id: 'a', name: 'n', event: call(body) } as const
    return slimEvent({ ...event, id: 'b', event }) as { event: { event: object } }
  }
  assert.equal((slimEvent(call('z'.repeat(4_001))) as { inputChanged?: true }).inputChanged, true)
  assert.equal((deep('z'.repeat(4_001)).event.event as { inputChanged?: true }).inputChanged, true)
  assert.deepEqual(slimEvent(call('z'.repeat(4_000))), call('z'.repeat(4_000)))
  assert.deepEqual(deep('z').event.event, call('z'))
  // What a remote child sent may be no event at all; the envelope is clipped as well.
  for (const event of [undefined, null, 'x']) {
    const odd = { type: 'subagent.event', id: 'a', name: 'n'.repeat(4_001), event }
    const name = `${'n'.repeat(4_000)}… [truncated 1 chars]`
    assert.deepEqual(slimEvent(odd as unknown as AgentEvent), { ...odd, name })
  }
  const long = { type: 'subagent.event', id: 'a', name: 'n'.repeat(4_001), event: call('z') }
  assert.ok((slimEvent(long as AgentEvent) as { name: string }).name.length < 4_100)
})

test('subagentWorkerUrl points at the .ts entry from source', () => {
  assert.match(subagentWorkerUrl().pathname, /\/src\/subagent-worker\.ts$/)
})

// The scenarios are well formed, and the reference implementation passes every one: in process,
// and through the stdio harness any other backend speaks.
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { test } from 'node:test'
import { createMemoryBackend } from '../reference/memory.ts'
import { STORAGE_PROTOCOL_VERSION } from '../src/contract.ts'
import { SCENARIOS_DIR, STORAGE_ROOT, loadStorageScenarios } from '../src/paths.ts'
import { mergeCaseScenarios } from '../src/merge-cases.ts'
import { createProcessBackend } from '../src/process-backend.ts'
import { StorageError } from '../src/contract.ts'
import { runStorageScenarios } from '../src/runner.ts'
import { createStorageContract } from '../src/validate.ts'

const scenarios = loadStorageScenarios()
// The chat-merge fixtures run as scenarios as well (src/merge-cases.ts).
const withFixtures = [...scenarios, ...mergeCaseScenarios()]
const contract = createStorageContract()

test('scenario files are named NN-name, versioned, described, and every step is an operation', () => {
  const files = readdirSync(SCENARIOS_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()
  assert.equal(files.length, scenarios.length)
  assert.ok(scenarios.length >= 19)
  const names = new Set<string>()
  files.forEach((file, i) => {
    const s = scenarios[i]!
    assert.equal(file, `${file.slice(0, 2)}-${s.name}.json`, 'the file is named after the scenario')
    assert.match(file, /^\d\d-[a-z0-9-]+\.json$/)
    assert.equal(s.protocolVersion, STORAGE_PROTOCOL_VERSION, s.name)
    assert.ok(s.description.length > 40, `${s.name}: a description`)
    assert.ok(s.steps.length > 3, `${s.name}: steps`)
    assert.ok(!names.has(s.name), `${s.name}: unique`)
    names.add(s.name)
    for (const [n, step] of s.steps.entries()) {
      assert.ok(contract.hasOp(step.op), `${s.name} step ${n + 1}: no such operation ${step.op}`)
      assert.ok(
        !(step.expect !== undefined && step.error),
        `${s.name} step ${n + 1}: expect or error`,
      )
      if (step.raw)
        assert.ok(step.error, `${s.name} step ${n + 1}: a raw step is one the schema refuses`)
    }
  })
})

test('the reference implementation passes every scenario', async () => {
  const reports = await runStorageScenarios(() => createMemoryBackend(), withFixtures)
  assert.equal(reports.length, withFixtures.length)
  for (const r of reports) assert.deepEqual(r.failures, [], r.scenario)
  assert.deepEqual(
    reports.filter((r) => r.skipped),
    [],
    'the reference has every operation',
  )
})

test('the reference passes every scenario over the stdio harness too', async () => {
  const harness = `${STORAGE_ROOT}/reference/harness.ts`
  const reports = await runStorageScenarios(
    () =>
      createProcessBackend(process.execPath, [
        '--experimental-strip-types',
        '--disable-warning=ExperimentalWarning',
        harness,
      ]),
    withFixtures,
  )
  for (const r of reports) assert.deepEqual(r.failures, [], r.scenario)
})

test('a scenario of an optional operation is skipped by a backend without it, and only then', async () => {
  const optional = withFixtures.filter((s) => s.optional !== undefined)
  assert.deepEqual(
    optional.map((s) => [s.name, s.optional]),
    [
      ['chat-patch', 'messages.patchChat'],
      ['vectors-by-hash', 'vectors.forget'],
      ['tombstone-patch', 'messages.patchChat'],
    ],
  )
  // A backend without any of the three vectors operations skips at the first.
  const [vectors] = await runStorageScenarios(
    () => {
      const backend = createMemoryBackend()
      return {
        name: 'refusing',
        call: (op: string, args: Record<string, unknown>) =>
          /^vectors\.(forget|get|delete)$/.test(op)
            ? Promise.reject(new StorageError('invalid_argument', `not implemented: ${op}`))
            : backend.call(op, args),
      }
    },
    optional.filter((s) => s.optional === 'vectors.forget'),
  )
  assert.deepEqual(vectors, {
    scenario: 'vectors-by-hash',
    ok: true,
    steps: 2,
    failures: [],
    skipped: 'vectors.forget',
  })
  const patch = optional.filter((s) => s.optional === 'messages.patchChat')
  const refusing = (message: string) => () => {
    const backend = createMemoryBackend()
    return {
      name: 'refusing',
      call: (op: string, args: Record<string, unknown>) =>
        op === 'messages.patchChat'
          ? Promise.reject(new StorageError('invalid_argument', message))
          : backend.call(op, args),
    }
  }
  const without = await runStorageScenarios(refusing('not implemented: messages.patchChat'), patch)
  assert.deepEqual(without, [
    { scenario: 'chat-patch', ok: true, steps: 2, failures: [], skipped: 'messages.patchChat' },
    {
      scenario: 'tombstone-patch',
      ok: true,
      steps: 4,
      failures: [],
      skipped: 'messages.patchChat',
    },
  ])
  // Any other refusal is a failure.
  const broken = await runStorageScenarios(refusing('not implemented: messages.patch'), patch)
  assert.equal(broken[0]!.ok, false)
  assert.equal(broken[0]!.skipped, undefined)
})

test('a harness that is not one is reported, not waited for', async () => {
  const junk = createProcessBackend(process.execPath, ['-e', "console.log('this is not json')"])
  await assert.rejects(junk.call('store.info', {}), /not JSON|exited/)
  await junk.close?.()
  const gone = createProcessBackend(process.execPath, ['-e', 'process.exit(3)'])
  await assert.rejects(gone.call('store.info', {}), /exited/)
  await gone.close?.()
})

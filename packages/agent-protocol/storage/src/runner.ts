// The shared scenario runner: drives any IStorageBackend through a scenario's steps and says what
// differed. A backend plugs in with a thin adapter (in process) or a harness (a program speaking
// JSON lines on stdio, see process-backend.ts); the scenarios and these checks are the same for
// every one.
import { isDeepStrictEqual } from 'node:util'
import { mismatch, pick, resolveVars, type Vars } from '../../src/matchers.ts'
import { StorageError, type IStorageBackend } from './contract.ts'
import { checkInvariants, checkTombstones, type Tables } from './invariants.ts'
import { expandMacros } from './macros.ts'
import type { IStorageScenario } from './scenario.ts'
import { createStorageContract, type IStorageContract } from './validate.ts'

export interface IStorageReport {
  scenario: string
  ok: boolean
  steps: number
  // What went wrong, each with the step it happened at (the first failure stops the scenario).
  failures: string[]
  // The optional operation the backend does not have: the scenario was not run to its end.
  skipped?: string
}

const errorOf = (e: unknown): { code: string; message: string } =>
  e instanceof StorageError
    ? { code: e.code, message: e.message }
    : typeof (e as { code?: unknown })?.code === 'string'
      ? { code: (e as { code: string }).code, message: String((e as Error).message) }
      : { code: 'internal', message: e instanceof Error ? e.message : String(e) }

const dumpOf = async (backend: IStorageBackend): Promise<Tables> =>
  ((await backend.call('conformance.dump', {})) as { tables: Tables }).tables

// A step that fails must leave the store as it found it, except where the operation is the
// opening itself.
const NO_ATOMIC_CHECK = new Set(['store.reopen', 'conformance.load'])

// The first table whose rows differ (for a person reading a failure).
const firstDifference = (before: Tables, after: Tables): string => {
  for (const name of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (!isDeepStrictEqual(before[name], after[name])) {
      return `${name} was ${JSON.stringify(before[name])}, is ${JSON.stringify(after[name])}`
    }
  }
  return 'something'
}

export const runStorageScenario = async (
  backend: IStorageBackend,
  scenario: IStorageScenario,
  contract: IStorageContract = createStorageContract(),
): Promise<IStorageReport> => {
  const failures: string[] = []
  const vars: Vars = {}
  let ran = 0
  const fail = (i: number, why: string): void => {
    failures.push(`step ${i + 1} (${scenario.steps[i]?.op}): ${why}`)
  }

  for (let i = 0; i < scenario.steps.length; i += 1) {
    const step = scenario.steps[i]!
    ran = i + 1
    if (!contract.hasOp(step.op)) {
      fail(i, 'no such operation in spec/ports.json')
      break
    }
    let args: Record<string, unknown>
    try {
      args = resolveVars(expandMacros(step.args ?? {}), vars) as Record<string, unknown>
    } catch (e) {
      fail(i, (e as Error).message)
      break
    }
    if (!step.raw) {
      const bad = contract.args(step.op, args)
      if (bad.length > 0) {
        fail(i, `arguments are not the operation's: ${bad.join('; ')}`)
        break
      }
    }
    const checkAtomic = step.error !== undefined && !NO_ATOMIC_CHECK.has(step.op)
    const before = checkAtomic ? await dumpOf(backend) : undefined

    let result: unknown
    let raised: { code: string; message: string } | undefined
    try {
      result = await backend.call(step.op, args)
    } catch (e) {
      raised = errorOf(e)
    }

    if (
      step.op === scenario.optional &&
      raised?.code === 'invalid_argument' &&
      raised.message === `not implemented: ${step.op}`
    ) {
      return { scenario: scenario.name, ok: true, steps: ran, failures, skipped: step.op }
    }

    if (step.error) {
      if (!raised) {
        fail(i, `expected the error ${step.error.code}, got an answer`)
        break
      }
      if (raised.code !== step.error.code) {
        fail(i, `expected the error ${step.error.code}, got ${raised.code}: ${raised.message}`)
        break
      }
      if (!contract.mayRaise(step.op, raised.code)) {
        fail(i, `${raised.code} is not an error ${step.op} may raise (spec/ports.json)`)
        break
      }
      if (step.error.message !== undefined) {
        const why = mismatch(raised.message, expandMacros(step.error.message), vars)
        if (why) {
          fail(i, `the error's message: ${why}`)
          break
        }
      }
      if (before) {
        const after = await dumpOf(backend)
        if (!isDeepStrictEqual(after, before)) {
          fail(i, `the failed operation changed the store: ${firstDifference(before, after)}`)
          break
        }
      }
      continue
    }

    if (raised) {
      fail(i, `failed with ${raised.code}: ${raised.message}`)
      break
    }
    const bad = contract.result(step.op, result)
    if (bad.length > 0) {
      fail(i, `the answer is not the operation's: ${bad.join('; ')}`)
      break
    }
    if (step.expect !== undefined) {
      const why = mismatch(result, expandMacros(step.expect), vars)
      if (why) {
        fail(i, why)
        break
      }
    }
    for (const [name, path] of Object.entries(step.capture ?? {})) {
      vars[name] = pick(result, path)
    }
  }

  if (failures.length === 0) {
    try {
      const dump = (await backend.call('conformance.dump', {})) as { tables: Tables }
      const bad = contract.dump(dump)
      if (bad.length > 0)
        failures.push(`the final dump is not a dump of the model: ${bad.join('; ')}`)
      else {
        const broken = [...checkInvariants(dump.tables), ...checkTombstones(dump.tables)]
        failures.push(...broken.map((p) => `invariant: ${p}`))
      }
    } catch (e) {
      failures.push(`the final dump failed: ${errorOf(e).message}`)
    }
  }
  return { scenario: scenario.name, ok: failures.length === 0, steps: ran, failures }
}

// Every scenario on a fresh backend each (the factory makes one; it is closed after).
export const runStorageScenarios = async (
  makeBackend: () => Promise<IStorageBackend> | IStorageBackend,
  scenarios: IStorageScenario[],
  contract: IStorageContract = createStorageContract(),
): Promise<IStorageReport[]> => {
  const reports: IStorageReport[] = []
  for (const scenario of scenarios) {
    const backend = await makeBackend()
    try {
      reports.push(await runStorageScenario(backend, scenario, contract))
    } finally {
      await backend.close?.()
    }
  }
  return reports
}

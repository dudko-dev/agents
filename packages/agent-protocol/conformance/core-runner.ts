// The CORE conformance runner: every scenario of conformance/core/scenarios against a HARNESS - a
// command that runs one agent core on a scenario (the contract: src/core-scenario.ts; README,
// "Core conformance"). The runner serves the scripted model itself.
//
//   node --experimental-strip-types conformance/core-runner.ts \
//     --harness "node --experimental-strip-types conformance/core/harness-node.ts" \
//     [--only <name>[,<name>]] [--json] [--timeout <ms>] [--verbose]
//
// Prints pass / fail per scenario (and, with --verbose, the events of a failed one); exits 1 when
// one fails.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { runCoreScenario, type ICoreScenarioResult } from '../src/core-conformance.ts'
import type { ICoreScenario } from '../src/core-scenario.ts'
import { PACKAGE_ROOT } from '../src/paths.ts'
import { startScriptedModel } from '../src/scripted-model.ts'

export const CORE_SCENARIOS_DIR = join(PACKAGE_ROOT, 'conformance', 'core', 'scenarios')

export const loadCoreScenarios = (dir = CORE_SCENARIOS_DIR): ICoreScenario[] =>
  readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as ICoreScenario)

export interface ICoreRunAllOptions {
  harness: string
  only?: string[]
  timeoutMs?: number
  cwd?: string
  verbose?: boolean
  print?: (line: string) => void
}

export const runCoreConformance = async (o: ICoreRunAllOptions): Promise<ICoreScenarioResult[]> => {
  const print = o.print ?? ((line: string) => console.log(line))
  const model = await startScriptedModel()
  const results: ICoreScenarioResult[] = []
  try {
    for (const scenario of loadCoreScenarios()) {
      if (o.only && !o.only.includes(scenario.name)) continue
      const started = Date.now()
      const r = await runCoreScenario(scenario, {
        harness: o.harness,
        model,
        ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}),
        ...(o.cwd ? { cwd: o.cwd } : {}),
      })
      results.push(r)
      print(
        `${r.ok ? 'pass' : 'FAIL'}  ${scenario.name}  ${r.core ?? '?'}  (${Date.now() - started} ms)`,
      )
      for (const f of r.failures) print(`      - ${f}`)
      if (!r.ok && o.verbose) {
        print(`      stages: ${r.stages.join(' ')}`)
        for (const e of r.events) print(`      ${JSON.stringify(e).slice(0, 240)}`)
        if (r.stderr.trim()) print(`      stderr: ${r.stderr.trim().slice(0, 2000)}`)
      }
    }
  } finally {
    await model.close()
  }
  const failed = results.filter((r) => !r.ok).length
  print(`${results.length - failed}/${results.length} core scenarios passed`)
  return results
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href
if (isMain) {
  const { values } = parseArgs({
    options: {
      harness: { type: 'string' },
      only: { type: 'string' },
      json: { type: 'boolean', default: false },
      verbose: { type: 'boolean', default: false },
      timeout: { type: 'string' },
    },
  })
  if (!values.harness) {
    console.error(
      'usage: conformance/core-runner.ts --harness "<command>" [--only a,b] [--json] [--verbose] [--timeout ms]',
    )
    process.exit(2)
  }
  const results = await runCoreConformance({
    harness: values.harness,
    verbose: values.verbose ?? false,
    ...(values.only ? { only: values.only.split(',') } : {}),
    ...(values.timeout ? { timeoutMs: Number(values.timeout) } : {}),
    ...(values.json ? { print: () => {} } : {}),
  })
  if (values.json) {
    console.log(
      JSON.stringify(
        results.map((r) => ({ name: r.name, core: r.core, ok: r.ok, failures: r.failures })),
        null,
        2,
      ),
    )
  }
  process.exit(results.every((r) => r.ok) ? 0 : 1)
}

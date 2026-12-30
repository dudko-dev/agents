// Every core scenario (conformance/core/scenarios) against a harness command.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  runCoreScenario,
  type ICoreMcpStarters,
  type ICoreScenarioResult,
} from './core-conformance.ts'
import type { ICoreScenario } from './core-scenario.ts'
import { PACKAGE_ROOT } from './paths.ts'
import { startScriptedModel } from './scripted-model.ts'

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
  // The MCP servers for the scenarios that have `mcp`; without them those are skipped.
  mcp?: ICoreMcpStarters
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
        ...(o.mcp ? { mcp: o.mcp } : {}),
      })
      results.push(r)
      if (r.skipped) {
        print(`skip  ${scenario.name}  (${r.skipped})`)
        continue
      }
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
  const skipped = results.filter((r) => r.skipped).length
  const ran = results.length - skipped
  const failed = results.filter((r) => !r.ok).length
  print(`${ran - failed}/${ran} core scenarios passed${skipped > 0 ? `, ${skipped} skipped` : ''}`)
  return results
}

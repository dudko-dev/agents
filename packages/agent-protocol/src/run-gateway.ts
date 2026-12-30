// Every gateway scenario (conformance/scenarios) against ANY gateway: the runner serves the model
// the gateway's agent calls, and checks every HTTP answer and frame against the documents.
import { runScenario, type IScenarioResult } from './conformance.ts'
import { loadScenarios } from './paths.ts'
import { startScriptedModel } from './scripted-model.ts'
import { createContract } from './validate.ts'

export interface IRunAllOptions {
  gateway: string
  model: string
  token?: string
  only?: string[]
  timeoutMs?: number
  // Lines of the report (default: stdout).
  print?: (line: string) => void
}

// Runs every scenario (or `only` those) in file order, one after the other.
export const runConformance = async (o: IRunAllOptions): Promise<IScenarioResult[]> => {
  const print = o.print ?? ((line: string) => console.log(line))
  const url = new URL(o.model)
  const model = await startScriptedModel({
    port: Number(url.port || (url.protocol === 'https:' ? 443 : 80)),
    host: url.hostname,
    basePath: url.pathname,
  })
  const contract = createContract()
  const results: IScenarioResult[] = []
  try {
    for (const scenario of loadScenarios()) {
      if (o.only && !o.only.includes(scenario.name)) continue
      const started = Date.now()
      const result = await runScenario(scenario, {
        gateway: o.gateway,
        model,
        validators: contract,
        ...(o.token ? { headers: { authorization: `Bearer ${o.token}` } } : {}),
        ...(o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}),
      })
      results.push(result)
      print(`${result.ok ? 'pass' : 'FAIL'}  ${scenario.name}  (${Date.now() - started} ms)`)
      for (const f of result.failures) print(`      - ${f.replace(/\n/g, '\n        ')}`)
    }
  } finally {
    await model.close()
  }
  const failed = results.filter((r) => !r.ok).length
  print(`${results.length - failed}/${results.length} scenarios passed`)
  return results
}

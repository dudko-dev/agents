// The conformance runner: every scenario of conformance/scenarios against ANY gateway - Node, Go,
// Rust, whatever serves the API - whose agent uses the conformance profile (README) on the model
// this runner serves.
//
//   node --experimental-strip-types conformance/server-runner.ts \
//     --gateway http://127.0.0.1:4000 --model http://127.0.0.1:4100/v1 [--token <bearer>] \
//     [--only <name>[,<name>]] [--json] [--timeout <ms>]
//
// `--model` is where the runner LISTENS: the OpenAPI-compatible base URL the gateway's agent was
// configured with (start the runner's model there, then the gateway - or the gateway first: it
// calls the model only once a scenario runs). It prints pass / fail per scenario and exits 1 when
// one fails. Every HTTP answer and every frame is also checked against spec/openapi.yaml and
// spec/events.schema.json.
import { parseArgs } from 'node:util'
import { runScenario, type IScenarioResult } from '../src/conformance.ts'
import { loadScenarios } from '../src/paths.ts'
import { startScriptedModel } from '../src/scripted-model.ts'
import { createContract } from '../src/validate.ts'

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

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href
if (isMain) {
  const { values } = parseArgs({
    options: {
      gateway: { type: 'string' },
      model: { type: 'string' },
      token: { type: 'string' },
      only: { type: 'string' },
      json: { type: 'boolean', default: false },
      timeout: { type: 'string' },
    },
  })
  if (!values.gateway || !values.model) {
    console.error(
      'usage: conformance/server-runner.ts --gateway <base URL> --model <OpenAI-compatible base URL to serve> [--token <bearer>] [--only a,b] [--json] [--timeout ms]',
    )
    process.exit(2)
  }
  const results = await runConformance({
    gateway: values.gateway,
    model: values.model,
    ...(values.token ? { token: values.token } : {}),
    ...(values.only ? { only: values.only.split(',') } : {}),
    ...(values.timeout ? { timeoutMs: Number(values.timeout) } : {}),
    ...(values.json ? { print: () => {} } : {}),
  })
  if (values.json) {
    console.log(
      JSON.stringify(
        results.map((r) => ({ name: r.name, ok: r.ok, failures: r.failures })),
        null,
        2,
      ),
    )
  }
  process.exit(results.every((r) => r.ok) ? 0 : 1)
}

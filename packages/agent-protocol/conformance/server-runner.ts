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
import { commandExit, gatewayCommand } from '../src/commands.ts'
import { isMainModule } from '../src/is-main.ts'

export { runConformance, type IRunAllOptions } from '../src/run-gateway.ts'

if (isMainModule(import.meta.url)) commandExit(gatewayCommand(process.argv.slice(2)))

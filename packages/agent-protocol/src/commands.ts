// The command lines of the three runners: `agent-protocol gateway | storage | core` (cli.ts), and
// the repository's runner scripts. Each answers an exit code: 0 everything that ran passed, 1
// something did not, 2 the command line is wrong.
import { parseArgs } from 'node:util'
import { createMemoryBackend } from '../storage/reference/memory.ts'
import { loadStorageScenarios } from '../storage/src/paths.ts'
import { createProcessBackend } from '../storage/src/process-backend.ts'
import { runStorageScenarios } from '../storage/src/runner.ts'
import type { ICoreMcpStarters } from './core-conformance.ts'
import { loadScenarios } from './paths.ts'
import { loadCoreScenarios, runCoreConformance } from './run-core.ts'
import { runConformance } from './run-gateway.ts'

export const GATEWAY_HELP = `agent-protocol gateway - the gateway scenarios against a running gateway

Usage:
  agent-protocol gateway --gateway <url> --model <url> [options]

  --gateway <url>   the gateway's base URL, e.g. http://127.0.0.1:4000
  --model <url>     where the runner LISTENS: the OpenAI-compatible base URL the gateway's agent
                    is configured with, e.g. http://127.0.0.1:4100/v1
  --token <bearer>  sent as \`authorization: Bearer <token>\` on every request
  --only <a,b>      only these scenarios
  --timeout <ms>    the bound of one wait (default 20000)
  --json            the results as JSON instead of lines
  -h, --help        this help

The gateway's agent must use the conformance profile (README, "Implementing a backend").
Every HTTP answer and every event frame is also checked against the OpenAPI document and the
events schema. Exit code: 0 all passed, 1 a scenario failed, 2 a wrong command line.`

export const STORAGE_HELP = `agent-protocol storage - the storage contract's scenarios against a backend

Usage:
  agent-protocol storage [options]                     the reference backend, in memory
  agent-protocol storage [options] -- <command...>     your backend, over stdio

  --scenario <name>   only this scenario (may be repeated)
  --require-all       a scenario skipped for a missing optional operation fails
  -h, --help          this help

<command...> starts a harness that reads one JSON request a line on stdin and writes one answer a
line on stdout (storage/README.md, "Writing a backend").
Exit code: 0 all that ran passed, 1 a scenario failed, 2 a wrong command line.`

export const CORE_HELP = `agent-protocol core - the core scenarios against an agent core's harness

Usage:
  agent-protocol core --harness "<command>" [options]

  --harness <command>  runs one scenario, given on stdin (README, "Core conformance")
  --only <a,b>         only these scenarios
  --timeout <ms>       the bound of one harness run (default 60000)
  --require-all        a skipped scenario fails
  --verbose            also the events and stderr of a failed scenario
  --json               the results as JSON instead of lines
  -h, --help           this help

Exit code: 0 all that ran passed, 1 a scenario failed, 2 a wrong command line.`

class UsageError extends Error {}

const usage = (why: string): never => {
  throw new UsageError(why)
}

const namesIn = (
  given: string | undefined,
  known: readonly { name: string }[],
): string[] | undefined => {
  if (given === undefined) return undefined
  const names = given.split(',').filter((n) => n !== '')
  const unknown = names.filter((n) => !known.some((k) => k.name === n))
  if (names.length === 0 || unknown.length > 0) {
    usage(
      `no such scenario: ${unknown.join(', ') || given}; there are: ${known.map((k) => k.name).join(', ')}`,
    )
  }
  return names
}

const millis = (given: string | undefined): number | undefined => {
  if (given === undefined) return undefined
  const ms = Number(given)
  if (!Number.isInteger(ms) || ms <= 0) usage(`--timeout takes a number of milliseconds: ${given}`)
  return ms
}

const httpUrl = (flag: string, given: string): string => {
  if (!/^https?:\/\//i.test(given)) usage(`${flag} takes an http(s) URL: ${given}`)
  return given
}

const gateway = async (args: string[]): Promise<number> => {
  const { values } = parseArgs({
    args,
    options: {
      gateway: { type: 'string' },
      model: { type: 'string' },
      token: { type: 'string' },
      only: { type: 'string' },
      json: { type: 'boolean', default: false },
      timeout: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  })
  if (values.help) {
    console.log(GATEWAY_HELP)
    return 0
  }
  if (!values.gateway || !values.model) usage('--gateway and --model are required')
  const only = namesIn(values.only, loadScenarios())
  const timeoutMs = millis(values.timeout)
  const results = await runConformance({
    gateway: httpUrl('--gateway', values.gateway!),
    model: httpUrl('--model', values.model!),
    ...(values.token ? { token: values.token } : {}),
    ...(only ? { only } : {}),
    ...(timeoutMs ? { timeoutMs } : {}),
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
  return results.every((r) => r.ok) ? 0 : 1
}

const storage = async (args: string[]): Promise<number> => {
  const dash = args.indexOf('--')
  const own = dash === -1 ? args : args.slice(0, dash)
  const harness = dash === -1 ? [] : args.slice(dash + 1)
  const { values } = parseArgs({
    args: own,
    options: {
      scenario: { type: 'string', multiple: true },
      'require-all': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) {
    console.log(STORAGE_HELP)
    return 0
  }
  const all = loadStorageScenarios()
  const only = values.scenario ?? []
  const unknown = only.filter((n) => !all.some((s) => s.name === n))
  if (unknown.length > 0) {
    usage(
      `no such scenario: ${unknown.join(', ')}; there are: ${all.map((s) => s.name).join(', ')}`,
    )
  }
  const scenarios = only.length > 0 ? all.filter((s) => only.includes(s.name)) : all
  const make =
    harness.length > 0
      ? () => createProcessBackend(harness[0]!, harness.slice(1))
      : () => createMemoryBackend()
  const reports = await runStorageScenarios(make, scenarios)
  for (const r of reports) {
    if (r.skipped) console.log(`skip ${r.scenario} (${r.skipped} is not implemented)`)
    else console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.scenario}`)
    for (const f of r.failures) console.log(`       ${f}`)
  }
  const skipped = reports.filter((r) => r.skipped).map((r) => r.scenario)
  const ran = reports.length - skipped.length
  const failed = reports.filter((r) => !r.ok).length
  const rest = skipped.length > 0 ? `, ${skipped.length} skipped: ${skipped.join(', ')}` : ''
  console.log(`${ran - failed}/${ran} scenarios passed${rest}`)
  return failed === 0 && !(values['require-all'] && skipped.length > 0) ? 0 : 1
}

const core = async (args: string[], mcp: ICoreMcpStarters | undefined): Promise<number> => {
  const { values } = parseArgs({
    args,
    options: {
      harness: { type: 'string' },
      only: { type: 'string' },
      json: { type: 'boolean', default: false },
      verbose: { type: 'boolean', default: false },
      timeout: { type: 'string' },
      'require-all': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  })
  if (values.help) {
    console.log(CORE_HELP)
    return 0
  }
  if (!values.harness) usage('--harness is required')
  const only = namesIn(values.only, loadCoreScenarios())
  const timeoutMs = millis(values.timeout)
  const results = await runCoreConformance({
    harness: values.harness!,
    verbose: values.verbose,
    ...(mcp ? { mcp } : {}),
    ...(only ? { only } : {}),
    ...(timeoutMs ? { timeoutMs } : {}),
    ...(values.json ? { print: () => {} } : {}),
  })
  if (values.json) {
    console.log(
      JSON.stringify(
        results.map((r) => ({
          name: r.name,
          core: r.core,
          ok: r.ok,
          failures: r.failures,
          ...(r.skipped ? { skipped: r.skipped } : {}),
        })),
        null,
        2,
      ),
    )
  }
  const failed = results.some((r) => !r.ok)
  return failed || (values['require-all'] && results.some((r) => r.skipped)) ? 1 : 0
}

// A wrong command line (ours, or one `parseArgs` refuses) is said with the help's hint and is 2.
const answer = async (name: string, run: () => Promise<number>): Promise<number> => {
  try {
    return await run()
  } catch (e) {
    const err = e as Error & { code?: string }
    if (!(err instanceof UsageError) && !err.code?.startsWith('ERR_PARSE_ARGS')) throw err
    console.error(`${err.message}\nSee: agent-protocol ${name} --help`)
    return 2
  }
}

export const gatewayCommand = (args: string[]): Promise<number> =>
  answer('gateway', () => gateway(args))

export const storageCommand = (args: string[]): Promise<number> =>
  answer('storage', () => storage(args))

export const coreCommand = (args: string[], mcp?: ICoreMcpStarters): Promise<number> =>
  answer('core', () => core(args, mcp))

// Ends the process with a command's answer, once what it printed has left.
export const commandExit = (command: Promise<number>): void => {
  command.then(
    (code) => process.stdout.write('', () => process.exit(code)),
    (e: unknown) => {
      console.error(e)
      process.exit(1)
    },
  )
}

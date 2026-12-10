// The core-conformance runner's engine: one scenario (conformance/core/scenarios/*.json) against a
// harness COMMAND (any language: the contract is src/core-scenario.ts). It serves the scenario's
// model rules on the scripted model, spawns the harness with the scenario on stdin and the model's
// URL in the environment, reads its lines, and checks the events, the result and the stages the
// model was asked - the common expectation, then the one for the harness's own core, if any.
import { spawn } from 'node:child_process'
import { PROTOCOL_VERSION } from './conformance.ts'
import {
  MCP_SERVERS_ENV,
  MODEL_ID_ENV,
  MODEL_URL_ENV,
  type ICoreExpect,
  type ICoreMcpServerEnv,
  type ICoreScenario,
} from './core-scenario.ts'
import { mismatch } from './matchers.ts'
import { stageOf, type IScriptedModel } from './scripted-model.ts'

export interface ICoreScenarioResult {
  name: string
  ok: boolean
  failures: string[]
  // The harness's `core` (its first line), when it said.
  core?: string
  version?: string
  events: Record<string, unknown>[]
  result?: unknown
  error?: string
  stages: string[]
  stderr: string
}

export interface ICoreRunOptions {
  harness: string
  model: IScriptedModel
  // The harness's bound (default 60 s).
  timeoutMs?: number
  cwd?: string
}

// The test MCP server (`packages/test-servers`), loaded only for a scenario that has `mcp`. By a
// specifier the compiler does not follow: that package's source is checked by its own tsconfig.
interface ILocalMcpServerLike {
  url: string
  sseUrl?: string
  sseFaults?: Record<string, unknown>
  close: () => Promise<void>
}
const TEST_SERVERS: string = '@dudko.dev/test-servers'
const startMcpServer = async (opts: {
  protocol: 'legacy' | 'modern'
  instructions?: string
  sse?: boolean
  skills?: boolean
}): Promise<ILocalMcpServerLike> => {
  const mod = (await import(TEST_SERVERS)) as {
    startLocalMcpServer: (o: typeof opts) => Promise<ILocalMcpServerLike>
  }
  return mod.startLocalMcpServer(opts)
}

// The IdP, the enterprise authorization server and the MCP server behind it (the test servers'
// CLI setup: client secrets on both hops).
interface IEnterpriseInfoLike {
  idp: { tokenEndpoint: string; issuer: string; clientId: string; clientSecret: string }
  as: { issuer: string; clientId: string; clientSecret: string }
  mcp: { url: string }
}
const startEnterprise = async (
  protocol: 'legacy' | 'modern',
): Promise<{
  info: IEnterpriseInfoLike & { idp: { idTokenEndpoint: string } }
  close: () => Promise<void>
}> => {
  const mod = (await import(`${TEST_SERVERS}/cli`)) as {
    parseCliArgs: (argv: string[]) => unknown
    startFromCli: (args: unknown) => Promise<{
      info: IEnterpriseInfoLike & { idp: { idTokenEndpoint: string } }
      close: () => Promise<void>
    }>
  }
  return mod.startFromCli(mod.parseCliArgs(['--idp', '--as', '--mcp', '--protocol', protocol]))
}

const runHarness = (
  o: ICoreRunOptions,
  scenario: ICoreScenario,
  mcpServers: Record<string, ICoreMcpServerEnv>,
): Promise<{ stdout: string; stderr: string; code: number | null; timedOut: boolean }> =>
  new Promise((resolve, reject) => {
    const child = spawn(o.harness, {
      shell: true,
      cwd: o.cwd ?? process.cwd(),
      env: {
        ...process.env,
        [MODEL_URL_ENV]: o.model.baseURL,
        [MODEL_ID_ENV]: 'conformance',
        ...(Object.keys(mcpServers).length > 0
          ? { [MCP_SERVERS_ENV]: JSON.stringify(mcpServers) }
          : {}),
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGKILL')
    }, o.timeoutMs ?? 60_000)
    child.stdout.setEncoding('utf8').on('data', (c: string) => (stdout += c))
    child.stderr.setEncoding('utf8').on('data', (c: string) => (stderr += c))
    child.on('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ stdout, stderr, code, timedOut })
    })
    child.stdin.end(JSON.stringify(scenario))
  })

// Every expected entry in order, as a subsequence of `actual` (failures appended).
const inOrder = (
  what: string,
  actual: unknown[],
  expected: unknown[] | undefined,
  failures: string[],
): void => {
  let at = 0
  for (const want of expected ?? []) {
    let found = -1
    for (let k = at; k < actual.length; k += 1) {
      if (mismatch(actual[k], want) === undefined) {
        found = k
        break
      }
    }
    if (found < 0) {
      const near = actual
        .slice(at)
        .map((e) => (typeof e === 'string' ? e : (e as { type?: string })?.type))
        .join(', ')
      failures.push(
        `${what}: expected ${JSON.stringify(want)} after position ${at} (then: ${near})`,
      )
      return
    }
    at = found + 1
  }
}

const check = (
  label: string,
  expect: ICoreExpect,
  out: { events: Record<string, unknown>[]; result: unknown; stages: string[] },
  failures: string[],
): void => {
  inOrder(`${label}events`, out.events, expect.events, failures)
  for (const never of expect.absent ?? []) {
    const hit = out.events.find((e) => mismatch(e, never) === undefined)
    if (hit)
      failures.push(
        `${label}unexpected event ${JSON.stringify(never)}: ${JSON.stringify(hit).slice(0, 300)}`,
      )
  }
  if (expect.result !== undefined) {
    const why = mismatch(out.result, expect.result)
    if (why) failures.push(`${label}result ${why}`)
  }
  inOrder(`${label}stages`, out.stages, expect.stages, failures)
}

export const runCoreScenario = async (
  scenario: ICoreScenario,
  o: ICoreRunOptions,
): Promise<ICoreScenarioResult> => {
  const failures: string[] = []
  const events: Record<string, unknown>[] = []
  let core: string | undefined
  let version: string | undefined
  let result: unknown
  let error: string | undefined
  if (scenario.protocolVersion !== PROTOCOL_VERSION) {
    failures.push(
      `protocolVersion ${scenario.protocolVersion}: this runner speaks ${PROTOCOL_VERSION}`,
    )
    return { name: scenario.name, ok: false, failures, events, stages: [], stderr: '' }
  }
  o.model.use(scenario.model)
  // The scenario's MCP servers: started for this run only, closed after it.
  const started: { close: () => Promise<void> }[] = []
  const mcpServers: Record<string, ICoreMcpServerEnv> = {}
  let run: Awaited<ReturnType<typeof runHarness>>
  try {
    for (const [name, server] of Object.entries(scenario.mcp?.servers ?? {})) {
      if (server.auth === 'enterprise') {
        const ent = await startEnterprise(server.protocol ?? 'legacy')
        started.push(ent)
        const { idp, as, mcp } = ent.info
        mcpServers[name] = {
          url: mcp.url,
          protocol: server.protocol ?? 'legacy',
          enterprise: {
            idTokenEndpoint: idp.idTokenEndpoint,
            idp: {
              tokenEndpoint: idp.tokenEndpoint,
              issuer: idp.issuer,
              clientId: idp.clientId,
              clientSecret: idp.clientSecret,
            },
            as: { issuer: as.issuer, clientId: as.clientId, clientSecret: as.clientSecret },
          },
        }
        continue
      }
      const mcp = await startMcpServer({
        protocol: server.protocol ?? 'legacy',
        ...(server.instructions ? { instructions: server.instructions } : {}),
        ...(server.transport === 'sse' ? { sse: true } : {}),
        ...(server.skills ? { skills: true } : {}),
      })
      started.push(mcp)
      if (server.transport === 'sse' && !mcp.sseUrl) throw new Error('no HTTP+SSE endpoint')
      if (server.sseFaults) Object.assign(mcp.sseFaults ?? {}, server.sseFaults)
      mcpServers[name] =
        server.transport === 'sse'
          ? { url: mcp.sseUrl!, protocol: 'legacy', transport: 'sse' }
          : {
              url: mcp.url,
              protocol: server.protocol ?? 'legacy',
              ...(server.skills ? { skills: true } : {}),
            }
    }
    run = await runHarness(o, scenario, mcpServers)
  } finally {
    await Promise.allSettled(started.map((m) => m.close()))
  }
  const stages = o.model.requests().map(stageOf)
  if (run.timedOut) failures.push(`the harness did not finish within ${o.timeoutMs ?? 60_000} ms`)
  if (run.code !== 0 && !run.timedOut) failures.push(`the harness exited with ${run.code}`)
  const lines = run.stdout.split('\n').filter((l) => l.trim())
  for (const [i, text] of lines.entries()) {
    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(text) as Record<string, unknown>
    } catch {
      failures.push(`stdout line ${i + 1} is not JSON: ${text.slice(0, 200)}`)
      continue
    }
    const keys = Object.keys(parsed)
    if (keys.length !== 1) {
      failures.push(`stdout line ${i + 1}: one of harness / event / result / error, got ${keys}`)
      continue
    }
    if ('harness' in parsed) {
      const h = parsed.harness as { core?: unknown; version?: unknown }
      if (i !== 0) failures.push('the harness line must come first')
      if (typeof h?.core === 'string') core = h.core
      if (typeof h?.version === 'string') version = h.version
    } else if ('event' in parsed) {
      const e = parsed.event as Record<string, unknown>
      if (!e || typeof e !== 'object' || typeof e.type !== 'string') {
        failures.push(`stdout line ${i + 1}: an event without a type`)
      } else {
        if (result !== undefined || error !== undefined) failures.push('an event after the result')
        events.push(e)
      }
    } else if ('result' in parsed) {
      if (i !== lines.length - 1) failures.push('the result must be the last line')
      result = parsed.result
    } else if ('error' in parsed) {
      if (i !== lines.length - 1) failures.push('the error must be the last line')
      error = String((parsed.error as { message?: unknown })?.message ?? parsed.error)
    } else {
      failures.push(`stdout line ${i + 1}: unknown key ${keys[0]}`)
    }
  }
  if (error !== undefined) failures.push(`the run threw: ${error}`)
  else if (result === undefined) failures.push('the harness printed no result')
  const out = { events, result, stages }
  check('', scenario.expect, out, failures)
  const own = core ? scenario.expect.cores?.[core] : undefined
  if (own) check(`[${core}] `, own, out, failures)
  return {
    name: scenario.name,
    ok: failures.length === 0,
    failures,
    ...(core ? { core } : {}),
    ...(version ? { version } : {}),
    events,
    ...(result !== undefined ? { result } : {}),
    ...(error !== undefined ? { error } : {}),
    stages,
    stderr: run.stderr,
  }
}

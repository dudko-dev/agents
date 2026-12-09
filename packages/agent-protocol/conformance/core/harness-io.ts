// What both TypeScript harnesses share: read the scenario from stdin, print lines as the harness
// contract says (src/core-scenario.ts). A harness in another language does the same in its own.
import {
  MCP_SERVERS_ENV,
  MODEL_ID_ENV,
  MODEL_URL_ENV,
  type ICoreMcpServerEnv,
  type ICoreScenario,
} from '../../src/core-scenario.ts'

export const readScenario = async (): Promise<ICoreScenario> => {
  const chunks: Buffer[] = []
  for await (const c of process.stdin) chunks.push(c as Buffer)
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as ICoreScenario
}

export const modelEnv = (): { baseURL: string; model: string } => {
  const baseURL = process.env[MODEL_URL_ENV]
  if (!baseURL) throw new Error(`${MODEL_URL_ENV} is not set`)
  return { baseURL, model: process.env[MODEL_ID_ENV] ?? 'conformance' }
}

// The scenario's MCP servers the runner started: name -> URL and revision ('legacy' | 'modern').
export const mcpServersEnv = (): Record<string, IMcpServerEnv> => {
  const raw = process.env[MCP_SERVERS_ENV]
  return raw ? (JSON.parse(raw) as Record<string, IMcpServerEnv>) : {}
}

// One server: its URL (the stream's, with `transport: 'sse'`), its revision and transport, and
// with `enterprise` what an enterprise-managed provider is made of.
export type IMcpServerEnv = ICoreMcpServerEnv

// The enterprise server's ID token: fetched afresh each time the core asks (its single sign-on).
export const fetchIdToken = async (endpoint: string): Promise<string> => {
  const res = await fetch(endpoint)
  const body = (await res.json()) as { id_token?: unknown }
  if (typeof body.id_token !== 'string') throw new Error('the test IdP gave no ID token')
  return body.id_token
}

const replacer = (_key: string, value: unknown): unknown =>
  value instanceof Error ? { name: value.name, message: value.message } : value

// One line of the contract on stdout.
export const line = (value: unknown): void => {
  process.stdout.write(`${JSON.stringify(value, replacer)}\n`)
}

// Runs the harness: prints its name, then whatever `run` prints, then the result or the error.
export const harness = async (
  core: { core: string; version: string },
  run: (scenario: ICoreScenario, emit: (event: unknown) => void) => Promise<unknown>,
): Promise<void> => {
  // The AI SDK's warnings go to the console: not on stdout, whatever they say.
  ;(globalThis as { AI_SDK_LOG_WARNINGS?: boolean }).AI_SDK_LOG_WARNINGS = false
  console.log = (...args: unknown[]) => console.error(...args)
  console.info = console.log
  const scenario = await readScenario()
  line({ harness: core })
  try {
    const result = await run(scenario, (event) => line({ event }))
    line({ result })
  } catch (err) {
    line({ error: { message: err instanceof Error ? err.message : String(err) } })
  }
}

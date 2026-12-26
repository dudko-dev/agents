// The end-to-end harness: the Worker under `wrangler dev` (local only: workerd with the Durable
// Objects and Workflows of Miniflare, state under a temporary `--persist-to`, nothing deployed, no
// account) and the agent package's scripted OpenAI-compatible model (no provider, no key).
// apps/studio's Playwright tests start the executor with this file too.
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  agentEnv,
  startLocalOpenAI,
  type ILocalOpenAI,
  type Script,
} from '../tests/helpers/script.ts'

export const ROOT = fileURLToPath(new URL('..', import.meta.url))
export const TOKEN = 'e2e-operator-token-0123456789abcdef'

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const s = createServer()
    s.on('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port
      s.close(() => resolve(port))
    })
  })

export const until = async <T>(
  what: string,
  fn: () => Promise<T | undefined | false> | T | undefined | false,
  timeoutMs = 60_000,
  everyMs = 100,
): Promise<T> => {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const v = await fn()
    if (v !== undefined && v !== false) return v as T
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, everyMs))
  }
}

export interface IExecutor {
  base: string
  model: ILocalOpenAI
  output: () => string
  stop: () => Promise<void>
}

const WRANGLER = join(ROOT, 'node_modules', '.bin', 'wrangler')

export const startExecutor = async (
  script: Script,
  vars: Record<string, string> = {},
): Promise<IExecutor> => {
  const model = await startLocalOpenAI(script)
  const persist = mkdtempSync(join(tmpdir(), 'pipelines-e2e-'))
  const port = Number(process.env.EXECUTOR_PORT) || (await freePort())
  const inspector = await freePort()
  const all = {
    LOG_LEVEL: 'warn',
    OPERATOR_TOKENS: TOKEN,
    CORS_ORIGINS: '',
    NODE_MAX_ATTEMPTS: '2',
    SSE_KEEPALIVE_MS: '1000',
    ...agentEnv(model.baseURL),
    ...vars,
  }
  const args = [
    'dev',
    '--port',
    String(port),
    '--ip',
    '127.0.0.1',
    '--inspector-port',
    String(inspector),
    '--persist-to',
    persist,
    '--show-interactive-dev-session=false',
    ...Object.entries(all).flatMap(([k, v]) => ['--var', `${k}:${v}`]),
  ]
  const child: ChildProcess = spawn(WRANGLER, args, {
    cwd: ROOT,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false', NO_UPDATE_NOTIFIER: '1' },
  })
  let out = ''
  const onData = (b: Buffer): void => {
    out += b.toString()
    if (process.env.E2E_VERBOSE) process.stderr.write(b)
  }
  child.stdout!.on('data', onData)
  child.stderr!.on('data', onData)
  const kill = async (): Promise<void> => {
    if (child.exitCode !== null || child.signalCode !== null) return
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
    try {
      process.kill(-child.pid!, 'SIGKILL')
    } catch {
      // gone already
    }
    await exited
  }
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`wrangler dev did not start:\n${out}`)),
        90_000,
      )
      const check = (): void => {
        if (out.includes('Ready on')) {
          clearTimeout(timer)
          resolve()
        }
      }
      child.stdout!.on('data', check)
      child.stderr!.on('data', check)
      child.once('exit', (code) => {
        clearTimeout(timer)
        reject(new Error(`wrangler dev exited ${code}:\n${out}`))
      })
    })
    const base = `http://127.0.0.1:${port}`
    await until('the executor answers', async () => {
      const res = await fetch(`${base}/v1/health`, {
        headers: { authorization: `Bearer ${TOKEN}` },
      }).catch(() => undefined)
      return res?.status === 200 || undefined
    })
    return {
      base,
      model,
      output: () => out,
      stop: async () => {
        await kill()
        await model.close()
        rmSync(persist, { recursive: true, force: true })
      },
    }
  } catch (err) {
    await kill()
    await model.close()
    rmSync(persist, { recursive: true, force: true })
    throw err
  }
}

export const api = (base: string) => {
  const headers = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
    const text = await res.text()
    return { status: res.status, body: (text ? JSON.parse(text) : {}) as Record<string, any> }
  }
  return {
    get: (path: string) => call('GET', path),
    post: (path: string, body?: unknown) => call('POST', path, body),
    // A run's view until `ok` says so.
    run: (runId: string, ok: (v: Record<string, any>) => boolean, timeoutMs = 90_000) =>
      until(
        `run ${runId}`,
        async () => {
          const r = await call('GET', `/v1/runs/${runId}`)
          return r.status === 200 && ok(r.body) ? r.body : undefined
        },
        timeoutMs,
        200,
      ),
  }
}

// The frames of a run's event stream until it ends (the run is over) - or `limitMs`.
export const readEvents = async (
  base: string,
  runId: string,
  after = 0,
  limitMs = 60_000,
): Promise<Record<string, any>[]> => {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), limitMs)
  try {
    const res = await fetch(`${base}/v1/runs/${runId}/events`, {
      headers: { authorization: `Bearer ${TOKEN}`, 'last-event-id': String(after) },
      signal: ctrl.signal,
    })
    const text = await res.text()
    return text
      .split('\n\n')
      .map((f) => /^data: (.*)$/m.exec(f)?.[1])
      .filter((d): d is string => Boolean(d))
      .map((d) => JSON.parse(d) as Record<string, any>)
  } finally {
    clearTimeout(timer)
  }
}

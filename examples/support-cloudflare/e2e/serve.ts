// The e2e's server (Playwright's webServer): the scripted model + siteverify (scripted.ts) on
// SCRIPTED_PORT, and the Worker under `wrangler dev` on WORKER_PORT with the demo page - local
// only: the local config (no AI binding), state under a temporary --persist-to, nothing deployed,
// no account, obvious fake secrets. The e-mails the Worker sends land as .eml files (Miniflare's
// send_email): their paths are read off wrangler's output and served at /emails, as text.
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startScripted } from './scripted.ts'
// @ts-expect-error - scripts without types
import { writeLocalConfig } from '../scripts/local-config.mjs'
// @ts-expect-error - scripts without types
import { vendor } from '../scripts/vendor.mjs'

export const WORKER_PORT = 8791
export const SCRIPTED_PORT = 8792
export const ORIGIN = `http://localhost:${WORKER_PORT}`
export const SCRIPTED = `http://127.0.0.1:${SCRIPTED_PORT}`

export const VARS: Record<string, string> = {
  LOG_LEVEL: 'warn',
  VISITOR_SECRET: 'e2e-visitor-secret-not-real-0123456789abcdef',
  CORS_ORIGINS: ORIGIN,
  // Generous for the address (every test is 127.0.0.1), tight for one visitor (the 429 test).
  VISITOR_USER_MESSAGES_PER_MINUTE: '1',
  VISITOR_USER_MESSAGES_BURST: '4',
  VISITOR_IP_MESSAGES_PER_MINUTE: '1000',
  VISITOR_IP_MESSAGES_BURST: '1000',
  VISITOR_NET_MESSAGES_PER_MINUTE: '1000',
  VISITOR_NET_MESSAGES_BURST: '1000',
  VISITOR_ALL_MESSAGES_PER_MINUTE: '1000',
  VISITOR_ALL_MESSAGES_PER_DAY: '100000',
  SUPPORT_AGENT_BASE_URL: `${SCRIPTED}/v1`,
  SUPPORT_AGENT_ANTHROPIC_API_KEY: 'not-a-real-key',
  SUPPORT_AGENT_TURNSTILE_SECRET: 'not-a-real-secret',
  SUPPORT_AGENT_TURNSTILE_VERIFY_URL: `${SCRIPTED}/siteverify`,
  SUPPORT_AGENT_TURNSTILE_HOSTNAMES: 'localhost',
  SUPPORT_AGENT_AUTHOR_EMAIL: 'author@e2e-owner.dev',
  SUPPORT_AGENT_EMAIL_FROM: 'support@e2e-owner.dev',
  SUPPORT_AGENT_ASN_PER_MINUTE: '1000',
  SUPPORT_AGENT_ASN_BURST: '1000',
  TURN_TIMEOUT_MS: '60000',
  TURN_MAX_ATTEMPTS: '1',
  SSE_KEEPALIVE_MS: '1000',
}

const root = join(import.meta.dirname, '..')
const persist = mkdtempSync(join(tmpdir(), 'support-cf-e2e-'))
const emailFiles: string[] = []
const scripted = await startScripted(SCRIPTED_PORT, () =>
  emailFiles.map((f) => readFileSync(f, 'utf8')),
)
vendor()
const config = writeLocalConfig()
const child = spawn(
  join(root, 'node_modules', '.bin', 'wrangler'),
  [
    'dev',
    '--config',
    config,
    '--assets',
    'public',
    '--port',
    String(WORKER_PORT),
    '--ip',
    '127.0.0.1',
    '--persist-to',
    persist,
    '--show-interactive-dev-session=false',
    ...Object.entries(VARS).flatMap(([k, v]) => ['--var', `${k}:${v}`]),
  ],
  {
    // Not detached: wrangler and its workerd stay in this process' group, which Playwright ends.
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      WRANGLER_SEND_METRICS: 'false',
      NO_UPDATE_NOTIFIER: '1',
      NO_PROXY: '127.0.0.1,localhost',
      no_proxy: '127.0.0.1,localhost',
    },
  },
)
let out = ''
const onData = (b: Buffer): void => {
  const text = b.toString()
  out += text
  for (const m of text.matchAll(/Email: (\S+\.eml)/g)) emailFiles.push(m[1]!)
  if (process.env.E2E_VERBOSE) process.stderr.write(b)
}
child.stdout!.on('data', onData)
child.stderr!.on('data', onData)
child.on('exit', (code) => {
  process.stderr.write(`wrangler dev exited ${code}\n${out.slice(-4000)}\n`)
  process.exit(1)
})
const stop = (): void => {
  try {
    child.kill('SIGKILL')
  } catch {
    // gone
  }
  rmSync(persist, { recursive: true, force: true })
  void scripted.close()
  process.exit(0)
}
process.on('SIGTERM', stop)
process.on('SIGINT', stop)

// The Worker `agent-support`: the support chat of agent.dudko.dev. The swarm runtime of
// examples/swarm-cloudflare (its Durable Objects and the turn's Workflow, re-exported here as they
// are) under the swarm gateway's visitor auth, with this example's agent (agent.ts), admission
// (admission.ts), request and answer filters (worker.ts) and counters (durable.ts).
import { checkSupportContext, SUPPORT_CONTEXT_KEYS } from './page-context.ts'
import { EmailMessage } from 'cloudflare:email'
import {
  apiOf,
  createSwarmFetch,
  durableRateLimiter,
  logOf,
  stringsOf,
  useAgentSetup,
  type Env as SwarmEnv,
} from 'swarm-cloudflare/worker'
import { createAdmission } from './admission.ts'
import { supportSetup, type ISupportPorts } from './agent.ts'
import { supportConfig, type ISupportConfig } from './config.ts'
import { sha256 } from './contact.ts'
import type { CounterDO } from './durable.ts'
import { buildModels, type IAiBinding } from './model.ts'
import { TURNSTILE_HEADER, verifyTurnstile } from './turnstile.ts'
import { supportFetch } from './worker.ts'

export { LimiterDO, SessionDO, TurnWorkflow } from 'swarm-cloudflare'
export { CounterDO } from './durable.ts'

export interface Env extends SwarmEnv {
  COUNTER: DurableObjectNamespace<CounterDO>
  EMAIL: SendEmail
  // Optional: bound in production (wrangler.jsonc); a local run has none (it is remote-only).
  AI?: IAiBinding
}

const configs = new WeakMap<object, { value: ISupportConfig } | { error: unknown }>()
const configOf = (env: Env): ISupportConfig => {
  let c = configs.get(env)
  if (!c) {
    try {
      c = { value: supportConfig(stringsOf(env)) }
    } catch (error) {
      c = { error }
    }
    configs.set(env, c)
  }
  if ('error' in c) throw c.error
  return c.value
}

const counter = (env: Env, key: string) => env.COUNTER.get(env.COUNTER.idFromName(key))

const portsOf = (env: Env, cfg: ISupportConfig): ISupportPorts => {
  const log = logOf(env)
  return {
    owner: (sessionId) => env.SESSION.get(env.SESSION.idFromName(sessionId)).owner(),
    take: (key, cap, ends) => counter(env, key).take(key, cap, ends),
    once: (key, ends) => counter(env, key).once(key, ends),
    release: (key) => counter(env, key).release(key),
    send: async (raw) => {
      await env.EMAIL.send(new EmailMessage(cfg.email.from, cfg.email.to, raw))
    },
    log: (message, fields) => log.info(message, fields),
  }
}

useAgentSetup((swarmEnv) => {
  const env = swarmEnv as Env
  const cfg = configOf(env)
  return supportSetup(cfg, buildModels(cfg, env.AI), portsOf(env, cfg))
})

const swarmFetch = createSwarmFetch({
  // The page the visitor is on: its path and title only, the path one of the site's pages.
  contextKeys: [...SUPPORT_CONTEXT_KEYS],
  checkContext: () => (context) => checkSupportContext(context),
  // The page on agent.dudko.dev sends Turnstile's token cross-origin: without this the browser's
  // preflight refuses the first message before the Worker sees it.
  corsAllowHeaders: [TURNSTILE_HEADER],
  // No steering: the classifier reads a fresh turn's input only (gate.ts) - a message said INTO a
  // running turn would reach the model past it, and past contact_author's "the visitor's own
  // words" too. guards.ts refuses the field before anything is spent; this is the gateway's own
  // refusal, and the setup's `steering: false` the step's.
  steer: false,
  admit: (swarmEnv) => {
    const env = swarmEnv as Env
    const cfg = configOf(env)
    const log = logOf(env)
    return createAdmission({
      limits: cfg.limits,
      rate: durableRateLimiter((bucket, c) =>
        env.LIMITER.get(env.LIMITER.idFromName(bucket)).take(bucket, 1, c),
      ),
      take: (key, cap, ends) => counter(env, key).take(key, cap, ends),
      release: (key) => counter(env, key).release(key),
      turnstile: (token, ip) =>
        verifyTurnstile(
          {
            secret: cfg.turnstile.secret,
            hostnames: cfg.turnstile.hostnames,
            verifyUrl: cfg.turnstile.verifyUrl,
            once: (key, ends) => counter(env, key).once(key, ends),
            digest: sha256,
          },
          token,
          ip,
        ),
      view: async (sessionId) => {
        const r = (await env.SESSION.get(env.SESSION.idFromName(sessionId)).view()) as {
          ok: boolean
          value?: unknown
        }
        return r.ok ? (r.value as never) : undefined
      },
      log: (message, fields) => log.warn(message, fields),
    })
  },
})

export default {
  fetch: (request: Request, env: Env): Promise<Response> =>
    supportFetch(request, {
      config: () => configOf(env),
      api: () => apiOf(env),
      swarm: (r) => swarmFetch(r, env),
      log: logOf(env),
    }),
} satisfies ExportedHandler<Env>

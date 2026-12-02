// The Worker's fetch as a factory, and what a Worker built on this one needs (examples/
// support-cloudflare: its own agent and its own guards in front of the same runtime). index.ts is
// `createSwarmFetch()` with nothing changed; another Worker re-exports the classes (durable.ts,
// workflows.ts) from its entry, brings its agent with `useAgentSetup` (runtime.ts) and wraps the
// backend the gateway calls (`backend`): a check that needs the session (its turns so far) runs
// there, AFTER the gateway checked the credential and the session's owner.
import type { IGatewayDeps, ISessionBackend } from 'swarm-shared'
import { errorMessage } from 'swarm-shared'
import { createDurableBackend, portsOf, readinessOf } from './backend.ts'
import type { Env } from './env-types.ts'
import {
  cloudflareClientIp,
  createWorkerGateway,
  durableRateLimiter,
  type IWorkerGateway,
} from './gateway.ts'
import { apiOf, logOf, runtimeOf, sessionOf, setupOf } from './runtime.ts'

export interface ISwarmFetchOptions {
  // The backend the gateway calls, wrapped (default: as it is).
  backend?: (backend: ISessionBackend, env: Env) => ISessionBackend
  // swarm-shared's admission hook (IGatewayDeps.admit) for this env: run after the credential,
  // the session's owner and the visitors' buckets, before the backend is called.
  admit?: (env: Env) => IGatewayDeps['admit']
  // Request headers the admission reads (e.g. a captcha token): allowed by CORS's preflight.
  corsAllowHeaders?: IGatewayDeps['corsAllowHeaders']
  // The page-context keys a message may carry, in place of CONTEXT_KEYS (a Worker that decides
  // them in code), and swarm-shared's check of a message's context (IGatewayDeps.checkContext).
  contextKeys?: string[]
  checkContext?: (env: Env) => IGatewayDeps['checkContext']
  // `false`: the gateway refuses a message that asks to steer the running turn (`"steer": true`,
  // 400 steer_not_allowed) - a Worker whose guards read only a fresh turn's input (a classifier)
  // says so, and its agent setup says `steering: false` too (IAgentSetup).
  steer?: boolean
}

export type SwarmFetch = (request: Request, env: Env) => Promise<Response>

export const createSwarmFetch = (options: ISwarmFetchOptions = {}): SwarmFetch => {
  const gateways = new WeakMap<object, IWorkerGateway>()
  const gatewayOf = (env: Env): IWorkerGateway => {
    let g = gateways.get(env)
    if (!g) {
      // /readyz says when the agent's configuration is wrong (the steps would refuse) - as one
      // word; the detail is in the log.
      const ports = {
        ...portsOf(env),
        ready: readinessOf(() => {
          setupOf(env)
          runtimeOf(env)
        }, logOf(env)),
      }
      const base = createDurableBackend(ports, sessionOf(env))
      const admit = options.admit?.(env)
      const checkContext = options.checkContext?.(env)
      g = createWorkerGateway({
        config: options.contextKeys
          ? { ...apiOf(env), contextKeys: [...options.contextKeys] }
          : apiOf(env),
        backend: options.backend ? options.backend(base, env) : base,
        forward: (sessionId, request) =>
          env.SESSION.get(env.SESSION.idFromName(sessionId)).fetch(request),
        log: logOf(env),
        // GATEWAY_AUTH=visitor: the per-user and per-address buckets, shared by every isolate.
        rateLimiter: durableRateLimiter((bucket, cfg) =>
          env.LIMITER.get(env.LIMITER.idFromName(bucket)).take(bucket, 1, cfg),
        ),
        clientIp: cloudflareClientIp,
        ...(admit ? { admit } : {}),
        ...(options.corsAllowHeaders ? { corsAllowHeaders: options.corsAllowHeaders } : {}),
        ...(checkContext ? { checkContext } : {}),
        ...(options.steer === false ? { steer: false } : {}),
      })
      gateways.set(env, g)
    }
    return g
  }
  return async (request, env) => {
    let gateway: IWorkerGateway
    try {
      gateway = gatewayOf(env)
    } catch (err) {
      // The API's own configuration is wrong: nothing can be answered - say so, once, in the log.
      logOf(env).error('the gateway is misconfigured', { error: errorMessage(err) })
      return Response.json(
        { error: { code: 'misconfigured', message: 'the gateway is misconfigured: see its log' } },
        { status: 503, headers: { 'cache-control': 'no-store' } },
      )
    }
    return gateway.fetch(request)
  }
}

export type { Env } from './env-types.ts'
export type { IAgentSetup } from './agent-config.ts'
export { modelFactory } from './agent-config.ts'
export { apiOf, logOf, sessionOf, useAgentSetup } from './runtime.ts'
export { cloudflareClientIp, durableRateLimiter } from './gateway.ts'
export { ConfigError, stringsOf } from './env.ts'
export type { BucketDecision, IBucketConfig } from './limiter.ts'
// The agent's setup from the env, a pipeline node's agent config and the log filter: what a Worker
// that runs pipelines without a session needs (examples/pipelines).
export { agentSetupFromEnv } from './agent-config.ts'
export { needsCatalog, pipelineNodeConfig } from './pipelines.ts'
export { redact, safeLogger } from './redact.ts'

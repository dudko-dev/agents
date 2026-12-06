// The Worker's bindings (wrangler.jsonc). Vars and secrets are strings beside them (config.ts and
// swarm-cloudflare's agent setup read them).
import type { CatalogDO, RunDO, TriggersDO } from './durable.ts'

export interface IAttemptParams {
  runId: string
  attempt: number
}

export interface Env {
  RUN: DurableObjectNamespace<RunDO>
  CATALOG: DurableObjectNamespace<CatalogDO>
  TRIGGERS: DurableObjectNamespace<TriggersDO>
  ATTEMPT: Workflow<IAttemptParams>
}

// The Workflow instance of a run's attempt: a function of what it runs, so a retried start is one.
export const attemptInstanceOf = (runId: string, attempt: number): string =>
  `run-${runId}-${attempt}`

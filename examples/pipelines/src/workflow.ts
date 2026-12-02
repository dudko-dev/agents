// The Workflow of one run attempt (`run-<runId>-<attempt>`): attempt.ts over the real `step` and
// the run's object. Thin on purpose - the logic replays in the unit tests.
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { NonRetryableError } from 'cloudflare:workflows'
import { ignoredAgentSettings } from './agent-settings.ts'
import { runAttempt, type IRunPort, type IStep } from './attempt.ts'
import type { Env, IAttemptParams } from './env.ts'
import { configOf, logOf, nodeConfigOf } from './runtime.ts'
import { createVisitRunner } from './visit.ts'

export class RunWorkflow extends WorkflowEntrypoint<Env, IAttemptParams> {
  override async run(event: Readonly<WorkflowEvent<IAttemptParams>>, step: WorkflowStep) {
    const { runId, attempt } = event.payload
    const cfg = configOf(this.env)
    const log = logOf(this.env)
    const port = this.env.RUN.get(this.env.RUN.idFromName(runId)) as unknown as IRunPort
    return runAttempt({
      runId,
      attempt,
      port,
      step: step as unknown as IStep,
      nodeMaxAttempts: cfg.nodeMaxAttempts,
      nodeTimeoutMs: cfg.nodeTimeoutMs,
      runVisit: createVisitRunner({
        nodeConfig: (node) => {
          const ignored = ignoredAgentSettings(node.settings)
          if (ignored.length) {
            log.warn('node agent settings not applied here', { runId, node: node.id, ignored })
          }
          return nodeConfigOf(this.env)(node)
        },
        // A node's config problem (a secret removed, a scope changed) fails again on a retry.
        fatal: (err) => new NonRetryableError(err.message),
        log: (level, message, fields) => log[level](message, { runId, ...fields }),
      }),
    })
  }
}

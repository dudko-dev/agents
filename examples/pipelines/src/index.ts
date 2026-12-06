// The Worker `agent-pipelines`: the executor's HTTP API (api.ts) over its Durable Objects (a run's,
// the catalog, the triggers) and the attempts' Workflow. Local: `wrangler dev` (secrets from
// .dev.vars - copy .dev.vars.example). Deploying is the owner's step (README, "Deploying"); nothing
// here deploys.
import { createApiHandler } from './api.ts'
import type { Env } from './env.ts'
import { hookTokenOf } from './hooks.ts'
import { catalogPortOf, runPortOf, startAttemptOf, triggersPortOf, wakeHumanOf } from './ports.ts'
import { configOf, engineIssues, logOf, resolversOf, runProblemOf } from './runtime.ts'

export { CatalogDO, RunDO, TriggersDO } from './durable.ts'
export { RunWorkflow } from './workflow.ts'

const handlers = new WeakMap<object, ReturnType<typeof createApiHandler>>()

const handlerOf = (env: Env) => {
  let h = handlers.get(env)
  if (!h) {
    h = createApiHandler({
      config: () => configOf(env),
      catalog: catalogPortOf(env),
      run: runPortOf(env),
      startAttempt: startAttemptOf(env),
      resolvers: () => resolversOf(env),
      engineIssues,
      runProblem: runProblemOf(env),
      newRunId: () => crypto.randomUUID(),
      log: logOf(env),
      triggers: triggersPortOf(env),
      hookToken: (name) => hookTokenOf(env, name),
      wakeHuman: wakeHumanOf(env),
    })
    handlers.set(env, h)
  }
  return h
}

export default {
  fetch: (request: Request, env: Env): Promise<Response> => handlerOf(env).fetch(request),
} satisfies ExportedHandler<Env>

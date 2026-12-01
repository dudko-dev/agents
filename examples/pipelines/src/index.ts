// The Worker `agent-pipelines`: the executor's HTTP API (api.ts) over its Durable Objects (a run's,
// the catalog) and the attempts' Workflow. Local: `wrangler dev` (secrets from .dev.vars - copy
// .dev.vars.example). Deploying is the owner's step (README, "Deploying"); nothing here deploys.
import { errorMessage } from 'swarm-shared'
import { createApiHandler, type IRunApiPort } from './api.ts'
import { catalogOf } from './durable.ts'
import { attemptInstanceOf, type Env } from './env.ts'
import { configOf, engineIssues, logOf, resolversOf, runProblem } from './runtime.ts'

export { CatalogDO, RunDO } from './durable.ts'
export { RunWorkflow } from './workflow.ts'

const handlers = new WeakMap<object, ReturnType<typeof createApiHandler>>()

const handlerOf = (env: Env) => {
  let h = handlers.get(env)
  if (!h) {
    h = createApiHandler({
      config: () => configOf(env),
      catalog: catalogOf(env) as unknown as Parameters<typeof createApiHandler>[0]['catalog'],
      run: (runId) => {
        const stub = env.RUN.get(env.RUN.idFromName(runId))
        return {
          create: (init) => stub.create(init),
          view: () => stub.view(),
          cancel: () => stub.cancel(),
          retry: (nodeId) => stub.retry(nodeId),
          stream: (request) => stub.fetch(request),
        } as IRunApiPort
      },
      startAttempt: async (runId, attempt) => {
        try {
          await env.ATTEMPT.create({
            id: attemptInstanceOf(runId, attempt),
            params: { runId, attempt },
          })
        } catch (err) {
          // A retried start: the instance is there.
          if (!/already.?exists/i.test(errorMessage(err))) throw err
        }
      },
      resolvers: () => resolversOf(env),
      engineIssues,
      runProblem,
      newRunId: () => crypto.randomUUID(),
      log: logOf(env),
    })
    handlers.set(env, h)
  }
  return h
}

export default {
  fetch: (request: Request, env: Env): Promise<Response> => handlerOf(env).fetch(request),
} satisfies ExportedHandler<Env>

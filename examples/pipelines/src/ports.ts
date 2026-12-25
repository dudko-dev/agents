// The Worker's ports over its bindings, shared by the HTTP API (index.ts) and the triggers' object
// (durable.ts `TriggersDO`, whose alarm starts scheduled runs the same way): a Durable Object's stub
// PER CALL - a stub belongs to the request that made it.
import { errorMessage } from 'swarm-shared'
import type { ICatalogPort, IRunApiPort, ITriggersPort } from './api.ts'
import { attemptInstanceOf, type Env } from './env.ts'
import { humanEventOf } from './human.ts'
import { resolversOf, runProblemOf, logOf } from './runtime.ts'
import type { IStartDeps } from './start.ts'

export const catalogOf = (env: Env) => env.CATALOG.get(env.CATALOG.idFromName('catalog'))
export const triggersOf = (env: Env) => env.TRIGGERS.get(env.TRIGGERS.idFromName('triggers'))

export const catalogPortOf = (env: Env): ICatalogPort => {
  const catalog = (): ICatalogPort => catalogOf(env) as unknown as ICatalogPort
  return {
    save: (doc) => catalog().save(doc),
    list: () => catalog().list(),
    pipeline: (name) => catalog().pipeline(name),
    latestVersion: (name) => catalog().latestVersion(name),
    version: (name, version) => catalog().version(name, version),
    indexRun: (run) => catalog().indexRun(run),
    runs: (o) => catalog().runs(o),
  }
}

export const triggersPortOf = (env: Env): ITriggersPort => {
  const t = (): ITriggersPort => triggersOf(env) as unknown as ITriggersPort
  return {
    create: (init, limits) => t().create(init, limits),
    list: () => t().list(),
    get: (name) => t().get(name),
    remove: (name) => t().remove(name),
    setPaused: (name, paused) => t().setPaused(name, paused),
    hookTake: (name, perMinute) => t().hookTake(name, perMinute),
    recordFire: (name, fire) => t().recordFire(name, fire),
  }
}

export const runPortOf =
  (env: Env) =>
  (runId: string): IRunApiPort => {
    const stub = () => env.RUN.get(env.RUN.idFromName(runId))
    return {
      create: (init) => stub().create(init),
      view: () => stub().view(),
      cancel: () => stub().cancel(),
      retry: (nodeId) => stub().retry(nodeId),
      startFailed: (attempt, error) => stub().startFailed(attempt, error),
      humanAnswer: (nodeId, visit, answer) => stub().humanAnswer(nodeId, visit, answer),
      waitingHuman: () => stub().waitingHuman(),
      putFile: (file) => stub().putFile(file),
      stream: (request) => stub().fetch(request),
    } as IRunApiPort
  }

export const startAttemptOf = (env: Env) => async (runId: string, attempt: number) => {
  try {
    await env.ATTEMPT.create({ id: attemptInstanceOf(runId, attempt), params: { runId, attempt } })
  } catch (err) {
    // A retried start: the instance is there.
    if (!/already.?exists/i.test(errorMessage(err))) throw err
  }
}

export const wakeHumanOf =
  (env: Env) => async (runId: string, attempt: number, nodeId: string, visit: number) => {
    const instance = await env.ATTEMPT.get(attemptInstanceOf(runId, attempt))
    await instance.sendEvent({ type: humanEventOf(nodeId, visit), payload: { woken: true } })
  }

export const startDepsOf = (env: Env): IStartDeps => ({
  catalog: catalogPortOf(env),
  run: runPortOf(env),
  startAttempt: startAttemptOf(env),
  resolvers: () => resolversOf(env),
  runProblem: runProblemOf(env),
  log: logOf(env),
})

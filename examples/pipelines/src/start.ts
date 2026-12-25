// Starting a run - ONE path for every way a run starts: the API (a person with the operator token),
// a schedule's alarm (scheduler.ts) and a hook (a webhook's body, a file). The same checks every
// time: the version exists, every name it references resolves, the executor can run it
// (`runProblem`); then the run's object is made (`queued`, with its origin), a file put in it, its
// attempt's Workflow started, the run index told. A run no worker took never stays queued: a start
// that fails marks it failed (`startFailed`).
import {
  unresolvedReferences,
  type PipelineDocument,
  type PipelineFormatIssue,
} from '@dudko.dev/agent-web-ui/pipeline-format'
import { errorMessage, type ILogger } from 'swarm-shared'
import type { IApiDeps, ICatalogPort, IRunApiPort } from './api.ts'
import type { IFileView, IRunRecord, RunOrigin } from './run.ts'
import { runDefinitionOf } from './secrets.ts'

export interface IStartDeps {
  catalog: Pick<ICatalogPort, 'latestVersion' | 'version' | 'indexRun'>
  run: (runId: string) => Pick<IRunApiPort, 'create' | 'startFailed' | 'putFile'>
  startAttempt: IApiDeps['startAttempt']
  resolvers: IApiDeps['resolvers']
  runProblem?: IApiDeps['runProblem']
  log: ILogger
}

export interface IStartRequest {
  pipeline: string
  version: number | 'latest'
  input: string
  origin: RunOrigin
  runId: string
  // A file the run starts with (a file trigger's upload), in the run's object before its attempt.
  file?: IFileView & { base64: string }
}

export type StartResult =
  | { ok: true; run: IRunRecord; version: number; doc: PipelineDocument }
  | {
      ok: false
      status: number
      code: string
      message: string
      issues?: PipelineFormatIssue[]
    }

export const createRunStarter = (deps: IStartDeps) => {
  const index = async (run: IRunRecord): Promise<void> => {
    try {
      await deps.catalog.indexRun(run)
    } catch (err) {
      deps.log.warn('run index failed', { runId: run.runId, error: errorMessage(err) })
    }
  }

  // No worker will take the run: it is told at once (failed, never left queued) and the caller
  // gets 503.
  const failStart = async (runId: string, attempt: number, err: unknown) => {
    deps.log.error('run start failed', { runId, attempt, error: errorMessage(err) })
    const r = await deps.run(runId).startFailed(attempt, 'the run could not be started')
    if (r.ok) await index(r.value)
    return {
      ok: false as const,
      status: 503 as const,
      code: 'start_failed',
      message: 'the run could not be started: it is marked failed (try again)',
    }
  }

  // Start an attempt's Workflow. Also the retry's path (api.ts).
  const startAttempt = async (
    runId: string,
    attempt: number,
  ): Promise<{ ok: true } | { ok: false; status: 503; code: string; message: string }> => {
    try {
      await deps.startAttempt(runId, attempt)
      return { ok: true }
    } catch (err) {
      return failStart(runId, attempt, err)
    }
  }

  const start = async (req: IStartRequest): Promise<StartResult> => {
    const n =
      req.version === 'latest' ? await deps.catalog.latestVersion(req.pipeline) : req.version
    const doc = n ? await deps.catalog.version(req.pipeline, n) : undefined
    if (!doc || !n) return { ok: false, status: 404, code: 'not_found', message: 'no such version' }
    const unresolved = unresolvedReferences(doc, deps.resolvers())
    if (unresolved.length) {
      return {
        ok: false,
        status: 422,
        code: 'unresolved_reference',
        message: 'the definition names what this executor cannot resolve',
        issues: unresolved,
      }
    }
    const problem = deps.runProblem?.(doc)
    if (problem) return { ok: false, status: 422, code: 'unsupported', message: problem }
    const port = deps.run(req.runId)
    const created = await port.create({
      runId: req.runId,
      pipeline: req.pipeline,
      version: n,
      input: req.input,
      origin: req.origin,
      definition: runDefinitionOf(doc),
    })
    if (!created.ok) {
      return { ok: false, status: 409, code: created.error, message: created.message }
    }
    if (req.file && created.value.status === 'queued') {
      let put
      try {
        put = await port.putFile(req.file)
      } catch (err) {
        return await failStart(req.runId, 1, err)
      }
      if (!put.ok && put.error !== 'conflict') {
        return { ok: false, status: 409, code: put.error, message: put.message }
      }
    }
    const started = await startAttempt(req.runId, 1)
    if (!started.ok) return started
    await index(created.value)
    deps.log.info('run started', {
      runId: req.runId,
      pipeline: req.pipeline,
      version: n,
      origin: req.origin.kind,
    })
    return { ok: true, run: created.value, version: n, doc }
  }

  return { start, startAttempt, index }
}

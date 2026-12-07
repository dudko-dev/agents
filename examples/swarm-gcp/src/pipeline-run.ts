// One pipeline call: examples/swarm's `pipeline` workflow, with no process that lives as long as
// the pipeline does. The core's graph engine (`@dudko.dev/agent/pipeline-engine`) is deterministic
// by contract, so a pipeline is REPLAYED - as Temporal replays its workflow, and a Cloudflare
// Workflow its steps: every time something settles (a node visit's outcome, a stop), the session
// appends it to the pipeline's log in ONE order (session.ts, `settle`) and enqueues a task; the
// task runs the engine from the start, hands it the log's entries one at a time - waiting, between
// two, until the engine has done everything it can - and stops where the engine waits for an
// outcome the log does not have yet. On the way it starts the visits the engine asks for (each
// once: a visit is a child of the session, named by its node and visit), writes the engine's
// events to the pipeline's own stream (each once: numbered from 1, the ones a replay before wrote
// are skipped) and, when the graph is done and every visit it started has settled, reports the
// pipeline's outcome.
//
// A replay is a function of the log: two of them at once (two visits settled together) make the
// same calls, and a replay killed half way is simply made again.
import {
  preparePipeline,
  runPipelineGraph,
  type PipelineDefinition,
  type PipelineEvent,
  type PipelineNodeRunner,
  type PipelineResult,
  type PipelineRevision,
  type PipelineRevisionView,
} from '@dudko.dev/agent/pipeline-engine'
import {
  completedOutcomeOf,
  createAbortLatch,
  createStreamLog,
  emptyUsage,
  failedOutcomeOf,
  isAbortError,
  nodeInputOf,
  graphReportOf,
  graphReviseInputOf,
  graphRevised,
  graphVisitFinished,
  initialGraphState,
  nodeOutputOf,
  sumUsage,
  type ITally,
  type PipelineNodeOutcome,
  type PipelineOutcome,
} from 'swarm-shared/workflow'
import { reviseOrchestratedGraph } from 'swarm-shared'
import type { Swarm } from './host.ts'
import type { IPipelineConfig } from './pipelines.ts'
import { childScope, type IRecordedRevision } from './session.ts'
import {
  refusingGraph,
  turnGraphs,
  TurnRefused,
  withSessionAgent,
  type IStepDeps,
} from './steps.ts'

// The log names a visit the engine did not start: this replay is not the run the log is of (the
// engine changed under a pipeline in flight). The pipeline fails.
export class PipelineReplayError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PipelineReplayError'
  }
}

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

export const advancePipeline = async (
  deps: {
    swarm: Swarm
    pipelines: Record<string, IPipelineConfig>
    log?: (level: 'warn' | 'error', message: string, fields?: Record<string, unknown>) => void
    // An orchestrated turn's graph: the session agent's calls (the graph editor).
    steps?: () => IStepDeps
  },
  sessionId: string,
  workflowId: string,
): Promise<{ status: string }> => {
  const { swarm } = deps
  const core = swarm.core
  const rec = await core.pipeline(sessionId, workflowId)
  if (!rec || rec.child.state === 'ended') {
    return { status: 'gone' }
  }
  const done = (await core.phaseOf(sessionId, childScope(workflowId), 0))?.status
  if (done) {
    return { status: done }
  }
  const { input } = rec
  // An orchestrated turn's graph: its definition is the planner's (recorded, kept at its start),
  // its events go to the session's stream in the turn (the turn's markers are the session's), and
  // the editor is asked at every pause - its answer recorded per wave, so every replay hands the
  // engine the same revision.
  const orchestrated = Boolean(input.orchestrated && input.definition)
  const graph = initialGraphState(input.orchestrated?.version ?? 1)
  const report = async (outcome: PipelineOutcome): Promise<{ status: string }> => {
    const out = orchestrated
      ? { ...outcome, usage: sumUsage(outcome.usage, graph.usage), ...graphReportOf(graph) }
      : outcome
    await swarm.childOutcome(sessionId, workflowId, 0, out)
    return { status: out.status }
  }
  const tally: ITally = { runs: 0, usage: emptyUsage() }
  // The definition the run started with: the worker's, read once and kept.
  let definition = rec.definition as PipelineDefinition | undefined
  if (definition === undefined) {
    const configured = deps.pipelines[input.name]
    if (!configured) {
      return report(
        failedOutcomeOf(new Error(`pipeline "${input.name}" is not configured (PIPELINES)`), tally),
      )
    }
    definition = (await core.definePipeline(
      sessionId,
      workflowId,
      configured.definition,
    )) as PipelineDefinition
  }
  if (rec.child.advanced === undefined && !orchestrated) {
    await core.writeStream({
      stream: input.stream,
      started: {
        input: input.task,
        name: input.name,
        parent: { sessionId: input.sessionId, turn: input.turn, runId: input.parentRunId },
        itemId: input.itemId,
        workflowId: input.workflowId,
      },
      events: [],
    })
  }

  const log = createStreamLog(input)
  const latch = createAbortLatch()
  let stopped = false
  // The visits the engine waits for, and what it asked of the session that is still in flight.
  const waiting = new Map<string, (outcome: PipelineNodeOutcome) => void>()
  const settledIds = new Set(
    rec.settled.flatMap((e) => (e.workflowId !== undefined ? [e.workflowId] : [])),
  )
  let pending = 0
  let activity = 0
  let failure: unknown
  const ask = async (fn: () => Promise<unknown>): Promise<void> => {
    pending += 1
    activity += 1
    try {
      await fn()
    } catch (err) {
      failure ??= err
    } finally {
      pending -= 1
      activity += 1
    }
  }
  // Until the engine has done everything it can with what it was given: nothing asked of the
  // session is in flight, and a turn of the event loop passed with nothing new (the engine itself
  // runs between two awaits only: no timers, no I/O).
  const idle = async (): Promise<void> => {
    for (;;) {
      const seen = activity
      await tick()
      if (pending === 0 && seen === activity) return
    }
  }
  const runNode: PipelineNodeRunner = async (node, nodeInput, ctx) => {
    tally.runs += 1
    const args = orchestrated
      ? { ...nodeInputOf(input, node, nodeInput), orchestrated: { version: graph.version } }
      : nodeInputOf(input, node, nodeInput)
    // A visit on the log was started by the replay that came before: no call for it.
    if (!settledIds.has(args.workflowId)) {
      await ask(() => swarm.startNodeVisit(sessionId, workflowId, args))
    }
    const outcome = new Promise<PipelineNodeOutcome>((resolve) => {
      waiting.set(args.workflowId, resolve)
    })
    activity += 1
    // A failure elsewhere in the wave aborts ctx.signal (the engine's rule): the visit is
    // stopped, and its outcome still comes (the pipeline waits for it before it ends).
    const cancel = (): void => {
      if (!settledIds.has(args.workflowId)) {
        void ask(() => swarm.stopNodeVisit(sessionId, args.workflowId))
      }
    }
    ctx.signal.addEventListener('abort', cancel)
    try {
      const o = await outcome
      if (o.status === 'completed') {
        tally.usage = sumUsage(tally.usage, o.usage)
      }
      if (orchestrated) {
        // A visit that failed says so: the editor is asked at the pause.
        if (o.status === 'failed') return { text: '', failed: o.error }
        if (o.status === 'completed') graphVisitFinished(graph, o.untrusted)
      }
      return nodeOutputOf(o)
    } finally {
      ctx.signal.removeEventListener('abort', cancel)
    }
  }

  // The editor at a pause: the answer on record for this wave, else asked now (the steered
  // messages read from the session from the count handed over so far, the editor on the recorded
  // version - swarm-shared's reviseOrchestratedGraph) and recorded - the first replay to record it
  // decides. A refusal of the rules fails the graph.
  const revise = (view: PipelineRevisionView): Promise<PipelineRevision | undefined> =>
    new Promise((resolve, reject) => {
      void ask(async () => {
        let recorded: IRecordedRevision | undefined = rec.revisions[view.wave]
        if (!recorded) {
          const steps = deps.steps?.()
          if (!steps) throw new Error('the Orchestrator mode is not set up on this worker')
          const port = steps.port(sessionId)
          const said = (await port.steering(input.turn, 0, graph.delivered.length)) ?? []
          const g = {
            ...graph,
            inbox: said.map((m) => ({ id: m.id, text: m.text, at: m.at })),
            delivered: [],
          }
          const reviseInput = graphReviseInputOf(g, input, view)
          let result
          try {
            result = await refusingGraph(() =>
              withSessionAgent(steps, (agent) =>
                reviseOrchestratedGraph({
                  store: turnGraphs(port, input.turn),
                  base: steps.setup.config,
                  propose: (options) => agent.proposeGraphEdit(options),
                  input: reviseInput,
                }),
              ),
            )
          } catch (err) {
            if (err instanceof TurnRefused) {
              reject(err)
              return
            }
            throw err
          }
          recorded = await core.recordRevision(sessionId, workflowId, view.wave, {
            result,
            delivered: g.delivered,
          })
        }
        graph.delivered.push(...recorded.delivered)
        for (const e of recorded.result.events) log.push(e as unknown as PipelineEvent)
        graphRevised(graph, recorded.result)
        resolve(recorded.result.revision)
      })
    })

  let result: { value: PipelineResult } | { error: unknown } | undefined
  try {
    const plan = preparePipeline(definition)
    void runPipelineGraph(plan, runNode, {
      input: input.task,
      signal: latch.signal,
      onEvent: (e) => {
        log.push(e)
      },
      onAbort: 'reject',
      ...(orchestrated ? { revise } : {}),
    }).then(
      (value) => {
        result = { value }
        activity += 1
      },
      (error: unknown) => {
        result = { error }
        activity += 1
      },
    )
  } catch (error) {
    result = { error }
  }
  await idle()
  let taken = 0
  for (const entry of rec.settled) {
    if (entry.stop) {
      stopped = true
      latch.abort()
    } else if (entry.workflowId !== undefined && entry.outcome !== undefined) {
      const settle = waiting.get(entry.workflowId)
      if (!settle) {
        return report(
          failedOutcomeOf(
            new PipelineReplayError(
              `pipeline "${input.name}": its replay did not start a visit its log has an outcome for`,
            ),
            tally,
          ),
        )
      }
      waiting.delete(entry.workflowId)
      settle(JSON.parse(entry.outcome) as PipelineNodeOutcome)
    }
    taken += 1
    await idle()
  }
  if (failure !== undefined) {
    // The session could not be asked (Firestore, a transaction): the task is delivered again.
    throw failure instanceof Error ? failure : new Error(String(failure))
  }
  // The engine's events so far, the ones a replay before has not written.
  let written = rec.child.written ?? 0
  for (let batch = log.take(); batch; batch = log.take()) {
    const events = batch.events.filter((e) => e.seq > written)
    if (events.length) {
      await core.writeStream({
        stream: batch.stream,
        ...(orchestrated ? { turn: input.turn } : {}),
        events,
      })
      written = Math.max(written, ...events.map((e) => e.seq))
    }
  }
  await core.advancedPipeline(sessionId, workflowId, taken, written)
  // Not done: the engine waits for an outcome - or it is done, and the visits a failure or a stop
  // cancelled end first (their own streams get their turn.ended); the next settled one replays.
  if (!result || waiting.size > 0) {
    return { status: 'waiting' }
  }
  if ('value' in result) {
    return report(completedOutcomeOf(result.value, tally))
  }
  if (stopped || isAbortError(result.error)) {
    return report({ status: 'stopped', runs: tally.runs, usage: tally.usage })
  }
  deps.log?.('warn', 'pipeline failed', {
    sessionId,
    workflowId,
    error: result.error instanceof Error ? result.error.message : String(result.error),
  })
  return report(failedOutcomeOf(result.error, tally))
}

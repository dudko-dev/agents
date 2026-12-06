// One ATTEMPT of a run, as its Workflow instance executes it (workflow.ts is the thin class):
// the core's graph engine is the scheduler, and every node visit is a named step that runs the
// node's agent (visit.ts). Written over a step-like interface so the unit tests replay it.
//
// Workflows re-run `run()` from the top after an eviction, answering every finished step from its
// cached result. So everything here is decided by the definition, the request and the steps'
// results, in an order that does not depend on timing:
//   - the engine is deterministic by contract (the same answers in the same order -> the same
//     calls and events);
//   - a wave's visits run side by side, but their answers are handed to the engine IN THE ORDER
//     THE VISITS STARTED (`ordered`), never in the order they finished - so a replay, whose cached
//     steps resolve in any order, feeds the engine the same sequence;
//   - step names are functions of what they do (`visit <node>.<visit>`, `events before ...`).
// The engine's events are written through steps too, all of them each time (the run's object
// writes each once): a replay writes nothing twice.
import {
  preparePipeline,
  runPipelineGraph,
  type PipelineDefinition,
  type PipelineNode,
  type PipelineNodeInput,
  type PipelineNodeRunner,
} from '@dudko.dev/agent/pipeline-engine'
import type { IJournalEntry, IRunSnapshot } from '@dudko.dev/agent'
import { humanEventOf, humanSpecOf, isHumanNode } from './human.ts'
import { renderPipelineNodeInput } from '@dudko.dev/agent'
import type {
  HumanPark,
  HumanResolve,
  IHumanParkInit,
  RunOutcome,
  VisitBegin,
  VisitEnd,
  IUsageView,
} from './run.ts'

// What the attempt needs of the run's object (an RPC stub in the Worker, RunCore in the tests).
export interface IRunPort {
  load(
    attempt: number,
  ): Promise<{ ok: true; definition: unknown; input: string; pipeline: string } | { ok: false }>
  writeEngineEvents(attempt: number, events: Record<string, unknown>[]): Promise<boolean>
  visitBegin(attempt: number, nodeId: string, visit: number, from: string[]): Promise<VisitBegin>
  visitEnd(
    attempt: number,
    nodeId: string,
    visit: number,
    token: number,
    end: VisitEnd,
  ): Promise<boolean>
  appendNodeEvents(
    attempt: number,
    nodeId: string,
    visit: number,
    token: number,
    events: Record<string, unknown>[],
  ): Promise<boolean>
  // The step gave up on a visit (every attempt failed): its record says so.
  visitFailed(attempt: number, nodeId: string, visit: number, error: string): Promise<boolean>
  shouldStop(attempt: number): Promise<boolean>
  // A human step (human.ts): park the visit, then read what it came to once woken.
  humanPark(
    attempt: number,
    nodeId: string,
    visit: number,
    from: string[],
    init: IHumanParkInit,
  ): Promise<HumanPark>
  humanResolve(attempt: number, nodeId: string, visit: number): Promise<HumanResolve>
  // The run's files (a file trigger's upload), for the run-file tools.
  files(): Promise<{ name: string; type: string; size: number; sha256: string }[]>
  readFile(name: string, offset?: number): Promise<unknown>
  finish(attempt: number, outcome: RunOutcome): Promise<boolean>
  saveSnapshot(runId: string, token: number, snapshot: IRunSnapshot): Promise<boolean>
  loadSnapshot(runId: string): Promise<IRunSnapshot | null>
  journalAppend(runId: string, token: number, entry: IJournalEntry): Promise<boolean>
  journal(runId: string): Promise<IJournalEntry[]>
}

// The part of a Workflow's `step` this needs.
export interface IStepConfig {
  retries?: {
    limit: number
    delay: string | number
    backoff?: 'constant' | 'linear' | 'exponential'
  }
  timeout?: string | number
}
export interface IStep {
  do<T>(name: string, config: IStepConfig, fn: () => Promise<T>): Promise<T>
  // Wait for an event of `type` (sent to the instance, before or during the wait); rejects when
  // `timeout` (ms) passes first. Named: a replay answers it from its cached result.
  waitForEvent(name: string, o: { type: string; timeout: number }): Promise<unknown>
}

// A human step waits at most this long per wait (Workflows' own bound): a longer timeout waits again.
export const HUMAN_WAIT_MAX_MS = 30 * 24 * 60 * 60_000
// The waits of one human visit (each woken early with no answer - a stray event - waits again).
export const HUMAN_WAIT_ROUNDS = 50

// What a visit step returns (small: the answer is also on the run's record).
export type VisitResult =
  { status: 'done'; text: string; route?: string; usage?: IUsageView } | { status: 'stopped' }

export type VisitRunner = (
  port: IRunPort,
  attempt: number,
  node: PipelineNode,
  input: PipelineNodeInput,
) => Promise<VisitResult>

export interface IAttemptOptions {
  runId: string
  attempt: number
  port: IRunPort
  step: IStep
  runVisit: VisitRunner
  nodeMaxAttempts: number
  nodeTimeoutMs: number
}

// A report to the run's object: short, retried soon.
export const REPORT: IStepConfig = {
  retries: { limit: 10, delay: '1 second', backoff: 'exponential' },
  timeout: '1 minute',
}

class StopError extends Error {
  constructor() {
    super('the run was cancelled')
    this.name = 'AbortError'
  }
}

const messageOf = (err: unknown): string => {
  let e = err as { message?: string; cause?: unknown } | undefined
  while (e?.cause && typeof e.cause === 'object' && (e.cause as { message?: string }).message) {
    e = e.cause as { message?: string; cause?: unknown }
  }
  return e?.message || String(err)
}

export const runAttempt = async (o: IAttemptOptions): Promise<{ status: string }> => {
  const { attempt, port, step } = o
  const loaded = await step.do('load', REPORT, () => port.load(attempt))
  if (!loaded.ok) return { status: 'stale' }
  const definition = loaded.definition as PipelineDefinition

  // The engine's events, kept in order; a flush writes them all (the object writes each once).
  const log: Record<string, unknown>[] = []
  const flush = (name: string): Promise<unknown> => {
    const events = log.slice()
    return step.do(`events ${name}`, REPORT, () => port.writeEngineEvents(attempt, events))
  }

  // Answers handed to the engine in the order the visits started (see the header).
  let order: Promise<unknown> = Promise.resolve()
  const ordered = <T>(p: Promise<T>): Promise<T> => {
    const mine = order.then(
      () => p,
      () => p,
    )
    order = mine.then(
      () => undefined,
      () => undefined,
    )
    return mine
  }

  const controller = new AbortController()
  let stopped = false
  // Every visit started: the attempt ends only once each has settled (a failure elsewhere in its
  // wave does not stop a visit; what it finished is on record for a retry).
  const visits: Promise<unknown>[] = []
  const visitConfig: IStepConfig = {
    retries: {
      limit: Math.max(0, o.nodeMaxAttempts - 1),
      delay: '2 seconds',
      backoff: 'exponential',
    },
    timeout: o.nodeTimeoutMs,
  }

  // A human step (human.ts): park the visit, wait for its event (an answer, a cancel) or its
  // timeout, then ask the run's object what it came to. Step names: `park <key>`,
  // `answer <key>.<round>` (the wait), `resolve <key>.<round>`.
  const humanVisit = async (
    node: Parameters<PipelineNodeRunner>[0],
    input: Parameters<PipelineNodeRunner>[1],
    key: string,
  ): Promise<VisitResult> => {
    const checked = humanSpecOf(node)
    if ('problem' in checked) throw new Error(checked.problem)
    const from = input.from.map((f) => f.nodeId)
    const context = input.from.length ? renderPipelineNodeInput(input) : input.request
    const parked = await step.do(`park ${key}`, REPORT, () =>
      port.humanPark(attempt, node.id, input.visit, from, {
        spec: checked.spec,
        routes: (node.routes ?? []).map((r) => r.label),
        context,
      }),
    )
    let state: HumanPark | HumanResolve = parked
    for (let round = 0; state.kind === 'wait'; round++) {
      if (round >= HUMAN_WAIT_ROUNDS) throw new Error('the human step woke too often')
      try {
        await step.waitForEvent(`answer ${key}.${round}`, {
          type: humanEventOf(node.id, input.visit),
          timeout: Math.max(1000, Math.min(state.waitMs, HUMAN_WAIT_MAX_MS)),
        })
      } catch {
        // The wait ran out: the object's clock says whether the step timed out.
      }
      state = await step.do(`resolve ${key}.${round}`, REPORT, () =>
        port.humanResolve(attempt, node.id, input.visit),
      )
    }
    if (state.kind === 'done') return { status: 'done', ...state.output }
    if (state.kind === 'fail') throw new Error(state.error)
    return { status: 'stopped' }
  }

  const runNode: PipelineNodeRunner = async (node, input) => {
    const key = `${node.id}.${input.visit}`
    await flush(`before ${key}`)
    const visit = (
      isHumanNode(node)
        ? humanVisit(node, input, key)
        : step.do(`visit ${key}`, visitConfig, () => o.runVisit(port, attempt, node, input))
    ).then(
      (r) => ({ ok: true as const, r }),
      (err: unknown) => ({ ok: false as const, error: messageOf(err) }),
    )
    visits.push(visit)
    const outcome = await ordered(visit)
    if (!outcome.ok) {
      // Every attempt of the step failed: the visit failed, and the engine fails the run at it.
      await step.do(`visit ${key} failed`, REPORT, async () => {
        await port.visitFailed(attempt, node.id, input.visit, outcome.error)
        return true
      })
      throw new Error(outcome.error)
    }
    if (outcome.r.status === 'stopped') {
      stopped = true
      controller.abort()
      throw new StopError()
    }
    const { text, route, usage } = outcome.r
    return { text, ...(route !== undefined ? { route } : {}), ...(usage ? { usage } : {}) }
  }

  let outcome: RunOutcome
  try {
    const plan = preparePipeline(definition)
    const result = await runPipelineGraph(plan, runNode, {
      input: loaded.input,
      signal: controller.signal,
      onEvent: (e) => {
        log.push(e as unknown as Record<string, unknown>)
      },
      onAbort: 'reject',
    })
    outcome = {
      status: 'done',
      text: result.text,
      usage: {
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        totalTokens: result.usage.totalTokens,
      },
      runs: result.runs,
      ...(result.stoppedBy ? { stoppedBy: result.stoppedBy } : {}),
    }
  } catch (err) {
    const e = err as { name?: string; nodeId?: string; visit?: number }
    outcome =
      stopped || e?.name === 'AbortError'
        ? { status: 'cancelled' }
        : {
            status: 'failed',
            error: messageOf(err),
            ...(e?.name === 'PipelineNodeError' && typeof e.nodeId === 'string'
              ? { failedNode: { nodeId: e.nodeId, visit: Number(e.visit) } }
              : {}),
          }
  }
  await Promise.allSettled(visits)
  await flush('end')
  await step.do('outcome', REPORT, () => port.finish(attempt, outcome))
  return { status: outcome.status }
}

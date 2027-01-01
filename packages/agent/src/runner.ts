import {
  cleanPageContext,
  pageContextKeys,
  pageContextNote,
  resolvePageContextConfig,
  withPageContextNote,
} from './page-context-shared.ts'
import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  createActionRecorder,
  neutralizeActionRecords,
  withActionRecord,
  type IActionRecorder,
} from './action-record.ts'
import {
  compactionThresholdTokens,
  outputCapNotice,
  summaryCallOptions,
  summaryTokens,
  historyThreshold,
} from './call-options.ts'
import {
  compactHistory,
  estimateTokens,
  promptOverheadTokens,
  renderTurns,
  resolveCompaction,
  summarizeTrace,
  toolDefinitionTokens,
  type ICompactHistoryResult,
} from './compaction.ts'
import { DEFAULT_SESSION_ID, SessionLog, sessionIdOf } from './context-store.ts'
import { createRunControl, portOf, type QueuedMessage, type RunControlPort } from './control.ts'
import { isReadOnlyCall, toolGrantOf } from './approval.ts'
import { runContext } from './context.ts'
import { createSiteRun } from './site-consent.ts'
import { CUT_STEP_NOTE, executeStepAttempt, sanitizeForEvent } from './executor.ts'
import { checkLimits, resolveLimits } from './limits.ts'
import { createInitialPlan, filterPlanSkills, planStepCap } from './planner.ts'
import { triageMode, triageRun } from './triage.ts'
import {
  createGraphPlan,
  graphOwnWords,
  orchestratorResources,
  runOrchestratedGraph,
  singleTerminal,
  type IOrchestratedRun,
} from './orchestrator.ts'
import {
  graphAsPlan,
  renderGraphFailure,
  resolveAgentMode,
  resolveOrchestrator,
} from './orchestrator-shared.ts'
import { renderTrace, renderTraceSteps } from './prompts.ts'
import { decideNextAction, decideWithDecisionModel, type ReplanDecision } from './replanner.ts'
import { createMcpSkillRunConsent, isMcpSkillName } from './mcp-skills.ts'
import {
  activateSkill,
  isMcpSkill,
  isMcpSkillAllowed,
  mcpSkillConsentScope,
  prepareMcpSkills,
} from './skills.ts'
import { synthesizeAnswer } from './synthesizer.ts'
import {
  createStepWrites,
  escalationReasonOf,
  failedStepNote,
  isEscalatableError,
  isReplayedToolOutput,
  nextStrongerTier,
  pickTier,
  type IEarlierAttempt,
  type IStepWrites,
} from './tiers.ts'
import { SPAWN_SUBAGENT_TOOL } from './subagent-dynamic-shared.ts'
import { resolveToolStrategy } from './tool-search.ts'
import {
  traceViewOf,
  type EffectiveToolStrategy,
  type IAgentInternalContext,
  type IRunState,
} from './internal.ts'
import { reachableThreshold } from './compaction-shared.ts'
import type {
  AgentEvent,
  BudgetKind,
  IAgentRunOptions,
  IAgentRunResult,
  IConversationTurn,
  IParkedRun,
  IPersistence,
  IPlan,
  IOrchestratorSnapshot,
  IRunSnapshot,
  IStepEscalation,
  IStepResult,
  ReplanTrigger,
} from './types.ts'
import { ATTR, withSpan } from './tracing.ts'
import { attachRunFiles } from './media.ts'
import { accumulateUsage, clipText, combineSignals, isAuthError, normalizeUsage } from './utils.ts'
import { createWaitClock } from './wait-clock.ts'
import { holdRunLease, type IHeldRunLease } from './run-lease.ts'
import { stageModel } from './shared-limits.ts'
import {
  openJournal,
  GRAPH_SEGMENT,
  startJournalSegment,
  takeReplayedUsage,
  unusedAnswers,
  type IJournalScope,
} from './journal.ts'

// The default ('failure') replan trigger fires when:
//   - the executor explicitly signalled a blocker (via the [BLOCKER] sentinel,
//     decoded into result.blocked); or
//   - a tool call in this step failed and STAYED failed. A failure that a
//     later call to the same tool retried successfully is self-corrected -
//     the executor's multi-step loop already recovered, so it must not force
//     a replan.
// Both signals are language-independent and structural, so we don't parse the
// summary's prose. shouldCallReplanner is exported for direct unit testing.
export const shouldCallReplanner = (result: IStepResult): boolean => {
  if (result.blocked) {
    return true
  }
  const { toolCalls } = result
  return toolCalls.some(
    (c, i) => !c.ok && !toolCalls.slice(i + 1).some((later) => later.ok && later.name === c.name),
  )
}

export interface IReplanTriggerOptions {
  signal?: AbortSignal
  timeoutMs?: number
  // Called with whatever a host predicate threw before falling back to 'failure'.
  onError?: (err: unknown) => void
}

// Resolve the configured `replanAfter` trigger for one step result. 'failure'
// is the classic shouldCallReplanner; 'always' consults the replanner after
// every step; a host predicate decides per result. A predicate that throws,
// rejects, or outlives the watchdog/abort falls back to 'failure' behaviour so
// a buggy or hung predicate can never stall the run.
export const replanTriggered = async (
  trigger: ReplanTrigger | undefined,
  result: IStepResult,
  opts: IReplanTriggerOptions = {},
): Promise<boolean> => {
  if (trigger === 'always') {
    return true
  }
  if (typeof trigger !== 'function') {
    return shouldCallReplanner(result)
  }
  const fallback = (): boolean => shouldCallReplanner(result)
  const { signal } = opts
  const timeoutMs = opts.timeoutMs ?? 0
  if (signal?.aborted) {
    return fallback()
  }
  // Never rejects: a sync throw or async rejection resolves to the fallback.
  const decided = (async (): Promise<boolean> => {
    try {
      return Boolean(await trigger(result))
    } catch (err) {
      opts.onError?.(err)
      return fallback()
    }
  })()
  const hasTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0
  if (!hasTimeout && !signal) {
    // No watchdog configured - just await the predicate.
    return decided
  }
  // Watchdog: fall back when the timeout elapses or the run aborts. We use a
  // ref'd setTimeout rather than AbortSignal.timeout on purpose - an
  // AbortSignal.timeout timer is unref'd, so a hung predicate on an otherwise
  // idle event loop could let the process exit before the fallback lands
  // (and node:test on Node 22 tears the loop down early, cancelling the test).
  // A ref'd timer keeps the loop alive until the fallback resolves.
  return new Promise<boolean>((resolve) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (value: boolean): void => {
      if (settled) {
        return
      }
      settled = true
      if (timer !== undefined) {
        clearTimeout(timer)
      }
      signal?.removeEventListener('abort', onAbort)
      resolve(value)
    }
    function onAbort(): void {
      finish(fallback())
    }
    if (hasTimeout) {
      timer = setTimeout(() => finish(fallback()), timeoutMs)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    decided.then(finish, () => finish(fallback()))
  })
}

// What the executor writes in place of a summary when the model said nothing (executor.ts):
// never part of an answer.
const NO_STEP_WORDS =
  /^(Executed \d+ tool call\(s\) without producing a final message; consider raising maxStepsPerTask\.|Step produced no output\.|Stopped early: the run's (token|tool-call) budget was reached after \d+ tool call\(s\)\.)$/

// The answer of a run without a synthesizer (config.synthesize: false): what its steps said,
// in order - the model's own words, never a stock sentence; empty when no step said anything.
// A note the core adds for the model (a step cut off) is not a word of it.
// Exported for direct unit testing.
export const stepsOwnWords = (trace: readonly IStepResult[]): string =>
  trace
    .map((r) => r.summary.replace(CUT_STEP_NOTE, '').trim())
    .filter((t) => t.length > 0 && !NO_STEP_WORDS.test(t))
    .join('\n\n')

// The plan of a run without a planner (config.planning: false): one step that is the whole
// request. `requiresTools` gives it every tool under 'plan-narrowed' too (nothing narrowed it);
// `direct` makes the executor's prompt ask for the answer itself, not for a step report. The
// step's description is the request itself (one line, clipped): what a UI shows on the step's
// row, in the user's own words and language - the executor's prompt does not use it.
// A new object per run: a plan is kept in snapshots and must not be shared.
const DIRECT_DESCRIPTION_CHARS = 160
export const directPlan = (request: string): IPlan => {
  const line = request.replace(/\s+/g, ' ').trim()
  return {
    thought: 'Planning is off: one step carries out the request.',
    steps: [
      {
        id: 'direct',
        description:
          line.length > DIRECT_DESCRIPTION_CHARS
            ? `${line.slice(0, DIRECT_DESCRIPTION_CHARS)}…`
            : line || "Carry out the user's request.",
        expectedOutcome: "The complete answer to the user's request.",
        requiresTools: true,
        direct: true,
      },
    ],
  }
}

const isAbortError = (err: unknown): boolean =>
  Boolean(err) && typeof err === 'object' && (err as { name?: string }).name === 'AbortError'

// Resolved here (not in context.ts) so the path policy lives next to the
// runAgentLoop that creates it on demand and tears it down at the end.
const resolveSandboxDir = (ctx: IAgentInternalContext, runId: string): string => {
  const root = ctx.config.sandboxRoot?.trim() || path.join(tmpdir(), 'agent-sandbox')
  return path.join(root, runId)
}

// Defence-in-depth: runIds end up in filesystem paths (sandboxDir =
// <root>/<runId>/), so anything that lets a caller-controlled string flow
// through must be normalised. We accept the UUID form randomUUID() emits
// plus the slightly broader alphanumeric+_- charset commonly used by
// custom persistence layers. Path separators, dots, and unicode are out.
const RUN_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/
const assertSafeRunId = (id: unknown, source: string): void => {
  if (typeof id !== 'string' || !RUN_ID_PATTERN.test(id)) {
    throw new Error(
      `Unsafe runId from ${source}: must match ${RUN_ID_PATTERN}, got ${JSON.stringify(id)}`,
    )
  }
}

// Resolve the resume snapshot up-front (outside the runContext) so the runId
// reflects the original run rather than a freshly minted one. Throws on
// errors the caller should fix (no persistence, no loadRun, missing run,
// terminal status, malformed runId) - these are not transient, retrying
// won't help.
//
// Exported for direct unit testing - the validation matrix matters and
// driving it through createAgent / agent.run() is overkill.
export const resolveResume = async (
  ctx: IAgentInternalContext,
  options: IAgentRunOptions,
): Promise<IRunSnapshot | undefined> => {
  if (!options.resumeFromRunId) {
    return undefined
  }
  assertSafeRunId(options.resumeFromRunId, 'options.resumeFromRunId')
  if (!ctx.config.persistence?.loadRun) {
    throw new Error('resumeFromRunId requires config.persistence.loadRun to be implemented')
  }
  const snapshot = await ctx.config.persistence.loadRun(options.resumeFromRunId)
  if (!snapshot) {
    throw new Error(`No persisted run found for runId "${options.resumeFromRunId}"`)
  }
  // Persistence is user-controlled; a malicious / bugged adapter could
  // return a snapshot with a different runId than the one we asked for, or
  // a runId that escapes the sandbox path. Validate both.
  assertSafeRunId(snapshot.runId, 'snapshot.runId')
  if (snapshot.runId !== options.resumeFromRunId) {
    throw new Error(
      `Persistence returned runId "${snapshot.runId}" for resumeFromRunId "${options.resumeFromRunId}"; refusing to resume on mismatch`,
    )
  }
  if (snapshot.status === 'complete') {
    throw new Error(`Run "${options.resumeFromRunId}" is already complete; nothing to resume`)
  }
  if (!snapshot.plan) {
    throw new Error(
      `Run "${options.resumeFromRunId}" has no saved plan (status="${snapshot.status}"); cannot resume`,
    )
  }
  // The attempt numbers the run's events across crashes: one the store mangled could make two
  // attempts share a number, and the order of the run's events would be ambiguous.
  if (
    snapshot.attempt !== undefined &&
    !(Number.isSafeInteger(snapshot.attempt) && snapshot.attempt >= 1)
  ) {
    throw new Error(
      `Run "${options.resumeFromRunId}" has an invalid attempt (${JSON.stringify(snapshot.attempt)}); it must be a positive integer`,
    )
  }
  return snapshot
}

// The run's id, decided before anything of the run happens: a resume keeps the id it names, a
// fresh run takes options.runId or a random UUID. Throws on a caller's id that breaks the rule,
// and on options.runId together with resumeFromRunId.
export const runIdOf = (options: IAgentRunOptions): string => {
  if (options.runId !== undefined) {
    if (options.resumeFromRunId !== undefined) {
      throw new Error(
        'options.runId names a fresh run and cannot be combined with resumeFromRunId: a resume keeps the id of the run it resumes',
      )
    }
    assertSafeRunId(options.runId, 'options.runId')
    return options.runId
  }
  // randomUUID() is always safe; the assert is a hard guard all the same.
  const runId = options.resumeFromRunId || randomUUID()
  assertSafeRunId(runId, options.resumeFromRunId ? 'options.resumeFromRunId' : 'runId')
  return runId
}

// A fresh run under the caller's id must not write over a run that is on record: refused when
// persistence.loadRun has a snapshot for the id (resume it instead), or persistence.journal has
// entries for it (a run under that id began and stopped before its first snapshot: its journal
// would mix with this run's). Read errors propagate - a store that cannot say is not a "no".
// Under config.runLease it runs with the run's lease held, so two workers cannot both find the
// id free; without one it is a check, not a lock.
export const assertRunIdFree = async (ctx: IAgentInternalContext, runId: string): Promise<void> => {
  const persistence = ctx.config.persistence
  const snapshot = await persistence?.loadRun?.(runId)
  if (snapshot) {
    throw new Error(
      `Run "${runId}" already exists (status "${snapshot.status}"); resume it with resumeFromRunId instead of starting it again`,
    )
  }
  const entries = await persistence?.journal?.load(runId)
  if (entries && entries.length > 0) {
    throw new Error(
      `Run "${runId}" already has a call journal (${entries.length} entries) but no snapshot: it stopped before its plan was saved and cannot be resumed; clear its journal, or start the run under another id`,
    )
  }
}

// The attempt a resume of `snapshot` runs as: one more than the attempt that wrote it (a
// snapshot written before attempts were recorded was the first).
export const resumeAttemptOf = (snapshot: IRunSnapshot): number => (snapshot.attempt ?? 1) + 1

// A resume starts: its attempt goes on record BEFORE any of its events, so a crash before its
// first checkpoint still leaves the next resume a higher number. onRunResume, else onStepComplete.
// Not fail-open, unlike the other writes: an attempt that is not on record would be reused.
const recordResume = async (
  ctx: IAgentInternalContext,
  resumed: IRunSnapshot,
  attempt: number,
  held: IHeldRunLease | undefined,
  warn: (message: string) => void,
): Promise<void> => {
  const persistence = ctx.config.persistence
  const hook = persistence?.onRunResume
    ? ('onRunResume' as const)
    : persistence?.onStepComplete
      ? ('onStepComplete' as const)
      : undefined
  if (!persistence || !hook) {
    warn(
      `[resume] persistence has neither onRunResume nor onStepComplete: attempt ${attempt} of run ${resumed.runId} is not on record until the run ends`,
    )
    return
  }
  if (held?.lost) {
    throw held.lost
  }
  // What a parked run waited for is the journal's to know from here (its answers go on record).
  const {
    error: _error,
    completedAt: _completedAt,
    text: _text,
    parked: _parked,
    ...rest
  } = resumed
  void [_error, _completedAt, _text, _parked]
  try {
    await persistence[hook]?.({
      ...rest,
      status: 'executing',
      attempt,
      ...(held ? { leaseOwner: held.owner } : {}),
    })
  } catch (err) {
    throw new Error(
      `[resume] persistence.${hook} threw while recording attempt ${attempt} of run ${resumed.runId}; the resume was refused: ${asError(err).message}`,
      { cause: err },
    )
  }
}

// What the inner loop is handed by runAgentLoop: the event sink (runId, seq, attempt), the
// attempt and the lease the run holds.
interface IRunFrame {
  dispatch: (event: AgentEvent) => void
  attempt: number
  held?: IHeldRunLease
  // persistence.journal: this run's scope (journal.ts).
  journal?: IJournalScope
  // config.memory: the run's session (context-store.ts). A helper's run has none.
  session?: SessionLog
  // What the run's tools did so far (action-record.ts).
  actionRecord: () => string | undefined
}

// The messages the checkpoint of a graph still had queued: the last of its `userUpdates`.
const queuedOf = (snapshot: IRunSnapshot | undefined): Omit<QueuedMessage, 'id'>[] => {
  const saved = snapshot?.userUpdates ?? []
  const queued = snapshot?.orchestrator?.queued?.slice(0, saved.length) ?? []
  return queued.map((m, i) => ({
    text: saved[saved.length - queued.length + i].text,
    ...(m.context ? { context: m.context } : {}),
  }))
}

export const runAgentLoop = async (
  ctx: IAgentInternalContext,
  options: IAgentRunOptions,
): Promise<IAgentRunResult> => {
  // Before anything is spent: a hand-made object in place of createRunControl() is refused.
  const given = portOf(options.control)
  const sessionId = sessionIdOf(options.sessionId, 'sessionId')
  const runId = runIdOf(options)
  // config.runLease: taken before anything of the run happens - its snapshot is read under it.
  // A refusal throws here: nothing ran, nothing was written.
  const held = ctx.lease ? await holdRunLease(ctx.lease, runId) : undefined
  let warnOutside = (message: string): void => ctx.emit({ type: 'log', level: 'warn', message })
  // What the turn DID, read from its own events as they are dispatched (and, resuming, from the
  // calls of the steps already done): the result carries it - and so does what a run throws.
  let actions: IActionRecorder | undefined
  let session: SessionLog | undefined
  try {
    // A caller's id for a fresh run: read under the lease, before anything is written.
    if (options.runId !== undefined) {
      await assertRunIdFree(ctx, runId)
    }
    const resumed = await resolveResume(ctx, options)
    // Resumed with a message that still waits, and no control of the host's: it needs a queue.
    const port = given ?? (queuedOf(resumed).length ? portOf(createRunControl()) : undefined)
    // config.memory: the person's session - never a helper's. A resumed run keeps its own.
    if (ctx.config.memory && !ctx.spawn) {
      session = new SessionLog(
        ctx.config.memory,
        (typeof resumed?.sessionId === 'string' && resumed.sessionId) ||
          (sessionId ?? ctx.config.sessionId ?? DEFAULT_SESSION_ID),
        (message) => warnOutside(message),
        () => Boolean(held?.lost),
      )
    }
    const attempt = resumed ? resumeAttemptOf(resumed) : 1
    const recorder = createActionRecorder()
    for (const done of resumed?.trace ?? []) for (const call of done.toolCalls) recorder.add(call)
    actions = recorder
    // Every event of the run, numbered: (attempt, seq) is their total order across crashes.
    let seq = 0
    const onEvent = options.onEvent ?? (() => {})
    const dispatch = (event: AgentEvent): void => {
      recorder.observe(event)
      const tagged: AgentEvent = { ...event, runId, seq: ++seq, attempt }
      try {
        onEvent(tagged)
      } catch {}
      try {
        ctx.emit(tagged)
      } catch {}
    }
    warnOutside = (message) => dispatch({ type: 'log', level: 'warn', message })
    held?.onLost((err, detail) =>
      dispatch({
        type: 'lease.lost',
        owner: err.owner,
        reason: err.reason,
        ...(detail ? { error: detail } : {}),
      }),
    )
    // A run started inside another run (a helper, an in-process subagent) is spent for that
    // run's root, and under its sharedLimits when its own agent has none.
    const outer = runContext.getStore()
    // persistence.journal: loaded, and `answers` checked against what is pending, before the
    // attempt goes on record - an answer that cannot be taken refuses the resume. A run started
    // from a tool call of a journaled run gets a scope of its own in that run's journal.
    const journal = await openJournal({
      hook: ctx.config.persistence?.journal,
      runId,
      attempt,
      ...(resumed ? { resumed } : {}),
      ...(options.answers ? { answers: options.answers } : {}),
      ...(outer?.journal ? { outer: outer.journal } : {}),
      lost: () => held?.lost,
      ...(ctx.config.outputSanitizer ? { outputSanitizer: ctx.config.outputSanitizer } : {}),
      warn: warnOutside,
    })
    if (resumed) {
      await recordResume(ctx, resumed, attempt, held, warnOutside)
    }
    const startedAt = resumed?.startedAt ?? Date.now()
    // A run inside another one writes into that one's directory: the caller reads what it made
    // after it ended. Only the owner removes it (IRunContext.sandboxOwner).
    const owning = outer?.sandboxOwner && !outer.sandboxOwner.ended ? outer : undefined
    const sandboxDir = owning?.sandboxDir ?? resolveSandboxDir(ctx, runId)
    const sandboxOwner = owning?.sandboxOwner ?? { ended: false }
    const rootRunId = outer?.rootRunId ?? outer?.runId ?? runId
    const sharedLimits = ctx.config.sharedLimits ?? outer?.sharedLimits
    // A site a person said no to stays refused in the runs started inside this one.
    const sites = outer?.sites ?? createSiteRun()
    // A lost lease stops the run at once, its tools included; so does a park or a failed journal
    // append.
    const runOptions: IAgentRunOptions =
      held || journal
        ? {
            ...options,
            signal: combineSignals([options.signal, held?.signal, journal?.stop.signal]),
          }
        : options
    const result = await runContext.run(
      {
        runId,
        startedAt,
        sandboxDir,
        sandboxOwner,
        rootRunId,
        sites,
        ...(ctx.approval ? { approval: ctx.approval } : {}),
        ...(sharedLimits ? { sharedLimits } : {}),
        ...(port ? { control: port } : {}),
        ...(journal ? { journal } : {}),
      },
      async () => {
        return withSpan(
          'agent.run',
          {
            [ATTR.RUN_ID]: runId,
            // A model object names itself: its provider and model id.
            [ATTR.PROVIDER]:
              typeof ctx.config.model === 'string'
                ? ctx.config.providerType
                : ctx.config.model.provider,
            [ATTR.MODEL]:
              typeof ctx.config.model === 'string' ? ctx.config.model : ctx.config.model.modelId,
          },
          async (span) => {
            try {
              const result = await runAgentLoopInner(ctx, runOptions, resumed, port, {
                dispatch,
                attempt,
                actionRecord: () => recorder.record(),
                ...(held ? { held } : {}),
                ...(journal ? { journal } : {}),
                ...(session ? { session } : {}),
              })
              // The run is over: what it never showed the model goes back to the host.
              if (port) {
                result.undelivered = port.detach()
              }
              const record = recorder.record()
              if (record) {
                result.actionRecord = record
              }
              span.setAttribute(ATTR.ITERATIONS, result.iterations)
              span.setAttribute(ATTR.USAGE_TOTAL_TOKENS, result.usage.totalTokens)
              span.setAttribute(ATTR.USAGE_INPUT_TOKENS, result.usage.inputTokens)
              span.setAttribute(ATTR.USAGE_OUTPUT_TOKENS, result.usage.outputTokens)
              return result
            } finally {
              // A run that threw cannot return `undelivered`; detaching here makes control.send
              // refuse from now on and leaves the leftovers readable through control.pending().
              port?.detach()
              // Nothing of a run that is over is in flight.
              const ended = runContext.getStore()?.state
              ended?.sharedBudget?.settle(ended)
              // Best-effort cleanup. If the run never wrote anything, rm with
              // force:true is a no-op; if it did, we drop the whole subtree. The
              // catch is intentional - we'd rather leak a temp dir than throw on
              // teardown and mask the real run result.
              // Only the owner removes it - or a run that outlived the owner: nobody else would.
              if (!owning || sandboxOwner.ended) {
                sandboxOwner.ended = true
                if (!ctx.config.keepSandbox) {
                  await rm(sandboxDir, { recursive: true, force: true }).catch(() => {})
                }
              }
            }
          },
        )
      },
    )
    // Lost at the very end, after the last await of the run: it still does not count as done here.
    if (held?.lost) {
      throw held.lost
    }
    return result
  } catch (err) {
    // Whatever the abort looked like on its way out, a lost lease is what ended the run.
    const thrown = held?.lost ?? err
    // A run that throws (a stop, a failure) cannot return its result: what it did before it
    // ended goes with the error, for a host that keeps the conversation (actionRecordOf).
    const record = actions?.record()
    carryActionRecord(thrown, record)
    // The session keeps a turn that never answered when it did something (a tool ran).
    if (session && record) {
      const stopped = options.signal?.aborted || isAbortError(err)
      await session.answer(withActionRecord('', record, stopped ? 'stopped' : 'failed'))
    }
    throw thrown
  } finally {
    await held?.release(warnOutside)
  }
}

// `actionRecord` on a thrown error: an own property, not enumerable (a log of the error is as it was).
const carryActionRecord = (err: unknown, record: string | undefined): void => {
  if (!record || typeof err !== 'object' || err === null) {
    return
  }
  try {
    Object.defineProperty(err, 'actionRecord', {
      value: record,
      enumerable: false,
      configurable: true,
    })
  } catch {
    // A frozen error: the record is lost with it, the error goes on as it was.
  }
}

// The run's effective tool strategy: 'auto' resolved against the live
// catalogue size, and 'search' only when find_tools is available.
const runToolStrategy = (ctx: IAgentInternalContext): EffectiveToolStrategy => {
  const s = resolveToolStrategy(ctx.config, ctx.toolCatalog.length)
  return s === 'search' && !ctx.findTools ? 'all' : s
}

const runAgentLoopInner = async (
  ctx: IAgentInternalContext,
  options: IAgentRunOptions,
  resumed: IRunSnapshot | undefined,
  port: RunControlPort | undefined,
  frame: IRunFrame,
): Promise<IAgentRunResult> => {
  const { signal } = options
  // On resume the saved input wins so the resumed run prompts the planner /
  // executor with the same context the original run had. Otherwise we'd
  // be silently mixing two different requests in the same trace.
  // History follows the same rule for symmetry - the original run's history
  // is what shaped the saved trace, so we keep it. Documented in README.
  let input = resumed?.input ?? options.input
  let history: IConversationTurn[] | undefined = resumed?.history
    ? [...resumed.history]
    : options.history
      ? [...options.history]
      : undefined
  const { dispatch, attempt, held, journal } = frame
  // The journal of the run the host started (not of a run inside one of its calls): only it
  // parks, and only its total takes the replayed calls' usage.
  const rootJournal = journal && !journal.nested ? journal : undefined
  const journalFatal = (): Error | undefined => {
    const stop = journal?.session.stopped
    return stop?.kind === 'fatal' ? stop.error : undefined
  }
  const compaction = resolveCompaction(ctx.config.compaction)
  const pageContextConfig = resolvePageContextConfig(ctx.config.pageContext)
  const limits = resolveLimits(ctx.config)
  const maxToolCalls = ctx.config.maxToolCalls

  // Every IUsage detail is filled (normalizeUsage) so accumulation never
  // produces NaN on a snapshot written by an older version.
  const totalUsage = normalizeUsage(resumed?.usage)
  const startedAt = runContext.getStore()?.startedAt ?? Date.now()
  const runId = runContext.getStore()?.runId ?? '<unknown>'

  // Per-run state shared with the stages and (through the run context) with
  // the tool wrappers.
  const toolGrant = toolGrantOf(resumed?.toolGrant ?? options.toolGrant)
  const state: IRunState = {
    usage: totalUsage,
    toolCalls: resumed?.toolCallCount ?? 0,
    turn: {
      chat: resumed?.sessionId ?? options.sessionId ?? ctx.config.sessionId ?? DEFAULT_SESSION_ID,
      ...(options.personWords === undefined ? {} : { words: options.personWords }),
      // What a resumed run read before, what stands around the words, what came with them.
      foreign:
        resumed !== undefined ||
        options.input.trim() !== options.personWords?.trim() ||
        options.context !== undefined ||
        Boolean(options.files?.length),
    },
    ...(toolGrant ? { toolGrant } : {}),
    // The yes was to the grant given now, not to one a snapshot kept.
    ...(resumed === undefined && options.toolGrantApproved === true
      ? { toolGrantApproved: true }
      : {}),
    strategy: runToolStrategy(ctx),
    discovered: [],
    activeSkills: [...(resumed?.activeSkills ?? [])],
    mcpSkillConsent: createMcpSkillRunConsent(),
    traceSummary: resumed?.traceSummary,
    traceSummaryUpTo: resumed?.traceSummaryUpTo ?? 0,
    userUpdates: (resumed?.userUpdates ?? [])
      .slice(0, (resumed?.userUpdates?.length ?? 0) - queuedOf(resumed).length)
      .map((u) => ({ ...u })),
    escalations: resumed?.escalations ?? 0,
    ...(resumed?.subagentsSpawned ? { subagentsSpawned: resumed.subagentsSpawned } : {}),
    ...(ctx.spawn ? { spawn: ctx.spawn } : {}),
    ...(options.thinking !== undefined ? { thinking: options.thinking } : {}),
    // The way to the person (config.askUser), on the run the host started only - a helper's run
    // asks through it (askUserChannelOf). A subagent the host defined is given its caller's.
    ...(ctx.askUser && !ctx.spawn
      ? {
          askUser: ctx.askUser.route ?? {
            ...(ctx.askUser.own as NonNullable<typeof ctx.askUser.own>),
            asked: { count: resumed?.questionsAsked ?? 0 },
          },
        }
      : {}),
    clock: createWaitClock(),
    // The page context in force: a resume keeps the snapshot's (like its input), a fresh run
    // takes the one it was given, cleaned and capped. Never a policy input: only the prompts read it.
    ...(() => {
      const pageContext = resumed
        ? resumed.pageContext
        : cleanPageContext(options.context, pageContextConfig)
      return pageContext ? { pageContext } : {}
    })(),
  }
  // The line a conversation keeps of the context the run was asked with.
  const pageNote = pageContextNote(state.pageContext)
  const sharedBudget = (port ?? ctx.spawn?.control)?.budget
  if (sharedBudget) {
    state.sharedBudget = sharedBudget
  }

  // proxiedCtx must be in scope BEFORE callPersistence so the persistence
  // error log carries the runId tag (the proxy attaches it; ctx.emit alone
  // does not). Order of declaration matters here.
  // The person's own answers to the run's questions (ask_user: a pick or their words, never one
  // nobody gave - a time limit, a stop): a step in which they answered is weighed by the
  // replanner, so an answer that selects work leads to that work in the same run.
  let personAnswers = 0
  const proxiedCtx: IAgentInternalContext = {
    ...ctx,
    run: state,
    emit: (event: AgentEvent) => {
      if (
        event.type === 'user.question-answered' &&
        event.automatic === false &&
        (event.action === 'choice' || event.action === 'other')
      ) {
        personAnswers += 1
      }
      if (event.type === 'usage') {
        // What the step had in flight is charged from here on, not counted twice.
        if (event.phase === 'execute') {
          sharedBudget?.settle(state)
        }
        accumulateUsage(totalUsage, event.usage)
        ctx.onUsage?.(event.usage)
        // What the replayed calls cost when they ran: in the run's total once, at the moment the
        // stage that made them reports (as it was then) - never in the agent's or the hosts'.
        const replayed = rootJournal ? takeReplayedUsage(rootJournal) : undefined
        if (replayed) {
          accumulateUsage(totalUsage, replayed)
        }
      }
      // Tagged with this run's id and numbered (seq / attempt) - also when a subagent's event
      // is forwarded from inside the child's own run context.
      dispatch(event)
    },
  }
  const store = runContext.getStore()
  if (store) {
    store.emit = proxiedCtx.emit
    store.state = state
  }
  // Audio the user attached is transcribed once, here, and travels as text from now on (a
  // resumed run's saved input already carries it). Refused when there is no transcription model.
  if (!resumed && options.files?.length) {
    input = await attachRunFiles(ctx.media, input, options.files, signal)
  }
  if (!resumed && state.pageContext) {
    proxiedCtx.emit({
      type: 'page.context',
      keys: pageContextKeys(state.pageContext),
      at: 'run',
      ...(state.pageContext.dropped ? { dropped: state.pageContext.dropped } : {}),
    })
  }
  // From here a `send` is announced as it comes (and anything sent earlier, now).
  // What still waited for the graph editor when the resumed run was cut off waits for it again.
  port?.attach(proxiedCtx.emit, queuedOf(resumed))
  // A message of the user goes into the run's record (a resume keeps it); returns what says so.
  const record = (
    m: QueuedMessage,
    at: 'round' | 'step' | 'final',
    reconciled: boolean,
  ): (() => void) => {
    state.userUpdates.push({ text: m.text, reconciled })
    // A context sent with the message replaces the run's: only the latest one is shown.
    const pageContext = m.context ? cleanPageContext(m.context, pageContextConfig) : undefined
    if (pageContext) {
      state.pageContext = pageContext
      if (state.turn) state.turn.foreign = true
    }
    return () => {
      proxiedCtx.emit({ type: 'message.delivered', id: m.id, text: m.text, at })
      // Queued behind the run's earlier writes, so it lands before the answer.
      void frame.session?.append(
        'user',
        withPageContextNote(neutralizeActionRecords(m.text), pageContext),
      )
      if (pageContext) {
        proxiedCtx.emit({
          type: 'page.context',
          keys: pageContextKeys(pageContext),
          at: 'message',
          ...(pageContext.dropped ? { dropped: pageContext.dropped } : {}),
        })
      }
    }
  }
  // Take what the user sent since the last boundary and hand it to the model: recorded, announced,
  // returned.
  const deliver = (at: 'round' | 'step' | 'final'): QueuedMessage[] => {
    if (!port) {
      return []
    }
    const taken = port.drain()
    for (const m of taken) {
      record(m, at, false)()
    }
    return taken
  }
  // A node of a graph at work is told what the person sent the run, at its own next round. It
  // needs no weighing here: the graph editor of the run weighs it at the wave's boundary.
  const steered = (steer: () => QueuedMessage[]): string[] =>
    steer().map((m) => {
      state.userUpdates.push({ text: m.text, reconciled: true })
      proxiedCtx.emit({ type: 'message.delivered', id: m.id, text: m.text, at: 'round' })
      return m.text
    })
  const steer = ctx.spawn?.steer
  if (port) {
    proxiedCtx.takeRoundUpdates = () => deliver('round').map((m) => m.text)
  } else if (steer) {
    proxiedCtx.takeRoundUpdates = () => steered(steer)
    proxiedCtx.updatesShared = true
  }
  const activate = (name: string, by: 'plan' | 'tool'): void => {
    activateSkill(ctx.skills ?? [], name, by, state, proxiedCtx.emit)
  }
  // An MCP server's skill is read (and verified) - and let in by the person, where its consent
  // says so - before it is activated: the planner's picks here, and a resumed run's active ones
  // below. One that is not let in is left out.
  const warnSkill = (message: string): void =>
    proxiedCtx.emit({ type: 'log', level: 'warn', message })
  const skillScope = mcpSkillConsentScope(ctx.approval, state.mcpSkillConsent, ctx.mcpSkillConsent)
  const activatePlanned = async (names: readonly string[] | undefined): Promise<void> => {
    if (!names?.length) {
      return
    }
    await prepareMcpSkills(ctx.skills ?? [], names, warnSkill, skillScope, signal)
    for (const name of names) {
      activate(name, 'plan')
    }
  }
  if (state.activeSkills.some(isMcpSkillName)) {
    await prepareMcpSkills(ctx.skills ?? [], state.activeSkills, warnSkill, skillScope, signal)
    state.activeSkills = state.activeSkills.filter((name) => {
      const skill = ctx.skills?.find((s) => s.name === name)
      return !skill || !isMcpSkill(skill) || isMcpSkillAllowed(skill, state.mcpSkillConsent)
    })
  }

  // Persistence facade. Hooks may be async; we await so a slow store
  // back-pressures the run. Write-hook failures are logged but never
  // propagate - persistence is observability, not a correctness boundary.
  const persistence: IPersistence | undefined = ctx.config.persistence
  const callPersistence = async (
    label: 'onRunStart' | 'onStepComplete' | 'onRunComplete',
    snapshot: IRunSnapshot,
  ): Promise<void> => {
    const fn = persistence?.[label]
    if (!fn) {
      return
    }
    // config.runLease: once the lease is lost, nothing more is written - terminal or not. Another
    // worker may own the run now, and this snapshot would overwrite its state.
    if (held?.lost) {
      return
    }
    try {
      await fn(snapshot)
    } catch (err) {
      proxiedCtx.emit({
        type: 'log',
        level: 'warn',
        message: `[persistence] ${label} threw: ${(err as Error).message}`,
      })
    }
  }

  // How much of the window the fixed part of every prompt takes (system, tool definitions,
  // skills): compaction judges the WHOLE context, not the history or the trace alone. Read live -
  // a lesson the agent writes mid-run grows the skills index.
  const promptOverhead = async (): Promise<number> => {
    const skills = ctx.skills ?? []
    return promptOverheadTokens({
      systemPrompt: ctx.config.systemPrompt,
      toolTokens: await toolDefinitionTokens(ctx.tools),
      searching: state.strategy === 'search',
      mcpInstructions: proxiedCtx.mcpInstructions,
      skillsText: [
        ...skills.map((s) => `- ${s.name}: ${s.description}`),
        ...skills.filter((s) => state.activeSkills.includes(s.name)).map((s) => s.content),
      ].join('\n'),
    })
  }
  // What the summariser is shown at most: a share of the window, so a long history is summarised
  // whole rather than overflowing the summariser's own window.
  const summaryInputTokens = Math.floor(compaction.contextWindowTokens * 0.6)

  // Automatic history compaction (fresh runs only - a resumed run already
  // carries the history its trace was built from). The run works on the
  // compacted copy; the caller's array is never mutated and gets the copy
  // back as result.compactedHistory.
  let compactedHistory: IConversationTurn[] | undefined
  // One attempt a run: once the summariser has written none, the rest of the run compacts
  // without asking it (and without paying for it again).
  let summaryFailed = false
  const summaryOptions = () => ({
    ...summaryCallOptions(ctx.config),
    skipModel: summaryFailed,
    onSummaryFailed: () => {
      summaryFailed = true
    },
  })
  // `sending`: the history is what the next call carries, which needs room for its answer. After
  // a run nothing is sent: the next one judges its own history at its start.
  const compactTurns = async (turns: IConversationTurn[], sending: boolean) => {
    const overheadTokens = await promptOverhead()
    return compactHistory(
      turns,
      stageModel(ctx, 'compaction', ctx.config.compaction?.model ?? ctx.synthesizerModel),
      {
        // Read at the call: a model seen to reason takes more room for its answer.
        thresholdTokens: sending
          ? historyThreshold(ctx.config, turns, overheadTokens)
          : compaction.thresholdTokens,
        overheadTokens,
        maxInputTokens: summaryInputTokens,
        keepRecentTurns: compaction.keepRecentTurns,
        ...summaryOptions(),
        signal,
        timeoutMs: ctx.config.llmTimeoutMs,
        onUsage: (usage) => proxiedCtx.emit({ type: 'usage', phase: 'compact', usage }),
      },
    )
  }
  const emitCompacted = (r: ICompactHistoryResult): void =>
    proxiedCtx.emit({
      type: 'context.compacted',
      scope: 'history',
      beforeTokens: r.beforeTokens,
      afterTokens: r.afterTokens,
      ...(r.fallback ? { fallback: true as const } : {}),
    })
  // config.memory: the stored session is what a fresh run reads when the host passed no history
  // of its own (read before the run's own turn is added).
  const { session } = frame
  const stored =
    session && !resumed && options.history === undefined ? await session.read() : undefined
  if (stored?.turns.length) {
    history = stored.turns
  }
  // Earlier turns are in front of the model: their answers are not the person's words.
  if (history?.length && state.turn) state.turn.earlier = true
  // So is a lesson the agent wrote to itself: every prompt lists it.
  if (state.turn && ctx.skills?.some((s) => s.origin?.kind === 'learned')) {
    state.turn.earlier = true
  }
  if (!resumed && history?.length && compaction.auto) {
    const r = await compactTurns(history, true)
    if (r.compacted) {
      history = r.history
      // A stored session is rewritten; a history the host passed goes back to the host. A
      // fallback is for what this run sends alone, so that a later run summarises the whole.
      if (!r.fallback) {
        if (stored) {
          await session?.rewrite(stored, r.history)
        } else {
          compactedHistory = r.history
        }
      }
      emitCompacted(r)
    }
  }
  // What was said goes into the session before anything answers it (a resumed run's is there).
  const remember = async (text: string, pageContext: IRunState['pageContext']): Promise<void> =>
    session?.append('user', withPageContextNote(neutralizeActionRecords(text), pageContext))
  if (!resumed) {
    await remember(input, state.pageContext)
  }

  // Automatic trace compaction, before each executor / replanner /
  // synthesizer call: once the rendered trace crosses the threshold, every
  // step but the last keepRecentSteps is folded into a running summary.
  // The trace itself stays intact (result, persistence, events).
  const maybeCompactTrace = async (trace: IStepResult[]): Promise<void> => {
    if (!compaction.auto || signal?.aborted) {
      return
    }
    const beforeTokens = estimateTokens(renderTrace(trace, traceViewOf(state)))
    // The window holds the fixed prompt and the history as well as the trace.
    const historyTokens = history?.length ? estimateTokens(renderTurns(history)) : 0
    const overhead = await promptOverhead()
    const recent = trace.slice(Math.max(0, trace.length - compaction.keepRecentSteps))
    const kept = estimateTokens(renderTraceSteps(recent))
    const summary = summaryTokens(ctx.config)
    const threshold = reachableThreshold(
      compactionThresholdTokens(ctx.config),
      compaction.thresholdTokens,
      // The trace is folded after any step: room for the summary, and for as many new steps
      // before the next one is due.
      overhead + historyTokens + kept + 2 * summary,
      estimateTokens(renderTraceSteps(trace)) - kept,
      summary,
    )
    if (beforeTokens + historyTokens + overhead <= threshold) {
      return
    }
    const upTo = trace.length - compaction.keepRecentSteps
    const from = state.traceSummary ? state.traceSummaryUpTo : 0
    if (upTo <= from) {
      return
    }
    const r = await summarizeTrace(
      trace.slice(from, upTo),
      state.traceSummary,
      stageModel(ctx, 'compaction', ctx.config.compaction?.model ?? ctx.synthesizerModel),
      {
        ...summaryOptions(),
        maxInputTokens: summaryInputTokens,
        signal,
        timeoutMs: ctx.config.llmTimeoutMs,
        render: renderTraceSteps,
        offset: from,
        fallbackRoomTokens: threshold - overhead - historyTokens,
      },
    )
    if (!r) {
      return
    }
    if (r.usage) {
      proxiedCtx.emit({ type: 'usage', phase: 'compact', usage: r.usage })
    }
    const view = { summary: r.summary, upTo }
    const afterTokens = estimateTokens(renderTrace(trace, view))
    // A fallback that saves nothing is not applied.
    if (r.fallback && afterTokens >= beforeTokens) {
      return
    }
    if (r.fallback) {
      state.traceShortened = view
    } else {
      state.traceSummary = r.summary
      state.traceSummaryUpTo = upTo
      delete state.traceShortened
    }
    proxiedCtx.emit({
      type: 'context.compacted',
      scope: 'trace',
      beforeTokens,
      afterTokens,
      ...(r.fallback ? { fallback: true as const } : {}),
    })
  }

  // Run-level budgets: token limits (legacy maxTotalTokens included) and the
  // tool-call cap. Reported once per run.
  let budgetReported = false
  const budgetBreach = ():
    { kind: BudgetKind; tokens: number; cap: number; scope?: 'tasks' } | undefined => {
    const tokens = checkLimits(totalUsage, limits)
    if (tokens) {
      return tokens
    }
    if (typeof maxToolCalls === 'number' && maxToolCalls > 0 && state.toolCalls >= maxToolCalls) {
      return { kind: 'tool-calls', tokens: state.toolCalls, cap: maxToolCalls }
    }
    return sharedBudget?.breach(state)
  }
  const reportBudget = (): boolean => {
    const breach = budgetBreach()
    if (!breach) {
      return false
    }
    if (!budgetReported) {
      budgetReported = true
      proxiedCtx.emit({ type: 'budget.exceeded', ...breach })
    }
    return true
  }

  let plan: IPlan
  // The Orchestrator mode: the graph this run runs (laid out below, or the snapshot's).
  let orchestrator: IOrchestratorSnapshot | undefined = resumed?.orchestrator
    ? (JSON.parse(JSON.stringify(resumed.orchestrator)) as IOrchestratorSnapshot)
    : undefined
  // Back in the queue already: a checkpoint says what is queued as it is written.
  delete orchestrator?.queued
  const orchestratorSettings = resolveOrchestrator(ctx.config.orchestrator)
  const announceGraph = (snap: IOrchestratorSnapshot): void => {
    proxiedCtx.emit({
      type: 'orchestrator.graph',
      version: 1,
      graph: snap.graph,
      definition: snap.definition,
      thought: snap.graph.thought,
      maxEdits: orchestratorSettings.maxEdits,
    })
  }
  if (resumed) {
    // Resume path: planner already ran, plan + trace are durable. The
    // synthetic plan.created on resume is a deliberate compromise so
    // consumers that attach mid-resume see the canonical plan shape they
    // expect; consumers that store the original event already saw it once.
    // Document as part of the resume contract (README.md).
    plan = resumed.plan as IPlan
    proxiedCtx.emit({
      type: 'log',
      level: 'info',
      message: `[resume] continuing run ${runId} from step ${resumed.stepIndex}/${plan.steps.length} (iterations=${resumed.iterations}, revisions=${resumed.revisions})`,
    })
    if (orchestrator) {
      announceGraph(orchestrator)
    }
    proxiedCtx.emit({ type: 'plan.created', plan })
  } else if (
    resolveAgentMode(options.mode ?? ctx.config.mode) === 'plan' &&
    (options.planning ?? ctx.config.planning) === false
  ) {
    // No planner: no model call, no 'plan' usage, no shared-limits admission, no journal entry,
    // no `agent.plan` span - and no skills picked (the executor can still load one).
    plan = directPlan(input)
    proxiedCtx.emit({ type: 'plan.created', plan })
  } else {
    try {
      // 'auto': one short question first - does this request need a plan at all? A stop of the
      // run during it is handled below, as one during the planner's call.
      let planned = true
      const mode = resolveAgentMode(options.mode ?? ctx.config.mode)
      let graphFirst = mode === 'orchestrator'
      if (mode === 'auto') {
        // A third answer: a graph of agents.
        const decided = await triageMode(input, history, proxiedCtx, signal)
        proxiedCtx.emit({ type: 'triage.decided', ...decided })
        planned = decided.planning
        graphFirst = decided.mode === 'orchestrator'
      } else if (mode === 'plan' && (options.planning ?? ctx.config.planning) === 'auto') {
        const decided = await triageRun(input, history, proxiedCtx, signal)
        proxiedCtx.emit({ type: 'triage.decided', ...decided })
        planned = decided.planning
      }
      let laidOut: IPlan | undefined
      if (graphFirst) {
        const outcome = await createGraphPlan(
          input,
          history,
          proxiedCtx,
          orchestratorSettings,
          signal,
        )
        if (outcome.kind === 'graph') {
          orchestrator = { graph: outcome.graph, definition: outcome.definition, visits: [] }
          laidOut = graphAsPlan(outcome.graph)
        } else if (outcome.kind === 'empty') {
          // Nothing for a tool to do: no steps, the answer is written at once.
          laidOut = { thought: outcome.thought || 'Nothing to lay out.', steps: [] }
        } else {
          // The run goes on in the plan mode, and says so.
          proxiedCtx.emit({
            type: 'orchestrator.fallback',
            reason: outcome.reason,
            ...(outcome.issues?.length ? { issues: outcome.issues } : {}),
          })
        }
      }
      // Without the planner: the one direct step of `planning: false` (announced below).
      plan =
        laidOut ??
        (planned ? await createInitialPlan(input, history, proxiedCtx, signal) : directPlan(input))
      if (orchestrator) {
        announceGraph(orchestrator)
      }
    } catch (caught) {
      // A failed journal append ends the run as failed, whatever the call it stopped threw.
      const fatal = journalFatal()
      const err = fatal ?? caught
      proxiedCtx.emit({ type: 'error', error: asError(err), phase: 'plan' })
      if (fatal || isAbortError(err) || signal?.aborted) {
        // Pre-plan failure: no currentPlan / trace yet, so we hand-build the
        // snapshot rather than going through buildSnapshot below (which
        // closes over those mutable bindings).
        await callPersistence('onRunComplete', {
          runId,
          startedAt,
          status: fatal ? 'failed' : 'cancelled',
          input,
          history,
          trace: [],
          usage: totalUsage,
          stepIndex: 0,
          iterations: 0,
          revisions: 0,
          error: (err as Error).message,
          completedAt: Date.now(),
          attempt,
          ...(held ? { leaseOwner: held.owner } : {}),
        })
        throw err
      }
      // Graceful degradation only for non-abort failures (e.g. schema validation
      // on a small model). Falls back to a single-step "answer directly" plan
      // rather than dropping the user's request.
      plan = {
        thought: 'Planner failed; answering directly without tool use.',
        steps: [
          {
            id: 'fallback',
            description: 'Answer the user directly using prior conversation and general knowledge.',
            expectedOutcome: 'A direct answer to the user request.',
          },
        ],
      }
    }
    proxiedCtx.emit({ type: 'plan.created', plan })
    await activatePlanned(plan.skills)
  }

  const trace: IStepResult[] = resumed ? [...resumed.trace] : []
  let currentPlan = plan
  // The saved stepIndex is the LOCAL "next index in currentPlan.steps" value,
  // NOT trace.length. They diverge after a replan revise: trace carries
  // pre-revise steps while stepIndex is reset to 0 against the new plan. Use
  // resumed.stepIndex directly so we don't skip steps in the post-revise plan.
  let stepIndex = resumed?.stepIndex ?? 0
  let iterations = resumed?.iterations ?? 0
  let revisions = resumed?.revisions ?? 0
  const maxRevisions = ctx.config.maxRevisions ?? 2

  // Build a complete snapshot for the current loop state. Centralises the
  // 14-field literal that used to be repeated at every persistence call site.
  const buildSnapshot = (
    status: IRunSnapshot['status'],
    extra: Partial<IRunSnapshot> = {},
  ): IRunSnapshot => ({
    runId,
    startedAt,
    status,
    input,
    history,
    plan: currentPlan,
    trace,
    usage: totalUsage,
    ...(orchestrator
      ? { orchestrator: JSON.parse(JSON.stringify(orchestrator)) as IOrchestratorSnapshot }
      : {}),
    stepIndex,
    iterations,
    revisions,
    ...(state.traceSummary
      ? { traceSummary: state.traceSummary, traceSummaryUpTo: state.traceSummaryUpTo }
      : {}),
    ...(state.activeSkills.length ? { activeSkills: [...state.activeSkills] } : {}),
    ...(state.toolCalls ? { toolCallCount: state.toolCalls } : {}),
    ...(state.toolGrant ? { toolGrant: [...state.toolGrant] } : {}),
    ...(state.userUpdates.length ? { userUpdates: state.userUpdates.map((u) => ({ ...u })) } : {}),
    ...(state.pageContext ? { pageContext: state.pageContext } : {}),
    ...(state.escalations ? { escalations: state.escalations } : {}),
    ...(state.subagentsSpawned ? { subagentsSpawned: state.subagentsSpawned } : {}),
    // The run's own count only: a routed subagent's questions are its caller's.
    ...(state.askUser && !ctx.askUser?.route && state.askUser.asked.count
      ? { questionsAsked: state.askUser.asked.count }
      : {}),
    attempt,
    ...(frame.session ? { sessionId: frame.session.id } : {}),
    ...(held ? { leaseOwner: held.owner } : {}),
    ...extra,
  })

  // A record of a run that is going. A message to a graph nobody decided about yet is on it as
  // queued: a run that dies here is resumed with it.
  const checkpoint = (): IRunSnapshot => {
    const snapshot = buildSnapshot('executing')
    const steered = ctx.config.orchestrator?.steerNodes === true
    const queued = snapshot.orchestrator && !steered ? (port?.peek() ?? []) : []
    if (queued.length && snapshot.orchestrator) {
      snapshot.userUpdates = [
        ...(snapshot.userUpdates ?? []),
        ...queued.map((m) => ({ text: m.text, reconciled: false })),
      ]
      // Its context cleaned, as the run's.
      snapshot.orchestrator.queued = queued.map((m) => {
        const context = m.context ? cleanPageContext(m.context, pageContextConfig) : undefined
        return context ? { context: Object.fromEntries(context.entries) } : {}
      })
    }
    return snapshot
  }

  // Skip onRunStart on resume - the original run already fired it. We don't
  // want consumers seeing two starts for the same runId.
  if (!resumed) {
    if (rootJournal && persistence?.onRunStart) {
      // persistence.journal: NOT fail-open. A run whose start is not on record can never be
      // resumed (no snapshot) and its id never reused (it has journal entries), so a write its
      // tools made would be made again by the run that replaces it. It stops before its first
      // step instead - so far only model calls have been made, and they are on record.
      if (held?.lost) {
        throw held.lost
      }
      try {
        await persistence.onRunStart(checkpoint())
      } catch (err) {
        const e = new Error(
          `[start] persistence.onRunStart threw while recording run ${runId}; with a call journal a run that is not on record cannot be resumed, so it stops before its first step: ${asError(err).message}`,
          { cause: err },
        )
        proxiedCtx.emit({ type: 'error', error: e, phase: 'plan' })
        await callPersistence(
          'onRunComplete',
          buildSnapshot('failed', { error: e.message, completedAt: Date.now() }),
        )
        throw e
      }
    } else {
      await callPersistence('onRunStart', checkpoint())
    }
  }

  // Capture the post-iteration "next loop entry" state. Called at every
  // iteration boundary (clean continue / replan continue / replan revise);
  // crash recovery from the last checkpoint resumes at exactly the saved
  // stepIndex / currentPlan / trace, with no re-execution of completed steps.
  const persistCheckpoint = async (): Promise<void> => {
    await callPersistence('onStepComplete', checkpoint())
  }

  // persistence.journal: the run as it stood at the start of the step in flight (after the loop:
  // with every step done) - what a park writes (status 'waiting'), and a run that fails or is
  // stopped there: a resume replays the step from its journal segment.
  let boundary: IRunSnapshot | undefined
  // Without a journal there is nothing to replay from, so a run that fails or is stopped is
  // written as it stands, but for WHERE a resume picks it up: a step that did not finish is not
  // counted (iterations), one that finished is not run again (stepIndex), and after the loop no
  // step is left.
  let resumeAt: Partial<IRunSnapshot> = {}
  // The record of a run that failed or was stopped: what `resumeFromRunId` continues from.
  const stoppedSnapshot = (status: 'failed' | 'cancelled', error: string): IRunSnapshot => {
    const end = { error, completedAt: Date.now() }
    if (!rootJournal || !boundary) {
      return buildSnapshot(status, { ...resumeAt, ...end })
    }
    const { userUpdates: _userUpdates, ...rest } = boundary
    void _userUpdates
    return {
      ...rest,
      status,
      // As a park does: what the user said during the step is kept.
      ...(state.userUpdates.length
        ? { userUpdates: state.userUpdates.map((u) => ({ ...u })) }
        : {}),
      ...end,
    }
  }
  // The step-start boundary (`done`: the loop is over, only the answer is left).
  const markBoundary = (done = false): void => {
    resumeAt = done ? { stepIndex: currentPlan.steps.length } : {}
    if (rootJournal) {
      boundary = {
        ...buildSnapshot('executing', resumeAt),
        trace: [...trace],
        usage: { ...totalUsage },
      }
    }
  }
  // The run parks: what the round waits for goes on record, and run() resolves with it.
  const parkRun = async (journalScope: IJournalScope): Promise<IAgentRunResult> => {
    const parked: IParkedRun = { runId, items: [...journalScope.session.items], at: Date.now() }
    const base = boundary ?? buildSnapshot('executing')
    const { completedAt: _completedAt, error: _error, text: _text, ...rest } = base
    void [_completedAt, _error, _text]
    const snapshot: IRunSnapshot = {
      ...rest,
      status: 'waiting',
      // What the user said during the step is kept: forgetting it would be worse than a replay
      // that diverges on it.
      ...(state.userUpdates.length
        ? { userUpdates: state.userUpdates.map((u) => ({ ...u })) }
        : {}),
      parked,
    }
    const hook = persistence?.onRunPark
      ? ('onRunPark' as const)
      : persistence?.onStepComplete
        ? ('onStepComplete' as const)
        : undefined
    if (!hook) {
      proxiedCtx.emit({
        type: 'log',
        level: 'warn',
        message: `[park] persistence has neither onRunPark nor onStepComplete: run ${runId} parked, but its snapshot is not on record`,
      })
    } else {
      if (held?.lost) {
        throw held.lost
      }
      try {
        await persistence?.[hook]?.(snapshot)
      } catch (err) {
        // A park that is not on record cannot be resumed with its answers: the run fails.
        const e = new Error(
          `[park] persistence.${hook} threw while parking run ${runId}; the run could not park: ${asError(err).message}`,
          { cause: err },
        )
        proxiedCtx.emit({ type: 'error', error: e, phase: 'execute' })
        await callPersistence('onRunComplete', stoppedSnapshot('failed', e.message))
        throw e
      }
    }
    warnUnusedAnswers()
    proxiedCtx.emit({ type: 'run.parked', items: parked.items, at: parked.at })
    return {
      runId,
      text: '',
      plan: currentPlan,
      trace: [...base.trace],
      iterations: base.iterations,
      usage: totalUsage,
      ...(pageNote ? { pageNote } : {}),
      parked,
    }
  }
  // An answer this resume was given for an item the run never reached (it diverged before it).
  const warnUnusedAnswers = (): void => {
    for (const id of rootJournal ? unusedAnswers(rootJournal) : []) {
      proxiedCtx.emit({
        type: 'log',
        level: 'warn',
        message: `[resume] the answer for "${id}" was not used: the run did not come to that item again (its replay diverged before it)`,
      })
    }
  }
  // The run stopped for the journal's sake: it parked, or an append failed.
  const journalStop = async (
    phase: 'execute' | 'replan' | 'synthesize',
  ): Promise<IAgentRunResult | undefined> => {
    const fatal = journalFatal()
    if (fatal) {
      proxiedCtx.emit({ type: 'error', error: fatal, phase })
      await callPersistence('onRunComplete', stoppedSnapshot('failed', fatal.message))
      throw fatal
    }
    if (rootJournal?.session.stopped?.kind === 'park') {
      return parkRun(rootJournal)
    }
    return undefined
  }

  // The Orchestrator mode: the graph runs on the pipeline engine instead of the step loop. Each
  // finished visit is a step of the trace and a checkpoint; a resume answers those from the
  // snapshot and runs the rest. A node that fails ends the graph, not the run: the answer is
  // written from what was done.
  let graphRun: IOrchestratedRun | undefined
  if (orchestrator) {
    const graph = orchestrator
    const recorded = [...graph.visits]
    const steerNodes = ctx.config.orchestrator?.steerNodes === true
    // A visit or a decision is on record: with a journal, a run stopped later is written with it.
    const persistGraph = async (): Promise<void> => {
      markBoundary()
      await persistCheckpoint()
    }
    // A stop does not wait for the snapshot's write (the store may hang, or be what stopped the
    // run): the decision is made, and the closing snapshot has it, so the messages are said to be
    // delivered at once.
    const onDecision = async (weighed: readonly Pick<QueuedMessage, 'text'>[]): Promise<void> => {
      const unsaid = (port?.drain(weighed) ?? []).map((m) => record(m, 'step', true))
      const say = (): void => {
        for (const one of unsaid.splice(0)) {
          one()
        }
      }
      if (signal?.aborted) {
        say()
      }
      signal?.addEventListener('abort', say, { once: true })
      await persistGraph()
      signal?.removeEventListener('abort', say)
      say()
    }
    markBoundary()
    if (journal) {
      startJournalSegment(journal, GRAPH_SEGMENT)
    }
    try {
      graphRun = await runOrchestratedGraph(proxiedCtx, {
        input,
        definition: graph.definition,
        resources: orchestratorResources(proxiedCtx),
        settings: orchestratorSettings,
        steerNodes,
        state,
        done: recorded,
        onVisit: async (record, step) => {
          graph.visits.push(record)
          trace.push(step)
          iterations++
          await persistGraph()
        },
        ...(signal ? { signal } : {}),
        // Edits while it runs: the editor weighs the person's messages at each pause between
        // waves - decided first, then delivered.
        edits: {
          snapshot: graph,
          waitingMessages: () => port?.peek() ?? [],
          ...(steerNodes ? { takeMessages: () => deliver('step') } : {}),
          onDecision,
        },
      })
    } catch (err) {
      proxiedCtx.emit({ type: 'error', error: asError(err), phase: 'execute' })
      await callPersistence(
        'onRunComplete',
        stoppedSnapshot(
          isAbortError(err) || signal?.aborted ? 'cancelled' : 'failed',
          (err as Error).message,
        ),
      )
      throw err
    }
    if (graphRun.error) {
      proxiedCtx.emit({ type: 'error', error: graphRun.error, phase: 'execute' })
      // The answer says plainly which node failed, why, and what was never made.
      trace.push({
        step: {
          id: 'graph-failed',
          description: 'The graph of agents did not finish',
          expectedOutcome: '',
        },
        summary: renderGraphFailure(graph.definition, graph.visits, graphRun.error),
        toolCalls: [],
        durationMs: 0,
        blocked: true,
      })
    }
    stepIndex = currentPlan.steps.length
  }

  // The writes of a step that failed, for the step a revised plan puts in its place.
  let replaced: IStepWrites | undefined
  // A successful call that changed something (a helper's work counts).
  const isAppliedWrite = (c: IStepResult['toolCalls'][number]): boolean => {
    if (!c.ok || isReplayedToolOutput(c.output)) {
      return false
    }
    const tool = ctx.tools[c.name]
    return (
      c.name === SPAWN_SUBAGENT_TOOL ||
      (!ctx.builtinTools?.[c.name] && !(tool && isReadOnlyCall(tool, c.input)))
    )
  }

  while (!orchestrator && iterations < ctx.config.maxIterations) {
    markBoundary()
    if (signal?.aborted) {
      const stopped = await journalStop('execute')
      if (stopped) {
        return stopped
      }
      // As every other stop: announced, and on record as cancelled.
      const err = new DOMException('Aborted', 'AbortError')
      proxiedCtx.emit({ type: 'error', error: err, phase: 'execute' })
      await callPersistence('onRunComplete', stoppedSnapshot('cancelled', err.message))
      throw err
    }
    if (stepIndex >= currentPlan.steps.length) {
      break
    }
    if (reportBudget()) {
      break
    }
    // Increment AFTER the early-break checks so iterations counts only
    // iterations that actually ran a step; an early break on token cap or
    // last-step doesn't inflate result.iterations by 1.
    iterations++
    const answersBefore = personAnswers
    resumeAt = { iterations: iterations - 1 }
    if (journal) {
      startJournalSegment(journal, String(iterations))
    }

    const step = currentPlan.steps[stepIndex]
    if (store) {
      store.currentStep = step
    }
    // With config.executorTiers: the tier the planner's rating names (or the nearest configured
    // one), announced with the step. Without: nothing here, and the event is what it always was.
    const tiers = ctx.tiers
    const routed = tiers ? pickTier(step.complexity, tiers.configured) : undefined
    // `index` is the step's 1-based number in the RUN (the steps already done + this one, across
    // revisions), `total` that plus what the current plan has left after it - the browser
    // sibling's numbers: "2/3". (onStepStart's `index` below stays the 0-based place in the plan.)
    proxiedCtx.emit({
      type: 'step.start',
      step,
      index: trace.length + 1,
      total: trace.length + (currentPlan.steps.length - stepIndex),
      ...(tiers && routed
        ? { tier: routed.tier, model: tiers.ids[routed.tier], tierReason: routed.reason }
        : {}),
    })

    // Per-step abort: separate from the run-level signal so the user can
    // cancel just the current step (records as blocked, replanner runs)
    // without aborting the whole run.
    const stepAC = new AbortController()
    if (options.onStepStart) {
      try {
        options.onStepStart({ step, index: stepIndex, abort: () => stepAC.abort() })
      } catch (err) {
        // Don't let a buggy callback crash the run; emit a log warn so the
        // surface is observable.
        proxiedCtx.emit({
          type: 'log',
          level: 'warn',
          message: `[step] onStepStart callback threw: ${(err as Error).message}`,
        })
      }
    }
    const stepSignal = combineSignals([signal, stepAC.signal])

    // The step's writes (tiers.ts): what another attempt at it must not make again. A step that
    // takes the place of a failed one is such an attempt.
    const writes = replaced ?? createStepWrites()
    replaced = undefined
    let failed: IStepWrites | undefined
    state.stepWrites = writes
    // The calls made so far, should the step end by throwing.
    let made: () => IStepResult['toolCalls'] = () => []
    let result: IStepResult
    try {
      await maybeCompactTrace(trace)
      if (!tiers || !routed) {
        const calls: IStepResult['toolCalls'] = []
        made = () => calls
        result = (
          await executeStepAttempt(
            input,
            currentPlan,
            step,
            trace,
            history,
            proxiedCtx,
            stepSignal,
            { calls },
          )
        ).result
      } else {
        // ESCALATION: an attempt that failed in a way a stronger model could fix is retried on
        // the next stronger configured tier, before the replanner hears of it. The retry
        // CONTINUES the step: it is shown the earlier attempts' tool calls and results, and the
        // tool wrapper does not execute again a write that already succeeded (state.stepWrites).
        let tier = routed.tier
        const earlier: IEarlierAttempt[] = []
        const escalations: IStepEscalation[] = []
        const startedAt = Date.now()
        const mayEscalate = (): boolean =>
          tiers.escalation.enabled &&
          escalations.length < tiers.escalation.maxPerStep &&
          (state.escalations ?? 0) < tiers.escalation.maxPerRun &&
          !stepSignal.aborted &&
          !budgetBreach()
        for (;;) {
          const calls: IStepResult['toolCalls'] = []
          made = () => [...earlier.flatMap((a) => a.toolCalls), ...calls]
          let attempt: Awaited<ReturnType<typeof executeStepAttempt>> | undefined
          let failure: { error: unknown } | undefined
          try {
            attempt = await executeStepAttempt(
              input,
              currentPlan,
              step,
              trace,
              history,
              proxiedCtx,
              stepSignal,
              { model: tiers.models[tier], calls, ...(earlier.length ? { earlier } : {}) },
            )
          } catch (err) {
            failure = { error: err }
          }
          const next = mayEscalate() ? nextStrongerTier(tier, tiers.configured) : undefined
          const reason = !next
            ? undefined
            : failure
              ? isEscalatableError(failure.error)
                ? ('error' as const)
                : undefined
              : escalationReasonOf(attempt!.outcome)
          if (!next || !reason) {
            if (failure) {
              throw failure.error
            }
            const last = attempt!.result
            result = {
              ...last,
              // Every attempt's calls, in order: all of them happened.
              toolCalls: [...earlier.flatMap((a) => a.toolCalls), ...last.toolCalls],
              durationMs: Date.now() - startedAt,
              tier,
              model: tiers.ids[tier],
              ...(escalations.length ? { escalations } : {}),
            }
            break
          }
          earlier.push({
            tier,
            reason,
            summary: failure ? asError(failure.error).message : attempt!.result.summary,
            toolCalls: failure ? calls : attempt!.result.toolCalls,
          })
          if (failure) {
            proxiedCtx.emit({
              type: 'log',
              level: 'warn',
              message: `[step] the ${tier} model failed on step "${step.id}", retrying on ${next}: ${clipText(asError(failure.error).message, 300)}`,
            })
          }
          escalations.push({ from: tier, to: next, reason })
          state.escalations = (state.escalations ?? 0) + 1
          writes.attempt++
          proxiedCtx.emit({
            type: 'step.escalated',
            step,
            from: tier,
            to: next,
            model: tiers.ids[next] ?? '',
            reason,
          })
          tier = next
        }
      }
    } catch (err) {
      // persistence.journal: the run parked (or an append failed) - not a stop of the user's.
      // A run inside a tool call that parked just ends: the call above it parks the run.
      if (journal?.nested && journal.parked) {
        throw err
      }
      const stopped = await journalStop('execute')
      if (stopped) {
        return stopped
      }
      // Distinguish run-level abort (propagate) from step-level abort
      // (treat as blocker so the replanner gets a chance to recover).
      if (signal?.aborted) {
        proxiedCtx.emit({ type: 'error', error: asError(err), phase: 'execute' })
        await callPersistence('onRunComplete', stoppedSnapshot('cancelled', (err as Error).message))
        throw err
      }
      if (stepAC.signal.aborted && isAbortError(err)) {
        proxiedCtx.emit({
          type: 'log',
          level: 'info',
          message: `[step] aborted via onStepStart callback; replanner will decide what to do`,
        })
        const toolCalls = made()
        const unfinished = await Promise.all(
          [...writes.open].map(async (c) => ({
            name: c.name,
            input: await sanitizeForEvent(proxiedCtx, c.name, c.input),
          })),
        )
        const note = failedStepNote(toolCalls.filter(isAppliedWrite), unfinished)
        result = {
          step,
          summary: note ? `[step aborted by caller]\n${note}` : '[step aborted by caller]',
          toolCalls,
          durationMs: 0,
          blocked: true,
        }
        failed = writes
      } else {
        proxiedCtx.emit({ type: 'error', error: asError(err), phase: 'execute' })
        await callPersistence('onRunComplete', stoppedSnapshot('failed', (err as Error).message))
        throw err
      }
    } finally {
      state.stepWrites = undefined
    }
    if (journal?.session.stopped) {
      const stopped = await journalStop('execute')
      if (stopped) {
        return stopped
      }
    }
    trace.push(result)
    resumeAt = { stepIndex: stepIndex + 1 }
    proxiedCtx.emit({ type: 'step.complete', step, result })
    // Persistence checkpoint is intentionally NOT called here. It fires at
    // the END of the iteration (after the replanner decision) so the
    // serialized stepIndex / currentPlan reflect a stable next-loop-entry
    // state. See the three persistCheckpoint() calls below.

    // A budget crossed during the step ends execution right here: no
    // replanner call, straight to synthesis.
    if (reportBudget()) {
      stepIndex++
      break
    }

    // A message from the user forces the replanner, whatever the trigger: a plan made
    // before the user spoke may no longer be the right one. That call ignores
    // maxRevisions and is not counted against it; it still needs an iteration left to
    // act on a revised plan (maxIterations).
    deliver('step')
    const freshUpdates = state.userUpdates.filter((u) => !u.reconciled).length
    const byUser = freshUpdates > 0 && iterations < ctx.config.maxIterations && !signal?.aborted
    // The person answered a question in this step: what they chose may be work the plan does not
    // hold yet (a plan of "ask which" alone ends after the question otherwise). Bounded by the
    // questions a run may ask; not a revision of the failure kind.
    const byAnswer =
      !byUser &&
      personAnswers > answersBefore &&
      iterations < ctx.config.maxIterations &&
      !signal?.aborted

    const nextStep = currentPlan.steps[stepIndex + 1] ?? null
    const isLastPlannedStep = nextStep === null

    // A last step that FAILED (the 'failure' rule: blocked, or a tool call that stayed failed)
    // still reaches the replanner, which may add steps that repair it - as in the browser
    // sibling - while a step and a revision are left for it. A clean last step ends the plan
    // without a call, whatever `replanAfter` says.
    const failedLast =
      isLastPlannedStep &&
      shouldCallReplanner(result) &&
      iterations < ctx.config.maxIterations &&
      revisions < maxRevisions &&
      !signal?.aborted
    if (isLastPlannedStep && !byUser && !byAnswer && !failedLast) {
      proxiedCtx.emit({
        type: 'replan.decision',
        mode: 'finish',
        reason: 'last planned step reached',
        cause: 'last-step',
      })
      break
    }

    // The trigger is host-configurable (replanAfter); a predicate is bounded
    // by the same watchdog/abort as an LLM call and falls back to the
    // 'failure' rule on error, so it can never stall the run.
    const wantReplanner =
      byUser ||
      byAnswer ||
      (await replanTriggered(ctx.config.replanAfter, result, {
        signal,
        timeoutMs: ctx.config.llmTimeoutMs ?? 0,
        onError: (err) =>
          proxiedCtx.emit({
            type: 'log',
            level: 'warn',
            message: `[runner] replanAfter predicate threw - using the failure rule: ${(err as Error).message}`,
          }),
      }))
    if (!wantReplanner) {
      proxiedCtx.emit({
        type: 'replan.decision',
        mode: 'continue',
        reason: 'replan trigger not met, skipping LLM replanner',
        cause: 'clean-step',
      })
      stepIndex++
      await persistCheckpoint()
      continue
    }

    let decision: ReplanDecision
    // The replanner call itself failed (unparseable output, a schema mismatch, the provider down
    // after its retries): the decision below is a fallback, not the model's.
    let replanFailed = false
    // Set when `config.decisionModel` made the decision: the replanner was not called.
    let decidedConfidence: number | undefined
    try {
      await maybeCompactTrace(trace)
      // A message from the user is weighed by the replanner itself: what the user wants now is
      // not a closed question.
      const quick =
        byUser || byAnswer
          ? undefined
          : await decideWithDecisionModel(input, currentPlan, trace, nextStep, proxiedCtx, signal)
      decidedConfidence = quick?.confidence
      decision =
        quick?.decision ??
        (await decideNextAction(
          input,
          currentPlan,
          trace,
          nextStep,
          proxiedCtx,
          signal,
          freshUpdates,
          byAnswer,
        ))
    } catch (err) {
      const stopped = await journalStop('replan')
      if (stopped) {
        return stopped
      }
      proxiedCtx.emit({ type: 'error', error: asError(err), phase: 'replan' })
      // A stop is a stop, and credentials the provider refuses will not work for the next call
      // either: those end the run, as before.
      if (isAbortError(err) || signal?.aborted || isAuthError(err)) {
        await callPersistence(
          'onRunComplete',
          stoppedSnapshot(
            isAbortError(err) || signal?.aborted ? 'cancelled' : 'failed',
            (err as Error).message,
          ),
        )
        throw err
      }
      // Anything else must not throw away the steps already done: a decision nobody could make
      // is "carry on with the plan as it is". The run's budgets still apply - the failed
      // attempt's usage is already counted, and the loop checks them before the next step.
      const why = clipText(asError(err).message, 300)
      proxiedCtx.emit({
        type: 'log',
        level: 'warn',
        message: `[replan] the replanner failed, continuing with the existing plan: ${why}`,
      })
      replanFailed = true
      decision = { mode: 'continue', reason: `replanner failed: ${why}` }
    }
    proxiedCtx.emit({
      type: 'replan.decision',
      mode: decision.mode,
      reason: decision.reason,
      cause: byUser
        ? 'user-message'
        : byAnswer
          ? 'user-answer'
          : decidedConfidence !== undefined
            ? 'decision-model'
            : 'llm-decision',
      ...(replanFailed ? { failed: true } : {}),
      ...(decidedConfidence !== undefined ? { confidence: decidedConfidence } : {}),
    })
    // Weighed, whatever it decided: from here the messages are part of the run's story. A
    // replanner that failed weighed nothing: the next boundary asks it again.
    if (!replanFailed) {
      for (const u of state.userUpdates) {
        u.reconciled = true
      }
    }

    if (decision.mode === 'finish') {
      break
    }
    if (decision.mode === 'revise') {
      if (!byUser && revisions >= maxRevisions) {
        proxiedCtx.emit({ type: 'revisions.exceeded', cap: maxRevisions })
        break
      }
      if (!byUser) {
        revisions++
      }
      currentPlan = reviseInto(proxiedCtx, decision.newPlan)
      proxiedCtx.emit({ type: 'plan.revised', plan: currentPlan, reason: decision.reason })
      await activatePlanned(currentPlan.skills)
      stepIndex = 0
      // The first step of the revised plan stands in for the one that failed: an identical write
      // there is answered from what that one did.
      if (failed) {
        failed.attempt++
        replaced = failed
      }
      await persistCheckpoint()
      continue
    }
    if (isLastPlannedStep) {
      // Forced by a message or by a failed last step, and the replanner found nothing to add:
      // nothing left to run.
      break
    }
    stepIndex++
    await persistCheckpoint()
  }

  // Every step was cut off before it wrote a word or called a tool: the run has no answer, and
  // says why - never the note for the model as if the assistant had said it.
  const allCut =
    !orchestrator &&
    trace.length > 0 &&
    trace.every(
      (r) => r.toolCalls.length === 0 && r.summary === `Step produced no output.\n${CUT_STEP_NOTE}`,
    )
  if (allCut) {
    const err = new Error(
      outputCapNotice(ctx.config, 'executor', 'length') ??
        "[executor] the model's output was cut off",
    )
    proxiedCtx.emit({ type: 'error', error: err, phase: 'execute' })
    await callPersistence('onRunComplete', stoppedSnapshot('failed', err.message))
    throw err
  }

  let text: string
  // The loop is over: a run that fails or is stopped from here on resumes at the answer.
  markBoundary(true)
  if (journal) {
    startJournalSegment(journal, 'f')
  }
  try {
    // Last chance to be heard before the answer is written: by the call that writes it. Without one
    // (the steps' own words are the answer) what is still queued is `undelivered`.
    const written = async (): Promise<string> => {
      deliver('final')
      await maybeCompactTrace(trace)
      return synthesizeAnswer(input, currentPlan, trace, history, proxiedCtx, signal)
    }
    const own = ctx.config.synthesize === true ? '' : stepsOwnWords(trace)
    // 'auto': only a run that was one direct step - asked for the answer itself - and said
    // something goes without the synthesizer.
    const directOnly =
      trace.length === 1 && currentPlan.steps.length === 1 && currentPlan.steps[0].direct === true
    if (orchestrator && graphRun) {
      // A graph's own words are what its last node(s) said; 'auto' skips the synthesizer when
      // one last node answered.
      const words = graphOwnWords(graphRun)
      if (
        ctx.config.synthesize === false ||
        (ctx.config.synthesize === 'auto' && singleTerminal(graphRun, orchestrator.definition))
      ) {
        text = words
      } else {
        text = await written()
      }
    } else if (
      ctx.config.synthesize === false ||
      (ctx.config.synthesize === 'auto' && directOnly && own.length > 0)
    ) {
      // No answering call: the steps' own words are the answer.
      text = own
    } else {
      text = await written()
    }
  } catch (err) {
    const stopped = await journalStop('synthesize')
    if (stopped) {
      return stopped
    }
    proxiedCtx.emit({ type: 'error', error: asError(err), phase: 'synthesize' })
    await callPersistence(
      'onRunComplete',
      stoppedSnapshot(
        isAbortError(err) || signal?.aborted ? 'cancelled' : 'failed',
        (err as Error).message,
      ),
    )
    throw err
  }
  warnUnusedAnswers()
  proxiedCtx.emit({ type: 'final', text })
  await frame.session?.answer(withActionRecord(text, frame.actionRecord()))
  await callPersistence(
    'onRunComplete',
    buildSnapshot('complete', {
      text,
      completedAt: Date.now(),
    }),
  )
  // The stored session, with this turn in it, is compacted for the next run - with a written
  // summary only: a fallback would drop turns for good, so the next run tries again instead.
  if (session && compaction.auto && !signal?.aborted) {
    const after = await session.read()
    const r = after.turns.length ? await compactTurns(after.turns, false) : undefined
    if (r?.compacted && !r.fallback && (await session.rewrite(after, r.history))) {
      emitCompacted(r)
    }
  }

  return {
    runId,
    text,
    plan: currentPlan,
    trace,
    iterations,
    usage: totalUsage,
    ...(compactedHistory ? { compactedHistory } : {}),
    ...(pageNote ? { pageNote } : {}),
  }
}

// A revised plan follows the planner's rules too: the same step cap and
// only configured skills.
const reviseInto = (ctx: IAgentInternalContext, plan: IPlan): IPlan => {
  const cap = planStepCap(ctx)
  if (plan.steps.length > cap) {
    ctx.emit({
      type: 'log',
      level: 'warn',
      message: `[replan] revised plan has ${plan.steps.length} steps; truncated to hard cap ${cap}`,
    })
  }
  const skills = filterPlanSkills(ctx, plan.skills)
  const { skills: _drop, ...rest } = plan
  return { ...rest, steps: plan.steps.slice(0, cap), ...(skills ? { skills } : {}) }
}

const asError = (err: unknown): Error =>
  err instanceof Error ? err : new Error(typeof err === 'string' ? err : JSON.stringify(err))

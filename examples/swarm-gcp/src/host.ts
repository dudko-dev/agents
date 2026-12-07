// The swarm of one process: the session transitions (session.ts) with what follows each one, and
// the jobs no transition does. The gateway and the worker both make one (`Swarm`); neither keeps
// anything of a session in memory - any instance may serve any call.
//
//   - the OUTBOX: the effects a transition decided (Cloud Tasks to enqueue), made right after its
//     transaction by the process that ran it (`drain`), in the order they were decided, one at a
//     time; the first that fails stops the drain and is retried with backoff. A process that dies
//     between its commit and its drain leaves the effects in Firestore, and the session's
//     `outboxAt` says so: the SWEEP (a Cloud Scheduler job, every minute) drains what is overdue.
//     A task that STARTS a turn or a child and cannot be enqueued for OUTBOX_MAX_ATTEMPTS tries is
//     given up and what it would have run FAILS (the session goes on, the client sees why);
//     every other task (a resume, a pipeline's next step, a timer) is never given up - dropping
//     one would leave the session "running" for something nobody will finish;
//   - the TIMER: one scheduled task per session, at its earliest deadline - the idle end
//     (SESSION_IDLE_TIMEOUT_MS), the watchdog, the retention;
//   - the WATCHDOG: a phase the session still counts as working that nobody has heard of for
//     three lease TTLs (no attempt began, no lease renewed) and whose task is gone - or was handed
//     to a worker that went silent - is enqueued again under a new name (the redrive is the
//     phase's task from then on: an older one that shows up after all is answered and dropped,
//     session.ts `beginAttempt`); one whose attempts ran out fails, and so does one enqueued
//     again PHASE_MAX_REDRIVES times. It runs at an absolute deadline (stored): a chatty client does not postpone it;
//   - RETENTION: SESSION_RETENTION_DAYS after a session ended, its documents are deleted - every
//     subcollection, then the session's own document; from then on its id answers 404.
import type { IJournalEntry, IRunSnapshot } from '@dudko.dev/agent'
import {
  emptyUsage,
  errorMessage,
  silentLogger,
  type IAnswer,
  type ILogger,
  type IParkedRow,
  type IPipelineNodeInput,
  type ISessionOptions,
  type ISessionView,
  type IStopRequest,
  type IStreamBatch,
  type IUserMessage,
  type TurnOutcome,
  type AcceptResult,
} from 'swarm-shared'
import { transact, type IPaths } from './firestore.ts'
import { takeBucket, type BucketDecision, type IBucketConfig } from './limiter.ts'
import {
  childScope,
  childTaskOf,
  pipelineRedriveOf,
  pipelineTaskOf,
  SessionCore,
  turnScope,
  turnTaskOf,
  type ChildOutcome,
  type IEffect,
  type IOutboxDoc,
  type ISessionMeta,
  type Result,
} from './session.ts'
import type { IBatchLease, ISessionPort, StopScope } from './steps.ts'
import {
  appendEvents,
  appendJournal,
  bindRun,
  fenceRun,
  latestRunIdOfTurn,
  leaseLive,
  latestRunOfTurn,
  leaseAcquire,
  leaseRelease,
  leaseRenew,
  leaseRenewal,
  leaseSkipMs,
  leaseSeenAt,
  loadJournal,
  loadRun,
  nextAttemptBase,
  supersedeRun,
  writeSnapshot,
} from './store.ts'
import { queueOf, taskOf, type ITaskQueue, type TaskState } from './tasks.ts'

// How many times a start is tried before it is given up (and its turn or child failed). Any
// other task is never given up; it is retried at OUTBOX_MAX_BACKOFF_MS.
export const OUTBOX_MAX_ATTEMPTS = 12
export const OUTBOX_MAX_BACKOFF_MS = 60_000
// A phase whose task the watchdog enqueued again this often fails, whatever its attempts say.
export const PHASE_MAX_REDRIVES = 10
// A pipeline whose replay had to be enqueued again this often fails.
export const PIPELINE_MAX_REDRIVES = 20
// Sessions one sweep looks at, per kind of overdue work.
export const SWEEP_BATCH = 50
// A timer this late was lost (its task dropped): the sweep runs it.
export const TIMER_LOST_MS = 300_000

export interface ISwarmOptions {
  paths: IPaths
  queue: ITaskQueue
  eventMaxBytes: number
  // The runLease TTL (LEASE_TTL_MS): the watchdog's pace and its patience.
  leaseTtlMs: number
  log?: ILogger
  now?: () => number
  // The lease's and the limiter's clock (default: the database's own).
  storeClock?: () => number
}

export class Swarm {
  readonly core: SessionCore
  readonly p: IPaths
  private readonly o: ISwarmOptions
  private readonly now: () => number
  private readonly log: ILogger

  constructor(o: ISwarmOptions) {
    this.o = o
    this.p = o.paths
    this.now = o.now ?? Date.now
    this.log = o.log ?? silentLogger
    this.core = new SessionCore({
      paths: o.paths,
      eventMaxBytes: o.eventMaxBytes,
      leaseTtlMs: o.leaseTtlMs,
      ...(o.now ? { now: o.now } : {}),
    })
  }

  // After a transition: make its effects. A failure here is not the caller's (the transition
  // committed): the sweep makes what is left.
  private async settle<T>(sessionId: string, value: T): Promise<T> {
    await this.drain(sessionId).catch((err) =>
      this.log.warn('effects not made yet', { sessionId, error: errorMessage(err) }),
    )
    return value
  }

  // --- the gateway's calls (backend.ts) -----------------------------------------------------------

  exists(sessionId: string): Promise<boolean> {
    return this.core.exists(sessionId)
  }

  async create(
    sessionId: string,
    options: ISessionOptions,
    retentionMs: number,
    first?: IUserMessage,
  ): Promise<Result> {
    return this.settle(sessionId, await this.core.create(sessionId, options, retentionMs, first))
  }

  async message(sessionId: string, message: IUserMessage): Promise<Result<AcceptResult>> {
    return this.settle(sessionId, await this.core.message(sessionId, message))
  }

  async answer(sessionId: string, answer: IAnswer): Promise<Result> {
    return this.settle(sessionId, await this.core.answer(sessionId, answer))
  }

  async answerChild(sessionId: string, workflowId: string, answer: IAnswer): Promise<Result> {
    return this.settle(sessionId, await this.core.answerChild(sessionId, workflowId, answer))
  }

  async stop(sessionId: string, stop: IStopRequest): Promise<Result> {
    return this.settle(sessionId, await this.core.stop(sessionId, stop))
  }

  view(sessionId: string): Promise<Result<ISessionView>> {
    return this.core.view(sessionId)
  }

  parkedItem(sessionId: string, itemId: string): Promise<IParkedRow | undefined> {
    return this.core.parkedItem(sessionId, itemId)
  }

  calls(sessionId: string, by: 'subagent' | 'pipeline'): Promise<IParkedRow[]> {
    return this.core.calls(sessionId, by)
  }

  // --- an attempt's calls (steps.ts: ISessionPort) ------------------------------------------------

  private stopping(sessionId: string, scope: StopScope): Promise<boolean> {
    return 'turn' in scope
      ? this.core.turnStopping(sessionId, scope.turn, scope.k)
      : this.core.childStopping(sessionId, scope.child, scope.k)
  }

  port(sessionId: string): ISessionPort {
    const { p, core } = this
    const clock = this.o.storeClock
    return {
      started: (stream, turn, body) => core.started(stream, turn, body),
      // An attempt's events; with its lease, renewed too (its renew then needs no call of its
      // own) - written at most every sixth of the TTL, however often the batches come
      // (store.ts `leaseSkipMs`). `wrote` says whether this batch wrote it: the attempt counts
      // its spare from the last WRITE, not from the last answer.
      appendEvents: async (rows, scope, lease?: IBatchLease) => {
        await appendEvents(p, rows)
        const stop = await this.stopping(sessionId, scope)
        return {
          stop,
          ...(lease
            ? await leaseRenewal(
                p,
                sessionId,
                lease.runId,
                lease.owner,
                lease.ttlMs,
                clock,
                leaseSkipMs(lease.ttlMs),
              )
            : {}),
        }
      },
      bindRun: (b) => bindRun(p, b),
      latestRunOfTurn: (stream, turn) => latestRunOfTurn(p, stream, turn),
      nextAttemptBase: (stream, turn) => nextAttemptBase(p, stream, turn),
      supersedeRun: (runId) => supersedeRun(p, sessionId, runId),
      fenceRun: (runId) => fenceRun(p, sessionId, runId),
      writeSnapshot: (s: IRunSnapshot, mode) => writeSnapshot(p, sessionId, s, mode),
      loadRun: (runId) => loadRun(p, sessionId, runId),
      appendJournal: (runId, entry: IJournalEntry, order) =>
        appendJournal(p, sessionId, runId, entry, order),
      loadJournal: (runId) => loadJournal(p, sessionId, runId),
      leaseAcquire: (runId, owner, ttlMs) => leaseAcquire(p, sessionId, runId, owner, ttlMs, clock),
      heartbeat: async (scope, runId, owner, ttlMs) => ({
        held: await leaseRenew(p, sessionId, runId, owner, ttlMs, clock),
        stop: await this.stopping(sessionId, scope),
      }),
      leaseRelease: (runId, owner) => leaseRelease(p, sessionId, runId, owner),
      leaseLive: (runId) => leaseLive(p, sessionId, runId, clock),
      turnPhase: (turn, k) => core.turnPhase(sessionId, turn, k),
      steering: (turn, k, from) => core.steering(sessionId, turn, k, from),
      turnOutcome: (turn, k, outcome) => this.turnOutcome(sessionId, turn, k, outcome),
      childPhase: (workflowId, k) => core.childPhase(sessionId, workflowId, k),
      childOutcome: (workflowId, k, outcome) =>
        this.childOutcome(sessionId, workflowId, k, outcome),
      childStopping: (workflowId, k) => core.childStopping(sessionId, workflowId, k),
      startNodeVisit: (pipelineWorkflowId, input: IPipelineNodeInput) =>
        this.startNodeVisit(sessionId, pipelineWorkflowId, input),
      stopNodeVisit: (workflowId) => this.stopNodeVisit(sessionId, workflowId),
      writeStream: (batch: IStreamBatch) => core.writeStream(batch),
      graphVersion: (turn, version) => core.graphVersion(sessionId, turn, version),
      recordGraph: (turn, row) => core.recordGraph(sessionId, turn, row),
      turnMode: (turn) => core.turnMode(sessionId, turn),
      recordTurnMode: (turn, choice) => core.recordTurnMode(sessionId, turn, choice),
      startGraph: async (turn, plan) =>
        this.settle(sessionId, await core.startGraph(sessionId, turn, plan)),
    }
  }

  async turnOutcome(
    sessionId: string,
    turn: number,
    k: number,
    outcome: TurnOutcome,
  ): Promise<{ applied: string }> {
    return this.settle(sessionId, await this.core.turnOutcome(sessionId, turn, k, outcome))
  }

  async childOutcome(
    sessionId: string,
    workflowId: string,
    k: number,
    outcome: ChildOutcome,
  ): Promise<{ applied: string }> {
    return this.settle(sessionId, await this.core.childOutcome(sessionId, workflowId, k, outcome))
  }

  async startNodeVisit(
    sessionId: string,
    pipelineWorkflowId: string,
    input: IPipelineNodeInput,
  ): Promise<{ started: boolean }> {
    return this.settle(
      sessionId,
      await this.core.startNodeVisit(sessionId, pipelineWorkflowId, input),
    )
  }

  async stopNodeVisit(sessionId: string, workflowId: string): Promise<void> {
    await this.core.stopNodeVisit(sessionId, workflowId)
    await this.settle(sessionId, undefined)
  }

  take(bucket: string, cost: number, cfg: IBucketConfig): Promise<BucketDecision> {
    return takeBucket(this.p, bucket, cost, cfg, this.o.storeClock)
  }

  // --- the outbox ----------------------------------------------------------------------------------

  // Make the session's effects that are due, in order. Safe to run from several processes at once:
  // an effect made twice is one task (its name), and each drain makes the first one first.
  async drain(sessionId: string): Promise<void> {
    const outbox = this.p.outbox(sessionId)
    for (;;) {
      const snap = await outbox.orderBy('seq').limit(20).get()
      if (snap.empty) break
      let stuck = false
      for (const doc of snap.docs) {
        const row = doc.data() as IOutboxDoc
        if (row.nextAt > this.now()) {
          stuck = true
          break
        }
        const effect = JSON.parse(row.body) as IEffect
        try {
          await this.o.queue.enqueue(taskOf(effect))
          await doc.ref.delete()
        } catch (err) {
          // Several processes may drain at once, and they share the effect's count. So the failure
          // is recorded in a transaction on the effect itself: one that another drainer made (and
          // deleted) meanwhile is nobody's failure, and a start is given up by exactly one.
          const task = taskOf(effect)
          const made =
            effect.start && row.attempts + 1 >= OUTBOX_MAX_ATTEMPTS
              ? await this.o.queue.state(task.queue, task.name).catch(() => 'absent' as const)
              : 'absent'
          const failure = await transact(this.p.db, async (u) => {
            const current = await u.get<IOutboxDoc>(doc.ref)
            if (!current) return { kind: 'gone' as const, attempts: 0 }
            if (made !== 'absent') {
              // The task is in its queue (another drainer's enqueue went through).
              u.delete(doc.ref)
              return { kind: 'gone' as const, attempts: current.attempts }
            }
            const attempts = current.attempts + 1
            if (effect.start && attempts >= OUTBOX_MAX_ATTEMPTS) {
              u.delete(doc.ref)
              return { kind: 'given up' as const, attempts }
            }
            u.set(doc.ref, {
              ...current,
              attempts,
              nextAt:
                this.now() + Math.min(OUTBOX_MAX_BACKOFF_MS, 500 * 2 ** Math.min(attempts, 20)),
            })
            return { kind: 'retry' as const, attempts }
          })
          if (failure.kind === 'gone') continue
          const fields = {
            sessionId,
            task: effect.task,
            attempts: failure.attempts,
            error: errorMessage(err),
          }
          if (failure.kind === 'given up') {
            this.log.error('a task could not be enqueued: given up', fields)
            await this.failUnstarted(sessionId, effect.start!)
            continue
          }
          if (failure.attempts % OUTBOX_MAX_ATTEMPTS === 0) {
            this.log.error('an effect keeps failing; it is retried', fields)
          } else {
            this.log.warn('an effect failed; it is retried', fields)
          }
          stuck = true
          break
        }
      }
      if (stuck) break
    }
    await this.outboxMark(sessionId)
  }

  // What the session's document says of its outbox: when the next effect is due, or nothing.
  private outboxMark(sessionId: string): Promise<void> {
    return this.core.exclusive(sessionId, () => this.markOutbox(sessionId))
  }

  private markOutbox(sessionId: string): Promise<void> {
    return transact(this.p.db, async (u) => {
      const root = this.p.session(sessionId)
      const meta = await u.get<ISessionMeta>(root)
      if (!meta) return
      // The first one decides (a later one never overtakes it): when it is due.
      const first = (await u.where<IOutboxDoc>(this.p.outbox(sessionId))).sort(
        (a, b) => a.data.seq - b.data.seq,
      )[0]
      const next = first ? first.data.nextAt || this.now() : undefined
      if (next === meta.outboxAt) return
      const { outboxAt: _old, ...rest } = meta
      u.set(root, next === undefined ? rest : { ...rest, outboxAt: next })
    })
  }

  // A start given up: what it would have run fails - the turn (its phase 0), or the child.
  private async failUnstarted(
    sessionId: string,
    start: NonNullable<IEffect['start']>,
  ): Promise<void> {
    const error = 'its task could not be enqueued'
    if ('turn' in start) {
      await this.core.failRunning(sessionId, start.turn, 0, error)
    } else {
      await this.core.childOutcome(sessionId, start.child, 0, {
        status: 'failed',
        error,
      } as ChildOutcome)
    }
  }

  // --- the timer -----------------------------------------------------------------------------------

  // The session's timer task (`at`: the deadline it was armed for), or the sweep for one that is
  // overdue: the idle end, the watchdog, the retention - and the outbox.
  async timer(sessionId: string, at?: number): Promise<void> {
    const due = await this.core.timer(sessionId, at)
    if (!due) return
    if (due.watchdog) {
      await this.watchdog(sessionId).catch((err) =>
        this.log.warn('watchdog failed', { sessionId, error: errorMessage(err) }),
      )
    }
    await this.drain(sessionId)
    if (due.purge) {
      await this.purge(sessionId)
    }
  }

  // Retention: an ended session whose time is up is deleted - every document under it (its
  // subcollections, to any depth), then its own. Deleting again is harmless.
  async purge(sessionId: string): Promise<boolean> {
    const root = this.p.session(sessionId)
    const snap = await root.get()
    if (!snap.exists) return false
    const meta = snap.data() as ISessionMeta
    if (!meta.ended || meta.expireAt === undefined || this.now() < meta.expireAt) return false
    this.log.info('an ended session is deleted (SESSION_RETENTION_DAYS)', { sessionId })
    await this.p.db.recursiveDelete(root)
    return true
  }

  // --- the watchdog --------------------------------------------------------------------------------

  // The states of a phase's tasks: its first one and the ones the watchdog enqueued again
  // (`redrive(n)` names the n-th).
  private async taskStates(
    task: IEffect['task'],
    base: string,
    redrives: number,
    redrive: (n: number) => string = (n) => `${base}-r${n}`,
  ): Promise<TaskState[]> {
    const names = [base, ...Array.from({ length: redrives }, (_, i) => redrive(i + 1))]
    return Promise.all(names.map((name) => this.o.queue.state(queueOf(task), name)))
  }

  // How many of a phase's tasks a worker holds right now (dispatched, not answered): attempts
  // that are under way - counted when they began, and not over.
  async tasksRunning(
    sessionId: string,
    task: 'turn' | 'child',
    base: string,
    scope: string,
    k: number,
  ): Promise<number> {
    const phase = await this.core.phaseOf(sessionId, scope, k)
    const states = await this.taskStates(task, base, phase?.redrives ?? 0)
    return states.filter((s) => s === 'running').length
  }

  async watchdog(sessionId: string): Promise<void> {
    const live = await this.core.live(sessionId)
    if (!live) return
    const now = this.now()
    const patience = 3 * this.o.leaseTtlMs
    // What to do about a phase nobody heard of for too long: nothing while its task waits in the
    // queue (Cloud Tasks will deliver it); otherwise it is gone, or it was handed to a worker
    // that went silent - enqueue it again, or fail it once its attempts ran out.
    const verdict = async (
      task: 'turn' | 'child',
      base: string,
      scope: string,
      k: number,
      stream: string,
      turn: number,
      decidedAt: number,
    ): Promise<'ok' | 'redrive' | 'fail'> => {
      const phase = await this.core.phaseOf(sessionId, scope, k)
      // The run's id is all that is needed (not its snapshot, which may be megabytes).
      const runId = await latestRunIdOfTurn(this.p, stream, turn)
      const lease = runId ? await leaseSeenAt(this.p, sessionId, runId) : undefined
      const heard = Math.max(decidedAt, phase?.at ?? 0, lease ?? 0)
      if (now - heard <= patience) return 'ok'
      const states = await this.taskStates(task, base, phase?.redrives ?? 0)
      if (states.includes('scheduled')) return 'ok'
      // Enqueued again and again without one attempt that counted (a task the worker refuses
      // before it counts it would be enqueued for ever): that ends too.
      if ((phase?.redrives ?? 0) >= PHASE_MAX_REDRIVES) return 'fail'
      // The attempts that are OVER: one a worker still holds the request of was counted when it
      // began and may yet take the run (it waits for the store, for a lease to run out).
      const spent = (phase?.attempts ?? 0) - states.filter((s) => s === 'running').length
      return spent >= live.maxTurnAttempts ? 'fail' : 'redrive'
    }
    // An orchestrated turn whose graph runs: the graph (its pipeline child) is watched instead -
    // the turn's own task has nothing left to do, and its silence is not a fault.
    if (live.turn !== undefined && live.k !== undefined && !live.graph) {
      const v = await verdict(
        'turn',
        turnTaskOf(sessionId, live.turn, live.k),
        turnScope(live.turn),
        live.k,
        sessionId,
        live.turn,
        live.phaseAt ?? 0,
      )
      if (v === 'fail') {
        this.log.warn('a turn went silent and its attempts ran out: failed', {
          sessionId,
          turn: live.turn,
        })
        await this.core.failRunning(
          sessionId,
          live.turn,
          live.k,
          'its attempts ran out (the last one went silent)',
        )
      } else if (v === 'redrive') {
        this.log.warn('a turn went silent: its task is enqueued again', {
          sessionId,
          turn: live.turn,
          k: live.k,
        })
        await this.core.redrive(sessionId, { turn: live.turn, k: live.k })
      }
    }
    for (const c of live.children) {
      if (c.kind === 'pipeline') {
        // A pipeline has no attempt of its own: it is replayed by a task per settled visit. One
        // that has something to take and no task to take it is enqueued again.
        const behind = c.advanced === undefined || (c.settled ?? 0) > c.advanced
        if (!behind || now - c.at <= patience) continue
        const phase = await this.core.phaseOf(sessionId, childScope(c.workflowId), 0)
        const states = await this.taskStates(
          'pipeline',
          pipelineTaskOf(c.workflowId, c.settled ?? 0),
          phase?.redrives ?? 0,
          (n) => pipelineRedriveOf(c.workflowId, n),
        )
        if (states.includes('scheduled')) continue
        if ((phase?.redrives ?? 0) >= PIPELINE_MAX_REDRIVES) {
          await this.core.childOutcome(sessionId, c.workflowId, 0, {
            status: 'failed',
            error: 'its replay kept failing',
            runs: 0,
            usage: emptyUsage(),
          } as ChildOutcome)
        } else {
          this.log.warn('a pipeline is behind: its task is enqueued again', {
            sessionId,
            workflowId: c.workflowId,
          })
          await this.core.redrive(sessionId, { pipeline: c.workflowId })
        }
        continue
      }
      const v = await verdict(
        'child',
        childTaskOf(c.workflowId, c.k),
        childScope(c.workflowId),
        c.k,
        c.stream ?? c.workflowId,
        1,
        c.at,
      )
      if (v === 'fail') {
        await this.core.childOutcome(sessionId, c.workflowId, c.k, {
          status: 'failed',
          error: 'its attempts ran out (the last one went silent)',
        } as ChildOutcome)
      } else if (v === 'redrive') {
        this.log.warn('a child went silent: its task is enqueued again', {
          sessionId,
          workflowId: c.workflowId,
          k: c.k,
        })
        await this.core.redrive(sessionId, { child: c.workflowId, k: c.k })
      }
    }
    // What it decided (a task to enqueue again, the effects of a failure).
    await this.drain(sessionId)
  }

  // --- the sweep -----------------------------------------------------------------------------------

  // The net under everything a task or a process could lose: the outboxes left with effects (a
  // process died between its commit and its drain), the timers that never came (a task dropped),
  // the ended sessions past their retention. One query each on the sessions' own documents.
  async sweep(): Promise<{ drained: number; timers: number; purged: number }> {
    const now = this.now()
    const out = { drained: 0, timers: 0, purged: 0 }
    const idsOf = async (field: string, before: number): Promise<string[]> =>
      (
        await this.p.sessions.where(field, '<=', before).orderBy(field).limit(SWEEP_BATCH).get()
      ).docs.map((d) => d.id)
    for (const sessionId of await idsOf('outboxAt', now)) {
      await this.drain(sessionId)
        .then(() => {
          out.drained += 1
        })
        .catch((err) =>
          this.log.warn('sweep: drain failed', { sessionId, error: errorMessage(err) }),
        )
    }
    for (const sessionId of await idsOf('timerAt', now - TIMER_LOST_MS)) {
      await this.timer(sessionId)
        .then(() => {
          out.timers += 1
        })
        .catch((err) =>
          this.log.warn('sweep: timer failed', { sessionId, error: errorMessage(err) }),
        )
    }
    for (const sessionId of await idsOf('expireAt', now)) {
      await this.purge(sessionId)
        .then((purged) => {
          if (purged) out.purged += 1
        })
        .catch((err) =>
          this.log.warn('sweep: purge failed', { sessionId, error: errorMessage(err) }),
        )
    }
    return out
  }
}

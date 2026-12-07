// The swarm of one process: the session transitions (session.ts) with what follows each one, and
// the jobs no transition does. The gateway and the worker both make one (`Swarm`); neither keeps
// anything of a session in memory - any instance may serve any call.
//
//   - the OUTBOX: the effects a transition decided (messages to send), made right after its
//     transaction by the process that ran it (`drain`), in the order they were decided, one at a
//     time; the first that fails stops the drain and is retried with backoff. A process that dies
//     between its commit and its drain leaves the effects in DynamoDB, and the session's
//     `outboxAt` says so: the SWEEP (an EventBridge schedule, every minute) drains what is overdue.
//     A message that STARTS a turn or a child and cannot be sent for OUTBOX_MAX_ATTEMPTS tries is
//     given up and what it would have run FAILS (the session goes on, the client sees why); every
//     other message (a resume, a pipeline's next step, a timer) is never given up - dropping one
//     would leave the session "running" for something nobody will finish;
//   - the TIMER: the session's earliest deadline, stored - the idle end (SESSION_IDLE_TIMEOUT_MS),
//     the watchdog, the retention. A deadline at most 15 minutes away has a delayed message; one
//     further away is run by the sweep when it comes (to the minute);
//   - the WATCHDOG: a phase the session still counts as working that nobody has heard of for
//     three lease TTLs (no delivery began, no lease renewed), whose message is not waiting out a
//     backoff and whose queue has nothing waiting (SQS loses no message: one that waits its turn
//     behind others is not gone), is sent again as the phase's next generation (the redrive is the
//     phase's message from then on: an older one that shows up after all is dropped, session.ts
//     `beginAttempt`) - also one whose attempts ran out: the DELIVERY decides whether that one
//     fails (the run on record, then the lease, watched, then the last delivery: worker.ts
//     `failUnlessRecorded`), never the watchdog's clocks. One sent again PHASE_MAX_REDRIVES times
//     without an attempt that counted fails - unless its run's lease, watched for a TTL, is
//     renewed. It runs at an absolute deadline (stored): a chatty client does not postpone it;
//   - RETENTION: SESSION_RETENTION_DAYS after a session ended, its items are deleted - everything
//     in its partition, its own item last; from then on its id answers 404.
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
import {
  deleteItem,
  deleteItems,
  dueSessionsPage,
  getItem,
  query,
  SWEEP_SHARDS,
  transact,
  type IPaths,
  type Item,
} from './dynamo.ts'
import { takeBucket, type BucketDecision, type IBucketConfig } from './limiter.ts'
import {
  childScope,
  SessionCore,
  turnScope,
  type ChildOutcome,
  type IEffect,
  type IOutboxDoc,
  TIMER_LATE_MS,
  withDue,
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
  leaseSkipMs,
  leaseSeenAt,
  loadJournal,
  loadRun,
  nextAttemptBase,
  supersedeRun,
  writeSnapshot,
} from './store.ts'
import { queueOf, taskOf, type ITaskQueue } from './queue.ts'

// How many times a start is tried before it is given up (and its turn or child failed). Any
// other task is never given up; it is retried at OUTBOX_MAX_BACKOFF_MS.
export const OUTBOX_MAX_ATTEMPTS = 12
export const OUTBOX_MAX_BACKOFF_MS = 60_000
// A phase whose task the watchdog enqueued again this often fails, whatever its attempts say.
export const PHASE_MAX_REDRIVES = 10
// A pipeline whose replay had to be enqueued again this often fails.
export const PIPELINE_MAX_REDRIVES = 20
// Sessions one sweep looks at, per partition of its index.
export const SWEEP_BATCH = 50
// The sessions one sweep serves at most, and what it keeps of its delivery's time.
export const SWEEP_MAX = 1000
export const SWEEP_MARGIN_MS = 20_000

export interface ISwarmOptions {
  paths: IPaths
  queue: ITaskQueue
  eventMaxBytes: number
  // The runLease TTL (LEASE_TTL_MS): the watchdog's pace and its patience.
  leaseTtlMs: number
  log?: ILogger
  now?: () => number
  // The lease's stopwatch and the limiter's clock (default: this process's own).
  storeClock?: () => number
  // How the watch of a lease waits (tests move their own clock).
  sleep?: (ms: number) => Promise<void>
  // The sweep's page of the index (tests read small pages).
  sweepBatch?: number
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
      // (store.ts `leaseSkipMs`: what a healthy holder keeps to spare).
      appendEvents: async (rows, scope, lease?: IBatchLease) => {
        await appendEvents(p, rows)
        const stop = await this.stopping(sessionId, scope)
        if (!lease) return { stop }
        const renewed = await leaseRenew(
          p,
          sessionId,
          lease.runId,
          lease.owner,
          lease.ttlMs,
          leaseSkipMs(lease.ttlMs),
          this.now,
        )
        return { stop, held: renewed.held, ...(renewed.at !== undefined ? { at: renewed.at } : {}) }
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
      leaseAcquire: (runId, owner, ttlMs) =>
        leaseAcquire(p, sessionId, runId, owner, ttlMs, clock, this.now),
      heartbeat: async (scope, runId, owner, ttlMs) => ({
        held: (await leaseRenew(p, sessionId, runId, owner, ttlMs, 0, this.now)).held,
        stop: await this.stopping(sessionId, scope),
      }),
      leaseRelease: (runId, owner) => leaseRelease(p, sessionId, runId, owner),
      leaseLive: (runId) => leaseLive(p, sessionId, runId, clock, this.o.sleep),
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
  // an effect made twice is two messages, and every message is safe to take twice.
  // One drain per session in this process at a time (examples/swarm-cloudflare's rule): a drain
  // asked for while one runs makes that one go round once more, and waits for it. Two drains that
  // overlapped read the same rows before either deleted them and sent each twice - SQS has no
  // names to drop the copy by (Cloud Tasks does: examples/swarm-gcp's 409). Other processes may
  // still drain at once - a copy stays possible, and every message is safe to receive twice - but
  // one process never doubles its own sends.
  private readonly draining = new Map<string, { run: Promise<void>; again: boolean }>()

  drain(sessionId: string): Promise<void> {
    const running = this.draining.get(sessionId)
    if (running) {
      running.again = true
      return running.run
    }
    const entry = { run: Promise.resolve(), again: false }
    entry.run = (async () => {
      try {
        do {
          entry.again = false
          await this.drainOnce(sessionId)
        } while (entry.again)
      } finally {
        this.draining.delete(sessionId)
      }
    })()
    this.draining.set(sessionId, entry)
    return entry.run
  }

  private async drainOnce(sessionId: string): Promise<void> {
    const outbox = this.p.outbox(sessionId)
    for (;;) {
      // The ids are the effects' numbers, padded: the store's order is the order they were
      // decided in.
      const found = await query<IOutboxDoc>(this.p.db, outbox, { limit: 20 })
      if (!found.length) break
      let stuck = false
      for (const { ref, data: row } of found) {
        if (row.nextAt > this.now()) {
          stuck = true
          break
        }
        const effect = JSON.parse(row.body) as IEffect
        try {
          await this.o.queue.send(taskOf(effect))
          await deleteItem(this.p.db, ref)
        } catch (err) {
          // Several processes may drain at once, and they share the effect's count. So the failure
          // is recorded in a transaction on the effect itself: one that another drainer made (and
          // deleted) meanwhile is nobody's failure, and a start is given up by exactly one.
          const failure = await transact(this.p.db, async (u) => {
            const current = await u.get<IOutboxDoc>(ref)
            if (!current) return { kind: 'gone' as const, attempts: 0 }
            const attempts = current.attempts + 1
            if (effect.start && attempts >= OUTBOX_MAX_ATTEMPTS) {
              u.delete(ref)
              return { kind: 'given up' as const, attempts }
            }
            u.set(ref, {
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
            this.log.error('a message could not be sent: given up', fields)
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
    const root = this.p.session(sessionId)
    return transact(
      this.p.db,
      async (u) => {
        const meta = await u.get<ISessionMeta>(root)
        if (!meta) return
        // The first one decides (a later one never overtakes it): when it is due.
        const first = (await u.where<IOutboxDoc>(this.p.outbox(sessionId))).sort(
          (a, b) => a.data.seq - b.data.seq,
        )[0]
        const next = first ? first.data.nextAt || this.now() : undefined
        if (next === meta.outboxAt) return
        const { outboxAt: _old, ...rest } = meta
        u.set(root, withDue(next === undefined ? rest : { ...rest, outboxAt: next }))
      },
      // The session's item is its lock (as in every transition): the outbox is listed under it.
      { lock: root },
    )
  }

  // A start given up: what it would have run fails - the turn (its phase 0), or the child.
  private async failUnstarted(
    sessionId: string,
    start: NonNullable<IEffect['start']>,
  ): Promise<void> {
    const error = 'its message could not be sent'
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
  async purge(sessionId: string, stopAt = Infinity): Promise<boolean> {
    const root = this.p.session(sessionId)
    const meta = await getItem<ISessionMeta>(this.p.db, root)
    if (!meta) return false
    if (!meta.ended || meta.expireAt === undefined || this.now() < meta.expireAt) return false
    this.log.info('an ended session is deleted (SESSION_RETENTION_DAYS)', { sessionId })
    // Everything in the session's partition; its own item LAST - until then it stays in the
    // sweep's index, so a purge that was cut short is taken up again.
    for (;;) {
      const page = await query(this.p.db, this.p.all(sessionId), { limit: 500, fields: [] })
      const rest = page.map((f) => f.ref).filter((ref) => ref.sk !== root.sk)
      if (!rest.length) break
      await deleteItems(this.p.db, rest)
      // Out of the delivery's time: the rest by the next sweep (the session's item is still there).
      if (this.now() >= stopAt) return false
    }
    await deleteItem(this.p.db, root)
    return true
  }

  // --- the watchdog --------------------------------------------------------------------------------

  async watchdog(sessionId: string): Promise<void> {
    const live = await this.core.live(sessionId)
    if (!live) return
    const now = this.now()
    const patience = 3 * this.o.leaseTtlMs
    // Messages waiting for a consumer, per queue (asked once per look, and only when needed).
    const waiting = new Map<string, Promise<number>>()
    const backlog = (task: 'turn' | 'child' | 'pipeline'): Promise<number> => {
      const queue = queueOf(task)
      let n = waiting.get(queue)
      if (!n) {
        // A queue that cannot be asked explains nothing: the look goes on as if it were empty.
        n = this.o.queue.backlog(queue).catch(() => 0)
        waiting.set(queue, n)
      }
      return n
    }
    // What to do about a phase nobody heard of for too long: nothing while its message waits out a
    // backoff, or while messages wait in its queue (the workers are behind: SQS will deliver it);
    // otherwise its message is gone (purged, moved to the dead-letter queue) or was handed to a
    // worker that went silent - send it again, or fail the phase once its attempts ran out.
    const verdict = async (
      task: 'turn' | 'child',
      scope: string,
      k: number,
      stream: string,
      turn: number,
      decidedAt: number,
    ): Promise<'ok' | 'redrive' | 'fail'> => {
      const phase = await this.core.phaseOf(sessionId, scope, k)
      // The run's id is all that is needed (not its snapshot, which may be megabytes).
      const runId = await latestRunIdOfTurn(this.p, stream, turn)
      // Heard of, by the clocks of the processes that wrote these (the lease: its HOLDER's): a
      // guess - its only use is to send a message nobody may need. Never a reason to fail.
      const lease = runId ? await leaseSeenAt(this.p, sessionId, runId) : undefined
      const heard = Math.max(decidedAt, phase?.at ?? 0, lease ?? 0, phase?.retryAt ?? 0)
      if (now - heard <= patience) return 'ok'
      if ((await backlog(task)) > 0) return 'ok'
      // Sent again and again without one attempt that counted: that ends too - but not while an
      // attempt holds the run and renews its lease (watched here, for a TTL: a clock skewed, an
      // attempt slow to reach its lease - none of that is a dead attempt).
      if ((phase?.redrives ?? 0) >= PHASE_MAX_REDRIVES) {
        if (runId && (await leaseLive(this.p, sessionId, runId, this.o.storeClock, this.o.sleep))) {
          return 'ok'
        }
        return 'fail'
      }
      // Its attempts may have run out: the delivery of the message decides (the run on record,
      // the lease watched, the last delivery) - not this guess (review M5).
      return 'redrive'
    }
    // An orchestrated turn whose graph runs: the graph (its pipeline child) is watched instead -
    // the turn's own task has nothing left to do, and its silence is not a fault.
    if (live.turn !== undefined && live.k !== undefined && !live.graph) {
      const v = await verdict(
        'turn',
        turnScope(live.turn),
        live.k,
        sessionId,
        live.turn,
        live.phaseAt ?? 0,
      )
      if (v === 'fail') {
        this.log.warn('a turn was sent again and again and nothing ran it: failed', {
          sessionId,
          turn: live.turn,
        })
        await this.core.failRunning(
          sessionId,
          live.turn,
          live.k,
          'its message was sent again and again and no attempt ran it',
        )
      } else if (v === 'redrive') {
        this.log.warn('a turn went silent: its message is sent again', {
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
        if ((await backlog('pipeline')) > 0) continue
        if ((phase?.redrives ?? 0) >= PIPELINE_MAX_REDRIVES) {
          await this.core.childOutcome(sessionId, c.workflowId, 0, {
            status: 'failed',
            error: 'its replay kept failing',
            runs: 0,
            usage: emptyUsage(),
          } as ChildOutcome)
        } else {
          this.log.warn('a pipeline is behind: its message is sent again', {
            sessionId,
            workflowId: c.workflowId,
          })
          await this.core.redrive(sessionId, { pipeline: c.workflowId })
        }
        continue
      }
      const v = await verdict(
        'child',
        childScope(c.workflowId),
        c.k,
        c.stream ?? c.workflowId,
        1,
        c.at,
      )
      if (v === 'fail') {
        await this.core.childOutcome(sessionId, c.workflowId, c.k, {
          status: 'failed',
          error: 'its message was sent again and again and no attempt ran it',
        } as ChildOutcome)
      } else if (v === 'redrive') {
        this.log.warn('a child went silent: its message is sent again', {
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

  // The net under everything a message or a process could lose: the outboxes left with effects (a
  // process died between its commit and its drain), the timers nobody ran (a deadline too far
  // for a message, a message lost), the ended sessions past their retention. One query per
  // partition of the sweep's index, then each session's own item says what is due.
  async sweep(deadlineAt?: number): Promise<{ drained: number; timers: number; purged: number }> {
    const now = this.now()
    const out = { drained: 0, timers: 0, purged: 0 }
    // Within the delivery's time (a Lambda invocation ends at its timeout): what is left is the
    // next sweep's - the index still holds it.
    const stopAt = deadlineAt === undefined ? Infinity : deadlineAt - SWEEP_MARGIN_MS
    let served = 0
    for (let shard = 0; shard < SWEEP_SHARDS; shard++) {
      let start: Item | undefined
      do {
        if (served >= SWEEP_MAX || this.now() >= stopAt) return out
        const page = await dueSessionsPage(
          this.p.db,
          now,
          shard,
          this.o.sweepBatch ?? SWEEP_BATCH,
          start,
        )
        start = page.next
        for (const sessionId of page.ids) {
          if (served >= SWEEP_MAX || this.now() >= stopAt) return out
          served += 1
          try {
            const meta = await getItem<ISessionMeta>(this.p.db, this.p.session(sessionId))
            if (!meta) continue
            if (meta.expireAt !== undefined && meta.expireAt <= now) {
              if (await this.purge(sessionId, stopAt)) out.purged += 1
              continue
            }
            if (meta.timerAt !== undefined && meta.timerAt <= now - TIMER_LATE_MS) {
              // Drains too.
              await this.timer(sessionId)
              out.timers += 1
            } else if (meta.outboxAt !== undefined && meta.outboxAt <= now) {
              await this.drain(sessionId)
              out.drained += 1
            }
          } catch (err) {
            // It leaves the head of the index for a while; the next session is served now.
            const at = await this.core.sweepFailed(sessionId, now).catch(() => undefined)
            this.log.warn('sweep: a session failed', {
              sessionId,
              error: errorMessage(err),
              ...(at !== undefined ? { retryAt: at } : {}),
            })
          }
        }
      } while (start)
    }
    return out
  }
}

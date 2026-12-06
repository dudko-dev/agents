// What the run's Durable Object does around its core: the open event streams (subscribers of the
// core's committed rows), the run index in the catalog kept up to date, and the RPC surface the
// Worker and the attempt's Workflow call. No `cloudflare:*`: the unit tests drive it in Node.
import type { IJournalEntry, IRunSnapshot } from '@dudko.dev/agent'
import type { IRunPort } from './attempt.ts'
import type { IHumanAnswer } from './human.ts'
import {
  RunCore,
  type IFileView,
  type IHumanParkInit,
  type IEventRow,
  type IRunInit,
  type IRunRecord,
  type IRunView,
  type Result,
  type RunOutcome,
  type VisitBegin,
  type VisitEnd,
} from './run.ts'
import { eventStream } from './sse.ts'
import type { IStorage } from './sql.ts'

export interface IRunHostOptions {
  storage: IStorage
  now?: () => number
  // The record changed: the catalog's index is told (best effort; the next change tells it again).
  indexRun: (run: IRunRecord) => Promise<void>
  waitUntil: (p: Promise<unknown>) => void
  keepAliveMs: () => number
}

export class RunHost implements IRunPort {
  readonly core: RunCore
  private readonly listeners = new Set<(rows: IEventRow[]) => void>()
  private readonly o: IRunHostOptions

  constructor(o: IRunHostOptions) {
    this.o = o
    this.core = new RunCore(o.storage, o.now)
    this.core.onChange = (rows, record) => {
      if (rows.length) for (const l of [...this.listeners]) l(rows)
      if (record) o.waitUntil(o.indexRun(record).catch(() => {}))
    }
  }

  // The event stream (the Worker forwards GET /v1/runs/:id/events here, after its checks).
  fetch(request: Request): Response {
    if (!this.core.record()) {
      return Response.json(
        { error: { code: 'not_found', message: 'no such run' } },
        { status: 404 },
      )
    }
    return eventStream(
      {
        events: (after, limit) => this.core.events(after, limit),
        record: () => this.core.record(),
        subscribe: (fn) => {
          this.listeners.add(fn)
          return () => this.listeners.delete(fn)
        },
      },
      request,
      this.o.keepAliveMs(),
    )
  }

  async create(init: IRunInit): Promise<Result<IRunRecord>> {
    return this.core.create(init)
  }
  async view(): Promise<IRunView | undefined> {
    return this.core.view()
  }
  async cancel(): Promise<Result<IRunRecord>> {
    return this.core.cancel()
  }
  async retry(nodeId: string): Promise<Result<IRunRecord>> {
    return this.core.retry(nodeId)
  }
  async startFailed(attempt: number, error: string): Promise<Result<IRunRecord>> {
    return this.core.startFailed(attempt, error)
  }

  async humanAnswer(nodeId: string, visit: number, answer: IHumanAnswer) {
    return this.core.humanAnswer(nodeId, visit, answer)
  }
  async waitingHuman() {
    return this.core.waitingHuman()
  }
  async putFile(file: IFileView & { base64: string }) {
    return this.core.putFile(file)
  }
  async readFile(name: string, offset?: number) {
    return this.core.readFile(name, offset)
  }
  async files() {
    return this.core.files()
  }

  // ── The attempt's port ─────────────────────────────────────────────────────
  async humanPark(
    attempt: number,
    nodeId: string,
    visit: number,
    from: string[],
    init: IHumanParkInit,
  ) {
    return this.core.humanPark(attempt, nodeId, visit, from, init)
  }
  async humanResolve(attempt: number, nodeId: string, visit: number) {
    return this.core.humanResolve(attempt, nodeId, visit)
  }
  async load(attempt: number) {
    return this.core.load(attempt)
  }
  async writeEngineEvents(attempt: number, events: Record<string, unknown>[]) {
    return this.core.writeEngineEvents(attempt, events)
  }
  async visitBegin(
    attempt: number,
    nodeId: string,
    visit: number,
    from: string[],
  ): Promise<VisitBegin> {
    return this.core.visitBegin(attempt, nodeId, visit, from)
  }
  async visitEnd(attempt: number, nodeId: string, visit: number, token: number, end: VisitEnd) {
    return this.core.visitEnd(attempt, nodeId, visit, token, end)
  }
  async visitFailed(attempt: number, nodeId: string, visit: number, error: string) {
    return this.core.visitFailed(attempt, nodeId, visit, error)
  }
  async appendNodeEvents(
    attempt: number,
    nodeId: string,
    visit: number,
    token: number,
    events: Record<string, unknown>[],
  ) {
    return this.core.appendNodeEvents(attempt, nodeId, visit, token, events)
  }
  async shouldStop(attempt: number) {
    return this.core.shouldStop(attempt)
  }
  async finish(attempt: number, outcome: RunOutcome) {
    return this.core.finish(attempt, outcome)
  }
  async saveSnapshot(runId: string, token: number, snapshot: IRunSnapshot) {
    return this.core.saveSnapshot(runId, token, snapshot)
  }
  async loadSnapshot(runId: string) {
    return this.core.snapshotOf(runId) ?? null
  }
  async journalAppend(runId: string, token: number, entry: IJournalEntry) {
    return this.core.journalAppend(runId, token, entry)
  }
  async journal(runId: string) {
    return this.core.journal(runId)
  }
}

// The methods a stub may call: the Worker's (create ... retry) and the attempt's (IRunPort).
export const RUN_RPC_METHODS = [
  'create',
  'view',
  'cancel',
  'retry',
  'startFailed',
  'humanAnswer',
  'waitingHuman',
  'putFile',
  'readFile',
  'files',
  'humanPark',
  'humanResolve',
  'load',
  'writeEngineEvents',
  'visitBegin',
  'visitEnd',
  'visitFailed',
  'appendNodeEvents',
  'shouldStop',
  'finish',
  'saveSnapshot',
  'loadSnapshot',
  'journalAppend',
  'journal',
] as const satisfies readonly (keyof RunHost)[]

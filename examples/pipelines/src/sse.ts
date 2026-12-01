// A run's event stream (Server-Sent Events), served by the run's object: the log from the cursor
// the client gives (`Last-Event-ID`, or `?after=<seq>`), then every new row as it is written, a
// comment every `keepAliveMs`, and the stream's end once the run is over and everything was sent.
// Each frame: `id: <seq>`, `event: <type>`, `data: <the event as JSON, with seq and at>`.
// A frame waits until the reader took the one before it (backpressure). The stream ends on the
// client going away (`cancel`), the request's signal, or `close()` of the source.
import type { IEventRow, IRunRecord } from './run.ts'

export interface IEventSource {
  events(after: number, limit?: number): IEventRow[]
  record(): IRunRecord | undefined
  // New rows, as they are committed; returns the unsubscribe.
  subscribe(fn: (rows: IEventRow[]) => void): () => void
}

const encoder = new TextEncoder()
const OVER = ['done', 'failed', 'cancelled']

export const frameOf = (row: IEventRow): string =>
  `id: ${row.seq}\nevent: ${String(row.event.type ?? 'message')}\ndata: ${JSON.stringify({
    ...row.event,
    seq: row.seq,
    at: row.at,
  })}\n\n`

export const cursorOf = (request: Request): number => {
  const raw =
    request.headers.get('last-event-id') ?? new URL(request.url).searchParams.get('after') ?? '0'
  const n = Number(raw)
  return Number.isInteger(n) && n >= 0 ? n : 0
}

export const eventStream = (
  source: IEventSource,
  request: Request,
  keepAliveMs: number,
): Response => {
  let after = cursorOf(request)
  let unsubscribe: (() => void) | undefined
  let keepAlive: ReturnType<typeof setInterval> | undefined
  let closed = false
  const pending: string[] = []
  let wake: (() => void) | undefined

  const close = (): void => {
    closed = true
    unsubscribe?.()
    if (keepAlive) clearInterval(keepAlive)
    wake?.()
  }
  request.signal?.addEventListener('abort', close)

  const stream = new ReadableStream<Uint8Array>({
    start() {
      unsubscribe = source.subscribe((rows) => {
        for (const r of rows) {
          if (r.seq > after) {
            pending.push(frameOf(r))
            after = r.seq
          }
        }
        wake?.()
      })
      // What was written before the subscription, from the cursor (the subscription's rows that
      // overlap are skipped by their seq).
      for (let batch = source.events(after); batch.length; batch = source.events(after)) {
        for (const r of batch) {
          pending.push(frameOf(r))
          after = r.seq
        }
      }
      keepAlive = setInterval(() => {
        pending.push(': keep-alive\n\n')
        wake?.()
      }, keepAliveMs)
    },
    async pull(controller) {
      for (;;) {
        if (pending.length) {
          controller.enqueue(encoder.encode(pending.shift() as string))
          return
        }
        if (closed) {
          controller.close()
          return
        }
        const run = source.record()
        if (!run || OVER.includes(run.status)) {
          close()
          controller.close()
          return
        }
        await new Promise<void>((resolve) => (wake = resolve))
        wake = undefined
      }
    },
    cancel() {
      close()
    },
  })
  return new Response(stream, {
    status: 200,
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-accel-buffering': 'no',
    },
  })
}

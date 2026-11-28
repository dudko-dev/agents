/** The part of a Worker a job uses (a test passes a stand-in). */
export type JobWorkerLike = Pick<Worker, 'postMessage' | 'addEventListener' | 'terminate'>

/** What a document worker answers: its result, or why it could not. */
export type JobAnswer<R> = { ok: true; result: R } | { ok: false; code: string; error: string }

/** A job that did not produce a result: `code` is what the app decides on, never the message. */
export class JobError extends Error {
  override readonly name = 'JobError'
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

/**
 * One piece of work in a Web Worker of its own: the worker is made for the job, given the request
 * (its buffers moved, not copied), and terminated when it answers, fails, is aborted, or has not
 * answered in `timeoutMs` - a conversion cannot be interrupted any other way, and a terminated
 * worker gives its WebAssembly memory back.
 */
export const runJob = <Q, R>(
  makeWorker: () => JobWorkerLike,
  request: Q,
  options: { timeoutMs: number; transfer?: Transferable[]; signal?: AbortSignal },
): Promise<R> =>
  new Promise<R>((resolve, reject) => {
    if (options.signal?.aborted) return reject(new JobError('aborted', 'stopped'))
    let worker: JobWorkerLike
    try {
      worker = makeWorker()
    } catch {
      return reject(new JobError('failed', 'the worker could not be started'))
    }
    const finish = (settle: () => void) => {
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
      worker.terminate()
      settle()
    }
    const onAbort = () => finish(() => reject(new JobError('aborted', 'stopped')))
    const timer = setTimeout(
      () =>
        finish(() =>
          reject(new JobError('timeout', `it took longer than ${options.timeoutMs / 1000} s`)),
        ),
      options.timeoutMs,
    )
    options.signal?.addEventListener('abort', onAbort, { once: true })
    worker.addEventListener('message', (event: MessageEvent<JobAnswer<R>>) => {
      const answer = event.data
      finish(() =>
        answer.ok ? resolve(answer.result) : reject(new JobError(answer.code, answer.error)),
      )
    })
    worker.addEventListener('error', () =>
      finish(() => reject(new JobError('failed', 'the worker stopped'))),
    )
    worker.postMessage(request, options.transfer ?? [])
  })

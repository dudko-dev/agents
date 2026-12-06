// A Workflow `step` in Node: `do` runs its callback with the config's retries and caches the
// result by name, as the engine does - so a test can "evict" an instance and run `run()` again over
// the same cache (a replay), or over a fresh one (a new instance). A name used twice in one
// instance is a bug in the code under test (the engine would answer the second from the first's
// cache): it throws.
import type { IStep, IStepConfig } from '../../src/attempt.ts'

export interface IFakeStep extends IStep {
  cache: Map<string, unknown>
  names: string[]
  // Names whose callback ran (not answered from the cache).
  ran: string[]
  // An event sent to the instance (buffered until a wait for its type takes it), as `sendEvent`.
  send(type: string, payload?: unknown): void
  // Every wait in progress (by its event type) runs out now: its timeout.
  expire(type?: string): void
  // The waits in progress: name -> type, and the timeout each was given.
  waits: Map<string, { type: string; timeout: number }>
}

export const fakeStep = (cache = new Map<string, unknown>()): IFakeStep => {
  const names: string[] = []
  const ran: string[] = []
  const seen = new Set<string>()
  const inbox = new Map<string, unknown[]>()
  const waits = new Map<string, { type: string; timeout: number }>()
  const pending = new Map<
    string,
    { type: string; resolve: (v: unknown) => void; reject: (e: Error) => void }
  >()
  const deliver = (): void => {
    for (const [name, w] of [...pending]) {
      const q = inbox.get(w.type)
      if (q?.length) {
        const payload = q.shift()
        pending.delete(name)
        waits.delete(name)
        cache.set(name, { payload })
        w.resolve({ payload })
      }
    }
  }
  return {
    cache,
    names,
    ran,
    waits,
    send(type, payload) {
      inbox.set(type, [...(inbox.get(type) ?? []), payload ?? null])
      deliver()
    },
    expire(type) {
      for (const [name, w] of [...pending]) {
        if (type !== undefined && w.type !== type) continue
        pending.delete(name)
        waits.delete(name)
        cache.set(name, { timeout: true })
        w.reject(new Error(`waitForEvent ${name} timed out`))
      }
    },
    async waitForEvent(name: string, o: { type: string; timeout: number }): Promise<unknown> {
      if (seen.has(name)) throw new Error(`step name used twice: ${name}`)
      seen.add(name)
      names.push(name)
      if (cache.has(name)) {
        const c = cache.get(name) as { timeout?: true; payload?: unknown }
        if (c.timeout) throw new Error(`waitForEvent ${name} timed out`)
        return { payload: c.payload }
      }
      return new Promise((resolve, reject) => {
        pending.set(name, { type: o.type, resolve, reject })
        waits.set(name, { type: o.type, timeout: o.timeout })
        deliver()
      })
    },
    async do<T>(name: string, config: IStepConfig, fn: () => Promise<T>): Promise<T> {
      if (seen.has(name)) throw new Error(`step name used twice: ${name}`)
      seen.add(name)
      names.push(name)
      if (cache.has(name)) return cache.get(name) as T
      const tries = (config.retries?.limit ?? 0) + 1
      let last: unknown
      for (let i = 0; i < tries; i++) {
        try {
          ran.push(name)
          const v = await fn()
          // A step's result crosses a serialization boundary.
          const stored = v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T)
          cache.set(name, stored)
          return stored
        } catch (err) {
          last = err
          // As the engine: a NonRetryableError ends the step's retries.
          if ((err as Error | undefined)?.name === 'NonRetryableError') break
        }
      }
      throw last
    },
  }
}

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
}

export const fakeStep = (cache = new Map<string, unknown>()): IFakeStep => {
  const names: string[] = []
  const ran: string[] = []
  const seen = new Set<string>()
  return {
    cache,
    names,
    ran,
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

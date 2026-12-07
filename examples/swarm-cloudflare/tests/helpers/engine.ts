// The Workflows runtime, as far as a run() sees it: step results cached by name, events queued by
// type, an instance killed (`killAt`) and started again (its run() replayed from the cache), a wait
// that times out once (`timeouts`).
export class Engine {
  readonly cache = new Map<string, { ok: unknown } | { err: unknown }>()
  private readonly queued = new Map<string, unknown[]>()
  private readonly waiters = new Map<string, (payload: unknown) => void>()
  private generation = 0
  // Per run: every name asked for, and the steps whose callback ran (not answered by the cache).
  readonly asked: string[][] = []
  readonly ran: string[][] = []
  // Kill the instance when a run asks for this name live (the isolate dies there).
  killAt?: string
  // Names whose first live wait times out (the engine's timeout of a waitForEvent).
  timeouts = new Set<string>()

  step() {
    const gen = ++this.generation
    const asked: string[] = []
    const ran: string[] = []
    this.asked.push(asked)
    this.ran.push(ran)
    const dead = () => gen !== this.generation
    const hang = () => new Promise<never>(() => {})
    const cached = (name: string) => {
      const hit = this.cache.get(name)
      if (!hit) return undefined
      if ('err' in hit) return Promise.reject(hit.err)
      return Promise.resolve(hit.ok)
    }
    const live = (name: string): boolean => {
      if (this.killAt === name) {
        this.killAt = undefined
        this.generation += 1
        this.waiters.clear()
        return false
      }
      return true
    }
    const remember = (name: string, r: { ok: unknown } | { err: unknown }) => {
      if (!dead()) this.cache.set(name, r)
    }
    return {
      do: async (name: string, a: unknown, b?: unknown) => {
        if (dead()) return hang()
        asked.push(name)
        const hit = cached(name)
        if (hit) return hit
        if (!live(name)) return hang()
        ran.push(name)
        const fn = (typeof a === 'function' ? a : b) as () => Promise<unknown>
        try {
          const ok = await fn()
          remember(name, { ok })
          return dead() ? hang() : ok
        } catch (err) {
          remember(name, { err })
          throw err
        }
      },
      waitForEvent: async (name: string, o: { type: string }) => {
        if (dead()) return hang()
        asked.push(name)
        const hit = cached(name)
        if (hit) return hit
        if (!live(name)) return hang()
        if (this.timeouts.delete(name)) {
          const err = new Error(`${name}: timed out`)
          remember(name, { err })
          throw err
        }
        const q = this.queued.get(o.type) ?? []
        const payload =
          q.length > 0
            ? q.shift()
            : await new Promise<unknown>((resolve) => this.waiters.set(o.type, resolve))
        if (dead()) return hang()
        const event = { payload, type: o.type, timestamp: new Date(0) }
        remember(name, { ok: event })
        return event
      },
      sleep: async () => {},
    }
  }

  send(type: string, payload: unknown): void {
    const w = this.waiters.get(type)
    if (w) {
      this.waiters.delete(type)
      w(payload)
    } else {
      this.queued.set(type, [...(this.queued.get(type) ?? []), payload])
    }
  }
}

// Time and order for the tests that run the real core: NOTHING in them waits on a clock.
//
//   - `virtualTime`: one clock the test moves. The core's lease timers (its renew cadence, the
//     expiry of a renew that does not answer) run on it through the core's own test seam; so do
//     the lease's and the limiter's clock in Firestore (the swarm's `storeClock`: a lease runs out
//     one TTL after its last write BY THIS CLOCK), the swarm's `now`, the attempt's clock, and an
//     attempt's wait for a lease another attempt holds - which "sleeps" by moving the clock,
//     letting every renew that falls due run and ANSWER before it looks at the lease again.
//     (examples/swarm-aws/tests/helpers/time.ts is the same helper.)
//   - `startGate`: a proxy in front of the scripted model that holds a call until the test lets
//     it go. "The model is slow" is a promise, not a delay.
//   - `until`: wait for something the code reached. Its 30 s bound is a hang guard, never an
//     expectation.
import { createServer, request, type Server } from 'node:http'
import type { TestContext } from 'node:test'
import { useLeaseTime } from '../../../../packages/agent/tests/helpers/lease-time.ts'
import type { IChatRequest } from '../../../../packages/agent/tests/helpers/openai-server.ts'
import type { ISessionPort } from '../../src/steps.ts'

const turn = (): Promise<void> => new Promise((r) => setImmediate(r))

export const until = async <T>(
  what: string,
  probe: () => T | undefined | false | null | Promise<T | undefined | false | null>,
  hangMs = 30_000,
): Promise<T> => {
  const start = Date.now()
  for (;;) {
    const v = await probe()
    if (v) return v
    if (Date.now() - start > hangMs) throw new Error(`hang guard: ${what} never happened`)
    await new Promise((r) => setTimeout(r, 5))
  }
}

export interface IVirtualTime {
  clock: { now: number }
  // Move the time on, in steps short enough that every lease renew due on the way runs - and is
  // answered by the store - before the next step.
  advance: (ms: number) => Promise<void>
  // What an attempt (steps.ts `deps.sleep`) and the swarm (`sleep`) wait with.
  sleep: (ms: number) => Promise<void>
  // A port whose calls `advance` waits for (Firestore round trips of the emulator: real time,
  // waited for - never raced).
  tracked: <P extends object>(port: P) => P
  // Run once, at the next `sleep` (a test's "and meanwhile ...").
  onSleep: (fn: () => Promise<void>) => void
  // How far `advance` moved the clock since the test began.
  elapsed: () => number
}

export const virtualTime = (t: TestContext, stepMs: number): IVirtualTime => {
  const lease = useLeaseTime(t, { expectTimers: false })
  const clock = { now: 1_000_000 }
  const start = clock.now
  const inflight = new Set<Promise<unknown>>()
  let hook: (() => Promise<void>) | undefined
  const settle = async (): Promise<void> => {
    for (let quiet = 0; quiet < 3; ) {
      if (inflight.size) {
        await Promise.allSettled([...inflight])
        quiet = 0
      } else {
        quiet += 1
      }
      await turn()
    }
  }
  const advance = async (ms: number): Promise<void> => {
    let left = ms
    while (left > 0) {
      const step = Math.min(left, stepMs)
      left -= step
      clock.now += step
      lease.tick(step)
      await settle()
    }
  }
  return {
    clock,
    advance,
    sleep: async (ms) => {
      const fn = hook
      hook = undefined
      if (fn) await fn()
      await advance(ms)
    },
    tracked: (port) =>
      new Proxy(port, {
        get: (target, prop) => {
          const fn = (target as Record<string | symbol, unknown>)[prop]
          if (typeof fn !== 'function') return fn
          return (...args: unknown[]) => {
            const p = Promise.resolve((fn as (...a: unknown[]) => unknown).apply(target, args))
            inflight.add(p)
            const done = (): void => void inflight.delete(p)
            p.then(done, done)
            return p
          }
        },
      }),
    onSleep: (fn) => {
      hook = fn
    },
    elapsed: () => clock.now - start,
  }
}

export type Port = ISessionPort

export interface IHeld {
  // The call reached the gate (and is held there).
  arrived: Promise<IChatRequest>
  // Let it through to the model.
  release: () => void
  readonly released: boolean
}

export interface IGate {
  baseURL: string
  // Hold the NEXT call that matches, once.
  hold: (match: (req: IChatRequest) => boolean) => IHeld
  close: () => Promise<void>
}

// A proxy in front of the scripted model. A call no hold matches goes straight through.
export const startGate = async (target: string): Promise<IGate> => {
  const to = new URL(target)
  const holds: {
    match: (req: IChatRequest) => boolean
    arrive: (r: IChatRequest) => void
    go: Promise<void>
  }[] = []
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const body = Buffer.concat(chunks)
      let parsed: IChatRequest | undefined
      try {
        parsed = JSON.parse(body.toString() || '{}') as IChatRequest
      } catch {
        parsed = undefined
      }
      const forward = (): void => {
        if (res.destroyed) return
        const out = request(
          {
            host: to.hostname,
            port: to.port,
            path: req.url,
            method: req.method,
            headers: { ...req.headers, host: to.host },
          },
          (answer) => {
            res.writeHead(answer.statusCode ?? 502, answer.headers)
            answer.pipe(res)
          },
        )
        out.on('error', () => res.destroy())
        out.end(body)
      }
      const at =
        parsed && Array.isArray(parsed.messages) ? holds.findIndex((h) => h.match(parsed)) : -1
      if (at < 0) {
        forward()
        return
      }
      const [held] = holds.splice(at, 1)
      held!.arrive(parsed!)
      void held!.go.then(forward)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as { port: number }
  return {
    baseURL: `http://127.0.0.1:${address.port}${to.pathname === '/' ? '' : to.pathname}`,
    hold: (match) => {
      let arrive!: (r: IChatRequest) => void
      let release!: () => void
      const arrived = new Promise<IChatRequest>((r) => (arrive = r))
      const go = new Promise<void>((r) => (release = r))
      const held = {
        arrived,
        released: false,
        release: () => {
          held.released = true
          release()
        },
      }
      holds.push({ match, arrive, go })
      return held
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

// Timers a test moves: a scheduler for the code that takes an `ITimers` (src/feed.ts; the Cloud
// Tasks stand-in). "After a backoff" or "at its time" is a step of the test, never a sleep - and a
// timer that fires early, or one that was never set, is seen exactly.
// (examples/swarm-aws/tests/feed.test.ts has the same scheduler.)
import type { ITimers } from '../../src/feed.ts'

export interface IManualTimers extends ITimers {
  // Move the time on, firing every timer that falls due on the way, in order; what each timer
  // started (a read, a wake) has had its turns before the next one fires.
  run: (ms: number) => Promise<void>
  // The delays of the timers pending now, soonest first.
  pending: () => number[]
  now: () => number
}

export const settle = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r))
}

export const manualTimers = (start = 0): IManualTimers => {
  let now = start
  let seq = 0
  const timers = new Map<number, { at: number; fire: () => void }>()
  return {
    set: (fire, ms) => {
      seq += 1
      timers.set(seq, { at: now + Math.max(0, ms), fire })
      return seq
    },
    clear: (handle) => void timers.delete(handle as number),
    run: async (ms) => {
      const end = now + ms
      await settle()
      for (;;) {
        let next: [number, { at: number; fire: () => void }] | undefined
        for (const entry of timers) {
          if (entry[1].at <= end && (!next || entry[1].at < next[1].at)) next = entry
        }
        if (!next) break
        timers.delete(next[0])
        now = next[1].at
        next[1].fire()
        await settle()
      }
      now = end
    },
    pending: () => [...timers.values()].map((t) => t.at - now).sort((a, b) => a - b),
    now: () => now,
  }
}

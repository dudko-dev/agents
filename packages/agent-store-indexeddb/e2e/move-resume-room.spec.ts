// Room for a move that is RESUMED. The first check wants twice the old data free; on a resume the
// copy already made is in `usage`, so wanting the whole again on top refused for ever a move that
// had little left to write (a move cut after the biggest store was refused `noRoom` on every start).
//
//  - a resumed move needs twice what is still to move (the steps saved as done are not counted; a
//    step half done counts whole);
//  - refused even so, with an incomplete copy and a `discard`: the copy is removed (once for the
//    call), the room is estimated again against the whole, and where it fits the move goes on in the
//    same call from nothing; where it does not, `noRoom` with `discarded: true`; never a loop;
//  - without `discard` the copy stays;
//  - `discard` is never called when `@complete` is there or cannot be read (read again right before),
//    and is given a time (the Web Lock is held for it).
import { expect, test } from './helpers.ts'

const WANT = {
  sessions: ['chat-1', 'chat-big', 'empty'],
  runs: ['run-live', 'run-done'],
  kv: ['models', 'settings', 'legacy.agent-app-chats.chats'],
  files: ['workspace', 'voices', 'core'],
}

/** In the page: a backend that fails every call after the place of `store` was saved as done. */
const STOP = `(backend, store) => {
  let hit = false
  return {
    call: async (op, args) => {
      if (hit) throw new Error('injected stop')
      const out = await backend.call(op, args)
      if (op === 'importState.set' && args.store === store && args.done === true) hit = true
      return out
    },
  }
}`

const NAME = 'agent-app-store'
const CUT = 'idb:agent-app-files.files'

/** In the page: the first call, cut right after the workspace files are done (an interrupted move). */
const INTERRUPTED = `async () => {
  const stopAfter = new Function('return ' + ${JSON.stringify(STOP)})()
  const raw = await __lib.IndexedDbStorage.open(${JSON.stringify(NAME)}, { broadcast: false })
  let stopped = null
  try {
    await __lib.move.moveFromIdb({
      backend: stopAfter(raw, ${JSON.stringify(CUT)}),
      parseSkill: __old.parseSkillMarkdown,
      estimate: async () => ({ usage: 0, quota: 1e12 }),
    })
  } catch (e) {
    stopped = e.message
  }
  return { raw, stopped }
}`

/** In the page: what is left to move after the cut, and what the whole is. */
const SIZES = `async () => {
  const steps = __lib.move.STEPS
  const at = steps.findIndex((s) => s.name === 'agent-app-files.files')
  return {
    whole: await __lib.move.measureOldData(),
    left: await __lib.move.measureOldData(steps.slice(at + 1)),
  }
}`

test.describe('a resumed move asks for what is left', () => {
  test('twice what is still to move is enough: the move goes on where the whole again is not', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(
      async ({ interrupted, sizes, want }) => {
        const { raw, stopped } = await new Function(`return (${interrupted})`)()()
        const { whole, left } = await new Function(`return (${sizes})`)()()
        const free = 2 * left + 1000
        const report = await __lib.move.moveFromIdb({
          backend: raw,
          parseSkill: __old.parseSkillMarkdown,
          estimate: async () => ({ usage: 0, quota: free }),
        })
        const clean = await __lib.IndexedDbStorage.open('clean-store', { broadcast: false })
        await __lib.move.moveFromIdb({
          backend: clean,
          parseSkill: __old.parseSkillMarkdown,
          estimate: async () => ({ usage: 0, quota: 1e12 }),
        })
        return {
          stopped,
          whole,
          left,
          free,
          restarted: report.restarted,
          complete: await __lib.move.readCompleted(raw),
          snap: await __lib.snapshot(raw, want),
          cleanSnap: await __lib.snapshot(clean, want),
        }
      },
      { interrupted: INTERRUPTED, sizes: SIZES, want: WANT },
    )
    expect(out.stopped).toBe('injected stop')
    // The case is one that the whole again would have refused.
    expect(out.left).toBeLessThan(out.whole / 4)
    expect(out.free).toBeLessThan(2 * out.whole)
    expect(out.restarted).toBe(false)
    expect(out.complete).not.toBeNull()
    expect(out.snap).toEqual(out.cleanSnap)
  })

  test('less than twice what is left is refused, with the numbers of what is left', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(
      async ({ interrupted, sizes }) => {
        const { raw } = await new Function(`return (${interrupted})`)()()
        const { left } = await new Function(`return (${sizes})`)()()
        // Less than twice what is left: refused, and with the numbers of what is left, not of the whole.
        let thrown: any = null
        try {
          await __lib.move.moveFromIdb({
            backend: raw,
            parseSkill: __old.parseSkillMarkdown,
            estimate: async () => ({ usage: 0, quota: 2 * left - 1 }),
          })
        } catch (e: any) {
          thrown = {
            name: e.name,
            reason: e.reason,
            needed: e.needed,
            measured: e.measured,
            discarded: e.discarded,
          }
        }
        return { left, thrown }
      },
      { interrupted: INTERRUPTED, sizes: SIZES },
    )
    expect(out.thrown).toEqual({
      name: 'MoveNoRoom',
      reason: 'noRoom',
      needed: 2 * out.left,
      measured: out.left,
      discarded: false,
    })
  })

  test('a step half done counts whole: its place is saved, not done, and it is measured in full', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(async () => {
      const raw = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      // Cut at the first checkpoint inside the sessions: that store has a place and is not done.
      let hit = false
      const wrapped = {
        call: async (op: string, args: any) => {
          if (hit) throw new Error('injected stop')
          const out = await raw.call(op, args)
          if (op === 'importState.set' && args.store === 'idb:agent-app.sessions' && !args.done) {
            hit = true
          }
          return out
        },
      }
      let stopped: string | null = null
      try {
        await __lib.move.moveFromIdb({
          backend: wrapped,
          parseSkill: __old.parseSkillMarkdown,
          estimate: async () => ({ usage: 0, quota: 1e12 }),
          checkpointRecords: 1,
        })
      } catch (e: any) {
        stopped = e.message
      }
      const place = await raw.call('importState.get', { store: 'idb:agent-app.sessions' })
      const steps = __lib.move.STEPS
      const at = steps.findIndex((s: any) => s.name === 'agent-app.sessions')
      const fromIt = await __lib.move.measureOldData(steps.slice(at))
      const after = await __lib.move.measureOldData(steps.slice(at + 1))
      let thrown: any = null
      try {
        await __lib.move.moveFromIdb({
          backend: raw,
          parseSkill: __old.parseSkillMarkdown,
          estimate: async () => ({ usage: 0, quota: 2 * fromIt - 1 }),
        })
      } catch (e: any) {
        thrown = { reason: e.reason, needed: e.needed, measured: e.measured }
      }
      const report = await __lib.move.moveFromIdb({
        backend: raw,
        parseSkill: __old.parseSkillMarkdown,
        estimate: async () => ({ usage: 0, quota: 2 * fromIt }),
      })
      return { stopped, place, fromIt, after, thrown, complete: report.alreadyComplete === false }
    })
    expect(out.stopped).toBe('injected stop')
    expect(out.place).toMatchObject({ done: false })
    // The sessions are most of the old data: counting them out would be a much smaller need.
    expect(out.after).toBeLessThan(out.fromIt / 4)
    expect(out.thrown).toEqual({ reason: 'noRoom', needed: 2 * out.fromIt, measured: out.fromIt })
    // Twice what is left is enough.
    expect(out.complete).toBe(true)
  })

  test('a step saved as done whose snapshot is gone is moved again, so it counts whole', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(
      async ({ interrupted }) => {
        const { raw } = await new Function(`return (${interrupted})`)()()
        // What the engine trusts of a done step is its place AND the snapshot it was planned from.
        const rows: any = await raw.call('kv.list', { ns: 'move~state', limit: 500 })
        const meta = rows.items.find(
          (r: any) => r.json?.kind === 'meta' && r.json.store === 'agent-app-files.files',
        )
        await raw.call('kv.delete', { ns: 'move~state', key: meta.key })
        const steps = __lib.move.STEPS
        const at = steps.findIndex((s: any) => s.name === 'agent-app-files.files')
        const fromFiles = await __lib.move.measureOldData(steps.slice(at))
        const after = await __lib.move.measureOldData(steps.slice(at + 1))
        let thrown: any = null
        try {
          await __lib.move.moveFromIdb({
            backend: raw,
            parseSkill: __old.parseSkillMarkdown,
            estimate: async () => ({ usage: 0, quota: 2 * fromFiles - 1 }),
          })
        } catch (e: any) {
          thrown = { reason: e.reason, needed: e.needed }
        }
        return { fromFiles, after, thrown }
      },
      { interrupted: INTERRUPTED },
    )
    expect(out.after).toBeLessThan(out.fromFiles)
    expect(out.thrown).toEqual({ reason: 'noRoom', needed: 2 * out.fromFiles })
  })

  test('a second look that cannot say is not "no room": nothing is removed', async ({ lab }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(
      async ({ interrupted }) => {
        const { raw } = await new Function(`return (${interrupted})`)()()
        let asked = 0
        let discards = 0
        let thrown: any = null
        try {
          await __lib.move.moveFromIdb({
            backend: raw,
            parseSkill: __old.parseSkillMarkdown,
            // The first look refuses for the whole; the next one (for what is left) cannot say.
            estimate: async () => {
              asked += 1
              return asked === 1 ? { usage: 0, quota: 1000 } : undefined
            },
            discard: async () => {
              discards += 1
            },
          })
        } catch (e: any) {
          thrown = { reason: e.reason, discarded: e.discarded }
        }
        return { thrown, discards, asked }
      },
      { interrupted: INTERRUPTED },
    )
    expect(out.asked).toBe(2)
    expect(out.discards).toBe(0)
    expect(out.thrown).toEqual({ reason: 'noEstimate', discarded: false })
  })

  test('refused even so, with a discard: the copy is removed and, where the whole fits now, the move goes on in the same call from nothing', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(
      async ({ interrupted, want }) => {
        const { raw } = await new Function(`return (${interrupted})`)()()
        let removed = false
        const whys: string[] = []
        const report = await __lib.move.moveFromIdb({
          backend: raw,
          parseSkill: __old.parseSkillMarkdown,
          // No room while the copy is there; room once it is gone.
          estimate: async () => ({ usage: 0, quota: removed ? 1e12 : 1000 }),
          discard: async (why: string) => {
            whys.push(why)
            await raw.close()
            await __lib.IndexedDbStorage.deleteDatabase('agent-app-store')
            removed = true
            return __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
          },
        })
        const fresh = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
        const clean = await __lib.IndexedDbStorage.open('clean-store', { broadcast: false })
        await __lib.move.moveFromIdb({
          backend: clean,
          parseSkill: __old.parseSkillMarkdown,
          estimate: async () => ({ usage: 0, quota: 1e12 }),
        })
        return {
          whys,
          restarted: report.restarted,
          stores: report.stores.map((s: any) => s.outcome),
          complete: await __lib.move.readCompleted(fresh),
          snap: await __lib.snapshot(fresh, want),
          cleanSnap: await __lib.snapshot(clean, want),
        }
      },
      { interrupted: INTERRUPTED, want: WANT },
    )
    expect(out.whys).toEqual(['noRoom'])
    expect(out.restarted).toBe(true)
    // Everything moved again: no store was left as it was.
    expect(out.stores.every((o: string) => o === 'migrated')).toBe(true)
    expect(out.complete).not.toBeNull()
    expect(out.snap).toEqual(out.cleanSnap)
  })

  test('refused twice: noRoom with discarded true, and the discard is called once - no loop', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(
      async ({ interrupted, sizes }) => {
        const { raw } = await new Function(`return (${interrupted})`)()()
        const { whole } = await new Function(`return (${sizes})`)()()
        let discards = 0
        let estimates = 0
        const thrown: any[] = []
        let backend = raw
        const call = async () => {
          try {
            await __lib.move.moveFromIdb({
              backend,
              parseSkill: __old.parseSkillMarkdown,
              estimate: async () => {
                estimates += 1
                return { usage: 0, quota: 1000 }
              },
              discard: async () => {
                discards += 1
                await backend.close()
                await __lib.IndexedDbStorage.deleteDatabase('agent-app-store')
                return __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
              },
            })
          } catch (e: any) {
            thrown.push({
              reason: e.reason,
              discarded: e.discarded,
              needed: e.needed,
              free: e.free,
            })
          }
        }
        await call()
        const afterFirst = { discards, estimates }
        // The next call: the new store is empty (nothing to remove), refused for the whole again.
        backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
        await call()
        return { whole, thrown, afterFirst, discards, estimates }
      },
      { interrupted: INTERRUPTED, sizes: SIZES },
    )
    // First call: refused for the whole, refused for what was left, discarded, refused for the whole
    // again. Three estimates, one discard.
    expect(out.afterFirst).toEqual({ discards: 1, estimates: 3 })
    expect(out.thrown[0]).toEqual({
      reason: 'noRoom',
      discarded: true,
      needed: 2 * out.whole,
      free: 1000,
    })
    // Second call: no copy, so nothing to remove: refused, discard not called.
    expect(out.thrown[1]).toMatchObject({ reason: 'noRoom', discarded: false })
    expect(out.discards).toBe(1)
  })

  test('without a discard the copy stays: noRoom, discarded false, the places are as they were', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(
      async ({ interrupted }) => {
        const { raw } = await new Function(`return (${interrupted})`)()()
        let thrown: any = null
        try {
          await __lib.move.moveFromIdb({
            backend: raw,
            parseSkill: __old.parseSkillMarkdown,
            estimate: async () => ({ usage: 0, quota: 1000 }),
          })
        } catch (e: any) {
          thrown = { reason: e.reason, discarded: e.discarded }
        }
        return {
          thrown,
          chats: await raw.call('importState.get', { store: 'idb:agent-app-chats.chats' }),
          files: await raw.call('importState.get', { store: 'idb:agent-app-files.files' }),
        }
      },
      { interrupted: INTERRUPTED },
    )
    expect(out.thrown).toEqual({ reason: 'noRoom', discarded: false })
    expect(out.chats).toMatchObject({ done: true })
    expect(out.files).toMatchObject({ done: true })
  })

  test('a discard that answers no backend: the call ends with noRoom (discarded true) and the next call starts clean', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(
      async ({ interrupted, want }) => {
        const { raw } = await new Function(`return (${interrupted})`)()()
        let removed = false
        let thrown: any = null
        try {
          await __lib.move.moveFromIdb({
            backend: raw,
            parseSkill: __old.parseSkillMarkdown,
            estimate: async () => ({ usage: 0, quota: removed ? 1e12 : 1000 }),
            discard: async () => {
              await raw.close()
              await __lib.IndexedDbStorage.deleteDatabase('agent-app-store')
              removed = true
            },
          })
        } catch (e: any) {
          thrown = { reason: e.reason, discarded: e.discarded }
        }
        const fresh = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
        const report = await __lib.move.moveFromIdb({
          backend: fresh,
          parseSkill: __old.parseSkillMarkdown,
          estimate: async () => ({ usage: 0, quota: 1e12 }),
        })
        return { thrown, restarted: report.restarted, snap: await __lib.snapshot(fresh, want) }
      },
      { interrupted: INTERRUPTED, want: WANT },
    )
    expect(out.thrown).toEqual({ reason: 'noRoom', discarded: true })
    expect(out.restarted).toBe(false)
    expect((out.snap as any).sessions['chat-1']).toHaveLength(2)
  })

  test('only a refusal for room with a copy there discards: no estimate, or nothing started, never', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(
      async ({ interrupted }) => {
        const { raw } = await new Function(`return (${interrupted})`)()()
        const fresh = await __lib.IndexedDbStorage.open('fresh-store', { broadcast: false })
        let discards = 0
        const discard = async () => {
          discards += 1
        }
        const reasons: string[] = []
        for (const [backend, estimate] of [
          // a copy is there but the browser cannot say how much room: not "no room"
          [raw, async () => undefined],
          // no copy: nothing to remove
          [fresh, async () => ({ usage: 0, quota: 1000 })],
        ] as const) {
          try {
            await __lib.move.moveFromIdb({
              backend,
              parseSkill: __old.parseSkillMarkdown,
              estimate,
              discard,
            })
          } catch (e: any) {
            reasons.push(`${e.reason}/${e.discarded}`)
          }
        }
        return { reasons, discards }
      },
      { interrupted: INTERRUPTED },
    )
    expect(out.reasons).toEqual(['noEstimate/false', 'noRoom/false'])
    expect(out.discards).toBe(0)
  })
})

test.describe('the discard is held to what makes it safe', () => {
  test('never called when the marker is there (read again right before): noRoom, discarded false', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(
      async ({ interrupted }) => {
        const { raw } = await new Function(`return (${interrupted})`)()()
        let discards = 0
        let thrown: any = null
        try {
          await __lib.move.moveFromIdb({
            backend: raw,
            parseSkill: __old.parseSkillMarkdown,
            // Another tab completes (a fresh install's marker) between the first look and the discard.
            estimate: async () => {
              await __lib.move.markMoveComplete(raw)
              return { usage: 0, quota: 1000 }
            },
            discard: async () => {
              discards += 1
            },
          })
        } catch (e: any) {
          thrown = { reason: e.reason, discarded: e.discarded }
        }
        return { thrown, discards, complete: await __lib.move.readCompleted(raw) }
      },
      { interrupted: INTERRUPTED },
    )
    expect(out.discards).toBe(0)
    expect(out.thrown).toEqual({ reason: 'noRoom', discarded: false })
    expect(out.complete).not.toBeNull()
  })

  test('never called when the marker cannot be read: noRoom, discarded false', async ({ lab }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(
      async ({ interrupted }) => {
        const { raw } = await new Function(`return (${interrupted})`)()()
        let readable = true
        const wrapped = {
          call: async (op: string, args: any) => {
            if (
              !readable &&
              op === 'importState.get' &&
              String(args.store).endsWith(':@complete')
            ) {
              throw new Error('the marker cannot be read')
            }
            return raw.call(op, args)
          },
        }
        let discards = 0
        let thrown: any = null
        try {
          await __lib.move.moveFromIdb({
            backend: wrapped,
            parseSkill: __old.parseSkillMarkdown,
            estimate: async () => {
              readable = false
              return { usage: 0, quota: 1000 }
            },
            discard: async () => {
              discards += 1
            },
          })
        } catch (e: any) {
          thrown = { reason: e.reason, discarded: e.discarded }
        }
        return { thrown, discards }
      },
      { interrupted: INTERRUPTED },
    )
    expect(out.discards).toBe(0)
    expect(out.thrown).toEqual({ reason: 'noRoom', discarded: false })
  })

  test('the marker appearing when the move ran out of room is never overridden: ranOut, discarded false', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(async () => {
      const raw = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      const full = {
        call: async (op: string, args: any) => {
          if (op === 'memory.put') {
            await __lib.move.markMoveComplete(raw)
            throw Object.assign(new Error('no room left'), { code: 'quota_exceeded' })
          }
          return raw.call(op, args)
        },
      }
      let discards = 0
      let thrown: any = null
      try {
        await __lib.move.moveFromIdb({
          backend: full,
          parseSkill: __old.parseSkillMarkdown,
          estimate: async () => ({ usage: 0, quota: 1e12 }),
          discard: async () => {
            discards += 1
          },
        })
      } catch (e: any) {
        thrown = { reason: e.reason, discarded: e.discarded }
      }
      return { thrown, discards }
    })
    expect(out.discards).toBe(0)
    expect(out.thrown).toEqual({ reason: 'ranOut', discarded: false })
  })

  test('a discard that never ends is given up after its time: discarded false, the lock is let go', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(
      async ({ interrupted, want }) => {
        const { raw } = await new Function(`return (${interrupted})`)()()
        const t0 = performance.now()
        let thrown: any = null
        try {
          await __lib.move.moveFromIdb({
            backend: raw,
            parseSkill: __old.parseSkillMarkdown,
            estimate: async () => ({ usage: 0, quota: 1000 }),
            discard: () => new Promise(() => {}),
            discardTimeoutMs: 100,
          })
        } catch (e: any) {
          thrown = { reason: e.reason, discarded: e.discarded }
        }
        const took = performance.now() - t0
        // The Web Lock is free: the next call goes on from the places that were saved.
        const report = await __lib.move.moveFromIdb({
          backend: raw,
          parseSkill: __old.parseSkillMarkdown,
          estimate: async () => ({ usage: 0, quota: 1e12 }),
        })
        return {
          thrown,
          took,
          complete: await __lib.move.readCompleted(raw),
          restarted: report.restarted,
          snap: await __lib.snapshot(raw, want),
        }
      },
      { interrupted: INTERRUPTED, want: WANT },
    )
    expect(out.thrown).toEqual({ reason: 'noRoom', discarded: false })
    expect(out.took).toBeGreaterThanOrEqual(90)
    expect(out.took).toBeLessThan(5000)
    expect(out.complete).not.toBeNull()
    expect(out.restarted).toBe(false)
    expect((out.snap as any).sessions['chat-1']).toHaveLength(2)
  })

  test('the time is 10 seconds unless the host says otherwise', async ({ lab }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(
      async ({ interrupted }) => {
        const { raw } = await new Function(`return (${interrupted})`)()()
        // Every timer of 10 s fires at once; every delay asked for is recorded.
        const real = globalThis.setTimeout
        const asked: number[] = []
        globalThis.setTimeout = ((fn: any, ms?: number, ...rest: any[]) => {
          asked.push(ms ?? 0)
          return real(fn, ms === 10_000 ? 0 : ms, ...rest)
        }) as typeof setTimeout
        let thrown: any = null
        try {
          await __lib.move.moveFromIdb({
            backend: raw,
            parseSkill: __old.parseSkillMarkdown,
            estimate: async () => ({ usage: 0, quota: 1000 }),
            discard: () => new Promise(() => {}),
          })
        } catch (e: any) {
          thrown = { reason: e.reason, discarded: e.discarded }
        } finally {
          globalThis.setTimeout = real
        }
        return { thrown, tenSeconds: asked.filter((ms) => ms === 10_000).length }
      },
      { interrupted: INTERRUPTED },
    )
    expect(out.tenSeconds).toBe(1)
    expect(out.thrown).toEqual({ reason: 'noRoom', discarded: false })
  })

  test('the same time limit holds for a move that ran out of room part way', async ({ lab }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(async () => {
      const raw = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      const full = {
        call: async (op: string, args: any) => {
          if (op === 'memory.put') {
            throw Object.assign(new Error('no room left'), { code: 'quota_exceeded' })
          }
          return raw.call(op, args)
        },
      }
      const t0 = performance.now()
      let thrown: any = null
      try {
        await __lib.move.moveFromIdb({
          backend: full,
          parseSkill: __old.parseSkillMarkdown,
          estimate: async () => ({ usage: 0, quota: 1e12 }),
          discard: () => new Promise(() => {}),
          discardTimeoutMs: 100,
        })
      } catch (e: any) {
        thrown = { reason: e.reason, discarded: e.discarded }
      }
      return { thrown, took: performance.now() - t0 }
    })
    expect(out.thrown).toEqual({ reason: 'ranOut', discarded: false })
    expect(out.took).toBeLessThan(5000)
  })

  test('a discard that throws is told (discarded false) and the copy stays', async ({ lab }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(
      async ({ interrupted }) => {
        const { raw } = await new Function(`return (${interrupted})`)()()
        let thrown: any = null
        try {
          await __lib.move.moveFromIdb({
            backend: raw,
            parseSkill: __old.parseSkillMarkdown,
            estimate: async () => ({ usage: 0, quota: 1000 }),
            discard: async () => {
              throw new Error('cannot delete')
            },
          })
        } catch (e: any) {
          thrown = { reason: e.reason, discarded: e.discarded }
        }
        return {
          thrown,
          files: await raw.call('importState.get', { store: 'idb:agent-app-files.files' }),
        }
      },
      { interrupted: INTERRUPTED },
    )
    expect(out.thrown).toEqual({ reason: 'noRoom', discarded: false })
    expect(out.files).toMatchObject({ done: true })
  })
})

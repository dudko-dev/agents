// Room for the move. The new store is a copy: the data is there twice for the length of the move, so
// a device with no room for it must be found out BEFORE the old databases are bumped (the step that
// shuts the previous release out and cannot be undone), and a move that runs out of room part way
// must give its space back, so that the app - on the old data it falls back to - can still save.
//
//  - at least twice the measured old size must be free (`navigator.storage.estimate()`);
//  - "not enough room" and "no estimate" are two distinct reasons; both leave everything as it was;
//  - a write that fails for lack of room is `MoveNoRoom` (`ranOut`): with `discard` the partial new
//    store is removed (the move starts clean next time), without it what was moved stays and the
//    move is resumable.
import { expect, test } from './helpers.ts'

const WANT = {
  sessions: ['chat-1', 'chat-big', 'empty'],
  runs: ['run-live', 'run-done'],
  kv: ['models', 'settings', 'legacy.agent-app-chats.chats'],
  files: ['workspace', 'voices', 'core'],
}

test.describe('room is checked before anything is changed', () => {
  test('the old size is measured from the stores the move reads, without opening a database at a version', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(async () => {
      __lib.spy.install()
      __lib.spy.clear()
      const measured = await __lib.move.measureOldData()
      return { measured, opens: [...__lib.spy.log.opens], stores: [...__lib.spy.log.stores] }
    })
    // The seed holds a 3 MB session (two 1.5 MB strings) and some small things.
    expect(out.measured).toBeGreaterThan(3_000_000)
    expect(out.measured).toBeLessThan(4_000_000)
    // Every open is "as it is": a version would upgrade (or fail on) the database.
    for (const o of out.opens) expect(o, o).toMatch(/^agent-app[a-z-]*@$/)
    expect(out.opens.length).toBeGreaterThanOrEqual(9)
    // Never the vault.
    expect(out.stores.filter((t: string) => /:(.*,)?(keys|secrets)(,|$)/.test(t))).toEqual([])
  })

  test('measuring a browser with no old data makes no database', async ({ lab }) => {
    const out = await lab.evaluate(async () => ({
      measured: await __lib.move.measureOldData(),
      databases: (await indexedDB.databases()).map((d) => d.name),
    }))
    expect(out.measured).toBe(0)
    expect(out.databases.filter((n) => (n ?? '').startsWith('agent-app'))).toEqual([])
  })

  test('not enough room: MoveNoRoom (noRoom) with the numbers, and nothing was touched', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const before = await lab.evaluate(() => __old.readOldData())
    const out = await lab.evaluate(async () => {
      const measured = await __lib.move.measureOldData()
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      let frozen = 0
      const failed = await __lib.t.attempt(() =>
        __lib.move.moveFromIdb({
          backend,
          parseSkill: __old.parseSkillMarkdown,
          // one byte short of twice the old size
          estimate: async () => ({ usage: 1_000, quota: 1_000 + 2 * measured - 1 }),
          freezeOldTabs: async () => {
            frozen += 1
          },
        }),
      )
      // The error as an object: `attempt` keeps name, code and message only.
      let detail: any = null
      try {
        await __lib.move.checkRoom({
          estimate: async () => ({ usage: 1_000, quota: 1_000 + 2 * measured - 1 }),
        })
      } catch (e: any) {
        detail = {
          name: e.name,
          reason: e.reason,
          measured: e.measured,
          needed: e.needed,
          free: e.free,
        }
      }
      return {
        measured,
        failed,
        frozen,
        detail,
        complete: await __lib.move.readCompleted(backend),
        state: await backend.call('importState.get', { store: 'idb:agent-app-chats.chats' }),
        // the previous release still opens every database it did before
        old: await __old.tryOpenAll(),
        data: await __old.readOldData(),
      }
    })
    expect(out.failed.error.name).toBe('MoveNoRoom')
    expect(out.detail).toEqual({
      name: 'MoveNoRoom',
      reason: 'noRoom',
      measured: out.measured,
      needed: 2 * out.measured,
      free: 2 * out.measured - 1,
    })
    // Nothing was changed: the old tabs were not asked to go, no database was bumped, nothing was
    // written to the new store, and the previous release opens everything and finds its data.
    expect(out.frozen).toBe(0)
    expect(out.complete).toBeNull()
    expect(out.state).toBeNull()
    expect(Object.values(out.old)).toEqual(Array(9).fill('ok'))
    expect(out.data).toEqual(before)
  })

  test('exactly twice the old size is enough', async ({ lab }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(async () => {
      const measured = await __lib.move.measureOldData()
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      const report = await __lib.move.moveFromIdb({
        backend,
        parseSkill: __old.parseSkillMarkdown,
        estimate: async () => ({ usage: 5, quota: 5 + 2 * measured }),
      })
      return { report, complete: await __lib.move.isMoveComplete(backend) }
    })
    expect(out.complete).toBe(true)
  })

  for (const [name, answer] of [
    ['an estimate that answers nothing', 'async () => undefined'],
    ['an estimate with no quota', 'async () => ({ usage: 5 })'],
    ['an estimate with no usage', 'async () => ({ quota: 1e12 })'],
    ['a quota of zero', 'async () => ({ usage: 0, quota: 0 })'],
    ['an estimate that is not a number', 'async () => ({ usage: 0, quota: Number.NaN })'],
    ['an estimate that throws', 'async () => { throw new Error("no estimate here") }'],
  ] as const) {
    test(`${name}: MoveNoRoom (noEstimate), a reason of its own, and nothing was touched`, async ({
      lab,
    }) => {
      await lab.evaluate(() => __old.seed())
      const before = await lab.evaluate(() => __old.readOldData())
      const out = await lab.evaluate(async (answer) => {
        const estimate = new Function(`return (${answer})`)()
        const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
        let frozen = 0
        let detail: any = null
        try {
          await __lib.move.moveFromIdb({
            backend,
            parseSkill: __old.parseSkillMarkdown,
            estimate,
            freezeOldTabs: async () => {
              frozen += 1
            },
          })
        } catch (e: any) {
          detail = { name: e.name, reason: e.reason, free: e.free, needed: e.needed }
        }
        return {
          detail,
          frozen,
          complete: await __lib.move.readCompleted(backend),
          old: await __old.tryOpenAll(),
          data: await __old.readOldData(),
        }
      }, answer)
      expect(out.detail).toMatchObject({ name: 'MoveNoRoom', reason: 'noEstimate', free: null })
      expect(out.detail.needed).toBeGreaterThan(0)
      expect(out.frozen).toBe(0)
      expect(out.complete).toBeNull()
      expect(Object.values(out.old)).toEqual(Array(9).fill('ok'))
      expect(out.data).toEqual(before)
    })
  }

  test('with nothing to move (a new install) there is nothing to fit: no estimate is asked', async ({
    lab,
  }) => {
    const out = await lab.evaluate(async () => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      let asked = 0
      const report = await __lib.move.moveFromIdb({
        backend,
        parseSkill: __old.parseSkillMarkdown,
        estimate: async () => {
          asked += 1
          throw new Error('not asked')
        },
      })
      return {
        asked,
        report,
        complete: await __lib.move.isMoveComplete(backend),
        databases: (await indexedDB.databases()).map((d) => d.name).sort(),
      }
    })
    expect(out.asked).toBe(0)
    expect(out.complete).toBe(true)
  })

  test('the real estimate of this browser gives room for a small move (the default)', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(async () => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      await __lib.move.moveFromIdb({ backend, parseSkill: __old.parseSkillMarkdown })
      return __lib.move.isMoveComplete(backend)
    })
    expect(out).toBe(true)
  })
})

test.describe('a move that runs out of room part way', () => {
  /** The backend refuses a write the way a full device does (the package's own error code). */
  const FULL = `{
    call: async (op, args) => {
      if (op === 'memory.put') {
        throw Object.assign(new Error('the browser has no room left'), { code: 'quota_exceeded' })
      }
      return backend.call(op, args)
    },
  }`

  test('with discard: the partial new store is removed and the move can start clean', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const before = await lab.evaluate(() => __old.readOldData())
    const out = await lab.evaluate(
      async ({ full, want }) => {
        const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
        const wrapped = new Function('backend', `return (${full})`)(backend)
        let discarded = 0
        const failed = await __lib.t.attempt(() =>
          __lib.move.moveFromIdb({
            backend: wrapped,
            parseSkill: __old.parseSkillMarkdown,
            estimate: async () => ({ usage: 0, quota: 1e12 }),
            discard: async () => {
              discarded += 1
              await backend.close()
              await __lib.IndexedDbStorage.deleteDatabase('agent-app-store')
            },
          }),
        )
        const left = (await indexedDB.databases()).map((d) => d.name)
        // The next call, into a store that is empty (it was removed), moves everything.
        const fresh = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
        const state = await fresh.call('importState.get', { store: 'idb:agent-app-chats.chats' })
        const report = await __lib.move.moveFromIdb({
          backend: fresh,
          parseSkill: __old.parseSkillMarkdown,
        })
        return {
          failed,
          discarded,
          left,
          state,
          complete: await __lib.move.isMoveComplete(fresh),
          snap: await __lib.snapshot(fresh, want),
          report,
        }
      },
      { full: FULL, want: WANT },
    )
    expect(out.failed.error.name).toBe('MoveNoRoom')
    expect(out.discarded).toBe(1)
    // The new store's database was deleted when the move gave up, not left half written.
    expect(out.left).not.toContain('agent-app-store')
    // The new store was empty again when the next move started: no place saved, nothing done.
    expect(out.state).toBeNull()
    expect(out.complete).toBe(true)
    expect(out.report.stores.every((s: any) => s.outcome === 'migrated')).toBe(true)
    // The old data is as it was (read by the code of the release that switches: the old one is shut out).
    expect((await lab.evaluate(() => __next.readOldData())).chats).toEqual(before.chats)
  })

  test('the error says what happened: ranOut, whether the partial store was removed, the cause', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(async (full) => {
      const result: any = {}
      for (const withDiscard of [true, false]) {
        const backend = await __lib.IndexedDbStorage.open(`store-${withDiscard}`, {
          broadcast: false,
        })
        const wrapped = new Function('backend', `return (${full})`)(backend)
        try {
          await __lib.move.moveFromIdb({
            backend: wrapped,
            parseSkill: __old.parseSkillMarkdown,
            estimate: async () => ({ usage: 0, quota: 1e12 }),
            ...(withDiscard
              ? {
                  discard: async () => {
                    await backend.close()
                    await __lib.IndexedDbStorage.deleteDatabase(`store-${withDiscard}`)
                  },
                }
              : {}),
          })
        } catch (e: any) {
          result[String(withDiscard)] = {
            name: e.name,
            reason: e.reason,
            discarded: e.discarded,
            cause: e.cause?.code,
            measured: e.measured,
          }
        }
      }
      return result
    }, FULL)
    expect(out.true).toMatchObject({
      name: 'MoveNoRoom',
      reason: 'ranOut',
      discarded: true,
      cause: 'quota_exceeded',
    })
    expect(out.false).toMatchObject({
      name: 'MoveNoRoom',
      reason: 'ranOut',
      discarded: false,
      cause: 'quota_exceeded',
    })
    expect(out.true.measured).toBeGreaterThan(0)
  })

  test('a discard that fails is told (discarded: false) and the move stays resumable', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(
      async ({ full, want }) => {
        const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
        const wrapped = new Function('backend', `return (${full})`)(backend)
        let detail: any = null
        try {
          await __lib.move.moveFromIdb({
            backend: wrapped,
            parseSkill: __old.parseSkillMarkdown,
            estimate: async () => ({ usage: 0, quota: 1e12 }),
            discard: async () => {
              throw new Error('cannot delete the database')
            },
          })
        } catch (e: any) {
          detail = { name: e.name, reason: e.reason, discarded: e.discarded }
        }
        const report = await __lib.move.moveFromIdb({
          backend,
          parseSkill: __old.parseSkillMarkdown,
        })
        return { detail, report, snap: await __lib.snapshot(backend, want) }
      },
      { full: FULL, want: WANT },
    )
    expect(out.detail).toEqual({ name: 'MoveNoRoom', reason: 'ranOut', discarded: false })
    expect(out.report.stores.every((s: any) => s.outcome !== undefined)).toBe(true)
    expect(out.snap.sessions['chat-1']).toHaveLength(2)
  })

  test('without discard: what was moved stays, the move is resumable, and the result is the clean one', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const out = await lab.evaluate(
      async ({ full, want }) => {
        const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
        const wrapped = new Function('backend', `return (${full})`)(backend)
        let detail: any = null
        try {
          await __lib.move.moveFromIdb({
            backend: wrapped,
            parseSkill: __old.parseSkillMarkdown,
            estimate: async () => ({ usage: 0, quota: 1e12 }),
          })
        } catch (e: any) {
          detail = { name: e.name, reason: e.reason, discarded: e.discarded }
        }
        const partial = {
          chats: ((await backend.call('chats.list', {})) as any).items.length,
          complete: await __lib.move.readCompleted(backend),
        }
        await __lib.move.moveFromIdb({ backend, parseSkill: __old.parseSkillMarkdown })
        const snap = await __lib.snapshot(backend, want)
        await backend.close()
        await __lib.IndexedDbStorage.deleteDatabase('agent-app-store')
        const fresh = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
        await __lib.move.moveFromIdb({ backend: fresh, parseSkill: __old.parseSkillMarkdown })
        return { detail, partial, snap, clean: await __lib.snapshot(fresh, want) }
      },
      { full: FULL, want: WANT },
    )
    expect(out.detail).toEqual({ name: 'MoveNoRoom', reason: 'ranOut', discarded: false })
    // The stores before the one that failed are there; there is no marker.
    expect(out.partial.chats).toBeGreaterThan(0)
    expect(out.partial.complete).toBeNull()
    expect(out.snap).toEqual(out.clean)
  })
})

// A record whose own bytes the browser cannot read - a Blob whose file under it is gone
// (`NotReadableError`, `NotFoundError`) - must not hold the move for good: it is read again once,
// and when it still fails what is left of the record is carried as `unreadable:<key>` with the
// error, counted in the report, and the move completes. The old database keeps the record as it is.
//
// What it never covers: a failing transaction, store or database (any other error), which still
// stops the move.
import { expect, test } from './helpers.ts'

/** The keys the move holds for the voices in `legacy.agent-app-voices.clips`, sorted. */
const carriedKeys = (snap: any): string[] =>
  ((snap.kv['legacy.agent-app-voices.clips'] ?? []) as any[]).map((r) => r.key).sort()

const WANT = {
  sessions: ['chat-1', 'chat-big', 'empty'],
  runs: ['run-live', 'run-done'],
  kv: ['legacy.agent-app-voices.clips', 'settings', 'models'],
  files: ['workspace', 'voices', 'core'],
}

/** In the page: `arrayBuffer` of a Blob of type `audio/x-broken` fails as `mode` says. */
const breakBytes = (
  page: import('@playwright/test').Page,
  mode: string,
  name = 'NotReadableError',
) =>
  page.evaluate(
    ({ mode, name }) => {
      const g = globalThis as any
      g.__breaks ??= { count: 0 }
      g.__breaks.mode = mode
      g.__breaks.name = name
      if (g.__original === undefined) {
        g.__original = Blob.prototype.arrayBuffer
        Blob.prototype.arrayBuffer = function (this: Blob) {
          if (this.type === 'audio/x-broken') {
            g.__breaks.count += 1
            const b = g.__breaks
            if (b.mode === 'always' || (b.mode === 'once' && b.count === 1)) {
              return Promise.reject(new DOMException('the file is gone', b.name))
            }
          }
          return g.__original.call(this)
        }
      }
    },
    { mode, name },
  )

test.describe('a record whose bytes cannot be read', () => {
  test('read again once: a failure that goes away on the second try is no failure at all', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    await lab.evaluate(() => __old.mutate.addClip('Broken voice', 'audio/x-broken'))
    await breakBytes(lab, 'once')
    const out = await lab.evaluate(async (want) => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      const report = await __lib.move.moveFromIdb({ backend, parseSkill: __old.parseSkillMarkdown })
      return {
        voices: report.stores.find((s: any) => s.store === 'agent-app-voices.clips'),
        unreadable: report.unreadable,
        snap: await __lib.snapshot(backend, want),
        complete: await __lib.move.isMoveComplete(backend),
        reads: (globalThis as any).__breaks.count,
      }
    }, WANT)
    expect(out.complete).toBe(true)
    expect(out.voices).toMatchObject({ records: 2, migrated: 2, carried: 0, unreadable: 0 })
    // Nothing to tell the person.
    expect(out.unreadable).toEqual({ total: 0, keys: [] })
    // Only the leftover field of each clip (`savedAt`, which the port has no place for) is carried.
    expect(carriedKeys(out.snap)).toEqual(['leftover:s:Broken voice', 'leftover:s:My voice'])
    expect(out.snap.files.voices).toHaveLength(2)
    // Once failed, once read: and no more than the two tries were made for it by the move's first read.
    expect(out.reads).toBeGreaterThanOrEqual(2)
  })

  for (const name of ['NotReadableError', 'NotFoundError']) {
    test(`${name} twice: what is left is carried as unreadable:<key> with the error, and the move completes`, async ({
      lab,
    }) => {
      await lab.evaluate(() => __old.seed())
      await lab.evaluate(() => __old.mutate.addClip('Broken voice', 'audio/x-broken'))
      await breakBytes(lab, 'always', name)
      const out = await lab.evaluate(async (want) => {
        const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
        const report = await __lib.move.moveFromIdb({
          backend,
          parseSkill: __old.parseSkillMarkdown,
        })
        return {
          report,
          snap: await __lib.snapshot(backend, want),
          complete: await __lib.move.isMoveComplete(backend),
          verified: await Promise.all(
            ['agent-app-voices.clips', 'agent-app-memory.facts'].map(async (store) => {
              const v = await __lib.move.readVerified(backend, store)
              return v && { count: v.whole.split(':')[0], unread: [...v.unread] }
            }),
          ),
        }
      }, WANT)
      expect(out.complete).toBe(true)
      // Kept for a later look: the records read whole, and the keys of the others.
      expect(out.verified[0]).toEqual({ count: '1', unread: ['s:Broken voice'] })
      expect(out.verified[1]!.unread).toEqual([])
      expect(out.verified[1]!.count).not.toBe('0')
      // The report of the call that completed the move says which, for the host to tell the person.
      expect(out.report.unreadable).toEqual({
        total: 1,
        keys: [{ store: 'agent-app-voices.clips', key: 'Broken voice', error: name }],
      })
      const voices = out.report.stores.find((s: any) => s.store === 'agent-app-voices.clips')
      // The good clip is moved; the broken one is carried, counted, and the store still reconciles.
      expect(voices).toMatchObject({ records: 2, migrated: 1, carried: 1, unreadable: 1 })
      expect(voices.sourceCount).toBe(voices.targetCount)
      expect(voices.sourceHash).toBe(voices.targetHash)
      expect(voices.notes.join('\n')).toMatch(new RegExp(`${name}.*unreadable:Broken voice`))
      const rows = (out.snap.kv['legacy.agent-app-voices.clips'] as any[]).filter((r) =>
        r.key.startsWith('unreadable:'),
      )
      expect(rows).toHaveLength(1)
      expect(rows[0].key).toBe('unreadable:s:Broken voice')
      // What is left: every field of the record, and the Blob as what the browser still says of it.
      expect(rows[0].json).toEqual({
        name: 'Broken voice',
        savedAt: 66,
        clip: { '@Unreadable': { error: name, size: 4, type: 'audio/x-broken' } },
      })
      expect(out.snap.files.voices).toHaveLength(1)
      // No other store has one.
      for (const s of out.report.stores) {
        if (s.store !== 'agent-app-voices.clips') expect(s.unreadable, s.store).toBe(0)
      }
    })
  }

  test('the total is whole and the keys are listed up to a limit; the old database is not read again once complete', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    const many = await lab.evaluate(async () => {
      await __old.mutate.addClips(
        Array.from({ length: 101 }, (_, i) => `Broken ${String(i).padStart(3, '0')}`),
        'audio/x-broken',
      )
      return __lib.move.UNREADABLE_LISTED
    })
    expect(many).toBe(100)
    await breakBytes(lab, 'always')
    const out = await lab.evaluate(async (want) => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      const first = await __lib.move.moveFromIdb({ backend, parseSkill: __old.parseSkillMarkdown })
      const g = globalThis as any
      const readsAfterFirst = g.__breaks.count
      // The bytes come back after the move completed: nothing is read again, nothing is retried.
      g.__breaks.mode = 'never'
      const second = await __lib.move.moveFromIdb({ backend, parseSkill: __old.parseSkillMarkdown })
      const snap: any = await __lib.snapshot(backend, want)
      return {
        total: first.unreadable.total,
        listed: first.unreadable.keys.length,
        first: first.unreadable.keys[0],
        voices: first.stores.find((s: any) => s.store === 'agent-app-voices.clips').unreadable,
        voicesListed: first.stores.find((s: any) => s.store === 'agent-app-voices.clips')
          .unreadableKeys.length,
        second: { alreadyComplete: second.alreadyComplete, unreadable: second.unreadable },
        readsAfterFirst,
        readsAfterSecond: g.__breaks.count,
        carried: (snap.kv['legacy.agent-app-voices.clips'] as any[]).filter((r) =>
          r.key.startsWith('unreadable:'),
        ).length,
      }
    }, WANT)
    expect(out.total).toBe(101)
    expect(out.voices).toBe(101)
    expect(out.listed).toBe(100)
    expect(out.voicesListed).toBe(100)
    expect(out.first).toMatchObject({ store: 'agent-app-voices.clips', error: 'NotReadableError' })
    expect(out.second).toEqual({ alreadyComplete: true, unreadable: { total: 0, keys: [] } })
    expect(out.readsAfterSecond).toBe(out.readsAfterFirst)
    // The durable list is the carried rows, all of them.
    expect(out.carried).toBe(101)
  })

  test("any other failure of the read is not the record's: the move stops, and nothing is marked complete", async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    await lab.evaluate(() => __old.mutate.addClip('Broken voice', 'audio/x-broken'))
    await breakBytes(lab, 'always', 'AbortError')
    const out = await lab.evaluate(async () => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      const failed = await __lib.t.attempt(() =>
        __lib.move.moveFromIdb({ backend, parseSkill: __old.parseSkillMarkdown }),
      )
      return { failed, complete: await __lib.move.readCompleted(backend) }
    })
    expect(out.failed.error).toBeTruthy()
    expect(out.failed.error.message + out.failed.error.name).toMatch(/AbortError|the file is gone/)
    expect(out.complete).toBeNull()
  })

  test('the bytes come back: the record is moved as it was, and what was carried for it goes', async ({
    lab,
  }) => {
    await lab.evaluate(() => __old.seed())
    await lab.evaluate(() => __old.mutate.addClip('Broken voice', 'audio/x-broken'))
    await breakBytes(lab, 'always')
    // The move is held right after the voices were saved done (with the broken one carried)...
    await lab.evaluate(async () => {
      const backend = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      const held = __lib.gate(
        backend,
        (op: string, a: any) =>
          op === 'importState.set' && a.store === 'idb:agent-app-voices.clips' && a.done === true,
      )
      Object.assign(globalThis, {
        __held: held,
        __backend: backend,
        __running: __lib.move.moveFromIdb({
          backend: held.backend,
          parseSkill: __old.parseSkillMarkdown,
        }),
      })
      await held.reached
    })
    const during = await lab.evaluate(async () => ({
      carried: (
        (
          (await (globalThis as any).__backend.call('kv.list', {
            ns: 'legacy.agent-app-voices.clips',
          })) as any
        ).items as any[]
      )
        .map((r) => r.key)
        .sort(),
    }))
    expect(during.carried).toContain('unreadable:s:Broken voice')
    // ...the file comes back, and the last look finds the store changed (the bytes are there now).
    await breakBytes(lab, 'never')
    const out = await lab.evaluate(async (want) => {
      ;(globalThis as any).__held.release()
      const report = await (globalThis as any).__running
      const backend = (globalThis as any).__backend
      const snap = await __lib.snapshot(backend, want)
      await backend.close()
      await __lib.IndexedDbStorage.deleteDatabase('agent-app-store')
      const fresh = await __lib.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      await __lib.move.moveFromIdb({ backend: fresh, parseSkill: __old.parseSkillMarkdown })
      return { report, snap, clean: await __lib.snapshot(fresh, want) }
    }, WANT)
    const voices = out.report.stores.find((s: any) => s.store === 'agent-app-voices.clips')
    expect(voices).toMatchObject({ records: 2, migrated: 2, carried: 0, unreadable: 0 })
    expect(voices.removed).toBe(1)
    expect(carriedKeys(out.snap)).toEqual(['leftover:s:Broken voice', 'leftover:s:My voice'])
    expect(out.snap).toEqual(out.clean)
  })
})

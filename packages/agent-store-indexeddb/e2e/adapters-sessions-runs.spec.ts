// The transcript store and the run store of the app on the storage ports (`apps/app/src/storage`)
// against the core's own stores they stand for (`IndexedDBStore`, `IndexedDBRunStore`), in a real
// browser: the same calls go to both, and what each answers (values, errors, the order), what other
// tabs hear (the change notices) and what two tabs make of one store is compared. Where the two
// differ ON PURPOSE, the difference has a test of its own, so that it is listed and cannot grow.
//
// The intended differences (each is a test below, and a line of the pull request):
//  - messages and snapshots are stored as JSON with the store's own encoding (`encoding.ts`): an
//    `undefined` field is gone and `-0` is `0`; everything else a clone holds comes back;
//  - the ports have no listing of sessions (`listSessions`) and none of all runs (`clear`);
//  - a run is listed as resumable by the one rule of the core's `resolveResume` (`canResume`), not
//    "any status but complete";
//  - a transcript longer than a page is read in several reads of the backend: it is read again when
//    another tab replaced it meanwhile.
import { expect, test } from './helpers.ts'

const IDS = ['chat-1', '', 'a:b', 'p%q', 'ünï\u{1f600}', 'x'.repeat(2000), 'a\u0000b', 'default']

test.describe('transcripts: the same calls, the same answers', () => {
  test('every id lives the whole life of a session alike: written, appended to, replaced, emptied, cleared', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async (ids) => {
      const p = await __ad.sessionPair('life')
      return {
        old: await __ad.sessionScript(p.old, ids),
        port: await __ad.sessionScript(p.port, ids),
      }
    }, IDS)
    expect(out.port).toEqual(out.old)
    // The script means something: 18 steps of every id, and transcripts that were not empty.
    expect(out.old).toHaveLength(IDS.length * 18)
    expect(JSON.stringify(out.old)).toContain('message 12')
    expect(JSON.stringify(out.old)).not.toContain('"error"')
  })

  test('appends made without waiting for each other land in the order they were made, none lost', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const p = await __ad.sessionPair('order')
      const run = async (s: any) => {
        await Promise.all(Array.from({ length: 60 }, (_, i) => s.append('s', __ad.message(i))))
        return (await s.load('s')).map((m: any) => m.ts)
      }
      return { old: await run(p.old), port: await run(p.port) }
    })
    expect(out.old).toEqual(Array.from({ length: 60 }, (_, i) => i))
    expect(out.port).toEqual(out.old)
  })

  test('a transcript of any length is read whole: the page sizes and one more', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const p = await __ad.sessionPair('long')
      const sizes = [499, 500, 501, 999, 1000, 1001, 2500]
      const result: Record<string, { old: number; port: number; same: boolean }> = {}
      for (const n of sizes) {
        const messages = Array.from({ length: n }, (_, i) => __ad.message(i))
        await p.old.replace(`n${n}`, messages)
        await p.port.replace(`n${n}`, messages)
        const a = await p.old.load(`n${n}`)
        const b = await p.port.load(`n${n}`)
        result[n] = { old: a.length, port: b.length, same: JSON.stringify(a) === JSON.stringify(b) }
      }
      return result
    })
    for (const [n, r] of Object.entries(out)) {
      expect(r, `${n} items`).toEqual({ old: Number(n), port: Number(n), same: true })
    }
  })

  test('what was written is there in a page that opens afterwards', async ({
    adapters,
    adaptersTab,
  }) => {
    await adapters.evaluate(async () => {
      const p = await __ad.sessionPair('later')
      for (const s of [p.old, p.port]) {
        await s.append('s', __ad.message(1))
        await s.append('s', __ad.message(2))
        await s.replace('t', [__ad.message(7)])
      }
    })
    const other = await adaptersTab()
    const out = await other.evaluate(async () => {
      const p = await __ad.sessionPair('later')
      return {
        old: [await p.old.load('s'), await p.old.load('t')],
        port: [await p.port.load('s'), await p.port.load('t')],
      }
    })
    expect(out.port).toEqual(out.old)
    expect(out.old[0]).toHaveLength(2)
    expect(out.old[1]).toHaveLength(1)
  })

  test('two tabs write one session at once: every message is kept, each tab in its own order', async ({
    adapters,
    adaptersTab,
  }) => {
    const other = await adaptersTab()
    const write = (page: typeof adapters, tag: string) =>
      page.evaluate(async (tag) => {
        const p = await __ad.sessionPair('two')
        await Promise.all(
          ['old', 'port'].flatMap((side) =>
            Array.from({ length: 40 }, (_, i) =>
              (p as any)[side].append('s', { role: 'user', content: `${tag}${i}`, ts: i }),
            ),
          ),
        )
      }, tag)
    await Promise.all([write(adapters, 'a'), write(other, 'b')])
    const read = await adapters.evaluate(async () => {
      const p = await __ad.sessionPair('two')
      return {
        old: (await p.old.load('s')).map((m: any) => m.content),
        port: (await p.port.load('s')).map((m: any) => m.content),
      }
    })
    for (const side of ['old', 'port'] as const) {
      const all: string[] = read[side]
      expect(all, side).toHaveLength(80)
      for (const tag of ['a', 'b']) {
        const mine = all.filter((c) => c.startsWith(tag))
        expect(mine, `${side} ${tag}`).toEqual(Array.from({ length: 40 }, (_, i) => `${tag}${i}`))
      }
    }
  })

  test('the other tabs hear the same notices: the kind, what happened, which session - never a message', async ({
    adapters,
    adaptersTab,
  }) => {
    const other = await adaptersTab()
    const db = await adapters.evaluate(async () => (await __ad.sessionPair('heard')).db)
    await other.evaluate((db) => {
      __ad.hear(db.old)
      __ad.hear(db.port)
    }, db)
    await adapters.evaluate(async () => {
      const p = await __ad.sessionPair('heard')
      for (const s of [p.old, p.port]) {
        await s.append('a', __ad.message(1))
        await s.replace('a', [__ad.message(2)])
        await s.clear('a')
        await s.clear('never-written')
        await s.append('b:c', __ad.message(3))
      }
    })
    await other.waitForFunction(
      (db) => __ad.heardOf(db.old).length >= 5 && __ad.heardOf(db.port).length >= 5,
      db,
    )
    const heard = await other.evaluate(
      (db) => ({ old: __ad.heardOf(db.old), port: __ad.heardOf(db.port) }),
      db,
    )
    expect(heard.port).toEqual(heard.old)
    expect(heard.old).toEqual([
      { kind: 'session', op: 'put', key: 'a' },
      { kind: 'session', op: 'put', key: 'a' },
      { kind: 'session', op: 'delete', key: 'a' },
      { kind: 'session', op: 'delete', key: 'never-written' },
      { kind: 'session', op: 'put', key: 'b:c' },
    ])
    expect(JSON.stringify(heard)).not.toContain('message')
  })

  test('a write that fails is announced to nobody: notices come after the commit', async ({
    adapters,
    adaptersTab,
  }) => {
    const other = await adaptersTab()
    await other.evaluate(() => __ad.hear('failing'))
    await adapters.evaluate(async () => {
      const real = await __ad.IndexedDbStorage.open('store-failing', { broadcast: false })
      let fail = true
      const backend = {
        call: async (op: string, args: any) => {
          if (fail) throw new Error('no room')
          return real.call(op, args)
        },
      }
      const sessions = new __ad.PortSessionStore(backend, { dbName: 'failing' })
      const runs = new __ad.PortRunStore(backend, { dbName: 'failing' })
      for (const write of [
        () => sessions.append('s', __ad.message(1)),
        () => sessions.replace('s', []),
        () => sessions.clear('s'),
        () => runs.onStepComplete(__ad.snapshot('r1')),
        () => runs.delete('r1'),
      ]) {
        await write().catch(() => {})
      }
      fail = false
      await sessions.append('marker', __ad.message(2))
    })
    await other.waitForFunction(() => __ad.heardOf('failing').length >= 1)
    expect(await other.evaluate(() => __ad.heardOf('failing'))).toEqual([
      { kind: 'session', op: 'put', key: 'marker' },
    ])
  })

  test('a store with no dbName announces nothing', async ({ adapters, adaptersTab }) => {
    const other = await adaptersTab()
    await other.evaluate(() => __ad.hear('silent'))
    await adapters.evaluate(async () => {
      const backend = await __ad.IndexedDbStorage.open('store-silent', { broadcast: false })
      const s = new __ad.PortSessionStore(backend)
      await s.append('a', __ad.message(1))
      await s.clear('a')
      const old = new __ad.IndexedDBStore({ dbName: 'silent' })
      await old.append('a', __ad.message(1))
    })
    await other.waitForFunction(() => __ad.heardOf('silent').length >= 1)
    // Only the old store, which has a database name, announced.
    expect(await other.evaluate(() => __ad.heardOf('silent'))).toEqual([
      { kind: 'session', op: 'put', key: 'a' },
    ])
  })
})

test.describe('transcripts: where the two differ on purpose', () => {
  test('an undefined field is gone, where the clone kept it; a function is refused by both', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const p = await __ad.sessionPair('json')
      await p.old.append('s', { role: 'user', content: 'x', ts: undefined })
      await p.port.append('s', { role: 'user', content: 'x', ts: undefined })
      const withFunction = { role: 'user', content: 'y', note: () => 1 }
      return {
        oldKeys: Object.keys((await p.old.load('s'))[0]),
        portKeys: Object.keys((await p.port.load('s'))[0]),
        oldFunction: await __ad.outcome(() => p.old.append('t', withFunction)),
        portFunction: await __ad.outcome(() => p.port.append('t', withFunction)),
        kept: [await p.old.load('t'), await p.port.load('t')],
      }
    })
    expect(out.oldKeys).toEqual(['role', 'content', 'ts'])
    expect(out.portKeys).toEqual(['role', 'content'])
    expect(out.oldFunction).toEqual({ error: 'DataCloneError' })
    expect(out.portFunction).toEqual(out.oldFunction)
    expect(out.kept).toEqual([[], []])
  })

  test('the ports have no listing of sessions: the old store lists them, the new one has no such method', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const p = await __ad.sessionPair('list')
      await p.old.append('a', __ad.message(1))
      await p.old.append('b', __ad.message(1))
      return { old: await p.old.listSessions(), port: typeof (p.port as any).listSessions }
    })
    expect(out).toEqual({ old: ['a', 'b'], port: 'undefined' })
  })

  test('a session replaced between two pages is read again whole, not as two halves', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const backend = await __ad.IndexedDbStorage.open('store-pages', { broadcast: false })
      const plain = new __ad.PortSessionStore(backend)
      const before = Array.from({ length: 1200 }, (_, i) => __ad.message(i))
      const after = [{ role: 'system', content: 'summary', ts: 0 }, ...before.slice(700)]
      await plain.replace('s', before)
      let replaced = false
      const watched = {
        call: async (op: string, args: any) => {
          const answer = await backend.call(op, args)
          // Another tab compacts the session after the first page was read.
          if (op === 'session.read' && !replaced) {
            replaced = true
            await plain.replace('s', after)
          }
          return answer
        },
      }
      const loaded = await new __ad.PortSessionStore(watched).load('s')
      return { same: JSON.stringify(loaded) === JSON.stringify(after), length: loaded.length }
    })
    expect(out).toEqual({ same: true, length: 501 })
  })
})

test.describe('runs: the same calls, the same answers', () => {
  test('every hook of the runner, a resume, a failed and a stopped run, a completion, a listing, a delete', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const p = await __ad.runPair('life')
      return { old: await __ad.runScript(p.old), port: await __ad.runScript(p.port) }
    })
    expect(out.port).toEqual(out.old)
    expect(out.old.length).toBeGreaterThan(30)
    // No step threw (a snapshot's own `error` field is inside `ok`).
    expect(out.old.filter((step: any) => 'error' in step[1])).toEqual([])
  })

  test('with keepCompleted a completed run stays, and is never listed as resumable', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const p = await __ad.runPair('keep', { keepCompleted: true })
      return { old: await __ad.runScript(p.old), port: await __ad.runScript(p.port) }
    })
    expect(out.port).toEqual(out.old)
    const kept = out.old.find((s: any) => s[0] === 'load r1 after it completed')
    expect(kept[1].ok.status).toBe('complete')
  })

  test('a run saved in one tab is listed and loaded in another', async ({
    adapters,
    adaptersTab,
  }) => {
    const other = await adaptersTab()
    await adapters.evaluate(async () => {
      const p = await __ad.runPair('tabs')
      for (const s of [p.old, p.port]) {
        await s.onRunStart(__ad.snapshot('r1', { startedAt: 5 }))
        await s.onStepComplete(__ad.snapshot('r1', { startedAt: 5, iterations: 2 }))
      }
    })
    const out = await other.evaluate(async () => {
      const p = await __ad.runPair('tabs')
      const read = async (s: any) => ({
        loaded: (await s.loadRun('r1')).iterations,
        listed: (await s.resumable()).map((r: any) => r.runId),
        latest: (await s.latestResumable('chat-1')).runId,
      })
      return { old: await read(p.old), port: await read(p.port) }
    })
    expect(out.port).toEqual(out.old)
    expect(out.old).toEqual({ loaded: 2, listed: ['r1'], latest: 'r1' })
  })

  test('the other tabs hear the same notices: runs, what happened, which run', async ({
    adapters,
    adaptersTab,
  }) => {
    const other = await adaptersTab()
    const db = await adapters.evaluate(async () => (await __ad.runPair('heard')).db)
    await other.evaluate((db) => {
      __ad.hear(db.old)
      __ad.hear(db.port)
    }, db)
    await adapters.evaluate(async () => {
      const p = await __ad.runPair('heard')
      for (const s of [p.old, p.port]) {
        await s.onRunStart(__ad.snapshot('r1'))
        await s.onStepComplete(__ad.snapshot('r1', { iterations: 1 }))
        await s.onRunResume(__ad.snapshot('r1', { iterations: 1, attempt: 2 }))
        await s.onRunComplete(__ad.snapshot('r1', { status: 'complete', remaining: [] }))
        await s.delete('r9')
      }
    })
    await other.waitForFunction(
      (db) => __ad.heardOf(db.old).length >= 5 && __ad.heardOf(db.port).length >= 5,
      db,
    )
    const heard = await other.evaluate(
      (db) => ({ old: __ad.heardOf(db.old), port: __ad.heardOf(db.port) }),
      db,
    )
    expect(heard.port).toEqual(heard.old)
    expect(heard.old).toEqual([
      { kind: 'runs', op: 'put', key: 'r1' },
      { kind: 'runs', op: 'put', key: 'r1' },
      { kind: 'runs', op: 'put', key: 'r1' },
      { kind: 'runs', op: 'delete', key: 'r1' },
      { kind: 'runs', op: 'delete', key: 'r9' },
    ])
  })
})

test.describe('runs: where the two differ on purpose', () => {
  test("resumable is the core's rule (canResume): a run that would be refused when resumed is not offered", async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const p = await __ad.runPair('rule')
      const cases: [string, Record<string, unknown>][] = [
        ['ok', {}],
        ['noplan', { plan: undefined }],
        ['nosteps', { remaining: [] }],
        ['orchestrator', { remaining: [], orchestrator: { graph: {} } }],
        ['attempt0', { attempt: 0 }],
        ['failed', { status: 'failed' }],
      ]
      for (const [id, over] of cases) {
        await p.old.onStepComplete(__ad.snapshot(id, over))
        await p.port.onStepComplete(__ad.snapshot(id, over))
      }
      const ids = async (s: any) => (await s.resumable()).map((r: any) => r.runId).sort()
      const loadable = []
      for (const [id] of cases) {
        loadable.push((await p.port.loadRun(id)) !== null && (await p.old.loadRun(id)) !== null)
      }
      return { old: await ids(p.old), port: await ids(p.port), loadable }
    })
    expect(out.old).toEqual(['attempt0', 'failed', 'noplan', 'nosteps', 'ok', 'orchestrator'])
    expect(out.port).toEqual(['failed', 'ok', 'orchestrator'])
    // Every one is still there to load, on both: only the offer differs.
    expect(out.loadable).toEqual([true, true, true, true, true, true])
  })

  test('a snapshot keeps its Date and loses an undefined field; what a clone cannot hold is kept alike', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const p = await __ad.runPair('json')
      const odd = __ad.snapshot('r1', { extra: { at: new Date(0), gone: undefined, n: 1 } })
      await p.old.onStepComplete(odd)
      await p.port.onStepComplete(odd)
      const unclonable = __ad.snapshot('r2', {
        extra: { fn: () => 1, err: new Error('boom'), big: 12n },
      })
      await p.old.onStepComplete(unclonable)
      await p.port.onStepComplete(unclonable)
      const old1: any = await p.old.loadRun('r1')
      const port1: any = await p.port.loadRun('r1')
      return {
        oldAtIsDate: old1.extra.at instanceof Date,
        portAtIsDate: port1.extra.at instanceof Date,
        oldKeys: Object.keys(old1.extra),
        portKeys: Object.keys(port1.extra),
        oldUnclonable: ((await p.old.loadRun('r2')) as any).extra,
        portUnclonable: ((await p.port.loadRun('r2')) as any).extra,
      }
    })
    expect(out.oldAtIsDate).toBe(true)
    expect(out.portAtIsDate).toBe(true)
    expect(out.oldKeys).toEqual(['at', 'gone', 'n'])
    expect(out.portKeys).toEqual(['at', 'n'])
    // A snapshot a clone cannot hold falls back to JSON, on both.
    expect(out.portUnclonable).toEqual(out.oldUnclonable)
    expect(out.portUnclonable).toEqual({ err: 'boom', big: '12' })
  })

  test('the ports list the resumable runs, not every run: there is no clear()', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const p = await __ad.runPair('clear')
      return { old: typeof p.old.clear, port: typeof (p.port as any).clear }
    })
    expect(out).toEqual({ old: 'function', port: 'undefined' })
  })
})

// What JSON has no word for (dates, bytes, maps, blobs, cycles, ...): written by the port-backed
// stores, or by the previous release and moved, it reads back as the old class reads its own.
test.describe('values JSON has no word for', () => {
  test('written through each store, they read back the same: every kind, and keys that look like tags', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const read = async (side: 'old' | 'port') => {
        const p = await __ad.sessionPair('exotic')
        const messages = __ad.exoticMessages()
        await p[side].replace('r', messages)
        for (const m of messages) await p[side].append('a', m)
        const runs = await __ad.runPair('exotic')
        await runs[side].onStepComplete(__ad.snapshot('r1', { trace: __ad.exoticMessages() }))
        return __ad.describeValue({
          replaced: await p[side].load('r'),
          appended: await p[side].load('a'),
          run: await runs[side].loadRun('r1'),
          listed: await runs[side].resumable(),
        })
      }
      return {
        old: await read('old'),
        port: await read('port'),
        written: await __ad.describeValue(__ad.exoticMessages()),
      }
    })
    expect(out.port).toEqual(out.old)
    // What was compared holds the values, not husks of them: the old store gave back what it was
    // given.
    const text = (v: unknown) => JSON.stringify(v)
    const replaced = (out.old as any).find((e: any) => e[0] === 'replaced')[1]
    expect(text(replaced)).toBe(text(out.written))
    for (const kind of [
      'Date',
      'Blob',
      'File',
      'Map',
      'Set',
      'RegExp',
      'Error',
      'cycle',
      'bigint',
    ]) {
      expect(text(out.port), kind).toContain(`["${kind}",`)
    }
  })

  test('the previous release wrote them and the move carried them: the port-backed stores read what the old ones did', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      // The previous release's stores, in the app's own database.
      const sessions = new __ad.IndexedDBStore({ dbName: 'agent-app' })
      const runs = new __ad.IndexedDBRunStore({ dbName: 'agent-app' })
      await sessions.replace('chat-x', __ad.exoticMessages())
      await runs.onStepComplete(
        __ad.snapshot('run-x', { sessionId: 'chat-x', trace: __ad.exoticMessages() }),
      )
      const before = await __ad.describeValue({
        session: await sessions.load('chat-x'),
        run: await runs.loadRun('run-x'),
        listed: await runs.resumable(),
      })

      const backend = await __ad.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      const report = await __ad.moveFromIdb({ backend, parseSkill: __ad.parseSkillMarkdown })

      const port = new __ad.PortSessionStore(backend)
      const portRuns = new __ad.PortRunStore(backend)
      const after = await __ad.describeValue({
        session: await port.load('chat-x'),
        run: await portRuns.loadRun('run-x'),
        listed: await portRuns.resumable(),
      })
      // And what is added after the move sits beside what was moved.
      await port.append('chat-x', __ad.message(1))
      const appended = await port.load('chat-x')
      return {
        before,
        after,
        unreadable: report.unreadable.total,
        appended: appended.length,
        last: appended.at(-1),
      }
    })
    expect(out.after).toEqual(out.before)
    expect(out.unreadable).toBe(0)
    expect(out.appended).toBe(5)
    expect(out.last).toEqual({ role: 'user', content: 'message 1', ts: 1 })
  })

  test('the two that differ: an undefined field is gone and -0 is 0, moved or written', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const odd = () => ({ role: 'user', content: 'x', gone: undefined, zero: -0 })
      const sessions = new __ad.IndexedDBStore({ dbName: 'agent-app' })
      await sessions.append('moved', odd())
      const old = await __ad.describeValue((await sessions.load('moved'))[0])
      const backend = await __ad.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      await __ad.moveFromIdb({ backend, parseSkill: __ad.parseSkillMarkdown })
      const port = new __ad.PortSessionStore(backend)
      await port.append('written', odd())
      return {
        old,
        moved: await __ad.describeValue((await port.load('moved'))[0]),
        written: await __ad.describeValue((await port.load('written'))[0]),
      }
    })
    const json = ['Object', ['role', 'user'], ['content', 'x']]
    expect(out.old).toEqual([...json, ['gone', ['undefined']], ['zero', ['number', '-0']]])
    expect(out.moved).toEqual([...json, ['zero', 0]])
    expect(out.written).toEqual(out.moved)
  })
})

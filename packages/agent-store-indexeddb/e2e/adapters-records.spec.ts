// The app's notes, model records and settings on the storage ports (`apps/app/src/storage`:
// `memory.ts`, `models.ts`, `settings.ts`) against what they stand for - `memory/store.ts` and
// `state/models-db.ts` over databases of their own, `state/settings.ts` over localStorage - in a
// real browser: the same calls go to both, and what each answers and what other tabs hear is
// compared.
//
// The intended differences (each is a test below, and a line of the pull request):
//  - "forget everything" is one call a note, not one transaction: a failure part way through
//    reaches the caller, and what is left is read again;
//  - notes are one change at a time across tabs by a Web Lock, not by the database;
//  - notes that cannot be read do not become notes of this page alone: what is held stays, a
//    change fails;
//  - settings are held in memory: `load` once before the first `read`;
//  - a setting that could not be written stays for the visit, and goes with the next write;
//  - the whole settings are not written before they were read;
//  - "forget everything" also removes what does not read as a note, or as a lesson.
import { expect, test } from './helpers.ts'

/** The same calls on a notes store; ids, which are random, by the order they were first seen. */
const notes = `async (store) => {
  const seen = []
  const named = (v) =>
    JSON.parse(JSON.stringify(v ?? null), (k, x) => {
      if (typeof x !== 'string' || !/^f[a-z0-9]{9}$/.test(x)) return x
      if (!seen.includes(x)) seen.push(x)
      return 'id' + seen.indexOf(x)
    })
  const out = []
  const step = async (label, f) => {
    try {
      out.push([label, named(await f()), named(store.getSnapshot())])
    } catch (e) {
      out.push([label, 'threw ' + e.message])
    }
  }
  await step('load', () => store.load())
  await step('add', () => store.add('My name is Ada', 'person'))
  await step('the same again', () => store.add('my name is ada.', 'assistant'))
  await step('empty', () => store.add('  ', 'person'))
  await step('a secret', () => store.add('the key is AKIAIOSFODNN7EXAMPLE', 'person'))
  await step('a card', () => store.add('card 4111 1111 1111 1111', 'person'))
  await step('too long', () => store.add('x'.repeat(301), 'person'))
  await step('another', () => store.add('Lives in Lisbon', 'assistant'))
  const id = (text) => store.list().find((f) => f.text === text)?.id
  const ada = id('My name is Ada')
  await step('update', () => store.update(ada, 'My name is Ada L.'))
  await step('update to itself', () => store.update(ada, 'My name is Ada L.'))
  await step('update to another one', () => store.update(ada, 'lives in lisbon'))
  await step('update what is not there', () => store.update('fnothing00', 'x'))
  let gone
  await step('remove', async () => (gone = await store.remove(ada)))
  await step('remove again', () => store.remove(ada))
  await step('put back', () => store.putBack(gone))
  await step('put back over a taken id', () => store.putBack({ id: ada, text: 'Third', at: 5 }))
  await step('put back from the future', () => store.putBack({ text: 'Fourth', at: 1e15 }))
  while (store.list().length < __ad.MEMORY_LIMITS.maxFacts)
    await store.add('note number ' + store.list().length, 'person')
  await step('one more than fits', () => store.add('one too many', 'person'))
  await step('clear', () => store.clear())
  await step('clear again', () => store.clear())
  return out
}`

test.describe('notes, models, settings: the same calls, the same answers', () => {
  test('notes: every change and every refusal', async ({ adapters }) => {
    const out = await adapters.evaluate(async (script) => {
      const run = eval(script)
      const clock = () => {
        let t = 1000
        return () => (t += 1)
      }
      const backend = await __ad.IndexedDbStorage.open('store-notes', { broadcast: false })
      return {
        old: await run(new __ad.FactsStore({ now: clock() })),
        port: await run(new __ad.PortFactsStore(backend, { now: clock(), dbName: 'port-notes' })),
      }
    }, notes)
    expect(out.port).toEqual(out.old)
    const max = await adapters.evaluate(() => __ad.MEMORY_LIMITS.maxFacts)
    const said = Object.fromEntries(out.old.map((s: any) => [s[0], s[1]]))
    expect(said['a secret'].problem).toBe('secret')
    expect(said['one more than fits'].problem).toBe('full')
    expect(said.clear).toBe(max)
  })

  test('notes: two tabs at once take the last place once, and keep one note once', async ({
    adapters,
    adaptersTab,
  }) => {
    const other = await adaptersTab()
    const open = async () => {
      const g = globalThis as any
      const backend = await __ad.IndexedDbStorage.open('store-race', { broadcast: false })
      g.pair = {
        old: new __ad.FactsStore(),
        port: new __ad.PortFactsStore(backend, { dbName: 'port-race' }),
      }
      await g.pair.old.load()
      await g.pair.port.load()
    }
    await adapters.evaluate(open)
    const max = await adapters.evaluate(() => __ad.MEMORY_LIMITS.maxFacts)
    await adapters.evaluate(async () => {
      for (const s of Object.values((globalThis as any).pair) as any[]) {
        for (let i = 0; i < __ad.MEMORY_LIMITS.maxFacts - 1; i += 1)
          await s.add(`note number ${i}`, 'person')
      }
    })
    await other.evaluate(open)
    for (const side of ['old', 'port']) {
      for (const round of [
        ['the last place, taken here', 'the last place, taken there'],
        ['the very same note', 'the very same note'],
      ]) {
        // Room for one.
        await adapters.evaluate(
          async ([side]) => {
            const s = (globalThis as any).pair[side!]
            await s.reload()
            if (s.list().length === __ad.MEMORY_LIMITS.maxFacts) await s.remove(s.list()[0].id)
          },
          [side],
        )
        const add = async ([side, text, at]: any[]) => {
          await new Promise((r) => setTimeout(r, at - Date.now()))
          return (globalThis as any).pair[side].add(text, 'person')
        }
        const at = Date.now() + 200
        const both = await Promise.all([
          adapters.evaluate(add, [side, round[0], at]),
          other.evaluate(add, [side, round[1], at]),
        ])
        const problems = both.map((r: any) => (r.ok ? 'ok' : r.problem)).sort()
        const count = await adapters.evaluate(async (side) => {
          const s = (globalThis as any).pair[side]
          await s.reload()
          return s.list().length
        }, side)
        const refused = round[0] === round[1] ? 'duplicate' : 'full'
        expect([side, problems, count]).toEqual([side, ['ok', refused].sort(), max])
      }
    }
  })

  test('notes and models: the other tabs hear the same', async ({ adapters, adaptersTab }) => {
    const other = await adaptersTab()
    await other.evaluate(async () => {
      for (const name of ['agent-app-memory', 'agent-app-models', 'port-memory', 'port-models']) {
        __ad.hear(name)
      }
    })
    await adapters.evaluate(async () => {
      const backend = await __ad.IndexedDbStorage.open('store-hear', { broadcast: false })
      const stores = [
        new __ad.FactsStore(),
        new __ad.PortFactsStore(backend, { dbName: 'port-memory' }),
      ]
      for (const s of stores) {
        const { fact } = (await s.add('a note', 'person')) as any
        await s.add('a note', 'person')
        await s.update(fact.id, 'another')
        await s.remove(fact.id)
        await s.remove(fact.id)
        await s.clear()
      }
      const record = { provider: 'openai', listing: { at: 1, models: [] }, overrides: {} }
      for (const m of [__ad.oldModels, __ad.portModels(backend, { dbName: 'port-models' })]) {
        await m.putModels(record)
        await m.deleteModels('openai')
        await m.deleteRemovedModels()
      }
    })
    await other.waitForTimeout(500)
    const heard = await other.evaluate(async () => ({
      notes: [__ad.heardOf('agent-app-memory'), __ad.heardOf('port-memory')],
      models: [__ad.heardOf('agent-app-models'), __ad.heardOf('port-models')],
    }))
    expect(heard.notes[1]).toEqual(heard.notes[0])
    expect(heard.notes[0].length).toBe(3)
    expect(heard.models[1]).toEqual(heard.models[0])
    expect(heard.models[0].length).toBe(2)
  })

  test('models: what is put is read, and what is deleted is not', async ({ adapters }) => {
    const out = await adapters.evaluate(async () => {
      const backend = await __ad.IndexedDbStorage.open('store-models', { broadcast: false })
      const run = async (m: typeof __ad.oldModels) => {
        const said: unknown[] = []
        const get = async (p: string) => said.push(await __ad.outcome(() => m.getModels(p)))
        const record = (provider: string, n: number) => ({
          provider,
          listing: { at: n, models: [{ id: `model-${n}`, '@at': n }] },
          overrides: { fast: `model-${n}` },
          imageModel: n > 1 ? 'img' : undefined,
        })
        await get('openai')
        await m.putModels(record('openai', 1))
        await m.putModels(record('google', 2))
        await get('openai')
        await m.putModels(record('openai', 3))
        await get('openai')
        await m.deleteModels('openai')
        await m.deleteModels('openai')
        await get('openai')
        await m.putModels(record('cloudflare', 4))
        await m.deleteRemovedModels()
        await get('cloudflare')
        await get('google')
        return said
      }
      return { old: await run(__ad.oldModels), port: await run(__ad.portModels(backend)) }
    })
    expect(out.port).toEqual(out.old)
    expect((out.old.at(-1) as any).ok.imageModel).toBe('img')
  })

  test('settings: changes, a whole write, another tab, and who hears of it', async ({
    adapters,
    adaptersTab,
  }) => {
    const other = await adaptersTab()
    const open = async () => {
      const g = globalThis as any
      const backend = await __ad.IndexedDbStorage.open('store-settings', { broadcast: false })
      const port = new __ad.PortSettings(backend, { dbName: 'port-settings' })
      await port.load()
      const o = __ad.oldSettings
      g.sides = {
        old: {
          read: o.readSettings,
          write: o.writeSettings,
          update: o.updateSettings,
          onWritten: o.onSettingsWritten,
          follow: o.followSettings,
          flush: async () => undefined,
        },
        port: {
          read: () => port.read(),
          write: (s: any) => port.write(s),
          update: (p: any) => port.update(p),
          onWritten: (l: any) => port.onWritten(l),
          follow: (a: any) => port.follow(a),
          flush: () => port.flush(),
        },
      }
      g.followed = { old: [], port: [] }
      for (const side of ['old', 'port']) {
        g.sides[side].follow((s: any) => g.followed[side].push(s.language + ' ' + s.approvalMode))
      }
    }
    await adapters.evaluate(open)
    await other.evaluate(open)
    const first = await adapters.evaluate(async () => {
      const out: any = {}
      for (const [side, s] of Object.entries((globalThis as any).sides) as any[]) {
        const written: string[] = []
        s.onWritten((x: any) => written.push(x.language))
        const said = [s.read()]
        said.push(s.update({ language: 'de' }))
        said.push(s.update((now: any) => ({ roles: { ...now.roles, chat: 'openai' } })))
        said.push(s.read())
        s.write({ ...s.read(), appearance: 'paper' })
        said.push(s.read())
        await s.flush()
        out[side] = { said, written }
      }
      return out
    })
    expect(first.port).toEqual(first.old)
    expect(first.old.said.at(-1)).toMatchObject({ language: 'de', appearance: 'paper' })
    await expect
      .poll(() => other.evaluate(() => (globalThis as any).followed.port.at(-1)))
      .toBe(await other.evaluate(() => (globalThis as any).followed.old.at(-1)))
    // The other tab chooses something, and this one - which has not looked yet - something else.
    const second = await Promise.all(
      [other, adapters].map((tab, i) =>
        tab.evaluate(async (i) => {
          const out: any = {}
          await new Promise((r) => setTimeout(r, i * 300))
          for (const [side, s] of Object.entries((globalThis as any).sides) as any[]) {
            s.update(i === 0 ? { approvalMode: 'autopilot' } : { language: 'fr' })
            await s.flush()
            out[side] = s.read()
          }
          return out
        }, i),
      ),
    )
    const after = second[1]!
    expect(after.port).toEqual(after.old)
    expect(after.old).toMatchObject({
      language: 'fr',
      approvalMode: 'autopilot',
      appearance: 'paper',
    })
    for (const tab of [adapters, other]) {
      await expect
        .poll(() =>
          tab.evaluate(() => {
            const g = globalThis as any
            return [g.sides.old.read(), g.sides.port.read()].map(
              (s) => `${s.language} ${s.approvalMode}`,
            )
          }),
        )
        .toEqual(['fr autopilot', 'fr autopilot'])
    }
  })

  test('what the previous release kept is read the same after the move', async ({ adapters }) => {
    const before = await adapters.evaluate(async () => {
      const facts = new __ad.FactsStore()
      await facts.add('My name is Ada', 'person')
      await facts.add('Lives in Lisbon', 'assistant')
      await __ad.oldModels.putModels({
        provider: 'openai',
        listing: { at: 7, models: [{ id: 'm' }] },
        overrides: { fast: 'm' },
      } as any)
      __ad.oldSettings.updateSettings({ language: 'de', roles: { chat: 'openai' } })
      localStorage.setItem('agent-app:last-backup', '1234')
      return JSON.stringify({
        notes: facts.list(),
        models: await __ad.oldModels.getModels('openai'),
        settings: __ad.oldSettings.readSettings(),
        last: 1234,
      })
    })
    // The previous release's page goes before the move, as it does in the app.
    await adapters.reload()
    await adapters.waitForFunction(() => (globalThis as any).__ready === true)
    const out = await adapters.evaluate(async () => {
      const backend = await __ad.IndexedDbStorage.open('agent-app-store', { broadcast: false })
      const report = await __ad.moveFromIdb({ backend, parseSkill: __ad.parseSkillMarkdown })
      const notes = new __ad.PortFactsStore(backend)
      await notes.load()
      const settings = new __ad.PortSettings(backend)
      const unloaded = settings.read().language
      await settings.load()
      const after = {
        notes: notes.list(),
        models: await __ad.portModels(backend).getModels('openai'),
        settings: settings.read(),
        last: settings.readLastBackup(),
      }
      return { after: JSON.stringify(after), unreadable: report.unreadable.total, unloaded }
    })
    expect(out.unreadable).toBe(0)
    expect(JSON.parse(out.after)).toEqual(JSON.parse(before))
    expect(out.unloaded).toBe('auto')
  })
})

test.describe('notes, models, settings: where the two differ on purpose', () => {
  test('settings: a change is held at once and goes over what is stored then', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const backend = await __ad.IndexedDbStorage.open('store-held', { broadcast: false })
      let hold: Promise<void> | undefined
      let puts = 0
      const slow = {
        call: async (op: string, args: any) => {
          // The second write waits until it is let go.
          if (op === 'kv.put' && ++puts === 2) await hold
          return backend.call(op, args)
        },
      }
      // Neither follows the other: what one has not looked at must still stay.
      const here = new __ad.PortSettings(slow)
      const there = new __ad.PortSettings(backend)
      await here.load()
      await there.load()
      const said: any = {}
      // A load asked for before a change does not undo it.
      const loading = here.load()
      here.update({ language: 'de' })
      await loading
      said.afterLoad = here.read().language
      await here.flush()
      there.update({ approvalMode: 'autopilot' })
      await there.flush()
      puts = 0
      let go = () => {}
      hold = new Promise<void>((r) => (go = r))
      here.update({ appearance: 'paper' })
      here.update({ language: 'fr' })
      // The first of the two is written, the second is not yet.
      while (puts < 2) await new Promise((r) => setTimeout(r, 10))
      said.between = [here.read().language, here.read().appearance]
      go()
      await here.flush()
      const stored = new __ad.PortSettings(backend)
      await stored.load()
      const pick = (s: any) => [s.language, s.approvalMode, s.appearance]
      said.here = pick(here.read())
      said.stored = pick(stored.read())
      return said
    })
    expect(out).toEqual({
      afterLoad: 'de',
      between: ['fr', 'paper'],
      here: ['fr', 'autopilot', 'paper'],
      stored: ['fr', 'autopilot', 'paper'],
    })
  })

  test('a store that fails: the change fails, the notes held stay, and it is asked again', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const backend = await __ad.IndexedDbStorage.open('store-fails', { broadcast: false })
      let fail: string[] = []
      let after = 0
      const flaky = {
        call: (op: string, args: any) => {
          if (fail.includes(op) && after-- <= 0) return Promise.reject(new Error(`no ${op}`))
          return backend.call(op, args)
        },
      }
      const notes = new __ad.PortFactsStore(flaky)
      const models = __ad.portModels(flaky)
      const texts = () => notes.list().map((f: any) => f.text)
      const said: any = {}
      fail = ['memory.list']
      await notes.load()
      said.unread = notes.getSnapshot().loaded
      said.add = await __ad.outcome(() => notes.add('one', 'person'))
      fail = []
      await notes.load()
      said.read = notes.getSnapshot().loaded
      for (const t of ['one', 'two', 'three']) await notes.add(t, 'person')
      fail = ['memory.delete']
      after = 1
      said.clear = await __ad.outcome(() => notes.clear())
      said.left = texts().length
      fail = ['kv.put', 'kv.get']
      after = 0
      const record = { provider: 'openai', listing: { at: 1, models: [] }, overrides: {} }
      await models.putModels(record as any)
      said.kept = (await models.getModels('openai'))?.listing.at
      return said
    })
    expect(out).toEqual({
      unread: false,
      add: { error: 'Error' },
      read: true,
      clear: { error: 'Error' },
      left: 2,
      kept: 1,
    })
  })

  test('settings: a change that could not be written, on IndexedDB, with another tab', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const said: any = {}

      // The old functions, on a localStorage that takes no more: the next read has lost it.
      const o = __ad.oldSettings
      o.updateSettings({ language: 'de' })
      const set = Storage.prototype.setItem
      Storage.prototype.setItem = () => {
        throw new DOMException('full', 'QuotaExceededError')
      }
      const chosen = o.updateSettings({ approvalMode: 'read-only' }).approvalMode
      said.old = [chosen, o.readSettings().approvalMode]
      Storage.prototype.setItem = set

      const backend = await __ad.IndexedDbStorage.open('store-unwritten', { broadcast: false })
      let fail: 'put' | 'get' | 'answer' | '' = ''
      const flaky = {
        call: async (op: string, args: any) => {
          if (fail === 'put' && op === 'kv.put') throw new Error('no put')
          if (fail === 'get' && op === 'kv.get') throw new Error('no get')
          const answer = await backend.call(op, args)
          if (fail === 'answer' && op === 'kv.put') throw new Error('no answer')
          return answer
        },
      }
      const here = new __ad.PortSettings(flaky)
      const there = new __ad.PortSettings(backend)
      let told = 0
      here.onFailed(() => (told += 1))
      await here.load()
      await there.load()
      const stored = async () => {
        const s = new __ad.PortSettings(backend)
        await s.load()
        return s.read()
      }
      const pin = (id: string) => (s: any) => ({
        pinnedModels: (s.pinnedModels ?? []).some((m: any) => m.id === id)
          ? s.pinnedModels.filter((m: any) => m.id !== id)
          : [...(s.pinnedModels ?? []), { provider: 'openai', id }],
      })
      const see = (s: any) => [
        s.language,
        s.approvalMode,
        (s.pinnedModels ?? []).map((m: any) => m.id).join(),
      ]
      const fails = async (how: typeof fail, patch: any) => {
        fail = how
        here.update(patch)
        await here.flush()
        fail = ''
      }

      await fails('put', { approvalMode: 'read-only' })
      await fails('put', pin('mine'))
      said.held = see(here.read())
      said.stored = see(await stored())
      // Another tab chooses other things: ours are given up, but for the stricter permission.
      there.update({ language: 'de' })
      there.update(pin('theirs'))
      await there.flush()
      await here.load()
      said.dropped = see(here.read())
      here.update({ appearance: 'paper' })
      await here.flush()
      said.written = see(await stored())

      // A single value chosen elsewhere after ours failed is the later choice.
      await fails('put', { language: 'fr' })
      there.update({ language: 'ru' })
      await there.flush()
      await here.load()
      said.later = here.read().language
      there.update({ language: 'de' })
      await there.flush()
      await here.load()
      said.notBack = here.read().language

      // What was stored could not be read either: only what is stricter stays.
      there.update({ approvalMode: 'ask-all' })
      await there.flush()
      await fails('get', { approvalMode: 'read-only' })
      await here.load()
      said.unread = here.read().approvalMode
      there.update({ approvalMode: 'autopilot' })
      await there.flush()
      await here.load()
      said.afterUnread = here.read().approvalMode

      // Written, but the answer was lost: not made twice (a pin would be undone).
      await fails('answer', pin('once'))
      await here.load()
      said.lostAnswer = see(here.read())[2]
      here.update({ appearance: 'glass' })
      await here.flush()
      said.lostAnswerStored = see(await stored())[2]
      said.told = told

      // Read the moment the lock is let go, the change stored and the write not yet over: a
      // change still counted as waiting would be made twice.
      const seen: string[] = []
      const request = navigator.locks.request.bind(navigator.locks) as any
      ;(navigator.locks as any).request = (...args: any[]) =>
        request(...args).then((v: unknown) => {
          seen.push(see(here.read())[2]!)
          return v
        })
      here.update(pin('steady'))
      await here.flush()
      ;(navigator.locks as any).request = request
      said.during = seen
      return said
    })
    expect(out).toEqual({
      old: ['read-only', 'ask-writes'],
      held: ['auto', 'read-only', 'mine'],
      stored: ['auto', 'ask-writes', ''],
      dropped: ['de', 'read-only', 'theirs'],
      // Not written over the other tab's choice.
      written: ['de', 'ask-writes', 'theirs'],
      later: 'ru',
      notBack: 'de',
      unread: 'read-only',
      afterUnread: 'read-only',
      lostAnswer: 'theirs,once',
      lostAnswerStored: 'theirs,once',
      // A failed write, and again when it is given up; where no row was read, once.
      told: 6,
      during: ['theirs,once,steady'],
    })
  })

  test('settings: the whole is not written before it was read', async ({ adapters }) => {
    const out = await adapters.evaluate(async () => {
      const backend = await __ad.IndexedDbStorage.open('store-unread', { broadcast: false })
      const first = new __ad.PortSettings(backend)
      first.update({ language: 'de', approvalMode: 'read-only' })
      await first.flush()
      let fail = true
      const flaky = {
        call: (op: string, args: any) =>
          fail && op === 'kv.get' ? Promise.reject(new Error('no get')) : backend.call(op, args),
      }
      const s = new __ad.PortSettings(flaky)
      const write = () => __ad.outcome(() => s.write({ ...s.read(), appearance: 'paper' }))
      const stored = async () => {
        await s.flush()
        const other = new __ad.PortSettings(backend)
        await other.load()
        const x = other.read()
        return [x.language, x.approvalMode, x.appearance]
      }
      const said: any = {}
      said.before = [await write(), await stored()]
      said.loaded = await s.load()
      said.failedLoad = [await write(), await stored()]
      fail = false
      said.again = await s.load()
      said.after = [await write(), await stored()]
      return said
    })
    const refused = [{ error: 'Error' }, ['de', 'read-only', 'standard']]
    expect(out).toEqual({
      before: refused,
      loaded: false,
      failedLoad: refused,
      again: true,
      after: [{ ok: null }, ['de', 'read-only', 'paper']],
    })
  })

  test('settings: the last backup time is read though a change was made meanwhile', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      localStorage.setItem('agent-app:last-backup', '1234')
      __ad.oldSettings.updateSettings({ language: 'de' })
      const old = Number(localStorage.getItem('agent-app:last-backup'))
      const backend = await __ad.IndexedDbStorage.open('store-last', { broadcast: false })
      await backend.call('kv.put', { ns: 'settings', key: 'last-backup', json: 1234 })
      const a = new __ad.PortSettings(backend)
      const loading = a.load()
      a.update({ language: 'de' })
      await loading
      // A backup made while the load is on its way is the later one.
      const b = new __ad.PortSettings(backend)
      const again = b.load()
      b.writeLastBackup(5678)
      await again
      const during = b.readLastBackup()
      await b.flush()
      await b.load()
      return { old, port: a.readLastBackup(), during, after: b.readLastBackup() }
    })
    expect(out).toEqual({ old: 1234, port: 1234, during: 5678, after: 5678 })
  })

  test('lessons: forget everything leaves no lesson row, whatever it reads as; skills stay', async ({
    adapters,
  }) => {
    const out = await adapters.evaluate(async () => {
      const backend = await __ad.IndexedDbStorage.open('forget-lessons', { broadcast: false })
      const port = new __ad.PortLessonFiles(backend)
      const files = new __ad.VirtualFileSystem({ store: port })
      const lessons = new __ad.LessonsStore(files, () => port.clear())
      await lessons.save(__ad.lessonOf('one'))
      await lessons.save(__ad.lessonOf('one', { content: __ad.CHANGED }))
      const rows = {
        empty: {},
        origin: { origin: { kind: 'learned', at: 1, revision: 1 } },
        textless: { name: 'textless' },
        other: 'not an object',
      }
      for (const [id, json] of Object.entries(rows)) await backend.call('lessons.put', { id, json })
      // Names no file path can carry back to their row.
      const slashed = { name: 'slashed', description: 'd', content: 'c' }
      await backend.call('lessons.put', { id: 'a/b', json: slashed })
      await backend.call('kv.put', { ns: 'lesson-undo', key: 'x/y', json: { name: 'x' } })
      const skill = { name: 'mine', description: 'd', content: 'c' }
      await backend.call('skills.put', { id: 'mine', json: skill })

      const count = async (op: string, args = {}) =>
        ((await backend.call(op, args)) as { items: unknown[] }).items.length
      const all = async () => ({
        lessons: await count('lessons.list'),
        undo: await count('kv.list', { ns: 'lesson-undo' }),
        skills: await count('skills.list'),
      })
      const before = await all()
      await lessons.clear()
      return { before, after: await all(), shown: lessons.getSnapshot().lessons.length }
    })
    expect(out.before).toEqual({ lessons: 6, undo: 2, skills: 1 })
    expect(out.after).toEqual({ lessons: 0, undo: 0, skills: 1 })
    expect(out.shown).toBe(0)
  })

  test('forget everything that fails part way: what is left is read again, here and there', async ({
    adapters,
    adaptersTab,
  }) => {
    const other = await adaptersTab()
    await other.evaluate(() => {
      __ad.hear('part-notes')
      __ad.hear('part-lessons')
    })
    const out = await adapters.evaluate(async () => {
      const backend = await __ad.IndexedDbStorage.open('store-part', { broadcast: false })
      let fails = ''
      let left = 0
      const flaky = {
        call: async (op: string, args: any) => {
          if (op === fails && left-- <= 0) throw new Error('disk')
          return backend.call(op, args)
        },
      }
      const notes = new __ad.PortFactsStore(flaky, { dbName: 'part-notes' })
      for (const t of ['one', 'two', 'three']) await notes.add(t, 'person')
      fails = 'memory.delete'
      left = 1
      const said: any = {}
      const clearNotes = await __ad.outcome(() => notes.clear())
      said.notes = [clearNotes, notes.list().length]

      const port = new __ad.PortLessonFiles(flaky, { dbName: 'part-lessons' })
      const files = new __ad.VirtualFileSystem({ store: port })
      const lessons = new __ad.LessonsStore(files, () => port.clear())
      fails = ''
      for (const n of ['one', 'two', 'three']) await lessons.save(__ad.lessonOf(n))
      fails = 'lessons.delete'
      left = 1
      const clearLessons = await __ad.outcome(() => lessons.clear())
      said.lessons = [clearLessons, lessons.getSnapshot().lessons.length]
      return said
    })
    expect(out.notes).toEqual([{ error: 'Error' }, 2])
    expect(out.lessons).toEqual([{ error: 'Error' }, 2])
    // Three adds and the part of a clear; three saves, one removal and the part of a clear.
    await expect.poll(() => other.evaluate(() => __ad.heardOf('part-notes').length)).toBe(4)
    await expect
      .poll(() =>
        other.evaluate(() =>
          __ad.heardOf('part-lessons').filter((n: any) => n.kind === 'skills' && !n.key),
        ),
      )
      .toHaveLength(1)
  })

  test('notes: forget everything also removes what does not read as a note', async ({
    adapters,
    adaptersTab,
  }) => {
    const other = await adaptersTab()
    await other.evaluate(() => __ad.hear('port-forget'))
    const out = await adapters.evaluate(async () => {
      // One record that is no note, one of a newer form, and more than the cap.
      const records = [
        { id: 'broken', text: 7 },
        { id: 'fnewerform', text: ['a', 'list'], at: 1, by: 'person' },
        ...Array.from({ length: __ad.MEMORY_LIMITS.maxFacts + 3 }, (_, i) => ({
          id: `f${String(i).padStart(9, '0')}`,
          text: `note number ${i}`,
          at: i + 1,
          by: 'person',
        })),
      ]
      const facts = new __ad.FactsStore()
      await facts.load()
      await new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('agent-app-memory', 1)
        req.onsuccess = () => {
          const t = req.result.transaction('facts', 'readwrite')
          for (const r of records) t.objectStore('facts').put(r)
          t.oncomplete = () => {
            req.result.close()
            resolve()
          }
          t.onerror = () => reject(t.error)
        }
      })
      const backend = await __ad.IndexedDbStorage.open('store-forget', { broadcast: false })
      for (const r of records) await backend.call('memory.put', { id: r.id, json: r })
      const port = new __ad.PortFactsStore(backend, { dbName: 'port-forget' })
      const left = () =>
        new Promise<number>((resolve) => {
          const req = indexedDB.open('agent-app-memory', 1)
          req.onsuccess = () => {
            const count = req.result.transaction('facts').objectStore('facts').count()
            count.onsuccess = () => {
              req.result.close()
              resolve(count.result)
            }
          }
        })
      const answered = { old: await facts.clear(), port: await port.clear() }
      const rows = (await backend.call('memory.list', { limit: 500 })) as any
      await facts.reload()
      return {
        max: __ad.MEMORY_LIMITS.maxFacts,
        answered,
        left: { old: await left(), port: rows.items.length },
        shown: { old: facts.list().length, port: port.list().length },
      }
    })
    // The old class forgets the notes it shows: the rest stays, and those past the cap return.
    expect(out).toEqual({
      max: out.max,
      answered: { old: out.max, port: out.max },
      left: { old: 5, port: 0 },
      shown: { old: 3, port: 0 },
    })
    await expect.poll(() => other.evaluate(() => __ad.heardOf('port-forget').length)).toBe(1)
  })
})
